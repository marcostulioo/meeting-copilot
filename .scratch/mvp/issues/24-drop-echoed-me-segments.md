# 24: Drop "Me" Segments that echo the system audio

**What to build:** when the User takes a call on speakers instead of headphones, the microphone picks up the other participants and the transcript repeats their words as "Me". The app detects these echoed "Me" Segments (overlapping in time with an "Others" Segment that says the same thing) and drops them from the Final Transcript, and keeps them out of the Provisional Transcript where feasible, without dropping real overlapping speech by the User.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Detection rule decided and justified (e.g. time overlap plus text similarity, possibly a signal-level check), with a threshold chosen on a measured fixture
- [ ] Fixture: synthetic meetings where the system audio is mixed into the microphone Channel attenuated and delayed (speaker echo), plus cases where the User really talks over others
- [ ] Measured before/after: echoed Segments removed, real "Me" speech kept (report counts and WER of "Me")
- [ ] Applied to Final Transcript (imports with two Channels and live Meetings) and, if cheap, to Provisional Segments
- [ ] A Setting to turn it off; engine tests through the public interface
