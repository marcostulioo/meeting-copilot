// A local HTTP relay between the Meeting engine and OpenRouter, for the summary eval. The
// engine summarizes exactly as in the app (its OpenRouter base URL points here, the request is
// unchanged); the relay passes each request on and records what the engine does not keep: the
// usage and cost OpenRouter reports, the provider that served it, and the latency.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { hostnameOf, isLocalUrl } from '../../src/engine/summary-provider'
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

/** The routing the engine adds to every OpenRouter request (ADR 0003). */
const PRIVACY = { data_collection: 'deny', zdr: true, require_parameters: true }

const hasPrivacyRouting = (body: Record<string, unknown>): boolean => {
  const provider = body.provider as Record<string, unknown> | undefined
  return !!provider && Object.entries(PRIVACY).every(([key, value]) => provider[key] === value)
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
    /** Where the engine's OpenRouter base URL should point. */
    readonly baseUrl: string
  ) {}

  static async start(): Promise<SummaryRelay> {
    let relay: SummaryRelay | undefined
    const server = createServer((request, response) => {
      void relay!.handle(request, response)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    relay = new SummaryRelay(server, `http://127.0.0.1:${port}/api/v1`)
    return relay
  }

  /**
   * Where requests go from now on: OpenRouter's API, or a server on this Mac (tests, dry
   * runs). null refuses every request at once, e.g. while Meetings are being transcribed.
   */
  setUpstream(baseUrl: string | null): void {
    if (baseUrl !== null && hostnameOf(baseUrl) !== 'openrouter.ai' && !isLocalUrl(baseUrl)) {
      throw new Error('The summary eval relays only to OpenRouter or to a server on this Mac')
    }
    this.upstream = baseUrl?.replace(/\/+$/, '') ?? null
  }

  /**
   * The calls passed on since the last time, oldest first. Throws if the engine ever sent a
   * request without its privacy routing: the eval must measure what ships.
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
    if (!hasPrivacyRouting(body)) {
      this.violation = 'The engine sent a Summary request without its privacy routing (ADR 0003)'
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
