# 12: Speaker separation and renaming (imported Meetings)

**What to build:** after the Final Transcript of an imported Meeting, the app tells the voices apart: Segments get "Speaker 1", "Speaker 2"… labels, falling back to no label when separation fails or is unreliable. Live Meetings get the same treatment on their system-audio Channel in ticket 19. The User renames Speakers per Meeting, and names appear in the transcript, the Summary and Action Item owners. Voice embeddings are discarded after processing (ADR 0004).

**Blocked by:** 02 (Import an audio file and see its Final Transcript). Ticket 03 is in progress: once it lands, renames must also reach the Summary input (rebase onto main before finishing).

**Status:** done

- [x] sherpa-onnx offline diarization (pyannote segmentation 3.0 + speaker embedding) runs in an Electron `utilityProcess` (child process in tests), after the Whisper sidecar is done; models fetched by the setup script
- [x] Each Segment gets the Speaker of the diarization turn with the largest time overlap; fallback rules applied on failure or time budget
- [x] New stage "separating Speakers" emitted between Final Transcript and Summary
- [x] Rename Speaker per Meeting; Summary input and export use the names; regenerate reflects renames
- [x] No embeddings persisted
- [x] Engine tests with a multi-voice fixture cover labeling, fallback and renames

## Answer

Done on `feat/12-speaker-separation`. Imported Meetings: `transcribing → separating-speakers → summarizing → ready`. sherpa-onnx-node 2.0.4 in a fresh process per job (`utilityProcess` in the app, child process in tests), one job at a time, killed after answering, on `close()` or on Meeting delete, so embeddings never outlive it (ADR 0004). Models: pyannote segmentation 3.0 + 3D-Speaker CAM++ (only one of CAM++/WeSpeaker ResNet34/TitaNet small/ERes2Net that separated two similar female voices; ~2× faster). Threshold 0.5 provisional (ticket 14). Segment gets the Speaker with most total overlap, "Speaker N" by first appearance; <30% coverage → no label; failure/crash/timeout (30 s + audio/4)/missing models → unlabeled, Summary still runs. `renameSpeaker(id, label, name)`: names reach transcript, export and Summary prompt; blank restores label; same name merges. Migration `speaker_names`. 26 s fixture: 1.5–4.8 s, ~225–260 MB peak. Open: whisper sidecar may still be up during separation (+~230 MB, measure in 15); ticket 19 handles live system audio.
