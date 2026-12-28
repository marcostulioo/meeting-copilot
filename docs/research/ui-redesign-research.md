# UI redesign research: competitors, macOS 26 design language, small features

_Researched 2026-12-26. Product claims come from official pages where possible. Third-party sources are marked (3p), and many of them are competitors' blogs, so read them with care._

## Where we start

Three windows plus a native tray menu. The **History window** (`docs/images/history-summary.png`) has a left column (Import, Settings, search, Copy as context…, Folders, Meetings) and a right pane that is one long scroll: title, Folder picker, status pill, four text buttons, the Summary under ALL-CAPS headers, then Speakers, User Notes and transcript. The **floating Provisional Transcript** (`provisional-transcript-window.png`) shows Me/Others lines, a red **Stop Meeting** and a User Notes box. **Settings** (`settings-window.png`) is one long form with a single **Save**.

Against a native Mac app: web-sized text (about 16 px, big bordered buttons; macOS default is 13 pt), no unified toolbar, opaque chrome, no icons, text-link actions ("Rename…", "Delete…") instead of toolbar items or context menus, and Summary, notes and transcript stacked in one scroll.

## 1. Competitors

### 1.1 Notes-first, bot-free desktop apps (closest to us)

**Granola.**
- **Layout and editing:** the main surface is a blank notepad where you type rough notes. Afterwards the notes are "enhanced" using the transcript, your notes and the calendar event, and your notes steer what gets emphasised. You can edit the enhanced text directly, or edit the raw notes and enhance again ([teardown, 3p, Oct 2026](https://aiuxplayground.com/teardowns/granola/meeting-notes)).
- **Templates:** they shape the enhanced notes for 1:1s, interviews or sales calls. Typing `/` picks one, and switching template regenerates the notes (same source).
- **Sources:** hovering an enhanced line opens a popover showing the matching part of the transcript.
- **Live call:** a **floating live meeting indicator** "appears on the right side of your screen" when another app is in front. Clicking it returns to the note, and it can be turned off. The transcript lives in a separate **Transcript** tab next to **My notes**, as bubbles: green for the mic, gray for system audio ([docs](https://docs.granola.ai/help-center/taking-notes/transcription.md)).
- **Recent additions** ([updates](https://granola.ai/updates)): trash and restore (Dec 2025), "time remaining in meetings" (Dec 2025), MCP (Feb 2026), agentic chat with inline citations (Apr 2026), and Briefs, a prep note shown when you open a meeting (May 2026).
- **Pricing and privacy:** Free with 30 days of history, Business at $14 per user per month, and "Audio deleted after transcription" on every plan ([pricing](https://www.granola.ai/pricing)). It is cloud-based.

**Yogurt (FrigadeHQ, MIT): our feature reference.** It is an Electron app built on whisper.cpp, sherpa-onnx and llama.cpp, so the stack is close to ours ([README](https://raw.githubusercontent.com/FrigadeHQ/yogurt/main/README.md)). Its screenshot ([banner](https://github.com/FrigadeHQ/yogurt)) shows:
- A hidden title bar. The traffic lights sit next to a sidebar toggle, with back/forward buttons, the breadcrumb title and a `…` menu all on one toolbar row.
- A sidebar with a **Search ⌘K** field, **Meetings** and **Ask**, then "Your workspace" Folders, each with a coloured icon.
- A detail pane with a large title, metadata **chips** (date, people, Folder), and **Transcript / My notes / Summary** tabs.
- **Ask** as a floating card over the detail, with underlined citations, **Copy**, and the scope it searched ("Searched Launch planning").

Other features from the README:
- Ask can be scoped to one meeting, a Folder or everything.
- It offers to record when a call starts and can stop automatically.
- Optional Calendar access reads the calendars already on the Mac, with no account sign-in.
- Speaker names are read from Zoom, Teams and Meet.
- Each meeting has a `yogurt://meeting/<id>` deep link.

It is free and runs locally, and needs at least 8 GB of RAM because a local LLM runs.

**anarlog (formerly Hyprnote, briefly "Char").**
- Open-source, local-first, MIT for the community edition. Data is stored in local SQLite, with Markdown export, a CLI and an MCP server.
- Version 2.0 replaced the Tauri/WebView shell with GPUI, which the project reports took idle memory from 985 MiB to 52 MiB and cold launch from 4.4 s to 0.25 s on macOS ([README](https://raw.githubusercontent.com/fastrepl/anarlog/main/README.md)).
- It "stays hidden while sharing screens". Community templates are free. Pro costs $14 per month and adds custom templates and cloud features ([site](https://anarlog.so)).
- "Char" is now a separate to-do product from the same company.

**Superwhisper (Meetings).**
- The Meetings tab is a **timeline grouped by day** ("Today", "Yesterday"). Each row shows the time, length, title, the **first line of the summary** and **Speaker avatars**.
- Recording suggestion has three settings: Off, Notify or Auto. It asks before stopping.
- With a calendar connected, the meeting name and a **countdown appear next to the menu bar icon** from 15 minutes before the meeting.
- Summaries follow templates. An Offline mode uses local models ([docs](https://superwhisper.com/docs/modes/meeting)).

**MacWhisper.**
- Version 15.2 (Sep 2026) added a real-time transcript window that can stay "above your other apps", folders and subfolders in a sidebar, and diarization for up to 8 Speakers ([9to5Mac](https://9to5mac.com/2026/09/23/macwhisper-update-brings-real-time-meeting-transcripts-improved-speaker-recognition-more/)).
- Meeting detection is in beta and needs **Screen Recording** permission ([docs](https://docs.macwhisper.com/article/30-record-meetings)). Ours needs no permission.

**Shadow.** A Mac-only, bot-free recorder that transcribes on the Mac and runs automations ("Skills") after each meeting. It reportedly costs $8 per month for the AI tier ([review, 3p](https://www.eesel.ai/blog/shadow-review)).

### 1.2 Cloud tools that added bot-free desktop capture

- **Notion AI Meeting Notes:**
  - Type `/meet` to create a block. You can add an agenda under Notes before the meeting, and the summary takes it into account.
  - An **Instructions** dropdown sets the summary format: Auto, sales, stand-up, or custom instructions that you can set as your default.
  - The desktop app sends a notification when you join a call and detects when the call ends.
  - It requires the Business or Enterprise plan ([help](https://www.notion.com/help/ai-meeting-notes)).
- **Fireflies:** the desktop app (Nov 2025) records system audio. Its **Floating Pane** shows the live transcript, AskFred, AI Skills and **Manual Notes**. It requires Pro or a higher plan ([launch](https://fireflies.ai/blog/fireflies-launches-live-assist-and-desktop-app/), [guide](https://guide.fireflies.ai/articles/6666374717-how-to-record-meetings-without-a-bot-on-the-fireflies-desktop-app)).
- **Otter:** a bot-free desktop app since Oct 2025 ([blog](https://otter.ai/blog/introducing-the-otter-desktop-app)). Live transcription needs an internet connection (3p).
- **Fathom:** a bot-less mode since Apr 2026, focused on telling Speakers apart, with an MCP server ([TechCrunch](https://techcrunch.com/2026/04/15/fathom-adds-a-bot-less-meeting-mode-in-a-bid-to-take-on-granola/)).
- **tl;dv:** a menu bar app that detects meetings, huddles and browser calls, then prompts you to record ([help](https://support.tldv.io/en/articles/14433922-desktop-app)).
- **Krisp:** works as a virtual microphone and speaker that you select in the call app. It extracts Action Items with owners ([site](https://krisp.ai/ai-meeting-assistant/)).
- **Jamie:** bot-free on Mac and Windows, with data hosted only in the EU (3p, [App Store](https://apps.apple.com/app/id6747801435)).
- **Bluedot:** a Chrome extension or desktop app that needs no calendar access. It has note templates and a free plan of 5 lifetime meetings ([llms.txt](https://www.bluedothq.com/llms.txt)).

### 1.3 Apple

**Notes on the Mac** records audio with a live transcript. Clicking transcript text **jumps the audio to that point**, and Apple Intelligence can summarize the recording. It needs an M1 or later Mac and a supported language ([Apple Support](https://support.apple.com/guide/notes/apdb5106e334/mac)). It is not a call recorder, but it sets the native pattern: the recording is an attachment in a note, and the transcript is linked to playback.

### 1.4 Comparison

| Product | Capture | Live-call surface | Notes · transcript · Summary | Local? | Price (Dec 2026) |
|---|---|---|---|---|---|
| **Meeting Copilot** | Mic + Core Audio tap | Floating transcript + notes window | One scroll: Summary, then notes, then transcript | Audio + ASR local; text to a zero-retention API or Ollama | Free/OSS |
| Granola | Mic + system audio | Small floating indicator | Notepad → "enhance"; transcript tab | Cloud | $0 / $14 / $35+ |
| Yogurt | Mic + system audio | Recording reminder | Tabs: Transcript / My notes / Summary | Fully local (LLM too) | Free, MIT |
| anarlog | Device audio | Hidden during screen share | Notes + summary, templates | Local by default | Free / $14 |
| Superwhisper | System audio | Live transcript; menu bar countdown | Day timeline; templates | Optional offline | Free/Pro |
| MacWhisper | System audio | Live transcript window above other apps | Folders, transcript | Local | Paid |
| Notion | Desktop system audio | Block in a page | Notes/agenda + summary block | Cloud | Business+ |
| Fireflies | Desktop app | Floating Pane (transcript, notes, Ask) | Cloud workspace | Cloud | Pro+ |
| Apple Notes | Mic | In-note recorder | Recording attachment + transcript + summary | On-device | Built in |

**What we lack most visibly:** views instead of one long scroll, ⌘K, metadata chips, Summary templates, a compact live indicator, a day-grouped list with previews, hover-to-source, deep links and trash (details in section 3).

## 2. macOS 26 (Tahoe) design language and how Electron gets close

### 2.1 What Apple says

- **Liquid Glass belongs to navigation, not content.** It "forms a distinct functional layer for controls and navigation elements — like tab bars and sidebars". The HIG says: "Don't use Liquid Glass in the content layer", and to use it "sparingly" on custom controls. App backgrounds should use standard materials ([HIG Materials](https://developer.apple.com/design/human-interface-guidelines/materials), updated Sep 2025).
- **The regular variant suits text-heavy surfaces** such as sidebars and popovers. The clear variant is only for surfaces over rich media (same page).
- **Sidebars** float in the glass layer, use SF Symbols that follow the user's accent colour (fixed colours sparingly), can be hidden but not by default, show at most two levels, and keep critical actions off the bottom ([HIG Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars), updated Jun 2026).
- **Toolbars, controls and lists:** group toolbar items by function, icons instead of text (never mixed in a group, each with an accessibility label); rounder controls **concentric** with their containers; no custom bar backgrounds; taller list rows; **section headers in title case**, not ALL CAPS; icons in menus; split view with sidebar and inspector as the layout ([Adopting Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass)).
- **Hardware and windows:** controls sit "concentric with the rounded corners of modern hardware and app windows". The menu bar is "completely transparent" ([Apple Newsroom, Jun 2025](https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/)).
- **Typography:** SF Pro is the system font on the Mac, and "macOS doesn't support Dynamic Type". The built-in text styles are: Body 13 pt (line height 16), Headline 13 bold, Title 3 at 15, Title 2 at 17, Title 1 at 22, Large Title at 26, Callout 12, Subheadline 11, Footnote and Caption 10. The minimum size is 10 pt ([HIG Typography](https://developer.apple.com/design/human-interface-guidelines/typography)).
- **Menu bar extras:** a symbol or template icon (the bar is 24 pt); "Display a menu — not a popover" unless it's too complex; let people choose whether it shows; the system may hide it ([HIG Menu bar](https://developer.apple.com/design/human-interface-guidelines/the-menu-bar)).
- **Control Center and Spotlight:** Tahoe lets third-party apps add **Control Center and menu bar controls**, and **Spotlight actions through App Intents**. Both need native extensions ([Apple Newsroom](https://www.apple.com/newsroom/2025/06/macos-tahoe-26-makes-the-mac-more-capable-productive-and-intelligent-than-ever/), [9to5Mac](https://9to5mac.com/2025/06/28/new-macos-tahoe-feature-solves-common-complaint/)). That is out of reach for a plain Electron app.

### 2.2 Electron toolkit (checked against current Electron docs through Context7; the app is on Electron 45)

| Goal | How | Notes |
|---|---|---|
| Unified toolbar | `titleBarStyle: 'hidden'` + `trafficLightPosition` (or `setWindowButtonPosition`). Draw the toolbar row in HTML with `-webkit-app-region: drag` and `no-drag` on its buttons | `hiddenInset` gives a fixed, slightly more inset placement. `customButtonsOnHover` is experimental |
| Sidebar material | `vibrancy: 'sidebar'` and a transparent sidebar background in CSS. Keep the content pane opaque (`window` / `content` colours) | This matches the rule of material on navigation, opaque content. Other vibrancy types: `titlebar`, `menu`, `popover`, `hud`, `header`, `sheet`, `window`, `under-window`… |
| Floating window that never takes focus | `vibrancy: 'hud'` or `'popover'` with **`visualEffectState: 'active'`** | The default `followWindow` shows the inactive look, and our window is opened with `showInactive()` |
| `backgroundMaterial` | **Windows only** (mica, acrylic) | Not applicable on macOS |
| Reduced transparency | CSS `@media (prefers-reduced-transparency: reduce)` (Chromium 118+, [Chrome blog](https://developer.chrome.com/blog/css-prefers-reduced-transparency)) and `nativeTheme.prefersReducedTransparency` in main to drop vibrancy | Also honour `prefers-contrast` and `nativeTheme.shouldUseHighContrastColors` |
| Accent colour | `systemPreferences.getAccentColor()` → a CSS variable | So the selection and sidebar icons follow the user's chosen accent |
| System font | `font-family: system-ui, -apple-system`, body 13 px | Gets SF Pro with its optical sizes |
| Native symbols | `nativeImage.createMenuSymbol('folder.badge.plus')` for menu items. `createFromNamedImage('…')` for tray or template images | The tray menu and context menus get real SF Symbols. Inside web content, SF Symbols licensing is limited to Apple platforms ([forum discussion](https://developer.apple.com/forums/thread/757407)), so use an open icon set drawn at SF-like weights there |
| Squircle corners | CSS `corner-shape: squircle` (Chromium 139+, [web-features](https://web-platform-dx.github.io/web-features-explorer/features/corner-shape)) | Nest radii as inner = outer − padding to get concentric corners |
| Real Liquid Glass | Third-party [`electron-liquid-glass`](https://www.pkgstats.com/pkg:electron-liquid-glass) (NSGlassEffectView) | macOS 26 only, uses reverse-engineered pieces, and conflicts with vibrancy. **Avoid** |
| Tahoe performance | Electron ≥ 36.9.2 / 37.6.0 / 38.2.0 fixed the WindowServer GPU lag caused by a private `_cornerMask` override ([Electron PR #48376](https://releases.electronjs.org/pr/48376), [The Register](https://www.theregister.com/2025/10/02/macos_26_electron_slowdown/)) | We are on 45, so we are fine. Don't add custom window-shadow hacks |

RAM note: Electron's vibrancy is a native NSVisualEffectView behind the web contents, while CSS `backdrop-filter` is composited by Chromium. Prefer the native material and keep CSS blur to small surfaces (measure with `npm run benchmark:memory`).

## 3. Small features worth adding (local-first, RAM-conscious)

Effort: S is under a day, M is 1–3 days, L is more.

| # | Feature | Who has it | Value | Effort | Privacy / RAM |
|---|---|---|---|---|---|
| 1 | **⌘K command bar**: jump to a Meeting or Folder, run actions (Copy as context, Export, Ask, Start Meeting) | Yogurt (Search ⌘K) | Keyboard-first and fast. Replaces the crowded button rows | M | None. It reuses the existing search |
| 2 | **Day-grouped list with previews** (Today, Yesterday, This week), each row showing the first Decision or Summary line and Speaker dots | Superwhisper | Scanning the list becomes recall. Gives a "Today" view for free | S | None |
| 3 | **Tabs: Summary · Notes · Transcript**, plus metadata chips (date, duration, Folder, Speakers) | Yogurt, Granola, Apple Notes | Cuts the long scroll. Chips replace the Folder dropdown and the status text | M | None |
| 4 | **Summary templates / Instructions** (Default, 1:1, Stand-up, Client call, Interview, custom). Pick one per Meeting or set a default, then Regenerate | Granola, Notion, Superwhisper, Bluedot, anarlog | The biggest quality-of-output lever | M | Prompt only; the schema keeps the evidence rule. No RAM |
| 5 | **Mark-moment shortcut during calls**: a global key, or a button in the floating window, adds a timestamped User Note ("⭐ 12:34") that the Summary weighs | tl;dv timestamps, Fireflies Manual Notes | Captures "this matters" without typing | S–M | None |
| 6 | **Compact live mode**: collapse the floating window into a small pill (red dot, elapsed time, a notes field that expands on hover) at the screen edge | Granola floating indicator, Otter recording control (3p) | Less screen clutter during screen share | S–M | None. Same window, resized |
| 7 | **Speaker colour chips** in the transcript, Speaker list and Action Item owners (Me always neutral) | Granola (green/gray), Superwhisper avatars | Faster to read who said what | S | None |
| 8 | **Action Item checkboxes** that persist, are exported as `- [x]`, and appear in the MCP `list_action_items` | Krisp (Action Items with owners); Yogurt "next steps" per person | Turns the archive into a to-do list that Claude can read | M | Schema change only |
| 9 | **Hover-to-source on Summary items** (popover with the cited Segments; click still scrolls) | Granola, Yogurt Ask | Check evidence without losing your place | S | None |
| 10 | **Trash with 30-day restore** instead of an immediate hard delete | Granola (Dec 2025) | Safety; deletes stop being scary | S–M | Purged by the existing hourly housekeeping |
| 11 | **Deep links** `meetingcopilot://meeting/<id>?t=0:42` in exports and MCP results, so Claude's answers open the app at that moment | Yogurt | Closes the loop with the MCP server | S–M | None |
| 12 | **Upcoming-call nudge without a calendar account**: optional EventKit read of local calendars (title and time only) to pre-title Meetings and show "next call in 10 min" in the tray menu | Yogurt (local calendars), Superwhisper (menu bar countdown) | Meetings named before they start | M–L | Opt-in Calendar permission. Must live in the Swift helper (EventKit), with no new resident process |

Not recommended now:
- Audio playback when you click a Segment (Apple Notes). It only works when audio is kept, and the default deletes it.
- Control Center or Spotlight controls. They need native extensions.
- Share links. They need a server.

## Implications for Meeting Copilot

1. **Rebuild the History window as a three-pane split view** (sidebar, then a Meeting list grouped by day, then detail) with a hidden-title-bar **unified toolbar**: sidebar toggle, back/forward, search, then grouped icon buttons for Ask, Copy as context, Export and a `…` menu. Move Import and Settings into the toolbar or app menu (and keep ⌘, for Settings).
2. **Use material only on navigation:** `vibrancy: 'sidebar'` with an opaque content pane. Give the floating window `vibrancy: 'hud'` with `visualEffectState: 'active'`. Fall back to opaque surfaces under `prefers-reduced-transparency` and increased contrast.
3. **Adopt macOS type and density:** `system-ui` at 13 px body, Title 1 (22) for the Meeting title, title-case section headers (drop "SUMMARY"/"SPEAKERS" in capitals), smaller borderless controls, and the system accent colour from `getAccentColor()`.
4. **Split the detail into tabs** (Summary · Notes · Transcript) with metadata chips. Keep the evidence highlight working across tabs: a click on a Summary item switches to Transcript and scrolls there. Add hover-to-source popovers.
5. **Add a ⌘K command bar** and full keyboard navigation: ↑/↓ through the list, ⌘1/2/3 for the tabs, ⌘F for search, ⌘⇧C for Copy as context. List every shortcut in the app menu so they are discoverable.
6. **Give the floating window a compact pill mode** and a **mark-moment** button and shortcut. Keep the full transcript one click away. This is the most visible live-call upgrade, and it costs no RAM.
7. **Ship Summary templates** (built-in plus custom instructions, a default in Settings, a per-Meeting picker next to Regenerate). This is the competitive gap that matters most for output quality.
8. **Native touches through Electron APIs:** SF Symbols in the tray and context menus (`createMenuSymbol`), a template tray icon, and right-click context menus on Meetings and Folders (Rename, Move to Folder, Copy as context, Delete) in place of the "Rename… / Delete…" text links.
9. **Redesign Settings** as a sidebar-tabbed window (General, Recording, Transcription, Summary, Calls, Assistant) in the macOS System Settings style. Apply changes immediately where it is safe, so the single long form and its **Save** button go away.
10. **Don't chase real Liquid Glass in Electron.** The addon uses reverse-engineered pieces, macOS 26 only. Use vibrancy, squircle radii (`corner-shape`) and concentric spacing, and keep the RAM budget as an acceptance criterion: no new processes, no large CSS blurs, and re-run `npm run benchmark:memory` after the redesign.
