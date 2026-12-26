// npm run eval:retrieval
// EVAL_RETRIEVAL_MODELS=multilingual-e5-small npm run eval:retrieval   only the listed models
//
// Picks search by meaning's embedding model (ticket 26). Imports every synthetic meeting once
// through the Meeting engine (Final Transcripts and word search exactly as the app has them),
// then, per candidate model and context size, embeds every Segment with the engine's own
// embedding process and runs the hand-written queries of evals/datasets/retrieval/queries.json
// by words, by meaning and both fused, as the app ranks them. Reports recall@5 and recall@10, the
// similarity floor, model size, index time, query latency and the process footprint. Candidates
// are downloaded (checksum checked) into evals/models/, never committed. Writes
// evals/results/retrieval.json and retrieval.md.
import { existsSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createMeetingEngine, type SearchHit, type Segment } from '../../src/engine'
import {
  defaultEmbeddingWorkerPath,
  forkEmbeddingProcess,
  ProcessEmbedder,
  type StartEmbeddingProcess
} from '../../src/engine/embedder'
import {
  fuseHits,
  nearest,
  segmentTexts,
  toVectorBlob,
  type StoredVector
} from '../../src/engine/semantic-search'
import { downloadModel, type ModelFile } from '../../src/setup/model-files'
import models from '../../src/shared/models.json'
import { parseFootprint } from '../../benchmarks/lib/processes'
import {
  chooseMinSimilarity,
  firstRelevantRank,
  parseRetrievalDataset,
  pickRetrievalWinner,
  recallAt,
  renderRetrievalMarkdown,
  type RankedSegment,
  type RetrievalReport,
  type RetrievalResult
} from '../lib/retrieval'
import { untilReady } from '../lib/summary-run'
import {
  APP_MODELS_DIR,
  EVALS_DIR,
  loadSyntheticMeetings,
  machineDescription,
  macOSVersion,
  RESULTS_DIR,
  run,
  SYNTHETIC_MEETINGS_DIR
} from './environment'
import { startRefusingSummaryProvider } from './refusing-summary-provider'

interface Candidate {
  name: string
  model: ModelFile
  tokenizer: ModelFile
  queryPrefix: string
  passagePrefix: string
}

const HF = 'https://huggingface.co'

/**
 * Small multilingual sentence-embedding models with an int8 ONNX export (all share XLM-R's
 * tokenizer). bge-m3 is left out: its int8 export alone is 568 MB.
 */
const CANDIDATES: Candidate[] = [
  {
    name: 'multilingual-e5-small',
    model: {
      file: 'multilingual-e5-small-int8.onnx',
      url: `${HF}/Xenova/multilingual-e5-small/resolve/main/onnx/model_int8.onnx`,
      bytes: 118_054_593,
      sha256: '4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c'
    },
    tokenizer: {
      file: 'multilingual-e5-small-tokenizer.json',
      url: `${HF}/Xenova/multilingual-e5-small/resolve/main/tokenizer.json`,
      bytes: 17_082_730,
      sha256: '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39'
    },
    queryPrefix: 'query: ',
    passagePrefix: 'passage: '
  },
  {
    name: 'paraphrase-multilingual-MiniLM-L12-v2',
    model: {
      file: 'paraphrase-multilingual-MiniLM-L12-v2-int8.onnx',
      url: `${HF}/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/main/onnx/model_int8.onnx`,
      bytes: 118_054_609,
      sha256: 'd6ea442ff6a891daefed7c83b2f596fc5dc66bf697e4d006236f64f34bbcf4c8'
    },
    tokenizer: {
      file: 'paraphrase-multilingual-MiniLM-L12-v2-tokenizer.json',
      url: `${HF}/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/main/tokenizer.json`,
      bytes: 17_082_913,
      sha256: 'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441'
    },
    queryPrefix: '',
    passagePrefix: ''
  },
  {
    name: 'multilingual-e5-base',
    model: {
      file: 'multilingual-e5-base-int8.onnx',
      url: `${HF}/Xenova/multilingual-e5-base/resolve/main/onnx/model_int8.onnx`,
      bytes: 278_184_162,
      sha256: '9ddfd8b45086dabc59a7e1bb00463225dace8954962418b240840f2153bc87da'
    },
    tokenizer: {
      file: 'multilingual-e5-base-tokenizer.json',
      url: `${HF}/Xenova/multilingual-e5-base/resolve/main/tokenizer.json`,
      bytes: 17_082_660,
      sha256: '62c24cdc13d4c9952d63718d6c9fa4c287974249e16b7ade6d5a85e7bbb75626'
    },
    queryPrefix: 'query: ',
    passagePrefix: 'passage: '
  }
]

