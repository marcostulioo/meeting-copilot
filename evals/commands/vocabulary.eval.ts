// npm run eval:vocabulary                          the app's model (large-v3-turbo-q5_0) and small
// EVAL_MODELS=small npm run eval:vocabulary        only the named models (comma-separated)
//
// Imports each meeting of evals/datasets/vocabulary-meetings/ twice through the Meeting engine,
// without and then with the Vocabulary listed for it in vocabulary.json (set through Settings,
// as the User would), and writes the WER and term recall of both transcripts per model to
// evals/results/vocabulary.json and vocabulary.md. Each meeting is also measured "late": after
// three synthetic meetings that name none of its terms (~7.7 min), since Whisper decodes in
// 30 s windows and a prompt that only reached the first ones would not help a long Meeting.
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createMeetingEngine, type MeetingEngine } from '../../src/engine'
import models from '../../src/shared/models.json'
import { decodeToPcm } from '../../tests/support/pcm'
import { encodeWav } from '../lib/audio'
import { parseGroundTruth, referenceTranscript } from '../lib/ground-truth'
import {
  renderVocabularyMarkdown,
  scoreVocabularyRun,
  type VocabularyMeasurement,
  type VocabularyReport
} from '../lib/vocabulary-report'
import {
  APP_MODELS_DIR,
  machineDescription,
  macOSVersion,
  REPO_DIR,
  RESULTS_DIR,
  run,
  SYNTHETIC_MEETINGS_DIR,
  VOCABULARY_MEETINGS_DIR
} from './environment'
import { startRefusingSummaryProvider } from './refusing-summary-provider'

const KNOWN_MODELS = [
  { name: 'large-v3-turbo-q5_0', file: models.whisper.file },
  { name: 'small', file: models.testWhisper.file }
]

interface Meeting {
  id: string
  path: string
  reference: string
  vocabulary: string[]
}

async function vocabularyMeetings(): Promise<Meeting[]> {
  const vocabularies = JSON.parse(
    await readFile(join(VOCABULARY_MEETINGS_DIR, 'vocabulary.json'), 'utf8')
  ) as Record<string, string[]>
  const files = (await readdir(VOCABULARY_MEETINGS_DIR))
    .filter((f) => f.endsWith('.ground-truth.json'))
    .sort()
  return Promise.all(
    files.map(async (file) => {
      const truth = parseGroundTruth(
        JSON.parse(await readFile(join(VOCABULARY_MEETINGS_DIR, file), 'utf8'))
      )
      const vocabulary = vocabularies[truth.id]
      if (!vocabulary?.length) throw new Error(`vocabulary.json lists no terms for ${truth.id}`)
      return {
        id: truth.id,
        path: join(VOCABULARY_MEETINGS_DIR, truth.audio),
        reference: referenceTranscript(truth),
        vocabulary
      }
    })
  )
}

/** Synthetic meetings with none of the Vocabulary's terms, played before a meeting to test it late. */
const LEAD_IN_MEETINGS = [
  '01-sprint-planning',
  '02-incident-postmortem',
  '08-architecture-discussion'
]

/**
 * The meeting preceded by the lead-in meetings, as one WAV in `workDir`, with the reference of
 * the whole: what a long Meeting whose rare names come late looks like.
 */
async function lateVersion(meeting: Meeting, workDir: string): Promise<Meeting> {
  const leadIns = await Promise.all(
    LEAD_IN_MEETINGS.map(async (id) =>
      parseGroundTruth(
        JSON.parse(await readFile(join(SYNTHETIC_MEETINGS_DIR, `${id}.ground-truth.json`), 'utf8'))
      )
    )
  )
  const pieces = [
    ...(await Promise.all(
      leadIns.map((truth) => decodeToPcm(join(SYNTHETIC_MEETINGS_DIR, truth.audio)))
    )),
    await decodeToPcm(meeting.path)
  ]
  const samples = new Int16Array(pieces.reduce((total, piece) => total + piece.length, 0))
  let offset = 0
  for (const piece of pieces) {
    samples.set(piece, offset)
    offset += piece.length
  }
  const path = join(workDir, `${meeting.id}-late.wav`)
  await writeFile(path, encodeWav(samples, 16_000))
  const leadInMinutes = (offset - pieces.at(-1)!.length) / 16_000 / 60
  return {
    id: `${meeting.id}, after ${leadInMinutes.toFixed(1)} min of other meetings`,
    path,
    reference: [...leadIns.map(referenceTranscript), meeting.reference].join(' '),
    vocabulary: meeting.vocabulary
  }
}

