// npm run eval:wer            every known Whisper model that is installed
// EVAL_MODELS=small npm run eval:wer   only the named models (comma-separated)
//
// Imports every clip of the synthetic meetings and of the FLEURS pt-BR subset through the
// Meeting engine's file import (the same seam as the tests), one at a time, and writes the
// WER and real-time factor per model to evals/results/wer.json and wer.md.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createMeetingEngine, type MeetingEngine } from '../../src/engine'
import models from '../../src/shared/models.json'
import { parseGroundTruth, referenceTranscript } from '../lib/ground-truth'
import { NORMALIZATION_SUMMARY } from '../lib/normalize'
import {
  renderWerMarkdown,
  scoreClip,
  summarizeRun,
  type ClipMeasurement,
  type ClipResult,
  type WerReport
} from '../lib/wer-report'
import type { FleursManifest } from './fleurs-manifest'
import {
  APP_MODELS_DIR,
  FLEURS_DIR,
  machineDescription,
  macOSVersion,
  REPO_DIR,
  RESULTS_DIR,
  run,
  SYNTHETIC_MEETINGS_DIR
} from './environment'

/** The Whisper models compared, by the name used in results and EVAL_MODELS. */
const KNOWN_MODELS = [
  { name: 'large-v3-turbo-q5_0', file: models.whisper.file },
  // The f16 build the q5_0 default was chosen over; not in models.json, since the app never downloads it.
  { name: 'large-v3-turbo', file: 'ggml-large-v3-turbo.bin' },
  { name: 'small', file: models.testWhisper.file }
]

/** An audio file to transcribe and the text it is known to say. */
interface Clip {
  dataset: string
  id: string
  path: string
  reference: string
}

async function syntheticMeetingClips(): Promise<Clip[]> {
  const files = (await readdir(SYNTHETIC_MEETINGS_DIR))
    .filter((f) => f.endsWith('.ground-truth.json'))
    .sort()
  return Promise.all(
    files.map(async (file) => {
      const truth = parseGroundTruth(
        JSON.parse(await readFile(join(SYNTHETIC_MEETINGS_DIR, file), 'utf8'))
      )
      return {
        dataset: 'synthetic-meetings',
        id: truth.id,
        path: join(SYNTHETIC_MEETINGS_DIR, truth.audio),
        reference: referenceTranscript(truth)
      }
    })
  )
}

async function fleursClips(): Promise<Clip[]> {
  const manifest = JSON.parse(
    await readFile(join(FLEURS_DIR, 'manifest.json'), 'utf8')
  ) as FleursManifest
  if (!Array.isArray(manifest.clips) || manifest.clips.length === 0) {
    throw new Error('evals/datasets/fleurs-pt-br/manifest.json lists no clips')
  }
  return Promise.all(
    manifest.clips.map(async (clip) => {
      const path = join(FLEURS_DIR, 'audio', clip.file)
      const audio = existsSync(path) ? await readFile(path) : undefined
      if (!audio || createHash('sha256').update(audio).digest('hex') !== clip.sha256) {
        throw new Error(
          `FLEURS clip ${clip.file} is missing or differs: run \`npm run eval:download-fleurs\``
        )
      }
      return {
        dataset: 'fleurs-pt-br',
        id: clip.file.replace(/\.wav$/, ''),
        path,
        reference: clip.reference
      }
    })
  )
}

/** Imports a file and resolves once its Meeting is ready, timing how long the Final Transcript took. */
async function transcribe(
  engine: MeetingEngine,
  path: string
): Promise<Omit<ClipMeasurement, 'dataset' | 'id' | 'reference'>> {
  let meetingId: string | undefined
  let transcribedAt: number | undefined
  const started = performance.now()
  const ready = new Promise<void>((resolve, reject) => {
    const unsubscribe = engine.subscribe((event) => {
      if (event.type !== 'meeting-stage-changed' || event.meetingId !== meetingId) return
      // The Final Transcript is stored once the Meeting leaves "transcribing" (for Speaker
      // separation, summarizing, or ready when no speech was found).
      if (event.stage !== 'transcribing') transcribedAt ??= performance.now()
      if (event.stage === 'ready' || event.stage === 'failed') {
        unsubscribe()
        if (event.stage === 'ready') resolve()
        else reject(new Error(`Transcribing ${path} failed: ${event.reason}`))
      }
    })
  })
  meetingId = (await engine.importFile(path)).id
  await ready
  const meeting = engine.getMeeting(meetingId)!
  if (!meeting.durationMs) throw new Error(`The engine read no duration for ${path}`)
  return {
    durationMs: meeting.durationMs,
    processingMs: Math.round(transcribedAt! - started),
    hypothesis: meeting.finalTranscript.map((segment) => segment.text).join(' ')
  }
}

