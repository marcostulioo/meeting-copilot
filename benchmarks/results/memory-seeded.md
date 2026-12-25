# Memory benchmark

2026-12-25, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6, Whisper model ggml-large-v3-turbo-q5_0.bin.
Load average before/after: 6.12 9.47 10.48 / 30.96 15.57 12.58; other whisper-server processes on the machine: 1 / 3. Meetings: 30 written to the database before launch (no recording or import).

Values are MB, **steady (median) / peak** over each phase, sampled every second. phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.

## Totals per phase

| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |
| --- | --- | --- | --- | --- | --- |
| startup | launch, until the app settles | 46 / 74 | 46 / 74 | 185 / 226 | 185 / 226 |
| idle | menu bar only | 46 / 46 | 46 / 46 | 183 / 184 | 183 / 184 |
| history-open | history window open | 132 / 221 | 132 / 221 | 304 / 322 | 304 / 322 |
| history-closed | history window closed | 62 / 64 | 62 / 64 | 215 / 303 | 215 / 303 |
| mcp-connected | an assistant connected to the MCP server, calling its tools, for 30 s | 62 / 62 | 91 / 93 | 63 / 94 | 101 / 135 |
| mcp-disconnected | the assistant disconnected: the MCP server exits | 62 / 62 | 62 / 62 | 46 / 48 | 46 / 48 |

## Per process

| Phase | Process (count) | Footprint | RSS |
| --- | --- | --- | --- |
| startup | main (1) | 29 / 29 | 101 / 122 |
| startup | gpu (1) | 10 / 39 | 49 / 61 |
| startup | network (1) | 6 / 6 | 35 / 43 |
| idle | main (1) | 29 / 29 | 100 / 100 |
| idle | gpu (1) | 10 / 10 | 49 / 50 |
| idle | network (1) | 6 / 6 | 35 / 35 |
| history-open | main (1) | 40 / 41 | 115 / 124 |
| history-open | gpu (1) | 51 / 141 | 60 / 70 |
| history-open | network (1) | 7 / 7 | 31 / 33 |
| history-open | renderer (1) | 30 / 34 | 96 / 97 |
| history-closed | main (1) | 38 / 38 | 121 / 121 |
| history-closed | gpu (1) | 17 / 34 | 61 / 61 |
| history-closed | network (1) | 7 / 30 | 33 / 33 |
| history-closed | renderer (1) | 0 / 0 | 0 / 92 |
| mcp-connected | main (1) | 38 / 38 | 27 / 44 |
| mcp-connected | gpu (1) | 17 / 17 | 21 / 32 |
| mcp-connected | network (1) | 7 / 7 | 15 / 18 |
| mcp-connected | mcp-server (1) | 28 / 31 | 43 / 68 |
| mcp-connected | other (1) | 0 / 0 | 0 / 32 |
| mcp-disconnected | main (1) | 38 / 38 | 20 / 22 |
| mcp-disconnected | gpu (1) | 17 / 17 | 15 / 15 |
| mcp-disconnected | network (1) | 7 / 7 | 10 / 11 |

## Budget (phys_footprint)

| Budget | Measured | Limit | Met |
| --- | --- | --- | --- |
| Idle (menu bar only) | 62 MB steady (history-closed) | 150 MB | yes |
| MCP server, assistant connected | 28 MB steady (mcp-connected) | 80 MB | yes |

## Left behind

- End of history-closed vs. end of idle: nothing
- End of mcp-disconnected vs. end of history-closed: nothing
