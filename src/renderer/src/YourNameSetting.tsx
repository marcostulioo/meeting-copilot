import { useEffect, useState } from 'react'
import { errorText } from './format'

/**
 * "Your name" (Settings.userName): the name the app shows instead of the Speaker "Me". Saved on
 * Return or when the User leaves the field. Self-contained (it reads and saves the Setting
 * through the preload API, and is its own form), so it can move to any Settings pane as is.
 */
export function YourNameSetting(): React.JSX.Element {
  const api = window.meetingCopilot
  const [saved, setSaved] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<{ saved: boolean; error: string | null }>({
    saved: false,
    error: null
  })

  useEffect(() => {
    let current = true
    api.getSettings().then(
      ({ userName }) => {
        if (!current) return
        setSaved(userName)
        setDraft(userName)
      },
      // The Settings window says why it could not load the Settings; the field stays disabled.
      () => {}
    )
    return () => {
      current = false
    }
  }, [api])

  async function save(): Promise<void> {
    if (saved === null || draft.trim() === saved) return
    try {
      const { userName } = await api.updateSettings({ userName: draft })
      setSaved(userName)
      setDraft(userName)
      setStatus({ saved: true, error: null })
    } catch (error) {
      setStatus({ saved: false, error: errorText(error) })
    }
  }

  return (
    <form
      className="your-name"
      aria-label="Your name"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <label className="field">
        Your name
        <input
          value={draft}
          placeholder="Me"
          disabled={saved === null}
          autoComplete="name"
          onChange={(event) => {
            setDraft(event.target.value)
            setStatus({ saved: false, error: null })
          }}
          onBlur={() => void save()}
        />
      </label>
      <p className="hint">
        Shown instead of &quot;Me&quot; in transcripts, Summaries, exports and what an assistant
        reads. Leave it blank to show &quot;Me&quot;. Regenerate a Summary to use it there.
      </p>
      {status.saved && <p role="status">Your name was saved</p>}
      {status.error && (
        <p role="alert" className="error">
          Could not save your name: {status.error}
        </p>
      )}
    </form>
  )
}
