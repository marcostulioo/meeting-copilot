// A local HTTP relay between the Meeting engine and OpenRouter, for the summary eval. The
// engine summarizes exactly as in the app (its OpenRouter base URL points here, the request is
// unchanged); the relay passes each request on and records what the engine does not keep: the
// usage and cost OpenRouter reports, the provider that served it, and the latency.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  hostnameOf,
  isGroqUrl,
  isLocalUrl,
  OPENROUTER_PRIVACY
} from '../../src/engine/summary-provider'
import type { Usage } from './summary-cost'

/** One Summary request passed on to the upstream. */
export interface RelayedCall {
  /** The model the engine asked for. */
  model: string
  /** The upstream's HTTP status; 502 when it could not be reached. */
  status: number
  /** From passing the request on until the whole answer arrived. */
  latencyMs: number
  /** The provider OpenRouter routed the request to, e.g. "DeepInfra". */
  provider?: string
  usage?: Usage
  /** Why the upstream could not be reached. */
  error?: string
}

/** Which provider the eval measures: the relay checks the engine sends what it sends that one. */
export type RelayedProvider = 'openrouter' | 'groq'

/**
 * What the engine sends Groq (ticket 52): a strict JSON Schema request, without OpenRouter's
 * routing (Groq's own guarantees apply; the engine sends nothing until ZDR is confirmed).
 */
const isGroqRequest = (body: Record<string, unknown>): boolean => {
  const format = body.response_format as
    { type?: unknown; json_schema?: { strict?: unknown } } | undefined
  return (
    body.provider === undefined &&
    format?.type === 'json_schema' &&
    format.json_schema?.strict === true
  )
}

const hasPrivacyRouting = (body: Record<string, unknown>): boolean => {
  const provider = body.provider as Record<string, unknown> | undefined
  return (
    !!provider &&
    Object.entries(OPENROUTER_PRIVACY).every(([key, value]) => provider[key] === value)
  )
}

const readBody = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })

const send = (response: ServerResponse, status: number, body: string): void => {
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(body)
}

const errorBody = (message: string): string => JSON.stringify({ error: { message } })

export class SummaryRelay {
  private upstream: string | null = null
  private calls: RelayedCall[] = []
  private violation: string | null = null

  private constructor(
    private readonly server: Server,
    /** Where the engine's OpenRouter (or Groq) base URL should point. */
    readonly baseUrl: string,
    private readonly provider: RelayedProvider
  ) {}

  /** `provider`: the one the eval measures (default OpenRouter). */
  static async start({
    provider = 'openrouter'
  }: { provider?: RelayedProvider } = {}): Promise<SummaryRelay> {
    let relay: SummaryRelay | undefined
    const server = createServer((request, response) => {
      void relay!.handle(request, response)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    relay = new SummaryRelay(server, `http://127.0.0.1:${port}/api/v1`, provider)
    return relay
  }

  /**
   * Where requests go from now on: OpenRouter's API (Groq's, for Groq), or a server on this Mac
   * (tests, dry runs). null refuses every request at once, e.g. while Meetings are transcribed.
   */
  setUpstream(baseUrl: string | null): void {
    if (baseUrl !== null && !isLocalUrl(baseUrl)) {
      const groq = this.provider === 'groq'
      if (groq ? !isGroqUrl(baseUrl) : hostnameOf(baseUrl) !== 'openrouter.ai') {
        throw new Error(
          `The summary eval relays only to ${groq ? 'Groq' : 'OpenRouter'} or to a server on this Mac`
        )
      }
    }
    this.upstream = baseUrl?.replace(/\/+$/, '') ?? null
  }

  /**
   * The calls passed on since the last time, oldest first. Throws if the engine ever sent a
   * request that is not what it sends the provider (OpenRouter's privacy routing, or Groq's
   * strict schema without it): the eval must measure what ships.
   */
  takeCalls(): RelayedCall[] {
    if (this.violation) throw new Error(this.violation)
    const calls = this.calls
    this.calls = []
    return calls
  }

  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const text = await readBody(request)
    let body: Record<string, unknown>
    try {
      body = JSON.parse(text) as Record<string, unknown>
    } catch {
      return send(response, 400, errorBody('The summary relay expects a JSON body'))
    }
    if (this.provider === 'groq' ? !isGroqRequest(body) : !hasPrivacyRouting(body)) {
      this.violation =
        this.provider === 'groq'
          ? 'The engine sent Groq a request that is not a strict JSON Schema one without OpenRouter routing'
          : 'The engine sent a Summary request without its privacy routing (ADR 0003)'
      return send(response, 400, errorBody(this.violation))
    }
    if (!this.upstream) {
      return send(response, 503, errorBody('The summary eval is not summarizing yet'))
    }

    const model = String(body.model)
    const started = performance.now()
    try {
      const answer = await fetch(`${this.upstream}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(request.headers.authorization ? { Authorization: request.headers.authorization } : {})
        },
        body: text
      })
      const answerText = await answer.text()
      const call: RelayedCall = {
        model,
        status: answer.status,
        latencyMs: Math.round(performance.now() - started)
      }
      try {
        const json = JSON.parse(answerText) as { provider?: string; usage?: Usage }
        if (json.provider) call.provider = json.provider
        if (json.usage) call.usage = json.usage
      } catch {
        // Not JSON: the engine reports it; there is no usage to record.
      }
      this.calls.push(call)
      send(response, answer.status, answerText)
    } catch (error) {
      const message =
        error instanceof Error ? ((error.cause as Error)?.message ?? error.message) : String(error)
      this.calls.push({
        model,
        status: 502,
        latencyMs: Math.round(performance.now() - started),
        error: message
      })
      send(response, 502, errorBody(`The summary relay could not reach the upstream: ${message}`))
    }
  }
}
