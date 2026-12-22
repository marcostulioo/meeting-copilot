import { DatabaseSync } from 'node:sqlite'
import { toExcerpt, toMatchQuery, MATCH_END, MATCH_START } from './search-query'
import type { Channel, Meeting, MeetingSource, MeetingStage, SearchHit, Segment } from './types'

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
  `,
  // Full-text search (FTS5). Final Segments are indexed through an external-content table
  // (the text stays only in "segments"), kept in sync by triggers, so every write path
  // through the store updates the index without extra code.
  `
  CREATE VIRTUAL TABLE segments_fts USING fts5(
    text,
    content = 'segments',
    content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2',
    prefix = '2 3'
  );
  CREATE TRIGGER segments_fts_insert AFTER INSERT ON segments WHEN new.kind = 'final' BEGIN
    INSERT INTO segments_fts (rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER segments_fts_delete AFTER DELETE ON segments WHEN old.kind = 'final' BEGIN
    INSERT INTO segments_fts (segments_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  CREATE TRIGGER segments_fts_update_old AFTER UPDATE OF kind, text ON segments WHEN old.kind = 'final' BEGIN
    INSERT INTO segments_fts (segments_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  CREATE TRIGGER segments_fts_update_new AFTER UPDATE OF kind, text ON segments WHEN new.kind = 'final' BEGIN
    INSERT INTO segments_fts (rowid, text) VALUES (new.id, new.text);
  END;
  INSERT INTO segments_fts (rowid, text) SELECT id, text FROM segments WHERE kind = 'final';
  `
]

const SEARCH_LIMIT = 50
/** Tokens of context the excerpt keeps around a match in a Segment. */
const EXCERPT_TOKENS = 16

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

interface SegmentHitRow {
  meeting_id: string
  title: string | null
  created_at: string
  segment_id: number
  start_ms: number
  excerpt: string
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

  setStage(id: string, stage: MeetingStage, failureReason: string | null): void {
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

  /** Meetings whose Final Transcript matches the User's query, best matches first. */
  search(query: string): SearchHit[] {
    const match = toMatchQuery(query)
    if (!match) return []
    const rows = this.db
      .prepare(
        `SELECT m.id AS meeting_id, m.title, m.created_at, s.id AS segment_id, s.start_ms,
                snippet(segments_fts, 0, ?, ?, '…', ?) AS excerpt
         FROM segments_fts
         JOIN segments s ON s.id = segments_fts.rowid
         JOIN meetings m ON m.id = s.meeting_id
         WHERE segments_fts MATCH ?
         ORDER BY rank, s.start_ms
         LIMIT ?`
      )
      .all(MATCH_START, MATCH_END, EXCERPT_TOKENS, match, SEARCH_LIMIT) as unknown as SegmentHitRow[]
    return rows.map((row) => ({
      meetingId: row.meeting_id,
      meetingTitle: row.title,
      meetingCreatedAt: row.created_at,
      match: { source: 'segment', segmentId: row.segment_id, startMs: row.start_ms },
      excerpt: toExcerpt(row.excerpt)
    }))
  }

  close(): void {
    this.db.close()
  }
}
