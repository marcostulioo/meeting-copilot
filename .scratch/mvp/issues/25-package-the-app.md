# 25: Package the app as a macOS .app and .dmg

**What to build:** `npm run package` builds an arm64 `Meeting Copilot.app` (and a `.dmg`), ad-hoc signed, that the User installs in /Applications and uses every day without a terminal: its own icon and name in the macOS permission prompts, menu-bar-only when idle, Microphone and System Audio Recording usage descriptions, and a first-run path when whisper.cpp or the models are missing.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Packaging tool chosen and justified (e.g. electron-builder or Electron Forge); native deps (`sherpa-onnx-node`) and resources included; unused Electron locales dropped to keep size down; size reported
- [ ] Info.plist: app name and bundle id, `NSMicrophoneUsageDescription`, `NSAudioCaptureUsageDescription`, menu bar behaviour kept (dock only while a window is open)
- [ ] First run without whisper-server or models: a clear window explaining `brew install whisper.cpp` and offering to download the models (reuse the setup script's manifest and checksums) with progress
- [ ] Data folder and grants stay the same across app updates (same bundle id); README "Install" section; signed/notarized distribution stays out of scope (documented)
- [ ] Launched from /Applications in a manual check: menu bar ready, import works; capture permission prompts show "Meeting Copilot"
