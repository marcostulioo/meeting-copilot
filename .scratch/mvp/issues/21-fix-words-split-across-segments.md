# 21: Fix words split across Segments

**What to build:** when whisper-server ends a segment mid-word, the next segment starts without a leading space; the transcriber trims every Segment's text, so the word reads as two ("pipel" / "ino") in the transcript, search, Summary input and export, and costs WER (2.2 of 8.9 points on eval meeting 08). Join a word that continues across a segment boundary so the User sees whole words, without losing Segment timestamps.

**Blocked by:** 13 (Eval dataset and WER).

**Status:** done

- [x] A segment whose text doesn't start with whitespace is treated as a continuation of the previous one's last word (merge the fragment into the previous Segment or move it, keeping timestamps sensible); decide and justify
- [x] Engine tests through file import with the fake whisper-server returning split words; real-model behavior unchanged otherwise
- [x] `npm run eval:wer` rerun and results updated; meeting 08 WER improves
- [x] Coverage gate passes

## Answer

Done on `fix/21-words-split-across-segments`. In `toSegments` (shared by import and live per-Channel paths): a segment starting without whisper's leading space continues the previous word, so only the fragment up to the first whitespace moves back to the previous Segment; a fragment-only segment is dropped and the previous Segment's end extends over it. Whole-segment merging was rejected because it would chain Segments across Speaker changes and distort overlap-based separation. Never joined: first segment, across Channels, CJK/full-width punctuation, opening brackets/quotes; hyphenated words and chains handled. WER turbo q5_0: meetings 6.7% → 5.0%, FLEURS 7.0% → 3.7%, meeting 08 8.9% → 6.7%; no clip got worse on any model. Ticket 05 must apply the same rule to words split between live chunks (README notes it).
