# 06: User Notes

**What to build:** the User types User Notes in the floating window during a Meeting and edits them later in the Meeting detail. User Notes are sent as context when the Summary is generated, and the User can regenerate the Summary after editing them.

**Blocked by:** 05 (Live Provisional Transcript window).

**Status:** done

- [x] User Notes field in the floating window and in the Meeting detail, persisted per Meeting
- [x] User Notes included in the Summary request
- [x] "Regenerate Summary" action in the Meeting detail
- [x] Engine tests assert User Notes reach the Summary request and regeneration replaces the Summary

## Answer

Done on `feat/06-user-notes`. Engine command `setUserNotes(id, notes)` stores notes in a `user_notes` table (cascade-deleted with the Meeting), written on every save at any stage, so interrupted Meetings keep them. The field lives in the floating window and the Meeting detail (hidden there while recording, so one editor at a time); saves 600 ms after typing stops and immediately on blur, before Stop, on window close and on Meeting switch; stale late failures can't restore old text. Notes enter the Summary request as a separate `User Notes:` message after the transcript, plus a system-prompt paragraph (only when notes exist) saying they are context, not evidence: items still cite only Segments, evidence check and `OPENROUTER_PRIVACY` unchanged; Meetings without notes get the exact old prompt. Notes are searchable (story 50) as a `user-notes` FTS field; export already had the section. Editing notes shows the shared "Regenerate Summary" notice. ADR 0001 now says text leaving the Mac includes User Notes. Risks: a save during app quit is best-effort; a notes hit opens the Meeting at the top.
