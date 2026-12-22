# 07: Recover interrupted Meetings

**What to build:** if the app crashes or the Mac shuts down during a Meeting, the next launch shows the interrupted Meeting and lets the User finish it (Final Transcript, Summary, title from the audio saved so far) or discard it.

**Blocked by:** 04 (Live Meeting lifecycle in the engine).

**Status:** done

- [x] Engine lists Meetings left in the recording stage as interrupted on startup
- [x] Finishing runs the normal post-stop pipeline on the saved audio; discarding deletes the Meeting and its audio
- [x] History window shows an interrupted-Meetings banner with both actions
- [x] Engine test: record part of a Meeting, discard the engine without stopping, start a new engine on the same data folder, find and finish the interrupted Meeting

## Answer

Done on `feat/07-recover-interrupted`. New stage `interrupted` (with `failureReason` and duration from the WAV headers); `finishMeeting(id)` runs the post-stop pipeline on the saved WAVs (all-zero Channel skipped); discard reuses `deleteMeeting`. History window banner with Finish / Discard… and a Finish Meeting button on the Meeting. Main process takes a single-instance lock (recovery is only safe with one app on the data folder). Startup repair: live Meeting without Final Transcript → `interrupted`; Final Transcript already stored → `ready` with "Summary failed" (retry works); import caught mid-transcription → `failed` ("Import the file again"); leftover audio removed, cleanup errors logged. `finishMeeting` also retries a failed live Meeting ("Try again"); a clean quit mid-transcription leaves a live Meeting `interrupted`. `close()` now kills a still-loading whisper-server at once (was up to 60 s). Open: a failed live Meeting with no audio finishes as an empty `ready` Meeting; "shows a Meeting being recorded" renderer test timed out once under load.
