# Memory benchmark

2026-12-26, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6, Whisper model ggml-large-v3-turbo-q5_0.bin.
Load average before/after: 15.2 27.68 27.43 / 5.85 14.22 21.03; other whisper-server processes on the machine: 2 / 2. Meeting: 168 s clip imported as a file (no live recording).

Values are MB, **steady (median) / peak** over each phase, sampled every second. phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.

## Totals per phase

| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |
| --- | --- | --- | --- | --- | --- |
| startup | launch, until the app settles | 46 / 75 | 46 / 75 | 179 / 223 | 179 / 223 |
| idle | menu bar only | 46 / 46 | 46 / 46 | 140 / 149 | 140 / 149 |
| history-open | history window open | 104 / 194 | 104 / 194 | 299 / 346 | 299 / 346 |
| history-closed | history window closed | 74 / 74 | 74 / 74 | 195 / 294 | 195 / 294 |
| call-detection | menu bar only with "Offer to record calls" on: its helper waits for calls | 74 / 74 | 78 / 78 | 195 / 200 | 205 / 212 |
| processing | importing the 168 s clip: Final Transcript, Speaker separation, Summary | 78 / 82 | 899 / 1069 | 138 / 202 | 897 / 980 |
| sidecar-idle-timeout | waiting for whisper-server's idle timeout | 75 / 76 | 826 / 859 | 89 / 134 | 700 / 747 |
| idle-after-meeting | menu bar only again, sidecars gone | 76 / 76 | 76 / 76 | 89 / 97 | 89 / 97 |

## Per process

| Phase | Process (count) | Footprint | RSS |
| --- | --- | --- | --- |
| startup | main (1) | 29 / 30 | 93 / 119 |
| startup | gpu (1) | 10 / 39 | 49 / 61 |
| startup | network (1) | 6 / 6 | 37 / 43 |
| idle | main (1) | 29 / 29 | 69 / 74 |
| idle | gpu (1) | 10 / 10 | 40 / 43 |
| idle | network (1) | 6 / 7 | 31 / 32 |
| history-open | main (1) | 41 / 42 | 117 / 129 |
| history-open | gpu (1) | 33 / 122 | 59 / 77 |
| history-open | network (1) | 7 / 7 | 37 / 38 |
| history-open | renderer (1) | 23 / 24 | 88 / 102 |
| history-closed | main (1) | 38 / 39 | 106 / 121 |
| history-closed | gpu (1) | 28 / 28 | 54 / 59 |
| history-closed | network (1) | 7 / 22 | 35 / 37 |
| history-closed | renderer (1) | 0 / 0 | 0 / 83 |
| call-detection | main (1) | 39 / 39 | 106 / 111 |
| call-detection | gpu (1) | 28 / 28 | 54 / 55 |
| call-detection | network (1) | 7 / 7 | 35 / 36 |
| call-detection | call-watcher (1) | 4 / 4 | 10 / 12 |
| processing | main (1) | 43 / 47 | 73 / 113 |
| processing | gpu (1) | 28 / 28 | 39 / 53 |
| processing | network (1) | 7 / 7 | 25 / 36 |
| processing | speaker-separation (1) | 0 / 210 | 0 / 240 |
| processing | whisper-server (1) | 783 / 819 | 648 / 769 |
| processing | other (1) | 0 / 0 | 0 / 6 |
| sidecar-idle-timeout | main (1) | 40 / 41 | 47 / 74 |
| sidecar-idle-timeout | gpu (1) | 28 / 28 | 25 / 35 |
| sidecar-idle-timeout | network (1) | 7 / 7 | 17 / 26 |
| sidecar-idle-timeout | whisper-server (1) | 751 / 783 | 611 / 613 |
| idle-after-meeting | main (1) | 40 / 40 | 47 / 55 |
| idle-after-meeting | gpu (1) | 28 / 28 | 25 / 26 |
| idle-after-meeting | network (1) | 7 / 7 | 17 / 18 |

## Budget (phys_footprint)

| Budget | Measured | Limit | Met |
| --- | --- | --- | --- |
| Idle (menu bar only) | 78 MB steady (call-detection) | 150 MB | yes |
| During a Meeting (all processes) | 1069 MB peak (processing) | 2560 MB | yes |
| Call detection helper | 4 MB peak (call-detection) | 10 MB | yes |

## Left behind

- End of history-closed vs. end of idle: nothing
- End of call-detection vs. end of idle: 1 call-watcher
- End of idle-after-meeting vs. end of idle: nothing

Meeting reached `ready` (Summary failed: No OpenRouter API key: add it in Settings and generate the Summary again).

**Note:** call detection helper: 0.00 s of CPU over 30 s idle (0.00%).
