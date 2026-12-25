# 28: Ask questions about recent Meetings

**What to build:** the User asks a Question about their recent Meetings (inside the vector retention window), optionally scoped to a Folder, and gets an Answer whose claims carry Citations that open the Meeting at the cited Segment. Only the retrieved Segments are sent to the Summary provider (OpenRouter with the privacy constant, or Ollama). When nothing supports an answer, it says it didn't find it in the Meetings.

**Blocked by:** 26 (Search recent Meetings by meaning), 27 (Folders).

**Status:** ready-for-agent

- [ ] Retrieval reuses ticket 26 (hybrid, Folder scope); strict JSON Schema output with Citations to Segment IDs, validated like Summary evidence (claims without a valid Citation are dropped)
- [ ] UI in the history window; Questions and Answers kept only while the window is open (not stored)
- [ ] Eval: retrieval part free (recall of the evidence Segments); the answer part runs against OpenRouter only with `--yes` and a cost estimate, like `eval:summary`
- [ ] No new resident process (reuses ticket 26's on-demand process); resource budget met
