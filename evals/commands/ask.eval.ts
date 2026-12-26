// npm run eval:ask              the free part only, then the estimated cost of the paid part
// npm run eval:ask -- --yes     both parts, calling OpenRouter with OPENROUTER_API_KEY
// EVAL_MODEL=a/b                the model the paid part asks (default: the app's default model)
// EVAL_RUNS=2                   Answers to every Question in the paid part (default 1)
// EVAL_ASK_UPSTREAM=http://127.0.0.1:…/v1   a local OpenAI-compatible server instead of
//                               OpenRouter, to try the paid part for free (results not written)
//
// Started through scripts/eval-ask.mts, which turns --yes into EVAL_ASK_CONFIRMED=yes. Imports
// each synthetic meeting through the Meeting engine (Whisper, Speaker separation, search by
// meaning indexing it), names it with its title, then asks every Question of
// evals/datasets/ask/questions.json through `askMeetings`, exactly as the app asks it, behind a
// local relay:
// - free part: the relay passes Questions to a stand-in on this Mac that records the request and
//   answers "no claims". Scores whether the Segments sent hold the answer.
// - paid part (--yes): the relay passes them to OpenRouter (the engine's privacy routing
//   checked) and records usage and latency. Scores the Answers.
// Writes evals/results/ask.json and ask.md.
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createMeetingEngine, DEFAULT_SUMMARY_MODEL, type Answer } from '../../src/engine'
import { OPENROUTER_BASE_URL } from '../../src/engine/summary-provider'
import models from '../../src/shared/models.json'
import {
  parseAskDataset,
  renderAskMarkdown,
  scoreAnswer,
  scoreRetrieval,
  sentSegmentIds,
  summarizeAnswers,
  summarizeRetrieval,
  type AnswerAttempt,
  type AnswerTarget,
  type AskReport,
  type RetrievalOutcome,
  type SegmentPlace
} from '../lib/ask'
import {
  estimateCost,
  estimateTokens,
  modelPricing,
  summaryCost,
  type ModelPricing
} from '../lib/summary-cost'
import { SummaryRelay } from '../lib/summary-relay'
import { untilReady } from '../lib/summary-run'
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

const DATASET = join(EVALS_DIR, 'datasets', 'ask', 'questions.json')
const ZDR_ENDPOINTS_URL = 'https://openrouter.ai/api/v1/endpoints/zdr'
/**
 * Assumed completion tokens per Answer for the estimate: a few short claims run 100 to 300
 * tokens, and models that reason before answering spend more. The real counts are in the results.
 */
const ASSUMED_COMPLETION_TOKENS = 1_500

/**
 * A provider on this Mac for the free part: records each Question's request and answers that the
 * excerpts hold no answer (so the engine returns "not found" and nothing is paid). Anything else
 * (the Summary each import asks for) is refused.
 */
async function startRecordingProvider(): Promise<{
  baseUrl: string
  takeQuestions: () => Record<string, unknown>[]
  close: () => Promise<void>
}> {
  let questions: Record<string, unknown>[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      const format = body.response_format as { json_schema?: { name?: string } } | undefined
      if (format?.json_schema?.name !== 'meeting_answer') {
        response.writeHead(503).end('{"error":{"message":"summaries are not part of this eval"}}')
        return
      }
      questions.push(body)
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          model: 'recording-provider',
          choices: [{ message: { content: '{"claims":[]}' } }]
        })
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    takeQuestions: () => {
      const taken = questions
      questions = []
      return taken
    },
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}

const usd = (value: number): string => `$${value.toFixed(4)}`

