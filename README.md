# Meeting Copilot

A local-first, bot-free meeting assistant for macOS. It captures your meetings on any platform (Meet, Zoom, Teams…) without putting a bot in the room, transcribes them **on your Mac** with whisper.cpp, and hands back what matters.

Notes taken by hand during meetings are incomplete, and the alternatives either add a visible bot to the meeting, send the audio to a cloud service (unacceptable for client meetings), or run a local LLM that eats several GB of RAM on a 16 GB Mac. Meeting Copilot keeps the audio on the machine, keeps the idle app small, and is built entirely on open source.

> **Status: early MVP.** You can import an audio file (mp3, m4a, wav) and get its Final Transcript, with timestamps, in a history window, search every Meeting's title and transcript, and delete a Meeting with everything produced from it. Live recording, the floating transcript window, Speaker separation and Summaries (Decisions, Action Items and Open Questions with evidence) are on the roadmap in [`.scratch/mvp/`](.scratch/mvp/).

## Demo

Open the history window, click **Import audio…** and pick a file. Its Meeting moves from _Transcribing_ to _Ready_ and shows the Final Transcript as timestamped Segments (below: the synthetic test clip).

![History window showing an imported Meeting and its Final Transcript](docs/images/history-window.png)

Type in the search box to find Meetings by title or by what was said: accents and case don't matter and results show while you type, with the matched words highlighted. Clicking a result opens the Meeting scrolled to the matching Segment, highlighted. **Delete…** in a Meeting asks for confirmation, then removes the Meeting, its transcript, its search entries and any audio still on disk.

More screenshots and GIFs will come with live recording.

## Stack

