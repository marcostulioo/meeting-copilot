# 46: Trash with 30-day restore

**What to build:** Deleting a Meeting moves it to the Trash instead of removing it: it disappears from the list, search, Ask and the MCP server, and the sidebar's Trash lists it with Restore and Delete Now. The hourly housekeeping purges Meetings trashed more than 30 days ago (vectors, audio and exports handled as a delete does today).

**Blocked by:** 37

**Status:** done

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [x] Schema migration (trashed_at); delete/restore/purge through the engine's public interface; everything that reads Meetings ignores trashed ones
- [x] Delete Now and the purge remove exactly what a delete removes today (ADR 0004: nothing left behind)
- [x] Engine, MCP and renderer tests; coverage thresholds kept

## Answer

**Done on `feat/46-trash`** (rebased on main after ticket 39).

- **Engine** (`src/engine/trash.ts`, `store.ts`, `meeting-engine.ts`): migration 12 adds `meetings.trashed_at` (indexed). New: `trashMeeting(id)` (emits `meeting-trashed`; does nothing for an unknown or already trashed Meeting), `restoreMeeting(id)` (emits `meeting-restored`, schedules indexing), `listTrash(): TrashedMeeting[]` (last trashed first, with `trashedAt` and `purgeAt`), `emptyTrash()`, `meetingPresence(id): 'present' | 'trashed' | 'unknown'`. `deleteMeeting(id)` is now Delete Now (works in the Trash or not, unchanged behaviour). Exported: `TRASH_RETENTION_DAYS` (30), `canTrash(stage)`, types `TrashedMeeting`, `MeetingPresence`.
- **Everything that reads Meetings ignores trashed ones** in the store itself (`meetingFilter` = `trashed_at IS NULL` + Folder scope, and the same condition in `getMeeting`, Folder counts and the indexing queue), so `listMeetings`, `listMeetingItems`, `getMeeting`, word search, search by meaning (vectors are kept but filtered; indexing skips trashed), Ask (`countReadyMeetings`, `searchSegments`, and in-flight Citations through `isDeleted`), Copy as context, export, `meetingText`, the MCP server (same store, read-only) and the tray's recent Meetings all leave them out. Rename/move/notes/regenerate/finish on a trashed Meeting fail as for an unknown one.
- **Busy Meetings:** `trashMeeting` refuses a Meeting in `recording`, `transcribing`, `separating-speakers` or `summarizing` (or with a live recording) with a readable reason; the UI shows **Delete Now…** (with a confirm sheet) for those instead of Move to Trash, so deleting a Meeting mid-processing still works as before. An interrupted Meeting can be trashed; it keeps its audio and cannot be finished from the Trash.
- **Delete Now and the purge** share one `deleteForGood(id)` (the old `deleteMeeting` body): row delete (cascades and search triggers take Segments, vectors, Summary, notes, Speaker names), work in flight stopped, audio files removed, `meeting-deleted`. Exported Markdown stays, as before. The purge runs at startup and in the existing hourly housekeeping (no new timer), for Meetings whose `purgeAt` (trashedAt + 30 days) has passed. Kept audio of a trashed Meeting still expires under the audio retention Setting.
- **MCP:** `MeetingReader.meetingPresence(id)`; `get_meeting` on a trashed ID answers `The Meeting "<id>" is in the Trash: restore it in Meeting Copilot to read it.`
- **Renderer:** row menu and More › **Move to Trash** (no confirmation, `meeting-actions.ts`: `deleteMenuItem(stage)`, `deleteMeeting(meeting)`, `confirmAndDeleteNow`); the row menu shows "Moved “…” to the Trash." Sidebar **Trash** with a count; the list pane shows `TrashList` (`Trash.tsx`: title, duration, "Deleted <day>", "N days left" from `trash-view.ts`; native menu Restore / Delete Now…) with **Empty Trash** (confirm) in its toolbar; the content pane shows `TrashDetail` (Restore, which reopens the Meeting in Recent; Delete Now…). HistoryWindow follows `meeting-trashed` / `meeting-restored` / `meeting-deleted`. New `trash.css` (tokens only, in the literal-colour test). IPC: `trashMeeting`, `restoreMeeting`, `listTrash`, `emptyTrash`. The interrupted banner's Discard… still deletes for good (it already says "for good").
- **Tests:** engine `tests/engine/trash.test.ts` (18: hiding everywhere, listing order and dates, events, refusals, presence, restart, busy refusals, interrupted, restore incl. deleted Folder, Delete Now with audio, Empty Trash, purge at startup and hourly at exactly 30 days, audio retention in the Trash), Ask/meaning tests in `ask-meetings.test.ts`, reader test, MCP `Meetings in the Trash` (3). Renderer `trash.test.tsx` (14), `trash-helpers.test.ts`, and the delete tests in `delete-meeting`, `meeting-list`, `meeting-detail` moved to the Trash. `npm run test:coverage`: 126 files, 1565 tests, all thresholds kept (engine 97.42 % statements / 92.48 % branches, renderer 99.21 / 96.42, MCP 100 / 97.05).
- **Screenshots** (not committed; built renderer in Electron with a fake preload, sidebar on its opaque fallback): `/private/tmp/claude-502/s/933727454076/scratchpad/t46/trash-{light,dark}-{sidebar,list,selected,empty}.png`.

**For ticket 47 (deep links):** use `engine.meetingPresence(id)` (or `reader.meetingPresence(id)` in the MCP server) to tell "in the Trash" from "unknown"; `getMeeting` returns undefined for both.

**Risks / for later:**

- Vectors of a trashed Meeting stay in `segment_vectors` until the purge (filtered out of every read); they go with the row. Restoring brings meaning search back without re-embedding.
- Days left are computed from the renderer's clock on render; the list is refreshed on engine events, not on a timer, so a window left open for days shows a stale count until the next event.
- Undo right after Move to Trash is not offered inline; Restore is one click in the Trash.
- Ticket 41 (⌘K/keyboard) may want ⌘⌫ for Move to Trash in the app menu, calling `deleteMeeting` from `meeting-actions.ts`.
