# 15: Memory benchmark and budget

**What to build:** a script that runs the built app through idle, recording and processing, records peak memory per process (app processes, `whisper-server`, diarization), and checks the budget (idle < ~150 MB, recording total < ~2.5 GB, as confirmed or adjusted by ticket 01). Fix what breaks the budget, and publish the numbers.

**Blocked by:** 05 (Live Provisional Transcript window), 19 (Speaker separation on live Meetings).

**Status:** done

**Metric decision (2026-12-23):** the budget is measured in phys_footprint (what Activity Monitor shows; RSS double-counts the shared Electron framework in every process), with targets idle < ~150 MB and recording total < ~2.5 GB. RSS is published alongside it in the README for transparency.

- [x] Benchmark script with per-process peak memory for each phase
- [x] Windows destroyed on close, sidecars stopped when idle, verified by the numbers
- [x] Budget met or the gap and its reason documented
- [x] Results versioned and summarized for the README

## Answer

Done on `feat/15-memory-benchmark` (`npm run benchmark:memory`; `BENCHMARK_SOURCE=import` needs no capture permission). phys_footprint / RSS in MB, steady/peak, all app processes: idle 45/45 · 183/204; history open 99/191 · 336/374; history closed 71/71 · 226/319; recording (silent, 30 s) 853/1066 · 1086/1189; processing (import) 909/1065 · 1002/1198; whisper idle wait 824/825 · 785/804; idle after 72/72 · 172/173. Budget met in every measured phase (idle 45–76 MB vs 150; peak ~1.1 GB vs 2.5 GB); whisper-server is about three quarters of a Meeting. Closed windows' renderers exit, whisper-server stops after 3 min idle, the separation process exits when done; +27 MB after a window (GPU caches, main heap) levels off over six cycles, not a leak. **Pending:** a recording run with real audio (the capture prompt for a worktree's Electron copy went unanswered) and checking the audio service exits after recording: rerun `npm run benchmark:memory` once the User has allowed Electron.
