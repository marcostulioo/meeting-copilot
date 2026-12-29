// What the summary eval costs: an estimate before any call, from OpenRouter's public list of
// zero-data-retention endpoints (no API key needed) and the prompt sizes, and what each
// Summary actually cost, from the usage OpenRouter returns with every answer.

/** Parameters every endpoint must honor for the engine's request (it sends require_parameters). */
const REQUIRED_PARAMETERS = ['temperature', 'response_format', 'structured_outputs']

export interface PriceRange {
  min: number
  max: number
}

/** What a model costs on the endpoints OpenRouter may route the engine's requests to. */
export interface ModelPricing {
  model: string
  /** Zero-data-retention endpoints that accept the engine's request. */
  endpoints: number
  promptUsdPerToken: PriceRange
  completionUsdPerToken: PriceRange
}

interface ZdrEndpoint {
  model_id?: unknown
  pricing?: { prompt?: unknown; completion?: unknown }
  supported_parameters?: unknown
}

const range = (values: number[]): PriceRange => ({
  min: Math.min(...values),
  max: Math.max(...values)
})

/**
 * The price range of `model` over the endpoints in `listing` (the answer of GET
 * https://openrouter.ai/api/v1/endpoints/zdr) that support every parameter the engine sends.
 * OpenRouter picks among them per request, so a Summary costs somewhere in this range.
 */
export function modelPricing(listing: unknown, model: string): ModelPricing {
  const data = (listing as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) throw new Error('Unexpected answer from OpenRouter’s endpoint list')
  const endpoints = (data as ZdrEndpoint[]).filter(
    (e) =>
      e.model_id === model &&
      Array.isArray(e.supported_parameters) &&
      REQUIRED_PARAMETERS.every((p) => (e.supported_parameters as unknown[]).includes(p))
  )
  if (endpoints.length === 0) {
    throw new Error(
      `${model} has no zero-data-retention endpoint with structured outputs on OpenRouter`
    )
  }
  return {
    model,
    endpoints: endpoints.length,
    promptUsdPerToken: range(endpoints.map((e) => Number(e.pricing?.prompt))),
    completionUsdPerToken: range(endpoints.map((e) => Number(e.pricing?.completion)))
  }
}

/**
 * Groq's prices in USD per million tokens (input, output), from console.groq.com/docs/models,
 * checked on 2026-12-29. Groq publishes no price API, so a model the eval targets on Groq must be
 * listed here.
 */
const GROQ_PRICES: Record<string, { prompt: number; completion: number }> = {
  'openai/gpt-oss-120b': { prompt: 0.33, completion: 0.71 },
  'openai/gpt-oss-20b': { prompt: 0.17, completion: 0.36 }
}

/** What `model` costs on Groq: one endpoint, one price (Groq serves its models itself). */
export function groqPricing(model: string): ModelPricing {
  const price = GROQ_PRICES[model]
  if (!price) {
    throw new Error(
      `No Groq price known for ${model}: add it to GROQ_PRICES in evals/lib/summary-cost.ts`
    )
  }
  const perToken = (usdPerMillion: number): PriceRange => ({
    min: usdPerMillion / 1_000_000,
    max: usdPerMillion / 1_000_000
  })
  return {
    model,
    endpoints: 1,
    promptUsdPerToken: perToken(price.prompt),
    completionUsdPerToken: perToken(price.completion)
  }
}

/**
 * Tokens in `text`, rounded up, at three characters a token: an overestimate on purpose, since
 * Portuguese and JSON run at 3.5 to 4.5 characters a token in current tokenizers and the
 * real count is only known from the answer.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3)
}

export interface CostEstimate {
  model: string
  summaries: number
  promptTokens: number
  completionTokens: number
  /** Every Summary at the cheapest endpoint. */
  minUsd: number
  /** Every Summary at the dearest endpoint. */
  maxUsd: number
}

/** The cost of `runs` Summaries of each meeting, given each meeting's prompt size. */
export function estimateCost(
  pricing: ModelPricing,
  plan: { promptTokens: number[]; completionTokens: number; runs: number }
): CostEstimate {
  const summaries = plan.promptTokens.length * plan.runs
  const promptTokens = plan.promptTokens.reduce((sum, n) => sum + n, 0) * plan.runs
  const completionTokens = plan.completionTokens * summaries
  const at = (bound: keyof PriceRange): number =>
    promptTokens * pricing.promptUsdPerToken[bound] +
    completionTokens * pricing.completionUsdPerToken[bound]
  return {
    model: pricing.model,
    summaries,
    promptTokens,
    completionTokens,
    minUsd: at('min'),
    maxUsd: at('max')
  }
}

/** The `usage` of a Chat Completions answer; OpenRouter adds `cost`, in USD. */
export interface Usage {
  prompt_tokens?: number
  completion_tokens?: number
  cost?: number
  completion_tokens_details?: { reasoning_tokens?: number }
}

/** What one Summary cost; `charged`: what OpenRouter says it charged, not priced from tokens. */
export interface SummaryCost {
  usd: number
  charged: boolean
}

/**
 * What one Summary cost: what OpenRouter says it charged, or else its tokens at the dearest
 * endpoint's prices. null when the answer reported no usage.
 */
export function summaryCost(usage: Usage | undefined, pricing: ModelPricing): SummaryCost | null {
  if (!usage) return null
  if (typeof usage.cost === 'number') return { usd: usage.cost, charged: true }
  return {
    usd:
      (usage.prompt_tokens ?? 0) * pricing.promptUsdPerToken.max +
      (usage.completion_tokens ?? 0) * pricing.completionUsdPerToken.max,
    charged: false
  }
}
