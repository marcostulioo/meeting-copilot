# 37: Three-pane History

**What to build:** The History window becomes a three-pane split view: a vibrant sidebar (Recent, Ask, Folders with icons and counts, + New Folder), a Meeting list grouped by day (Today, Yesterday, This week, then by month) where each row shows the title, duration, a one-line Summary preview and one dot per Speaker, and the detail pane. Rename, Move to Folder, Copy as context and Delete become right-click context menus on rows and Folders (native menus via the main process), replacing the text links. Import, Settings (Cmd+,) and New Folder move to the app menu. "No Folder" becomes a filter chip in the list header. Panes resize with a draggable divider and remember their width.

**Blocked by:** 36

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Every current History action still reachable (import, search, Folders, move, rename, delete, Copy as context, Ask)
- [ ] Day grouping uses the User's local day; preview is the first Decision or first Summary line; Speaker dots use the Speaker palette
- [ ] Native context menus for Meeting rows and Folders; drag to a Folder still works
- [ ] Pane widths persisted; minimum widths keep the detail readable
- [ ] Renderer tests through Testing Library against the fake preload API; coverage thresholds kept
