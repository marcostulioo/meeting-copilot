# 26: Search recent Meetings by meaning

**What to build:** the history search also finds Segments of recent Meetings by meaning, not only by words: results combine the existing word search (FTS5) with vector similarity. Vectors are computed on this Mac and expire after a retention period (7, 14 or 30 days; default 30); older Meetings keep word search, export and MCP.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Local multilingual embedding model chosen by a retrieval eval (recall@k on the synthetic dataset with hand-written paraphrased queries) among 2–3 small candidates (e.g. multilingual-e5-small int8); downloaded like the Whisper models (manifest + checksum, first-run/setup)
- [x] Embeddings run in a utilityProcess started on demand (after a Meeting is ready, queued behind whisper-server; on search) and exiting after ~60 s idle
- [x] Vectors stored as blobs in SQLite, compared in JS; hybrid ranking (e.g. reciprocal rank fusion) with word search; existing search UI keeps working
- [x] Vector retention Setting (7/14/30 days) enforced by the existing startup/hourly housekeeping; backfill for ready Meetings inside the window
- [x] Resource budget (AGENTS.md): idle unchanged, Meeting peak unchanged, benchmark gains "indexing" and "searching" phases

## Answer

Done on `feat/26-semantic-search`. multilingual-e5-small int8 (118 MB, MIT) on `onnxruntime-node`, picked by `npm run eval:retrieval` (42 hand-written pt-BR paraphrased queries + 6 off-topic): hybrid recall@10 e5-small 90% (@5 86%), MiniLM 88% with ~3× the unrelated hits, e5-base 95% at 2.4× the size; word search alone 0% on these paraphrases (fusion covered by an engine test). Each Segment embedded with one neighbour on each side; word and meaning hits fused by RRF (k=60); meaning-only hits need similarity ≥ 0.86 and show as "similar meaning". Vectors as int8 blobs (migration 11), expiring after 7/14/30 days (default 30) at startup, hourly and on Setting change; ready Meetings inside the window backfilled. utilityProcess starts only with no Meeting in progress and whisper-server stopped, killed when a Meeting starts, exits after 60 s idle; searches answer by words meanwhile (and after 5 s if the process hangs). Benchmark: process peak 147 MB; idle 46 MB and Meeting peak 1.06 GB unchanged; queries ~4 ms, indexing ~0.2 s per Meeting. Packaged app checked by hand (throwaway data folder): ONNX Runtime unpacked, an imported meeting indexed (33 vectors) after whisper-server stopped, a paraphrased search found 10 hits, the embedding process exited after 60 s idle. Setup and first run download ~135 MB more.
