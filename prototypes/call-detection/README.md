# PROTOTYPE: detect calls via Core Audio (ticket 30)

Throwaway code on branch `prototype/call-detection`, never merged. It answers: can the app tell, event-driven (no polling), when another app starts and stops using the microphone, with its bundle id, while leaving out Meeting Copilot's own capture?

Measured on Apple M5, 16 GB, macOS 26.6.2, Swift 6.3.3 (Command Line Tools, no Xcode), 2026-12-25.

## How to run

```sh
scripts/run-auto.sh                     # builds, drives the mic with michold, prints latencies -> out/auto-*/
CHROME=1 BRAVE=1 scripts/run-auto.sh    # also a getUserMedia page in throwaway Chrome/Brave profiles
scripts/manual-check.sh                 # ~10 min, needs you: Zoom, Meet (Chrome/Safari), Teams, Slack, FaceTime, Voice Memos, dictation
out/callwatch --all                     # just watch; Ctrl-D (stdin EOF) ends it
```

- `src/callwatch.swift`: the helper. One JSON object per line on stdout.
- `src/michold.swift`: opens the mic with `AVAudioEngine` (optionally voice processing, or pause/resume) and prints ground-truth timestamps.
- `web/mic.html` + `scripts/serve.py`: same, through `getUserMedia` on `127.0.0.1` (a secure context).
- `scripts/analyze.py`: matches watcher events to ground truth. `scripts/timeline.py`: timeline for the manual check.
- `src/diag-wildcard.swift`: the diagnostic that found which property notifies (see findings).
- `results/`: raw output of the runs below.

## API (checked against `MacOSX.sdk/.../CoreAudio.framework/Headers/AudioHardware.h`)

- `kAudioHardwarePropertyProcessObjectList` ('prs#') on `kAudioObjectSystemObject`: the Process objects (`kAudioProcessClassID`, 'clnt') of every client connected to the HAL. Listenable: fires when a process connects or disconnects.
- Per process: `kAudioProcessPropertyPID` ('ppid'), `kAudioProcessPropertyBundleID` ('pbid', empty string for CLI tools), `kAudioProcessPropertyIsRunningInput` ('piri'), `kAudioProcessPropertyDevices` ('pdv#', scope input/output).
- `AudioObjectAddPropertyListenerBlock` on a private serial queue. No timers.
- Fallback: `kAudioDevicePropertyDeviceIsRunningSomewhere` ('gone') on the default input device (and `kAudioHardwarePropertyDefaultInputDevice` to follow device changes). Says "someone uses this mic", never who.
- The header has no availability annotations; Process objects shipped with macOS 14 (Sonoma) alongside Core Audio taps.

## Findings

1. **A listener on `IsRunningInput` never fires on macOS 26.6.** The value itself is right when read. A wildcard listener on each process object showed that only `Devices` (input and output scope) notifies, at the moment input starts or stops, and `piri` already holds the new value then (`results/diag-wildcard-listener.txt`, `results/piri-listener-never-fires.jsonl`). callwatch listens to both `piri` and input-scope `pdv#` and re-reads `piri` on either, so it keeps working if Apple fixes `piri` notifications.
2. **Reading process objects needs no permission.** callwatch never triggered a TCC prompt and sees every client (29–31 processes here) without Microphone access.
3. **Attribution works through helpers.** The process that opens the mic is often a helper: `com.google.Chrome.helper`, `com.brave.Browser.helper`, a CLI tool with an empty bundle id. callwatch maps each to an app with `responsibility_get_pid_responsible_for_pid` (SPI, looked up with `dlsym`) and the outermost `.app` in the executable path: Chrome helper → `com.google.Chrome`, Brave helper → `com.brave.Browser`, `michold` run from Ghostty → `com.mitchellh.ghostty`. Safari (WebKit GPU process outside any `.app`) depends on the responsible-pid SPI; not verified (needs a human for the Safari prompt).
4. **Self-exclusion works by process tree.** `--exclude-pid <main pid>` drops a process whose pid, any ancestor or its responsible pid matches. Brave's audio helper is a child of Brave's main process, like Electron's, so excluding the main pid removed all events (0 of 10). `--exclude-bundle com.brave.Browser` did too. Meeting Copilot passes `process.pid`; the bundle prefix is a backup.
5. **Per process, not per device.** Two overlapping `michold` runs: the first stop left `active` non-empty; `input-stop` for the second came when it really stopped. The device fallback only flips to false when the last user stops (2 s late in that run), so it can't tell when "the call" ended if anything else holds the mic, and can't exclude our own capture.
6. **Pause counts as stop.** `AVAudioEngine.pause()` emits `input-stop`, resume emits `input-start`. Voice processing (VPIO, what call apps use) is detected like plain input.
7. **Process already capturing when callwatch starts** appears in the `ready` event (`users`/`active`).
8. **It is "someone is using the mic", not "a call".** Any recorder (Voice Memos, QuickTime, dictation, a terminal tool) shows up. Ticket 31's list of known call apps is required, not optional.

## Measurements

Latency = callwatch event time minus the moment just before `engine.start()` / `getUserMedia()` (start) or just before `engine.stop()` / `track.stop()` (stop). Same clock, same machine. `results/auto-run/`:

| Source | n | start median (min–max) | stop median (min–max) | missed / false |
| --- | --- | --- | --- | --- |
| AVAudioEngine | 5 | 28 ms (26–55) | 17 ms (15–20) | 0 / 0 |
| AVAudioEngine + voice processing | 3 | 28 ms (28–47) | 14 ms (14–24) | 0 / 0 |
| pause / resume | 2 | 68 ms (37–100) | 30 ms (26–34) | 0 / 0 |
| two overlapping processes | 2 | 49 ms (44–54) | 12 ms (11–13) | 0 / 0 |
| Chrome `getUserMedia` | 5 | 247 ms (156–458) | 23 ms (14–65) | 0 / 0 |
| Brave `getUserMedia` | 5 | 152 ms (148–593) | 22 ms (20–36) | 0 / 0 |
| all | 22 | 78 ms | 20 ms | 0 / 0 |

Browser start latency is mostly `getUserMedia` itself (130–570 ms until it resolved); the event arrives around the time the promise resolves. The one unmatched event in `summary.txt` is the stop of the pre-start `michold`, expected.

Helper footprint (`results/resources.txt`): phys_footprint 3.6–4.0 MB, 0.0% CPU and 0 idle wakeups over 60 s idle, 0.03 s CPU for 10 mic cycles, 5–6 threads, 116 KB binary. Exits on stdin EOF (`bye` event) when its parent closes the pipe or dies.

## Not tested here (needs a human)

- Zoom, Teams: not installed. Slack huddle, FaceTime, Meet in Safari: need clicks and prompts. Voice Memos and dictation (false positives): need clicks. Run `scripts/manual-check.sh`.
- QuickTime `new audio recording` via AppleScript: the Apple Event timed out after 15 s, most likely waiting on an Automation consent prompt (Ghostty → QuickTime). Not retried; if the prompt is still on screen, it can be denied.
