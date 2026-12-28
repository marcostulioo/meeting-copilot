# 45: Action Item checkboxes

**What to build:** Action Items can be checked off in the Summary tab. The done state is stored per Meeting, kept when the Summary is regenerated if the same item survives, written to the Markdown export as `- [x]` / `- [ ]`, and exposed by the MCP server's `list_action_items` (with a filter for open ones).

**Blocked by:** 38

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Schema migration for the done state; engine commands through the public interface
- [ ] Export and Context export show the state; MCP returns and filters it
- [ ] Engine, MCP and renderer tests; coverage thresholds kept
