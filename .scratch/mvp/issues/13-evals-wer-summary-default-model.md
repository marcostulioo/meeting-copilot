# 13: Evals: WER and Summary quality, pick the default model

**What to build:** an on-demand eval harness, separate from the test suite, that drives the engine's file import against a synthetic dataset and measures transcription WER, Summary quality (Decision and Action Item precision/recall, evidence-link validity) and cost, comparing 2–3 open-weight models on OpenRouter. The winner becomes the default summary model, and results are versioned in the repo.

**Blocked by:** 03 (Summary with evidence for a Meeting).

**Status:** ready-for-agent

- [ ] Synthetic dataset: scripted meetings in Portuguese (with some English) with known Decisions, Action Items and Speaker turns, voiced with a distinct TTS voice per participant; plus a small public Portuguese speech set for WER; no real meetings
- [ ] One command runs the evals and writes results (per model: WER, precision, recall, evidence validity, cost, latency)
- [ ] Default summary model set from the results, with the comparison summarized for the README
- [ ] Evals excluded from the default test run
