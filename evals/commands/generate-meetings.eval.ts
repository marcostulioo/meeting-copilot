// npm run eval:generate-meetings
//
// Voices every script in evals/datasets/synthetic-meetings/scripts/ and
// evals/datasets/vocabulary-meetings/scripts/ with macOS `say` (one voice per speaker) and
// writes, next to each scripts folder, the meeting's audio (<id>.m4a) and its ground truth
// (<id>.ground-truth.json) with each turn's time range.
// A meeting's committed audio is kept unless its turns (text, voice, rate, timing) changed.
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { decodeWav, encodeWav, layOutTurns, trimSilence } from '../lib/audio'
import {
  buildGroundTruth,
  parseGroundTruth,
  parseMeetingScript,
  type MeetingGroundTruth,
  type MeetingScript
} from '../lib/ground-truth'
import { resolveVoice } from '../lib/voices'
import { macOSVersion, run, SYNTHETIC_MEETINGS_DIR, VOCABULARY_MEETINGS_DIR } from './environment'

const SAMPLE_RATE = 16_000
const VOICE_LOCALE = 'pt_BR'
/** Samples at or below this magnitude count as silence when trimming each turn. */
const SILENCE_THRESHOLD = 64
/** Short, varied pauses between turns (350–750 ms), the same on every run. */
const pauseAfterTurn = (turn: number): number => 350 + ((turn * 7) % 5) * 100
const LEADING_MS = 500
const TRAILING_MS = 800
/** AAC keeps the committed audio small (~240 KB per minute) and is what import reads. */
const AAC_BITRATE = 32_000

async function voiceTurn(
  text: string,
  voice: string,
  rate: number,
  wavPath: string
): Promise<Int16Array> {
  await run('say', [
    '-v',
    voice,
    '-r',
    String(rate),
    '--file-format=WAVE',
    `--data-format=LEI16@${SAMPLE_RATE}`,
    '-o',
    wavPath,
    text
  ])
  const audio = decodeWav(await readFile(wavPath))
  if (audio.sampleRate !== SAMPLE_RATE) throw new Error(`say wrote ${audio.sampleRate} Hz audio`)
  const speech = trimSilence(audio.samples, SILENCE_THRESHOLD)
  if (speech.length === 0) throw new Error(`say produced silence for "${text}"`)
  return speech
}

/**
 * Whether the audio already committed for this meeting renders the same turns: same text,
 * voices, rates and time ranges. `say` does not always write bit-identical samples, and the
 * m4a container stores its creation time, so re-encoding would churn the committed audio
 * even when nothing a listener (or Whisper) could notice changed.
 */
async function sameAudioAsCommitted(
  truth: MeetingGroundTruth,
  datasetDir: string
): Promise<boolean> {
  const audioPath = join(datasetDir, truth.audio)
  const truthPath = join(datasetDir, `${truth.id}.ground-truth.json`)
  if (!existsSync(audioPath) || !existsSync(truthPath)) return false
  let committed: MeetingGroundTruth
  try {
    committed = parseGroundTruth(JSON.parse(await readFile(truthPath, 'utf8')))
  } catch {
    return false // e.g. written by an older format: render it again
  }
  const rendering = (t: MeetingGroundTruth): string =>
    JSON.stringify([t.durationMs, t.turns, t.speakers, t.generatedWith.voices])
  return rendering(committed) === rendering(truth)
}

async function generate(
  script: MeetingScript,
  datasetDir: string,
  sayListing: string,
  os: string,
  workDir: string
): Promise<void> {
  const voices = Object.fromEntries(
    script.speakers.map((p) => [p.id, resolveVoice(sayListing, p.voice, VOICE_LOCALE)])
  )
  const rates = Object.fromEntries(script.speakers.map((p) => [p.id, p.rate]))
  const turnWav = join(workDir, 'turn.wav')
  const turns: Int16Array[] = []
  for (const turn of script.turns) {
    turns.push(await voiceTurn(turn.text, voices[turn.speaker], rates[turn.speaker], turnWav))
  }

  const { samples, timings } = layOutTurns(turns, SAMPLE_RATE, {
    leadingMs: LEADING_MS,
    pauseMs: pauseAfterTurn,
    trailingMs: TRAILING_MS
  })
  const meetingWav = join(workDir, `${script.id}.wav`)
  await writeFile(meetingWav, encodeWav(samples, SAMPLE_RATE))
  const audio = `${script.id}.m4a`
  const truth = buildGroundTruth(script, timings, {
    audio,
    durationMs: Math.round((samples.length * 1000) / SAMPLE_RATE),
    generatedWith: { generator: 'macOS say', os, voices }
  })
  if (!(await sameAudioAsCommitted(truth, datasetDir))) {
    await run('afconvert', [
      '-f',
      'm4af',
      '-d',
      'aac',
      '-b',
      String(AAC_BITRATE),
      meetingWav,
      join(datasetDir, audio)
    ])
  }
  await writeFile(
    join(datasetDir, `${script.id}.ground-truth.json`),
    `${JSON.stringify(truth, null, 2)}\n`
  )
  console.log(
    `✓ ${script.id}: ${(truth.durationMs / 60_000).toFixed(1)} min, ${truth.turns.length} turns`
  )
}

async function readScripts(datasetDir: string): Promise<MeetingScript[]> {
  const scriptsDir = join(datasetDir, 'scripts')
  const files = (await readdir(scriptsDir)).filter((f) => f.endsWith('.json')).sort()
  return Promise.all(
    files.map(async (file) => {
      const script = parseMeetingScript(JSON.parse(await readFile(join(scriptsDir, file), 'utf8')))
      if (`${script.id}.json` !== file)
        throw new Error(`${file} has id "${script.id}"; they must match`)
      return script
    })
  )
}

test('generate the synthetic meetings', async () => {
  const { stdout: sayListing } = await run('say', ['-v', '?'])
  const os = await macOSVersion()
  const workDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  try {
    for (const datasetDir of [SYNTHETIC_MEETINGS_DIR, VOCABULARY_MEETINGS_DIR]) {
      for (const script of await readScripts(datasetDir)) {
        await generate(script, datasetDir, sayListing, os, workDir)
      }
    }
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})
