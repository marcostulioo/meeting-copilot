import { afterEach, describe, expect, it } from 'vitest'
import { SummaryRelay } from '../../evals/lib/summary-relay'
import { chatCompletion, emptySummary, FakeLlmServer } from '../support/fake-llm-server'

const PRIVACY = { data_collection: 'deny', zdr: true, require_parameters: true }
const STRICT = { type: 'json_schema', json_schema: { name: 'meeting_summary', strict: true } }

let relay: SummaryRelay | undefined
let upstream: FakeLlmServer | undefined
afterEach(async () => {
  await relay?.close()
  await upstream?.close()
  relay = upstream = undefined
})

const post = (baseUrl: string, body: unknown): Promise<Response> =>
  fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-or-test' },
    body: JSON.stringify(body)
  })

describe('SummaryRelay', () => {
  it('passes the engine’s request through and records the usage, provider and latency', async () => {
    upstream = await FakeLlmServer.start()
    upstream.answerWith(() => ({
      delayMs: 50,
      body: {
        ...chatCompletion(emptySummary(), { model: 'z-ai/glm-5.3-flash', provider: 'Fireworks' }),
        usage: { prompt_tokens: 900, completion_tokens: 300, cost: 0.0002 }
      }
    }))
    relay = await SummaryRelay.start()
    relay.setUpstream(upstream.baseUrl)

    const request = { model: 'z-ai/glm-5.3-flash', messages: [], provider: PRIVACY }
    const response = await post(relay.baseUrl, request)

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ model: 'z-ai/glm-5.3-flash' })
    expect(upstream.requests).toHaveLength(1)
    expect(upstream.requests[0].path).toBe('/api/v1/chat/completions')
    expect(upstream.requests[0].body).toEqual(request)
    expect(upstream.requests[0].headers.authorization).toBe('Bearer sk-or-test')
    const calls = relay.takeCalls()
    expect(calls).toEqual([
      {
        model: 'z-ai/glm-5.3-flash',
        status: 200,
        latencyMs: expect.any(Number),
        provider: 'Fireworks',
        usage: { prompt_tokens: 900, completion_tokens: 300, cost: 0.0002 }
      }
    ])
    expect(calls[0].latencyMs).toBeGreaterThanOrEqual(50)
    expect(relay.takeCalls()).toEqual([])
  })

  it('passes an error answer through as it came', async () => {
    upstream = await FakeLlmServer.start()
    upstream.answerWith(() => ({ status: 404, body: { error: { message: 'No endpoints found' } } }))
    relay = await SummaryRelay.start()
    relay.setUpstream(upstream.baseUrl)

    const response = await post(relay.baseUrl, { model: 'x/y', provider: PRIVACY })

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: { message: 'No endpoints found' } })
    expect(relay.takeCalls()).toMatchObject([{ model: 'x/y', status: 404 }])
  })

  it('refuses, without passing it on, a request without the engine’s privacy routing', async () => {
    upstream = await FakeLlmServer.start()
    relay = await SummaryRelay.start()
    relay.setUpstream(upstream.baseUrl)

    const response = await post(relay.baseUrl, {
      model: 'x/y',
      provider: { ...PRIVACY, zdr: false }
    })

    expect(response.status).toBe(400)
    expect(upstream.requests).toHaveLength(0)
    expect(() => relay!.takeCalls()).toThrow(
      'The engine sent a Summary request without its privacy routing (ADR 0003)'
    )
  })

  it('refuses every request while it has no upstream', async () => {
    relay = await SummaryRelay.start()
    const response = await post(relay.baseUrl, { model: 'x/y', provider: PRIVACY })
    expect(response.status).toBe(503)
    expect(relay.takeCalls()).toEqual([])
  })

  it('reports an upstream it cannot reach as a 502', async () => {
    relay = await SummaryRelay.start()
    relay.setUpstream('http://127.0.0.1:9/api/v1')
    const response = await post(relay.baseUrl, { model: 'x/y', provider: PRIVACY })
    expect(response.status).toBe(502)
    expect(relay.takeCalls()).toMatchObject([
      { model: 'x/y', status: 502, error: expect.any(String) }
    ])
  })

  it('relays only to OpenRouter or a server on this Mac', async () => {
    relay = await SummaryRelay.start()
    expect(() => relay!.setUpstream('https://example.com/v1')).toThrow(
      'The summary eval relays only to OpenRouter or to a server on this Mac'
    )
    expect(() => relay!.setUpstream('https://openrouter.ai/api/v1')).not.toThrow()
  })

  it('for Groq, passes on a strict JSON Schema request without OpenRouter’s routing', async () => {
    upstream = await FakeLlmServer.start()
    relay = await SummaryRelay.start({ provider: 'groq' })
    relay.setUpstream(upstream.baseUrl)

    const request = { model: 'openai/gpt-oss-120b', messages: [], response_format: STRICT }
    const response = await post(relay.baseUrl, request)

    expect(response.status).toBe(200)
    expect(upstream.requests[0].body).toEqual(request)
    expect(relay.takeCalls()).toMatchObject([{ model: 'openai/gpt-oss-120b', status: 200 }])
  })

  it.each([
    [{ model: 'x', response_format: STRICT, provider: PRIVACY }],
    [{ model: 'x', response_format: { ...STRICT, json_schema: { strict: false } } }]
  ])('for Groq, refuses a request that is not what the engine sends to Groq: %j', async (body) => {
    upstream = await FakeLlmServer.start()
    relay = await SummaryRelay.start({ provider: 'groq' })
    relay.setUpstream(upstream.baseUrl)

    const response = await post(relay.baseUrl, body)

    expect(response.status).toBe(400)
    expect(upstream.requests).toHaveLength(0)
    expect(() => relay!.takeCalls()).toThrow(
      'The engine sent Groq a request that is not a strict JSON Schema one without OpenRouter routing'
    )
  })

  it('for Groq, relays only to Groq’s API or a server on this Mac', async () => {
    relay = await SummaryRelay.start({ provider: 'groq' })
    expect(() => relay!.setUpstream('https://openrouter.ai/api/v1')).toThrow(
      'The summary eval relays only to Groq or to a server on this Mac'
    )
    expect(() => relay!.setUpstream('https://api.groq.com/openai/v1')).not.toThrow()
    expect(() => relay!.setUpstream('http://127.0.0.1:9/v1')).not.toThrow()
  })

  it('refuses a body that is not JSON', async () => {
    relay = await SummaryRelay.start()
    const response = await fetch(`${relay.baseUrl}/chat/completions`, {
      method: 'POST',
      body: 'not json'
    })
    expect(response.status).toBe(400)
    expect(relay.takeCalls()).toEqual([])
  })
})
