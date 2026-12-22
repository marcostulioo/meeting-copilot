# 19: Speaker separation on live Meetings

**What to build:** apply the Speaker separation from ticket 12 to the system-audio Channel of live Meetings, so the other side of a call is labeled "Speaker 1", "Speaker 2"… while the microphone stays "Me", falling back to "Others" when separation fails or is unreliable.

**Blocked by:** 04 (Live Meeting lifecycle in the engine), 12 (Speaker separation and renaming).

**Status:** ready-for-agent

- [ ] Diarization runs on the system-audio Channel only, after the Final Transcript
- [ ] "Me" Segments untouched; fallback to "Others" on failure or time budget
- [ ] Engine tests with a live Meeting fixture (two voices on the system Channel); coverage gate passes
