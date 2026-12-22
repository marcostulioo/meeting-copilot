# 14: Eval: diarization DER and threshold tuning

**What to build:** extend the eval harness to measure diarization error rate on the multi-voice synthetic meetings and tune the clustering threshold used by Speaker separation.

**Blocked by:** 12 (Speaker separation and renaming), 13 (Evals: WER and Summary quality, pick the default model).

**Status:** ready-for-agent

- [ ] DER computed against the dataset's known Speaker turns
- [ ] Threshold sweep with the chosen value applied as the default
- [ ] Results versioned and summarized for the README
