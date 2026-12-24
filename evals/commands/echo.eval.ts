// npm run eval:echo
//
// Records every synthetic meeting as a live Meeting through the Meeting engine, its first Speaker
// playing the User: the system audio Channel carries the other Speakers; the microphone carries
// the User, moments where the User talks over someone (evals/datasets/echo/overlaps.json, voiced
// with macOS `say` on first use and committed) and room noise, plus, with the call on speakers,
// an echo of the system audio. Each scenario runs with echo removal off and on, and the results
// (Segments dropped, WER of "Me", the threshold sweep) go to evals/results/echo.json and echo.md.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createMeetingEngine, type MeetingEngine, type Segment } from '../../src/engine'
import { ECHO_RULE, type EchoRule } from '../../src/engine/echo'
import models from '../../src/shared/models.json'
import { decodeWav, encodeWav, trimSilence } from '../lib/audio'
import {
  buildEchoMeeting,
  parseOverlaps,
  userOf,
  type EchoMeeting,
  type EchoScenario
} from '../lib/echo-fixture'
import {
  applyRule,
  kindOf,
  margins,
  renderEchoMarkdown,
  similarities,
  sweep,
  type EchoMeetingRun,
  type EchoReport,
  type ScenarioResult
} from '../lib/echo-report'
import type { MeetingGroundTruth } from '../lib/ground-truth'
import { resolveVoice } from '../lib/voices'
import {
  APP_MODELS_DIR,
  EVALS_DIR,
  loadSyntheticMeetings,
  machineDescription,
  macOSVersion,
  REPO_DIR,
  RESULTS_DIR,
  run,
  SYNTHETIC_MEETINGS_DIR
} from './environment'
import { startRefusingSummaryProvider } from './refusing-summary-provider'

const ECHO_DIR = join(EVALS_DIR, 'datasets', 'echo')
const OVERLAP_AUDIO_DIR = join(ECHO_DIR, 'audio')
const SAMPLE_RATE = 16_000
/** Capture delivers ~100 ms frames; the eval appends audio the same way. */
const FRAME_SAMPLES = 1_600
const AAC_BITRATE = 32_000
/** Samples at or below this magnitude count as silence when trimming a voiced overlap. */
const SILENCE_THRESHOLD = 64

/** Room noise well under speech (TTS speech is around −20 dBFS): a quiet room, a laptop fan. */
const NOISE_DBFS = -60
/**
 * From a quiet laptop speaker (−25 dB) to a loud one close to the microphone (−15 dB); delays
 * from a few metres of air plus the output and input buffers.
 */
const SCENARIOS: EchoScenario[] = [
  { name: 'headphones', echo: null, noiseDbfs: NOISE_DBFS },
  { name: 'speakers-25db', echo: { gainDb: -25, delayMs: 80 }, noiseDbfs: NOISE_DBFS },
  { name: 'speakers-20db', echo: { gainDb: -20, delayMs: 50 }, noiseDbfs: NOISE_DBFS },
  { name: 'speakers-15db', echo: { gainDb: -15, delayMs: 20 }, noiseDbfs: NOISE_DBFS }
]

const describeScenario = (scenario: EchoScenario): string =>
  scenario.echo
    ? `Speakers, echo ${scenario.echo.gainDb} dB, ${scenario.echo.delayMs} ms late`
    : 'Headphones (no echo)'

/** Rules compared: each threshold on its own, the other two at the default. */
function sweptRules(): EchoRule[] {
  const rules: EchoRule[] = []
  for (const minSimilarity of [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95]) {
    rules.push({ ...ECHO_RULE, minSimilarity })
  }
  for (const minWords of [1, 2, 3, 4, 5]) {
    if (minWords !== ECHO_RULE.minWords) rules.push({ ...ECHO_RULE, minWords })
  }
  for (const toleranceMs of [0, 500, 1_000, 2_000]) {
    if (toleranceMs !== ECHO_RULE.toleranceMs) rules.push({ ...ECHO_RULE, toleranceMs })
  }
  return rules
}

