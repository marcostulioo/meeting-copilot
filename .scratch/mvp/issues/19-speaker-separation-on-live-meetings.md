# 19: Speaker separation on live Meetings

**What to build:** apply the Speaker separation from ticket 12 to the system-audio Channel of live Meetings, so the other side of a call is labeled "Speaker 1", "Speaker 2"… while the microphone stays "Me", falling back to "Others" when separation fails or is unreliable.

**Blocked by:** 04 (Live Meeting lifecycle in the engine), 12 (Speaker separation and renaming).

**Status:** done

- [x] Diarization runs on the system-audio Channel only, after the Final Transcript
- [x] "Me" Segments untouched; fallback to "Others" on failure or time budget
- [x] Engine tests with a live Meeting fixture (two voices on the system Channel); coverage gate passes

## Answer

Done on `feat/19-live-speaker-separation`. Live Meetings: `transcribing → separating-speakers → summarizing → ready`; separation reuses 12's `separateSpeakers`/`Diarizer` with a `channel` filter, on the system-audio WAV only, skipped when that Channel has no Segments; "Me" never relabeled. System Segments are stored as "Others", then relabeled "Speaker 1…N" (numbered over the system audio) only where a voice covers them reliably; failure, crash, timeout, missing models or <30% coverage keep "Others". "Others" is renamable (one-on-one calls); "Me" is not. Audio is deleted after separation (any outcome), before the Summary. Quit/close mid-separation leaves the Meeting `interrupted` with its audio; `finishMeeting` resumes at separation without re-transcribing; startup marks `separating-speakers` Meetings interrupted only if the system WAV still exists. Open: a partial separation plus renaming "Others" can put one name on several voices (README notes it).
