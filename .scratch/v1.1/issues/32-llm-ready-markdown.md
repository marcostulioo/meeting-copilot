# 32: Markdown ready to use as LLM context

**What to build:** the Markdown export becomes a Context export: YAML front matter (title, date, duration, participants/Speakers, Folder when available, source), the Summary first with each item's evidence timestamps, then a compact Final Transcript (consecutive Segments of the same Speaker merged, timestamps per turn). A "Copy as context" action copies several Meetings (a Folder, a date range or a selection) as one Markdown document within a token budget, trimming transcripts before Summaries.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] One shared formatter used by export, copy, auto-export and the MCP server (ticket 29)
- [ ] Token estimate and budget (default sized for a large context window, configurable), trimming order documented and tested
- [ ] Existing exported files and auto-export keep working; README shows an example
- [ ] Engine and renderer tests; no new process
