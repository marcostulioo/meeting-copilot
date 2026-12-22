# 20: Summary evals and default model

**What to build:** extend the eval harness from ticket 13 to measure Summary quality on the synthetic dataset (Decision and Action Item precision/recall, evidence-link validity, cost, latency) for 2–3 open-weight models on OpenRouter, pick the default summary model from the results, and version the comparison for the README. (Second half of the original ticket 13.)

**Blocked by:** 03 (Summary with evidence for a Meeting), 13 (Eval dataset and WER).

**Status:** ready-for-agent

- [ ] Summary metrics per model against the dataset's known Decisions and Action Items
- [ ] Default summary model set from the results, with the comparison summarized for the README
- [ ] Runs on demand with the User's OpenRouter key; excluded from the default test run
