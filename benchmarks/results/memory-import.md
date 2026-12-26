# Memory benchmark

2026-12-26, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6, Whisper model ggml-large-v3-turbo-q5_0.bin.
Load average before/after: 3.52 4.09 7.13 / 1.59 3.12 5.44; other whisper-server processes on the machine: 2 / 2. Meeting: 168 s clip imported as a file (no live recording).

Values are MB, **steady (median) / peak** over each phase, sampled every second. phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.

## Totals per phase

| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |
| --- | --- | --- | --- | --- | --- |
| startup | launch, until the app settles | 46 / 75 | 46 / 75 | 206 / 230 | 206 / 230 |
| idle | menu bar only | 46 / 46 | 46 / 46 | 184 / 185 | 184 / 185 |
| history-open | history window open | 105 / 196 | 105 / 196 | 328 / 376 | 328 / 376 |
| history-closed | history window closed | 63 / 64 | 63 / 64 | 247 / 323 | 247 / 323 |
| call-detection | menu bar only with "Offer to record calls" on: its helper waits for calls | 64 / 64 | 67 / 68 | 208 / 237 | 218 / 251 |
| processing | importing the 168 s clip: Final Transcript, Speaker separation, Summary | 67 / 270 | 908 / 1057 | 151 / 201 | 958 / 1130 |
| sidecar-idle-timeout | waiting for whisper-server's idle timeout | 65 / 67 | 816 / 823 | 137 / 154 | 798 / 833 |
| indexing | search by meaning embeds the Meeting, once whisper-server has stopped | 65 / 65 | 81 / 213 | 114 / 114 | 183 / 319 |
| searching | 4 searches by words and meaning, then the embedding process's idle timeout | 65 / 67 | 163 / 189 | 112 / 126 | 204 / 323 |
| idle-after-meeting | menu bar only again, sidecars gone | 65 / 65 | 65 / 65 | 113 / 120 | 113 / 120 |
| mcp-connected | an assistant connected to the MCP server, calling its tools, for 30 s | 65 / 65 | 88 / 89 | 112 / 114 | 175 / 195 |
| mcp-disconnected | the assistant disconnected: the MCP server exits | 65 / 65 | 65 / 65 | 112 / 112 | 112 / 112 |

## Per process

| Phase | Process (count) | Footprint | RSS |
| --- | --- | --- | --- |
| startup | main (1) | 30 / 30 | 116 / 126 |
| startup | gpu (1) | 10 / 38 | 53 / 61 |
| startup | network (1) | 6 / 6 | 37 / 43 |
| idle | main (1) | 30 / 30 | 101 / 101 |
| idle | gpu (1) | 10 / 10 | 49 / 50 |
| idle | network (1) | 6 / 6 | 35 / 35 |
| history-open | main (1) | 42 / 42 | 133 / 148 |
| history-open | gpu (1) | 33 / 122 | 68 / 84 |
| history-open | network (1) | 7 / 7 | 40 / 42 |
| history-open | renderer (1) | 24 / 25 | 88 / 102 |
| history-closed | main (1) | 39 / 39 | 139 / 143 |
| history-closed | gpu (1) | 17 / 28 | 66 / 68 |
| history-closed | network (1) | 7 / 22 | 40 / 41 |
| history-closed | renderer (1) | 0 / 0 | 0 / 80 |
| call-detection | main (1) | 39 / 40 | 109 / 135 |
| call-detection | gpu (1) | 17 / 17 | 60 / 63 |
| call-detection | network (1) | 7 / 7 | 38 / 39 |
| call-detection | call-watcher (1) | 4 / 4 | 10 / 14 |
| processing | main (1) | 43 / 45 | 88 / 105 |
| processing | gpu (1) | 17 / 17 | 40 / 58 |
| processing | network (1) | 7 / 210 | 24 / 38 |
| processing | speaker-separation (1) | 0 / 209 | 0 / 253 |
| processing | whisper-server (1) | 793 / 851 | 755 / 805 |
| processing | other (1) | 0 / 0 | 0 / 7 |
| sidecar-idle-timeout | main (1) | 40 / 43 | 74 / 90 |
| sidecar-idle-timeout | gpu (1) | 17 / 17 | 40 / 41 |
| sidecar-idle-timeout | network (1) | 7 / 7 | 24 / 25 |
| sidecar-idle-timeout | search-by-meaning (1) | 0 / 10 | 0 / 1 |
| sidecar-idle-timeout | whisper-server (1) | 751 / 756 | 660 / 678 |
| indexing | main (1) | 41 / 41 | 67 / 68 |
| indexing | gpu (1) | 17 / 17 | 26 / 26 |
| indexing | network (1) | 7 / 7 | 21 / 21 |
| indexing | search-by-meaning (1) | 16 / 147 | 69 / 205 |
| searching | main (1) | 41 / 43 | 67 / 77 |
| searching | gpu (1) | 17 / 17 | 26 / 27 |
| searching | network (1) | 7 / 7 | 19 / 21 |
| searching | search-by-meaning (1) | 97 / 124 | 92 / 202 |
| idle-after-meeting | main (1) | 41 / 41 | 67 / 72 |
| idle-after-meeting | gpu (1) | 17 / 17 | 26 / 27 |
| idle-after-meeting | network (1) | 7 / 7 | 20 / 21 |
| mcp-connected | main (1) | 41 / 41 | 66 / 69 |
| mcp-connected | gpu (1) | 17 / 17 | 26 / 26 |
| mcp-connected | network (1) | 7 / 7 | 20 / 20 |
| mcp-connected | mcp-server (1) | 23 / 24 | 63 / 81 |
| mcp-disconnected | main (1) | 41 / 41 | 66 / 66 |
| mcp-disconnected | gpu (1) | 17 / 17 | 27 / 27 |
| mcp-disconnected | network (1) | 7 / 7 | 20 / 20 |

## Budget (phys_footprint)

| Budget | Measured | Limit | Met |
| --- | --- | --- | --- |
| Idle (menu bar only) | 67 MB steady (call-detection) | 150 MB | yes |
| During a Meeting (all processes) | 1057 MB peak (processing) | 2560 MB | yes |
| Search by meaning (embedding process) | 147 MB peak (indexing) | 300 MB | yes |
| MCP server, assistant connected | 23 MB steady (mcp-connected) | 80 MB | yes |
| Call detection helper | 4 MB peak (call-detection) | 10 MB | yes |

## Left behind

- End of history-closed vs. end of idle: nothing
- End of call-detection vs. end of idle: 1 call-watcher
- End of idle-after-meeting vs. end of idle: nothing
- End of mcp-disconnected vs. end of idle-after-meeting: nothing

Meeting reached `ready` (Summary failed: No OpenRouter API key: add it in Settings and generate the Summary again).

**Note:** call detection helper: 0.00 s of CPU over 30 s idle (0.00%).
