# Memory benchmark

2026-12-24, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6, Whisper model ggml-large-v3-turbo-q5_0.bin.
Load average before/after: 3.19 3.97 5.43 / 5.21 4.66 5.25; other whisper-server processes on the machine: 0 / 0. Meeting: 168 s clip recorded live as system audio.

Values are MB, **steady (median) / peak** over each phase, sampled every second. phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.

## Totals per phase

| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |
| --- | --- | --- | --- | --- | --- |
| startup | launch, until the app settles | 45 / 73 | 45 / 73 | 204 / 226 | 204 / 226 |
| idle | menu bar only | 45 / 45 | 45 / 45 | 182 / 204 | 182 / 204 |
| history-open | history window open | 99 / 192 | 99 / 192 | 312 / 375 | 312 / 375 |
| history-closed | history window closed | 71 / 72 | 71 / 72 | 241 / 247 | 243 / 320 |
| recording | recording 168 s of system audio (`afplay`), Provisional Transcript on (**capture blocked**, see below) | 185 / 369 | 853 / 1066 | 428 / 496 | 1086 / 1189 |
| processing | Final Transcript, Speaker separation, Summary | 77 / 77 | n/a | 274 / 274 | 1086 / 1086 |
| sidecar-idle-timeout | waiting for whisper-server's idle timeout | 76 / 77 | 744 / 746 | 250 / 276 | 907 / 933 |
| idle-after-meeting | menu bar only again, sidecars gone | 76 / 76 | 76 / 76 | 255 / 257 | 255 / 257 |

## Per process

| Phase | Process (count) | Footprint | RSS |
| --- | --- | --- | --- |
| startup | main (1) | 28 / 29 | 114 / 123 |
| startup | gpu (1) | 10 / 38 | 53 / 61 |
| startup | network (1) | 6 / 6 | 38 / 43 |
| idle | main (1) | 28 / 28 | 98 / 114 |
| idle | gpu (1) | 10 / 10 | 50 / 53 |
| idle | network (1) | 6 / 6 | 35 / 37 |
| history-open | main (1) | 39 / 39 | 126 / 148 |
| history-open | gpu (1) | 30 / 122 | 65 / 84 |
| history-open | network (1) | 7 / 7 | 41 / 42 |
| history-open | renderer (1) | 22 / 24 | 84 / 100 |
| history-closed | main (1) | 36 / 37 | 135 / 138 |
| history-closed | gpu (1) | 28 / 28 | 66 / 68 |
| history-closed | network (1) | 7 / 7 | 40 / 41 |
| history-closed | other (1) | 0 / 0 | 0 / 80 |
| recording | main (1) | 42 / 44 | 125 / 151 |
| recording | gpu (1) | 85 / 263 | 69 / 95 |
| recording | network (1) | 7 / 7 | 39 / 41 |
| recording | audio (1) | 8 / 8 | 37 / 40 |
| recording | renderer (2) | 43 / 48 | 158 / 171 |
| recording | whisper-server (1) | 668 / 697 | 658 / 693 |
| processing | main (1) | 42 / 42 | 128 / 128 |
| processing | gpu (1) | 20 / 20 | 69 / 69 |
| processing | network (1) | 7 / 7 | 40 / 40 |
| processing | audio (1) | 8 / 8 | 37 / 37 |
| processing | whisper-server (1) | 668 / 668 | 656 / 656 |
| processing | other (2) | n/a | 156 / 156 |
| sidecar-idle-timeout | main (1) | 41 / 42 | 111 / 129 |
| sidecar-idle-timeout | gpu (1) | 20 / 20 | 64 / 70 |
| sidecar-idle-timeout | network (1) | 7 / 7 | 39 / 40 |
| sidecar-idle-timeout | audio (1) | 8 / 8 | 37 / 38 |
| sidecar-idle-timeout | whisper-server (1) | 668 / 668 | 656 / 656 |
| idle-after-meeting | main (1) | 41 / 41 | 116 / 117 |
| idle-after-meeting | gpu (1) | 20 / 20 | 64 / 64 |
| idle-after-meeting | network (1) | 7 / 7 | 38 / 38 |
| idle-after-meeting | audio (1) | 8 / 8 | 38 / 38 |

## Budget (phys_footprint)

| Budget | Measured | Limit | Met |
| --- | --- | --- | --- |
| Idle (menu bar only) | 76 MB steady (idle-after-meeting) | 150 MB | yes |
| During a Meeting (all processes) | 1066 MB peak (recording) | 2560 MB | yes |

## Left behind

- End of history-closed vs. end of idle: nothing
- End of idle-after-meeting vs. end of idle: 1 audio

Meeting reached `ready`.

**Note:** the capture never opened (a macOS permission prompt was waiting), so the Meeting recorded no audio: the recording phase has no provisional transcription and processing had nothing to transcribe. Window and sidecar teardown were still measured.
