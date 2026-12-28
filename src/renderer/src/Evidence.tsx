import { useEffect, useId, useRef, useState } from 'react'
import type { Segment } from '../../engine/types'
import { canPopover } from './browser-support'
import type { JumpTarget } from './evidence-jump'
import { formatTimestamp } from './format'
import type { SpeakerColours } from './speaker-colours'

/**
 * When a claim was said: its first cited Segment's time (and how many more). Hovering or
 * focusing it opens a popover with the cited Segments (text, Speaker, time); clicking it jumps to
 * them in the Transcript. Nothing for a claim whose Segments the transcript no longer has.
 */
export function Evidence({
  cited,
  colours,
  onJump
}: {
  cited: Segment[]
  colours: SpeakerColours
  onJump(target: JumpTarget): void
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const popover = useRef<HTMLDivElement>(null)
  const id = useId()
  // CSS anchor positioning ties the popover to its button; the name must be a dashed ident.
  const anchor = `--evidence${id.replace(/[^\w-]/g, '')}`

  useEffect(() => {
    // In the top layer, so the pane's scrolling never clips it.
    if (open && canPopover) popover.current?.showPopover()
  }, [open])

  if (cited.length === 0) return null
  const times = cited.map((s) => formatTimestamp(s.startMs))

  return (
    <span
      className="evidence"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="evidence-time"
        style={{ anchorName: anchor } as React.CSSProperties}
        aria-label={`Show in the Transcript: ${times.join(', ')}`}
        aria-describedby={open ? id : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
        onClick={() => {
          setOpen(false)
          onJump({ segmentIds: cited.map((s) => s.id) })
        }}
      >
        <time>{times[0]}</time>
        {cited.length > 1 && <span className="evidence-more">+{cited.length - 1}</span>}
        <span aria-hidden="true"> ↗</span>
      </button>
      {open && (
        <div
          ref={popover}
          id={id}
          role="tooltip"
          popover={canPopover ? 'manual' : undefined}
          className="evidence-popover"
          style={{ positionAnchor: anchor } as React.CSSProperties}
        >
          <ol>
            {cited.map((segment) => (
              <li key={segment.id} data-speaker-colour={colours.get(segment.speaker ?? '')}>
                <p className="evidence-who">
                  <span className="evidence-speaker">{segment.speaker ?? 'Unknown Speaker'}</span>
                  <time>{formatTimestamp(segment.startMs)}</time>
                </p>
                <p className="evidence-text">{segment.text}</p>
              </li>
            ))}
          </ol>
          <p className="evidence-hint">Click to show it in the Transcript</p>
        </div>
      )}
    </span>
  )
}
