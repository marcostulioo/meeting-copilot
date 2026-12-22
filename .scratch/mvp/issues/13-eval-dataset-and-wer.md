# 13: Eval dataset and WER

**What to build:** an on-demand eval harness, separate from the test suite, that drives the engine's file import against a synthetic dataset and measures transcription WER (and latency), with results versioned in the repo. The dataset already carries the ground truth later evals need (Decisions, Action Items, Speaker turns). Summary evals and the default model choice are ticket 20; diarization DER is ticket 14.

**Blocked by:** 02 (Import an audio file and see its Final Transcript).

**Status:** ready-for-agent

- [ ] Synthetic dataset: scripted meetings in Portuguese (with some English) with known Decisions, Action Items and Speaker turns, voiced with a distinct TTS voice per participant; plus a small public Portuguese speech set for WER; no real meetings
- [ ] One command runs the WER eval and writes results (per Whisper model: WER, real-time factor)
- [ ] Ground-truth format for Decisions, Action Items and Speaker turns documented for tickets 14 and 20
- [ ] Evals excluded from the default test run
