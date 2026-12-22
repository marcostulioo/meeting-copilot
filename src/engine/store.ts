import { DatabaseSync } from 'node:sqlite'
import type { Channel, Meeting, MeetingSource, MeetingStage, Segment } from './types'

/** A Segment as produced by transcription, before it is stored. */
export interface NewSegment {
  channel: Channel | null
  speaker: string | null
  startMs: number
  endMs: number
  text: string
}

// Each entry migrates the schema one version up; PRAGMA user_version records how far we got.
const migrations: string[] = [
  `
  CREATE TABLE meetings (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('live', 'imported')),
    stage TEXT NOT NULL,
    failure_reason TEXT,
    title TEXT,
    created_at TEXT NOT NULL,
    duration_ms INTEGER,
    main_language TEXT
  );
  CREATE TABLE segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('provisional', 'final')),
    channel TEXT CHECK (channel IN ('microphone', 'system')),
    speaker TEXT,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    text TEXT NOT NULL
  );
  CREATE INDEX segments_by_meeting ON segments(meeting_id, kind, start_ms);
  `
]

interface MeetingRow {
  id: string
  source: MeetingSource
  stage: MeetingStage
  failure_reason: string | null
  title: string | null
  created_at: string
  duration_ms: number | null
  main_language: string | null
}

interface SegmentRow {
  id: number
  channel: Channel | null
  speaker: string | null
  start_ms: number
  end_ms: number
  text: string
}

const toMeeting = (row: MeetingRow): Meeting => ({
  id: row.id,
  source: row.source,
  stage: row.stage,
  failureReason: row.failure_reason,
  title: row.title,
  createdAt: row.created_at,
  durationMs: row.duration_ms,
  mainLanguage: row.main_language
})

const toSegment = (row: SegmentRow): Segment => ({
  id: row.id,
  channel: row.channel,
  speaker: row.speaker,
  startMs: row.start_ms,
  endMs: row.end_ms,
  text: row.text
})

/** SQLite persistence for Meetings and Segments (built-in `node:sqlite`, no native addon). */
export class Store {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.migrate()
  }

  private migrate(): void {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as {
      user_version: number
    }
    for (let next = version; next < migrations.length; next++) {
      this.transaction(() => {
        this.db.exec(migrations[next])
        this.db.exec(`PRAGMA user_version = ${next + 1}`)
      })
    }
  }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN')
    try {
      work()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  insertMeeting(meeting: Meeting): void {
    this.db
      .prepare(
        `INSERT INTO meetings (id, source, stage, failure_reason, title, created_at, duration_ms, main_language)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        meeting.id,
        meeting.source,
        meeting.stage,
        meeting.failureReason,
        meeting.title,
        meeting.createdAt,
        meeting.durationMs,
        meeting.mainLanguage
      )
  }

  getMeeting(id: string): Meeting | undefined {
    const row = this.db.prepare('SELECT * FROM meetings WHERE id = ?').get(id)
    return row ? toMeeting(row as unknown as MeetingRow) : undefined
  }

  listMeetings(): Meeting[] {
    const rows = this.db.prepare('SELECT * FROM meetings ORDER BY created_at DESC, rowid DESC').all()
    return (rows as unknown as MeetingRow[]).map(toMeeting)
  }

  setStage(id: string, stage: MeetingStage, failureReason: string | null = null): void {
    this.db
      .prepare('UPDATE meetings SET stage = ?, failure_reason = ? WHERE id = ?')
      .run(stage, failureReason, id)
  }

  setDuration(id: string, durationMs: number): void {
    this.db.prepare('UPDATE meetings SET duration_ms = ? WHERE id = ?').run(durationMs, id)
  }

  /** Replaces the Meeting's Final Transcript and records its main language in one transaction. */
  saveFinalTranscript(id: string, mainLanguage: string | null, segments: NewSegment[]): void {
    this.transaction(() => {
      this.db.prepare(`DELETE FROM segments WHERE meeting_id = ? AND kind = 'final'`).run(id)
      const insert = this.db.prepare(
        `INSERT INTO segments (meeting_id, kind, channel, speaker, start_ms, end_ms, text)
         VALUES (?, 'final', ?, ?, ?, ?, ?)`
      )
      for (const s of segments) {
        insert.run(id, s.channel, s.speaker, s.startMs, s.endMs, s.text)
      }
      this.db.prepare('UPDATE meetings SET main_language = ? WHERE id = ?').run(mainLanguage, id)
    })
  }

  getFinalTranscript(id: string): Segment[] {
    const rows = this.db
      .prepare(
        `SELECT id, channel, speaker, start_ms, end_ms, text FROM segments
         WHERE meeting_id = ? AND kind = 'final' ORDER BY start_ms, id`
      )
      .all(id)
    return (rows as unknown as SegmentRow[]).map(toSegment)
  }

  close(): void {
    this.db.close()
  }
}
