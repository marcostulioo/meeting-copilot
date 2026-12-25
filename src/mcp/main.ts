// Entry of the MCP server process. The assistant starts it (never the app), speaks MCP over
// its stdin/stdout, and ends it by closing stdin. Nothing but MCP messages may go to stdout:
// diagnostics go to stderr, which assistants keep as the server's log.
//
//   Packaged: ELECTRON_RUN_AS_NODE=1 "/Applications/Meeting Copilot.app/Contents/MacOS/Meeting Copilot" \
//               "/Applications/Meeting Copilot.app/Contents/Resources/app.asar/out/main/mcp-server.js"
//   From source, after `npm run build`: node out/main/mcp-server.js (or `npm run --silent mcp`)
import { homedir } from 'node:os'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { openMeetingReader } from '../engine/meeting-reader'
import { dataDirFor } from './config'
import { createMeetingsMcpServer } from './server'

const dataDir = dataDirFor(process.env, homedir())
const reader = openMeetingReader(dataDir)
const server = createMeetingsMcpServer(reader)
const transport = new StdioServerTransport()

let stopping = false
const stop = (): void => {
  if (stopping) return
  stopping = true
  reader.close()
  void server.close().finally(() => process.exit(0))
}

// The assistant quit or disconnected: stdin ends (or it sends a signal). Nothing stays behind.
process.stdin.once('end', stop)
process.stdin.once('close', stop)
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
transport.onclose = stop

server.connect(transport).then(
  () => console.error(`[meeting-copilot mcp] ready, reading ${dataDir}`),
  (error: unknown) => {
    console.error('[meeting-copilot mcp] could not start:', error)
    process.exit(1)
  }
)
