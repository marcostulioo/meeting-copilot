import type { EngineEvent, Meeting, MeetingDetail, SearchHit } from '../../src/engine/types'
import type { ImportResult, MeetingCopilotApi } from '../../src/shared/ipc'

/**
 * In-memory stand-in for the preload API (`window.meetingCopilot`). Tests seed Meetings,
 * decide what the next import returns and push engine events, then look at the window.
 */
export class FakeMeetingCopilotApi implements MeetingCopilotApi {
  private readonly meetings = new Map<string, MeetingDetail>()
  private readonly listeners = new Set<(event: EngineEvent) => void>()
  private readonly searchAnswers = new Map<string, SearchHit[]>()
  private nextDelete: (id: string) => Promise<void> = async (id) => {
    this.meetings.delete(id)
    this.emit({ type: 'meeting-deleted', meetingId: id })
  }
  /** Every query the window searched for, in order. */
  readonly searches: string[] = []
  private searchError: unknown
  /** How many times the window subscribed to engine events. */
  subscriptionCount = 0
  /** When set, searchMeetings waits for the test to release each answer. */
  private heldSearches: Map<string, () => void> | undefined
  private nextImport: () => Promise<ImportResult> = async () => ({ imported: [], failed: [] })
  private regenerateFailure: unknown
  private editTitleFailure: unknown
  /** IDs of the Meetings the User asked to summarize again, in order. */
  readonly regenerateRequests: string[] = []
  /** When set, getMeeting waits for the test to release each answer. */
  private heldAnswers: Map<string, () => void> | undefined

  /** Adds or replaces a Meeting, as the engine would have stored it. */
  save(meeting: MeetingDetail): MeetingDetail {
    this.meetings.set(meeting.id, meeting)
    return meeting
  }

  /** What the next "Import audio…" returns: the files the engine imported and the ones it refused. */
  importWillReturn(result: Partial<ImportResult>): void {
    this.nextImport = async () => {
      for (const meeting of result.imported ?? []) {
        this.save({ ...meeting, finalTranscript: [], summary: null })
      }
      return { imported: result.imported ?? [], failed: result.failed ?? [] }
    }
  }

  /** What searching for exactly `query` returns; any other query finds nothing. */
  searchFinds(query: string, hits: SearchHit[]): void {
    this.searchAnswers.set(query, hits)
  }

  searchWillThrow(error: unknown): void {
    this.searchError = error
  }

  deleteWillThrow(error: unknown): void {
    this.nextDelete = () => Promise.reject(error)
  }

  importWillThrow(error: unknown): void {
    this.nextImport = () => Promise.reject(error)
  }

  /** Makes the next "generate Summary" calls fail, as the engine refuses them. */
  regenerateWillThrow(error: unknown): void {
    this.regenerateFailure = error
  }

  /** Makes the next title edits fail, as the engine refuses them. */
  editTitleWillThrow(error: unknown): void {
    this.editTitleFailure = error
  }

  /** Delivers an engine event to the window, as the main process forwards it. */
  emit(event: EngineEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  get listenerCount(): number {
    return this.listeners.size
  }

  /** Makes getMeeting answers wait until `release(id)` is called, to simulate a slow main process. */
  holdMeetingAnswers(): { release(id: string): void } {
    const held = new Map<string, () => void>()
    this.heldAnswers = held
    return {
      release: (id) => {
        held.get(id)?.()
        held.delete(id)
      }
    }
  }

  async listMeetings(): Promise<Meeting[]> {
    return [...this.meetings.values()]
      .map(({ finalTranscript: _, summary: __, ...meeting }) => meeting)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getMeeting(id: string): Promise<MeetingDetail | undefined> {
    const held = this.heldAnswers
    if (held) await new Promise<void>((resolve) => held.set(id, resolve))
    return this.meetings.get(id)
  }

  /** Makes search answers wait until `release(query)` is called, to simulate a slow main process. */
  holdSearchAnswers(): { release(query: string): void } {
    const held = new Map<string, () => void>()
    this.heldSearches = held
    return {
      release: (query) => {
        held.get(query)?.()
        held.delete(query)
      }
    }
  }

  async searchMeetings(query: string): Promise<SearchHit[]> {
    this.searches.push(query)
    const held = this.heldSearches
    if (held) await new Promise<void>((resolve) => held.set(query, resolve))
    if (this.searchError) throw this.searchError
    return this.searchAnswers.get(query) ?? []
  }

  /** Like the engine: forgets the Meeting and announces "meeting-deleted". */
  deleteMeeting(id: string): Promise<void> {
    return this.nextDelete(id)
  }

  importAudioFiles(): Promise<ImportResult> {
    return this.nextImport()
  }

  async regenerateSummary(id: string): Promise<void> {
    if (this.regenerateFailure !== undefined) throw this.regenerateFailure
    this.regenerateRequests.push(id)
  }

  async editTitle(id: string, title: string): Promise<Meeting> {
    if (this.editTitleFailure !== undefined) throw this.editTitleFailure
    const meeting = this.meetings.get(id)
    if (!meeting) throw new Error(`No Meeting with id ${id}`)
    const {
      finalTranscript: _,
      summary: __,
      ...updated
    } = this.save({ ...meeting, title: title.trim() })
    return updated
  }

  onEngineEvent(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener)
    this.subscriptionCount++
    return () => this.listeners.delete(listener)
  }
}

let count = 0

/** A Meeting with sensible defaults; override what the test cares about. */
export function aMeeting(overrides: Partial<MeetingDetail> = {}): MeetingDetail {
  count++
  return {
    id: `meeting-${count}`,
    source: 'imported',
    stage: 'ready',
    failureReason: null,
    title: null,
    createdAt: new Date(Date.UTC(2026, 11, count)).toISOString(),
    durationMs: 60_000,
    mainLanguage: 'portuguese',
    summaryFailureReason: null,
    finalTranscript: [],
    summary: null,
    ...overrides
  }
}

/** A search hit on one of the Meeting's Segments. */
export function aSegmentHit(
  meeting: MeetingDetail,
  segmentId: number,
  excerpt: SearchHit['excerpt']
): SearchHit {
  const segment = meeting.finalTranscript.find((s) => s.id === segmentId)
  return {
    meetingId: meeting.id,
    meetingTitle: meeting.title,
    meetingCreatedAt: meeting.createdAt,
    match: { source: 'segment', segmentId, startMs: segment?.startMs ?? 0 },
    excerpt
  }
}
