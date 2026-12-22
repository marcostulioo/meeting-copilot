# 04: Live Meeting lifecycle in the engine

**What to build:** the engine side of a live Meeting, independent of how audio is captured. The engine starts a live Meeting, accepts 16 kHz mono PCM frames per Channel (microphone and system audio), writes each Channel's audio to disk incrementally while recording, and on stop produces the Final Transcript per Channel with Segments labeled "Me" (microphone) and "Others" (system audio), merged in time order, then deletes the audio. Stage events reflect each step; a Channel that delivers only silence for a few seconds raises a warning event. Re-sliced from the original ticket 04 so it doesn't wait for the capture check (01) or the Summary (03); the capture and menu bar half is ticket 18.

**Blocked by:** 02 (Import an audio file and see its Final Transcript).

**Status:** ready-for-agent

- [ ] Engine commands to start a live Meeting, append PCM frames for a Channel, and stop; Meeting source "live"
- [ ] Per-Channel audio written to disk incrementally (valid audio file even if the process dies mid-Meeting, so ticket 07 can recover it)
- [ ] On stop: Final Transcript per Channel via the whisper sidecar (turbo q5_0 default), Segments labeled "Me"/"Others", merged by start time; stage events; audio deleted afterwards (retention setting arrives in 11)
- [ ] Channel-silent warning event when a Channel delivers only zeros for a few seconds while recording
- [ ] History window shows live Meetings like imported ones, with Speaker labels on Segments
- [ ] Engine tests append PCM fixtures per Channel and cover lifecycle, labeling, merge order, silence warning and audio deletion; coverage gate passes
