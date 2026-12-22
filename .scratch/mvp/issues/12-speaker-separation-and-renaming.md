# 12: Speaker separation and renaming

**What to build:** after the Final Transcript, the app tells the other voices apart: system-audio speech of live Meetings and the whole file of imported Meetings get "Speaker 1", "Speaker 2"… labels, falling back to "Others" (live) or no label (imported) when separation fails or is unreliable. The User renames Speakers per Meeting, and names appear in the transcript, the Summary and Action Item owners. Voice embeddings are discarded after processing (ADR 0004).

**Blocked by:** 03 (Summary with evidence for a Meeting), 04 (Record a live Meeting from the menu bar).

**Status:** ready-for-agent

- [ ] sherpa-onnx offline diarization (pyannote segmentation 3.0 + speaker embedding) runs in an Electron `utilityProcess` (child process in tests), after the Whisper sidecar is done; models fetched by the setup script
- [ ] Each Segment gets the Speaker of the diarization turn with the largest time overlap; fallback rules applied on failure or time budget
- [ ] New stage "separating Speakers" emitted between Final Transcript and Summary
- [ ] Rename Speaker per Meeting; Summary input and export use the names; regenerate reflects renames
- [ ] No embeddings persisted
- [ ] Engine tests with a multi-voice fixture cover labeling, fallback and renames
