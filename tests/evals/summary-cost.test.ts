import { describe, expect, it } from 'vitest'
import {
  estimateCost,
  estimateTokens,
  groqPricing,
  modelPricing,
  summaryCost,
  type ModelPricing
} from '../../evals/lib/summary-cost'

const endpoint = (
  model: string,
  provider: string,
  prompt: string,
  completion: string,
  parameters = ['temperature', 'response_format', 'structured_outputs']
): Record<string, unknown> => ({
  model_id: model,
  provider_name: provider,
  pricing: { prompt, completion },
  supported_parameters: parameters
})

/** OpenRouter's public list of zero-data-retention endpoints (GET /api/v1/endpoints/zdr). */
const zdrListing = {
  data: [
    endpoint('deepseek/deepseek-v4.1-flash', 'DeepInfra', '0.00000003', '0.0000002'),
    endpoint('deepseek/deepseek-v4.1-flash', 'Together', '0.0000005', '0.0000024'),
    // No structured outputs: the engine's requests can never be routed here.
    endpoint('deepseek/deepseek-v4.1-flash', 'Cheapo', '0.000000001', '0.000000001', [
      'temperature',
      'response_format'
    ]),
    endpoint('z-ai/glm-5.3-flash', 'Fireworks', '0.0000001', '0.0000006')
  ]
}

describe('modelPricing', () => {
  it('gives the price range of the endpoints that can serve the engine’s request', () => {
    expect(modelPricing(zdrListing, 'deepseek/deepseek-v4.1-flash')).toEqual({
      model: 'deepseek/deepseek-v4.1-flash',
      endpoints: 2,
      promptUsdPerToken: { min: 0.00000003, max: 0.0000005 },
      completionUsdPerToken: { min: 0.0000002, max: 0.0000024 }
    })
  })

  it('refuses a model no zero-data-retention endpoint serves with structured outputs', () => {
    expect(() => modelPricing(zdrListing, 'openai/gpt-6-sol')).toThrow(
      'openai/gpt-6-sol has no zero-data-retention endpoint with structured outputs on OpenRouter'
    )
  })

  it('refuses a listing it cannot read', () => {
    expect(() => modelPricing({ models: [] }, 'z-ai/glm-5.3-flash')).toThrow(
      'Unexpected answer from OpenRouter’s endpoint list'
    )
  })
})

describe('groqPricing', () => {
  it('gives Groq’s one price for a model it serves (Groq is a single endpoint)', () => {
    expect(groqPricing('openai/gpt-oss-120b')).toEqual({
      model: 'openai/gpt-oss-120b',
      endpoints: 1,
      promptUsdPerToken: { min: 0.00000033, max: 0.00000033 },
      completionUsdPerToken: { min: 0.00000071, max: 0.00000071 }
    })
  })

  it('refuses a model it has no price for', () => {
    expect(() => groqPricing('qwen/qwen3.8-27b')).toThrow(
      'No Groq price known for qwen/qwen3.8-27b: add it to GROQ_PRICES in evals/lib/summary-cost.ts'
    )
  })
})

describe('estimateTokens', () => {
  it('counts a token per three characters, rounding up (Portuguese and JSON run 3.5–4.5)', () => {
    expect(estimateTokens('abcdef')).toBe(2)
    expect(estimateTokens('abcdefg')).toBe(3)
  })
})

const pricing: ModelPricing = {
  model: 'deepseek/deepseek-v4.1-flash',
  endpoints: 2,
  promptUsdPerToken: { min: 0.0000001, max: 0.000001 },
  completionUsdPerToken: { min: 0.000001, max: 0.00001 }
}

describe('estimateCost', () => {
  it('prices every Summary of every run at the cheapest and the dearest endpoint', () => {
    expect(
      estimateCost(pricing, { promptTokens: [1_000, 2_000], completionTokens: 3_000, runs: 2 })
    ).toEqual({
      model: 'deepseek/deepseek-v4.1-flash',
      summaries: 4,
      promptTokens: 6_000,
      completionTokens: 12_000,
      minUsd: expect.closeTo(0.0006 + 0.012, 10),
      maxUsd: expect.closeTo(0.006 + 0.12, 10)
    })
  })
})

describe('summaryCost', () => {
  it('takes what OpenRouter says it charged', () => {
    expect(
      summaryCost({ prompt_tokens: 1_000, completion_tokens: 500, cost: 0.0021 }, pricing)
    ).toEqual({ usd: 0.0021, charged: true })
  })

  it('prices the tokens at the dearest endpoint when the answer has no cost', () => {
    expect(summaryCost({ prompt_tokens: 1_000, completion_tokens: 500 }, pricing)).toEqual({
      usd: expect.closeTo(0.001 + 0.005, 10),
      charged: false
    })
  })

  it('knows nothing without usage', () => {
    expect(summaryCost(undefined, pricing)).toBeNull()
  })
})
