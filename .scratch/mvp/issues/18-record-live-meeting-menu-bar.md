# 18: Record a live Meeting from the menu bar

**What to build:** the User starts and stops a Meeting from a menu bar icon or a global shortcut; the app captures the microphone and system audio with Electron's loopback capture and feeds the engine's live Meeting (ticket 04). The icon shows recording state and elapsed time. On stop the full pipeline runs automatically (Final Transcript, Summary, title). Missing permissions and a silent Channel are surfaced to the User. (Second half of the original ticket 04.)

**Blocked by:** 01 (Prototype; system-audio check confirmed by the User), 03 (Summary with evidence for a Meeting), 04 (Live Meeting lifecycle in the engine).

**Status:** done

- [x] Menu bar icon and global shortcut start/stop a Meeting; icon reflects recording state and elapsed time; idle app is menu bar only
- [x] Hidden capture renderer: loopback grant with `video: request.frame` and the video track stopped; microphone via `getUserMedia`; AudioWorklet resamples each Channel to 16 kHz mono Int16; frames posted to main as copies (transferred ArrayBuffers arrive as `null` over `MessagePortMain`); both Channels opened in parallel, with a pending request flagged after a few seconds (see ticket 01's Answer)
- [x] On stop the engine pipeline runs through Summary and title; stages visible in the history window
- [x] Missing permission (track `ended`) and Channel-silent warnings shown to the User
- [x] README documents permissions and that Ghostty/Terminal.app can't hold System Audio Recording when running from source
- [x] Documented manual check for capture; coverage gate passes

## Answer

Done on `feat/18-menu-bar-live-capture`. Tray: template record icon idle, red dot + elapsed time while recording; menu Start/Stop Meeting, Open History, Settings…, Quit; global shortcut ⌥⌘R. Idle = menu bar only; the dock icon shows only while the history or Settings window is open (so Cmd-Tab reaches it). Hidden capture window per recording, in its own session, destroyed on stop; follows every ticket-01 pitfall. Decision logic in `src/recorder/` (state machine, warnings, tray view; 90/80 coverage threshold) and `src/renderer/src/capture/` (session, 16 kHz framer); `src/main/` stays thin. Warnings (menu + notification): permission pending, permission refused, track ended, capture failed, microphone silent, both Channels silent; silent system audio is menu-only. Verified end to end with `npm run check:capture` (built app via LaunchServices, throwaway data folder, `say -v Luciana` clip via `afplay`): both Channels opened, the Meeting reached ready, system-audio Segments matched the clip; Summary failed without a key as expected. Run from source: `npm run start:mac` (LaunchServices from a `$TMPDIR` copy) or VS Code's terminal; `MEETING_COPILOT_DATA_DIR` for a separate data folder. Left out: README menu bar screenshot (ticket 16), permission guidance in Settings, echo duplicating "Me" Segments with speakers instead of headphones. Ticket 05 must add the tray "reopen live transcript" entry and call `recorder.toggle()` from its stop button.
