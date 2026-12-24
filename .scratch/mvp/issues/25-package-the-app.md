# 25: Package the app as a macOS .app and .dmg

**What to build:** `npm run package` builds an arm64 `Meeting Copilot.app` (and a `.dmg`), ad-hoc signed, that the User installs in /Applications and uses every day without a terminal: its own icon and name in the macOS permission prompts, menu-bar-only when idle, Microphone and System Audio Recording usage descriptions, and a first-run path when whisper.cpp or the models are missing.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Packaging tool chosen and justified (e.g. electron-builder or Electron Forge); native deps (`sherpa-onnx-node`) and resources included; unused Electron locales dropped to keep size down; size reported
- [x] Info.plist: app name and bundle id, `NSMicrophoneUsageDescription`, `NSAudioCaptureUsageDescription`, menu bar behaviour kept (dock only while a window is open)
- [x] First run without whisper-server or models: a clear window explaining `brew install whisper.cpp` and offering to download the models (reuse the setup script's manifest and checksums) with progress
- [x] Data folder and grants stay the same across app updates (same bundle id); README "Install" section; signed/notarized distribution stays out of scope (documented)
- [x] Launched (from `dist/`) in a manual check: menu bar ready, import works
- [ ] The User installs from the .dmg and confirms capture permission prompts show "Meeting Copilot"

## Answer

Done on `build/25-package-app`. electron-builder 26.18 (`electron-builder.yml`) packages the electron-vite output as is (Forge would want its own Vite build). `npm run package` → arm64 `.app` (286 MB) and `.dmg` (128 MB) in `dist/`; bundle id `io.github.marcostulioo.meetingcopilot`, own icon, `LSUIElement`, both usage descriptions, only `en`/`pt_BR` locales, sherpa-onnx unpacked from the asar. Ad-hoc signed by default; since an ad-hoc identity changes every build (macOS re-asks permissions after each update), optional `npm run make:signing-identity` creates a self-signed certificate and an `afterSign` hook re-signs with it so grants survive updates (without it: `tccutil reset All <bundle id>` after an update). First run: a setup window while whisper-server or the picked model is missing (`brew install whisper.cpp` + Check again; model downloads with progress, size and SHA-256 verified; logic in `src/setup/`, shared with the setup script; checksums for every catalog model). Verified by running the built executable from `dist/` on a throwaway data folder: menu bar ready, dock only with a window open, imported meeting ready with 2 Speakers (sherpa-onnx loads packaged), certificate-signed build launches. Pending: the User's install + capture prompt check. Risks: first SIGTERM ignored (menu Quit untested); CI model cache misses once (models.json changed). A live-separation shutdown test failed once under load (avg ~18) and passed 3/3 alone and in a full rerun.
