// Domain types of the Meeting engine. Vocabulary follows GLOSSARY.md.
// This file has no runtime code, so the renderer can import it as types only.

export type MeetingSource = 'live' | 'imported'

export type MeetingStage =
  | 'recording'
  | 'transcribing'
  | 'separating-speakers'
  | 'summarizing'
  | 'ready'
  | 'failed'

/** The source of a piece of audio. Imported Meetings have no Channel. */
export type Channel = 'microphone' | 'system'

export interface Meeting {
  id: string
  source: MeetingSource
  stage: MeetingStage
  /** Why the Meeting failed, when stage is "failed". */
  failureReason: string | null
  /** Generated later with the Summary; null until then. */
  title: string | null
  /** ISO 8601 timestamp of when the Meeting was created. */
  createdAt: string
  durationMs: number | null
  /** Main language detected by transcription, e.g. "portuguese". */
  mainLanguage: string | null
}

export interface Segment {
  id: number
  channel: Channel | null
  /** "Me", "Others", "Speaker 1"…; null when not known yet (e.g. imported Meetings). */
  speaker: string | null
  startMs: number
  endMs: number
  text: string
}

export interface MeetingDetail extends Meeting {
  finalTranscript: Segment[]
}

/** A piece of a search excerpt; `matched` pieces are the words that matched the query. */
export interface ExcerptPart {
  text: string
  matched: boolean
}

/** Where a search hit matched: the Meeting's title or one of its Final Transcript Segments. */
export type SearchMatch =
  | { source: 'title' }
  | { source: 'segment'; segmentId: number; startMs: number }

export interface SearchHit {
  meetingId: string
  meetingTitle: string | null
  meetingCreatedAt: string
  match: SearchMatch
  /** The matching text, or a window of it around the match, split at the matched words. */
  excerpt: ExcerptPart[]
}

/** Why whisper-server stopped: after the idle timeout, unexpectedly, or because the engine closed. */
export type TranscriberStopReason = 'idle' | 'crashed' | 'closed'

export type EngineEvent =
  | {
      type: 'meeting-stage-changed'
      meetingId: string
      stage: MeetingStage
      reason?: string
    }
  | { type: 'meeting-deleted'; meetingId: string }
  | { type: 'transcriber-started'; url: string }
  | { type: 'transcriber-stopped'; reason: TranscriberStopReason }

export type EngineEventListener = (event: EngineEvent) => void