| Technology | Why |
| --- | --- |
| **Electron + TypeScript** | One language for capture, UI and the AI pipeline. Electron's own loopback capture (Core Audio Tap, macOS 14.2+) records system audio without a native helper ([ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)). |
| **electron-vite + React** | Fast HMR and one config for main, preload and renderer; React for the windows. |
| **whisper.cpp (`whisper-server`)** | Local transcription with Metal on Apple Silicon. Runs as a sidecar process that only lives while there is work, so the model (~0.8 GB loaded) is not held in memory all day ([ADR 0001](docs/adr/0001-audio-never-leaves-the-machine.md), [ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)). |
| **Whisper large-v3-turbo (q5_0) + Silero VAD** | Multilingual (Portuguese with English mixed in) and fast on the M-series GPU. The 5-bit quantized build was picked over the f16 one by measurement (see [Decisions](#decisions-and-learnings)); VAD skips silence. |
| **SQLite via `node:sqlite`** | Built into Node and Electron, so no native addon to rebuild per Electron version (see [Decisions](#decisions-and-learnings)). |
| **SQLite FTS5** | Full-text search inside the same database, with no search server or extra dependency. The `unicode61 remove_diacritics 2` tokenizer folds accents and case, which matters for Portuguese ("orcamento" finds "orçamento"). |
| **`afconvert`** | Ships with macOS and decodes mp3/m4a/wav to the 16 kHz mono WAV Whisper wants, so there is no ffmpeg dependency. |
| **Vitest** | Fast TypeScript tests in plain Node, driving the engine without Electron. Two projects: engine tests in Node, renderer tests in jsdom. |
| **Testing Library + jsdom** | Renderer tests check what the User sees and does, against a fake preload API. jsdom over happy-dom because it follows the DOM spec more closely and is what Testing Library is built and documented against; the speed difference does not matter at this size. |
| **`@vitest/coverage-v8`** | Coverage from V8's built-in counters, with no instrumentation step, enforced as a gate per area. |

## Architecture

Two layers. The **Meeting engine** (`src/engine/`) is plain TypeScript with no Electron dependency and owns all domain behavior. The **Electron shell** (`src/main/`, `src/preload/`, `src/renderer/`) only renders UI and forwards calls and events; its IPC handlers contain no domain logic.

```mermaid
flowchart LR
  subgraph Renderer["Renderer (React)"]
    HW[History window]
  end
  subgraph Main["Electron main process"]
    IPC[Thin IPC bridge]
    subgraph Engine["Meeting engine (no Electron)"]
      ME[Meeting engine API]
      DEC[Audio decoder<br/>afconvert]
      TR[Transcriber]
      SC[whisper-server sidecar<br/>lifecycle]
      ST[(SQLite store<br/>node:sqlite)]
    end
  end
  WS[[whisper-server<br/>child process]]

  HW -- "preload: list / get / search / delete / import" --> IPC
  IPC -- commands & queries --> ME
  ME -- events --> IPC -- "engine:event" --> HW
  ME --> DEC
  ME --> TR --> SC -- "HTTP POST /inference<br/>localhost" --> WS
  ME --> ST
```

**Engine interface** (`src/engine/index.ts`): commands in, events and queries out.

- `importFile(path)` creates an imported Meeting and produces its Final Transcript in the background.
- `listMeetings()`, `getMeeting(id)` (with the Final Transcript Segments).
- `searchMeetings(query)` returns hits on titles and Final Transcript Segments, best first: the Meeting, where it matched (the title, or a Segment with its id and start time) and an excerpt split into plain and matched parts.
- `renameMeeting(id, title)` sets a Meeting's title (trimmed, never blank); search follows it.
- `deleteMeeting(id)` deletes the Meeting and everything produced from it, including its audio files, and emits `meeting-deleted`.
- `subscribe(listener)` emits `meeting-stage-changed` (`transcribing`, `ready`, `failed` with a reason), `meeting-deleted`, plus `transcriber-started` / `transcriber-stopped` (`idle`, `crashed`, `closed`).
- `close()` stops the sidecar, lets in-flight work settle and closes the database.

**whisper-server lifecycle**: started on demand on a free localhost port (with a 60 s readiness timeout, since the very first start on a Mac compiles Metal shaders for several seconds), reused while there is work, stopped after an idle timeout (3 minutes by default). If it crashes, the Meeting fails with a reason and the app keeps running.

```
src/
  engine/     Meeting engine: store, decoder, transcriber, sidecar (no Electron)
  main/       Electron main process: app lifecycle, windows, IPC bridge
  preload/    Sandboxed bridge exposing window.meetingCopilot
  renderer/   React history window
  shared/     IPC contract and model list shared across layers
scripts/      setup-models.mts
tests/        Engine integration tests, renderer component tests, fixtures and test support
```

The domain vocabulary (Meeting, Segment, Channel, Speaker, Final Transcript…) is defined in [`GLOSSARY.md`](GLOSSARY.md); architectural decisions live in [`docs/adr/`](docs/adr/).

## How to run

### Prerequisites

- macOS 14.2 or newer on Apple Silicon
- Node.js 24+ and npm
- whisper.cpp: `brew install whisper.cpp` (provides `whisper-server`)
- About 600 MB of free disk space for the models (1.1 GB with the optional test model)

No Xcode, cmake or ffmpeg needed.

### Install and set up

```bash
git clone https://github.com/marcostulioo/meeting-copilot.git
cd meeting-copilot
npm install                # also downloads the Electron binary
npm run setup:models       # Whisper large-v3-turbo (q5_0) + Silero VAD
```

`setup:models` downloads into `~/Library/Application Support/Meeting Copilot/models/`, skipping files that are already there. Add `-- --with-test-model` to also fetch the smaller `ggml-small.bin` the tests prefer.

### Environment variables

All optional. Copy [`.env.example`](.env.example) to `.env` to override:

| Variable | Default |
| --- | --- |
| `WHISPER_SERVER_PATH` | `/opt/homebrew/bin/whisper-server`, then `PATH` |
| `MEETING_COPILOT_WHISPER_MODEL` | `<app data>/models/ggml-large-v3-turbo-q5_0.bin` |
| `MEETING_COPILOT_TEST_WHISPER_MODEL` | `<app data>/models/ggml-small.bin`, then the app's model |

### Commands

```bash
npm run dev         # run the app from source with HMR
npm run build       # typecheck and build to out/
npm start           # run the built app
npm run typecheck   # main/engine and renderer
```

The app stores its data (SQLite database, models) in `~/Library/Application Support/Meeting Copilot/`.

**Troubleshooting:** if `npm run dev` builds the main and preload scripts but never opens the window, Vite's native file watcher is stalled. Run `VITE_USE_POLLING=1 npm run dev` to use a polling watcher instead.

## Tests

```bash
npm test               # run once (the fast loop for TDD)
npm run test:watch     # watch mode
npm run test:coverage  # run once with coverage; fails below the thresholds
```

The suite is split into two [Vitest projects](https://vitest.dev/guide/projects):

- **engine** (`tests/engine/`, Node): drives the Meeting engine through its public interface only, with a real `whisper-server`, real SQLite in a temp folder and a short synthetic Portuguese clip (`tests/fixtures/planning-pt-br.m4a`, generated with macOS `say`) instead of any real meeting. Tests that need a Whisper model **skip with a message** when none is installed. Run `npm run setup:models` first. Answers a real model never gives (errors, HTTP failures, invalid JSON, a crash while starting, blank Segments, a slow answer) come from a small fake `whisper-server` (`tests/support/fake-whisper-server.mjs`) that takes the same flags. Search and deletion tests use it too, so each imported Meeting says exactly what the test chose. These tests, like the undecodable file and the missing model, need no model and always run.
- **renderer** (`tests/renderer/`, jsdom): renders the history window with Testing Library against an in-memory fake of the preload API (`window.meetingCopilot`, the contract in `src/shared/ipc.ts`), then checks what the User sees: the empty state, the list of Meetings with their stage, the Final Transcript, import feedback, live stage updates pushed by the engine, search results that open the matching Segment, and deletion with confirmation.

**Coverage gate.** `npm run test:coverage` fails when coverage drops below these thresholds (set in `vitest.config.mts`, never lowered to land a change):

| Area | Lines / statements / functions | Branches |
| --- | --- | --- |
| Meeting engine (`src/engine`) | ≥ 90% | ≥ 80% |
| Renderer (`src/renderer`) | ≥ 80% | ≥ 80% |

The gate assumes the models are installed (`npm run setup:models`): without a Whisper model the model-dependent engine tests skip, engine branch coverage drops below 80% and the gate fails on purpose rather than passing on a partial run.

The Electron main process, preload and IPC wiring (`src/main`, `src/preload`, `src/shared`) and entry files are excluded on purpose: they stay thin and hold no domain logic. The HTML report is written to `coverage/index.html`.

## Decisions and learnings

- **SQLite driver: built-in `node:sqlite` instead of `better-sqlite3`.** The engine has to run in Electron's main process and in plain Node under Vitest. `better-sqlite3` is a native addon that must be rebuilt against Electron's ABI on every Electron upgrade, which in turn means a different binary for tests. Electron 45 ships Node 24 with `node:sqlite` (SQLite 3.54, FTS5 included), so the same code runs everywhere with nothing to compile. The trade-off is an API still marked experimental in Node, and a synchronous one, which is fine for a single-user local database.
- **Quantized model by default: `ggml-large-v3-turbo-q5_0` instead of the f16 `ggml-large-v3-turbo`.** Measured on the M5 during the prototype, it was faster (6.4 s vs 9.1 s for a 168 s file; 0.96 s vs 1.2 s per 5 s chunk), just as accurate (WER 5.8% vs 6.6% on the test clip) and used about 0.8 GB instead of 1.8 GB. Any other ggml model can be used through `MEETING_COPILOT_WHISPER_MODEL`.
- **whisper-server as an on-demand sidecar, not a Node addon** ([ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)). The model's memory lives in a separate process that exits after an idle timeout, and a Whisper crash fails one Meeting instead of the app. When the server dies, the HTTP socket usually breaks before the exit is reported, so the engine waits briefly for the exit and reports the crash, not a bare `ECONNRESET`.
- **Decoding with `afconvert` behind an `AudioDecoder` interface.** whisper-server's `--convert` needs ffmpeg. macOS already ships a decoder, and the interface leaves room for another implementation later.
- **Streaming multipart over `node:http` instead of `fetch`.** Transcribing a long Meeting can take longer than `fetch`'s default headers timeout, and streaming avoids loading a large WAV into memory.
- **The engine reports whisper-server's lifecycle as events** (`transcriber-started`, `transcriber-stopped` with `idle` / `crashed` / `closed`). They are not in the original event list of the spec, but they make ADR 0002's "only lives while needed" guarantee observable through the public interface, so tests verify it without reaching into internals, and the memory benchmark can use them later.
- **Imported Meetings have no Channel and no Speaker.** Speaker separation comes later; until then the labels stay honest about what is known.
- **One test seam.** Tests never reach into the store or the sidecar; they import files and observe events and queries, so the internals can be refactored freely.
- **A fake whisper-server process instead of mocking the transcriber.** The engine's own seam stays the only one; the double sits at the process boundary, and the file passed as `--model` tells it how to answer, so each test sets up its own behavior without environment variables.
- **Search with FTS5, kept in sync by triggers.** Final Segments are indexed in an external-content FTS5 table (`segments_fts`, the text stays only in `segments`, rowid = segment id); text that belongs to the whole Meeting goes in `meeting_text_fts`, one row per field (today the title). SQL triggers on `segments` and `meetings` update both, so every write path (a new Final Transcript, a rename, a delete) keeps the index right without code remembering to. User Notes will be one more field in `meeting_text_fts` with their own triggers, with no change to the search query. Title matches are listed before Segment matches; each group is ordered by FTS5's bm25 rank.
- **User input never reaches FTS5 as syntax.** The query is cut into words (letters, digits and marks, like the tokenizer), and each becomes a quoted prefix term (`"orça"*`), all required. `AND`, `NEAR(`, quotes or `title:` are just words, so a typed query can't raise an FTS5 syntax error, and prefixes make results appear while typing. The trade-off: no phrase or OR search, and all words must be in the same Segment (or the title).
- **Deletion cascades through foreign keys.** Everything attached to a Meeting references `meetings(id)` with `ON DELETE CASCADE` (Segments today; Summary, User Notes and Speaker renames must follow the same pattern), and the search triggers clean the index, so deleting a Meeting is one `DELETE`. Audio files are removed by the engine, and a Meeting deleted while it is still being transcribed is dropped quietly when its job ends.
- **Coverage gate per area, not global.** A global number would let well-covered engine code hide an untested window. Some engine branches stay uncovered on purpose because the public interface cannot reach them (for example, WAV header checks that only fail if `afconvert` writes a broken file).

**Next:** live recording from the menu bar, the Provisional Transcript window, Summaries via OpenRouter, User Notes (searchable), export and Speaker separation (see [`.scratch/mvp/spec.md`](.scratch/mvp/spec.md)). A Meeting interrupted by a hard crash during transcription currently stays in _Transcribing_. Recovering interrupted Meetings is a planned ticket.

## Privacy

Audio never leaves your Mac ([ADR 0001](docs/adr/0001-audio-never-leaves-the-machine.md)). whisper-server listens only on `127.0.0.1`. Recording other people without their knowledge may be regulated where you live; follow local law and your company's policies.
