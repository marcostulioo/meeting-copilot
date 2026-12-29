import { useEffect, useState } from 'react'
import type {
  Answer,
  Citation,
  FolderScope,
  SettingsState,
  UnavailableReason
} from '../../engine/types'
import { formatTimestamp, providerLabel, UNTITLED } from './format'

/** A Question the User asked while the window is open, and what came of it. */
export interface AskedQuestion {
  id: number
  question: string
  /** Where it was asked: a Folder (or the Meetings in none), or undefined for all Meetings. */
  scope: FolderScope | undefined
  /** The Folder it was asked in, by name; null for all Meetings. */
  folderName: string | null
  outcome:
    | { state: 'asking' }
    | { state: 'answered'; answer: Answer }
    | { state: 'failed'; reason: string }
}

/**
 * Whether the Summary provider can take a Question: OpenRouter needs a key; Groq needs a key and
 * the Zero Data Retention confirmation (the engine refuses either way; this says so up front).
 */
const providerReady = (settings: SettingsState): boolean => {
  if (settings.summaryProvider === 'openrouter') return settings.openRouterApiKey !== 'missing'
  if (settings.summaryProvider === 'groq') {
    return settings.groqApiKey !== 'missing' && settings.groqZdrConfirmed
  }
  return true
}

/**
 * Questions about the recent Meetings, in the history window's main pane. The Questions live in
 * the history window (`asked`), so they stay while the window is open and are never stored.
 */
