# 28: Ask questions about recent Meetings

**What to build:** the User asks a Question about their recent Meetings (inside the vector retention window), optionally scoped to a Folder, and gets an Answer whose claims carry Citations that open the Meeting at the cited Segment. Only the retrieved Segments are sent to the Summary provider (OpenRouter with the privacy constant, or Ollama). When nothing supports an answer, it says it didn't find it in the Meetings.

**Blocked by:** 26 (Search recent Meetings by meaning), 27 (Folders).

**Status:** done

- [x] Retrieval reuses ticket 26 (hybrid, Folder scope); strict JSON Schema output with Citations to Segment IDs, validated like Summary evidence (claims without a valid Citation are dropped)
- [x] UI in the history window; Questions and Answers kept only while the window is open (not stored)
- [x] Eval: retrieval part free (recall of the evidence Segments); the answer part runs against OpenRouter only with `--yes` and a cost estimate, like `eval:summary`
- [x] No new resident process (reuses ticket 26's on-demand process); resource budget met

## Answer

Done on `feat/28-ask-meetings`. **Ask…** in the history window calls `askMeetings(question, scope?)`: only ready Meetings inside the vector retention window (and the selected Folder); Segments retrieved by meaning (the same on-demand embedding process as search, no new process) and by the Question's words, merged; the 10 best go to the Summary provider with one neighbour on each side plus Meeting title and date, the Question in its own message; privacy constant unchanged, Ollama works. Strict JSON `{claims:[{text, citedSegmentIds}]}`; a Citation survives only if it points to a Segment that was sent; a claim without a Citation is dropped (also for a Meeting deleted mid-answer). "Not found" when there are no Meetings in the window, nothing relevant (nothing sent), or no supported claim. Missing key refused before any search, pointing to Settings. Questions never saved; Citations open the Meeting at the Segment. `npm run eval:ask` (21 pt-BR Questions + 6 off-topic), free part: 21/21 sent at least one answering Segment (hit rate), ~20.5 Segments and ~1,160 tokens per Question; only 1/6 off-topic Questions sent nothing. Paid part not run (~$0.01–0.11, `OPENROUTER_API_KEY=… npm run eval:ask -- --yes`). Idle unchanged at 46 MB. **Main risk → ticket 33:** word matches have no minimum score, so off-topic Questions still send passages.
