// npm run eval:generate-meetings
//
// Voices every script in evals/datasets/synthetic-meetings/scripts/ with macOS `say` (one
// voice per participant) and writes, next to the scripts folder, the meeting's audio
// (<id>.m4a) and its ground truth (<id>.ground-truth.json) with each turn's time range.
// Output is deterministic for the same macOS voices, so running it again changes nothing.
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'vitest'
import { decodeWav, encodeWav, layOutTurns, trimSilence } from '../lib/audio'
import { buildGroundTruth, parseMeetingScript, type MeetingScript } from '../lib/ground-truth'
import { resolveVoice } from '../lib/voices'
import { macOSVersion, SYNTHETIC_MEETINGS_DIR } from './paths'

const run = promisify(execFile)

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

async function generate(
  script: MeetingScript,
  sayListing: string,
  os: string,
  workDir: string
): Promise<void> {
  const voices = Object.fromEntries(
    script.participants.map((p) => [p.id, resolveVoice(sayListing, p.voice, VOICE_LOCALE)])
  )
  const rates = Object.fromEntries(script.participants.map((p) => [p.id, p.rate]))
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
  await run('afconvert', [
    '-f',
    'm4af',
    '-d',
    'aac',
    '-b',
    String(AAC_BITRATE),
    meetingWav,
    join(SYNTHETIC_MEETINGS_DIR, audio)
  ])

  const truth = buildGroundTruth(script, timings, {
    audio,
    durationMs: Math.round((samples.length * 1000) / SAMPLE_RATE),
    generator: 'macOS say',
    os,
    voices
  })
  await writeFile(
    join(SYNTHETIC_MEETINGS_DIR, `${script.id}.ground-truth.json`),
    `${JSON.stringify(truth, null, 2)}\n`
  )
  console.log(
    `✓ ${script.id}: ${(truth.durationMs / 60_000).toFixed(1)} min, ${truth.turns.length} turns`
  )
}

test('generate the synthetic meetings', async () => {
  const scriptsDir = join(SYNTHETIC_MEETINGS_DIR, 'scripts')
  const files = (await readdir(scriptsDir)).filter((f) => f.endsWith('.json')).sort()
  const scripts = await Promise.all(
    files.map(async (file) => {
      const script = parseMeetingScript(JSON.parse(await readFile(join(scriptsDir, file), 'utf8')))
      if (`${script.id}.json` !== file)
        throw new Error(`${file} has id "${script.id}"; they must match`)
      return script
    })
  )
  const { stdout: sayListing } = await run('say', ['-v', '?'])
  const os = await macOSVersion()
  const workDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  try {
    for (const script of scripts) await generate(script, sayListing, os, workDir)
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})
