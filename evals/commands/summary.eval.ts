// npm run eval:summary              estimates what the run costs and stops: nothing is sent
// npm run eval:summary -- --yes     runs it, calling OpenRouter with OPENROUTER_API_KEY
// EVAL_MODELS=a/b,c/d               only these models (default: CANDIDATES below)
// EVAL_RUNS=1                       Summaries of each meeting per model (default 3)
// EVAL_SUMMARY_UPSTREAM=http://127.0.0.1:…/v1   a local OpenAI-compatible server instead of
//                                   OpenRouter, to try the harness for free (results not written)
// EVAL_SUMMARY_PROVIDER=groq        summarizes through Groq instead (GROQ_CANDIDATES, GROQ_API_KEY);
//                                   needs EVAL_GROQ_ZDR_CONFIRMED=yes once Zero Data Retention is on
//                                   in the Groq console (results: summary-groq.json and .md)
//
// Started through scripts/eval-summary.mts, which turns --yes into EVAL_SUMMARY_CONFIRMED=yes.
// Imports each synthetic meeting through the Meeting engine (Whisper, Speaker separation), then
// has the engine summarize every meeting with each model, exactly as the app does (privacy
// routing included), through a local relay that records usage, cost and latency. Scores go to
// evals/results/summary.json and summary.md.
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createMeetingEngine, type Segment } from '../../src/engine'
import {
  GROQ_BASE_URL,
  OPENROUTER_BASE_URL,
  summaryRequestBody
} from '../../src/engine/summary-provider'
import models from '../../src/shared/models.json'
import type { MeetingGroundTruth } from '../lib/ground-truth'
import { MATCH_THRESHOLD } from '../lib/item-matching'
import {
  estimateCost,
  estimateTokens,
  groqPricing,
  modelPricing,
  type CostEstimate,
  type ModelPricing
} from '../lib/summary-cost'
import { SummaryRelay } from '../lib/summary-relay'
import {
  pickWinner,
  renderSummaryMarkdown,
  summarizeModel,
  type SummaryReport
} from '../lib/summary-report'
import { summarizeMeetings, transcribeMeetings } from '../lib/summary-run'
import {
  APP_MODELS_DIR,
  loadSyntheticMeetings,
  machineDescription,
  macOSVersion,
  REPO_DIR,
  RESULTS_DIR,
  run,
  SYNTHETIC_MEETINGS_DIR
} from './environment'

/**
 * Open-weight models with zero-data-retention endpoints that support structured outputs on
 * OpenRouter (checked on 2026-12-22 against GET /api/v1/endpoints/zdr). Why each one: see
 * evals/README.md.
 */
const CANDIDATES = [
  'deepseek/deepseek-v4.1-flash', // the provisional default
  'z-ai/glm-5.3-flash',
  'google/gemma-4-31b-it'
]

/**
 * Groq production models with strict JSON Schema output (console.groq.com/docs/structured-outputs,
 * checked on 2026-12-29); the first is the app's default for Groq.
 */
const GROQ_CANDIDATES = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']

/** OpenRouter's public list of zero-data-retention endpoints, with prices. Needs no key. */
const ZDR_ENDPOINTS_URL = 'https://openrouter.ai/api/v1/endpoints/zdr'

/**
 * Assumed completion tokens per Summary for the estimate: a Summary's JSON runs 500 to 1,000
 * tokens, and models that reason before answering spend more. The real counts are in the results.
 */
const ASSUMED_COMPLETION_TOKENS = 3_000

const WHISPER_MODEL = { name: 'large-v3-turbo-q5_0', file: models.whisper.file }

/** The meeting's script as the Segments of a perfect transcript, to size its prompt. */
function scriptSegments(truth: MeetingGroundTruth): Segment[] {
  const labels = new Map<string, string>()
  return truth.turns.map((turn, index) => {
    if (!labels.has(turn.speaker)) labels.set(turn.speaker, `Speaker ${labels.size + 1}`)
    return {
      id: index + 1,
      channel: null,
      speaker: labels.get(turn.speaker)!,
      startMs: turn.startMs,
      endMs: turn.endMs,
      text: turn.text
    }
  })
}

const usd = (value: number): string => `$${value.toFixed(4)}`

function printEstimate(estimates: CostEstimate[], pricings: ModelPricing[], groq: boolean): void {
  console.log(
    '\nEstimated cost (prompt at 3 characters a token, ' +
      `${ASSUMED_COMPLETION_TOKENS} completion tokens per Summary):`
  )
  for (const estimate of estimates) {
    const pricing = pricings.find((p) => p.model === estimate.model)!
    console.log(
      `  ${estimate.model}: ${estimate.summaries} Summaries, ` +
        `${estimate.promptTokens} prompt + ${estimate.completionTokens} completion tokens, ` +
        `${usd(estimate.minUsd)} to ${usd(estimate.maxUsd)} ` +
        (groq ? '(Groq)' : `(${pricing.endpoints} zero-data-retention endpoints)`)
    )
  }
  const min = estimates.reduce((sum, e) => sum + e.minUsd, 0)
  const max = estimates.reduce((sum, e) => sum + e.maxUsd, 0)
  console.log(`  Total: ${usd(min)} to ${usd(max)}\n`)
}

