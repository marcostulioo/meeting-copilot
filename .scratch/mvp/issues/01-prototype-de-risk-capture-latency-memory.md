# 01: Prototype: de-risk capture, live latency and memory

**What to build:** a throwaway prototype (on a `prototype/capture-latency-memory` branch out of main, never merged) that answers the three risks in the spec's "Order of risk" before the live path is built: (1) does Electron's loopback capture (`audio: 'loopback'`, Core Audio Tap) deliver real system-audio samples alongside the microphone on macOS 26; (2) is Whisper large-v3-turbo via `whisper-server` fast enough for the Provisional Transcript on the M5 when fed short VAD-bounded chunks; (3) are the memory targets (idle < ~150 MB, recording total < ~2.5 GB) realistic for Electron + `whisper-server`.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] A minimal Electron app captures system audio and microphone at the same time and reports, per Channel, whether real (non-zero) samples arrive; a silent or `ended` track is detected and reported
- [ ] Provisional latency measured: time from end of a chunk to its text, for a few chunk sizes, with large-v3-turbo (and a smaller model for comparison)
- [ ] Memory measured: idle Electron (menu bar only), Electron capturing, and `whisper-server` with the model loaded
- [ ] Verdict written in this ticket under `## Answer`: capture approach confirmed or fallback needed, provisional model and chunk size, memory targets confirmed or adjusted; any change that affects tickets 04, 05 or 15 is noted there
- [ ] Prototype committed to its branch and the branch named in the answer
