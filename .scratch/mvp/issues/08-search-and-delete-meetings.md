# 08: Search and delete Meetings

**What to build:** the User searches across titles, User Notes and transcripts from the history window and lands on the matching Segment; the User can delete a Meeting and everything produced from it.

**Blocked by:** 02 (Import an audio file and see its Final Transcript).

**Status:** done

- [x] Full-text search (SQLite FTS5) over titles, User Notes and Segment text, kept in sync with edits
- [x] Results open the Meeting scrolled to the matching Segment
- [x] Delete removes the Meeting, its Segments, Summary, User Notes, renames and any audio
- [x] Engine tests cover search hits and misses and complete deletion

## Answer

Done on `feat/08-search-and-delete`. Engine: `searchMeetings(query)` (hits with Meeting, title or Segment match with start time, highlighted excerpt; titles first, then Segments by rank, max 50), `deleteMeeting(id)` + `meeting-deleted` event, `renameMeeting(id, title)` (also the title-edit command for ticket 03). FTS5 with `unicode61 remove_diacritics 2`, `prefix='2 3'`: `segments_fts` (external content over final Segments) and `meeting_text_fts` (one row per Meeting field; User Notes plug in as `field='user-notes'` rows via triggers). User input becomes quoted prefix terms, all required, so it never raises FTS syntax errors. Deletion cascades via foreign keys + triggers; Summary tables must use `ON DELETE CASCADE`. Open: deleting mid-transcription doesn't cancel the whisper-server job; one long Meeting can fill all 50 results; no phrase/OR search.
