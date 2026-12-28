# 43: Settings and first-run setup as a sidebar window; SF Symbols menus

**What to build:** Settings becomes a System Settings-style window with a sidebar (General, Recording, Transcription, Summary, Calls, Assistant) where changes apply immediately where safe, removing the long form and its Save button (the API key keeps an explicit save). The first-run setup window gets the same chrome. The tray menu and context menus use SF Symbols (`nativeImage.createMenuSymbol`), the tray shows the recording state with elapsed time and the last three Meetings.

**Blocked by:** 36

**Status:** done

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [x] Every current Setting reachable in its pane; immediate apply with an inline confirmation; invalid input explained inline
- [x] Setup window keeps its checks and steps
- [x] Tray menu with SF Symbols where available (fallback without them), recording state and the last three Meetings opening the History at that Meeting
- [x] Renderer tests; coverage thresholds kept

## Answer

**Done on `feat/43-settings-window`** (rebased on main after ticket 40).

- **Settings window** (`SettingsWindow.tsx`, panes in `SettingsPanes.tsx`, helpers in `settings-apply.tsx`, icons in `settings-icons.tsx`, styles in the new `settings.css`, tokens only): a sidebar of panes as a vertical tablist (↑/↓/Home/End) on the `sidebar` material, the pane title in the content toolbar, grouped boxes below.
  - **General:** Your name (ticket 40's `YourNameSetting`, mounted at window level so it still shows, disabled, when Settings fail to load), global shortcut, search by meaning, auto-export, context token budget.
  - **Recording:** permissions (window level, shown even without Settings), audio retention, echo removal.
  - **Transcription:** Whisper model, Vocabulary (with the prompt-limit warning).
  - **Summary:** provider, model / base URL, the OpenRouter API key (explicit **Save key**, unchanged), summary language.
  - **Calls:** both options and the call apps.
  - **Assistant:** the MCP configuration.
- **Applied at once:** each control sends only its own key to `updateSettings` (the engine already validated per key, so no engine change). Selects, radios and checkboxes apply on change; text fields when left or on Return, only if changed; Esc restores. Success shows a short **Saved** (`role=status`, fades, stays under reduced motion); a refusal shows the engine's reason under the field (`role=alert`, `aria-invalid`, `aria-describedby`) and keeps the typed value. A shorter audio retention (it deletes kept audio) asks inline first (**Delete older audio** / **Cancel**); a longer one applies at once. A refused call app stays in the add field. Auto-export got the same **Saved**.
- **First-run window:** same chrome; its sidebar lists the steps (whisper.cpp, Models, Ready) with Done / Missing / Not yet, each scrolling to its section; all checks and steps kept.
- **Chrome:** `windowChrome('settings' | 'setup')` now gives `vibrancy: 'sidebar'` and a transparent background (none under Reduce transparency / Increase contrast), tests updated; windows are 760×600 (min 640×440). The literal-colour test now also covers `settings.css`.
- **Navigation:** the main process can send a window somewhere: `openSettingsWindow(pane)`, `openHistoryWindow(meetingId)`. `windows.ts` sends it as a `window:navigate` message the same way as ticket 37's `history:command` (one `sendToPage` in main, one `bufferedChannel` in the preload that holds a message until the page listens), so nothing is lost while a page loads; after the rebase on 37 the two share that delivery instead of having one each. `useNavigation` (renderer) handles both; HistoryWindow got one hook call. Missing-permission warnings and their notifications open Settings at Recording.
- **Tray:** `trayView` gives every item an SF Symbol name, shows "Recording for N min" (whole minutes, so the menu changes once a minute; the title still shows seconds), and lists the last three Meetings under a "Recent Meetings" header (date as sublabel, the recording Meeting left out), each opening the History at it. `trayMenuTemplate` (`src/recorder/tray-menu.ts`, pure and tested) builds the Electron template; `src/main/menu-symbols.ts` makes images with `nativeImage.createMenuSymbol` (checked in Electron 45's docs and typings; macOS only), cached per name, and returns nothing where it is missing or empty, so the item has no icon. The tray never rebuilds while its menu is open (`menu-will-show`/`menu-will-close`). Recent Meetings are read again only on `meeting-stage-changed` / `meeting-deleted` and after a rename over IPC: no timer, no polling. Template tray icon unchanged.
- **Tests:** every Settings test moved to its pane (`tests/renderer/settings-helpers.tsx`), with new ones for panes, keyboard, navigation, blur/Enter/Esc, inline refusals, the retention confirmation, the setup sidebar and opening a Meeting from the menu bar. Recorder: tray view (symbols, minutes, recent Meetings, permissions to Recording) and the template builder.
- **Screenshots** (not committed; built renderer in Electron with the real chrome options and the fake preload API, opaque fallbacks since `capturePage` can't composite the material): `/private/tmp/claude-502/s/933727454076/scratchpad/t43/`.

**Left for later / risks:**

- The sidebar material and the SF Symbols in the tray menu were not seen on screen (no screen-capture permission; macOS menus can't be captured offscreen). Check both by eye.
- `type: 'header'` and `sublabel` need macOS 14 / 14.4; older systems show them as plain items.
- Ticket 44 adds the template default to `SummaryPane` (`SettingsPanes.tsx`): use `useApply` + `SettingField` with a select (it then applies at once like the language). If templates get custom instructions, use `TextSetting multiline` (applied on blur).