test('Summary quality, latency and cost per model', async () => {
  const groq = process.env.EVAL_SUMMARY_PROVIDER === 'groq'
  const provider = groq ? 'groq' : 'openrouter'
  const realBaseUrl = groq ? GROQ_BASE_URL : OPENROUTER_BASE_URL
  const upstream = (process.env.EVAL_SUMMARY_UPSTREAM || realBaseUrl).replace(/\/+$/, '')
  const toRealProvider = upstream === realBaseUrl
  const keyVariable = groq ? 'GROQ_API_KEY' : 'OPENROUTER_API_KEY'
  const modelNames =
    process.env.EVAL_MODELS?.split(',').map((m) => m.trim()) ??
    (groq ? GROQ_CANDIDATES : CANDIDATES)
  const runs = Number(process.env.EVAL_RUNS ?? 3)
  if (!Number.isInteger(runs) || runs < 1) throw new Error('EVAL_RUNS must be a whole number ≥ 1')

  const meetings = await loadSyntheticMeetings()
  let pricings: ModelPricing[]
  if (groq) {
    pricings = modelNames.map(groqPricing)
  } else {
    const response = await fetch(ZDR_ENDPOINTS_URL)
    if (!response.ok) throw new Error(`${ZDR_ENDPOINTS_URL} answered HTTP ${response.status}`)
    const listing: unknown = await response.json()
    pricings = modelNames.map((model) => modelPricing(listing, model))
  }
  const estimates = pricings.map((pricing) =>
    estimateCost(pricing, {
      promptTokens: meetings.map((truth) =>
        estimateTokens(
          JSON.stringify(
            summaryRequestBody(
              { segments: scriptSegments(truth), userNotes: '' },
              { model: pricing.model, openRouter: !groq }
            )
          )
        )
      ),
      completionTokens: ASSUMED_COMPLETION_TOKENS,
      runs
    })
  )
  printEstimate(estimates, pricings, groq)

  if (process.env.EVAL_SUMMARY_CONFIRMED !== 'yes') {
    console.log(`Nothing was sent. To run it: ${keyVariable}=… npm run eval:summary -- --yes`)
    return
  }
  const apiKey = process.env[keyVariable] || (toRealProvider ? undefined : 'dry-run')
  if (!apiKey) {
    throw new Error(
      `Set ${keyVariable} (or put it in .env) to call ${groq ? 'Groq' : 'OpenRouter'}`
    )
  }
  // The app sends Groq nothing until the User confirms ZDR; the eval asks the same of whoever runs it.
  if (groq && toRealProvider && process.env.EVAL_GROQ_ZDR_CONFIRMED !== 'yes') {
    throw new Error(
      'Turn on Zero Data Retention in the Groq console (Settings › Data Controls), then run ' +
        'again with EVAL_GROQ_ZDR_CONFIRMED=yes'
    )
  }
  const whisperModelPath = join(APP_MODELS_DIR, WHISPER_MODEL.file)
  if (!existsSync(whisperModelPath)) {
    throw new Error(`${whisperModelPath} is missing: run \`npm run setup:models\``)
  }
  const optionalModel = (file: string): string | undefined =>
    existsSync(join(APP_MODELS_DIR, file)) ? join(APP_MODELS_DIR, file) : undefined
  const segmentation = optionalModel(models.speakerSegmentation.file)
  const embedding = optionalModel(models.speakerEmbedding.file)
  const speakerSeparation = !!segmentation && !!embedding
  if (!speakerSeparation) console.warn('Speaker separation models missing: Segments get no Speaker')

  const relay = await SummaryRelay.start({ provider })
  const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-eval-'))
  const engine = createMeetingEngine({
    dataDir,
    transcription: {
      modelPath: whisperModelPath,
      vadModelPath: optionalModel(models.vad.file)
    },
    summary: groq
      ? { groqBaseUrl: relay.baseUrl, environmentGroqApiKey: apiKey }
      : { openRouterBaseUrl: relay.baseUrl, environmentApiKey: apiKey },
    ...(speakerSeparation && {
      diarization: { segmentationModelPath: segmentation!, embeddingModelPath: embedding! }
    })
  })
  let attempts: SummaryReport['attempts']
  try {
    // Each import's own Summary then reaches the relay too, which refuses it before any call.
    if (groq) engine.updateSettings({ summaryProvider: 'groq', groqZdrConfirmed: true })
    console.log(`Transcribing ${meetings.length} meetings with Whisper ${WHISPER_MODEL.name}`)
    const transcribed = await transcribeMeetings(
      engine,
      relay,
      meetings.map((truth) => ({ truth, audioPath: join(SYNTHETIC_MEETINGS_DIR, truth.audio) })),
      console.log
    )
    console.log(`Summarizing through ${upstream}`)
    attempts = await summarizeMeetings(engine, relay, upstream, transcribed, {
      models: pricings,
      runs,
      log: console.log,
      provider
    })
  } finally {
    await engine.close()
    await relay.close()
    await rm(dataDir, { recursive: true, force: true })
  }

  const results = pricings.map((p) =>
    summarizeModel(
      p.model,
      attempts.filter((a) => a.model === p.model)
    )
  )
  const report: SummaryReport = {
    generatedAt: new Date().toISOString(),
    commit: (await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_DIR })).stdout.trim(),
    machine: await machineDescription(),
    os: await macOSVersion(),
    whisperModel: WHISPER_MODEL.name,
    speakerSeparation,
    runs,
    matchThreshold: MATCH_THRESHOLD,
    estimate: estimates,
    models: results,
    winner: pickWinner(results),
    attempts
  }
  const markdown = renderSummaryMarkdown(report)
  console.log(markdown)
  if (!toRealProvider) {
    console.log(
      `Not written to evals/results/: the Summaries came from ${upstream}, not ${realBaseUrl}`
    )
    return
  }
  const name = groq ? 'summary-groq' : 'summary'
  await mkdir(RESULTS_DIR, { recursive: true })
  await writeFile(join(RESULTS_DIR, `${name}.json`), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(join(RESULTS_DIR, `${name}.md`), markdown)
})
