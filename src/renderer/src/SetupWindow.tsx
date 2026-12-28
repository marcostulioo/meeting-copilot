import { useEffect, useState } from 'react'
import type { DownloadProgress, SetupStatus } from '../../setup/types'
import { errorText } from './format'

/** Megabytes as `npm run setup:models` counts them, without the unit: 574_041_195 → "547". */
const megabytes = (bytes: number): string => `${Math.round(bytes / 1024 / 1024)}`

/** A step of the first-run setup, as its sidebar lists it. */
interface Step {
  name: string
  /** The id of the heading of its section, which the sidebar scrolls to. */
  target: string
  done: boolean
  /** What the sidebar says when it is not done. */
  pending: string
}

const steps = (status: SetupStatus): Step[] => [
  {
    name: 'whisper.cpp',
    target: 'whisper-heading',
    done: status.whisperServer.installed,
    pending: 'Missing'
  },
  {
    name: 'Models',
    target: 'models-heading',
    done: status.models.every((model) => model.installed),
    pending: 'Missing'
  },
  { name: 'Ready', target: 'ready-heading', done: status.ready, pending: 'Not yet' }
]

/**
 * The first-run window, opened at launch while whisper-server or a model is missing: how to
 * install whisper.cpp with Homebrew, and a button that downloads the missing models (each checked
 * against its checksum) with progress. Recording and importing work once both are in place. It
 * has the Settings window's chrome: its steps, each done or not, in a sidebar on the window's
 * material, and every step's section in the pane beside it.
 */
export function SetupWindow(): React.JSX.Element {
  const api = window.meetingCopilot
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<DownloadProgress | null>(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    api.getSetupStatus().then(setStatus, (failure: unknown) => setError(errorText(failure)))
    return api.onSetupProgress(setProgress)
  }, [api])

  async function checkAgain(): Promise<void> {
    setError(null)
    try {
      setStatus(await api.getSetupStatus())
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  async function download(): Promise<void> {
    setError(null)
    setProgress(null)
    setDownloading(true)
    try {
      setStatus(await api.downloadModels())
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setDownloading(false)
      setProgress(null)
    }
  }

  const missingBytes = (status?.models ?? [])
    .filter((model) => !model.installed)
    .reduce((sum, model) => sum + model.bytes, 0)

  return (
    <div className="settings-window setup">
      <nav className="settings-sidebar">
        {/* The window buttons sit in this row of the hidden title bar; it moves the window. */}
        <div className="toolbar" />
        {status && (
          <ol className="pane-list step-list" aria-label="Setup steps">
            {steps(status).map((step) => (
              <li key={step.name}>
                <button
                  type="button"
                  className="pane-tab"
                  // The Ready section only exists once everything is in place.
                  disabled={step.target === 'ready-heading' && !step.done}
                  onClick={() =>
                    document.getElementById(step.target)?.scrollIntoView({ block: 'start' })
                  }
                >
                  <span className="step-name">{step.name}</span>
                  <span className={step.done ? 'step-state setup-ok' : 'step-state'}>
                    {step.done ? 'Done' : step.pending}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </nav>
      <div className="settings-content">
        <header className="toolbar">
          <h1>Set up Meeting Copilot</h1>
        </header>
        <main className="settings-pane">
          <p className="hint">
            Meeting Copilot transcribes on your Mac, so before the first Meeting it needs
            whisper.cpp and a few models. Nothing here sends audio anywhere.
          </p>

          {status && (
            <>
              <section className="setup-section" aria-labelledby="whisper-heading">
                <h2 id="whisper-heading">whisper.cpp</h2>
                {status.whisperServer.installed ? (
                  <p>
                    <span className="setup-ok">Installed</span> at{' '}
                    <code>{status.whisperServer.path}</code>
                  </p>
                ) : (
                  <>
                    <p>
                      Not found. Install it with{' '}
                      <a href="https://brew.sh" target="_blank" rel="noreferrer">
                        Homebrew
                      </a>
                      , in Terminal:
                    </p>
                    <pre className="setup-command">brew install whisper.cpp</pre>
                    <button type="button" onClick={() => void checkAgain()}>
                      Check again
                    </button>
                  </>
                )}
              </section>

              <section className="setup-section" aria-labelledby="models-heading">
                <h2 id="models-heading">Models</h2>
                <p className="hint">
                  Whisper for transcription, Silero for detecting speech, and two models for Speaker
                  separation, downloaded from Hugging Face and GitHub into the app's data folder.
                </p>
                <ul aria-label="Models">
                  {status.models.map((model) => (
                    <li key={model.file} className="setup-model">
                      <code>{model.file}</code>
                      <span className="hint">{megabytes(model.bytes)} MB</span>
                      <span className={model.installed ? 'setup-ok' : 'setup-missing'}>
                        {model.installed ? 'Installed' : 'Missing'}
                      </span>
                    </li>
                  ))}
                </ul>
                {missingBytes > 0 && (
                  <button type="button" disabled={downloading} onClick={() => void download()}>
                    Download models ({megabytes(missingBytes)} MB)
                  </button>
                )}
                {downloading && progress && (
                  <>
                    <progress
                      aria-label="Download progress"
                      value={progress.received}
                      max={progress.total}
                    />
                    <p className="hint">
                      Downloading {progress.file} ({progress.fileIndex + 1} of {progress.fileCount}
                      ): {megabytes(progress.received)} of {megabytes(progress.total)} MB
                    </p>
                  </>
                )}
              </section>
            </>
          )}

          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}

          {status?.ready && (
            <section className="setup-section setup-done" aria-labelledby="ready-heading">
              <h2 id="ready-heading">Ready</h2>
              <p>
                All set. Meeting Copilot lives in the menu bar: start a Meeting from its icon or
                with the shortcut, or import an audio file from Open History. macOS asks for the
                Microphone and System Audio Recording the first time a Meeting starts.
              </p>
              <button type="button" className="primary" onClick={() => window.close()}>
                Done
              </button>
            </section>
          )}
        </main>
      </div>
    </div>
  )
}
