import { useEffect, useState } from 'react'
import { formatTimestamp } from './format'

/** How often the time shown moves on. */
const TICK_MS = 1_000

/**
 * How long the Meeting has been recording, e.g. "12:34", moving on every second. Its own
 * component, so the tick re-renders only this text, never the transcript; the timer lives only
 * while the floating window shows a recording Meeting.
 */
export function ElapsedTime({ since }: { since: string }): React.JSX.Element {
  const started = Date.parse(since)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return (
    <span role="timer" aria-label="Recording time" className="live-elapsed">
      {formatTimestamp(Math.max(0, now - started))}
    </span>
  )
}
