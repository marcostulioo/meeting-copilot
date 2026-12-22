# Electron app with an on-demand whisper.cpp sidecar

The app is Electron + TypeScript. System audio comes from Electron's own loopback capture (Core Audio Tap on macOS 14.2+), not a native Swift helper, so the whole codebase stays in one language. Transcription runs in a separate `whisper-server` process that the app starts when a Meeting begins and stops a few minutes after its Final Transcript is done.

The app is meant to stay open all day, and the Whisper model costs well over 1.5 GB of RAM once loaded, while the idle app should stay under ~150 MB. Keeping the model in a short-lived sidecar, rather than a native addon inside Electron, makes that budget possible and keeps a Whisper crash from taking the app down.

## Considered Options

- **Swift native app**: best audio APIs, lowest RAM, but needs full Xcode and a language switch for the AI pipeline.
- **Native helper for capture**: kept as the fallback if Electron's loopback capture proves unreliable.
- **whisper.cpp Node addon**: one process, but the model's memory lives inside the app process and native rebuilds are needed for every Electron upgrade.
