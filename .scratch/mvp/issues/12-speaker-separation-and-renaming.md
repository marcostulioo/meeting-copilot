# 12: Speaker separation and renaming (imported Meetings)

**What to build:** after the Final Transcript of an imported Meeting, the app tells the voices apart: Segments get "Speaker 1", "Speaker 2"… labels, falling back to no label when separation fails or is unreliable. Live Meetings get the same treatment on their system-audio Channel in ticket 19. The User renames Speakers per Meeting, and names appear in the transcript, the Summary and Action Item owners. Voice embeddings are discarded after processing (ADR 0004).

**Blocked by:** 02 (Import an audio file and see its Final Transcript). Ticket 03 is in progress: once it lands, renames must also reach the Summary input (rebase onto main before finishing).

**Status:** ready-for-agent

- [ ] sherpa-onnx offline diarization (pyannote segmentation 3.0 + speaker embedding) runs in an Electron `utilityProcess` (child process in tests), after the Whisper sidecar is done; models fetched by the setup script
- [ ] Each Segment gets the Speaker of the diarization turn with the largest time overlap; fallback rules applied on failure or time budget
- [ ] New stage "separating Speakers" emitted between Final Transcript and Summary
- [ ] Rename Speaker per Meeting; Summary input and export use the names; regenerate reflects renames
- [ ] No embeddings persisted
- [ ] Engine tests with a multi-voice fixture cover labeling, fallback and renames
