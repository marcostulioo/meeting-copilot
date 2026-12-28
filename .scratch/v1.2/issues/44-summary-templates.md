# 44: Summary templates

**What to build:** The User picks how a Meeting is summarized: built-in templates (Default, 1:1, Stand-up, Client call, Interview) plus custom instructions, with a default in Settings and a per-Meeting picker next to Regenerate. The template shapes the prompt's instructions only; the Summary schema, evidence rules and privacy routing stay the same.

**Blocked by:** 38, 43

**Status:** done

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [x] Templates are data (name + instructions) in the engine; custom instructions stored with Settings; the chosen template stored per Meeting
- [x] Regenerate with another template keeps evidence validation as today
- [x] The Summary eval's dry run still passes; no paid eval run (that needs the User)
- [x] Engine and renderer tests; coverage thresholds kept

## Answer

**Done on `feat/44-summary-templates`** (rebased on main after tickets 46 and 47).

- **Templates are data** in `src/engine/summary-templates.ts`: Default, 1:1, Stand-up, Client call, Interview and Custom, each with an id (`SummaryTemplateId`: `default`, `one-on-one`, `stand-up`, `client-call`, `interview`, `custom`), a name, one line for the menus and the instructions the prompt gets. `SUMMARY_TEMPLATES` (without instructions) reaches the renderer as `SettingsState.summaryTemplates`. `templatePrompt(id, customInstructions)` returns nothing for Default (and for Custom with blank instructions), so the Default prompt is byte for byte the one the summary eval measures.
- **Prompt only:** `SummaryInput.template` adds one block to the system message right after the base rules: `Meeting type: <name>. <hints>` + "every rule above still holds", or, for Custom, the User's text between `<<<`/`>>>` framed as a request that cannot change the fields, the evidence rules or the language and is not evidence. Never in a `user` message. The JSON Schema, `parseSummary` (one unknown Segment fails the Summary, the old one stays), the User Notes and marked-moments instructions (ticket 42) and `OPENROUTER_PRIVACY` are unchanged; an engine test checks every request of every template still carries the schema and the routing.
- **Settings:** `defaultSummaryTemplate` (`'default'`) and `customSummaryInstructions` (`''`, trimmed, at most 2,000 characters), validated like the others.
- **Per Meeting:** migration **13** (after 46's 12) adds `meetings.summary_template` and `summaries.template` (default `'default'`) and marks Meetings already summarized as `default`. `summarize` uses the Meeting's template, else the Settings default; saving the Summary stores the template on both, so changing the default only affects Meetings not summarized yet. Unknown stored values read as `null` / `'default'`.
- **Engine API:** `setSummaryTemplate(meetingId, template)` (refuses an unknown Meeting or template, and `custom` while the instructions are blank; does not regenerate). `MeetingDetail.summaryTemplate: SummaryTemplateId | null`, `Summary.template: SummaryTemplateId`. IPC `meetings:set-summary-template`, preload `setSummaryTemplate`, fake API with `summaryTemplateChanges` / `summaryTemplateWillThrow`.
- **UI:** `SummaryTemplatePicker.tsx` (labelled "Template") in a `.summary-actions` row at the top of the Summary tab, with **Generate Summary** (after a failure) or **Regenerate Summary** (when stale) beside it; shown for a ready Meeting with a Final Transcript. "Custom (write it in Settings)" is disabled while blank; choices come from `getSettings`, re-read on window `focus` (no timer). A template picked since the Summary was made adds "the <name> template" to the existing stale notice (one Regenerate covers it with Speaker renames and notes edits). The buttons moved out of the failure/stale boxes into that row. Settings › Summary got a **Template** group: **Default template** (`useApply` + `SettingField`, applies on change, shows the template's description) and **Custom instructions** (`TextSetting multiline`, applied on blur). Styles in the new `summary-templates.css` (in the literal-colour test).
- **Tests:** `tests/engine/summary-templates.test.ts` (18) and `tests/renderer/summary-templates.test.tsx` (14), fixtures updated for the new fields. `npm run test:coverage`: 130 files, 1636 tests, all thresholds kept (engine 97.52 % statements / 92.69 % branches, renderer 99.24 % / 96.51 %). `npm run eval:summary` dry run: same prompt sizes as before, nothing sent; no paid run.
- **Screenshots** (not committed; built renderer, fake preload, `capturePage`, sidebar on its opaque fallback): `/private/tmp/claude-502/s/933727454076/scratchpad/t44/picker-{light,dark}.png`, `picker-{light,dark}-picked.png`, `settings-summary-{light,dark}.png`.
- **Privacy hint:** the Settings › Summary model hint now names everything sent (the transcript text, User Notes and, for the Custom template, the custom instructions), still only to zero-data-retention endpoints of providers that do not collect data; pinned by a test. The Settings sidebar tests also check that exactly the open pane's row is `aria-selected` (click, arrow keys, `window:navigate`).
- **Sidebar in the first Settings screenshots:** "General" looked selected while Summary was open. That was the screenshot script, not the app: at capture time the DOM had `aria-selected="true"` only on Summary and its computed background was the selected fill, but `capturePage` on the hidden window returned a stale frame (with background throttling the 150 ms button `transition` didn't run either). With `backgroundThrottling: false` and a forced repaint (`invalidate()`) before capturing, the shots show Summary selected.
- **Resource budget:** no process, timer or polling; one `focus` listener in the open Meeting view.

**Left for later / risks:**

- The template hints were not measured: the summary eval only covers the Default prompt. A paid run per template (needs the User) would show whether Stand-up/Interview hints help or hurt recall on the synthetic meetings.
- Custom instructions are the User's own text; a `>>>` inside them ends the marker block early. It only affects the User's own prompt (and evidence is still enforced), so it is not escaped.
- The export, Context export and MCP server don't mention the template a Summary was made with.
