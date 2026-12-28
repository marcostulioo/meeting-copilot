# 43: Settings and first-run setup as a sidebar window; SF Symbols menus

**What to build:** Settings becomes a System Settings-style window with a sidebar (General, Recording, Transcription, Summary, Calls, Assistant) where changes apply immediately where safe, removing the long form and its Save button (the API key keeps an explicit save). The first-run setup window gets the same chrome. The tray menu and context menus use SF Symbols (`nativeImage.createMenuSymbol`), the tray shows the recording state with elapsed time and the last three Meetings.

**Blocked by:** 36

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Every current Setting reachable in its pane; immediate apply with an inline confirmation; invalid input explained inline
- [ ] Setup window keeps its checks and steps
- [ ] Tray menu with SF Symbols where available (fallback without them), recording state and the last three Meetings opening the History at that Meeting
- [ ] Renderer tests; coverage thresholds kept
