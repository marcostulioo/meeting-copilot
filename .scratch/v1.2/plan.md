# v1.2 plan: a Mac-native redesign, small features and a Meet connector

**Status:** ready-for-agent (validated by the User on 2026-12-28)

**Decisions taken at validation (2026-12-28):**
- **Purple accent, inspired by Nubank's purple.** The User asked for it; it replaces the system accent. Only the hue is borrowed: no Nubank name, logo, typeface or layout. Tokens in "Colour" below.
- **No clickable prototype first.** The User chose to apply the plan directly, so ticket 35 is dropped and 36 starts now.
- **Meet connector (49, 50) waits** for the User's real-call test of the prototype on `prototype/meet-connector`; it is not part of this batch.
- **README screenshots are refreshed once, at the end** (ticket 51), instead of in every ticket.

Research behind this plan: `docs/research/ui-redesign-research.md` (competitors, macOS 26 design language, Electron toolkit).

## Goals

1. Make the app look and feel like a Mac app on macOS 26, not a web form. Today it uses web-sized text, rows of bordered buttons, ALL-CAPS headers, no toolbar, opaque chrome, and one long scroll for Summary, notes and transcript.
2. Add the small features competitors have that fit a local-first, RAM-conscious app.
3. Name the people in a Meeting automatically on Google Meet.
   - **Focus, decided by the User:** for now the whole app is Meet-first, the Mac app included. Other platforms keep working as today, but new work targets Meet first.
   - In the app that means: the Meeting title comes from the Meet call, participants come from the Meet tiles, and Speakers are named from the connector. Call detection favours Meet in the browser.
4. Keep the Resource budget: no new resident process, no idle growth beyond ~5 MB, measured with `npm run benchmark:memory`.

## Design direction

### Point of view

The app's subject is **a conversation laid out in time, where every conclusion points back to the moment it was said**. Everything around that stays native and quiet: system font, system accent, system materials, standard controls. The boldness goes into one place, **the Meeting ribbon**:

- a thin horizontal timeline at the top of a Meeting;
- one coloured band per Speaker turn;
- small ticks wherever a Decision, Action Item or Open Question takes its evidence.

Hovering a tick shows the claim; clicking it jumps to that moment in the transcript. In the floating window during a call, the same ribbon grows live as people talk. No competitor shows evidence this way, and it shows the app's main promise, "every claim has a source", at a glance.

### Tokens

**Colour.** Chrome and text use system colours, so light and dark mode come for free. The accent is a fixed purple inspired by Nubank's, chosen by the User, instead of the system accent:

| Token | Light | Dark | Use |
|---|---|---|---|
| `--accent` | `#820AD1` | `#B57BFF` | Selection, primary buttons, focus ring, links, the selected evidence tick |
| `--accent-hover` | `#6F08B3` | `#C597FF` | Hover and pressed state of accent controls |
| `--accent-tint` | `#820AD11F` | `#B57BFF2E` | Selected rows, chips, highlighted Segments |
| `--on-accent` | `#FFFFFF` | `#1A0029` | Text on an accent fill |

Accent text must keep at least 4.5:1 against its background and accent UI at least 3:1, in both modes; adjust the dark values if a measurement says otherwise. Recording stays system red, never purple.

Measured in ticket 36 (`tests/main/design-tokens.test.ts`, WCAG 2 against the opaque surfaces in `src/renderer/src/tokens.css`): `--accent` on the content pane / window / sidebar is 7.21 / 6.10 / 5.73 in light and 5.75 / 4.88 / 4.67 in dark; `--on-accent` on `--accent` is 7.21 (light) and 6.73 (dark). The accent values stay as above.

The only other custom palette is the Speaker set. It is tuned to read on both the sidebar material and an opaque pane, and keeps at least 3:1 contrast against both backgrounds:

| Name | Light | Dark | Use |
|---|---|---|---|
| Me (graphite) | `#7C7C80` | `#98989D` | Always the User; neutral on purpose. Light darkened from `#8A8A8E` (2.7:1 on the sidebar) in ticket 36 |
| Speaker 1 (harbor) | `#2F7FA8` | `#5AA9D6` | First other voice |
| Speaker 2 (moss) | `#4E8A3E` | `#7DBE6A` | |
| Speaker 3 (amber) | `#A66D1C` | `#E0A748` | Light darkened from `#B7791F` (2.9:1 on the sidebar) in ticket 36 |
| Speaker 4 (rose) | `#B8456F` | `#E27FA6` | Rose, not plum, so no Speaker looks like the purple accent |
| Speaker 5 (brick) | `#B04A3A` | `#DB7A69` | Not used for errors; recording uses system red |

Evidence ticks use the label colour at 60%, and the system accent when selected.

**Type.** SF Pro through `system-ui`, one family, following Apple's macOS text styles:

- Large Title 26/32 for the Meeting title;
- Title 3 15/20 for section headers, in sentence case (no capitals);
- Body 13/18 for content, slightly roomier than Apple's 16 because Summaries are read, not scanned;
- Callout 12/15 for metadata;
- Caption 10/13.

Timestamps use `tabular-nums` so they line up, without switching to a monospace face. Transcript and Summary text stay under ~75 characters per line.

**Shape and space.**
- 4-pt grid.
- Concentric radii (inner = outer − padding), with `corner-shape: squircle` where Chromium supports it.
- No card grid: the Summary is a typeset list, not boxes.
- Borders only where they separate panes.

**Material.**
- `vibrancy: 'sidebar'` on the sidebar.
- An opaque content pane: Apple says no glass in content.
- `vibrancy: 'hud'` + `visualEffectState: 'active'` on the floating window.
- Under `prefers-reduced-transparency` or increased contrast, everything turns opaque.

**Motion.** Only in answer to an action:
- a tab switch slides the evidence highlight into view;
- the pill expands on hover;
- a ribbon tick pulses once when you jump to it.

Nothing animates on its own, and reduced motion is honoured.

### Layouts

**History window: three-pane split view with a unified toolbar.** Content is left aligned throughout.

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ ● ● ●  ⧉   ‹ ›   Planejamento da sprint 42            ⌘K Search   ✦Ask  ⎘  ⤓  ⋯ │  ← one toolbar row
├──────────────┬───────────────────────┬──────────────────────────────────────────┤
│ (vibrancy)   │ Today                 │  Planejamento da sprint 42               │
│ ◷ Recent     │ ▸ Planejamento da     │  25 Dec, 21:06 · 1:59   [Engenharia ▾]   │  ← chips
│ ✦ Ask        │   sprint 42     1:59  │  [Ana ●] [Bruno ●] [Carla ●]             │
│ 🗑 Trash      │   O bug do login é a  │  ▁▁▂▂▂▁▁▃▃▃▂▂▁▁▁▃▃▂▂▂▁▁  ← Meeting ribbon  │
│              │   prioridade… ● ● ●   │     ╹   ╹      ╹    ╹      (ticks = evidence)
│ Folders      │ Yesterday             │  Summary   Notes   Transcript            │  ← tabs (⌘1 ⌘2 ⌘3)
│ ▣ Clientes 1 │   Monolito modular…   │                                          │
│ ▣ Engenh.  3 │ This week             │  Decisions                               │
│ ▣ Pessoas  1 │   Post-mortem do…     │  O bug do login com Google é a           │
│ ▣ Produto  1 │                       │  prioridade número um da sprint  0:13 ↗  │
│ + New Folder │                       │  …                                       │
└──────────────┴───────────────────────┴──────────────────────────────────────────┘
```

- Import, Settings (⌘,) and New Folder move to the app menu and context menus.
- Rename, Move to Folder, Copy as context and Delete become right-click actions, replacing the "Rename… / Delete…" text links.
- "No Folder" becomes a filter chip in the list header.

**Detail tabs.**
- **Summary:** Decisions, Action Items (with checkboxes and owner chips in Speaker colours) and Open Questions. Hovering a timestamp opens a popover with the cited Segments; clicking it switches to Transcript at that moment.
- **Notes:** User Notes as a plain editor.
- **Transcript:** Turns with a Speaker colour bar on the left, names in Headline weight, and the timestamp in the margin.

**Floating window during a call: full and pill modes.**

```
full (hud vibrancy)                      pill (collapsed, screen edge)
┌──────────────────────────────┐         ┌───────────────────────────────┐
│ ● 12:34  ▂▂▃▃▂▁▃▃  ★ Mark  ⏹  │         │ ● 12:34 ▂▃▂▃  ★  ⏹             │
├──────────────────────────────┤         └───────────────────────────────┘
│ Bruno   Corrijo, sim.  0:53  │          hover → notes field slides out
│ Ana     E o prazo?     0:57  │
├──────────────────────────────┤
│ Notes…                       │
└──────────────────────────────┘
```

**Settings.** A System Settings-style window with a sidebar (General, Recording, Transcription, Summary, Calls, Assistant). Changes apply immediately where safe, so the single long form and its Save button go away. The first-run setup window gets the same chrome.

**Tray menu.** A template icon, SF Symbols on menu items (`createMenuSymbol`), the recording state with elapsed time, and the last three Meetings.

### Review against generic defaults

- *First draft:* a dark slate UI with a violet accent and "AI" gradients. That's the default look of most AI note apps. **Replaced** with system colours, because the brief is "feel native". The User then chose a purple accent (above): it stays an accent on native chrome, with no gradients and no dark-slate theme.
- *First draft:* Summary sections as rounded cards with shadows (the SaaS-card kit). **Replaced** with a typeset list: a Summary is a document, and Apple lists aren't boxed.
- *First draft:* monospace timestamps. **Replaced** with SF tabular numerals, which keeps one family and stays native.
- *Kept on purpose:* the ribbon as the single distinctive element, because it comes from the domain (Speakers, time and evidence), not from decoration.

## Small features (chosen from the research)

| Feature | Why | Effort |
|---|---|---|
| ⌘K command bar + keyboard navigation (↑/↓, ⌘1–3, ⌘F, ⌘⇧C) | Keyboard-first; replaces the button rows | M |
| Day-grouped Meeting list with a Summary preview and Speaker dots | Scanning the list becomes recall | S |
| Hover-to-source on Summary items | Check evidence without losing your place | S |
| Speaker colours + "Me" shown as your name | Read who said what at a glance | S |
| Mark-moment button and global shortcut during calls (a timestamped User Note the Summary weighs) | Capture "this matters" without typing | S–M |
| Summary templates (Default, 1:1, Stand-up, Client call, Interview, custom instructions) | The biggest lever on output quality | M |
| Action Item checkboxes kept in export (`- [x]`) and in the MCP server | The archive becomes a to-do list Claude can read | M |
| Trash with 30-day restore | Deletes stop being scary | S–M |
| `meetingcopilot://meeting/<id>?t=0:42` deep links in exports and MCP results | Claude's answers open the app at that moment | S–M |
| Participants per Meeting + name suggestions from what was said (with evidence, like the Summary) | Names Speakers on every platform with no biometrics | M |