/** A summary provider on this Mac that refuses at once: the eval measures transcription only. */
async function startRefusingSummaryProvider(): Promise<{
  baseUrl: string
  close: () => Promise<void>
}> {
  const server = createServer((_, response) => {
    response.statusCode = 503
    response.end('{"error":{"message":"summaries are not part of the WER eval"}}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}

async function evaluateModel(
  modelPath: string,
  clips: Clip[],
  summaryBaseUrl: string
): Promise<ClipResult[]> {
  const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const vadModelPath = join(APP_MODELS_DIR, models.vad.file)
  const engine = createMeetingEngine({
    dataDir,
    transcription: { modelPath, vadModelPath: existsSync(vadModelPath) ? vadModelPath : undefined },
    // A fresh data folder has default Settings (OpenRouter) and no API key; any request that
    // would reach OpenRouter goes to the local stub instead.
    summary: { openRouterBaseUrl: summaryBaseUrl, timeoutMs: 5_000 }
  })
  try {
    // Untimed warm-up, so whisper-server's start and model load are not charged to the first clip.
    await transcribe(engine, join(REPO_DIR, 'tests', 'fixtures', 'planning-pt-br.m4a'))
    const results: ClipResult[] = []
    for (const clip of clips) {
      const measured = await transcribe(engine, clip.path)
      const result = scoreClip({
        dataset: clip.dataset,
        id: clip.id,
        reference: clip.reference,
        ...measured
      })
      console.log(`  ${clip.dataset}/${clip.id}: WER ${(result.wer * 100).toFixed(1)}%`)
      results.push(result)
    }
    return results
  } finally {
    await engine.close()
    await rm(dataDir, { recursive: true, force: true })
  }
}

test('WER and real-time factor per Whisper model', async () => {
  const wanted = process.env.EVAL_MODELS?.split(',').map((name) => name.trim())
  const unknown = wanted?.filter((name) => !KNOWN_MODELS.some((m) => m.name === name)) ?? []
  if (unknown.length)
    throw new Error(
      `Unknown model(s) ${unknown.join(', ')}; known: ${KNOWN_MODELS.map((m) => m.name).join(', ')}`
    )
  const selected = KNOWN_MODELS.filter((m) => !wanted || wanted.includes(m.name)).filter((m) => {
    const installed = existsSync(join(APP_MODELS_DIR, m.file))
    if (!installed) console.warn(`Skipping ${m.name}: ${m.file} is not in ${APP_MODELS_DIR}`)
    return installed
  })
  if (selected.length === 0)
    throw new Error('No Whisper model to evaluate: run `npm run setup:models`')

  const clips = [...(await syntheticMeetingClips()), ...(await fleursClips())]
  const provider = await startRefusingSummaryProvider()
  const runs: WerReport['runs'] = []
  try {
    for (const model of selected) {
      console.log(`${model.name}: ${clips.length} clips`)
      runs.push({
        model: model.name,
        clips: await evaluateModel(join(APP_MODELS_DIR, model.file), clips, provider.baseUrl)
      })
    }
  } finally {
    await provider.close()
  }

  const report: WerReport = {
    generatedAt: new Date().toISOString(),
    commit: (await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_DIR })).stdout.trim(),
    machine: await machineDescription(),
    os: await macOSVersion(),
    normalization: NORMALIZATION_SUMMARY,
    summaries: runs.flatMap((r) => summarizeRun(r.model, r.clips)),
    runs
  }
  await mkdir(RESULTS_DIR, { recursive: true })
  await writeFile(join(RESULTS_DIR, 'wer.json'), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(join(RESULTS_DIR, 'wer.md'), renderWerMarkdown(report))
  console.log(renderWerMarkdown(report))
})
