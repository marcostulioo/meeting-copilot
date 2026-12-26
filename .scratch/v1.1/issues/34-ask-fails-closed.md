# 34: Ask fails closed when the relevance gate can't run

**What to build:** when search by meaning can't run (a Meeting in progress or just finished and whisper-server still up, the embedding model missing, the 5 s timeout), a Question sends nothing instead of unchecked word hits, and the Ask pane says why and when it will work again (e.g. "Questions work again once this Meeting is processed").

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] No transcript text leaves the Mac for a Question unless every sent Segment passed the relevance gate
- [ ] A clear, specific message per reason (Meeting in progress, processing, model missing, timed out), with a retry once the cause clears
- [ ] Engine tests through the public interface for each reason; renderer test for the message; resource budget unchanged
