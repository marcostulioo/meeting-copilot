// Writes Meetings straight into a data folder's database, as the app would have stored them,
// for tests of the readers outside the app (the MCP server) that need many Meetings with
// chosen Summaries fast, without transcribing anything. It writes through the engine's internal
// Store on purpose: the engine's public interface only creates Meetings by recording or
// importing audio, and these tests are about what outside readers see, not how it got there.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { actionItemKey } from '../../src/engine/action-items'
import { DATABASE_FILE, Store } from '../../src/engine/store'
import type { MeetingStage } from '../../src/engine/types'

export interface FixtureSegment {
  speaker: string | null
  startMs: number
  text: string
}

/** A Summary item; `evidence` are indexes into the Meeting's `segments`. */
export interface FixtureItem {
  text: string
  evidence?: number[]
}

export interface FixtureActionItem extends FixtureItem {
  owner?: string | null
  dueDate?: string | null
  /** Whether the User checked it off; open when omitted. */
  done?: boolean
}

export interface FixtureMeeting {
  id: string
  title: string | null
  createdAt: Date
  durationMs?: number | null
  stage?: MeetingStage
  segments?: FixtureSegment[]
  summary?: {
    decisions?: FixtureItem[]
    actionItems?: FixtureActionItem[]
    openQuestions?: FixtureItem[]
  }
  userNotes?: string
  /** Names the User gave Speaker labels, e.g. { 'Speaker 1': 'Ana' }. */
  speakerNames?: Record<string, string>
  /** Who took part, as the User listed them; none when omitted. */
  participants?: string[]
  /** The name of the Folder the Meeting is in, created on first use; none when omitted. */
  folder?: string
  /** When the User moved it to the Trash; not in the Trash when omitted. */
  trashedAt?: Date
}

/**
 * Stores the Meetings in `dataDir` (a new temporary folder when omitted) and returns it, with
 * `settings` stored as the Settings window would (e.g. `{ userName: 'Marcos' }`).
 */
export async function writeMeetings(
  meetings: FixtureMeeting[],
  dataDir?: string,
  settings: Record<string, unknown> = {}
): Promise<string> {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), 'meeting-copilot-fixture-')))
  const store = new Store(join(dir, DATABASE_FILE))
  store.saveSettings(settings)
  const folderIds = new Map<string, string>()
  const folderId = (name: string): string => {
    let id = folderIds.get(name)
    if (!id) {
      id = `folder-${folderIds.size + 1}`
      store.insertFolder({ id, name }, new Date(0).toISOString())
      folderIds.set(name, id)
    }
    return id
  }
  try {
    for (const meeting of meetings) {
      store.insertMeeting({
        id: meeting.id,
        source: 'imported',
        stage: meeting.stage ?? 'ready',
        failureReason: null,
        title: null,
        createdAt: meeting.createdAt.toISOString(),
        durationMs: meeting.durationMs ?? null,
        mainLanguage: null,
        summaryFailureReason: null,
        audioKeptAt: null,
        folder: null
      })
      store.saveFinalTranscript(
        meeting.id,
        'portuguese',
        (meeting.segments ?? []).map((s) => ({
          // "Me" is the microphone Channel, as a live Meeting stores it.
          channel: s.speaker === 'Me' ? ('microphone' as const) : null,
          speaker: s.speaker,
          startMs: s.startMs,
          endMs: s.startMs + 2_000,
          text: s.text
        }))
      )
      const ids = store.getFinalTranscript(meeting.id).map((s) => s.id)
      const item = ({ text, evidence = [] }: FixtureItem) => ({
        text,
        evidenceSegmentIds: evidence.map((index) => ids[index])
      })
      if (meeting.summary) {
        store.saveSummary(
          meeting.id,
          {
            decisions: (meeting.summary.decisions ?? []).map(item),
            actionItems: (meeting.summary.actionItems ?? []).map((a) => ({
              ...item(a),
              owner: a.owner ?? null,
              dueDate: a.dueDate ?? null
            })),
            openQuestions: (meeting.summary.openQuestions ?? []).map(item),
            provider: 'openrouter',
            model: 'fake/model-1',
            createdAt: meeting.createdAt.toISOString(),
            template: 'default'
          },
          meeting.title ?? '',
          'portuguese'
        )
      }
      for (const actionItem of meeting.summary?.actionItems ?? []) {
        if (actionItem.done) {
          const key = actionItemKey(actionItem.text)
          store.setActionItemDone(meeting.id, key, true, meeting.createdAt.toISOString())
        }
      }
      if (meeting.title !== null) store.setTitle(meeting.id, meeting.title)
      if (meeting.userNotes) store.setUserNotes(meeting.id, meeting.userNotes)
      for (const [label, name] of Object.entries(meeting.speakerNames ?? {})) {
        store.setSpeakerName(meeting.id, label, name)
      }
      if (meeting.participants) store.setParticipants(meeting.id, meeting.participants)
      if (meeting.folder) store.setFolder(meeting.id, folderId(meeting.folder))
      if (meeting.trashedAt) store.trashMeeting(meeting.id, meeting.trashedAt.toISOString())
    }
  } finally {
    store.close()
  }
  return dir
}
