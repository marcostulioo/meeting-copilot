# 27: Folders

**What to build:** the User groups Meetings into Folders: create, rename and delete a Folder (deleting it leaves its Meetings unfiled), move a Meeting into a Folder or out of it, filter the history by Folder, and search within a Folder. The Folder appears in the Markdown export.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Schema migration; engine commands through the public interface; a Meeting in at most one Folder; no nesting
- [ ] History: Folder list/filter, move via menu or drag, rename and delete with confirmation
- [ ] Search accepts an optional Folder scope
- [ ] Export includes the Folder (front matter once ticket 32 lands; coordinate on rebase)
- [ ] Engine and renderer tests; no new process (resource budget)
