# 15: Memory benchmark and budget

**What to build:** a script that runs the built app through idle, recording and processing, records peak memory per process (app processes, `whisper-server`, diarization), and checks the budget (idle < ~150 MB, recording total < ~2.5 GB, as confirmed or adjusted by ticket 01). Fix what breaks the budget, and publish the numbers.

**Blocked by:** 05 (Live Provisional Transcript window), 19 (Speaker separation on live Meetings).

**Status:** ready-for-agent

- [ ] Benchmark script with per-process peak memory for each phase
- [ ] Windows destroyed on close, sidecars stopped when idle, verified by the numbers
- [ ] Budget met or the gap and its reason documented
- [ ] Results versioned and summarized for the README
