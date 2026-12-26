import { useEffect, useState } from 'react'
import type { AssistantConfig } from '../../shared/ipc'
import { errorText } from './format'

/**
 * How to let an assistant (e.g. Claude Desktop) read the Meetings through the app's read-only
 * MCP server: the configuration to paste, and where its data goes once the assistant reads it.
 * The assistant starts the server itself; nothing runs in the app for it.
 */
export function AssistantSetting(): React.JSX.Element {
  const api = window.meetingCopilot
  const [config, setConfig] = useState<AssistantConfig | null>(null)
  const [status, setStatus] = useState<{ copied: boolean; error: string | null }>({
    copied: false,
    error: null
  })

  useEffect(() => {
    api
      .getAssistantConfig()
      .then(setConfig, (error: unknown) =>
        setStatus({ copied: false, error: `Could not load the configuration: ${errorText(error)}` })
      )
  }, [api])

  async function copy(): Promise<void> {
    try {
      await api.copyAssistantConfig()
      setStatus({ copied: true, error: null })
    } catch (error) {
      setStatus({ copied: false, error: `Could not copy: ${errorText(error)}` })
    }
  }

  return (
    <section className="assistant" aria-labelledby="assistant-heading">
      <h2 id="assistant-heading">Use your Meetings in an assistant</h2>
      <p className="hint">
        Assistants that speak MCP, such as Claude Desktop, can search your Meetings, read one
        (Summary and Final Transcript) and list Action Items through a read-only server that ships
        with Meeting Copilot. The assistant starts it when it needs it. In Claude Desktop, open
        Settings › Developer › Edit Config, add this to claude_desktop_config.json (merge it with
        any servers already there), then restart Claude Desktop.
      </p>
      <p className="hint warning">
        Meeting text the assistant reads is sent to it and follows the assistant&apos;s own data
        policy, not the OpenRouter zero-retention guarantee Meeting Copilot uses for Summaries.
      </p>
      {config !== null && (
        <>
          {config.warning && <p className="hint warning">{config.warning}</p>}
          <pre className="config">{config.snippet}</pre>
          <button type="button" onClick={() => void copy()}>
            Copy configuration
          </button>
        </>
      )}
      {status.copied && <p role="status">Copied</p>}
      {status.error && (
        <p role="alert" className="error">
          {status.error}
        </p>
      )}
    </section>
  )
}
