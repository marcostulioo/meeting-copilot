// npm run eval:der                              clustering thresholds 0.25 to 0.80, in steps of 0.05
// EVAL_THRESHOLDS=0.5,0.6 npm run eval:der      only the listed thresholds
//
// Separates the Speakers of every synthetic meeting at each clustering threshold, with the
// engine's own separation process and models, and scores the result against the meeting's
// known Speaker turns: diarization error rate, Speakers found, and how many transcript Segments
// get the right Speaker. Each meeting is also imported once through the Meeting engine (the same
// seam as the tests) at the engine's default threshold, for its Final Transcript and an
// end-to-end check. Writes evals/results/der.json and der.md.
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import {
  createMeetingEngine,
  DEFAULT_CLUSTERING_THRESHOLD,
  type MeetingEngine,
  type Segment
} from '../../src/engine'
import { AfconvertDecoder } from '../../src/engine/audio-decoder'
import {
  defaultDiarizationWorkerPath,
  forkDiarizationProcess,
  ProcessDiarizer,
  type SpeakerTurn
} from '../../src/engine/diarizer'
import { labelSegments } from '../../src/engine/speaker-labels'
import models from '../../src/shared/models.json'
import { scoreDiarization, type Turn } from '../lib/der'
import {
  lowestDerThreshold,
  renderDerMarkdown,
  summarizeThreshold,
  type DerReport,
  type MeetingSeparation
} from '../lib/der-report'
import { parseGroundTruth, type MeetingGroundTruth } from '../lib/ground-truth'
import { scoreSegmentLabels, type SegmentLabelScore } from '../lib/segment-labels'
import {
  APP_MODELS_DIR,
  machineDescription,
  macOSVersion,
  REPO_DIR,
  RESULTS_DIR,
  run,
  SYNTHETIC_MEETINGS_DIR
} from './environment'
import { startRefusingSummaryProvider } from './refusing-summary-provider'

/** The usual DER collar (NIST RT, DIHARD's first edition, pyannote.metrics' examples). */
const COLLAR_MS = 250
/** 0.25 to 0.80: below, every meeting is split into too many voices; above, merged into too few. */
const THRESHOLDS = Array.from({ length: 12 }, (_, i) => Math.round((0.25 + i * 0.05) * 100) / 100)
const SEGMENTATION_MODEL = join(APP_MODELS_DIR, models.speakerSegmentation.file)
const EMBEDDING_MODEL = join(APP_MODELS_DIR, models.speakerEmbedding.file)
const WHISPER_MODEL = join(APP_MODELS_DIR, models.whisper.file)
const VAD_MODEL = join(APP_MODELS_DIR, models.vad.file)

/** A synthetic meeting, decoded once for every separation, and its Final Transcript. */
interface PreparedMeeting {
  truth: MeetingGroundTruth
  reference: Turn[]
  wavPath: string
  durationMs: number
  segments: Segment[]
}

async function groundTruths(): Promise<MeetingGroundTruth[]> {
  const files = (await readdir(SYNTHETIC_MEETINGS_DIR))
    .filter((f) => f.endsWith('.ground-truth.json'))
    .sort()
  return Promise.all(
    files.map(async (file) =>
      parseGroundTruth(JSON.parse(await readFile(join(SYNTHETIC_MEETINGS_DIR, file), 'utf8')))
    )
  )
}

/** Imports a file through the engine and resolves with its Meeting once it is ready. */
async function importMeeting(engine: MeetingEngine, path: string): Promise<Segment[]> {
  let meetingId: string | undefined
  const ready = new Promise<void>((resolve, reject) => {
    const unsubscribe = engine.subscribe((event) => {
      if (event.type !== 'meeting-stage-changed' || event.meetingId !== meetingId) return
      if (event.stage === 'ready') {
        unsubscribe()
        resolve()
      } else if (event.stage === 'failed') {
        unsubscribe()
        reject(new Error(`Importing ${path} failed: ${event.reason}`))
      }
    })
  })
  meetingId = (await engine.importFile(path)).id
  await ready
  return engine.getMeeting(meetingId)!.finalTranscript
}

/**
 * Transcribes every meeting through the engine with Speaker separation at its default
 * threshold: the Segments the sweep relabels, and the labels the app itself would show.
 */
async function transcribeWithEngine(truths: MeetingGroundTruth[]): Promise<Segment[][]> {
  const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const provider = await startRefusingSummaryProvider()
  const engine = createMeetingEngine({
    dataDir,
    transcription: {
      modelPath: WHISPER_MODEL,
      vadModelPath: existsSync(VAD_MODEL) ? VAD_MODEL : undefined
    },
    summary: { openRouterBaseUrl: provider.baseUrl, timeoutMs: 5_000 },
    diarization: { segmentationModelPath: SEGMENTATION_MODEL, embeddingModelPath: EMBEDDING_MODEL }
  })
  try {
    const transcripts: Segment[][] = []
    for (const truth of truths) {
      transcripts.push(await importMeeting(engine, join(SYNTHETIC_MEETINGS_DIR, truth.audio)))
      console.log(`  transcribed ${truth.id}`)
    }
    return transcripts
  } finally {
    await engine.close()
    await provider.close()
    await rm(dataDir, { recursive: true, force: true })
  }
}