test('Questions: retrieval, then Answers with --yes', async () => {
  const confirmed = process.env.EVAL_ASK_CONFIRMED === 'yes'
  const upstream = (process.env.EVAL_ASK_UPSTREAM || OPENROUTER_BASE_URL).replace(/\/+$/, '')
  const toOpenRouter = upstream === OPENROUTER_BASE_URL
  const model = process.env.EVAL_MODEL?.trim() || DEFAULT_SUMMARY_MODEL
  const runs = Number(process.env.EVAL_RUNS ?? 1)
  if (!Number.isInteger(runs) || runs < 1) throw new Error('EVAL_RUNS must be a whole number ≥ 1')
  const apiKey = process.env.OPENROUTER_API_KEY || (toOpenRouter ? undefined : 'dry-run')
  if (confirmed && !apiKey) {
    throw new Error('Set OPENROUTER_API_KEY (or put it in .env) to call OpenRouter')
  }

  const whisperModelPath = join(APP_MODELS_DIR, models.whisper.file)
  const embeddingModelPath = join(APP_MODELS_DIR, models.embedding.model.file)
  const tokenizerPath = join(APP_MODELS_DIR, models.embedding.tokenizer.file)
  for (const path of [whisperModelPath, embeddingModelPath, tokenizerPath]) {
    if (!existsSync(path)) throw new Error(`${path} is missing: run \`npm run setup:models\``)
  }
  const optionalModel = (file: string): string | undefined =>
    existsSync(join(APP_MODELS_DIR, file)) ? join(APP_MODELS_DIR, file) : undefined
  const segmentation = optionalModel(models.speakerSegmentation.file)
  const speakerEmbedding = optionalModel(models.speakerEmbedding.file)
  const speakerSeparation = !!segmentation && !!speakerEmbedding

  const truths = await loadSyntheticMeetings()
  const dataset = parseAskDataset(
    JSON.parse(await readFile(DATASET, 'utf8')),
    new Map(truths.map((t) => [t.id, t.turns.length]))
  )

  const relay = await SummaryRelay.start()
  const recorder = await startRecordingProvider()
  const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const engine = createMeetingEngine({
    dataDir,
    transcription: {
      modelPath: whisperModelPath,
      vadModelPath: optionalModel(models.vad.file),
      // Search by meaning indexes once whisper-server has stopped.
      idleTimeoutMs: 1_000
    },
    // The free part needs a key too, or the engine refuses before it searches; the stand-in
    // on this Mac is the only one that sees it then.
    summary: { openRouterBaseUrl: relay.baseUrl, environmentApiKey: apiKey ?? 'free-part' },
    ...(speakerSeparation && {
      diarization: { segmentationModelPath: segmentation!, embeddingModelPath: speakerEmbedding! }
    }),
    embedding: {
      modelPath: embeddingModelPath,
      tokenizerPath,
      modelName: models.embedding.name,
      queryPrefix: models.embedding.queryPrefix,
      passagePrefix: models.embedding.passagePrefix,
      maxTokens: models.embedding.maxTokens,
      minSimilarity: models.embedding.minSimilarity,
      questionMinSimilarity: models.embedding.questionMinSimilarity,
      contextSegments: models.embedding.contextSegments
    }
  })
  let report: AskReport
  try {
    // Importing: every Summary is refused, so no model is called.
    relay.setUpstream(null)
    const indexed = new Set<string>()
    engine.subscribe((event) => {
      if (event.type === 'meeting-indexed') indexed.add(event.meetingId)
    })
    const meetingIds = new Map<string, string>()
    const segments = new Map<number, SegmentPlace>()
    for (const truth of truths) {
      const audioPath = join(SYNTHETIC_MEETINGS_DIR, truth.audio)
      const meetingId = await untilReady(
        engine,
        async () => (await engine.importFile(audioPath)).id
      )
      // As the Summary would have named it.
      engine.renameMeeting(meetingId, truth.title)
      meetingIds.set(truth.id, meetingId)
      for (const s of engine.getMeeting(meetingId)!.finalTranscript) {
        segments.set(s.id, { meetingId, startMs: s.startMs, endMs: s.endMs })
      }
      console.log(`  transcribed ${truth.id}`)
    }
    const deadline = Date.now() + 5 * 60_000
    while (indexed.size < truths.length) {
      if (Date.now() > deadline) throw new Error('Search by meaning did not index every meeting')
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    relay.takeCalls()

    const targetOf = (meeting: string, turns: number[]): AnswerTarget => {
      const truth = truths.find((t) => t.id === meeting)!
      return { meetingId: meetingIds.get(meeting)!, spans: turns.map((turn) => truth.turns[turn]) }
    }
    const asked = [
      ...dataset.questions.map((q) => ({
        id: q.id,
        question: q.question,
        expected: q.expected as string | null,
        target: targetOf(q.meeting, q.turns) as AnswerTarget | null
      })),
      ...dataset.offTopic.map((question, i) => ({
        id: `off${i + 1}`,
        question,
        expected: null,
        target: null
      }))
    ]

    // Free part: what each Question sends.
    relay.setUpstream(recorder.baseUrl)
    const promptTokens = new Map<string, number>()
    const retrieval: RetrievalOutcome[] = []
    for (const q of asked) {
      await engine.askMeetings(q.question)
      const [body] = recorder.takeQuestions()
      const tokens = body ? estimateTokens(JSON.stringify({ ...body, model })) : 0
      promptTokens.set(q.id, tokens)
      retrieval.push(
        scoreRetrieval(q.id, body ? sentSegmentIds(body) : [], q.target, segments, tokens)
      )
    }
    relay.takeCalls()
    const summary = summarizeRetrieval(retrieval)
    console.log(
      `Retrieval: ${Math.round(summary.recall * 100)}% found, ` +
        `${summary.meanSegmentsSent.toFixed(1)} Segments sent on average, ` +
        `${summary.offTopicSentNothing} of ${summary.offTopicQuestions} off-topic Questions sent nothing`
    )

    // The paid part's cost, from the requests just built.
    let pricing: ModelPricing | undefined
    try {
      const response = await fetch(ZDR_ENDPOINTS_URL)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      pricing = modelPricing(await response.json(), model)
      const estimate = estimateCost(pricing, {
        promptTokens: [...promptTokens.values()].filter((n) => n > 0),
        completionTokens: ASSUMED_COMPLETION_TOKENS,
        runs
      })
      console.log(
        `\nEstimated cost of the answer part (${model}, ${estimate.summaries} Answers, ` +
          `prompt at 3 characters a token, ${ASSUMED_COMPLETION_TOKENS} completion tokens each): ` +
          `${usd(estimate.minUsd)} to ${usd(estimate.maxUsd)}\n`
      )
    } catch (error) {
      if (confirmed && toOpenRouter) throw error
      console.warn(`Could not price ${model} on OpenRouter: ${(error as Error).message}`)
    }

    let answers: AskReport['answers'] = null
    if (!confirmed) {
      console.log(
        'Nothing was sent. To run the answer part: OPENROUTER_API_KEY=… npm run eval:ask -- --yes'
      )
    } else {
      relay.setUpstream(upstream)
      engine.updateSettings({ openRouterModel: model })
      const attempts: AnswerAttempt[] = []
      for (let r = 0; r < runs; r++) {
        for (const q of asked) {
          const started = performance.now()
          let answer: Answer | Error
          try {
            answer = await engine.askMeetings(q.question)
          } catch (error) {
            answer = error instanceof Error ? error : new Error(String(error))
          }
          const [call] = relay.takeCalls()
          const cost = pricing ? summaryCost(call?.usage, pricing) : null
          attempts.push(
            scoreAnswer(q, answer, segments, {
              latencyMs: call?.latencyMs ?? Math.round(performance.now() - started),
              costUsd: cost?.usd ?? null
            })
          )
          console.log(`  ${q.id}: ${attempts[attempts.length - 1].outcome}`)
        }
      }
      answers = { model, runs, summary: summarizeAnswers(attempts), attempts }
    }

    report = {
      generatedAt: new Date().toISOString(),
      commit: (await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_DIR })).stdout.trim(),
      machine: await machineDescription(),
      os: await macOSVersion(),
      whisperModel: models.whisper.file,
      embeddingModel: models.embedding.name,
      speakerSeparation,
      meetings: truths.length,
      segments: segments.size,
      questions: dataset.questions.length,
      offTopicQuestions: dataset.offTopic.length,
      retrieval: summary,
      retrievalPerQuestion: retrieval,
      answers
    }
  } finally {
    await engine.close()
    await relay.close()
    await recorder.close()
    await rm(dataDir, { recursive: true, force: true })
  }

  const markdown = renderAskMarkdown(report)
  console.log(markdown)
  if (confirmed && !toOpenRouter) {
    console.log(`Not written to evals/results/: the Answers came from ${upstream}, not OpenRouter`)
    return
  }
  await mkdir(RESULTS_DIR, { recursive: true })
  await writeFile(join(RESULTS_DIR, 'ask.json'), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(join(RESULTS_DIR, 'ask.md'), markdown)
})
