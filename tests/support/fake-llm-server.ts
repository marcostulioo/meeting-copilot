import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** A request the engine sent to the fake provider. */
export interface RecordedRequest {
  method: string
  path: string
  headers: IncomingHttpHeaders
  /** The parsed JSON body. */
  body: ChatRequestBody
}

export interface ChatRequestBody {
  model: string
  messages: { role: string; content: string }[]
  response_format?: {
    type: string
    json_schema?: { name: string; strict?: boolean; schema: Record<string, unknown> }
  }
  provider?: Record<string, unknown>
  [key: string]: unknown
}

/** What the fake answers: an HTTP status, a body (a string is sent as is) and an optional delay. */
export interface FakeAnswer {
  status?: number
  body: unknown
  delayMs?: number
}

export type Responder = (request: RecordedRequest) => FakeAnswer | Promise<FakeAnswer>

/** The JSON a model returns for a Summary, before the engine validates it. */
export interface SummaryContent {
  title?: unknown
  mainLanguage?: unknown
  decisions?: unknown
  actionItems?: unknown
  openQuestions?: unknown
  [key: string]: unknown
}

export const emptySummary = (): SummaryContent => ({
  title: 'Weekly sync',
  mainLanguage: 'portuguese',
  decisions: [],
  actionItems: [],
  openQuestions: []
})

/** A Chat Completions response whose message content is `content` (an object is JSON-encoded). */
export function chatCompletion(
  content: string | SummaryContent,
  extra: { model?: string; provider?: string } = {}
): Record<string, unknown> {
  return {
    id: 'gen-test',
    object: 'chat.completion',
    model: extra.model ?? 'fake/model-1',
    ...(extra.provider ? { provider: extra.provider } : {}),
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: {
          role: 'assistant',
          content: typeof content === 'string' ? content : JSON.stringify(content)
        }
      }
    ]
  }
}

/**
 * A real local HTTP server that stands in for OpenRouter or Ollama's OpenAI-compatible
 * Chat Completions API. It records every request and answers what the test says.
 */
export class FakeLlmServer {
  readonly requests: RecordedRequest[] = []
  private responder: Responder = () => ({ body: chatCompletion(emptySummary()) })

  private constructor(
    private readonly server: Server,
    readonly baseUrl: string
  ) {}

  static async start(): Promise<FakeLlmServer> {
    let fake: FakeLlmServer | undefined
    const server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        void (async () => {
          const text = Buffer.concat(chunks).toString('utf8')
          const request: RecordedRequest = {
            method: req.method ?? '',
            path: req.url ?? '',
            headers: req.headers,
            body: text ? (JSON.parse(text) as ChatRequestBody) : ({} as ChatRequestBody)
          }
          fake!.requests.push(request)
          const answer = await fake!.responder(request)
          if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs))
          if (res.destroyed) return
          res
            .writeHead(answer.status ?? 200, { 'Content-Type': 'application/json' })
            .end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body))
        })()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    fake = new FakeLlmServer(server, `http://127.0.0.1:${port}/api/v1`)
    return fake
  }

  /** Decides how the next requests are answered. */
  answerWith(responder: Responder): void {
    this.responder = responder
  }

  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }
}
