# 27: Folders

**What to build:** the User groups Meetings into Folders: create, rename and delete a Folder (deleting it leaves its Meetings unfiled), move a Meeting into a Folder or out of it, filter the history by Folder, and search within a Folder. The Folder appears in the Markdown export.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Schema migration; engine commands through the public interface; a Meeting in at most one Folder; no nesting
- [x] History: Folder list/filter, move via menu or drag, rename and delete with confirmation
- [x] Search accepts an optional Folder scope
- [x] Export includes the Folder (front matter once ticket 32 lands; coordinate on rebase)
- [x] Engine and renderer tests; no new process (resource budget)

## Answer

Done on `feat/27-folders` (migration `user_version` 10). Create, rename, delete Folders (delete leaves Meetings unfiled); move a Meeting via the Folder menu under its title or by dragging onto the sidebar; sidebar with All Meetings, No Folder and each Folder with its count; search and Copy as context run inside the Folder shown (Select all copies a whole Folder); export front matter prints the real `folder`. Engine API: `listFolders()` → `{id, name, meetingCount}`, `createFolder(name)`/`renameFolder(id, name)` (blank or case-insensitive duplicate refused), `deleteFolder(id)`, `moveMeeting(meetingId, folderId | null)`, `folder` on every Meeting, optional `FolderScope {folderId: string | null}` on `listMeetings`/`searchMeetings` (reuse in 26/28). MCP: `search_meetings` and `list_action_items` take `folder` (name, case-insensitive) or `noFolder: true` (both refused; unknown name refused with the existing Folders, capped at 50); filtered in SQL before the 2,000-hit cut. Risk: an auto-exported file isn't rewritten when its Meeting moves.