Left out for now:
- Calendar nudge: it needs a new permission and EventKit in the Swift helper.
- Audio playback on click: audio is deleted by default.
- Control Center and Spotlight controls: they need native extensions.

## Meet connector (decided: hybrid, prototype first)

A thin Chrome extension that reads, on `meet.google.com`, who is speaking (captions with names, or the speaking indicator). It sends `{t, name}` events to the app through native messaging, with no network port. After the call, the app matches those events to the Speakers from diarization and names them. Whisper stays the transcript of record.

It starts with a prototype that needs the User on a ~10-minute real call. The prototype checks whether the names can be read in today's Meet, the delay, and whether the match is right.

The optional captions-only "lite" extension, a second product, is out of this plan.

## Proposed tickets

| # | Ticket | Blocked by | Delivers |
|---|---|---|---|
| 35 | Clickable visual prototype of the new History window, detail tabs, ribbon and pill (throwaway, `prototype/ui-redesign`) | none | The User validates the look before any real code. **Needs the User** |
| 36 | Window chrome and design foundation: hidden title bar + unified toolbar, sidebar vibrancy, system font and type scale, accent colour, Speaker palette tokens, reduced transparency/contrast fallbacks | 35 | Every window already looks native, with the same features |
| 37 | Three-pane History: sidebar with Folder icons and context menus, day-grouped Meeting list with previews | 36 | Browse and organise like a Mac app |
| 38 | Detail tabs (Summary · Notes · Transcript), metadata chips, toolbar actions, hover-to-source, evidence jump across tabs | 37 | No more long scroll |
| 39 | Meeting ribbon (signature): Speaker turns + evidence ticks, hover and click to jump | 38, 40 | Evidence visible at a glance |
| 40 | Speaker colours everywhere + "Me" shown as the User's name (Setting) | 36 | Who said what, readable |
| 41 | ⌘K command bar + keyboard navigation + shortcuts listed in the app menu | 37 | Keyboard-first use |
| 42 | Floating window: hud material, compact pill with live ribbon, Mark moment (button + global shortcut) | 36, 40 | Calmer live calls, quick marks |
| 43 | Settings and first-run setup as a sidebar-tabbed window, applied immediately; tray and context menus with SF Symbols | 36 | Native settings and menus |
| 44 | Summary templates: built-in + custom instructions, default in Settings, per-Meeting picker next to Regenerate | none (UI part after 38) | Better Summaries per type of Meeting |
| 45 | Action Item checkboxes kept in the Meeting, export and the MCP server | 38 | A to-do list across Meetings |
| 46 | Trash with 30-day restore (purged by the hourly housekeeping) | 37 | Safe deletes |
| 47 | `meetingcopilot://` deep links in exports and MCP results | none | Claude → app at the right moment |
| 48 | Participants per Meeting + Speaker name suggestions from what was said, accepted with one click, each with evidence | 38 | Names on any platform |
| 49 | Meet connector prototype (who is speaking, delay, match quality) | none | A go/no-go. **Needs the User on a call** |
| 50 | Meet connector extension + native messaging host + matching to Speakers | 49, 48 | Speakers named automatically on Meet |

Every ticket keeps the coverage thresholds, uses the GLOSSARY vocabulary, follows the Resource budget, and refreshes the README screenshots it changes.
