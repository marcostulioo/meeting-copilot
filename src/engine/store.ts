import { DatabaseSync } from 'node:sqlite'
import { actionItemKey } from './action-items'
import { nameKey, type LabeledText } from './name-suggestions'
import { carrySpeakerNames, moveEvidence, type LabeledSegment } from './retranscription'
import { toExcerpt, toMatchQuery, MATCH_END, MATCH_START } from './search-query'
import { storedSummaryTemplateId } from './summary-templates'
import type { CarriedWord } from './transcriber'
import { USER_SPEAKER, userSpeakerName } from './user-name'
import type {
  ActionItem,
  Channel,
  Folder,
  FolderRef,
  FolderScope,
  GeneratedActionItem,
  Meeting,
  MeetingSource,
  MeetingStage,
  SearchHit,
  SearchMatch,
  Segment,
  Speaker,
  Summary,
  SummaryItem,
  SummaryTemplateId
} from './types'

/** The database's file name, in the app's data folder. */
export const DATABASE_FILE = 'meeting-copilot.sqlite'

/**
 * How long a read waits for the database when the app holds a lock it cannot read past (in
 * WAL mode only a checkpoint that resets the log, or recovering it after a crash, does that).
 */
const READ_BUSY_TIMEOUT_MS = 5_000

/** An Action Item of a stored Summary, with the Meeting it came from. */
export interface StoredActionItem {
  meetingId: string
  meetingTitle: string | null
  meetingCreatedAt: string
  meetingFolder: FolderRef | null
  /** The Summary was made from an earlier Final Transcript (see Summary.stale). */
  summaryStale: boolean
  actionItem: ActionItem
}

