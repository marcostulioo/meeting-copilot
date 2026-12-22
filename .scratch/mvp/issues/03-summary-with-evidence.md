# 03: Summary with evidence for a Meeting

**What to build:** once a Meeting has its Final Transcript, the engine generates its Summary (Decisions, Action Items with optional owner and due date, Open Questions), each item linked to its evidence Segments, plus a title and the main language. The Meeting detail shows the Summary; clicking an item jumps to its evidence in the transcript. If summarization fails, the Meeting is still ready with its Final Transcript and offers "generate Summary" to retry. The API key comes from the environment for now.

**Blocked by:** 02 (Import an audio file and see its Final Transcript).

**Status:** done

- [x] Summary provider over the OpenAI-compatible Chat Completions API (base URL, model, key); OpenRouter default
- [x] Every OpenRouter request carries `provider: { data_collection: "deny", zdr: true, require_parameters: true }`, not configurable
- [x] Structured output via JSON Schema; the engine validates the response and rejects evidence IDs that don't belong to the Meeting
- [x] Generated title stored and shown; editable by the User
- [x] Failure (network, invalid JSON, unknown evidence) leaves the Meeting ready with a "Summary failed" state and a working retry
- [x] Summary records provider, model and timestamp
- [x] Integration tests use a fake OpenAI-compatible HTTP server and assert the privacy parameters, the schema request, evidence linking and failure/retry

## Answer

Done on `feat/03-summary-with-evidence`. Stages `transcribing → summarizing → ready`. Summary schema (strict): `{title, mainLanguage, decisions[{text, evidenceSegmentIds}], actionItems[{text, owner|null, dueDate|null, evidenceSegmentIds}], openQuestions[{text, evidenceSegmentIds}]}`; each item needs ≥1 evidence ID belonging to the Meeting. Plain `fetch` adapter; the base URL must be OpenRouter or localhost (Ollama), so transcript text can't reach a remote endpoint without ZDR (ADR 0003 updated). Commands: `regenerateSummary(id)`; title edits reuse `renameMeeting`; `getMeeting` returns `summary`, ready Meetings carry `summaryFailureReason`. Failures (HTTP, 2 min timeout, network, invalid JSON, schema, unknown evidence, missing key) leave the Meeting ready with a reason; a failed retry keeps the previous Summary. Provisional default model `deepseek/deepseek-v4.1-flash` (open weights, ZDR + structured outputs on OpenRouter) until ticket 20. Summary rows cascade on Meeting delete. Open: README screenshot not refreshed (ticket 16); one evidence-less item fails the whole Summary (deliberately strict).
