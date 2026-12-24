# Memory benchmark

2026-12-24, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6, Whisper model ggml-large-v3-turbo-q5_0.bin.
Load average before/after: 4.9 4.61 5.22 / 3.88 4.3 4.9; other whisper-server processes on the machine: 0 / 0. Meeting: 168 s clip imported as a file (no live recording).

Values are MB, **steady (median) / peak** over each phase, sampled every second. phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.

## Totals per phase

| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |
| --- | --- | --- | --- | --- | --- |
| startup | launch, until the app settles | 45 / 73 | 45 / 73 | 226 / 227 | 226 / 227 |
| idle | menu bar only | 45 / 45 | 45 / 45 | 183 / 204 | 183 / 204 |
| history-open | history window open | 99 / 191 | 99 / 191 | 336 / 374 | 336 / 374 |
| history-closed | history window closed | 71 / 71 | 71 / 71 | 226 / 319 | 226 / 319 |
| processing | importing the 168 s clip: Final Transcript, Speaker separation, Summary | 75 / 82 | 909 / 1065 | 204 / 236 | 1002 / 1198 |
| sidecar-idle-timeout | waiting for whisper-server's idle timeout | 72 / 74 | 824 / 825 | 167 / 185 | 785 / 804 |
| idle-after-meeting | menu bar only again, sidecars gone | 72 / 72 | 72 / 72 | 172 / 173 | 172 / 173 |

## Per process

| Phase | Process (count) | Footprint | RSS |
| --- | --- | --- | --- |
| startup | main (1) | 28 / 29 | 123 / 123 |
| startup | gpu (1) | 10 / 38 | 61 / 61 |
| startup | network (1) | 6 / 6 | 43 / 43 |
| idle | main (1) | 28 / 28 | 98 / 113 |
| idle | gpu (1) | 10 / 10 | 50 / 53 |
| idle | network (1) | 6 / 6 | 35 / 38 |
| history-open | main (1) | 39 / 39 | 140 / 149 |
| history-open | gpu (1) | 30 / 122 | 69 / 83 |
| history-open | network (1) | 7 / 7 | 42 / 42 |
| history-open | renderer (1) | 22 / 24 | 85 / 100 |
| history-closed | main (1) | 36 / 37 | 123 / 138 |
| history-closed | gpu (1) | 28 / 28 | 63 / 68 |
| history-closed | network (1) | 7 / 21 | 39 / 41 |
| history-closed | renderer (1) | 0 / 0 | 0 / 79 |
| processing | main (1) | 41 / 47 | 117 / 141 |
| processing | gpu (1) | 28 / 28 | 53 / 63 |
| processing | network (1) | 7 / 7 | 35 / 39 |
| processing | speaker-separation (1) | 7 / 209 | 31 / 261 |
| processing | whisper-server (1) | 783 / 819 | 759 / 779 |
| processing | other (1) | 0 / 0 | 0 / 5 |
| sidecar-idle-timeout | main (1) | 38 / 39 | 86 / 99 |
| sidecar-idle-timeout | gpu (1) | 28 / 28 | 48 / 52 |
| sidecar-idle-timeout | network (1) | 7 / 7 | 33 / 34 |
| sidecar-idle-timeout | whisper-server (1) | 751 / 751 | 618 / 619 |
| idle-after-meeting | main (1) | 38 / 38 | 91 / 92 |
| idle-after-meeting | gpu (1) | 28 / 28 | 48 / 49 |
| idle-after-meeting | network (1) | 7 / 7 | 33 / 33 |

## Budget (phys_footprint)

| Budget | Measured | Limit | Met |
| --- | --- | --- | --- |
| Idle (menu bar only) | 72 MB steady (idle-after-meeting) | 150 MB | yes |
| During a Meeting (all processes) | 1065 MB peak (processing) | 2560 MB | yes |

## Left behind

- End of history-closed vs. end of idle: nothing
- End of idle-after-meeting vs. end of idle: nothing

Meeting reached `ready` (Summary failed: No OpenRouter API key: add it in Settings and generate the Summary again).
