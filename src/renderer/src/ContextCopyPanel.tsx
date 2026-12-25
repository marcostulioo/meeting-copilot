import { useState } from 'react'
import type { ContextCopy, Meeting } from '../../engine/types'
import { contextCopiedText, errorText } from './format'

/** The Meeting's local date on this Mac, as a date input writes it: "2026-12-20". */
function localDate(iso: string): string {
  const at = new Date(iso)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

/**
 * "Copy as context" for several Meetings: the User ticks Meetings in the history (or a date
 * range, or all of them) and copies them as one Markdown document for an assistant. Only
 * ready Meetings can be ticked.
 */
export function ContextCopyPanel({
  meetings,
  ticked,
  onTick,
  onClose
}: {
  /** The ready Meetings, in the order the history lists them. */
  meetings: Meeting[]
  ticked: Set<string>
  onTick(ids: Set<string>): void
  onClose(): void
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null)
  const chosen = meetings.filter((m) => ticked.has(m.id))

  function selectDates(): void {
    const inRange = meetings.filter((m) => {
      const day = localDate(m.createdAt)
      return (from === '' || day >= from) && (to === '' || day <= to)
    })
    onTick(new Set(inRange.map((m) => m.id)))
    setNotice(
      inRange.length === 0 ? { text: 'No ready Meetings in these dates', failed: false } : null
    )
  }

  async function copy(): Promise<void> {
    setNotice(null)
    try {
      const fit: ContextCopy = await api.copyMeetingsAsContext(chosen.map((m) => m.id))
      setNotice({ text: contextCopiedText(fit), failed: false })
    } catch (error) {
      setNotice({ text: `Could not copy: ${errorText(error)}`, failed: true })
    }
  }

  return (
    <fieldset className="context-copy">
      <legend>Copy as context</legend>
      <p className="hint">Tick Meetings below, or pick dates, to paste them into an assistant.</p>
      <div className="context-dates">
        <label>
          From
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <button type="button" onClick={selectDates}>
          Select these dates
        </button>
      </div>
      <div className="context-actions">
        <button type="button" onClick={() => onTick(new Set(meetings.map((m) => m.id)))}>
          Select all
        </button>
        <button type="button" disabled={chosen.length === 0} onClick={copy}>
          Copy {chosen.length} {chosen.length === 1 ? 'Meeting' : 'Meetings'}
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
      {notice && (
        <p role={notice.failed ? 'alert' : 'status'} className={notice.failed ? 'error' : 'notice'}>
          {notice.text}
        </p>
      )}
    </fieldset>
  )
}
