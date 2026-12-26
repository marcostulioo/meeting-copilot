# 34: Ask fails closed when the relevance gate can't run

**What to build:** when search by meaning can't run (a Meeting in progress or just finished and whisper-server still up, the embedding model missing, the 5 s timeout), a Question sends nothing instead of unchecked word hits, and the Ask pane says why and when it will work again (e.g. "Questions work again once this Meeting is processed").

**Blocked by:** None (can start immediately).

**Status:** done

- [x] No transcript text leaves the Mac for a Question unless every sent Segment passed the relevance gate
- [x] A clear, specific message per reason (Meeting in progress, processing, model missing, timed out), with a retry once the cause clears
- [x] Engine tests through the public interface for each reason; renderer test for the message; resource budget unchanged

## Answer

Done on `fix/34-ask-fails-closed`. When search by meaning can't run, a Question sends nothing and returns `{kind:'unavailable', reason}`; the Ask pane says why and when it works again: `meeting-in-progress` ("once it is processed"), `processing` ("once it is ready"), `indexing` (a recent Meeting still has no vectors after the wait: "try again in a moment", replacing a misleading "not found"), `timed-out` and `failed` ("try again"), `model-missing` (download it in setup and reopen the app; no retry, since the model is checked at startup). Every reason but `model-missing` has **Try again** (same Question, same Folder). Search unchanged. Whisper idle: a Question stops the idle whisper-server at once, then starts the embedding process, so both models are never in memory together and the User doesn't wait up to 3 min after a Meeting; the cost is reloading Whisper if transcription comes back within those minutes; the Question then waits up to 5 s for the fresh Meeting's vectors.
