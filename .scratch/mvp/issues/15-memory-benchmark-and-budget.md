# 15: Memory benchmark and budget

**What to build:** a script that runs the built app through idle, recording and processing, records peak memory per process (app processes, `whisper-server`, diarization), and checks the budget (idle < ~150 MB, recording total < ~2.5 GB, as confirmed or adjusted by ticket 01). Fix what breaks the budget, and publish the numbers.

**Blocked by:** 05 (Live Provisional Transcript window), 19 (Speaker separation on live Meetings).

**Status:** ready-for-agent

**Metric decision (2026-12-23):** the budget is measured in phys_footprint (what Activity Monitor shows; RSS double-counts the shared Electron framework in every process), with targets idle < ~150 MB and recording total < ~2.5 GB. RSS is published alongside it in the README for transparency.

- [ ] Benchmark script with per-process peak memory for each phase
- [ ] Windows destroyed on close, sidecars stopped when idle, verified by the numbers
- [ ] Budget met or the gap and its reason documented
- [ ] Results versioned and summarized for the README
