# 11: Vocabulary, audio retention and shortcut settings

**What to build:** in Settings the User registers a Vocabulary of names and terms that transcription spells correctly, chooses to keep audio instead of deleting it after the Final Transcript, and changes the global shortcut.

**Blocked by:** 04 (Record a live Meeting from the menu bar), 10 (Settings: providers, API key and summary language).

**Status:** ready-for-agent

- [ ] Vocabulary stored and passed to `whisper-server` as the initial prompt for provisional and final passes
- [ ] Audio retention setting: when on, audio is kept and the Meeting is marked as having audio
- [ ] Global shortcut configurable, with conflict feedback
- [ ] Engine tests assert the Vocabulary reaches transcription and retention keeps or deletes audio
