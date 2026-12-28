import { useEffect, useId, useRef, useState } from 'react'
import type { Segment, Summary } from '../../engine/types'
import { canPopover, reducedMotion } from './browser-support'
import type { JumpTarget } from './evidence-jump'
import { formatTimestamp } from './format'
import { meetingRibbon, tickKindLabel, tickName, tickPosition } from './meeting-ribbon'
import type { SpeakerColours } from './speaker-colours'
import { bandOf } from './speaker-turns'

/** A position on the ribbon as a CSS length, without floating-point noise. */
const percent = (value: number): string => `${Number(value.toFixed(4))}%`

/**
 * The Meeting ribbon: the whole Meeting as a thin timeline, one band per Speaker turn in the
 * Speaker's colour, and a tick wherever a Decision, Action Item or Open Question takes its
 * evidence (and wherever the User marked a moment). Hovering or focusing a tick shows its claim;
 * clicking it jumps there in the Transcript, selects it and pulses it once (not with Reduce
 * motion). The ticks are one Tab stop; the arrow keys, Home and End move along them in time
 * order. Nothing at all when there is nothing to lay out.
 */
export function MeetingRibbon({
  transcript,
  summary,
  userNotes,
  durationMs,
  colours,
  onJump
}: {
  transcript: readonly Segment[]
  summary: Summary | null
  userNotes: string
  durationMs: number | null
  colours: SpeakerColours
  onJump(target: JumpTarget): void
}): React.JSX.Element | null {
  const [open, setOpen] = useState<number | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  // The tick last jumped to pulses: a halo whose animation runs once; a new serial remounts it,
  // so jumping to the same tick again pulses it again.
  const [pulse, setPulse] = useState<{ index: number; serial: number } | null>(null)
  const [tabStop, setTabStop] = useState(0)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const popover = useRef<HTMLDivElement>(null)
  const id = useId()
  const tooltipId = `${id}-tooltip`
  // CSS anchor positioning ties the popover to its tick; the name must be a dashed ident.
  const anchorOf = (index: number): string => `--ribbon${id.replace(/[^\w-]/g, '')}-${index}`

  useEffect(() => {
    // In the top layer, so the pane's scrolling never clips it.
    if (open !== null && canPopover) popover.current?.showPopover()
  }, [open])

  const ribbon = meetingRibbon({ transcript, summary, userNotes, durationMs })
  if (!ribbon) return null
  const { lengthMs, turns, ticks } = ribbon
  const shown = open === null ? undefined : ticks[open]
  // The ticks change when the User Notes do (marked moments); the Tab stop stays on one of them.
  const stop = Math.min(tabStop, ticks.length - 1)

  function jump(index: number): void {
    setOpen(null)
    setSelected(index)
    setPulse(reducedMotion() ? null : { index, serial: (pulse?.serial ?? 0) + 1 })
    onJump(ticks[index].target)
  }

  function onKeyDown(event: React.KeyboardEvent): void {
    const last = ticks.length - 1
    const at = stop
    const next =
      event.key === 'ArrowRight'
        ? Math.min(last, at + 1)
        : event.key === 'ArrowLeft'
          ? Math.max(0, at - 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null
    if (next === null) {
      if (event.key === 'Escape') setOpen(null)
      return
    }
    event.preventDefault()
    buttons.current[next]?.focus()
  }

  return (
    <section className="meeting-ribbon" aria-label="Meeting ribbon">
      <div
        className="ribbon-track"
        role={turns.length > 0 ? 'img' : undefined}
        aria-label={turns.length > 0 ? `Speaker turns: ${turns.length}` : undefined}
        aria-hidden={turns.length > 0 ? undefined : true}
      >
        {turns.map((turn) => {
          const { left, width } = bandOf(turn, lengthMs)
          return (
            <span
              key={`${turn.speaker}-${turn.startMs}`}
              className="ribbon-band"
              data-speaker-colour={colours.get(turn.speaker)}
              title={`${turn.speaker} · ${formatTimestamp(turn.startMs)}–${formatTimestamp(turn.endMs)}`}
              style={{ left: percent(left), width: percent(width) }}
            />
          )
        })}
      </div>
      {ticks.length > 0 && (
        <div className="ribbon-ticks" role="toolbar" aria-label="Evidence" onKeyDown={onKeyDown}>
          {ticks.map((tick, index) => (
            <button
              key={index}
              ref={(button) => {
                buttons.current[index] = button
              }}
              type="button"
              className={[
                'ribbon-tick',
                tick.kind === 'marked-moment' ? 'ribbon-tick-mark' : 'ribbon-tick-claim'
              ].join(' ')}
              style={
                {
                  left: percent(tickPosition(tick.atMs, lengthMs)),
                  anchorName: anchorOf(index)
                } as React.CSSProperties
              }
              tabIndex={index === stop ? 0 : -1}
              aria-label={tickName(tick)}
              aria-describedby={open === index ? tooltipId : undefined}
              aria-current={selected === index ? 'true' : undefined}
              onMouseEnter={() => setOpen(index)}
              onMouseLeave={() => setOpen(null)}
              onFocus={() => {
                setTabStop(index)
                setOpen(index)
              }}
              onBlur={() => setOpen(null)}
              onClick={() => jump(index)}
            >
              {tick.kind === 'marked-moment' && <span aria-hidden="true">★</span>}
              {pulse?.index === index && (
                <span key={pulse.serial} className="ribbon-pulse" aria-hidden="true" />
              )}
            </button>
          ))}
        </div>
      )}
      {shown && (
        <div
          key={open}
          ref={popover}
          id={tooltipId}
          role="tooltip"
          popover={canPopover ? 'manual' : undefined}
          className="evidence-popover ribbon-popover"
          style={{ positionAnchor: anchorOf(open!) } as React.CSSProperties}
        >
          <p className="evidence-who">
            <span className="evidence-speaker">{tickKindLabel[shown.kind]}</span>
            <time>{formatTimestamp(shown.atMs)}</time>
          </p>
          {shown.text && <p className="evidence-text">{shown.text}</p>}
          <p className="evidence-hint">Click to show it in the Transcript</p>
        </div>
      )}
    </section>
  )
}
