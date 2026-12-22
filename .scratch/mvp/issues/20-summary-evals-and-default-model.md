# 20: Summary evals and default model

**What to build:** extend the eval harness from ticket 13 to measure Summary quality on the synthetic dataset (Decision and Action Item precision/recall, evidence-link validity, cost, latency) for 2–3 open-weight models on OpenRouter, pick the default summary model from the results, and version the comparison for the README. (Second half of the original ticket 13.)

**Blocked by:** 03 (Summary with evidence for a Meeting), 13 (Eval dataset and WER).

**Status:** ready-for-human

- [x] Summary metrics per model against the dataset's known Decisions and Action Items
- [ ] Default summary model set from the results, with the comparison summarized for the README
- [x] Runs on demand with the User's OpenRouter key; excluded from the default test run

## Answer (harness done; real run pending the User)

Harness on `feat/20-summary-evals`; no OpenRouter calls made, default model unchanged. Metrics per model: Decision/Action Item precision, recall, F1 (pooled), Open Question recall, owner and due-date accuracy, evidence validity (cited Segment overlaps a ground-truth evidence turn), schema/provider failure rates, median/max latency, tokens, cost. Matching (`evals/lib/item-matching.ts`): no LLM judge; WER normalization + accent folding + stopwords dropped + 4-letter stems, Dice ≥ 0.4, greedy one-to-one; calibrated on 50 hand-reworded items; synonyms miss, so scores are lower bounds. Candidates: `deepseek/deepseek-v4.1-flash` (provisional default), `z-ai/glm-5.3-flash`, `google/gemma-4-31b-it`. Winner rule fixed before results: eligible if ≤10% failed Summaries, ≥80% valid evidence, median latency ≤30 s, ≤$0.01 per Summary; best mean of Decision F1 and Action Item F1, ties within 0.05 go to the fastest. **To finish:** the User runs `OPENROUTER_API_KEY=… npm run eval:summary -- --yes` (3 models × 8 meetings × 3 runs, estimated $0.04–$0.36), then the default model is set from `evals/results/summary.md`.
