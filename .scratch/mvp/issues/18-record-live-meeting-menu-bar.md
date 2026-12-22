# 18: Record a live Meeting from the menu bar

**What to build:** the User starts and stops a Meeting from a menu bar icon or a global shortcut; the app captures the microphone and system audio with Electron's loopback capture and feeds the engine's live Meeting (ticket 04). The icon shows recording state and elapsed time. On stop the full pipeline runs automatically (Final Transcript, Summary, title). Missing permissions and a silent Channel are surfaced to the User. (Second half of the original ticket 04.)

**Blocked by:** 01 (Prototype; system-audio check confirmed by the User), 03 (Summary with evidence for a Meeting), 04 (Live Meeting lifecycle in the engine).

**Status:** ready-for-agent

- [ ] Menu bar icon and global shortcut start/stop a Meeting; icon reflects recording state and elapsed time; idle app is menu bar only
- [ ] Hidden capture renderer: loopback grant with `video: request.frame` and the video track stopped; microphone via `getUserMedia`; AudioWorklet resamples each Channel to 16 kHz mono Int16; frames posted to main as copies (transferred ArrayBuffers arrive as `null` over `MessagePortMain`); both Channels opened in parallel, with a pending request flagged after a few seconds (see ticket 01's Answer)
- [ ] On stop the engine pipeline runs through Summary and title; stages visible in the history window
- [ ] Missing permission (track `ended`) and Channel-silent warnings shown to the User
- [ ] README documents permissions and that Ghostty/Terminal.app can't hold System Audio Recording when running from source
- [ ] Documented manual check for capture; coverage gate passes
