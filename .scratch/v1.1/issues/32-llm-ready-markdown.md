# 32: Markdown ready to use as LLM context

**What to build:** the Markdown export becomes a Context export: YAML front matter (title, date, duration, participants/Speakers, Folder when available, source), the Summary first with each item's evidence timestamps, then a compact Final Transcript (consecutive Segments of the same Speaker merged, timestamps per turn). A "Copy as context" action copies several Meetings (a Folder, a date range or a selection) as one Markdown document within a token budget, trimming transcripts before Summaries.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] One shared formatter used by export, copy, auto-export and the MCP server (ticket 29)
- [x] Token estimate and budget (default sized for a large context window, configurable), trimming order documented and tested
- [x] Existing exported files and auto-export keep working; README shows an example
- [x] Engine and renderer tests; no new process

## Answer

Done on `feat/32-context-export`. Each Meeting: YAML front matter (title, date, quoted duration, speakers, folder when present, source, language, id), the Summary with evidence as `[m:ss]`, User Notes labeled as typed by the User (not said in the Meeting), then a compact transcript where consecutive Segments of one Speaker form one Turn (a cited Segment keeps its own timestamp inside a Turn). Budget 150k tokens by default (Settings, 1k–2M); estimate counts ASCII at ⅓ token and other characters at 1, erring high; over budget, cut transcripts first (the boundary one at a Turn), then User Notes, then Summaries, oldest Meeting first; titles and details always stay and every cut is marked. Used by export, auto-export, copy and "Copy as context" (one Meeting, ticked ones, a date range or all); pure exports `renderMeetingMarkdown`, `renderContext`, `estimateTokens` from `src/engine` for ticket 29. Risks: old exported files keep the old format until re-exported; the token count is an estimate; when 27 lands, drop the `folder?` override in `ContextMeeting`. Real-model and two renderer tests fail under heavy load (avg ~59) and pass alone.
