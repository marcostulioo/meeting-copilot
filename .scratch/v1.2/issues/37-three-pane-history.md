# 37: Three-pane History

**What to build:** The History window becomes a three-pane split view: a vibrant sidebar (Recent, Ask, Folders with icons and counts, + New Folder), a Meeting list grouped by day (Today, Yesterday, This week, then by month) where each row shows the title, duration, a one-line Summary preview and one dot per Speaker, and the detail pane. Rename, Move to Folder, Copy as context and Delete become right-click context menus on rows and Folders (native menus via the main process), replacing the text links. Import, Settings (Cmd+,) and New Folder move to the app menu. "No Folder" becomes a filter chip in the list header. Panes resize with a draggable divider and remember their width.

**Blocked by:** 36

**Status:** done

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [x] Every current History action still reachable (import, search, Folders, move, rename, delete, Copy as context, Ask)
- [x] Day grouping uses the User's local day; preview is the first Decision or first Summary line; Speaker dots use the Speaker palette
- [x] Native context menus for Meeting rows and Folders; drag to a Folder still works
- [x] Pane widths persisted; minimum widths keep the detail readable
- [x] Renderer tests through Testing Library against the fake preload API; coverage thresholds kept

## Answer

**Done on `feat/37-three-pane-history`.** Every History action is still reachable; the window is now a three-pane split view.

- **Engine:** `listMeetingItems(scope?)` (`meeting-engine.ts`, helper `meeting-preview.ts`) returns the Meetings of `listMeetings` with `preview` (first Decision, else the Summary's first item, up to its first line break) and `speakers` (in order of first appearance, "Me" and "Others" included). The IPC `listMeetings` now answers with these `MeetingListItem`s. One `getSummary` and one `getSpeakers` query per Meeting: fine for hundreds of Meetings, a single joined query if the list ever grows to thousands.
- **Sidebar** (`HistoryWindow.tsx`, `Folders.tsx`, `icons.tsx`): Recent, Ask, then "Folders" with SVG folder icons (accent, like macOS sidebars) and counts, and + New Folder. A comment marks where ticket 46's Trash goes. Recent and the Folders filter the list; Ask opens the Ask pane in the detail.
- **Meeting list** (`MeetingList.tsx`, `day-groups.ts`): groups by the User's local day (Today, Yesterday, This week = the five days before yesterday, then one group per month, capitalized). Rows: title, duration, one-line preview, Speaker dots, a stage badge only while not ready, and the time (today/yesterday), weekday (this week) or day. Dots use ticket 40's `coloursOfSpeakers` ("Me" keyed on the label, since it may show the User's name) and `data-speaker-colour`, painted by its `speakers.css` (a local stand-in was swapped for it at rebase). "No Folder" is a filter chip in the list header, shown in Recent, and a drop target. "Copy as context…" (multi-select) stays in the list toolbar. Search, results and the interrupted banner moved to the list pane.
- **Native menus:** the renderer describes the menu (`ContextMenuItem` in `src/shared/ipc.ts`); `src/main/context-menu.ts` turns it into a `Menu` and answers with the chosen id (`showContextMenu`), so the decision stays in tested renderer code. Rows: Rename… (inline, Enter saves, Escape/blur cancels), Move to Folder › (current checked), Copy as Context (disabled until ready), Delete… Folders: Rename… (inline), Delete… Deletes confirm with a native sheet (`confirm` → `dialog.showMessageBox`). The Folder "Rename… / Delete…" links are gone; MeetingView is unchanged (its Edit title, Folder menu and Delete… stay until ticket 38).
- **App menu** (`src/main/app-menu.ts`, set in `index.ts`): Settings… (⌘,) in the app menu; File › Import Audio… (⌘O), New Folder (⇧⌘N), Copy as Context…; standard Edit, View (reload and dev tools only from source) and Window. File commands go to the history window over `history:command` (`sendHistoryCommand` opens it if needed; the preload holds a command that arrives before the page subscribes). The toolbar's Import and Settings buttons are gone; an empty history still shows "Import audio…".
- **Panes** (`Panes.tsx`, `pane-widths.ts`, `history.css`): sidebar 180–320 px (220), list 240–480 px (300), detail at least 340 px; window minimum width 760 px (default 1120). Dividers drag (pointer capture) and move with ← → when focused (`role="separator"` with values). Narrowing the window shrinks the list first, then the sidebar. Widths saved in `localStorage` when a drag ends.
- **Styles:** new `history.css` loaded after `styles.css` and `speakers.css`. Tokens only: the literal-colour test now covers it too. The old sidebar and Folder rules in `styles.css` were removed.
- **Tests:** engine `tests/engine/meeting-list.test.ts`; main `tests/main/menus.test.ts` (context-menu template, app menu); renderer `meeting-list-helpers.test.ts` (day grouping incl. another time zone, pane widths, Speaker tones) and `meeting-list.test.tsx` (groups, preview, dots, every context-menu action and failure, app menu commands, dividers by keyboard and pointer, persistence, narrow window); `folders.test.tsx` rewritten for context menus and the chip. `npm run test:coverage` after rebasing on ticket 40: 112 files, 1351 tests, all thresholds kept (renderer 99.02 % statements, 96.07 % branches; engine 97.43 / 92.2).
- **Screenshots** (not committed, built renderer in Electron with a fake preload and seeded Meetings, sidebar shown with its opaque fallback since `capturePage` does not see the material): `/private/tmp/claude-502/s/933727454076/scratchpad/t37/history-{light,dark}.png`, `-folder.png` and `-narrow.png`.

**Risks / for later:**
- Ticket 38 (tabs and toolbar actions): the detail's toolbar row is empty, left for its actions. MeetingView still has its own Delete…, Edit title and Folder menu.
- Ticket 41 (⌘K, keyboard): add shortcuts to `app-menu.ts`. ↑/↓ in the list isn't done yet; the rows are buttons in one `<ul>` (day headings are `role="presentation"` items), so a roving focus can be added there.
- Ticket 46 (Trash): add the sidebar row where the comment says, and the row menu's Delete… is the place to switch to "Move to Trash" (it confirms today with a native sheet).
- The native menus and sheets were not exercised in a real window here (no screen capture); their templates are unit-tested and the IPC is thin.
- `localStorage` widths are per data origin (`file://`), so a dev build and the packaged app keep separate widths.