export function AskPanel({
  asked,
  onAsk,
  onRetry,
  folderName,
  onOpenCitation
}: {
  /** Newest first. */
  asked: AskedQuestion[]
  onAsk(question: string): void
  /** Asks a Question again, where it was asked, e.g. once search by meaning can run. */
  onRetry(entry: AskedQuestion): void
  /** The Folder shown, by name: Questions are asked within it. Null for all Meetings. */
  folderName: string | null
  onOpenCitation(citation: Citation): void
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [question, setQuestion] = useState('')
  const [settings, setSettings] = useState<SettingsState | null>(null)

  // Read again when the window comes back to the front: the User may have just saved a key.
  useEffect(() => {
    let current = true
    const load = (): void => {
      void api.getSettings().then((loaded) => current && setSettings(loaded))
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      current = false
      window.removeEventListener('focus', load)
    }
  }, [api])

  const needsKey = settings ? !providerReady(settings) : false
  const asking = asked.some((entry) => entry.outcome.state === 'asking')

  function submit(event: React.FormEvent): void {
    event.preventDefault()
    const text = question.trim()
    if (text === '' || asking || needsKey) return
    onAsk(text)
    setQuestion('')
  }

  const openSettings = (): void => void api.openSettings()

  return (
    <section className="ask" aria-label="Ask your Meetings">
      <h2>Ask your Meetings</h2>
      {settings && (
        <p className="hint">
          Ask about your Meetings from the last {settings.vectorRetentionDays} days. Only the
          passages that match are sent to {providerLabel[settings.summaryProvider]}, and Questions
          are not saved.
        </p>
      )}
      {folderName && <p className="hint">Asking in {folderName}.</p>}
      {needsKey && (
        <div className="ask-setup">
          <p>
            Questions are answered by the Summary provider.{' '}
            {settings?.summaryProvider === 'groq'
              ? 'Add a Groq API key and confirm Zero Data Retention in Settings'
              : 'Add an OpenRouter API key in Settings'}
            , or choose Ollama, to ask.
          </p>
          <button type="button" onClick={openSettings}>
            Open Settings
          </button>
        </div>
      )}
      <form className="ask-form" onSubmit={submit}>
        <textarea
          aria-label="Question"
          placeholder="e.g. Who took on fixing the login?"
          rows={2}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            // Enter asks; Shift+Enter starts a new line.
            if (event.key === 'Enter' && !event.shiftKey) submit(event)
          }}
        />
        <button
          type="submit"
          className="primary"
          disabled={question.trim() === '' || asking || needsKey}
        >
          Ask
        </button>
      </form>
      {asked.length > 0 && (
        <ul className="ask-list" aria-label="Questions and Answers">
          {asked.map((entry) => (
            <li key={entry.id} className="ask-entry">
              <p className="question">{entry.question}</p>
              {entry.folderName && <p className="hint">in {entry.folderName}</p>}
              <Outcome
                entry={entry}
                onOpenCitation={onOpenCitation}
                onOpenSettings={openSettings}
                onRetry={asking ? undefined : () => onRetry(entry)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * Why a Question was not looked into and when it will work again. Search by meaning picks the
 * passages a Question sends; when it cannot run, nothing is sent (ticket 34).
 */
const unavailableText: Record<UnavailableReason, string> = {
  'meeting-in-progress':
    'A Meeting is being recorded. Questions work again once it is processed: search by meaning, which picks the passages to send, never runs beside a Meeting.',
  processing:
    'A Meeting is being processed. Questions work again once it is ready: search by meaning, which picks the passages to send, never runs beside a Meeting.',
  indexing:
    'A recent Meeting is still being prepared for search by meaning, which picks the passages to send. Try again in a moment.',
  'model-missing':
    'Questions need the search by meaning model, which is not on this Mac. Download it in setup, then reopen Meeting Copilot.',
  'timed-out':
    'Search by meaning, which picks the passages to send, took too long to start. Try again in a moment.',
  failed:
    'Search by meaning, which picks the passages to send, failed. Try again; if it keeps failing, reopen Meeting Copilot.'
}

function Outcome({
  entry,
  onOpenCitation,
  onOpenSettings,
  onRetry
}: {
  entry: AskedQuestion
  onOpenCitation(citation: Citation): void
  onOpenSettings(): void
  /** Absent while another Question is being asked. */
  onRetry?: () => void
}): React.JSX.Element {
  const { outcome } = entry
  if (outcome.state === 'asking') {
    return (
      <p role="status" className="hint">
        Looking through your recent Meetings…
      </p>
    )
  }
  if (outcome.state === 'failed') {
    return (
      <div className="ask-failed">
        <p role="alert" className="error">
          Could not answer: {outcome.reason}
        </p>
        <button type="button" onClick={onOpenSettings}>
          Open Settings
        </button>
      </div>
    )
  }
  const { answer } = outcome
  if (answer.kind === 'unavailable') {
    return (
      <div className="ask-unavailable">
        <p className="not-found">
          {unavailableText[answer.reason]} Nothing was sent to the Summary provider.
        </p>
        {answer.reason !== 'model-missing' && (
          <button type="button" onClick={onRetry} disabled={!onRetry}>
            Try again
          </button>
        )}
      </div>
    )
  }
  if (answer.kind === 'not-found') {
    const days = `the last ${answer.windowDays} days`
    return (
      <p className="not-found">
        {answer.reason === 'no-recent-meetings'
          ? `No Meetings from ${days} to look in.`
          : answer.reason === 'nothing-relevant'
            ? `I didn’t find that in your Meetings from ${days}. Nothing was sent to the Summary provider.`
            : `I didn’t find that in your Meetings from ${days}.`}
      </p>
    )
  }
  return (
    <>
      <ul className="claims">
        {answer.claims.map((claim, index) => (
          <li key={index}>
            {claim.text}{' '}
            {claim.citations.map((citation) => (
              <CitationLink
                key={citation.segmentId}
                citation={citation}
                onOpen={() => onOpenCitation(citation)}
              />
            ))}
          </li>
        ))}
      </ul>
      <p className="hint">
        Answered by {providerLabel[answer.provider]} ({answer.model}) from Meetings of the last{' '}
        {answer.windowDays} days. Check the Citations: they show what was said.
      </p>
    </>
  )
}

function CitationLink({
  citation,
  onOpen
}: {
  citation: Citation
  onOpen(): void
}): React.JSX.Element {
  const title = citation.meetingTitle ?? UNTITLED
  const at = formatTimestamp(citation.startMs)
  return (
    <button
      type="button"
      className="citation"
      aria-label={`Open “${title}” at ${at}`}
      title={`${citation.speaker ? `${citation.speaker}: ` : ''}${citation.text}`}
      onClick={onOpen}
    >
      {title} · {at}
    </button>
  )
}
