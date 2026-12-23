# 11: Vocabulary, audio retention and shortcut settings

**What to build:** in Settings the User registers a Vocabulary of names and terms that transcription spells correctly, chooses to keep audio instead of deleting it after the Final Transcript, and changes the global shortcut.

**Blocked by:** 18 (Record a live Meeting from the menu bar), 10 (Settings: providers, API key and summary language).

**Status:** done

- [x] Vocabulary stored and passed to `whisper-server` as the initial prompt for provisional and final passes
- [x] Audio retention setting: when on, audio is kept and the Meeting is marked as having audio
- [x] Global shortcut configurable, with conflict feedback
- [x] Engine tests assert the Vocabulary reaches transcription and retention keeps or deletes audio

## Answer

Done on `feat/11-vocabulary-retention-shortcut`. Vocabulary goes as whisper-server's `prompt` with `carry_initial_prompt=true` on every request (imports, Provisional Transcript chunks, both Channels of the Final Transcript); only the first whole terms fitting 223 UTF-8 bytes are sent (whisper.cpp keeps 223 tokens and silently drops the first ones), and Settings names the first term left out. `npm run eval:vocabulary` on a rare-name meeting: small 24.6% → 6.4% WER, term recall 10% → 85%; turbo q5_0 WER unchanged at 10.3%, recall 46% → 56% (regressions on "Grafana Tempo", "Nubrasil"); without carry, late-meeting terms gained nothing. Audio retention: delete right away (default), keep N days, or keep until the Meeting is deleted; enforced at startup, hourly and on Setting change; only ready Meetings' kept audio is deletable, so interrupted/failed recordings keep theirs. Shortcut configurable (⌥⌘R default): registered before saving; if refused, the old one stays and Settings says why; paused while Settings listens. Follow-ups in ticket 22.