/** Imports a file and resolves with its Final Transcript as one text. */
async function transcribe(engine: MeetingEngine, path: string): Promise<string> {
  let meetingId: string | undefined
  const ready = new Promise<void>((resolve, reject) => {
    const unsubscribe = engine.subscribe((event) => {
      if (event.type !== 'meeting-stage-changed' || event.meetingId !== meetingId) return
      if (event.stage === 'ready' || event.stage === 'failed') {
        unsubscribe()
        if (event.stage === 'ready') resolve()
        else reject(new Error(`Transcribing ${path} failed: ${event.reason}`))
      }
    })
  })
  meetingId = (await engine.importFile(path)).id
  await ready
  return engine
    .getMeeting(meetingId)!
    .finalTranscript.map((segment) => segment.text)
    .join(' ')
}

async function measure(
  modelPath: string,
  meetings: Meeting[],
  summaryBaseUrl: string
): Promise<VocabularyMeasurement[]> {
  const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const vadModelPath = join(APP_MODELS_DIR, models.vad.file)
  const engine = createMeetingEngine({
    dataDir,
    transcription: { modelPath, vadModelPath: existsSync(vadModelPath) ? vadModelPath : undefined },
    summary: { openRouterBaseUrl: summaryBaseUrl, timeoutMs: 5_000 }
  })
  try {
    const measurements: VocabularyMeasurement[] = []
    for (const meeting of meetings) {
      engine.updateSettings({ vocabulary: [] })
      const withoutVocabulary = await transcribe(engine, meeting.path)
      const { vocabularyInPrompt } = engine.updateSettings({ vocabulary: meeting.vocabulary })
      if (vocabularyInPrompt < meeting.vocabulary.length) {
        throw new Error(`The Vocabulary of ${meeting.id} does not all fit the prompt`)
      }
      const withVocabulary = await transcribe(engine, meeting.path)
      console.log(`  ${meeting.id}: transcribed without and with its Vocabulary`)
      measurements.push({ ...meeting, withoutVocabulary, withVocabulary })
    }
    return measurements
  } finally {
    await engine.close()
    await rm(dataDir, { recursive: true, force: true })
  }
}

test('WER and term recall without and with the Vocabulary', async () => {
  const wanted = process.env.EVAL_MODELS?.split(',').map((name) => name.trim())
  const selected = KNOWN_MODELS.filter((m) => !wanted || wanted.includes(m.name)).filter((m) => {
    const installed = existsSync(join(APP_MODELS_DIR, m.file))
    if (!installed) console.warn(`Skipping ${m.name}: ${m.file} is not in ${APP_MODELS_DIR}`)
    return installed
  })
  if (selected.length === 0) {
    throw new Error(
      `No Whisper model to evaluate (known: ${KNOWN_MODELS.map((m) => m.name).join(', ')}): ` +
        'run `npm run setup:models`'
    )
  }

  const workDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const meetings = await vocabularyMeetings()
  for (const meeting of [...meetings]) meetings.push(await lateVersion(meeting, workDir))
  const provider = await startRefusingSummaryProvider()
  const runs: VocabularyReport['runs'] = []
  try {
    for (const model of selected) {
      console.log(`${model.name}: ${meetings.length} meeting(s)`)
      const measurements = await measure(
        join(APP_MODELS_DIR, model.file),
        meetings,
        provider.baseUrl
      )
      runs.push(scoreVocabularyRun(model.name, measurements))
    }
  } finally {
    await provider.close()
    await rm(workDir, { recursive: true, force: true })
  }

  const report: VocabularyReport = {
    generatedAt: new Date().toISOString(),
    commit: (await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_DIR })).stdout.trim(),
    machine: await machineDescription(),
    os: await macOSVersion(),
    runs
  }
  await mkdir(RESULTS_DIR, { recursive: true })
  await writeFile(join(RESULTS_DIR, 'vocabulary.json'), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(join(RESULTS_DIR, 'vocabulary.md'), renderVocabularyMarkdown(report))
  console.log(renderVocabularyMarkdown(report))
})
