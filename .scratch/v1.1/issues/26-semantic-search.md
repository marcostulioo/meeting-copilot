# 26: Search recent Meetings by meaning

**What to build:** the history search also finds Segments of recent Meetings by meaning, not only by words: results combine the existing word search (FTS5) with vector similarity. Vectors are computed on this Mac and expire after a retention period (7, 14 or 30 days; default 30); older Meetings keep word search, export and MCP.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Local multilingual embedding model chosen by a retrieval eval (recall@k on the synthetic dataset with hand-written paraphrased queries) among 2–3 small candidates (e.g. multilingual-e5-small int8); downloaded like the Whisper models (manifest + checksum, first-run/setup)
- [ ] Embeddings run in a utilityProcess started on demand (after a Meeting is ready, queued behind whisper-server; on search) and exiting after ~60 s idle
- [ ] Vectors stored as blobs in SQLite, compared in JS; hybrid ranking (e.g. reciprocal rank fusion) with word search; existing search UI keeps working
- [ ] Vector retention Setting (7/14/30 days) enforced by the existing startup/hourly housekeeping; backfill for ready Meetings inside the window
- [ ] Resource budget (AGENTS.md): idle unchanged, Meeting peak unchanged, benchmark gains "indexing" and "searching" phases
