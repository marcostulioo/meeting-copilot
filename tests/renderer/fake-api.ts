import type { EngineEvent, Meeting, MeetingDetail } from '../../src/engine/types'
import type { ImportResult, MeetingCopilotApi } from '../../src/shared/ipc'

/**
 * In-memory stand-in for the preload API (`window.meetingCopilot`). Tests seed Meetings,
 * decide what the next import returns and push engine events, then look at the window.
 */
export class FakeMeetingCopilotApi implements MeetingCopilotApi {
  private readonly meetings = new Map<string, MeetingDetail>()
  private readonly listeners = new Set<(event: EngineEvent) => void>()
  private nextImport: () => Promise<ImportResult> = async () => ({ imported: [], failed: [] })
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
      for (const meeting of result.imported ?? []) this.save({ ...meeting, finalTranscript: [] })
      return { imported: result.imported ?? [], failed: result.failed ?? [] }
    }
  }

  importWillThrow(error: unknown): void {
    this.nextImport = () => Promise.reject(error)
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
      .map(({ finalTranscript: _, ...meeting }) => meeting)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getMeeting(id: string): Promise<MeetingDetail | undefined> {
    const held = this.heldAnswers
    if (held) await new Promise<void>((resolve) => held.set(id, resolve))
    return this.meetings.get(id)
  }

  importAudioFiles(): Promise<ImportResult> {
    return this.nextImport()
  }

  onEngineEvent(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener)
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
    finalTranscript: [],
    ...overrides
  }
}
