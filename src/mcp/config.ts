// How an assistant starts the MCP server, and where the server finds the Meetings. Pure
// functions: the main process (Settings) and the server's entry pass in the real paths.
import { join } from 'node:path'

/** The server's name in the assistant's configuration. */
export const MCP_SERVER_NAME = 'meeting-copilot'

export interface ServerLaunch {
  /** The app's executable (Electron's binary, renamed "Meeting Copilot" when packaged). */
  executablePath: string
  /** The built server entry, out/main/mcp-server.js (inside app.asar when packaged). */
  serverPath: string
  /** The app's data folder, when it is not the default one (MEETING_COPILOT_DATA_DIR). */
  dataDir?: string
}

/**
 * The JSON to merge into the assistant's MCP configuration (e.g. Claude Desktop's
 * claude_desktop_config.json). The assistant starts the app's own binary with
 * ELECTRON_RUN_AS_NODE, so it runs the server as plain Node: no window, no Dock icon, no second
 * copy of the app, and nothing to install besides the app.
 */
export function assistantConfig(launch: ServerLaunch): string {
  const env: Record<string, string> = { ELECTRON_RUN_AS_NODE: '1' }
  if (launch.dataDir) env.MEETING_COPILOT_DATA_DIR = launch.dataDir
  const config = {
    mcpServers: {
      [MCP_SERVER_NAME]: { command: launch.executablePath, args: [launch.serverPath], env }
    }
  }
  return JSON.stringify(config, null, 2)
}

/**
 * Why the paths in the configuration would stop working, when they would: the app runs from
 * its disk image, or from the temporary copy macOS makes of an app opened where it was
 * downloaded (App Translocation). Null when the app runs from where it stays.
 */
export function locationWarning(executablePath: string): string | null {
  if (executablePath.includes('/AppTranslocation/')) {
    return 'Meeting Copilot is running from a temporary copy macOS made of it, so this configuration will stop working. Move the app to Applications, open it from there and copy the configuration again.'
  }
  if (executablePath.startsWith('/Volumes/')) {
    return 'Meeting Copilot is running from its disk image, so this configuration stops working once the disk image is ejected. Drag the app to Applications, open it from there and copy the configuration again.'
  }
  return null
}

/**
 * The app's data folder, as the app picks it: MEETING_COPILOT_DATA_DIR when set, otherwise
 * Electron's userData for the product name, "~/Library/Application Support/Meeting Copilot".
 */
export function dataDirFor(env: NodeJS.ProcessEnv, home: string): string {
  return (
    env.MEETING_COPILOT_DATA_DIR || join(home, 'Library', 'Application Support', 'Meeting Copilot')
  )
}
