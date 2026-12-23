# 05: Live Provisional Transcript window

**What to build:** while a Meeting is recording, a small always-on-top floating window shows the Provisional Transcript as it is produced, each Segment labeled "Me" or "Others", with a stop button. Closing the window doesn't stop the Meeting; it can be reopened from the menu bar. The Final Transcript replaces the provisional Segments after stop.

**Blocked by:** 04 (Live Meeting lifecycle in the engine). The floating window opens when a live Meeting starts, whatever starts it; ticket 18 (in progress in parallel) adds the menu bar entry to reopen it.

**Status:** ready-for-agent

- [ ] Engine transcribes each Channel in short VAD-bounded chunks during recording and emits Provisional Transcript Segment events (model and chunk size per ticket 01's verdict)
- [ ] Floating window shows them live, auto-scrolls, is movable, stays on top, and is destroyed when closed without stopping the Meeting
- [ ] Words split between live chunks are joined with the same rule as ticket 21 (`toSegments`)
- [ ] Final Transcript replaces provisional Segments after stop
- [ ] Engine tests assert provisional events per Channel and their replacement by final Segments
