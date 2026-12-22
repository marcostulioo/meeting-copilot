# PROTOTYPE: capture, live latency and memory (ticket 01)

Throwaway code on branch `prototype/capture-latency-memory`, never merged. It answers the three risks in the spec's "Order of risk". Measured on Apple M5, 16 GB, macOS 26.6.2, Electron 45.8.2, whisper.cpp 1.9.6 (Homebrew), 2026-12-22.

## How to run

```sh
npm install
npm run models     # whisper + Silero VAD models into ~/Library/Application Support/Meeting Copilot/models (skips existing files)
npm run clip       # 168 s pt-BR clip with English tech terms (macOS `say -v Luciana`), 16 kHz mono WAV in out/
npm run latency    # whisper-server: cold start, per-chunk latency, full-file pass, RSS/footprint -> out/latency-*.json
npm run idle       # Electron with a tray icon only for 20 s, prints RSS + footprint of every Electron process
npm run capture    # hidden capture renderer for 20 s while `afplay` plays the clip; per-Channel state every second
```

`npm run capture` options:

- `LAUNCH=open npm run capture`: starts `Electron.app` through LaunchServices so Electron is its own responsible process (its Info.plist already has `NSAudioCaptureUsageDescription`) and asks for Microphone and System Audio Recording itself. The default (`LAUNCH=terminal`) makes Electron a child of the terminal, so macOS checks the terminal app's permissions.
- `-- --video=frame|screen|none`: which video source `setDisplayMediaRequestHandler` grants next to `audio: 'loopback'` (default `frame`, see findings).
- `NO_FOOTPRINT=1`: skips `footprint` sampling.

Each capture run writes `out/capture-*/report.json` and the 16 kHz WAV each Channel produced. Raw results from the runs below are in `results/`.

## 1. Capture

Pipeline that works: hidden `BrowserWindow` → `getUserMedia` (microphone) and `getDisplayMedia` (loopback) in parallel → one AudioWorklet per Channel that downmixes and resamples 48 kHz → 16 kHz mono Int16 in 100 ms frames → a `MessagePort` whose other end is a `MessagePortMain` in the main process.

| Run | Microphone | System audio |
| --- | --- | --- |
| From Ghostty, `--video=frame` | `live`, REAL_AUDIO (RMS ~0.02, 98% non-zero samples); its 16 kHz WAV transcribes correctly | track `ended` right away, label "System audio", all-zero frames; reported as ENDED_TRACK |
| From Ghostty, `--video=none` (loopback only) | REAL_AUDIO | rejected: "Video was requested, but no video stream was provided" |
| From Ghostty, `--video=screen` | REAL_AUDIO | `desktopCapturer.getSources` returns nothing (Screen Recording `denied`) |
| `LAUNCH=open` (Electron responsible) | `getUserMedia` waits on the macOS Microphone prompt for "Electron" (status `not-determined`) | never reached; no human to answer the prompt |

Findings:

- Loopback needs a video source in the grant. Granting the requesting frame itself (`video: request.frame`) works with no Screen Recording permission; the renderer stops the video track right away.
- Ghostty (the terminal used here) has no `NSAudioCaptureUsageDescription`, so it can't hold System Audio Recording, and the loopback track is `ended`. That matches the Electron docs. Visual Studio Code declares the key; Terminal.app doesn't.
- `MessagePortMain` delivers transferred `ArrayBuffer`s as `null`. Post the `Int16Array` without a transfer list (structured clone): 10 small messages per second per Channel.
- Launched through LaunchServices from a folder under `~/Desktop`, Electron's first file read blocks on a "Files and Folders" prompt. `LAUNCH=open` therefore runs a temp copy of the app.
- After the `LAUNCH=open` attempt, terminal-launched runs hung at `getUserMedia`/`getDisplayMedia` with no error, most likely because the unanswered Electron Microphone prompt was still queued. The renderer now flags any call still pending after 5 s.
- Still unproven: real system-audio samples via the Core Audio Tap. That needs a human to grant the permission (see below).

### Manual check for a human

1. If macOS is showing "Electron would like to access the microphone" (or files in Desktop), click Allow.
2. Run `LAUNCH=open npm run capture` and allow the Microphone and System Audio Recording prompts for Electron. Or grant System Audio Recording Only to Visual Studio Code (System Settings → Privacy & Security → Screen & System Audio Recording) and run `npm run capture` from its integrated terminal.
3. Pass: `report.json` shows `system.result: "REAL_AUDIO"` and `out/capture-*/system.wav` contains the clip.

## 2. Live latency (whisper-server, `-l auto --vad`, Metal, 4 threads)

