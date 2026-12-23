# 01: Prototype: de-risk capture, live latency and memory

**What to build:** a throwaway prototype (on a `prototype/capture-latency-memory` branch out of main, never merged) that answers the three risks in the spec's "Order of risk" before the live path is built: (1) does Electron's loopback capture (`audio: 'loopback'`, Core Audio Tap) deliver real system-audio samples alongside the microphone on macOS 26; (2) is Whisper large-v3-turbo via `whisper-server` fast enough for the Provisional Transcript on the M5 when fed short VAD-bounded chunks; (3) are the memory targets (idle < ~150 MB, recording total < ~2.5 GB) realistic for Electron + `whisper-server`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] A minimal Electron app captures system audio and microphone at the same time and reports, per Channel, whether real (non-zero) samples arrive; a silent or `ended` track is detected and reported
- [x] Provisional latency measured: time from end of a chunk to its text, for a few chunk sizes, with large-v3-turbo (and a smaller model for comparison)
- [x] Memory measured: idle Electron (menu bar only), Electron capturing, and `whisper-server` with the model loaded
- [x] Verdict written in this ticket under `## Answer`: capture approach confirmed or fallback needed, provisional model and chunk size, memory targets confirmed or adjusted; any change that affects tickets 04, 05 or 15 is noted there
- [x] Prototype committed to its branch and the branch named in the answer

## Answer

Prototype on branch `prototype/capture-latency-memory` (raw numbers and how to rerun in `prototypes/capture-latency-memory/README.md` on that branch).

**Capture: approach holds; real system-audio samples still to be confirmed by a human.** Microphone track is live with real audio; the AudioWorklet resamples 48 kHz → 16 kHz mono Int16 and frames reach the main process (a captured mic WAV transcribed correctly). The loopback track arrived `ended` with all-zero frames when launched from Ghostty: Ghostty (and Terminal.app) lack `NSAudioCaptureUsageDescription`, so they cannot hold System Audio Recording. The silent failure is detected and reported. No evidence yet that the Swift fallback is needed. Pending check: run `LAUNCH=open npm run capture` in the prototype folder (or from a VS Code terminal with System Audio Recording granted) and expect `system.result: "REAL_AUDIO"` in `out/capture-*/report.json`.

**Latency (5 s chunks, median):** large-v3-turbo f16 1.2 s per chunk (2.4 s for both Channels serialized), full 168 s file 9.1 s, WER 6.6%; turbo q5_0 0.96 s (1.9 s), 6.4 s, WER 5.8%; small 0.32 s (0.64 s), 5.3 s, WER 11.4%. Cold start 0.3–1.3 s (~8 s first-ever Metal shader compile). Chunk size barely changes latency (Whisper pads to a 30 s window); 2 s chunks drop words and fall behind with f16. **Decision: turbo q5_0 for both passes, VAD-bounded chunks of ~5 s (cut at a pause between 3 and 10 s).** `whisper-server` serializes requests, so one sidecar serves both Channels at ~2× latency.

**Memory:** idle Electron (tray only) 223 MB RSS vs. 43 MB phys_footprint (RSS counts the shared Electron framework per process); capturing 385–420 MB RSS / 87 MB footprint. `whisper-server` ~1.8 GB with turbo f16, ~0.8 GB with q5_0 → recording total ~1.2 GB with q5_0 (within the 2.5 GB target). The idle RSS target of 150 MB is not met; the metric needs a decision (see ticket 15).

**Changes for later tickets**
- 04: the loopback grant must include a video source: use `video: request.frame` (no Screen Recording permission needed) and stop the video track. `MessagePortMain` delivers transferred ArrayBuffers as `null`: post Int16Arrays as copies. Open both Channels in parallel and flag a pending `getDisplayMedia`/`getUserMedia` after a few seconds. README: Ghostty/Terminal.app can't capture system audio when running from source.
- 05: turbo q5_0, ~5 s VAD-bounded chunks; one sidecar for both Channels.
- 15: memory metric decision (phys_footprint vs. RSS).
- Setup script: download `ggml-large-v3-turbo-q5_0.bin` instead of the f16 model.

### Update 2026-12-23: system audio confirmed

`LAUNCH=open npm run capture` (Electron as its own responsible process) after the User granted Microphone and System Audio Recording to Electron: both Channels `live` and `REAL_AUDIO` (system: 63.6% non-zero samples, RMS 0.13; microphone: 97.8%, RMS 0.057). The captured `system.wav` transcribes to the clip `afplay` was playing. The Electron loopback approach (Core Audio Tap) is confirmed; no native helper needed. When running from source, the process that launches Electron must hold the permission (VS Code's terminal can; Ghostty and Terminal.app can't) or Electron must be launched through LaunchServices.
