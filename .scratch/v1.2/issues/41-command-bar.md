# 41: Cmd+K command bar and keyboard navigation

**What to build:** Cmd+K opens a command bar in the History window: type to find Meetings (by words and meaning, reusing hybrid search), Folders and commands (New Folder, Import, Ask, Copy as context, Settings, switch tab). Up/Down move through the Meeting list, Return opens, Cmd+F focuses search, Cmd+Shift+C copies as context. The shortcuts are listed in the app menu.

**Blocked by:** 38

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Command bar is a dialog with proper focus trap, Escape to close and screen-reader labels
- [ ] No new process: search goes through the existing engine calls
- [ ] App menu shows the shortcuts (accelerators) for the commands it lists
- [ ] Renderer tests; coverage thresholds kept
