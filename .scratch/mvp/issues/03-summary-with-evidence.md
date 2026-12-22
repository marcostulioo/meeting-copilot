# 03: Summary with evidence for a Meeting

**What to build:** once a Meeting has its Final Transcript, the engine generates its Summary (Decisions, Action Items with optional owner and due date, Open Questions), each item linked to its evidence Segments, plus a title and the main language. The Meeting detail shows the Summary; clicking an item jumps to its evidence in the transcript. If summarization fails, the Meeting is still ready with its Final Transcript and offers "generate Summary" to retry. The API key comes from the environment for now.

**Blocked by:** 02 (Import an audio file and see its Final Transcript).

**Status:** ready-for-agent

- [ ] Summary provider over the OpenAI-compatible Chat Completions API (base URL, model, key); OpenRouter default
- [ ] Every OpenRouter request carries `provider: { data_collection: "deny", zdr: true, require_parameters: true }`, not configurable
- [ ] Structured output via JSON Schema; the engine validates the response and rejects evidence IDs that don't belong to the Meeting
- [ ] Generated title stored and shown; editable by the User
- [ ] Failure (network, invalid JSON, unknown evidence) leaves the Meeting ready with a "Summary failed" state and a working retry
- [ ] Summary records provider, model and timestamp
- [ ] Integration tests use a fake OpenAI-compatible HTTP server and assert the privacy parameters, the schema request, evidence linking and failure/retry
