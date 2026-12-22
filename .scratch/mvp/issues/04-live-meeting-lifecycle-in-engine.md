# 04: Live Meeting lifecycle in the engine

**What to build:** the engine side of a live Meeting, independent of how audio is captured. The engine starts a live Meeting, accepts 16 kHz mono PCM frames per Channel (microphone and system audio), writes each Channel's audio to disk incrementally while recording, and on stop produces the Final Transcript per Channel with Segments labeled "Me" (microphone) and "Others" (system audio), merged in time order, then deletes the audio. Stage events reflect each step; a Channel that delivers only silence for a few seconds raises a warning event. Re-sliced from the original ticket 04 so it doesn't wait for the capture check (01) or the Summary (03); the capture and menu bar half is ticket 18.

**Blocked by:** 02 (Import an audio file and see its Final Transcript).

**Status:** done

- [x] Engine commands to start a live Meeting, append PCM frames for a Channel, and stop; Meeting source "live"
- [x] Per-Channel audio written to disk incrementally (valid audio file even if the process dies mid-Meeting, so ticket 07 can recover it)
- [x] On stop: Final Transcript per Channel via the whisper sidecar (turbo q5_0 default), Segments labeled "Me"/"Others", merged by start time; stage events; audio deleted afterwards (retention setting arrives in 11)
- [x] Channel-silent warning event when a Channel delivers only zeros for a few seconds while recording
- [x] History window shows live Meetings like imported ones, with Speaker labels on Segments
- [x] Engine tests append PCM fixtures per Channel and cover lifecycle, labeling, merge order, silence warning and audio deletion; coverage gate passes

## Answer

Done on `feat/04-live-meeting-lifecycle`. Engine: `startMeeting()` (one live Meeting at a time), `appendAudio(id, channel, Int16Array)` (synchronous; samples on disk when it returns), `stopMeeting(id)`; new stage `recording`; event `channel-silent {meetingId, channel}` after 5 s of zeros or 5 s lag behind the other Channel (once per stretch, re-arms on sound). Audio: `<data>/audio/<id>.<channel>.wav`, samples appended and WAV size fields patched after every frame (synchronous), so the file is always a valid WAV (no fsync: power loss may lose unflushed data). On stop: each Channel transcribed in turn, Segments "Me"/"Others" merged by start (mic first on ties; a Channel starting >1 s late is padded), audio deleted after the Final Transcript is stored, then Summary, title, auto-export. Open: interrupted Meetings stay `recording` and failed live transcriptions keep audio with no way to finish (07); both Channels going quiet at once raises no warning (18); mid-recording gaps not filled; ticket 19 must move audio deletion after diarization.
