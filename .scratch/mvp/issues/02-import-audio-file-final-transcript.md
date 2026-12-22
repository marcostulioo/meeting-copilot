# 02: Import an audio file and see its Final Transcript

**What to build:** the first end-to-end tracer bullet. The User imports an audio file (mp3, m4a, wav) from the history window, and the Meeting appears in the list, moves through its stages, and shows its Final Transcript as Segments with timestamps. This ticket also lays the foundation everything else builds on: the electron-vite + React + TypeScript app, Vitest, the Electron-free Meeting engine with its SQLite store, the `whisper-server` sidecar started on demand and stopped after an idle timeout, and a setup script that downloads the models. The README gets its first version (what it is, prerequisites, how to run, how to test).

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Engine (no Electron dependency) imports a file, creates a Meeting (source: imported), emits stage events, and stores Final Transcript Segments; Segments of an imported Meeting carry no Speaker label yet
- [x] `whisper-server` is started by the engine when needed, reused while busy, and stopped after an idle timeout; a crash of the sidecar fails the Meeting with a reason instead of crashing the app
- [x] Setup script downloads the Whisper model (and VAD model) into the app data folder; nothing large is committed
- [x] History window lists Meetings (date, title placeholder, duration, stage) and shows a Meeting's Final Transcript
- [x] Integration tests drive the engine through file import with a short committed fixture and a real `whisper-server`, and skip with a clear message when the model is missing
- [x] README first version, `.env.example`, typecheck and tests pass

## Answer

Done on `feat/02-import-final-transcript`. SQLite via built-in `node:sqlite` (works in Electron 45 / Node 24 with FTS5, no native rebuild). Engine commands so far: `importFile`, `listMeetings`, `getMeeting`, `subscribe`, `close`; events `meeting-stage-changed` plus `transcriber-started`/`transcriber-stopped` (sidecar lifecycle, visible to tests). Default model `ggml-large-v3-turbo-q5_0.bin`. Known gaps for later tickets: a hard crash mid-transcription leaves the Meeting at "transcribing" (07); a SIGKILLed Electron leaves its whisper-server running; small free-port race with no retry; `npm run dev` may need `VITE_USE_POLLING=1` if the FSEvents watcher stalls.