async function decodeToPcm(audioPath: string, workDir: string): Promise<Int16Array> {
  const wavPath = join(workDir, 'decoded.wav')
  await run('afconvert', [
    '-f',
    'WAVE',
    '-d',
    `LEI16@${SAMPLE_RATE}`,
    '-c',
    '1',
    audioPath,
    wavPath
  ])
  return decodeWav(await readFile(wavPath)).samples
}

/**
 * The User's voiced overlaps for a meeting, in overlaps.json's order. Each clip's file name
 * carries a hash of its voice, rate and text, so editing a line voices it again; clips no line
 * names any more are deleted.
 */
async function overlapClips(
  truth: MeetingGroundTruth,
  texts: string[],
  sayListing: string,
  workDir: string,
  used: Set<string>
): Promise<Int16Array[]> {
  const user = truth.speakers.find((s) => s.id === userOf(truth))!
  const voice = resolveVoice(sayListing, user.voice, 'pt_BR')
  const clips: Int16Array[] = []
  for (const [i, text] of texts.entries()) {
    const hash = createHash('sha256')
      .update(JSON.stringify([user.voice, user.rate, text]))
      .digest('hex')
      .slice(0, 8)
    const file = `${truth.id}-${i + 1}-${hash}.m4a`
    used.add(file)
    const path = join(OVERLAP_AUDIO_DIR, file)
    if (!existsSync(path)) {
      const wav = join(workDir, 'overlap.wav')
      await run('say', [
        '-v',
        voice,
        '-r',
        String(user.rate),
        '--file-format=WAVE',
        `--data-format=LEI16@${SAMPLE_RATE}`,
        '-o',
        wav,
        text
      ])
      const trimmed = join(workDir, 'trimmed.wav')
      const speech = trimSilence(decodeWav(await readFile(wav)).samples, SILENCE_THRESHOLD)
      await writeFile(trimmed, encodeWav(speech, SAMPLE_RATE))
      await run('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', String(AAC_BITRATE), trimmed, path])
      console.log(`  voiced ${file}`)
    }
    clips.push(trimSilence(await decodeToPcm(path, workDir), SILENCE_THRESHOLD))
  }
  return clips
}

/** Records the two Channels as a live Meeting and returns its Final Transcript once ready. */
async function recordLive(engine: MeetingEngine, audio: EchoMeeting): Promise<Segment[]> {
  const meeting = await engine.startMeeting()
  const done = new Promise<void>((resolve, reject) => {
    const unsubscribe = engine.subscribe((event) => {
      if (event.type !== 'meeting-stage-changed' || event.meetingId !== meeting.id) return
      if (event.stage === 'ready') {
        unsubscribe()
        resolve()
      } else if (event.stage === 'failed') {
        unsubscribe()
        reject(new Error(`The live Meeting failed: ${event.reason}`))
      }
    })
  })
  const longest = Math.max(audio.microphone.length, audio.system.length)
  for (let start = 0; start < longest; start += FRAME_SAMPLES) {
    for (const channel of ['microphone', 'system'] as const) {
      const frame = audio[channel].subarray(start, start + FRAME_SAMPLES)
      if (frame.length > 0) engine.appendAudio(meeting.id, channel, frame)
    }
  }
  await engine.stopMeeting(meeting.id)
  await done
  const transcript = engine.getMeeting(meeting.id)!.finalTranscript
  await engine.deleteMeeting(meeting.id)
  return transcript
}

