# 23: Pick the transcription model and re-transcribe a Meeting

**What to build:** the User picks the Whisper model used for transcription in Settings (among the models present in the app data folder, with size, memory and speed shown from the evals), and can re-transcribe a ready Meeting from its kept audio with the current model, Vocabulary and Speaker separation, replacing its Final Transcript and offering to regenerate the Summary.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Settings lists the installed models (and which one is missing for a download command), persists the choice, and the sidecar restarts with it on next use
- [x] "Re-transcribe" in the Meeting detail is available only when the Meeting's audio is kept; runs through the existing stages and replaces Segments, Speakers' renames that no longer apply are dropped, and the Summary is marked stale with the regenerate notice
- [x] Re-transcribing a Meeting whose audio was deleted is refused with a clear message
- [x] Engine tests through the public interface (fake whisper-server asserts the model used); renderer tests with Testing Library

## Answer

Done on `feat/23-model-choice-retranscribe`. Settings lists a `whisperModels` catalog (`src/shared/models.json`: turbo q5_0 default, turbo f16, small) with size, memory, speed and WER from the evals; missing models can't be picked and show their download command (`setup:models -- --whisper <file>`); `listTranscriptionModels`/`downloadCommand` exported for ticket 25. The model is read before each request: a change sends new work to a new whisper-server and the old one stops after its current request. "Transcribe again…" (with confirmation) only for a ready live Meeting with kept audio; otherwise refused with a clear message. Transcription runs in memory and saves in one transaction, so a failure, close or crash leaves the Meeting as it was. Renames follow the same-Channel stretch they overlap most; names whose voice is gone are dropped. The Summary isn't regenerated: marked stale, evidence links moved to the new Segments, regenerate notice shown. Left: imported Meetings can't be re-transcribed; auto-export isn't rerun after re-transcription.
