# Memory benchmark

2026-12-24, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6, Whisper model ggml-large-v3-turbo-q5_0.bin.
Load average before/after: 25.95 15.45 12.88 / 4.12 8.2 10.23; other whisper-server processes on the machine: 0 / 0. Meeting: 168 s clip imported as a file (no live recording).

Values are MB, **steady (median) / peak** over each phase, sampled every second. phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.

## Totals per phase

| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |
| --- | --- | --- | --- | --- | --- |
| startup | launch, until the app settles | 45 / 73 | 45 / 73 | 226 / 226 | 226 / 226 |
| idle | menu bar only | 45 / 45 | 45 / 45 | 226 / 226 | 226 / 226 |
| history-open | history window open | 97 / 192 | 97 / 192 | 342 / 376 | 342 / 376 |
| history-closed | history window closed | 71 / 86 | 71 / 86 | 257 / 342 | 257 / 342 |
| processing | importing the 168 s clip: Final Transcript, Speaker separation, Summary | 76 / 80 | 956 / 1125 | 241 / 258 | 1062 / 1330 |
| sidecar-idle-timeout | waiting for whisper-server's idle timeout | 73 / 74 | 824 / 916 | 106 / 241 | 722 / 901 |
| idle-after-meeting | menu bar only again, sidecars gone | 73 / 73 | 73 / 73 | 106 / 108 | 106 / 108 |

## Per process

| Phase | Process (count) | Footprint | RSS |
| --- | --- | --- | --- |
| startup | main (1) | 28 / 28 | 122 / 123 |
| startup | gpu (1) | 10 / 39 | 61 / 61 |
| startup | network (1) | 6 / 6 | 43 / 43 |
| idle | main (1) | 28 / 28 | 122 / 122 |
| idle | gpu (1) | 10 / 10 | 61 / 61 |
| idle | network (1) | 6 / 6 | 43 / 43 |
| history-open | main (1) | 39 / 39 | 142 / 150 |
| history-open | gpu (1) | 29 / 122 | 71 / 84 |
| history-open | network (1) | 7 / 7 | 42 / 43 |
| history-open | renderer (1) | 21 / 24 | 86 / 100 |
| history-closed | main (1) | 36 / 37 | 143 / 144 |
| history-closed | gpu (1) | 28 / 28 | 71 / 71 |
| history-closed | network (1) | 7 / 21 | 42 / 42 |
| history-closed | renderer (1) | 0 / 0 | 0 / 86 |
| processing | main (1) | 41 / 45 | 139 / 145 |
| processing | gpu (1) | 28 / 28 | 63 / 71 |
| processing | network (1) | 7 / 7 | 40 / 42 |
| processing | speaker-separation (1) | 0 / 209 | 0 / 286 |
| processing | whisper-server (1) | 842 / 878 | 801 / 829 |
| processing | other (1) | 0 / 0 | 0 / 6 |
| sidecar-idle-timeout | main (1) | 38 / 39 | 54 / 135 |
| sidecar-idle-timeout | gpu (1) | 28 / 28 | 32 / 66 |
| sidecar-idle-timeout | network (1) | 7 / 7 | 21 / 40 |
| sidecar-idle-timeout | whisper-server (1) | 751 / 842 | 616 / 661 |
| idle-after-meeting | main (1) | 38 / 38 | 57 / 59 |
| idle-after-meeting | gpu (1) | 28 / 28 | 30 / 31 |
| idle-after-meeting | network (1) | 7 / 7 | 19 / 19 |

## Budget (phys_footprint)

| Budget | Measured | Limit | Met |
| --- | --- | --- | --- |
| Idle (menu bar only) | 73 MB steady (idle-after-meeting) | 150 MB | yes |
| During a Meeting (all processes) | 1125 MB peak (processing) | 2560 MB | yes |

## Left behind

- End of history-closed vs. end of idle: nothing
- End of idle-after-meeting vs. end of idle: nothing

Meeting reached `ready` (Summary failed: No OpenRouter API key: add it in Settings and generate the Summary again).