test('echo removal on synthetic meetings recorded with the call on speakers', async () => {
  const modelFile = models.whisper.file
  const modelPath = join(APP_MODELS_DIR, modelFile)
  if (!existsSync(modelPath))
    throw new Error(`${modelFile} is missing: run \`npm run setup:models\``)
  const vadModelPath = join(APP_MODELS_DIR, models.vad.file)

  const meetings = await loadSyntheticMeetings()
  const overlaps = parseOverlaps(
    JSON.parse(await readFile(join(ECHO_DIR, 'overlaps.json'), 'utf8'))
  )
  const { stdout: sayListing } = await run('say', ['-v', '?'])
  const workDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const provider = await startRefusingSummaryProvider()
  const engine = createMeetingEngine({
    dataDir,
    transcription: { modelPath, vadModelPath: existsSync(vadModelPath) ? vadModelPath : undefined },
    summary: { openRouterBaseUrl: provider.baseUrl, timeoutMs: 5_000 }
  })

  const scenarios: ScenarioResult[] = []
  const runsByScenario: { scenario: string; echo: boolean; runs: EchoMeetingRun[] }[] = []
  try {
    await mkdir(OVERLAP_AUDIO_DIR, { recursive: true })
    const used = new Set<string>()
    const prepared: { truth: MeetingGroundTruth; pcm: Int16Array; clips: Int16Array[] }[] = []
    for (const truth of meetings) {
      const list = overlaps.meetings[truth.id] ?? []
      prepared.push({
        truth,
        pcm: await decodeToPcm(join(SYNTHETIC_MEETINGS_DIR, truth.audio), workDir),
        clips: await overlapClips(
          truth,
          list.map((o) => o.text),
          sayListing,
          workDir,
          used
        )
      })
    }
    // Every overlap must fit its meeting before minutes go into transcribing.
    for (const { truth, pcm, clips } of prepared) {
      buildEchoMeeting(
        pcm,
        SAMPLE_RATE,
        truth,
        overlaps.meetings[truth.id] ?? [],
        clips,
        SCENARIOS[0]
      )
    }
    for (const file of await readdir(OVERLAP_AUDIO_DIR)) {
      if (file.endsWith('.m4a') && !used.has(file)) await unlink(join(OVERLAP_AUDIO_DIR, file))
    }

    for (const scenario of SCENARIOS) {
      console.log(describeScenario(scenario))
      const runs: EchoMeetingRun[] = []
      const engineKept = { echoSegmentsKept: 0, userSegmentsKept: 0, meSegmentsKept: 0 }
      for (const { truth, pcm, clips } of prepared) {
        const audio = buildEchoMeeting(
          pcm,
          SAMPLE_RATE,
          truth,
          overlaps.meetings[truth.id] ?? [],
          clips,
          scenario
        )
        engine.updateSettings({ removeEcho: false })
        const before = await recordLive(engine, audio)
        engine.updateSettings({ removeEcho: true })
        const after = await recordLive(engine, audio)
        runs.push({
          meeting: truth.id,
          userSpeech: audio.userSpeech,
          othersSpeech: audio.othersSpeech,
          segments: before
        })
        for (const segment of after.filter((s) => s.channel === 'microphone')) {
          engineKept.meSegmentsKept++
          if (kindOf(segment, audio) === 'user') engineKept.userSegmentsKept++
          else engineKept.echoSegmentsKept++
        }
        console.log(
          `  ${truth.id}: "Me" Segments ${before.filter((s) => s.channel === 'microphone').length} → ${after.filter((s) => s.channel === 'microphone').length}`
        )
      }
      runsByScenario.push({ scenario: scenario.name, echo: scenario.echo !== null, runs })
      scenarios.push({
        scenario: scenario.name,
        description: describeScenario(scenario),
        engine: engineKept,
        rule: applyRule(runs, ECHO_RULE)
      })
    }
  } finally {
    await engine.close()
    await provider.close()
    await rm(workDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
  }

  // Every "Me" Segment with its label and similarity, to look into a threshold without rerunning.
  const samples = runsByScenario.flatMap(({ scenario, runs }) =>
    similarities(runs, ECHO_RULE.toleranceMs).map((sample) => ({ scenario, ...sample }))
  )
  const report: EchoReport = {
    generatedAt: new Date().toISOString(),
    commit: (await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_DIR })).stdout.trim(),
    machine: await machineDescription(),
    os: await macOSVersion(),
    model: modelFile,
    meetings: meetings.length,
    overlaps: Object.values(overlaps.meetings).reduce((total, list) => total + list.length, 0),
    defaultRule: ECHO_RULE,
    scenarios,
    sweep: sweep(runsByScenario, sweptRules()),
    margins: margins(samples, ECHO_RULE.minWords)
  }
  await mkdir(RESULTS_DIR, { recursive: true })
  await writeFile(
    join(RESULTS_DIR, 'echo.json'),
    `${JSON.stringify({ ...report, samples }, null, 2)}\n`
  )
  await writeFile(join(RESULTS_DIR, 'echo.md'), renderEchoMarkdown(report))
  console.log(renderEchoMarkdown(report))
})
