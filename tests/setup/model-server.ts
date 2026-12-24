import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ModelFile } from '../../src/setup/model-files'

export const sha256 = (contents: string): string =>
  createHash('sha256').update(contents).digest('hex')

/**
 * A local stand-in for Hugging Face: serves each file under `/<name>`, in several chunks so
 * progress shows, and answers 404 for anything else. `hold()` makes the next responses send
 * their first chunk and wait, so a test can cancel a download midway.
 */
export class ModelServer {
  private readonly files = new Map<string, string>()
  private held = false
  private readonly waiting: (() => void)[] = []
  /** Every path requested, in order. */
  readonly requests: string[] = []
  private server: Server | undefined
  private baseUrl = ''

  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      const name = (request.url ?? '/').slice(1)
      this.requests.push(name)
      const contents = this.files.get(name)
      if (contents === undefined) {
        response.writeHead(404).end()
        return
      }
      const body = Buffer.from(contents)
      response.writeHead(200, { 'content-length': body.length })
      const half = Math.ceil(body.length / 2)
      response.write(body.subarray(0, half))
      const finish = (): void => void response.end(body.subarray(half))
      if (this.held) this.waiting.push(finish)
      else setTimeout(finish, 5)
    })
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve))
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  async stop(): Promise<void> {
    this.release()
    this.server?.closeAllConnections()
    await new Promise<void>((resolve) => this.server?.close(() => resolve()))
  }

  /** Serves `contents` and returns the manifest entry describing it (unless overridden). */
  serve(file: string, contents: string, overrides: Partial<ModelFile> = {}): ModelFile {
    this.files.set(file, contents)
    return {
      file,
      url: `${this.baseUrl}/${file}`,
      bytes: Buffer.byteLength(contents),
      sha256: sha256(contents),
      ...overrides
    }
  }

  /** A manifest entry whose URL answers 404. */
  missing(file: string): ModelFile {
    return { file, url: `${this.baseUrl}/${file}`, bytes: 3, sha256: sha256('abc') }
  }

  hold(): void {
    this.held = true
  }

  release(): void {
    this.held = false
    for (const finish of this.waiting.splice(0)) finish()
  }
}
