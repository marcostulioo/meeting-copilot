# 05: Live Provisional Transcript window

**What to build:** while a Meeting is recording, a small always-on-top floating window shows the Provisional Transcript as it is produced, each Segment labeled "Me" or "Others", with a stop button. Closing the window doesn't stop the Meeting; it can be reopened from the menu bar. The Final Transcript replaces the provisional Segments after stop.

**Blocked by:** 04 (Live Meeting lifecycle in the engine). The floating window opens when a live Meeting starts, whatever starts it; ticket 18 (in progress in parallel) adds the menu bar entry to reopen it.

**Status:** done

- [x] Engine transcribes each Channel in short VAD-bounded chunks during recording and emits Provisional Transcript Segment events (model and chunk size per ticket 01's verdict)
- [x] Floating window shows them live, auto-scrolls, is movable, stays on top, and is destroyed when closed without stopping the Meeting
- [x] Words split between live chunks are joined with the same rule as ticket 21 (`toSegments`)
- [x] Final Transcript replaces provisional Segments after stop
- [x] Engine tests assert provisional events per Channel and their replacement by final Segments

## Answer

Done on `feat/05-provisional-transcript`. Each Channel is chunked by an energy check with an adaptive noise floor (cut from 3 s at a 500 ms pause, from 5 s at a 200 ms pause, forced at 10 s; chunks with < 300 ms of sound never sent). Backpressure: one request in flight, oldest chunk first across Channels; a Channel's waiting chunks merge into one request of up to 30 s; oldest dropped past 30 s waiting per Channel; on stop, waiting chunks dropped and an in-flight answer ignored. Latency (turbo q5_0, warm, ~5.7 s chunks): ~2.25 s median for one Channel, ~2.3 s / 4.5 s for two. Provisional Segments are stored as `kind='provisional'`; search, `getMeeting`, export, Summary and Speakers read only final, and saving the Final Transcript deletes them in the same transaction. Floating window opens on `recording` from an engine subscription in main: always on top, non-focusing, draggable, follows the latest Segment, closes when the Meeting stops or is deleted. Tray entry "Show Provisional Transcript" while recording (`showProvisionalTranscriptWindow()`); the window's stop button uses `recorder.stopMeeting(id)` (never starts a Meeting); the window is ignored by the dock logic. Word join across chunks rarely fires with a real model (Whisper usually starts the second half with a space). No User Notes field yet (ticket 06).
