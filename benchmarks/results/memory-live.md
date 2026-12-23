# Memory benchmark

2026-12-23, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6, Whisper model ggml-large-v3-turbo-q5_0.bin.
Load average before/after: 4.21 4.98 10.46 / 6.36 11.02 12.18; other whisper-server processes on the machine: 0 / 0. Meeting: 168 s clip recorded live as system audio.

Values are MB, **steady (median) / peak** over each phase, sampled every second. phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.

## Totals per phase

| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |
| --- | --- | --- | --- | --- | --- |
| startup | launch, until the app settles | 45 / 73 | 45 / 73 | 202 / 227 | 202 / 227 |
| idle | menu bar only | 45 / 45 | 45 / 45 | 183 / 201 | 183 / 201 |
| history-open | history window open | 99 / 192 | 99 / 192 | 187 / 357 | 187 / 357 |
| history-closed | history window closed | 71 / 92 | 71 / 92 | 92 / 106 | 92 / 106 |
| recording | recording 168 s of system audio (`afplay`), Provisional Transcript on (**capture blocked**, see below) | 181 / 363 | 850 / 1133 | 127 / 455 | 748 / 1257 |
| processing | Final Transcript, Speaker separation, Summary | 89 / 89 | 758 / 758 | 108 / 108 | 722 / 722 |
| sidecar-idle-timeout | waiting for whisper-server's idle timeout | 75 / 76 | 744 / 745 | 115 / 128 | 728 / 742 |
| idle-after-meeting | menu bar only again, sidecars gone | 75 / 75 | 75 / 75 | 114 / 114 | 114 / 114 |

## Per process

| Phase | Process (count) | Footprint | RSS |
| --- | --- | --- | --- |
| startup | main (1) | 28 / 28 | 112 / 123 |
| startup | gpu (1) | 10 / 38 | 52 / 61 |
| startup | network (1) | 6 / 6 | 37 / 43 |
| idle | main (1) | 28 / 28 | 99 / 112 |
| idle | gpu (1) | 10 / 10 | 50 / 52 |
| idle | network (1) | 6 / 6 | 35 / 37 |
| history-open | main (1) | 39 / 39 | 87 / 142 |
| history-open | gpu (1) | 31 / 122 | 45 / 84 |
| history-open | network (1) | 7 / 7 | 30 / 42 |
| history-open | renderer (1) | 22 / 24 | 39 / 90 |
| history-closed | main (1) | 36 / 36 | 54 / 63 |
| history-closed | gpu (1) | 28 / 28 | 25 / 28 |
| history-closed | network (1) | 7 / 7 | 13 / 14 |
| history-closed | renderer (1) | 0 / 21 | 0 / 14 |
| recording | main (1) | 41 / 43 | 54 / 109 |
| recording | gpu (1) | 84 / 259 | 24 / 87 |
| recording | network (1) | 7 / 7 | 13 / 21 |
| recording | audio (1) | 8 / 8 | 17 / 46 |
| recording | renderer (2) | 41 / 45 | 38 / 194 |
| recording | whisper-server (1) | 669 / 770 | 621 / 802 |
| processing | main (1) | 41 / 41 | 45 / 45 |
| processing | gpu (1) | 22 / 22 | 17 / 17 |
| processing | network (1) | 18 / 18 | 10 / 10 |
| processing | audio (1) | 8 / 8 | 11 / 11 |
| processing | renderer (2) | 0 / 0 | 25 / 25 |
| processing | whisper-server (1) | 669 / 669 | 613 / 613 |
| sidecar-idle-timeout | main (1) | 40 / 41 | 61 / 72 |
| sidecar-idle-timeout | gpu (1) | 20 / 20 | 27 / 29 |
| sidecar-idle-timeout | network (1) | 7 / 7 | 12 / 12 |
| sidecar-idle-timeout | audio (1) | 8 / 8 | 13 / 14 |
| sidecar-idle-timeout | whisper-server (1) | 669 / 669 | 614 / 614 |
| idle-after-meeting | main (1) | 40 / 40 | 62 / 63 |
| idle-after-meeting | gpu (1) | 20 / 20 | 26 / 26 |
| idle-after-meeting | network (1) | 7 / 7 | 12 / 12 |
| idle-after-meeting | audio (1) | 8 / 8 | 14 / 14 |

## Budget (phys_footprint)

| Budget | Measured | Limit | Met |
| --- | --- | --- | --- |
| Idle (menu bar only) | 75 MB steady (idle-after-meeting) | 150 MB | yes |
| During a Meeting (all processes) | 1133 MB peak (recording) | 2560 MB | yes |

## Left behind

- End of history-closed vs. end of idle: nothing
- End of idle-after-meeting vs. end of idle: 1 audio

Meeting reached `ready`.

**Note:** the capture never opened (a macOS permission prompt was waiting), so the Meeting recorded no audio: the recording phase has no provisional transcription and processing had nothing to transcribe. Window and sidecar teardown were still measured.