/** The Segments labeled from a separation's turns, exactly as the engine labels them. */
function scoreLabelsFromTurns(meeting: PreparedMeeting, turns: SpeakerTurn[]): SegmentLabelScore {
  const labels = labelSegments(meeting.segments, turns)
  return scoreSegmentLabels(
    meeting.segments.map((s) => ({ ...s, speaker: labels.get(s.id) ?? null })),
    meeting.reference
  )
}

async function separate(meeting: PreparedMeeting, threshold: number): Promise<MeetingSeparation> {
  const diarizer = new ProcessDiarizer({
    segmentationModelPath: SEGMENTATION_MODEL,
    embeddingModelPath: EMBEDDING_MODEL,
    threshold,
    workerPath: defaultDiarizationWorkerPath(),
    startProcess: forkDiarizationProcess
  })
  const started = performance.now()
  const turns = await diarizer.diarize(meeting.wavPath, {
    timeBudgetMs: 10 * 60_000,
    signal: new AbortController().signal
  })
  const separationMs = Math.round(performance.now() - started)
  const hypothesis = turns.map((t) => ({ ...t, speaker: String(t.speaker) }))
  return {
    id: meeting.truth.id,
    durationMs: meeting.durationMs,
    separationMs,
    score: scoreDiarization(meeting.reference, hypothesis, { collarMs: COLLAR_MS }),
    scoreWithoutCollar: scoreDiarization(meeting.reference, hypothesis, { collarMs: 0 }),
    scoreAfterMerges: scoreDiarization(meeting.reference, hypothesis, {
      collarMs: COLLAR_MS,
      allowMerges: true
    }),
    segmentLabels: scoreLabelsFromTurns(meeting, turns)
  }
}

function selectedThresholds(): number[] {
  const listed = process.env.EVAL_THRESHOLDS?.split(',').map((t) => Number(t.trim()))
  if (!listed) return THRESHOLDS
  if (listed.some((t) => !(t > 0 && t < 2))) {
    throw new Error(
      `EVAL_THRESHOLDS must be numbers such as 0.5,0.6; got ${process.env.EVAL_THRESHOLDS}`
    )
  }
  return listed
}

test('Diarization error rate per clustering threshold', async () => {
  const thresholds = selectedThresholds()
  for (const model of [SEGMENTATION_MODEL, EMBEDDING_MODEL, WHISPER_MODEL]) {
    if (!existsSync(model)) throw new Error(`${model} is missing: run \`npm run setup:models\``)
  }

  const truths = await groundTruths()
  console.log(`Transcribing ${truths.length} meetings (Speakers at the default threshold)`)
  const transcripts = await transcribeWithEngine(truths)

  const workDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-der-'))
  try {
    const decoder = new AfconvertDecoder()
    const meetings: PreparedMeeting[] = []
    for (const [i, truth] of truths.entries()) {
      const wavPath = join(workDir, `${truth.id}.wav`)
      const { durationMs } = await decoder.toWhisperWav(
        join(SYNTHETIC_MEETINGS_DIR, truth.audio),
        wavPath
      )
      meetings.push({
        truth,
        reference: truth.turns.map(({ speaker, startMs, endMs }) => ({ speaker, startMs, endMs })),
        wavPath,
        durationMs,
        segments: transcripts[i]
      })
    }

    const runs: DerReport['runs'] = []
    for (const threshold of thresholds) {
      const separations: MeetingSeparation[] = []
      for (const meeting of meetings) separations.push(await separate(meeting, threshold))
      const summary = summarizeThreshold(threshold, separations)
      console.log(
        `  threshold ${threshold}: DER ${(summary.der * 100).toFixed(1)}%, ` +
          `${summary.exactSpeakerCount}/${summary.meetings} exact Speaker counts`
      )
      runs.push({ threshold, meetings: separations })
    }

    const summaries = runs.map((r) => summarizeThreshold(r.threshold, r.meetings))
    const endToEnd = meetings
      .map((m) => scoreSegmentLabels(m.segments, m.reference))
      .reduce((total, s) => ({
        segments: total.segments + s.segments,
        correct: total.correct + s.correct,
        unlabeled: total.unlabeled + s.unlabeled
      }))
    const report: DerReport = {
      generatedAt: new Date().toISOString(),
      commit: (await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_DIR })).stdout.trim(),
      machine: await machineDescription(),
      os: await macOSVersion(),
      collarMs: COLLAR_MS,
      whisperModel: models.whisper.file,
      engineDefault: DEFAULT_CLUSTERING_THRESHOLD,
      lowestDer: lowestDerThreshold(summaries),
      meetings: meetings.map((m) => ({
        id: m.truth.id,
        durationMs: m.durationMs,
        speakers: m.truth.speakers.length,
        voices: m.truth.speakers.map((s) => s.voice)
      })),
      endToEnd: { threshold: DEFAULT_CLUSTERING_THRESHOLD, ...endToEnd },
      summaries,
      runs
    }
    await mkdir(RESULTS_DIR, { recursive: true })
    await writeFile(join(RESULTS_DIR, 'der.json'), `${JSON.stringify(report, null, 2)}\n`)
    await writeFile(join(RESULTS_DIR, 'der.md'), renderDerMarkdown(report))
    console.log(renderDerMarkdown(report))
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})