Clip: 167.8 s pt-BR with English terms. Chunks are cut every N seconds (not at pauses). Up to 12 chunks per size. "Both Channels" sends the same chunk twice at once: whisper-server handles requests one at a time, so it takes about 2× a single request. WER for chunks is rough, because the cuts split words.

| Model | Chunk | Single median (max) | Both Channels median (max) | RTF single | WER (approx.) |
| --- | --- | --- | --- | --- | --- |
| large-v3-turbo (f16) | 2 s | 1161 ms (1394) | 2319 ms (2382) | 0.59 | 0.33 |
| | 5 s | 1220 ms (1936) | 2437 ms (3644) | 0.26 | 0.19 |
| | 10 s | 1334 ms (1389) | 2678 ms (2783) | 0.13 | 0.13 |
| large-v3-turbo q5_0 | 2 s | 920 ms (1617) | 1840 ms (2914) | 0.49 | 0.28 |
| | 5 s | 955 ms (983) | 1904 ms (1952) | 0.19 | 0.19 |
| | 10 s | 1023 ms (1065) | 2039 ms (2286) | 0.10 | 0.13 |
| small | 2 s | 263 ms (309) | 527 ms (596) | 0.14 | 0.38 |
| | 5 s | 322 ms (364) | 643 ms (705) | 0.06 | 0.24 |
| | 10 s | 452 ms (471) | 900 ms (939) | 0.04 | 0.16 |

| Model | Cold start (spawn → HTTP ready) | First request (5 s) | Full file 168 s (Final pass) | Full-file WER |
| --- | --- | --- | --- | --- |
| large-v3-turbo (f16) | 1282 ms (restart: 883 ms) | 1232 ms | 9134 ms (RTF 0.054) | 0.066 |
| large-v3-turbo q5_0 | 571 ms | 1407 ms | 6417 ms (RTF 0.038) | 0.058 |
| small | 315 ms | 329 ms | 5313 ms (RTF 0.032) | 0.114 |

The very first whisper-server start on this Mac spent about 8.3 s compiling Metal libraries. Later starts take under 1.3 s.

Latency hardly depends on chunk length, because the encoder always runs a 30 s window. 2 s chunks lose words (VAD drops the short speech at the edges). With f16 turbo they also fall behind when both Channels speak (2.3 s of work per 2 s of audio).

## 3. Memory

`ps -o rss` summed over every process. RSS counts the shared Electron Framework pages once per process. `footprint` (phys_footprint, what Activity Monitor shows as Memory) counts each page once.

| State | Processes | RSS sum | Footprint sum |
| --- | --- | --- | --- |
| Electron idle (tray only, no window) | Browser 119, GPU 61, Network 43 | 223 MB | 43 MB |
| Electron idle, `--no-gpu` | Browser 106, GPU 43, Network 37 | 186 MB | 40 MB |
| Electron capturing (hidden renderer + audio service) | Browser 144, GPU 61, Network 42, Tab 95, Audio 42 | 385 MB (peak 420) | 87 MB |
| whisper-server large-v3-turbo f16, idle / peak | 1 | 1782 / 1808 MB | 1815 / 1950 MB |
| whisper-server large-v3-turbo q5_0, idle / peak | 1 | 801 / 761 MB | 741 / 878 MB |
| whisper-server small, idle / peak | 1 | 763 / 713 MB | 702 / 779 MB |

Recording total, using RSS: about 2.2 GB with turbo f16 (close to the ~2.5 GB target) and about 1.2 GB with turbo q5_0.

## Verdict

1. **Capture:** the Electron loopback path holds up to the permission gate. The grant must include a video source (`video: request.frame`, which needs no Screen Recording). Microphone capture, 16 kHz resampling in the AudioWorklet and frame delivery to main all work. An `ended` system track is detected right away. Real system-audio samples still need the human check above. No fallback is called for yet.
2. **Latency:** use **large-v3-turbo q5_0** for both passes. Compared with f16 it is faster (about 1.0 s per chunk, about 1.9 s for both Channels at once) and uses 2.3× less memory, with the same WER on this clip. Provisional chunks: VAD-bounded, targeting about 5 s (cut at a pause between 3 and 10 s, never under 3 s). One sidecar can serve both Channels.
3. **Memory:** the recording total fits easily with q5_0 (about 1.2 GB RSS). Idle RSS is 223 MB against the ~150 MB target, but its footprint is only 43 MB, because RSS counts shared framework pages once per process. Measure the budget with phys_footprint (idle < 150 MB, recording < 2.5 GB), or keep RSS and raise the idle target to ~250 MB.
