import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { errorText } from './format'

/** How long typing must pause before the notes are saved. */
export const SAVE_NOTES_AFTER_MS = 600

/** The notes with `line` on a line of its own at the end, as the engine adds a marked moment. */
const withLineAdded = (notes: string, line: string): string =>
  notes === '' || notes.endsWith('\n') ? `${notes}${line}` : `${notes}\n${line}`

/** Lets the window save notes still waiting for the pause, e.g. right before the Meeting stops. */
export interface UserNotesHandle {
  /** Resolves false when the notes could not be saved (the field shows why). */
  flush(): Promise<boolean>
}

type SaveState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'failed'; reason: string }

/**
 * The User Notes of one Meeting, saved through the engine once typing pauses, and at once when
 * the field loses focus, the window closes or the field goes away. Each save is the whole text,
 * so the last one wins; the engine stores it as soon as it arrives, so a crash loses at most the
 * last pause's worth of typing. Give it `key={meetingId}`: it reads `savedNotes` only when it mounts,
 * so a refresh of the Meeting never overwrites what the User is typing.
 *
 * A moment marked meanwhile (the Mark button or its global shortcut) is added by the engine to
 * the stored notes; the field adds the same line to what it shows and saves it at once, so its
 * next save, whatever the User typed, keeps the mark.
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
  /** What the field shows, for the engine events that add to it. */
  const shown = useRef(savedNotes)
  const [state, setState] = useState<SaveState>({ kind: 'idle' })
  /** The text typed and not yet sent to the engine; null when there is none. */
  const unsaved = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** Numbers each save, so an older one settling late never undoes a newer one. */
  const lastSave = useRef(0)
  const mounted = useRef(true)
  const savedCallback = useRef(onSaved)
  useEffect(() => {
    savedCallback.current = onSaved
  }, [onSaved])

  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current)
    const text = unsaved.current
    if (text === null) return true
    unsaved.current = null
    const save = ++lastSave.current
    setState({ kind: 'saving' })
    try {
      await api.setUserNotes(meetingId, text)
      if (!mounted.current) return true
      // Newer typing is waiting for, or already in, its own save.
      if (save === lastSave.current && unsaved.current === null) setState({ kind: 'saved' })
      savedCallback.current?.()
      return true
    } catch (error) {
      // A newer save carries newer text: this one is moot.
      if (save !== lastSave.current) return true
      // Kept for the next save (the next pause, or the window closing).
      unsaved.current ??= text
      if (mounted.current) setState({ kind: 'failed', reason: errorText(error) })
      return false
    }
  }, [api, meetingId])

  useImperativeHandle(ref, () => ({ flush }), [flush])

  useEffect(() => {
    mounted.current = true
    const beforeUnload = (): void => void flush()
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      mounted.current = false
      void flush()
    }
  }, [flush])

  useEffect(
    () =>
      api.onEngineEvent((event) => {
        if (event.type !== 'moment-marked' || event.meetingId !== meetingId) return
        const text = withLineAdded(shown.current, event.line)
        shown.current = text
        setNotes(text)
        unsaved.current = text
        void flush()
      }),
    [api, meetingId, flush]
  )

  function change(text: string): void {
    shown.current = text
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
