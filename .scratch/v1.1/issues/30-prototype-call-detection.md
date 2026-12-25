# 30: PROTOTYPE: detect calls via Core Audio

**What to build:** a throwaway prototype answering whether the app can reliably tell when another app starts and stops using the microphone (a call), excluding its own capture, using Core Audio's per-process input state (macOS 14.4+) from a small event-driven Swift helper.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Swift helper that reports, by event (no polling), which processes are using audio input, with bundle ids; excludes Meeting Copilot itself
- [ ] Measured with Zoom, Google Meet in Chrome/Safari, Teams and a Slack huddle where available (and FaceTime): detection latency start/stop, false positives (e.g. dictation, voice memos), helper memory and CPU
- [ ] Verdict in the ticket's Answer: feasible or not, the API, the helper's shape, the risks; kept on a `prototype/` branch, never merged