/** A Meeting in the Trash, with when it was moved there (ISO 8601). */
export interface StoredTrashedMeeting extends Meeting {
  trashedAt: string
}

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
  // Full-text search (FTS5), kept in sync by triggers so every write through the store
  // updates the index with no extra code. Accents and case are folded by the tokenizer.
  // - segments_fts: Final Segments, as an external-content table (text stays in "segments";
  //   rowid = segment id, so updates and deletes touch one row).
  // - meeting_text_fts: text that belongs to the Meeting as a whole, one row per field.
  //   The title here; User Notes add field 'user-notes' with their own triggers (ticket 06).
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

  CREATE VIRTUAL TABLE meeting_text_fts USING fts5(
    meeting_id UNINDEXED,
    field UNINDEXED,
    text,
    tokenize = 'unicode61 remove_diacritics 2',
    prefix = '2 3'
  );
  CREATE TRIGGER meeting_title_fts_insert AFTER INSERT ON meetings WHEN new.title IS NOT NULL BEGIN
    INSERT INTO meeting_text_fts (meeting_id, field, text) VALUES (new.id, 'title', new.title);
  END;
  CREATE TRIGGER meeting_title_fts_update AFTER UPDATE OF title ON meetings BEGIN
    DELETE FROM meeting_text_fts WHERE meeting_id = old.id AND field = 'title';
    INSERT INTO meeting_text_fts (meeting_id, field, text)
      SELECT new.id, 'title', new.title WHERE new.title IS NOT NULL;
  END;
  CREATE TRIGGER meeting_text_fts_delete AFTER DELETE ON meetings BEGIN
    DELETE FROM meeting_text_fts WHERE meeting_id = old.id;
  END;
  INSERT INTO meeting_text_fts (meeting_id, field, text)
    SELECT id, 'title', title FROM meetings WHERE title IS NOT NULL;
  `,
  // Summaries (ticket 03). One per Meeting; its items, with their evidence Segment IDs, as JSON.
  `
  ALTER TABLE meetings ADD COLUMN summary_failure_reason TEXT;
  ALTER TABLE meetings ADD COLUMN title_edited INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE summaries (
    meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL,
    items TEXT NOT NULL
  );
  `,
  // App settings the engine owns (ticket 09: auto-export), one JSON value per key.
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // Secrets (ticket 10: the OpenRouter API key), only ever encrypted, kept apart from settings
  // so no settings read can leak them.
  `
  CREATE TABLE secrets (
    name TEXT PRIMARY KEY,
    encrypted BLOB NOT NULL
  );
  `,
  // Speaker renames (ticket 12): the name the User gave a Speaker label in one Meeting.
  `
  CREATE TABLE speaker_names (
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (meeting_id, label)
  );
  `,
  // User Notes (ticket 06): what the User typed about one Meeting, during or after it. Searchable
  // as the 'user-notes' field of meeting_text_fts, kept in sync by triggers like the title.
  `
  CREATE TABLE user_notes (
    meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    text TEXT NOT NULL
  );
  CREATE TRIGGER user_notes_fts_insert AFTER INSERT ON user_notes BEGIN
    INSERT INTO meeting_text_fts (meeting_id, field, text) VALUES (new.meeting_id, 'user-notes', new.text);
  END;
  CREATE TRIGGER user_notes_fts_update AFTER UPDATE OF text ON user_notes BEGIN
    DELETE FROM meeting_text_fts WHERE meeting_id = old.meeting_id AND field = 'user-notes';
    INSERT INTO meeting_text_fts (meeting_id, field, text) VALUES (new.meeting_id, 'user-notes', new.text);
  END;
  CREATE TRIGGER user_notes_fts_delete AFTER DELETE ON user_notes BEGIN
    DELETE FROM meeting_text_fts WHERE meeting_id = old.meeting_id AND field = 'user-notes';
  END;
  `,
  // Audio retention (ticket 11): when a live Meeting's audio was kept after its Final
  // Transcript; NULL when none is kept.
  `
  ALTER TABLE meetings ADD COLUMN audio_kept_at TEXT;
  `,
  // Re-transcription (ticket 23): a Summary made from a Final Transcript replaced since.
  `
  ALTER TABLE summaries ADD COLUMN stale INTEGER NOT NULL DEFAULT 0;
  `,
  // Folders (ticket 27): a Meeting is in at most one, or none (folder_id NULL). Deleting a
  // Folder leaves its Meetings in none (ON DELETE SET NULL). The engine refuses names that differ
  // only in case; the index backs it up for ASCII letters.
  `
  CREATE TABLE folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX folders_by_name ON folders(name COLLATE NOCASE);
  ALTER TABLE meetings ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL;
  CREATE INDEX meetings_by_folder ON meetings(folder_id);
  `,
  // Search by meaning (ticket 26): one vector per Final Transcript Segment of a recent Meeting,
  // from the embedding model named in `model`. Replacing a Final Transcript or deleting a Meeting
  // deletes its vectors (ON DELETE CASCADE); the engine deletes those older than the retention
  // Setting.
  `
  CREATE TABLE segment_vectors (
    segment_id INTEGER PRIMARY KEY REFERENCES segments(id) ON DELETE CASCADE,
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    vector BLOB NOT NULL
  );
  CREATE INDEX segment_vectors_by_meeting ON segment_vectors(meeting_id, model);
  `,
  // The Trash (ticket 46): deleting a Meeting stamps `trashed_at` instead of removing it. Every
  // read of Meetings leaves trashed ones out (see meetingFilter); restoring clears the stamp, and
  // Delete Now or the purge 30 days later delete the row as a delete always did.
  `
  ALTER TABLE meetings ADD COLUMN trashed_at TEXT;
  CREATE INDEX meetings_by_trashed_at ON meetings(trashed_at);
  `,
  // Summary templates (ticket 44): the template a Meeting's next Summary uses (NULL: the default
  // in Settings) and the one each Summary was made with. Summaries made before templates used
  // the default prompt, and their Meetings keep it.
  `
  ALTER TABLE meetings ADD COLUMN summary_template TEXT;
  ALTER TABLE summaries ADD COLUMN template TEXT NOT NULL DEFAULT 'default';
  UPDATE meetings SET summary_template = 'default' WHERE id IN (SELECT meeting_id FROM summaries);
  `,
  // Action Item checkboxes (ticket 45): the Action Items the User checked off in one Meeting, by
  // the key of their text (see action-items.ts), so a regenerated Summary keeps the state of an
  // item with the same text. Saving a Summary deletes the keys it no longer has.
  `
  CREATE TABLE action_items_done (
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL,
    done_at TEXT NOT NULL,
    PRIMARY KEY (meeting_id, item_key)
  );
  `,
  // Participants and Speaker name suggestions (ticket 48): who took part in a Meeting, as the
  // User listed them, and the suggestions the User dismissed (by Speaker label and the name's
  // nameKey). Suggestions themselves are computed from the transcript's text when read; nothing
  // about voices is stored (ADR 0004).
  `
  CREATE TABLE participants (
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (meeting_id, position)
  );
  CREATE TABLE dismissed_name_suggestions (
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    name_key TEXT NOT NULL,
    PRIMARY KEY (meeting_id, label, name_key)
  );
  `
]

/** Segments ("s") joined with the names the User gave their Speakers ("n"), for SPEAKER_NAME. */
const SEGMENTS_WITH_SPEAKER_NAMES = `FROM segments s
  LEFT JOIN speaker_names n ON n.meeting_id = s.meeting_id AND n.label = s.speaker`
/**
 * A Segment's Speaker as the User named them, or its label; "Me" as the parameter `:me` (the
 * User's name, see `userSpeakerName`). Only how it reads changes: the label stays "Me".
 */
const SPEAKER_NAME = `CASE WHEN s.speaker = '${USER_SPEAKER}' THEN :me ELSE COALESCE(n.name, s.speaker) END`
/** The columns of a Segment ("s") as SegmentRow reads them, its Speaker as SPEAKER_NAME. */
const SEGMENT_COLUMNS = `s.id, s.channel, ${SPEAKER_NAME} AS speaker, s.start_ms, s.end_ms, s.text`

/** Meetings ("m") with the name of their Folder, for MeetingRow. */
const MEETINGS_WITH_FOLDERS = `SELECT m.*, f.name AS folder_name FROM meetings m
  LEFT JOIN folders f ON f.id = m.folder_id`

/** SQL that keeps the Meetings ("m") not in the Trash: the only ones anything reads. */
const NOT_TRASHED = 'm.trashed_at IS NULL'

/**
 * SQL that keeps the Meetings ("m") outside the Trash and in a FolderScope, with its parameters:
 * every such Meeting without one, those in no Folder for a null `folderId`.
 */
function meetingFilter(scope: FolderScope | undefined): {
  sql: string
  params: { folder?: string | null }
} {
  if (!scope) return { sql: NOT_TRASHED, params: {} }
  return { sql: `${NOT_TRASHED} AND m.folder_id IS :folder`, params: { folder: scope.folderId } }
}

/** Folder names in reading order, whatever the case or accents (numbers by value). */
const FOLDER_ORDER = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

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
  summary_failure_reason: string | null
  audio_kept_at: string | null
  folder_id: string | null
  /** When the Meeting was moved to the Trash; null while it is not in it. */
  trashed_at: string | null
  /** From the Meeting's Folder (see MEETINGS_WITH_FOLDERS). */
  folder_name: string | null
}

interface SummaryRow {
  provider: Summary['provider']
  model: string
  created_at: string
  items: string
  stale: 0 | 1
  template: string
  /** JSON list of the keys of its Action Items the User checked off (see DONE_KEYS). */
  done_keys: string
}

/**
 * The part of a Summary stored as JSON: its items as generated, without the done state, which
 * lives in action_items_done.
 */
interface SummaryItems {
  decisions: SummaryItem[]
  actionItems: GeneratedActionItem[]
  openQuestions: SummaryItem[]
}

/** The keys of the Action Items checked off in the Meeting "m", as a JSON list. */
const DONE_KEYS = `(SELECT json_group_array(d.item_key) FROM action_items_done d
  WHERE d.meeting_id = m.id) AS done_keys`

/** A Summary's items as stored: Action Items without their done state. */
const toStoredItems = (summary: {
  decisions: SummaryItem[]
  actionItems: GeneratedActionItem[]
  openQuestions: SummaryItem[]
}): SummaryItems => ({
  decisions: summary.decisions,
  actionItems: summary.actionItems.map(({ text, evidenceSegmentIds, owner, dueDate }) => ({
    text,
    evidenceSegmentIds,
    owner,
    dueDate
  })),
  openQuestions: summary.openQuestions
})

/** The Action Items stored as JSON, each with whether its key is among the done keys. */
function withDoneState(actionItems: GeneratedActionItem[], doneKeys: string): ActionItem[] {
  const done = new Set(JSON.parse(doneKeys) as string[])
  return actionItems.map((item) => ({ ...item, done: done.has(actionItemKey(item.text)) }))
}

interface SegmentRow {
  id: number
  channel: Channel | null
  speaker: string | null
  start_ms: number
  end_ms: number
  text: string
}

interface HitRow {
  meeting_id: string
  title: string | null
  created_at: string
  /** Where it matched: a field of meeting_text_fts or a Segment. */
  field: SearchMatch['source']
  /** null unless it matched a Segment. */
  segment_id: number | null
  start_ms: number | null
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
  mainLanguage: row.main_language,
  summaryFailureReason: row.summary_failure_reason,
  audioKeptAt: row.audio_kept_at,
  folder: row.folder_id === null ? null : { id: row.folder_id, name: row.folder_name! }
})

const toTrashedMeeting = (row: MeetingRow): StoredTrashedMeeting => ({
  ...toMeeting(row),
  trashedAt: row.trashed_at!
})

const toSegment = (row: SegmentRow): Segment => ({
  id: row.id,
  channel: row.channel,
  speaker: row.speaker,
  startMs: row.start_ms,
  endMs: row.end_ms,
  text: row.text
})

/**
 * SQLite persistence for Meetings and Segments (built-in `node:sqlite`, no native addon).
 *
 * The database is in WAL mode, so a read never waits for a write and a write never waits for
 * a read: processes outside the app (the MCP server) can read while the app records.
 */
export class Store {
  private readonly db: DatabaseSync

  /**
   * Opens (creating it if needed) and migrates the database at `path`; the app's store.
   * `readOnly` opens an existing database without ever writing to it, for readers outside the
   * app: no migration, no journal mode change, and SQLite refuses any write. It throws when
   * there is no database, or when it is older than this code (the app migrates it on launch).
   */
  constructor(path: string, options: { readOnly?: boolean } = {}) {
    if (options.readOnly) {
      this.db = new DatabaseSync(path, { readOnly: true, timeout: READ_BUSY_TIMEOUT_MS })
      // Belt and braces: even a statement that slipped through could not write.
      this.db.exec('PRAGMA query_only = ON')
      if (this.schemaVersion() < migrations.length) {
        this.db.close()
        throw new Error(
          'The Meeting Copilot database is from an older version of the app: open Meeting Copilot once to update it.'
        )
      }
      return
    }
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.migrate()
  }

  private schemaVersion(): number {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as {
      user_version: number
    }
    return version
  }

  private migrate(): void {
    for (let next = this.schemaVersion(); next < migrations.length; next++) {
      this.transaction(() => {
        this.db.exec(migrations[next])
        this.db.exec(`PRAGMA user_version = ${next + 1}`)
      })
    }
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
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

  /** The Meeting, unless there is none or it is in the Trash (see `getTrashedMeeting`). */
  getMeeting(id: string): Meeting | undefined {
    const row = this.db
      .prepare(`${MEETINGS_WITH_FOLDERS} WHERE m.id = ? AND ${NOT_TRASHED}`)
      .get(id)
    return row ? toMeeting(row as unknown as MeetingRow) : undefined
  }

  /** The Meeting if it is in the Trash, with when it was moved there. */
  getTrashedMeeting(id: string): StoredTrashedMeeting | undefined {
    const row = this.db
      .prepare(`${MEETINGS_WITH_FOLDERS} WHERE m.id = ? AND m.trashed_at IS NOT NULL`)
      .get(id)
    return row ? toTrashedMeeting(row as unknown as MeetingRow) : undefined
  }

  /** The Meetings in the Trash, the last one moved there first. */
  listTrashedMeetings(): StoredTrashedMeeting[] {
    const rows = this.db
      .prepare(
        `${MEETINGS_WITH_FOLDERS} WHERE m.trashed_at IS NOT NULL
         ORDER BY m.trashed_at DESC, m.rowid DESC`
      )
      .all()
    return (rows as unknown as MeetingRow[]).map(toTrashedMeeting)
  }

  /**
   * Moves the Meeting to the Trash at `at` (ISO 8601). Returns false when there is no such
   * Meeting or it is in the Trash already.
   */
  trashMeeting(id: string, at: string): boolean {
    return (
      this.db
        .prepare(`UPDATE meetings SET trashed_at = ? WHERE id = ? AND trashed_at IS NULL`)
        .run(at, id).changes > 0
    )
  }

  /** Takes the Meeting out of the Trash. Returns false when it was not in it. */
  restoreMeeting(id: string): boolean {
    return (
      this.db
        .prepare(`UPDATE meetings SET trashed_at = NULL WHERE id = ? AND trashed_at IS NOT NULL`)
        .run(id).changes > 0
    )
  }

  /** Meetings in the scope (all without one), most recent first. */
  listMeetings(scope?: FolderScope): Meeting[] {
    const filter = meetingFilter(scope)
    const rows = this.db
      .prepare(
        `${MEETINGS_WITH_FOLDERS} WHERE ${filter.sql} ORDER BY m.created_at DESC, m.rowid DESC`
      )
      .all(filter.params)
    return (rows as unknown as MeetingRow[]).map(toMeeting)
  }

  /**
   * Folders by name as people read them (case and accents aside: "Águas" before "Beta"; SQLite's
   * NOCASE only folds ASCII), each with how many Meetings are in it.
   */
  listFolders(): Folder[] {
    const folders = this.db
      .prepare(
        `SELECT f.id, f.name, COUNT(m.id) AS meetingCount FROM folders f
         LEFT JOIN meetings m ON m.folder_id = f.id AND ${NOT_TRASHED}
         GROUP BY f.id`
      )
      .all() as unknown as Folder[]
    return folders.sort((a, b) => FOLDER_ORDER.compare(a.name, b.name))
  }

  hasFolder(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM folders WHERE id = ?').get(id) !== undefined
  }

  insertFolder(folder: FolderRef, createdAt: string): void {
    this.db
      .prepare('INSERT INTO folders (id, name, created_at) VALUES (?, ?, ?)')
      .run(folder.id, folder.name, createdAt)
  }

  /** Returns false when there is no such Folder. */
  renameFolder(id: string, name: string): boolean {
    return this.db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(name, id).changes > 0
  }

  /** Deletes the Folder, if there is one; its Meetings are left in none (ON DELETE SET NULL). */
  deleteFolder(id: string): void {
    this.db.prepare('DELETE FROM folders WHERE id = ?').run(id)
  }

  /** Puts the Meeting in the Folder, or in none for null. */
  setFolder(meetingId: string, folderId: string | null): void {
    this.db.prepare('UPDATE meetings SET folder_id = ? WHERE id = ?').run(folderId, meetingId)
  }

  setStage(id: string, stage: MeetingStage, failureReason: string | null): void {
    this.db
      .prepare('UPDATE meetings SET stage = ?, failure_reason = ? WHERE id = ?')
      .run(stage, failureReason, id)
  }

  setDuration(id: string, durationMs: number): void {
    this.db.prepare('UPDATE meetings SET duration_ms = ? WHERE id = ?').run(durationMs, id)
  }

  /**
   * Replaces the Meeting's Final Transcript, and its Provisional Transcript with it, and records
   * its main language in one transaction.
   */
  saveFinalTranscript(id: string, mainLanguage: string | null, segments: NewSegment[]): void {
    this.transaction(() => {
      this.db.prepare(`DELETE FROM segments WHERE meeting_id = ?`).run(id)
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

  /**
   * Adds Provisional Transcript Segments of one Channel. `carried` text is first appended to
   * the Channel's last provisional Segment (a word split between two pieces of live audio),
   * whose end moves to `carried.endMs` when given. Returns the Segments added or changed.
   */
  addProvisionalSegments(
    id: string,
    channel: Channel,
    speaker: string,
    carried: CarriedWord | null,
    segments: Omit<NewSegment, 'channel' | 'speaker'>[]
  ): Segment[] {
    return this.transaction(() => {
      const ids: number[] = []
      const last =
        carried &&
        (this.db
          .prepare(
            `SELECT id FROM segments WHERE meeting_id = ? AND kind = 'provisional' AND channel = ?
             ORDER BY start_ms DESC, id DESC LIMIT 1`
          )
          .get(id, channel) as { id: number } | undefined)
      if (carried && last) {
        this.db
          .prepare(
            `UPDATE segments SET text = text || ?, end_ms = MAX(end_ms, COALESCE(?, end_ms))
             WHERE id = ?`
          )
          .run(carried.text, carried.endMs, last.id)
        ids.push(last.id)
      }
      const insert = this.db.prepare(
        `INSERT INTO segments (meeting_id, kind, channel, speaker, start_ms, end_ms, text)
         VALUES (?, 'provisional', ?, ?, ?, ?, ?) RETURNING id`
      )
      for (const s of segments) {
        const row = insert.get(id, channel, speaker, s.startMs, s.endMs, s.text) as { id: number }
        ids.push(row.id)
      }
      const select = this.db.prepare(
        `SELECT ${SEGMENT_COLUMNS} ${SEGMENTS_WITH_SPEAKER_NAMES} WHERE s.id = :segmentId`
      )
      const me = this.userSpeakerName()
      return ids.map((segmentId) =>
        toSegment(select.get({ segmentId, me }) as unknown as SegmentRow)
      )
    })
  }

  /** The Provisional Transcript, until the Final Transcript replaces it. */
  getProvisionalTranscript(id: string): Segment[] {
    const rows = this.db
      .prepare(
        `SELECT ${SEGMENT_COLUMNS} ${SEGMENTS_WITH_SPEAKER_NAMES}
         WHERE s.meeting_id = :id AND s.kind = 'provisional' ORDER BY s.start_ms, s.id`
      )
      .all({ id, me: this.userSpeakerName() })
    return (rows as unknown as SegmentRow[]).map(toSegment)
  }

  /**
   * Stores the Meeting's Summary (replacing any earlier one), its main language and, unless
   * the User has edited the title, the generated title. Clears any earlier failure. The
   * Summary's template becomes the Meeting's, so its next Summary uses it too.
   */
  saveSummary(
    id: string,
    summary: Omit<Summary, 'stale' | 'actionItems'> & { actionItems: GeneratedActionItem[] },
    title: string,
    mainLanguage: string
  ): void {
    const items = toStoredItems(summary)
    const keys = summary.actionItems.map((item) => actionItemKey(item.text))
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO summaries (meeting_id, provider, model, created_at, items, template)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          summary.provider,
          summary.model,
          summary.createdAt,
          JSON.stringify(items),
          summary.template
        )
      this.db
        .prepare(
          `UPDATE meetings SET summary_failure_reason = NULL, main_language = ?,
             title = CASE WHEN title_edited THEN title ELSE ? END, summary_template = ?
           WHERE id = ?`
        )
        .run(mainLanguage, title, summary.template, id)
      // The done state of items the new Summary dropped is forgotten (see action-items.ts).
      this.db
        .prepare(
          `DELETE FROM action_items_done
           WHERE meeting_id = ? AND item_key NOT IN (SELECT value FROM json_each(?))`
        )
        .run(id, JSON.stringify(keys))
    })
  }

  /**
   * Checks the Action Item whose text has this key off in the Meeting, `at` being when (ISO
   * 8601), or opens it again.
   */
  setActionItemDone(id: string, key: string, done: boolean, at: string): void {
    if (done) {
      this.db
        .prepare(
          `INSERT INTO action_items_done (meeting_id, item_key, done_at) VALUES (?, ?, ?)
           ON CONFLICT (meeting_id, item_key) DO NOTHING`
        )
        .run(id, key, at)
    } else {
      this.db
        .prepare('DELETE FROM action_items_done WHERE meeting_id = ? AND item_key = ?')
        .run(id, key)
    }
  }

  /**
   * Replaces the Final Transcript of a Meeting transcribed again (`segments` carry their Speaker
   * labels), in one transaction, carrying over what still applies by time (see
   * retranscription.ts): the names the User gave its voices, moved to their new labels (the
   * others are dropped), and its Summary's evidence, moved to the new Segments, the Summary
   * marked stale. The main language stays the one the Summary detected.
   */
  replaceFinalTranscript(id: string, segments: NewSegment[]): void {
    this.transaction(() => {
      const oldSegments = this.labeledFinalTranscript(id)
      const names = new Map(
        (
          this.db.prepare('SELECT label, name FROM speaker_names WHERE meeting_id = ?').all(id) as {
            label: string
            name: string
          }[]
        ).map(({ label, name }) => [label, name])
      )
      this.db.prepare(`DELETE FROM segments WHERE meeting_id = ?`).run(id)
      const insert = this.db.prepare(
        `INSERT INTO segments (meeting_id, kind, channel, speaker, start_ms, end_ms, text)
         VALUES (?, 'final', ?, ?, ?, ?, ?)`
      )
      for (const s of segments) insert.run(id, s.channel, s.speaker, s.startMs, s.endMs, s.text)
      const newSegments = this.labeledFinalTranscript(id)

      this.db.prepare('DELETE FROM speaker_names WHERE meeting_id = ?').run(id)
      // Labels now name other voices: what the User dismissed was about the old ones.
      this.db.prepare('DELETE FROM dismissed_name_suggestions WHERE meeting_id = ?').run(id)
      for (const [label, name] of carrySpeakerNames(names, oldSegments, newSegments)) {
        this.setSpeakerName(id, label, name)
      }

      const summary = this.getSummary(id)
      if (!summary) return
      const moved = moveEvidence(oldSegments, newSegments)
      const move = (ids: number[]): number[] => [
        ...new Set(ids.flatMap((oldId) => moved(oldId) ?? []))
      ]
      const withMovedEvidence = <T extends SummaryItem>(item: T): T => ({
        ...item,
        evidenceSegmentIds: move(item.evidenceSegmentIds)
      })
      const items = toStoredItems({
        decisions: summary.decisions.map(withMovedEvidence),
        actionItems: summary.actionItems.map(withMovedEvidence),
        openQuestions: summary.openQuestions.map(withMovedEvidence)
      })
      this.db
        .prepare('UPDATE summaries SET items = ?, stale = 1 WHERE meeting_id = ?')
        .run(JSON.stringify(items), id)
    })
  }

  /** The Final Transcript with each Segment's Speaker label as stored, not as the User named it. */
  private labeledFinalTranscript(id: string): LabeledSegment[] {
    return this.db
      .prepare(
        `SELECT id, channel, speaker AS label, start_ms AS startMs, end_ms AS endMs FROM segments
         WHERE meeting_id = ? AND kind = 'final' ORDER BY start_ms, id`
      )
      .all(id) as unknown as LabeledSegment[]
  }

  /** Sets the Speaker label of the Meeting's Final Transcript Segments, by Segment ID. */
  setSpeakers(id: string, labels: Map<number, string>): void {
    this.transaction(() => {
      const update = this.db.prepare(
        `UPDATE segments SET speaker = ? WHERE id = ? AND meeting_id = ? AND kind = 'final'`
      )
      for (const [segmentId, label] of labels) update.run(label, segmentId, id)
    })
  }

  getSummary(id: string): Summary | null {
    const row = this.db
      .prepare(
        `SELECT s.provider, s.model, s.created_at, s.items, s.stale, s.template, ${DONE_KEYS}
         FROM summaries s JOIN meetings m ON m.id = s.meeting_id WHERE s.meeting_id = ?`
      )
      .get(id) as unknown as SummaryRow | undefined
    if (!row) return null
    const items = JSON.parse(row.items) as SummaryItems
    return {
      ...items,
      actionItems: withDoneState(items.actionItems, row.done_keys),
      provider: row.provider,
      model: row.model,
      createdAt: row.created_at,
      template: storedSummaryTemplateId(row.template) ?? 'default',
      stale: row.stale === 1
    }
  }

  /**
   * The Summary template the Meeting's next Summary uses, as stored: null when none was picked
   * or summarized with (or the stored one is no longer known).
   */
  getSummaryTemplate(id: string): SummaryTemplateId | null {
    const row = this.db.prepare('SELECT summary_template FROM meetings WHERE id = ?').get(id) as
      { summary_template: string | null } | undefined
    return storedSummaryTemplateId(row?.summary_template)
  }

  /** Sets the Summary template of the Meeting's next Summary; false when there is no such Meeting. */
  setSummaryTemplate(id: string, template: SummaryTemplateId): boolean {
    const result = this.db
      .prepare('UPDATE meetings SET summary_template = ? WHERE id = ?')
      .run(template, id)
    return result.changes > 0
  }

  /**
   * Every Action Item of every Summary, newest Meeting first, in the order its Summary lists
   * them.
   */
  listActionItems(scope?: FolderScope): StoredActionItem[] {
    const filter = meetingFilter(scope)
    const rows = this.db
      .prepare(
        `SELECT m.id, m.title, m.created_at, m.folder_id, f.name AS folder_name, s.items, s.stale,
           ${DONE_KEYS}
         FROM summaries s
         JOIN meetings m ON m.id = s.meeting_id
         LEFT JOIN folders f ON f.id = m.folder_id
         WHERE ${filter.sql}
         ORDER BY m.created_at DESC, m.rowid DESC`
      )
      .all(filter.params) as unknown as (Pick<
      MeetingRow,
      'id' | 'title' | 'created_at' | 'folder_id' | 'folder_name'
    > &
      Pick<SummaryRow, 'items' | 'stale' | 'done_keys'>)[]
    return rows.flatMap((row) =>
      withDoneState((JSON.parse(row.items) as SummaryItems).actionItems, row.done_keys).map(
        (actionItem) => ({
          meetingId: row.id,
          meetingTitle: row.title,
          meetingCreatedAt: row.created_at,
          meetingFolder: row.folder_id ? { id: row.folder_id, name: row.folder_name! } : null,
          summaryStale: row.stale === 1,
          actionItem
        })
      )
    )
  }

  /** Records when the Meeting's audio was kept, or that none is kept any more (null). */
  setAudioKeptAt(id: string, keptAt: string | null): void {
    this.db.prepare('UPDATE meetings SET audio_kept_at = ? WHERE id = ?').run(keptAt, id)
  }

  setSummaryFailure(id: string, reason: string | null): void {
    this.db.prepare('UPDATE meetings SET summary_failure_reason = ? WHERE id = ?').run(reason, id)
  }

  /**
   * The Final Transcript, with each Speaker as the User named them in this Meeting and "Me" as
   * the User's name (Settings.userName).
   */
  getFinalTranscript(id: string): Segment[] {
    const rows = this.db
      .prepare(
        `SELECT ${SEGMENT_COLUMNS} ${SEGMENTS_WITH_SPEAKER_NAMES}
         WHERE s.meeting_id = :id AND s.kind = 'final' ORDER BY s.start_ms, s.id`
      )
      .all({ id, me: this.userSpeakerName() })
    return (rows as unknown as SegmentRow[]).map(toSegment)
  }

  /**
   * The Speakers of the Final Transcript, in order of first appearance, named as in
   * `getFinalTranscript`: the label "Me" with the User's name.
   */
  getSpeakers(id: string): Speaker[] {
    return this.db
      .prepare(
        `SELECT s.speaker AS label, ${SPEAKER_NAME} AS name
         ${SEGMENTS_WITH_SPEAKER_NAMES}
         WHERE s.meeting_id = :id AND s.kind = 'final' AND s.speaker IS NOT NULL
         GROUP BY s.speaker
         ORDER BY MIN(s.start_ms), MIN(s.id)`
      )
      .all({ id, me: this.userSpeakerName() }) as unknown as Speaker[]
  }

  /** How the Speaker "Me" reads: the "Your name" Setting, or "Me" when it is blank. */
  private userSpeakerName(): string {
    return userSpeakerName(this.getSetting('userName'))
  }

  /** Names a Speaker in one Meeting; null gives it its label back. */
  setSpeakerName(id: string, label: string, name: string | null): void {
    if (name === null) {
      this.db.prepare('DELETE FROM speaker_names WHERE meeting_id = ? AND label = ?').run(id, label)
    } else {
      this.db
        .prepare('INSERT OR REPLACE INTO speaker_names (meeting_id, label, name) VALUES (?, ?, ?)')
        .run(id, label, name)
    }
  }

  /** The Final Transcript's text with each Segment's Speaker label (not the name the User gave it). */
  getLabeledText(id: string): LabeledText[] {
    return this.db
      .prepare(
        `SELECT id, speaker AS label, text FROM segments
         WHERE meeting_id = ? AND kind = 'final' ORDER BY start_ms, id`
      )
      .all(id) as unknown as LabeledText[]
  }

  /** Who took part in the Meeting, in the User's order; empty when none were listed. */
  getParticipants(id: string): string[] {
    return (
      this.db
        .prepare('SELECT name FROM participants WHERE meeting_id = ? ORDER BY position')
        .all(id) as { name: string }[]
    ).map((row) => row.name)
  }

  /** Replaces the Meeting's participants with these names, in this order. */
  setParticipants(id: string, names: readonly string[]): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM participants WHERE meeting_id = ?').run(id)
      const insert = this.db.prepare(
        'INSERT INTO participants (meeting_id, position, name) VALUES (?, ?, ?)'
      )
      names.forEach((name, position) => insert.run(id, position, name))
    })
  }

  /** The name suggestions the User dismissed in the Meeting, names as their nameKey. */
  getDismissedNameSuggestions(id: string): { label: string; name: string }[] {
    return this.db
      .prepare(
        'SELECT label, name_key AS name FROM dismissed_name_suggestions WHERE meeting_id = ?'
      )
      .all(id) as unknown as { label: string; name: string }[]
  }

  /** Remembers that the User does not want `name` suggested for this Speaker label again. */
  dismissNameSuggestion(id: string, label: string, name: string): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO dismissed_name_suggestions (meeting_id, label, name_key) VALUES (?, ?, ?)'
      )
      .run(id, label, nameKey(name))
  }

  /** The Meeting's User Notes; empty when the User wrote none. */
  getUserNotes(id: string): string {
    const row = this.db.prepare('SELECT text FROM user_notes WHERE meeting_id = ?').get(id) as
      { text: string } | undefined
    return row?.text ?? ''
  }

  /** Replaces the Meeting's User Notes; empty text forgets them. */
  setUserNotes(id: string, text: string): void {
    if (text === '') {
      this.db.prepare('DELETE FROM user_notes WHERE meeting_id = ?').run(id)
    } else {
      this.db
        .prepare(
          `INSERT INTO user_notes (meeting_id, text) VALUES (?, ?)
           ON CONFLICT (meeting_id) DO UPDATE SET text = excluded.text`
        )
        .run(id, text)
    }
  }

  /** Sets the title the User chose; later Summaries keep it instead of the generated one. */
  setTitle(id: string, title: string): boolean {
    return (
      this.db
        .prepare(
          `UPDATE meetings SET title = ?, title_edited = 1 WHERE id = ? AND trashed_at IS NULL`
        )
        .run(title, id).changes > 0
    )
  }

  /**
   * Deletes the Meeting and, through ON DELETE CASCADE foreign keys and the search triggers,
   * everything stored for it. Returns false when there was no such Meeting.
   */
  deleteMeeting(id: string): boolean {
    return this.db.prepare('DELETE FROM meetings WHERE id = ?').run(id).changes > 0
  }

  /**
   * Meetings whose title, User Notes or Final Transcript matches the User's query. Title matches
   * come first, then User Notes, then Segments, each ranked by FTS5's bm25 (best first). At
   * most `limit` hits.
   */
  search(query: string, scope?: FolderScope, limit = SEARCH_LIMIT): SearchHit[] {
    const match = toMatchQuery(query)
    if (!match) return []
    const filter = meetingFilter(scope)
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT m.id AS meeting_id, m.title, m.created_at, field, NULL AS segment_id,
                  NULL AS start_ms,
                  CASE field
                    WHEN 'title' THEN highlight(meeting_text_fts, 2, :start, :end)
                    ELSE snippet(meeting_text_fts, 2, :start, :end, '…', :tokens)
                  END AS excerpt,
                  CASE field WHEN 'title' THEN 0 ELSE 1 END AS source_order, rank AS score
           FROM meeting_text_fts
           JOIN meetings m ON m.id = meeting_text_fts.meeting_id
           WHERE meeting_text_fts MATCH :match AND ${filter.sql}
           UNION ALL
           SELECT m.id, m.title, m.created_at, 'segment', s.id, s.start_ms,
                  snippet(segments_fts, 0, :start, :end, '…', :tokens),
                  2, rank
           FROM segments_fts
           JOIN segments s ON s.id = segments_fts.rowid
           JOIN meetings m ON m.id = s.meeting_id
           WHERE segments_fts MATCH :match AND ${filter.sql}
         )
         ORDER BY source_order, score, start_ms
         LIMIT :limit`
      )
      .all({
        start: MATCH_START,
        end: MATCH_END,
        tokens: EXCERPT_TOKENS,
        match,
        limit,
        ...filter.params
      }) as unknown as HitRow[]
    return rows.map((row) => ({
      meetingId: row.meeting_id,
      meetingTitle: row.title,
      meetingCreatedAt: row.created_at,
      match:
        row.field === 'segment'
          ? { source: 'segment', segmentId: row.segment_id!, startMs: row.start_ms! }
          : { source: row.field },
      excerpt: toExcerpt(row.excerpt)
    }))
  }

  /** How many ready Meetings (within the scope) were created at `since` or later. */
  countReadyMeetings(since: string, scope?: FolderScope): number {
    const filter = meetingFilter(scope)
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM meetings m
         WHERE m.stage = 'ready' AND m.created_at >= :since AND ${filter.sql}`
      )
      .get({ since, ...filter.params }) as { count: number }
    return Number(row.count)
  }

  /**
   * Final Transcript Segments of ready Meetings created at `since` or later (within the scope)
   * that match an FTS5 query as `questionMatchQuery` builds it, best first by bm25. At most
   * `limit`; their excerpts are left empty.
   */
  searchSegments(
    match: string,
    since: string,
    scope: FolderScope | undefined,
    limit: number
  ): SearchHit[] {
    const filter = meetingFilter(scope)
    const rows = this.db
      .prepare(
        `SELECT m.id AS meeting_id, m.title, m.created_at, s.id AS segment_id, s.start_ms
         FROM segments_fts
         JOIN segments s ON s.id = segments_fts.rowid
         JOIN meetings m ON m.id = s.meeting_id
         WHERE segments_fts MATCH :match AND m.stage = 'ready' AND m.created_at >= :since
           AND ${filter.sql}
         ORDER BY rank, s.start_ms
         LIMIT :limit`
      )
      .all({ match, since, limit, ...filter.params }) as unknown as {
      meeting_id: string
      title: string | null
      created_at: string
      segment_id: number
      start_ms: number
    }[]
    return rows.map((row) => ({
      meetingId: row.meeting_id,
      meetingTitle: row.title,
      meetingCreatedAt: row.created_at,
      match: { source: 'segment', segmentId: row.segment_id, startMs: row.start_ms },
      excerpt: []
    }))
  }

  /**
   * The most recent ready Meeting created at `since` or later whose Final Transcript has no
   * vectors from `model` yet, with that transcript; undefined when every one has them.
   */
  meetingToIndex(since: string, model: string): { id: string; segments: Segment[] } | undefined {
    const row = this.db
      .prepare(
        `SELECT m.id FROM meetings m
         WHERE m.stage = 'ready' AND m.created_at >= :since AND ${NOT_TRASHED}
           AND EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id = m.id AND s.kind = 'final')
           AND NOT EXISTS (
             SELECT 1 FROM segment_vectors v WHERE v.meeting_id = m.id AND v.model = :model
           )
         ORDER BY m.created_at DESC, m.rowid DESC
         LIMIT 1`
      )
      .get({ since, model }) as { id: string } | undefined
    return row && { id: row.id, segments: this.getFinalTranscript(row.id) }
  }

  /**
   * Replaces the Meeting's vectors with these, in one transaction. Throws (storing none) when a
   * Segment is gone, e.g. its Final Transcript was replaced while it was being indexed.
   */
  saveVectors(
    meetingId: string,
    model: string,
    vectors: { segmentId: number; vector: Uint8Array }[]
  ): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM segment_vectors WHERE meeting_id = ?').run(meetingId)
      const insert = this.db.prepare(
        `INSERT INTO segment_vectors (segment_id, meeting_id, model, vector)
         SELECT :segment, :meeting, :model, :vector
         WHERE EXISTS (SELECT 1 FROM segments WHERE id = :segment AND meeting_id = :meeting AND kind = 'final')`
      )
      for (const { segmentId, vector } of vectors) {
        const { changes } = insert.run({
          segment: segmentId,
          meeting: meetingId,
          model,
          vector
        })
        if (changes === 0) throw new Error(`Segment ${segmentId} is no longer in the Meeting`)
      }
    })
  }

  /**
   * Deletes the vectors of Meetings created before `before`, and those of any model but `model`.
   * Returns how many were deleted.
   */
  deleteVectors(before: string, model: string): number {
    return Number(
      this.db
        .prepare(
          `DELETE FROM segment_vectors
           WHERE model != :model
              OR meeting_id IN (SELECT id FROM meetings WHERE created_at < :before)`
        )
        .run({ before, model }).changes
    )
  }

  /**
   * The vectors from `model` of the Segments of Meetings created at `since` or later (within the
   * scope), each with what a search hit shows, read one row at a time.
   */
  *segmentVectors(
    since: string,
    model: string,
    scope?: FolderScope
  ): Generator<{ vector: Uint8Array; item: SearchHit }> {
    const filter = meetingFilter(scope)
    const rows = this.db
      .prepare(
        `SELECT v.vector, m.id AS meeting_id, m.title, m.created_at, s.id AS segment_id,
                s.start_ms, s.text
         FROM segment_vectors v
         JOIN segments s ON s.id = v.segment_id
         JOIN meetings m ON m.id = v.meeting_id
         WHERE v.model = :model AND m.created_at >= :since AND ${filter.sql}`
      )
      .iterate({ model, since, ...filter.params }) as Iterable<{
      vector: Uint8Array
      meeting_id: string
      title: string | null
      created_at: string
      segment_id: number
      start_ms: number
      text: string
    }>
    for (const row of rows) {
      yield {
        vector: row.vector,
        item: {
          meetingId: row.meeting_id,
          meetingTitle: row.title,
          meetingCreatedAt: row.created_at,
          match: { source: 'segment', segmentId: row.segment_id, startMs: row.start_ms },
          excerpt: [{ text: row.text.trim(), matched: false }]
        }
      }
    }
  }

  /** The setting stored under `key`, parsed from JSON; undefined when it was never set. */
  getSetting<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      { value: string } | undefined
    return row ? (JSON.parse(row.value) as T) : undefined
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run(key, JSON.stringify(value))
  }

  /** Every setting stored, by key, with its value parsed from JSON. */
  getAllSettings(): Record<string, unknown> {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as unknown as {
      key: string
      value: string
    }[]
    return Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value)]))
  }

  /** Stores the given settings together: all of them or none. */
  saveSettings(values: Record<string, unknown>): void {
    this.transaction(() => {
      for (const [key, value] of Object.entries(values)) this.setSetting(key, value)
    })
  }

  /** The encrypted bytes of a secret; the store never sees it in plain text. */
  getSecret(name: string): Uint8Array | undefined {
    const row = this.db.prepare('SELECT encrypted FROM secrets WHERE name = ?').get(name) as
      { encrypted: Uint8Array } | undefined
    return row?.encrypted
  }

  saveSecret(name: string, encrypted: Uint8Array): void {
    this.db
      .prepare('INSERT OR REPLACE INTO secrets (name, encrypted) VALUES (?, ?)')
      .run(name, encrypted)
  }

  deleteSecret(name: string): void {
    this.db.prepare('DELETE FROM secrets WHERE name = ?').run(name)
  }

  close(): void {
    this.db.close()
  }
}
