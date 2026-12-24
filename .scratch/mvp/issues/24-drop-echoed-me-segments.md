# 24: Drop "Me" Segments that echo the system audio

**What to build:** when the User takes a call on speakers instead of headphones, the microphone picks up the other participants and the transcript repeats their words as "Me". The app detects these echoed "Me" Segments (overlapping in time with an "Others" Segment that says the same thing) and drops them from the Final Transcript, and keeps them out of the Provisional Transcript where feasible, without dropping real overlapping speech by the User.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Detection rule decided and justified (e.g. time overlap plus text similarity, possibly a signal-level check), with a threshold chosen on a measured fixture
- [x] Fixture: synthetic meetings where the system audio is mixed into the microphone Channel attenuated and delayed (speaker echo), plus cases where the User really talks over others
- [x] Measured before/after: echoed Segments removed, real "Me" speech kept (report counts and WER of "Me")
- [x] Applied to Final Transcript (imports with two Channels and live Meetings) and, if cheap, to Provisional Segments
- [x] A Setting to turn it off; engine tests through the public interface

## Answer

Done on `feat/24-echo-suppression` (`src/engine/echo.ts`). Rule: a "Me" Segment with ≥ 3 words is dropped as echo when overlapping "Others" Segments say ≥ 85% of its words in order (longest common run, accents/punctuation ignored), within an "Others" stretch ≤ 2× its length; a "Me" Segment with no overlapping "Others" is never dropped. Threshold from the eval grid (the most call-like real Segment scored 0.80). On 8 meetings with 29 real overlaps: headphones 0 dropped; speakers at −25/−20/−15 dB dropped 47/94, 108/166, 135/185 echo Segments and 0 real ones; noisy room 8/13; "Me" WER 67–123% → 29–34%. Applied to the Final Transcript (re-transcription included) and Provisional Segments; not imports (no Channels). Setting `removeEcho`, on by default, checkbox in Settings. Risks: synthetic voices and simulated room; about a third of echo stays (misheard or mixed User+echo).
