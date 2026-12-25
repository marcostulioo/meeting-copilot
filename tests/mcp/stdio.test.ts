import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { DATABASE_FILE } from '../../src/engine'
import { writeMeetings } from '../support/meeting-database'

// The server as an assistant runs it: its entry built to one file, started as a child process
// that speaks MCP over stdin/stdout, with Node (from source) and with Electron's binary running
// as Node (the packaged app's way).

let buildDir: string
let serverPath: string
let dataDir: string
// CI installs without Electron's binary (npm ci --ignore-scripts): that case skips there.
const electronBinary = resolve(
  __dirname,
  '../../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
)
const runtimes: [string, string, Record<string, string>][] = [
  ['Node', process.execPath, {}],
  ...(existsSync(electronBinary)
    ? [
        ['Electron as Node', electronBinary, { ELECTRON_RUN_AS_NODE: '1' }] as [
          string,
          string,
          Record<string, string>
        ]
      ]
    : [])
]

beforeAll(async () => {
  buildDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-mcp-build-'))
  serverPath = join(buildDir, 'mcp-server.js')
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      ssr: resolve(__dirname, '../../src/mcp/main.ts'),
      outDir: buildDir,
      emptyOutDir: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: 'mcp-server.js' } }
    },
    // One self-contained file, as electron-vite bundles it for the app.
    ssr: { noExternal: true, target: 'node' }
  })
  dataDir = await writeMeetings([
    {
      id: 'planning',
      title: 'Planejamento',
      createdAt: new Date(2026, 11, 14, 10),
      segments: [{ speaker: 'Speaker 1', startMs: 0, text: 'Precisamos fechar o orçamento.' }],
      summary: { actionItems: [{ text: 'Fechar o orçamento', owner: 'Ana', evidence: [0] }] }
    }
  ])
})

afterAll(async () => {
  await rm(buildDir, { recursive: true, force: true })
  await rm(dataDir, { recursive: true, force: true })
})

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex')

async function startServer(
  command: string,
  extraEnv: Record<string, string>
): Promise<{ client: Client; pid: number }> {
  const transport = new StdioClientTransport({
    command,
    args: [serverPath],
    env: { ...extraEnv, MEETING_COPILOT_DATA_DIR: dataDir, PATH: process.env.PATH ?? '' },
    stderr: 'pipe'
  })
  const client = new Client({ name: 'test-assistant', version: '1.0.0' })
  await client.connect(transport)
  return { client, pid: transport.pid! }
}

const text = (result: Awaited<ReturnType<Client['callTool']>>): string =>
  (result.content as { text?: string }[]).map((block) => block.text ?? '').join('')

describe.each(runtimes)(
  'the MCP server started over stdio with %s',
  (_runtime, command, extraEnv) => {
    test('answers the tools, never writes the database, and exits when the assistant leaves', async () => {
      const before = sha256(join(dataDir, DATABASE_FILE))
      const { client, pid } = await startServer(command, extraEnv)

      const { tools } = await client.listTools()
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        'get_meeting',
        'list_action_items',
        'search_meetings'
      ])
      const found = await client.callTool({
        name: 'search_meetings',
        arguments: { query: 'orcamento' }
      })
      expect(text(found)).toContain('"id":"planning"')
      const meeting = await client.callTool({
        name: 'get_meeting',
        arguments: { meetingId: 'planning' }
      })
      expect(text(meeting)).toContain('# Planejamento')
      const items = await client.callTool({
        name: 'list_action_items',
        arguments: { owner: 'ana' }
      })
      expect(text(items)).toContain('Fechar o orçamento')

      await client.close()
      await expect.poll(() => isRunning(pid), { timeout: 5_000 }).toBe(false)
      expect(sha256(join(dataDir, DATABASE_FILE))).toBe(before)
    })

    test('sees what the app writes while it is connected', async () => {
      const { client, pid } = await startServer(command, extraEnv)
      const rename = (title: string): void => {
        const app = new DatabaseSync(join(dataDir, DATABASE_FILE))
        app.prepare('UPDATE meetings SET title = ? WHERE id = ?').run(title, 'planning')
        app.close()
      }
      try {
        expect(text(await client.callTool({ name: 'search_meetings', arguments: {} }))).toContain(
          'Planejamento'
        )
        rename('Orçamento 2027')
        expect(text(await client.callTool({ name: 'search_meetings', arguments: {} }))).toContain(
          'Orçamento 2027'
        )
      } finally {
        rename('Planejamento')
        await client.close()
      }
      await expect.poll(() => isRunning(pid), { timeout: 5_000 }).toBe(false)
    })
  }
)

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
