# 47: meetingcopilot:// deep links

**What to build:** `meetingcopilot://meeting/<id>?t=<seconds>` opens the History window at that Meeting, on the Transcript tab, at that moment. The Markdown export, Context export and MCP results carry these links next to timestamps, so an answer from Claude opens the app at the right moment.

**Blocked by:** 38

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Protocol registered by the packaged app and in development; a link while the app is closed launches it and opens the Meeting
- [ ] Unknown or trashed Meeting shows a clear message instead of failing
- [ ] Link building and parsing in a tested engine/shared module; export and MCP tests updated; coverage thresholds kept
