# 41: Cmd+K command bar and keyboard navigation

**What to build:** Cmd+K opens a command bar in the History window: type to find Meetings (by words and meaning, reusing hybrid search), Folders and commands (New Folder, Import, Ask, Copy as context, Settings, switch tab). Up/Down move through the Meeting list, Return opens, Cmd+F focuses search, Cmd+Shift+C copies as context. The shortcuts are listed in the app menu.

**Blocked by:** 38

**Status:** done

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [x] Command bar is a dialog with proper focus trap, Escape to close and screen-reader labels
- [x] No new process: search goes through the existing engine calls
- [x] App menu shows the shortcuts (accelerators) for the commands it lists
- [x] Renderer tests; coverage thresholds kept

## Answer

**Done on `feat/41-command-bar`** (rebased on main after ticket 44).

- **Command bar** (`CommandBar.tsx`, pure helpers in `command-bar.ts`, styles in the new `command-bar.css`, tokens only and in the literal-colour test; new `--scrim` token light/dark): ⌘K opens a modal `role="dialog"` (`aria-modal`, labelled "Command bar") over the whole History window, which turns `inert` while it is open. One field (`role="combobox"`, `aria-activedescendant` into a `role="listbox"` with `role="group"` sections), so the focus never leaves it; Tab is held, Escape / ⌘K again / a click on the scrim close it, and closing focuses again the element that had the focus when it opened. A visually hidden `role="status"` says how many rows. It fades in over `--duration-short` (0 under Reduce motion).
  - Rows (`barSections`): **Recent Meetings** (six latest) before anything is typed; with a query, the hits of the existing `api.searchMeetings(query)` (hybrid words + meaning, over every Meeting outside the Trash, no Folder scope), one row per Meeting at its best hit (`bestHitPerMeeting`), with date, where it matched and "similar meaning"; **Folders** and **Commands** whose names contain every word typed (case and accents aside, `matchesQuery`); last, "Ask “…”" with the query. Latest-answer-wins like the list's search; a failure shows "Search failed: …".
  - ↑/↓ move the picked row (wrapping), ⌘↑/⌘↓ to the ends, the pointer picks too; Return/click runs it. A Meeting opens through HistoryWindow's `open(id, match)`, so a transcript hit lands on its Segment via ticket 38's `jumpTo`. Return is ignored while an input method composes.
  - Commands (built in `HistoryWindow.barCommands()`, each with the menu shortcut shown and in `aria-keyshortcuts`): Show Summary/Notes/Transcript (⌘1–3), Copy Meeting as Context (⇧⌘C, ready Meetings only) and **Copy Link to Meeting** (ticket 47's `meetingLink`, written with `navigator.clipboard`) while a Meeting is shown; Ask a Question, New Folder (⇧⌘N), Import Audio… (⌘O), Copy Meetings as Context…, Show Recent, Show Trash, Settings… (⌘,).
- **App menu** (`app-menu.ts`), now the one source of every shortcut: File › Import Audio… ⌘O, New Folder ⇧⌘N, **Copy Meeting as Context ⇧⌘C**, Copy Meetings as Context… (renamed from "Copy as Context…"); Edit is spelled out (undo… selectAll, same roles as `editMenu`) and ends with **Search Meetings ⌘F**; View starts with **Command Bar… ⌘K** and **Summary ⌘1, Notes ⌘2, Transcript ⌘3**. New `AppMenuActions.frontHistoryCommand` → `sendFrontHistoryCommand` (`windows.ts`): ⌘F, ⌘1–3 and ⇧⌘C reach the history window only when it is focused (nothing happens in Settings); ⌘K, like the File commands, opens/focuses it.
- **⌘1–3, one source of truth:** ticket 38's window `keydown` listener is gone (`tabOfShortcut` removed). The menu sends `show-summary | show-notes | show-transcript` as `history:command`s; `HistoryWindow.runCommand` hands them to `MeetingView` through a new `ref` handle, **`MeetingViewHandle`** `{ showTab(tab), copyAsContext(), copyLink() }` (focus still moves to the tab when it was in the panel being hidden). The command bar uses the same handle, so a key can't run twice and the bar and the menu can't disagree. `detail-tabs.ts` now exports `tabCommand`, `tabOfCommand(command)` and `tabShortcut(tab)`.
- **`HistoryCommand`** (`src/shared/ipc.ts`) gained `'copy-meeting-as-context' | 'find' | 'command-bar' | 'show-summary' | 'show-notes' | 'show-transcript'`. Any command but `command-bar` closes an open bar first.
- **Keyboard in the list pane** (`list-keys.ts`, `moveThroughList` on the list pane): ↓ from the search field to the first row, ↑/↓ row to row (Meetings, search results, Trash), ↑ from the first row back to the field; Return opens the focused row (rows are buttons). Modifiers and other targets (rename field, checkboxes) are left alone. ⌘F leaves the Trash and the Copy-as-context picking and focuses (and selects) the search field.
- **Tests:** `command-bar-helpers.test.ts` (8: matching, best hit per Meeting, sections, keys) and `command-bar.test.tsx` (26: dialog/focus trap/Escape/restore/inert, ⌘K toggle, click outside, other command closes it, listing with shortcuts, hybrid hits over every Folder, accents, search failure, ↑/↓/⌘↑/⌘↓, pointer, Return on a hit/recent Meeting, Ask, IME, every command incl. copy link and its failure, ⇧⌘C from the menu and on a busy Meeting, ⌘F from the Trash and picking, list arrows on Meetings and on search results). `meeting-detail.test.tsx` now sends ⌘1–3 as menu commands and checks a ⌘ keydown no longer switches tabs; `menus.test.ts` covers the new menu items and which ones are front-window-only. `npm run test:coverage`: 132 files, 1675 tests, all thresholds kept (renderer 99.25 % statements / 96.66 % branches / 99.84 % functions / 99.93 % lines; engine 97.52 / 92.69; MCP 100 / 97.05).
- **Screenshots** (not committed; built renderer in Electron, fake preload, opaque sidebar; the fade is switched off in the capture, see risks): `/private/tmp/claude-502/s/933727454076/scratchpad/t41/command-bar-{light,dark}-{empty,results,commands}.png`.
- **Resource budget:** no process, timer or IPC channel added; the bar only exists while open and searches through the existing call.

**Left for later / risks:**

- The menu accelerators and `inert` were not exercised in a real focused window (no screen capture here); templates and routing are unit-tested, the IPC is the existing buffered `history:command`. Check ⌘K/⌘F/⌘1–3/⇧⌘C by hand, also in Settings (⌘F and ⌘1–3 should do nothing there).
- In a hidden, offscreen Electron window the fade-in animation stayed frozen at its first frame (opacity 0), so the screenshots disable it. A visible window plays it; if the bar ever showed blank on screen, drop the `from { opacity: 0 }` keyframe.
- ⇧⌘C is also DevTools' "inspect element" shortcut (dev builds only).
- Copy Link uses the renderer's `navigator.clipboard` (allowed by Electron's default permission handler for a focused page); if a permission handler is ever added to the history window's session, allow `clipboard-sanitized-write` or move it to IPC.
- Ticket 46 suggested ⌘⌫ for Move to Trash; not added, since a menu accelerator would steal ⌘⌫ (delete to line start) from every text field.

