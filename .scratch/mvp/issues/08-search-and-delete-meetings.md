# 08: Search and delete Meetings

**What to build:** the User searches across titles, User Notes and transcripts from the history window and lands on the matching Segment; the User can delete a Meeting and everything produced from it.

**Blocked by:** 02 (Import an audio file and see its Final Transcript).

**Status:** ready-for-agent

- [ ] Full-text search (SQLite FTS5) over titles, User Notes and Segment text, kept in sync with edits
- [ ] Results open the Meeting scrolled to the matching Segment
- [ ] Delete removes the Meeting, its Segments, Summary, User Notes, renames and any audio
- [ ] Engine tests cover search hits and misses and complete deletion
