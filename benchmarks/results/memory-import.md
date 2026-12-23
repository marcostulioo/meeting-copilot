# Memory benchmark

2026-12-23, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6, Whisper model ggml-large-v3-turbo-q5_0.bin.
Load average before/after: 19.7 23.18 21.42 / 3.34 10.21 15.79; other whisper-server processes on the machine: 0 / 0. Meeting: 168 s clip imported as a file (no live recording).

Values are MB, **steady (median) / peak** over each phase, sampled every second. phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.

## Totals per phase

| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |
| --- | --- | --- | --- | --- | --- |
| startup | launch, until the app settles | 45 / 73 | 45 / 73 | 204 / 227 | 204 / 227 |
| idle | menu bar only | 45 / 45 | 45 / 45 | 183 / 204 | 183 / 204 |
| history-open | history window open | 96 / 192 | 96 / 192 | 321 / 375 | 321 / 375 |
| history-closed | history window closed | 71 / 85 | 71 / 85 | 242 / 318 | 242 / 318 |
| processing | importing the 168 s clip: Final Transcript, Speaker separation, Summary | 75 / 80 | 950 / 1070 | 226 / 246 | 1058 / 1289 |
| sidecar-idle-timeout | waiting for whisper-server's idle timeout | 72 / 74 | 822 / 861 | 207 / 223 | 867 / 929 |
| idle-after-meeting | menu bar only again, sidecars gone | 72 / 72 | 72 / 72 | 208 / 210 | 208 / 210 |

## Per process

| Phase | Process (count) | Footprint | RSS |
| --- | --- | --- | --- |
| startup | main (1) | 28 / 29 | 114 / 123 |
| startup | gpu (1) | 10 / 38 | 53 / 61 |
| startup | network (1) | 6 / 6 | 38 / 43 |
| idle | main (1) | 28 / 28 | 99 / 114 |
| idle | gpu (1) | 10 / 10 | 50 / 53 |
| idle | network (1) | 6 / 6 | 35 / 37 |
| history-open | main (1) | 39 / 39 | 128 / 148 |
| history-open | gpu (1) | 29 / 122 | 67 / 84 |
| history-open | network (1) | 7 / 7 | 41 / 42 |
| history-open | renderer (1) | 21 / 24 | 85 / 100 |
| history-closed | main (1) | 36 / 36 | 135 / 138 |
| history-closed | gpu (1) | 28 / 28 | 67 / 68 |
| history-closed | network (1) | 7 / 21 | 40 / 41 |
| history-closed | renderer (1) | 0 / 0 | 0 / 78 |
| processing | main (1) | 40 / 46 | 126 / 144 |
| processing | gpu (1) | 28 / 28 | 61 / 64 |
| processing | network (1) | 7 / 7 | 39 / 40 |
| processing | speaker-separation (1) | 0 / 209 | 0 / 288 |
| processing | whisper-server (1) | 788 / 871 | 781 / 825 |
| processing | other (1) | 0 / 0 | 0 / 5 |
| sidecar-idle-timeout | main (1) | 37 / 39 | 109 / 121 |
| sidecar-idle-timeout | gpu (1) | 28 / 28 | 60 / 63 |
| sidecar-idle-timeout | network (1) | 7 / 7 | 39 / 40 |
| sidecar-idle-timeout | whisper-server (1) | 750 / 788 | 660 / 710 |
| idle-after-meeting | main (1) | 37 / 37 | 111 / 112 |
| idle-after-meeting | gpu (1) | 28 / 28 | 59 / 59 |
| idle-after-meeting | network (1) | 7 / 7 | 39 / 39 |

## Budget (phys_footprint)

| Budget | Measured | Limit | Met |
| --- | --- | --- | --- |
| Idle (menu bar only) | 72 MB steady (idle-after-meeting) | 150 MB | yes |
| During a Meeting (all processes) | 1070 MB peak (processing) | 2560 MB | yes |

## Left behind

- End of history-closed vs. end of idle: nothing
- End of idle-after-meeting vs. end of idle: nothing

Meeting reached `ready` (Summary failed: No OpenRouter API key: add it in Settings and generate the Summary again).
