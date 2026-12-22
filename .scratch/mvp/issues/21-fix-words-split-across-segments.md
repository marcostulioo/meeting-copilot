# 21: Fix words split across Segments

**What to build:** when whisper-server ends a segment mid-word, the next segment starts without a leading space; the transcriber trims every Segment's text, so the word reads as two ("pipel" / "ino") in the transcript, search, Summary input and export, and costs WER (2.2 of 8.9 points on eval meeting 08). Join a word that continues across a segment boundary so the User sees whole words, without losing Segment timestamps.

**Blocked by:** 13 (Eval dataset and WER).

**Status:** ready-for-agent

- [ ] A segment whose text doesn't start with whitespace is treated as a continuation of the previous one's last word (merge the fragment into the previous Segment or move it, keeping timestamps sensible); decide and justify
- [ ] Engine tests through file import with the fake whisper-server returning split words; real-model behavior unchanged otherwise
- [ ] `npm run eval:wer` rerun and results updated; meeting 08 WER improves
- [ ] Coverage gate passes
