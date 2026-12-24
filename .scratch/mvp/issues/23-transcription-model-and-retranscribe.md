# 23: Pick the transcription model and re-transcribe a Meeting

**What to build:** the User picks the Whisper model used for transcription in Settings (among the models present in the app data folder, with size, memory and speed shown from the evals), and can re-transcribe a ready Meeting from its kept audio with the current model, Vocabulary and Speaker separation, replacing its Final Transcript and offering to regenerate the Summary.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Settings lists the installed models (and which one is missing for a download command), persists the choice, and the sidecar restarts with it on next use
- [ ] "Re-transcribe" in the Meeting detail is available only when the Meeting's audio is kept; runs through the existing stages and replaces Segments, Speakers' renames that no longer apply are dropped, and the Summary is marked stale with the regenerate notice
- [ ] Re-transcribing a Meeting whose audio was deleted is refused with a clear message
- [ ] Engine tests through the public interface (fake whisper-server asserts the model used); renderer tests with Testing Library
