# 33: Ask sends only relevant Segments

**What to build:** when a Question has nothing to do with the User's Meetings, no transcript text leaves the Mac and the Answer says it found nothing. Today word matches have no minimum score, so 5 of the 6 off-topic Questions in `eval:ask` still send passages to the provider, and refusing relies on the prompt and the Citation check.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] A relevance gate on retrieval decided on the eval (e.g. a minimum meaning similarity for every sent Segment, word hits only when they also pass a meaning floor or a BM25 floor), with the threshold picked on the free part of `eval:ask`
- [ ] Measured before/after: on-topic hit rate stays at 21/21 (or the drop is justified), off-topic Questions that send nothing go from 1/6 to 6/6 or close, Segments and tokens sent per Question
- [ ] Shared error messages say "provider" rather than "summary provider" where they now cover Answers too; duplicated helpers from ticket 28 merged
- [ ] Engine tests through the public interface; resource budget unchanged
