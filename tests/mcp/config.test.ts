import { describe, expect, test } from 'vitest'
import { assistantConfig, dataDirFor, MCP_SERVER_NAME } from '../../src/mcp/config'

describe('the configuration snippet Settings shows', () => {
  const app = '/Applications/Meeting Copilot.app'

  test("starts the server with the app's own binary running as Node", () => {
    const snippet = assistantConfig({
      executablePath: `${app}/Contents/MacOS/Meeting Copilot`,
      serverPath: `${app}/Contents/Resources/app.asar/out/main/mcp-server.js`
    })

    expect(JSON.parse(snippet)).toEqual({
      mcpServers: {
        [MCP_SERVER_NAME]: {
          command: `${app}/Contents/MacOS/Meeting Copilot`,
          args: [`${app}/Contents/Resources/app.asar/out/main/mcp-server.js`],
          env: { ELECTRON_RUN_AS_NODE: '1' }
        }
      }
    })
    expect(snippet).toContain('\n  "mcpServers"')
  })

  test('points the server at another data folder when the app uses one', () => {
    const snippet = assistantConfig({
      executablePath: '/dev/Electron',
      serverPath: '/dev/out/main/mcp-server.js',
      dataDir: '/tmp/meeting-copilot-dev'
    })

    expect(JSON.parse(snippet).mcpServers[MCP_SERVER_NAME].env).toEqual({
      ELECTRON_RUN_AS_NODE: '1',
      MEETING_COPILOT_DATA_DIR: '/tmp/meeting-copilot-dev'
    })
  })
})

describe("the server's data folder", () => {
  test("is the app's, in Application Support", () => {
    expect(dataDirFor({}, '/Users/ana')).toBe(
      '/Users/ana/Library/Application Support/Meeting Copilot'
    )
  })

  test('follows MEETING_COPILOT_DATA_DIR, like the app', () => {
    expect(dataDirFor({ MEETING_COPILOT_DATA_DIR: '/tmp/data' }, '/Users/ana')).toBe('/tmp/data')
    expect(dataDirFor({ MEETING_COPILOT_DATA_DIR: '' }, '/Users/ana')).toBe(
      '/Users/ana/Library/Application Support/Meeting Copilot'
    )
  })
})
