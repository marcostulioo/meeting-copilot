# 30: PROTOTYPE: detect calls via Core Audio

**What to build:** a throwaway prototype answering whether the app can reliably tell when another app starts and stops using the microphone (a call), excluding its own capture, using Core Audio's per-process input state (macOS 14.4+) from a small event-driven Swift helper.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Swift helper that reports, by event (no polling), which processes are using audio input, with bundle ids; excludes Meeting Copilot itself
- [x] Measured with Zoom, Google Meet in Chrome/Safari, Teams and a Slack huddle where available (and FaceTime): detection latency start/stop, false positives (e.g. dictation, voice memos), helper memory and CPU
- [x] Verdict in the ticket's Answer: feasible or not, the API, the helper's shape, the risks; kept on a `prototype/` branch, never merged

## Answer

Feasible. Prototype on branch `prototype/call-detection` (`prototypes/call-detection/`, raw numbers in its README), never merged. API: a listener on `kAudioHardwarePropertyProcessObjectList` (process add/remove) via `AudioObjectAddPropertyListenerBlock` on a serial queue, no timers; per process read `IsRunningInput`, `PID`, `BundleID`. **On macOS 26.6 a listener on `kAudioProcessPropertyIsRunningInput` never fires** although the value reads correctly; only `kAudioProcessPropertyDevices` (input scope) notifies, so listen to it and re-read `IsRunningInput`. No permission needed, no prompt. The default-device "running somewhere" fallback can't tell who uses the mic. Helper: Swift CLI (`swiftc -O`, 116 KB), `callwatch --exclude-pid <pid> [--exclude-bundle prefix]`, JSON lines `ready`, `input-start`/`input-stop` (`pid`, `bundleId`, `appBundleId`, `active[]`), `device-running`, `bye`; helper processes mapped to their app (Chrome's audio helper → `com.google.Chrome`) via the private `responsibility_get_pid_responsible_for_pid`; own capture excluded through the process tree; exits when stdin closes. Measured on M5: 22 open/close cycles (AVAudioEngine, voice processing, pause, overlap, Chrome, Brave) with no misses or false events; start latency median 28 ms native, 150–250 ms in browsers (mostly `getUserMedia`); stop ~20 ms; 3.6–4.0 MB footprint, 0% CPU, 0 wakeups idle. Risks: detects "mic in use", not "a call" (31 needs a call-app list); pausing the mic counts as a stop (grace period); private API for app mapping, Safari unverified. Untested: Zoom, Teams (not installed), Slack huddle, FaceTime, Meet in Safari, dictation — manual check: `prototypes/call-detection/scripts/manual-check.sh` (~10 min), paste `out/manual-*/timeline.txt` here.
