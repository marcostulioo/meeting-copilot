import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { errorText } from './format'

/** How long typing must pause before the notes are saved. */
export const SAVE_NOTES_AFTER_MS = 600

/** Lets the window save notes still waiting for the pause, e.g. right before the Meeting stops. */
export interface UserNotesHandle {
  flush(): Promise<void>
}

type SaveState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'failed'; reason: string }

/**
 * The User Notes of one Meeting, saved through the engine once typing pauses, and at once when
 * the field loses focus, the window closes or the field goes away. Each save is the whole text,
 * so the last one wins; the engine stores it as soon as it arrives, so a crash loses at most the
 * last pause's worth of typing. Give it `key={meetingId}`: it reads `savedNotes` only when it mounts,
 * so a refresh of the Meeting never overwrites what the User is typing.
 */
export function UserNotesField({
  meetingId,
  savedNotes,
  ref,
  onSaved,
  rows = 4
}: {
  meetingId: string
  savedNotes: string
  ref?: React.Ref<UserNotesHandle>
  /** Called after each save the engine accepted. */
  onSaved?: () => void
  rows?: number
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [notes, setNotes] = useState(savedNotes)
  const [state, setState] = useState<SaveState>({ kind: 'idle' })
  /** The text typed and not yet sent to the engine; null when there is none. */
  const unsaved = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const savedCallback = useRef(onSaved)
  savedCallback.current = onSaved

  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    const text = unsaved.current
    if (text === null) return
    unsaved.current = null
    setState({ kind: 'saving' })
    try {
      await api.setUserNotes(meetingId, text)
      // Newer typing is still waiting for its own save.
      if (unsaved.current === null) setState({ kind: 'saved' })
      savedCallback.current?.()
    } catch (error) {
      // Kept for the next save (the next pause, or the window closing).
      unsaved.current ??= text
      setState({ kind: 'failed', reason: errorText(error) })
    }
  }, [api, meetingId])

  useImperativeHandle(ref, () => ({ flush }), [flush])

  useEffect(() => {
    const beforeUnload = (): void => void flush()
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      void flush()
    }
  }, [flush])

  function change(text: string): void {
    setNotes(text)
    unsaved.current = text
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), SAVE_NOTES_AFTER_MS)
  }

  return (
    <div className="user-notes">
      <textarea
        aria-label="User Notes"
        className="user-notes-input"
        placeholder="Type what matters to you; the Summary takes it into account."
        rows={rows}
        value={notes}
        onChange={(event) => change(event.target.value)}
        onBlur={() => void flush()}
      />
      {state.kind === 'failed' ? (
        <p className="error">Could not save the User Notes: {state.reason}</p>
      ) : (
        <p className="user-notes-status" aria-live="polite">
          {state.kind === 'saving' ? 'Saving…' : state.kind === 'saved' ? 'Saved' : ''}
        </p>
      )}
    </div>
  )
}
