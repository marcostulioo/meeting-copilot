# 33: Ask sends only relevant Segments

**What to build:** when a Question has nothing to do with the User's Meetings, no transcript text leaves the Mac and the Answer says it found nothing. Today word matches have no minimum score, so 5 of the 6 off-topic Questions in `eval:ask` still send passages to the provider, and refusing relies on the prompt and the Citation check.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] A relevance gate on retrieval decided on the eval (e.g. a minimum meaning similarity for every sent Segment, word hits only when they also pass a meaning floor or a BM25 floor), with the threshold picked on the free part of `eval:ask`
- [x] Measured before/after: on-topic hit rate stays at 21/21 (or the drop is justified), off-topic Questions that send nothing go from 1/6 to 6/6 or close, Segments and tokens sent per Question
- [x] Shared error messages say "provider" rather than "summary provider" where they now cover Answers too; duplicated helpers from ticket 28 merged
- [x] Engine tests through the public interface; resource budget unchanged

## Answer

Done on `fix/33-ask-relevance-gate` (`questionHits` in `src/engine/semantic-search.ts`). A Segment sharing a word with the Question is sent only if its similarity is also ≥ 0.86 (search's floor); a meaning-only Segment needs ≥ 0.875 (`questionMinSimilarity` in `models.json`). No single floor works: the hardest on-topic (0.869) and off-topic (0.874) cases overlap; 0.875/0.86 kept on-topic hits stable. Held-out set added before tuning: 6 on-topic, 8 off-topic (6 close to a meeting's topic). Free part of `eval:ask`: on-topic 27/27 → 27/27; original off-topic sending nothing 1/6 → 5/6; held-out off-topic 0/8 → 2/8; Segments per Question 20.8 → 12.8; prompt tokens ~1,170 → ~950. Search keeps 0.86 (0.875 would drop recall@10 from 38 to 32 of 42). Error messages now say "provider"; duplicated helpers merged. Also fixed here: a flaky re-transcription race (two requests at once: the first asked now wins, claimed before the audio read). Remaining → ticket 34: when search by meaning can't run, word hits still go out unchecked; near-topic Questions still send ~20 Segments.