const CONTEXT_SEGMENTS = [0, 1, 2]
/** Floors tried, 0.00 to 0.95: e5's similarities sit high (0.75–0.9), MiniLM's spread out. */
const FLOORS = Array.from({ length: 96 }, (_, i) => i / 100)
/** As the app: meaning candidates fused with word hits, and hits shown. */
const MEANING_CANDIDATES = 20
const HYBRID_LIMIT = 50
const THREADS = 2
const CANDIDATES_DIR = join(EVALS_DIR, 'models')
const DATASET = join(EVALS_DIR, 'datasets', 'retrieval', 'queries.json')
const WHISPER_MODEL = join(APP_MODELS_DIR, models.whisper.file)
const VAD_MODEL = join(APP_MODELS_DIR, models.vad.file)

/** Meaning candidates for one query, closest first. */
type Found = { item: SearchHit; similarity: number }[]

interface ImportedMeeting {
  id: string
  meetingId: string
  segments: Segment[]
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** The embedding process, remembering its pid to read its footprint. */
function trackedProcess(): { start: StartEmbeddingProcess; pid: () => number | undefined } {
  let pid: number | undefined
  return {
    start: (workerPath) => {
      const child = forkEmbeddingProcess(workerPath)
      pid = child.pid
      return child
    },
    pid: () => pid
  }
}

async function footprintOf(pid: number): Promise<number> {
  const { stdout } = await run('footprint', ['--noCategories', '-f', 'bytes', '-p', String(pid)])
  return parseFootprint(stdout).get(pid) ?? 0
}

test('retrieval eval', async () => {
  if (!existsSync(WHISPER_MODEL))
    throw new Error(`Run npm run setup:models first (${WHISPER_MODEL})`)
  const truths = await loadSyntheticMeetings()
  const dataset = parseRetrievalDataset(
    JSON.parse(await readFile(DATASET, 'utf8')),
    new Map(truths.map((t) => [t.id, t.turns.length]))
  )
  const only = process.env.EVAL_RETRIEVAL_MODELS?.split(',')
  const candidates = CANDIDATES.filter((c) => !only || only.includes(c.name))
  for (const candidate of candidates) {
    for (const file of [candidate.model, candidate.tokenizer]) {
      if ((await downloadModel(file, CANDIDATES_DIR)) === 'downloaded') {
        console.log(`downloaded ${file.file}`)
      }
    }
  }

  const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const provider = await startRefusingSummaryProvider()
  const engine = createMeetingEngine({
    dataDir,
    transcription: {
      modelPath: WHISPER_MODEL,
      vadModelPath: existsSync(VAD_MODEL) ? VAD_MODEL : undefined
    },
    summary: { openRouterBaseUrl: provider.baseUrl, timeoutMs: 5_000 }
  })
  try {
    const imported: ImportedMeeting[] = []
    for (const truth of truths) {
      const audioPath = join(SYNTHETIC_MEETINGS_DIR, truth.audio)
      const meetingId = await untilReady(
        engine,
        async () => (await engine.importFile(audioPath)).id
      )
      const segments = engine.getMeeting(meetingId)!.finalTranscript
      imported.push({ id: truth.id, meetingId, segments })
      console.log(`  transcribed ${truth.id}: ${segments.length} Segments`)
    }
    const segmentById = new Map(
      imported.flatMap((m) => m.segments.map((s) => [s.id, { meetingId: m.meetingId, s }] as const))
    )
    const toRanked = (hit: SearchHit): RankedSegment | null => {
      if (hit.match.source !== 'segment') return null
      const { meetingId, s } = segmentById.get(hit.match.segmentId)!
      return { meetingId, startMs: s.startMs, endMs: s.endMs }
    }
    const targets = dataset.queries.map((q) => {
      const truth = truths.find((t) => t.id === q.meeting)!
      return {
        meetingId: imported.find((m) => m.id === q.meeting)!.meetingId,
        spans: q.turns.map((turn) => truth.turns[turn])
      }
    })
    const wordHits = dataset.queries.map((q) => engine.searchMeetings(q.query))
    const wordRanks = wordHits.map((hits, i) => firstRelevantRank(hits.map(toRanked), targets[i]))

    const results: RetrievalResult[] = []
    for (const candidate of candidates) {
      const modelPath = join(CANDIDATES_DIR, candidate.model.file)
      const tracked = trackedProcess()
      const embedder = new ProcessEmbedder({
        modelPath,
        tokenizerPath: join(CANDIDATES_DIR, candidate.tokenizer.file),
        maxTokens: 512,
        threads: THREADS,
        workerPath: defaultEmbeddingWorkerPath(),
        startProcess: tracked.start,
        idleTimeoutMs: 60_000,
        requestTimeoutMs: 120_000
      })
      try {
        // Load the model before timing anything.
        await embedder.embed([candidate.queryPrefix + 'aquecimento'], 'query')
        const perContext: {
          contextSegments: number
          result: Omit<RetrievalResult, 'footprintBytes'>
        }[] = []
        for (const contextSegments of CONTEXT_SEGMENTS) {
          const stored: StoredVector<SearchHit>[] = []
          let indexMs = 0
          for (const meeting of imported) {
            const texts = segmentTexts(meeting.segments, contextSegments).map(
              (text) => candidate.passagePrefix + text
            )
            const started = performance.now()
            const vectors = await embedder.embed(texts, 'index')
            indexMs += performance.now() - started
            meeting.segments.forEach((segment, i) =>
              stored.push({
                vector: toVectorBlob(vectors[i]),
                item: {
                  meetingId: meeting.meetingId,
                  meetingTitle: null,
                  meetingCreatedAt: '',
                  match: { source: 'segment', segmentId: segment.id, startMs: segment.startMs },
                  excerpt: []
                }
              })
            )
          }
          const queryMs: number[] = []
          const meaningFor = async (query: string): Promise<Found> => {
            const started = performance.now()
            const [vector] = await embedder.embed([candidate.queryPrefix + query], 'query')
            const found = nearest(vector, stored, MEANING_CANDIDATES, -1)
            queryMs.push(performance.now() - started)
            return found
          }
          const meaning: Found[] = []
          for (const q of dataset.queries) meaning.push(await meaningFor(q.query))
          const offTopic: Found[] = []
          for (const q of dataset.offTopic) offTopic.push(await meaningFor(q))

          const ranksAt = (floor: number) => {
            const kept = meaning.map((found) =>
              found.filter((f) => f.similarity >= floor).map((f) => f.item)
            )
            return {
              meaning: kept.map((hits, i) => firstRelevantRank(hits.map(toRanked), targets[i])),
              hybrid: kept.map((hits, i) =>
                firstRelevantRank(
                  fuseHits(wordHits[i], hits, HYBRID_LIMIT).map(toRanked),
                  targets[i]
                )
              )
            }
          }
          const minSimilarity = chooseMinSimilarity(
            FLOORS.map((floor) => ({
              minSimilarity: floor,
              answeredAt10: ranksAt(floor).hybrid.filter((r) => r !== null && r <= 10).length
            }))
          )
          const ranks = ranksAt(minSimilarity)
          const recall = (r: (number | null)[]) => ({ at5: recallAt(r, 5), at10: recallAt(r, 10) })
          perContext.push({
            contextSegments,
            result: {
              model: candidate.name,
              contextSegments,
              minSimilarity,
              recall: {
                words: recall(wordRanks),
                meaning: recall(ranks.meaning),
                hybrid: recall(ranks.hybrid)
              },
              offTopicHits:
                offTopic.reduce(
                  (sum, found) => sum + found.filter((f) => f.similarity >= minSimilarity).length,
                  0
                ) / offTopic.length,
              modelBytes: statSync(modelPath).size,
              indexMsPerMeeting: indexMs / imported.length,
              queryMs: median(queryMs)
            }
          })
          console.log(
            `  ${candidate.name}, context ${contextSegments}: hybrid recall@10 ` +
              `${Math.round(recallAt(ranks.hybrid, 10) * 100)}% at floor ${minSimilarity}`
          )
        }
        const pid = tracked.pid()
        const footprintBytes = pid ? await footprintOf(pid) : 0
        results.push(...perContext.map(({ result }) => ({ ...result, footprintBytes })))
      } finally {
        embedder.close()
      }
    }

    const winner = pickRetrievalWinner(results)
    const report: RetrievalReport = {
      generatedAt: new Date().toISOString(),
      machine: await machineDescription(),
      os: await macOSVersion(),
      whisperModel: models.whisper.file,
      meetings: imported.length,
      segments: imported.reduce((sum, m) => sum + m.segments.length, 0),
      queries: dataset.queries.length,
      offTopicQueries: dataset.offTopic.length,
      results,
      winner
    }
    await mkdir(RESULTS_DIR, { recursive: true })
    await writeFile(join(RESULTS_DIR, 'retrieval.json'), JSON.stringify(report, null, 2) + '\n')
    await writeFile(join(RESULTS_DIR, 'retrieval.md'), renderRetrievalMarkdown(report))
    console.log(renderRetrievalMarkdown(report))
  } finally {
    await engine.close()
    await provider.close()
    await rm(dataDir, { recursive: true, force: true })
  }
})
