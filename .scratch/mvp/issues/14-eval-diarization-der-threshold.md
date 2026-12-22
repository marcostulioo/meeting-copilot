# 14: Eval: diarization DER and threshold tuning

**What to build:** extend the eval harness to measure diarization error rate on the multi-voice synthetic meetings and tune the clustering threshold used by Speaker separation.

**Blocked by:** 12 (Speaker separation and renaming), 13 (Eval dataset and WER).

**Status:** done

- [x] DER computed against the dataset's known Speaker turns
- [x] Threshold sweep with the chosen value applied as the default
- [x] Results versioned and summarized for the README

## Answer

Done on `feat/14-eval-der`. `npm run eval:der` (~10 min; `EVAL_THRESHOLDS=` to pick values), 250 ms collar, results in `evals/results/der.{json,md}`. Sweep over 8 meetings: 0.25 → 23.9% DER, 0.30 → 12.4%, **0.35 → 6.9%** (5/8 exact Speaker count, 92.9% Segments right), 0.40 → 11.2%, 0.50 (old default) → 9.2%, 0.70 → 24.9%, 0.80 → 42.4%. **Default now 0.35**: lowest DER and every remaining error is a Speaker split in two (fixable by giving both the same name), while ≥0.40 merges two people into one (not fixable by renaming) — measured by the added "DER after merges" (2.2% at 0.35 vs 9.3% at 0.40). Coverage fallback never fired. End to end through import at 0.35: 292/312 Segments (93.6%) right; separation isn't fully deterministic run to run. Risks: 8 of 9 voices from one synthesizer, no overlap/noise; 0.35 sits next to the merge point.
