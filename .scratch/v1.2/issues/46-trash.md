# 46: Trash with 30-day restore

**What to build:** Deleting a Meeting moves it to the Trash instead of removing it: it disappears from the list, search, Ask and the MCP server, and the sidebar's Trash lists it with Restore and Delete Now. The hourly housekeeping purges Meetings trashed more than 30 days ago (vectors, audio and exports handled as a delete does today).

**Blocked by:** 37

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Schema migration (trashed_at); delete/restore/purge through the engine's public interface; everything that reads Meetings ignores trashed ones
- [ ] Delete Now and the purge remove exactly what a delete removes today (ADR 0004: nothing left behind)
- [ ] Engine, MCP and renderer tests; coverage thresholds kept
