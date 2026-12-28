import { useState } from 'react'
import type { NameSuggestion, Segment } from '../../engine/types'
import { Evidence } from './Evidence'
import { citedSegments, type JumpTarget } from './evidence-jump'
import { errorText } from './format'
import { speakerColourOf, type SpeakerColours } from './speaker-colours'

/** Names typed in one go: "Ana, Bruno" adds two. */
const typedNames = (text: string): string[] =>
  text
    .split(/[,;\n]/)
    .map((name) => name.trim())
    .filter((name) => name !== '')

/**
 * Who took part in the Meeting, as chips under its title: × removes one, "Add participant" types
 * more (Return adds them, several at once with commas; Escape or clicking elsewhere leaves).
 * Only names the User typed, never recognized from voices.
 */
export function ParticipantChips({
  meetingId,
  participants,
  onChanged
}: {
  meetingId: string
  participants: string[]
  onChanged(): Promise<void>
}): React.JSX.Element {
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function save(names: string[]): Promise<boolean> {
    setError(null)
    try {
      await window.meetingCopilot.setParticipants(meetingId, names)
      await onChanged()
      return true
    } catch (failure) {
      setError(errorText(failure))
      return false
    }
  }

  async function add(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const names = typedNames(draft)
    if (names.length === 0) return
    if (await save([...participants, ...names])) setDraft('')
  }

  function leave(): void {
    setAdding(false)
    setDraft('')
  }

  return (
    <div className="participants">
      <span className="participants-label" aria-hidden="true">
        With
      </span>
      <ul className="participant-chips" aria-label="Participants">
        {participants.map((name) => (
          <li key={name} className="chip participant-chip">
            <span>{name}</span>
            <button
              type="button"
              className="participant-remove"
              aria-label={`Remove ${name}`}
              title="Remove"
              onClick={() => void save(participants.filter((each) => each !== name))}
            >
              ×
            </button>
          </li>
        ))}
        <li>
          {adding ? (
            <form className="participant-form" onSubmit={add}>
              <input
                aria-label="Add participants"
                className="participant-input"
                value={draft}
                placeholder="Name, another name…"
                autoFocus
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => event.key === 'Escape' && leave()}
                onBlur={leave}
              />
            </form>
          ) : (
            <button type="button" className="chip add-participant" onClick={() => setAdding(true)}>
              {participants.length === 0 ? '+ Add participants' : '+ Add'}
            </button>
          )}
        </li>
      </ul>
      {error && (
        <p role="alert" className="error">
          Could not change the participants: {error}
        </p>
      )}
    </div>
  )
}

const reasonText: Record<NameSuggestion['reason'], string> = {
  introduced: 'introduced themselves',
  addressed: 'was called by name'
}

/**
 * The names the transcript suggests for unnamed Speakers, under the Speaker chips: each with the
 * Segments that support it (hover to read them, click to see them in the Transcript), "Use" to
 * name the Speaker as a rename does, and "Dismiss" to hide it for good.
 */
export function NameSuggestions({
  meetingId,
  suggestions,
  transcript,
  colours,
  onJump,
  onAccepted,
  onDismissed
}: {
  meetingId: string
  suggestions: NameSuggestion[]
  transcript: Segment[]
  colours: SpeakerColours
  onJump(target: JumpTarget): void
  /** After a Speaker was named from a suggestion, like after a rename. */
  onAccepted(): Promise<void>
  onDismissed(): Promise<void>
}): React.JSX.Element | null {
  const [error, setError] = useState<string | null>(null)
  if (suggestions.length === 0) return null

  async function act(action: () => Promise<void>, then: () => Promise<void>): Promise<void> {
    setError(null)
    try {
      await action()
      await then()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  const api = window.meetingCopilot
  return (
    <section className="name-suggestions" aria-label="Suggested names">
      <ul>
        {suggestions.map((suggestion) => (
          <li key={`${suggestion.label}\n${suggestion.name}`} className="name-suggestion">
            <span
              className="speaker-dot"
              aria-hidden="true"
              data-speaker-colour={speakerColourOf(colours, suggestion.label)}
            />
            <p className="name-suggestion-text">
              {suggestion.label} may be <strong>{suggestion.name}</strong>
              <span className="name-suggestion-reason"> · {reasonText[suggestion.reason]}</span>
            </p>
            <Evidence
              cited={citedSegments(transcript, suggestion.evidenceSegmentIds)}
              colours={colours}
              onJump={onJump}
            />
            <button
              type="button"
              className="name-suggestion-accept"
              aria-label={`Name ${suggestion.label} ${suggestion.name}`}
              onClick={() =>
                void act(
                  () => api.acceptNameSuggestion(meetingId, suggestion.label, suggestion.name),
                  onAccepted
                )
              }
            >
              Use “{suggestion.name}”
            </button>
            <button
              type="button"
              className="link-button name-suggestion-dismiss"
              aria-label={`Dismiss ${suggestion.name} for ${suggestion.label}`}
              onClick={() =>
                void act(
                  () => api.dismissNameSuggestion(meetingId, suggestion.label, suggestion.name),
                  onDismissed
                )
              }
            >
              Dismiss
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="error">
          Could not use the suggestion: {error}
        </p>
      )}
    </section>
  )
}
