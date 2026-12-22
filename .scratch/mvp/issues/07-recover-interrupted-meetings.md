# 07: Recover interrupted Meetings

**What to build:** if the app crashes or the Mac shuts down during a Meeting, the next launch shows the interrupted Meeting and lets the User finish it (Final Transcript, Summary, title from the audio saved so far) or discard it.

**Blocked by:** 04 (Record a live Meeting from the menu bar).

**Status:** ready-for-agent

- [ ] Engine lists Meetings left in the recording stage as interrupted on startup
- [ ] Finishing runs the normal post-stop pipeline on the saved audio; discarding deletes the Meeting and its audio
- [ ] History window shows an interrupted-Meetings banner with both actions
- [ ] Engine test: record part of a Meeting, discard the engine without stopping, start a new engine on the same data folder, find and finish the interrupted Meeting
