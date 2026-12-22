import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A summary provider on this Mac that refuses at once, for evals that measure something else:
 * a fresh data folder has default Settings (OpenRouter) and no API key, so any request that
 * would reach OpenRouter goes here instead.
 */
export async function startRefusingSummaryProvider(): Promise<{
  baseUrl: string
  close: () => Promise<void>
}> {
  const server = createServer((_, response) => {
    response.statusCode = 503
    response.end('{"error":{"message":"summaries are not part of this eval"}}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}
