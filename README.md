# Meeting Copilot

[![CI](https://github.com/marcostulioo/meeting-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/marcostulioo/meeting-copilot/actions/workflows/ci.yml)

A local-first, bot-free meeting assistant for macOS. It captures your meetings on any platform (Meet, Zoom, Teams…) without putting a bot in the room, transcribes them **on your Mac** with whisper.cpp, and hands back what matters.

Notes taken by hand during meetings are incomplete, and the alternatives either add a visible bot to the meeting, send the audio to a cloud service (unacceptable for client meetings), or run a local LLM that eats several GB of RAM on a 16 GB Mac. Meeting Copilot keeps the audio on the machine, keeps the idle app small, and is built entirely on open source.

> **Status: early MVP.** You can import an audio file (mp3, m4a, wav), get its Final Transcript with timestamps and a Summary (Decisions, Action Items and Open Questions, each linked to the Segments that support it) plus a generated title, in a history window. The voices in the file are told apart on your Mac ("Speaker 1", "Speaker 2"…) and you can rename them per Meeting. You can also search every Meeting's title, User Notes and transcript, export a Meeting to Markdown (by hand or automatically to a folder such as an Obsidian vault after each Summary), copy its Summary or transcript, delete a Meeting with everything produced from it, and pick in Settings where Summaries come from (OpenRouter or a local Ollama), the model, the language they are written in and your OpenRouter API key (stored encrypted with the macOS Keychain). You can record a live Meeting from the menu bar icon or the global shortcut (⌥⌘R): the app captures your microphone ("Me") and the system audio of any call app, warns you when a permission is missing or a Channel goes silent, and on stop produces the Final Transcript, with the voices on the system audio told apart as "Speaker 1", "Speaker 2"… ("Others" where they could not be), renamable like an import's, then the Summary and title; the history window shows every stage. A Meeting cut short by a crash or a shutdown is found at the next launch and can be finished from the audio saved so far or discarded. While a Meeting records, a small floating window shows the Provisional Transcript as it is produced, labeled "Me" and "Others", with a stop button and a field for your User Notes, which you can complete later in the Meeting and which the Summary uses as context. The rest of the roadmap is in [`.scratch/mvp/`](.scratch/mvp/).

## Demo

Meeting Copilot lives in the menu bar: idle, it is just an icon (a record button) with no window and no dock icon. **Start Meeting** in its menu, or **⌥⌘R** from any app, starts recording: the icon turns into a red dot with the elapsed time next to it, and **Stop Meeting** (or ⌥⌘R again) ends the Meeting, which then moves through _Transcribing_, _Separating Speakers_ and _Summarizing_ to _Ready_ in the history window (**Open History**). If something keeps the capture from working, the menu lists it under _Recording_, the title gets a ⚠ and a notification says what to do: a missing Microphone or System Audio Recording permission (with where to allow it), a permission prompt still waiting for an answer, a microphone that stopped (unplugged), a silent microphone, or no audio from either Channel. A silent system audio is listed too, without the ⚠ or a notification, since it is normal while nobody else talks. **Quit** while recording keeps the audio saved so far, and the next launch offers to finish that Meeting.

When a live Meeting starts, a small **Provisional Transcript** window opens and floats above other apps (full-screen ones included) without taking focus from the call. It shows the Provisional Transcript a few seconds behind the conversation, each Segment labeled **Me** (your microphone) or **Others** (the system audio) with its time, and keeps the latest one in view unless you scroll up to reread. Drag it by its header; its **Stop Meeting** button stops the recording just like the menu bar does, and the window closes once the Meeting stops, however it was stopped. Below the transcript, a **User Notes** field takes whatever you want to flag ("ask about the support schedule", how a client's name is spelled); it saves itself as you type (when you pause, and before the window closes or the Meeting stops), so a crash loses at most the last second of typing and an interrupted Meeting keeps its notes. Closing it doesn't stop the Meeting, and **Show Provisional Transcript** in the menu bar's menu brings it back. It doesn't add a dock icon. After stop, the Final Transcript (a second, full pass over each Channel) replaces the provisional text in the history window; the provisional text is never searched, exported or summarized.

![Provisional Transcript window during a call: "Me" on the microphone, "Others" on the system audio, and the User Notes typed so far below](docs/images/provisional-transcript-window.png)

Open the history window, click **Import audio…** and pick a file. Its Meeting moves from _Transcribing_ to _Separating Speakers_ to _Summarizing_ to _Ready_ and shows the Final Transcript as timestamped Segments, each with its Speaker when the voice could be told apart (below: the synthetic test clip).

The **Speakers** list above the transcript shows the voices found, in order of appearance. **Rename** one (e.g. "Speaker 2" → "Ana") and the transcript (and so the export) uses the name right away; if the Meeting already has a Summary, a **Regenerate Summary** button appears so Action Item owners use the names too. Giving two Speakers the same name merges them (useful when one person was split in two), and clearing a name gives back the label. In a recorded Meeting the list holds the other side of the call ("Speaker 1"… and "Others", which you can name too, e.g. the one person on a one-on-one call) but never "Me".

Every Meeting has a **User Notes** field above its transcript (while it records, the floating window holds the field), with what you typed in the floating window; complete or fix them there (they save themselves the same way). The Summary reads them as context, so what you flagged is reflected in it, but each item still points only to Segments of the transcript as evidence. Editing the notes of a summarized Meeting brings up the same **Regenerate Summary** button as a Speaker rename (one regeneration covers both).

Once summarized, the Meeting gets a generated title (click **Edit title** to change it) and a Summary above the transcript. Each Decision, Action Item (with owner and due date when they were said) and Open Question shows when it was said; clicking it highlights its evidence Segments in the transcript and scrolls to them. If summarizing fails (no API key, no internet, an answer that doesn't validate), the Meeting is still ready with its Final Transcript and shows **Summary failed** with the reason and a **Generate Summary** button to retry.

![History window showing an imported Meeting and its Final Transcript](docs/images/history-window.png)

Type in the search box to find Meetings by title, by their User Notes or by what was said: accents and case don't matter and results show while you type, with the matched words highlighted. Clicking a result opens the Meeting scrolled to the matching Segment, highlighted. **Delete…** in a Meeting asks for confirmation, then removes the Meeting, its transcript, its search entries and any audio still on disk.

If Meeting Copilot quits while a Meeting is being recorded or transcribed (a crash, a shutdown, the Mac running out of battery), the next launch shows a banner above the list: each interrupted Meeting with how much audio was saved, a **Finish** button that produces its Final Transcript, Summary and title from that audio, and **Discard…**, which asks first and then deletes the Meeting and its audio. A recorded Meeting whose Final Transcript failed keeps its audio and offers **Try again**.

**Export…** saves the Meeting as a Markdown file (the name comes from its date and title, e.g. `2026-12-20 1530 Lançamento da versão nova.md`); **Copy Summary** and **Copy Final Transcript** put that part on the clipboard as Markdown, ready to paste into a chat or an email. In the Settings window, **Export each Meeting after its Summary** asks for a folder the first time and from then on writes every Meeting there as soon as its Summary is ready (and again when it is regenerated). If the folder is gone, the history window's sidebar says so and the Meeting is still ready.

An exported Meeting looks like this (the User Notes section is left out when there are none):

```markdown
# Lançamento da versão nova

- **Date:** 2026-12-20 15:30
- **Duration:** 0:08
- **Speakers:** Me, Speaker 1

## Summary

### Decisions

- Lançar a versão nova na sexta (0:02)

### Action Items

- [ ] Preparar o release notes (owner: Ana, due: quinta) (0:04)

### Open Questions

- O suporte estará pronto? (0:06)

## User Notes

Ask about the support schedule.

## Final Transcript

**[0:00] Me:** Bom dia, vamos falar do lançamento.

**[0:02] Speaker 1:** Decidimos lançar a versão nova na sexta.
```
**Settings…** opens the Settings window. Pick the summary provider: **OpenRouter** (default) with its model and your API key, or **Ollama (offline, on this Mac)** with its base URL (must be on localhost) and model. The key is encrypted with Electron's `safeStorage`, whose key lives in the macOS Keychain, and the window only shows whether one is saved, never the key itself. **Summary language** writes every Summary in the Meeting's main language (default) or in a fixed one, e.g. always Portuguese. Changes apply to the next Summary; each Summary says which provider and model produced it.

![Settings window with OpenRouter selected, the API key saved in the Keychain and Portuguese as the summary language](docs/images/settings-window.png)

## Stack

| Technology | Why |
| --- | --- |
| **Electron `Tray` + `globalShortcut`** | The menu bar icon and the start/stop shortcut, built in. Idle, the app is the tray icon alone (the dock icon only shows while the history or Settings window is open), which keeps it out of the way and small in memory. |
| **AudioWorklet** | Downmixes and resamples each Channel to 16 kHz mono Int16 on the audio thread, in 100 ms frames posted straight to the main process over a `MessagePort`, so frames never wait on the page's main thread. A box-filter average is enough anti-aliasing for speech and needs no DSP library. |
| **Electron + TypeScript** | One language for capture, UI and the AI pipeline. Electron's own loopback capture (Core Audio Tap, macOS 14.2+) records system audio without a native helper ([ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)). |
| **electron-vite + React** | Fast HMR and one config for main, preload and renderer; React for the windows. |
| **whisper.cpp (`whisper-server`)** | Local transcription with Metal on Apple Silicon. Runs as a sidecar process that only lives while there is work, so the model (~0.8 GB loaded) is not held in memory all day ([ADR 0001](docs/adr/0001-audio-never-leaves-the-machine.md), [ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)). |
| **Whisper large-v3-turbo (q5_0) + Silero VAD** | Multilingual (Portuguese with English mixed in) and fast on the M-series GPU. The 5-bit quantized build was picked over the f16 one by measurement (see [Decisions](#decisions-and-learnings)); VAD skips silence. |
| **OpenRouter (open-weight models), plain `fetch`** | Summaries come from an open-weight model over OpenRouter's OpenAI-compatible Chat Completions API, restricted to zero-data-retention endpoints, instead of a local LLM that would eat GBs of RAM ([ADR 0003](docs/adr/0003-summaries-via-openrouter-open-weight-models.md)). One adapter over plain `fetch` serves both OpenRouter and Ollama (offline mode) by base URL; an SDK would add a dependency for one POST request. |
| **Electron `safeStorage`** | Encrypts the OpenRouter API key with a key kept in the macOS Keychain, so the database only ever holds ciphertext. Built into Electron, unlike `keytar` (a deprecated native addon). |
| **JSON Schema structured outputs** | The Summary is requested with `response_format: json_schema` (strict) and validated again in the engine, which also rejects evidence that cites Segments outside the Meeting. |
| **SQLite via `node:sqlite`** | Built into Node and Electron, so no native addon to rebuild per Electron version (see [Decisions](#decisions-and-learnings)). |
| **SQLite FTS5** | Full-text search inside the same database, with no search server or extra dependency. The `unicode61 remove_diacritics 2` tokenizer folds accents and case, which matters for Portuguese ("orcamento" finds "orçamento"). |
| **sherpa-onnx (`sherpa-onnx-node`)** | Offline Speaker separation (diarization) on the CPU, Apache 2.0. Its Node-API addon ships prebuilt per platform and loads unchanged in Node and in Electron's utilityProcess (no rebuild per Electron version). It runs pyannote segmentation 3.0 plus a speaker-embedding model, clustering with a threshold since the number of Speakers is unknown. |
| **3D-Speaker CAM++ (`campplus_sv_zh_en_16k-common_advanced`)** | The speaker-embedding model, chosen by measurement on synthetic Portuguese clips over WeSpeaker ResNet34 (pyannote's own pairing), NeMo TitaNet small and 3D-Speaker ERes2Net: it was the only one that told two similar female voices apart, gave the same result across thresholds 0.4–0.6 and was the fastest (~28 MB, trained on ~200k speakers). See [Decisions](#decisions-and-learnings). |
| **`afconvert`** | Ships with macOS and decodes mp3/m4a/wav to the 16 kHz mono WAV Whisper wants, so there is no ffmpeg dependency. |
| **Vitest** | Fast TypeScript tests in plain Node, driving the engine without Electron. Two projects: engine tests in Node, renderer tests in jsdom. |
| **Testing Library + jsdom** | Renderer tests check what the User sees and does, against a fake preload API. jsdom over happy-dom because it follows the DOM spec more closely and is what Testing Library is built and documented against; the speed difference does not matter at this size. |
| **`@vitest/coverage-v8`** | Coverage from V8's built-in counters, with no instrumentation step, enforced as a gate per area. |
| **macOS `say` + FLEURS (evals)** | Synthetic meetings voiced by the pt-BR voices that ship with macOS (one per Speaker, reproducible timings, no extra install), plus real read speech from Google's [FLEURS](https://huggingface.co/datasets/google/fleurs) (CC BY 4.0) for WER. See [`evals/README.md`](evals/README.md). |

## Architecture

Two layers. The **Meeting engine** (`src/engine/`) is plain TypeScript with no Electron dependency and owns all domain behavior. The **Electron shell** (`src/main/`, `src/preload/`, `src/renderer/`) only renders UI and forwards calls and events; its IPC handlers contain no domain logic.

```mermaid
flowchart LR
  subgraph Renderer["Renderer (React)"]
    HW[History window]
    SW[Settings window]
    LW[Provisional Transcript window<br/>floating, always on top]
  end
  subgraph CaptureWin["Hidden capture window (only while recording)"]
    GUM[getUserMedia<br/>microphone]
    GDM[getDisplayMedia<br/>loopback system audio]
    WL[AudioWorklet per Channel<br/>16 kHz mono Int16]
  end
  subgraph Main["Electron main process"]
    IPC[Thin IPC bridge]
    TRAY[Tray icon + ⌥⌘R]
    RECD[Recorder<br/>state, warnings]
    subgraph Engine["Meeting engine (no Electron)"]
      ME[Meeting engine API]
      DEC[Audio decoder<br/>afconvert]
      REC[Live recording<br/>one WAV per Channel]
      PT[Provisional Transcript<br/>pause-cut chunks, one request at a time]
      TR[Transcriber]
      SC[whisper-server sidecar<br/>lifecycle]
      ST[(SQLite store<br/>node:sqlite)]
      SP[Summary provider<br/>OpenAI-compatible]
      DZ[Diarizer]
      MD[Markdown export<br/>pure renderer]
    end
    DLG[Save dialog<br/>clipboard]
    SS[safeStorage<br/>Keychain-backed]
  end
  WS[[whisper-server<br/>child process]]
  OR[(OpenRouter<br/>ZDR endpoints)]
  OL[(Ollama<br/>offline mode)]

  HW -- "preload: list / get / search / delete / import /<br/>rename / rename Speaker / regenerate Summary / export / copy /<br/>export settings" --> IPC
  GUM --> WL
  GDM --> WL
  WL -- "MessagePort: 100 ms frames" --> RECD
  CaptureWin -- "opened / pending / denied / ended" --> RECD
  TRAY -- "start / stop" --> RECD
  RECD -- "state, elapsed time, warnings" --> TRAY
  RECD -- "startMeeting / appendAudio / stopMeeting" --> ME
  ME -- "channel-silent" --> RECD
  SW -- "preload: get / update Settings,<br/>save / remove API key" --> IPC
  IPC -- commands & queries --> ME
  ME -- "encrypt / decrypt API key" --> SS
  ME -- events --> IPC -- "engine:event" --> HW
  IPC -- "engine:event<br/>(opens it on recording)" --> LW
  LW -- "preload: provisional transcript / stop" --> IPC
  IPC -- "stop (live window)" --> RECD
  TRAY -- "Show Provisional Transcript" --> LW
  REC -- "samples per Channel" --> PT --> TR
  ME --> DEC
  ME --> REC
  ME --> TR --> SC -- "HTTP POST /inference<br/>localhost" --> WS
  ME --> ST
  ME --> DZ -- "WAV path in,<br/>Speaker turns out" --> DW[[Speaker separation<br/>utilityProcess, sherpa-onnx]]
  ME --> MD
  IPC --> DLG
  ME -- "auto-export .md" --> FS[(Export folder<br/>e.g. Obsidian vault)]
  ME --> SP -- "HTTPS: transcript text only<br/>JSON Schema Summary" --> OR
  SP -. "or localhost" .-> OL
```

**Engine interface** (`src/engine/index.ts`): commands in, events and queries out.

- `importFile(path)` creates an imported Meeting and, in the background, produces its Final Transcript, tells its Speakers apart and then produces its Summary.
- `startMeeting()` starts recording a live Meeting (one at a time). `appendAudio(id, channel, samples)` appends 16 kHz mono 16-bit PCM (`Int16Array`) to the `microphone` or `system` Channel; the samples are on disk when it returns, and in the background they feed the Provisional Transcript. `getProvisionalTranscript(id)` returns it so far (e.g. for a window opened mid-Meeting); it is empty once the Final Transcript replaces it. `stopMeeting(id)` ends the recording and, in the background, transcribes each Channel, labels its Segments "Me" (microphone) or "Others" (system audio), merges them by start time, tells the voices on the system audio apart, deletes the audio and summarizes.
- `finishMeeting(id)` finishes a Meeting from the audio saved on disk, exactly as `stopMeeting` would have: for an _interrupted_ Meeting (one interrupted while its Speakers were told apart keeps its Final Transcript and resumes there), and as the retry of a live Meeting whose Final Transcript _failed_ (it kept its audio). Discarding one is `deleteMeeting(id)`.
- `listMeetings()`, `getMeeting(id)` (with the Final Transcript Segments, the Speakers in order of appearance with their current names, the Summary and the User Notes).
- `setUserNotes(id, notes)` replaces a Meeting's User Notes as typed (blank forgets them), at any stage, recording included; they are stored at once, searched, exported, and read by the next Summary as context. Throws for an unknown Meeting.
- `searchMeetings(query)` returns hits on titles, User Notes and Final Transcript Segments, best first (titles, then notes, then Segments): the Meeting, where it matched (the title, the User Notes, or a Segment with its id and start time) and an excerpt split into plain and matched parts.
- `renameMeeting(id, title)` sets a Meeting's title (trimmed, never blank); search follows it, and later Summaries keep it instead of the generated one.
- `renameSpeaker(id, label, name)` names one of the Meeting's Speakers told apart by voice, or "Others" (trimmed; blank gives back the label). The transcript, the export and every later Summary use the name. "Me", the User, is not listed as a Speaker to rename.
- `regenerateSummary(id)` summarizes a ready Meeting again (the retry after "Summary failed", or after renaming Speakers or editing User Notes).
- `getSettings()` returns the Settings (summary provider, OpenRouter model, Ollama base URL and model, summary language) and where the OpenRouter API key comes from (`saved`, `environment` or `missing`), never the key itself. `updateSettings(changes)` validates and stores some of them (one invalid value refuses the whole change) and returns them all; the next Summary uses them.
- `saveOpenRouterApiKey(key)` encrypts the key through the `SecretEncryptor` the engine was given (the app passes Electron's `safeStorage`) and stores only the ciphertext; it is refused when this Mac cannot encrypt. `removeOpenRouterApiKey()` forgets it, falling back to `OPENROUTER_API_KEY` if set.
- `deleteMeeting(id)` deletes the Meeting and everything produced from it (Final Transcript, Summary, search entries, audio files) and emits `meeting-deleted`.
- `exportMarkdown(id)` renders the Meeting as Markdown (title, date, duration, Speakers, Summary with the timestamps of each item's evidence, User Notes when present, Final Transcript with Speaker labels) plus a macOS-safe file name from its date and title; `exportMeeting(id, filePath)` writes it to a file.
- `meetingText(id, 'summary' | 'transcript')` returns just the Summary or the Final Transcript as Markdown, for the clipboard.
- `getExportSettings()` / `setExportSettings({ autoExport, folder })` read and persist auto-export (off by default; turning it on needs an absolute folder). While on, every Summary writes the Meeting's Markdown to the folder before the Meeting is announced ready.
- `subscribe(listener)` emits `meeting-stage-changed` (`recording`, `interrupted`, `transcribing`, `separating-speakers`, `summarizing`, `ready`, `failed` with a reason), `meeting-deleted`, `provisional-segments` (new Provisional Transcript Segments of the recording Meeting, "Me" or "Others", times from the Meeting's start; a Segment already announced comes again with the same id when a word split between two chunks is joined), `channel-silent` (a recording Channel delivered only zeros, or no frames at all, for 5 seconds: usually a missing permission or an ended capture), `meeting-exported` / `meeting-export-failed` (auto-export), plus `transcriber-started` / `transcriber-stopped` (`idle`, `crashed`, `closed`).
- `close()` stops the sidecar, kills a running Speaker separation, aborts a pending Summary request, lets in-flight work settle and closes the database. It gives up at once on a whisper-server still loading its model. A Meeting still recording keeps its audio and the next engine finds it interrupted; a live Meeting still being transcribed becomes _interrupted_ right away, as a crash would leave it.

**Recovery on start**: Meeting Copilot can die at any point (crash, SIGKILL, shutdown), so when the engine starts it looks for Meetings left in a working stage and settles each one, so nothing stays stuck: a Meeting left _recording_, or a live one left _transcribing_, becomes _interrupted_ (with a reason and the duration read from its WAV headers), since its audio is still on disk (the app holds a single-instance lock, so no other copy can still be working on it); a live one left _separating-speakers_ also becomes _interrupted_, keeping its audio, and **Finish** resumes at Speaker separation without transcribing again; any other one whose Final Transcript was already stored (an import _separating-speakers_, or a Meeting _summarizing_) becomes _ready_ with "Summary failed", so **Generate Summary** retries it; an imported one left _transcribing_ fails with a reason, because the engine never keeps a copy of the imported file. Audio files those Meetings no longer need are removed.

**Live Meeting pipeline**: while recording, each Channel goes to its own WAV file, `<app data>/audio/<meeting id>.<channel>.wav`, created with the Channel's first frame. Both files share the Meeting's timeline: a Channel whose first frame comes more than a second after the other Channel started is padded with that much silence. On stop the Meeting moves to _transcribing_; each Channel that recorded sound is sent whole to whisper-server (a Channel of only zeros is skipped, so Whisper can't invent speech from silence), and the Segments of both Channels are merged by start time. Once the Final Transcript is stored the voices on the system audio are told apart (see below), then the audio is deleted (keeping it becomes a setting later) and the Meeting is summarized (and auto-exported) like an imported one. If transcription fails, the audio stays on disk and `finishMeeting` retries from it; deleting the Meeting removes it.

**Live capture from the menu bar**: the **recorder** (`src/recorder/`, plain TypeScript like the engine) is the state machine behind the menu bar: _idle → starting → recording → stopping → idle_, ignoring a second press while starting or stopping. Starting creates the Meeting in the engine and opens the capture; stopping closes the capture first, then calls `stopMeeting`, so no frame arrives after the stop. If the Meeting stops or is deleted some other way, the recorder notices through the engine's events and goes back to idle. `trayView(state)` turns its state into the icon, title, tooltip and menu, so the Electron side only hands that to `Tray`.

Capture runs in a hidden window created when recording starts and destroyed when it stops, in its own session whose handler answers `getDisplayMedia` with `audio: 'loopback'` (Core Audio Tap) and the window's own frame as the video source: Chromium refuses a loopback grant without video, and the frame needs no Screen Recording permission (the page stops that video track at once). The page opens the microphone with `getUserMedia` (echo cancellation, noise suppression and gain control off) and the system audio at the same time, so a permission prompt nobody answers holds up one Channel, not both, and is reported as _pending_ after 5 seconds. Each Channel gets an AudioWorklet that downmixes and resamples to 16 kHz mono Int16 and posts 100 ms frames on a `MessagePort` whose other end is in the main process (the preload relays the port, since `contextBridge` can't carry one). Frames are posted as copies: `MessagePortMain` delivers a transferred `ArrayBuffer` as `null`. The recorder appends them to the engine.

Warnings the User sees come from three places: the capture page (a refusal, an ended track, a request still pending, a failure), the engine's Channel silent warning (5 s of zeros, or a Channel 5 s behind the other), and the recorder itself for the case the engine can't see: neither Channel delivering a frame for 5 seconds (counted once a Channel has opened), when no audio time advances at all.

**Provisional Transcript**: while a Meeting records, every sample written to a Channel (late-start padding included, so times are on the Meeting's timeline) also goes through a pause detector. It measures the energy of 30 ms frames against an adaptive noise floor and cuts the Channel into chunks at a pause: never before 3 s, at a 500 ms pause from 3 s, at a 200 ms pause from 5 s, and at 10 s at the quietest frame of the last 2 s if there was no pause. A chunk with less than 300 ms of sound is never sent (Whisper invents words on silence). Chunks go to the same whisper-server as everything else, as WAV bytes in memory (no file), one request at a time and oldest first, so neither Channel starves the other and the Final Transcript, after stop, waits for at most one live request. If transcription falls behind, a Channel's waiting chunks go together in the next request, up to Whisper's 30 s window, which costs about as much as one chunk; only past 30 s of waiting audio per Channel is the oldest dropped. Each answer's Segments are stored as provisional, labeled "Me"/"Others", and announced; a word split between two consecutive chunks is joined with the same rule as within one answer (see "Decisions"). whisper-server is started when the Meeting starts, so the first chunk doesn't wait for the model to load. A chunk Whisper fails on is left out and recording goes on. On stop, the waiting chunks are dropped and an answer still in flight is ignored; the Final Transcript replaces the provisional Segments in the same transaction that stores it. Provisional Segments live in the `segments` table with `kind = 'provisional'`, which search (FTS triggers on `kind = 'final'`), `getMeeting`, the export and the Summary never read.

**Speaker separation**: once the Final Transcript is stored (and whisper-server has answered), the Meeting moves to _separating-speakers_. The engine starts a fresh process (an Electron `utilityProcess` in the app, a Node child process in tests) that reads the 16 kHz WAV, runs sherpa-onnx's offline diarization and answers with Speaker turns (start, end, cluster id). Each Segment gets the Speaker whose turns overlap it the most, labeled "Speaker 1", "Speaker 2"… in order of first appearance; a Segment whose best Speaker covers less than 30% of it gets no label. If separation fails, crashes, has no models or exceeds its time budget (30 s plus a quarter of the audio's length), every Segment stays unlabeled and the Meeting goes on to its Summary. A live Meeting runs the same step on its system-audio Channel's WAV only, and only when that Channel has Segments: its Segments start as "Others", the turns relabel the ones they cover reliably ("Speaker 1"… numbered over the system audio alone), and on any failure they all stay "Others"; "Me" Segments are never touched, since the microphone already says who spoke. The Channel's WAV shares the Meeting's timeline, so turns and Segments line up without any offset. The audio is deleted only after this step (whatever its outcome), and a Meeting deleted meanwhile has its separation killed; closing the engine meanwhile leaves the Meeting _interrupted_ with its audio, to be finished later. The process is killed as soon as it answers (or when the engine closes or the Meeting is deleted), so the voice embeddings exist only in its memory and are never stored ([ADR 0004](docs/adr/0004-no-voice-profiles-across-meetings.md)). One separation runs at a time. Renames live in their own table, per Meeting; `getMeeting`'s transcript (and so the export) and the Summary prompt read the names, so the stored labels never change.

**Summary pipeline**: after the Final Transcript (and Speaker separation) the Meeting moves to _summarizing_. The engine sends the transcript (each Segment as `#<id> [hh:mm:ss] <Speaker>: <text>`, with the names the User gave) to the provider in Settings, asks for the title and items in the Meeting's main language or the fixed language set in Settings, and asks for this JSON Schema:

```jsonc
{
  "title": "string",
  "mainLanguage": "string",            // lowercase English name, e.g. "portuguese"
  "decisions":     [{ "text": "string", "evidenceSegmentIds": [12, 14] }],
  "actionItems":   [{ "text": "string", "owner": "string|null", "dueDate": "string|null", "evidenceSegmentIds": [13] }],
  "openQuestions": [{ "text": "string", "evidenceSegmentIds": [15] }]
}
```

The engine validates the answer (every item needs at least one evidence Segment, and every ID has to belong to the Meeting), then stores the Summary with the provider, the model that answered and a timestamp, plus the title and main language. Any failure (network, timeout, HTTP error, invalid JSON, schema violation, unknown evidence) leaves the Meeting _ready_ with its Final Transcript and a `summaryFailureReason`. A Meeting with no speech skips summarizing.

**whisper-server lifecycle**: started on demand on a free localhost port (with a 60 s readiness timeout, since the very first start on a Mac compiles Metal shaders for several seconds), reused while there is work, stopped after an idle timeout (3 minutes by default). If it crashes, the Meeting fails with a reason and the app keeps running.

```
src/
  engine/     Meeting engine: store, decoder, transcriber, sidecar (no Electron)
  recorder/   Menu bar logic, no Electron: recorder state machine, capture warnings, tray view
  main/       Electron main process: app lifecycle, windows, tray, capture window, IPC bridge
  preload/    Sandboxed bridges: window.meetingCopilot, and the capture window's port relay
  renderer/   React windows (history, Settings), one bundle picked by URL hash; capture.html
              and src/capture/ for the hidden capture window (capture session, 16 kHz framer)
  shared/     IPC and capture contracts, model list shared across layers
resources/    Menu bar icons (drawn by scripts/make-tray-icons.mts)
scripts/      setup-models.mts, start-macos.sh (LaunchServices launch), check-capture.sh
tests/        Engine integration tests, renderer component tests, eval scoring unit tests, fixtures
evals/        On-demand evals: datasets, eval commands, scoring logic (lib/) and versioned results
```

The domain vocabulary (Meeting, Segment, Channel, Speaker, Final Transcript…) is defined in [`GLOSSARY.md`](GLOSSARY.md); architectural decisions live in [`docs/adr/`](docs/adr/).

## How to run

### Prerequisites

- macOS 14.2 or newer on Apple Silicon
- Node.js 24+ and npm
- whisper.cpp: `brew install whisper.cpp` (provides `whisper-server`)
- About 650 MB of free disk space for the models (1.1 GB with the optional test model)
- An [OpenRouter API key](https://openrouter.ai/settings/keys) for Summaries, entered in **Settings…** (or a local [Ollama](https://ollama.com) for offline Summaries). Without either, Meetings still get their Final Transcript.

No Xcode, cmake or ffmpeg needed.

### Install and set up

```bash
git clone https://github.com/marcostulioo/meeting-copilot.git
cd meeting-copilot
npm install                # also downloads the Electron binary
npm run setup:models       # Whisper large-v3-turbo (q5_0) + Silero VAD + Speaker separation models
```

`setup:models` downloads into `~/Library/Application Support/Meeting Copilot/models/`, skipping files that are already there. Add `-- --with-test-model` to also fetch the smaller `ggml-small.bin` the tests prefer, or `-- --test-models-only` to fetch just what the tests need (no large-v3-turbo).

### Environment variables

All optional. Copy [`.env.example`](.env.example) to `.env` to override. The summary provider, model and language are chosen in Settings, not here:

| Variable | Default |
| --- | --- |
| `WHISPER_SERVER_PATH` | `/opt/homebrew/bin/whisper-server`, then `PATH` |
| `MEETING_COPILOT_WHISPER_MODEL` | `<app data>/models/ggml-large-v3-turbo-q5_0.bin` |
| `MEETING_COPILOT_TEST_WHISPER_MODEL` | `<app data>/models/ggml-small.bin`, then the app's model |
| `OPENROUTER_API_KEY` | none. A development fallback, used only while no key is saved in Settings. Without either, Summaries via OpenRouter fail with an "add it in Settings" reason and can be retried |

### Commands

```bash
npm run dev            # run the app from source with HMR
npm run build          # typecheck and build to out/
npm start              # run the built app
npm run start:mac      # build and launch through LaunchServices (see Permissions)
npm run check:capture  # scripted manual check of the live capture (see Testing the capture)
npm run typecheck      # main/engine and renderer
```

### Permissions

Recording a Meeting needs two macOS permissions: **Microphone** and **System Audio Recording** (System Settings › Privacy & Security › Screen & System Audio Recording › _System Audio Recording Only_). No Screen Recording permission is needed. macOS grants them to the app's _responsible process_, which depends on how it was started:

- **`npm run start:mac`** (recommended from source) launches the built Electron.app through LaunchServices, so **Electron** is its own responsible process and asks for both permissions itself the first time (allow them for "Electron"). It runs a copy of the build from `$TMPDIR/meeting-copilot-app`, because Electron launched this way and reading files under `~/Desktop`, `~/Documents` or `~/Downloads` blocks on a "Files and Folders" prompt. Its output goes to that folder's `app.log`; Ctrl-C quits it.
- **`npm run dev` / `npm start`** make Electron a child of your terminal, so macOS checks the **terminal app's** permissions. VS Code's integrated terminal can hold System Audio Recording (grant it to Visual Studio Code); **Ghostty and Terminal.app can't** (they don't declare `NSAudioCaptureUsageDescription`), so from them the system audio track ends at once and the menu bar warns that System Audio Recording is missing, while the microphone may still work.

A packaged build will need `NSMicrophoneUsageDescription` and `NSAudioCaptureUsageDescription` in its Info.plist (Electron's own Info.plist, used when running from source, already has both); packaging is not set up yet.

The app stores its data (SQLite database, models, audio of Meetings being recorded or processed) in `~/Library/Application Support/Meeting Copilot/`.

Running from source, the app can use another data folder with `MEETING_COPILOT_DATA_DIR` (the models still come from the default one), which also gives it its own single-instance lock, so it can run next to another copy of the app.

**Troubleshooting:** if `npm run dev` builds the main and preload scripts but never opens the window, Vite's native file watcher is stalled. Run `VITE_USE_POLLING=1 npm run dev` to use a polling watcher instead.

## Tests

```bash
npm test               # run once (the fast loop for TDD)
npm run test:watch     # watch mode
npm run test:coverage  # run once with coverage; fails below the thresholds
```

The suite is split into four [Vitest projects](https://vitest.dev/guide/projects):

- **engine** (`tests/engine/`, Node): drives the Meeting engine through its public interface only, with a real `whisper-server`, real sherpa-onnx, real SQLite in a temp folder and a short synthetic Portuguese clip (`tests/fixtures/planning-pt-br.m4a`, generated with macOS `say`) instead of any real meeting. Tests that need a Whisper model **skip with a message** when none is installed. Run `npm run setup:models` first. Answers a real model never gives (errors, HTTP failures, invalid JSON, a crash while starting, a server that never finishes loading, blank Segments, words split across segments, a slow answer) come from a small fake `whisper-server` (`tests/support/fake-whisper-server.mjs`) that takes the same flags. Search, deletion, Summary and export tests use it too, so each imported Meeting says exactly what the test chose. These tests, like the undecodable file and the missing model, need no model and always run. Summaries are tested against **fake OpenAI-compatible HTTP servers** (`tests/support/fake-llm-server.ts`, real local HTTP, no module mocks), one standing in for OpenRouter and one for Ollama: tests assert that every OpenRouter request carries the zero-data-retention routing and the JSON Schema and that Ollama gets neither the routing nor the API key, switch provider, model and summary language through Settings, and simulate HTTP errors, timeouts, invalid JSON, schema violations and unknown evidence Segment IDs, plus the retry. No test calls a real provider. The API key is encrypted by a fake Keychain (`tests/support/fake-keychain.ts`) that tests can make unavailable or failing; a test scans every file in the data folder to check the key never lands there as text. Export tests give the engine a fixed clock so the Markdown of a known Meeting is asserted line by line, and auto-export writes to a temp folder. Speaker separation runs for real (sherpa-onnx in a child process) on `tests/fixtures/speakers-pt-br.m4a`, five turns by three macOS `say` voices; those tests skip with a message when the separation models are missing. Its failure paths (an error answer, a crash, a hang past the time budget, the process killed on close or delete) and the overlap rules come from a fake separation process (`tests/support/fake-diarization-worker.mjs`) that answers the same request with the turns the test chose.
  Live Meetings are tested by appending PCM frames per Channel (tones, digital silence and the decoded fixture, built in `tests/support/pcm.ts`): the fake whisper-server answers by the uploaded audio's duration, so each Channel says what the test chose, and one test runs both Channels through the real model. The tests cover the lifecycle and its stage events, Speaker labels, merge order, the Channel silent warning, skipping an all-zero Channel, audio deletion, and that each Channel's file decodes with `afconvert` to exactly the samples appended so far while the Meeting is still recording (what a crash would leave behind). The Provisional Transcript (`tests/engine/provisional-transcript.test.ts`) uses a fake whisper-server mode that transcribes each stretch of sound in the uploaded chunk as "<frequency> Hz" at its time in the chunk, so tests place tones and pauses and check Meeting-relative times without depending on where chunks are cut: Segments per Channel with their Speaker, chunk after chunk, a Channel that started late, a 10 s cut in speech with no pause, silence never sent, replacement by the Final Transcript and no provisional text in search, export or the Summary request, waiting chunks dropped at stop, words split between chunks (joined, extending the end, not joined across a skipped silence), a slow Whisper catching up by coalescing and dropping beyond 30 s, and a failed chunk, a delete or a close during recording. `provisional-transcript-whisper.test.ts` feeds the pt-BR clip to both Channels through `appendAudio` with the real model. Speaker separation of live Meetings (`tests/engine/live-speaker-separation.test.ts`) records a call with the planning clip on the microphone and the three-voice fixture on the system audio and runs real sherpa-onnx on it (with the fake whisper-server, and with the real model); the fake separation process covers the overlap rule, the fallbacks to "Others", audio kept during separation and deleted before the Summary, deletion and close mid-separation, finishing an interrupted Meeting, and a quit during separation that the next launch finishes without transcribing again.
  User Notes (`tests/engine/user-notes.test.ts`) are set through the engine and checked through `getMeeting`, search, export and the request the fake OpenRouter receives: a message of their own after the transcript, the "not evidence" instruction only when there are notes, a regenerated Summary after an edit, and notes typed while recording that survive an abandoned engine and reach the Summary once the Meeting is finished.
  Crash recovery (`tests/engine/recover-interrupted.test.ts`) records part of a Meeting, abandons that engine without stopping or closing it, starts a new engine on the same data folder, and finds and finishes the interrupted Meeting; the same trick, with a fake whisper-server or LLM that never answers, leaves Meetings mid-transcription and mid-Summary to check that none stays stuck.
- **renderer** (`tests/renderer/`, jsdom): renders the history window with Testing Library against an in-memory fake of the preload API (`window.meetingCopilot`, the contract in `src/shared/ipc.ts`), then checks what the User sees: the empty state, the list of Meetings with their stage, a live Meeting from recording to its labeled Final Transcript and its renamable Speakers ("Others" but not "Me"), the Final Transcript, import feedback, live stage updates pushed by the engine, search results that open the matching Segment, deletion with confirmation, the interrupted Meetings banner (finish, discard with confirmation, and their errors) and **Try again** on a failed recording, the Summary with its evidence links, "Summary failed" with its retry, title editing, export and copy with their feedback, the Speakers list with renaming and the offer to regenerate the Summary, User Notes in the Meeting detail (shown, saved after a pause, left to the floating window while recording, saved to the right Meeting when another one is opened, and the offer to regenerate, shared with a Speaker rename) and search hits labeled "in the User Notes". The Provisional Transcript window (`provisional-transcript-window.test.tsx`) is tested for the transcript so far, Segments added and replaced by id as events arrive, other Meetings ignored, following the latest Segment unless the User scrolled up, stopping (and its error), closing itself when the Meeting stops or is deleted elsewhere, picking up a Meeting that starts while it is open, Segments announced while it was loading, and its User Notes field (the notes already typed, one save per pause, pending notes saved before stopping and when the window closes, a failed save, no stop while the last notes failed to save, and an older save failing late never bringing back older text). The Settings window is tested the same way: provider switch, model, summary language, the engine's refusals, the API key shown only as a status after it is saved, and the auto-export toggle and folder.

- **recorder** (`tests/recorder/`, Node): drives the menu bar's recorder against a real engine (with the fake whisper-server) and a fake capture, with a clock the test moves by hand: start and stop, frames reaching the Meeting (and dropped outside it), double presses, the Channel silent warning raised by the engine and cleared by sound, the Channel silent warning for both Channels after 5 s without frames (and not before a Channel opened), one warning per broken Channel, the capture's reports (pending prompt, refusal, ended track, failure, a crashed capture window), a Meeting stopped or deleted elsewhere, a failed start or stop, a capture that could not open. The tray view is tested as a pure function: icon, elapsed time, menu entries, warnings and a shortcut taken by another app.
  The capture page's logic is tested in the **renderer** project: the 16 kHz framer (frame size and pace at 48 and 44.1 kHz, downmix, clipping, digital silence kept exactly zero) and the capture session against fake media streams (both Channels opened at once, pending after 5 s, refusals, ended tracks, the video track stopped). The real capture can't run in a test, so it has a scripted manual check (below).

**Testing the capture.** `npm run check:capture` builds the app, launches it through LaunchServices on a throwaway data folder (`$TMPDIR/meeting-copilot-check`, with your models), starts a Meeting, plays a Portuguese clip made with `say -v Luciana` through `afplay` while you stay quiet, stops, waits for the Meeting and prints its Final Transcript and the recorder's log. Expect _ready_ with "Speaker 1" (or "Others") Segments that match the clip; with laptop speakers, the microphone hears the clip too, so "Me" Segments repeat it (use headphones in real calls). Without an API key the Summary fails, which the check shows and is fine. Running from source, `kill -USR2 <pid>` toggles recording, which is how the check starts and stops it. By hand: `npm run start:mac`, play any audio, ⌥⌘R, wait, ⌥⌘R, **Open History**.

**Coverage gate.** `npm run test:coverage` fails when coverage drops below these thresholds (set in `vitest.config.mts`, never lowered to land a change):

| Area | Lines / statements / functions | Branches |
| --- | --- | --- |
| Meeting engine (`src/engine`) | ≥ 90% | ≥ 80% |
| Recorder (`src/recorder`) | ≥ 90% | ≥ 80% |
| Renderer (`src/renderer`) | ≥ 80% | ≥ 80% |

The gate assumes the models are installed (`npm run setup:models`): without a Whisper model the model-dependent engine tests skip, engine branch coverage drops below 80% and the gate fails on purpose rather than passing on a partial run.

The Electron main process, preload and IPC wiring (`src/main`, `src/preload`, `src/shared`) and entry files (including the capture page's entry and its AudioWorklet glue over the tested framer, and the Speaker separation worker, which runs in its own process out of the coverage tool's reach) are excluded on purpose: they stay thin and hold no domain logic. The HTML report is written to `coverage/index.html`.

The fourth, **evals** (`tests/evals/`, Node), unit-tests the eval harness's scoring logic in `evals/lib/` (WER alignment, pt-BR normalization, ground-truth validation, WAV and tar handling, the results tables, DER and the optimal Speaker mapping, Segment-label accuracy, Summary item matching and scoring, cost estimates, the winner rule) and runs the summary eval's orchestration end to end against the fake whisper-server and a fake OpenRouter. It runs with `npm test` and has its own coverage threshold (≥ 90% lines/statements/functions, ≥ 80% branches); the evals themselves do not.

**CI.** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs `npm run typecheck` and `npm run test:coverage` on every push to `main` and every pull request, on an Apple Silicon macOS runner (`macos-26`), since the engine tests need a real `whisper-server` and `afconvert`. It installs whisper.cpp with Homebrew, downloads only the test models (`npm run setup:models -- --test-models-only`: `ggml-small.bin`, VAD and Speaker separation, cached and keyed on `src/shared/models.json`), and skips the Electron binary download (`npm ci --ignore-scripts`), since no test launches Electron. The full suite runs, so the coverage gate is the same as locally; only the test files run one at a time (`--no-file-parallelism`), because several `whisper-server`s transcribing at once oversubscribe the runner's 5 vCPUs.

## Evals

Evals measure quality on fixed datasets and are **not** part of `npm test`: they are slow, need the models, and write versioned results to [`evals/results/`](evals/results/). They drive the same seam as the tests (the engine's file import) and never use real meetings. Details, dataset licenses and the ground-truth format: [`evals/README.md`](evals/README.md).

```bash
npm run setup:models -- --with-test-model   # the eval compares every installed model
npm run eval:download-fleurs                # public pt-BR speech: ~17 MB download, 21 MB on disk, not committed
npm run eval:wer                            # WER and real-time factor per Whisper model
npm run eval:summary                        # Summary eval: prints the estimated OpenRouter cost and stops
OPENROUTER_API_KEY=sk-or-… npm run eval:summary -- --yes   # runs it (a few cents)
npm run eval:der                            # diarization error rate per clustering threshold
```

**Datasets.** Eight scripted meetings in Portuguese with English tech terms (16.7 min, 2 to 4 Speakers, each voiced by a different macOS pt-BR voice, with known Speaker turns, Decisions, Action Items and Open Questions for the diarization and Summary evals), and 25 FLEURS pt-BR recordings of real people reading Wikipedia sentences (5.7 min).

**Transcription.** WER and real-time factor (RTF: processing time ÷ audio duration) per Whisper model, measured on an Apple M5 (16 GB, macOS 26.6.2) with the Silero VAD on. Per-clip numbers: [`evals/results/wer.md`](evals/results/wer.md).

| Model | WER, synthetic meetings | WER, FLEURS pt-BR | RTF, meetings | RTF, FLEURS clips |
| --- | ---: | ---: | ---: | ---: |
| **large-v3-turbo q5_0** (default) | **5.0%** | **3.7%** | 0.046 | 0.122 |
| large-v3-turbo (f16) | 5.6% | 3.6% | 0.061 | 0.149 |
| small | 11.2% | 7.4% | 0.035 | 0.049 |

What the numbers say:

- **The quantized default holds up.** turbo q5_0 is as accurate as the f16 build (within a point either way, which is noise at this size) at less than half the memory (about 0.8 GB vs 1.8 GB), is a bit faster, and transcribes a 2-minute meeting in about 5 seconds. `small` is faster but makes about twice the errors, and on some FLEURS clips falls apart (names, foreign words) where turbo does not.
- **Accents are a small share of the errors**: WER without diacritics is only 0.1 points lower. Most errors are English terms read by a Portuguese voice ("flaky" → "flaque", "GitHub Actions" → "YouTube aqui em T ions") and proper names.
- **Words whisper-server splits across segments are joined back.** whisper-server sometimes ends a segment mid-word (`"… e o pipel"` + `"ino de C falha…"`, the second without the leading space that marks a new word); trimming each segment used to break the word across two Segments, which cost two errors per split. Joining them (see Decisions and learnings) took turbo q5_0 from 6.7% to 5.0% on the meetings and from 7.0% to 3.7% on FLEURS (the architecture meeting: 8.9% → 6.7%), with no clip getting worse on any model.
- **Short clips cost more per second of audio.** Whisper always encodes a 30-second window, so a 14-second FLEURS clip costs about as much as 30 seconds of a meeting; long audio is the case that matters for the app.
- **Synthetic speech is easier than a real call** (no noise, crosstalk, hesitations or call-app compression), so treat the meeting WER as a floor and a regression check. Timings were measured while other processes shared the machine; WER is deterministic (temperature 0), RTF varied by up to 0.03 between runs.

**Summaries.** Decision and Action Item precision / recall / F1, Open Question recall, owner and due-date accuracy, evidence-link validity, failure rate, latency and cost per OpenRouter model, with each model summarizing the same Final Transcripts through the engine (privacy routing included) three times. Items are matched to the ground truth by a deterministic rule (content words, Dice ≥ 0.4, one to one) calibrated on hand-reworded items; the default model is picked by a rule fixed before the first run. Method, candidates and rule: [`evals/README.md`](evals/README.md#running-the-summary-eval).

_Pending the first run with an OpenRouter key (estimated $0.04 to $0.36); the table below will be filled from [`evals/results/summary.md`](evals/results/)._

| Model                                                | Decisions P / R / F1 | Action Items P / R / F1 | Open Questions recall | Owner | Due date | Evidence valid | Failed | Median latency | Cost per Summary |
| ---------------------------------------------------- | -------------------- | ----------------------- | --------------------- | ----- | -------- | -------------- | ------ | -------------- | ---------------- |
| `deepseek/deepseek-v4.1-flash` (provisional default) | –                    | –                       | –                     | –     | –        | –              | –      | –              | –                |
| `z-ai/glm-5.3-flash`                                 | –                    | –                       | –                     | –     | –        | –              | –      | –              | –                |
| `google/gemma-4-31b-it`                              | –                    | –                       | –                     | –     | –        | –              | –      | –              | –                |

**Speaker separation.** Diarization error rate (DER: missed speech + false alarm + speaker confusion, over the reference speech, after the best one-to-one mapping of voices to Speakers, with a 250 ms collar around each turn boundary) on the eight synthetic meetings, per clustering threshold, with the Speakers found and the share of transcript Segments that get the right Speaker. "After merges" forgives a Speaker split in two, which the User fixes by giving both the same name; two people merged into one Speaker cannot be fixed. Every threshold and meeting: [`evals/results/der.md`](evals/results/der.md).

| Threshold | DER | DER after merges | Exact Speaker count | Too few / too many | Speaker count error | Segments right |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.30 | 12.4% | 2.2% | 1/8 | 0 / 7 | 1.38 | 86.2% |
| **0.35** (default) | **6.9%** | **2.2%** | 5/8 | 0 / 3 | 0.50 | **92.9%** |
| 0.40 | 11.2% | 9.3% | 4/8 | 2 / 2 | 0.50 | 89.1% |
| 0.50 (was the default) | 9.2% | 9.2% | 6/8 | 2 / 0 | 0.25 | 91.3% |
| 0.60 | 11.6% | 11.6% | 5/8 | 3 / 0 | 0.38 | 88.8% |
| 0.70 | 24.9% | 24.9% | 2/8 | 6 / 0 | 0.88 | 75.3% |

Speaker count error is the mean of |Speakers found − Speakers| per meeting.

- **The default is now 0.35**, the lowest DER and the most Segments right. Its errors are all of the fixable kind: in three meetings it finds one or two Speakers too many (5 for 3 in the sprint planning), which the User merges by renaming. From 0.40 up the errors are merges instead: in the client kickoff and the architecture discussion, which share three voices (Shelley, Rocko and Flo), two people become one Speaker, and no rename splits them. Between 0.45 and 0.55 the results barely move (9.2–9.3%, 6/8 exact counts), but both errors left there are merges. 0.30 leaves the same error after merges (2.2%) with more room before voices merge, but it splits 7 of the 8 meetings, so the User would be merging Speakers in almost every Meeting.
- **Confusion is nearly all of the error** (missed speech and false alarms stay at 0.0–0.2%): the segmentation model finds the speech; telling the voices apart is the hard part. The 30% coverage fallback never fired: every Segment got a Speaker at every threshold.
- **End to end**, importing each meeting through the engine at the default, 292 of 312 Segments (93.6%) got the right Speaker; a Segment that spans a change of voice can only be right for its main Speaker. The sweep's run at the same threshold got two Segments fewer: separation is not bit-exact from one run to the next, so differences of a point or so are noise.
- **Risk: 8 of the 9 voices come from one synthesizer** (Eloquence), so they differ mostly in pitch and timbre, and the meetings have no overlap, noise or call compression. 0.35 sits right where these similar voices start to merge; real voices that differ more could favor a higher threshold, and their natural variation could split more. Retune with real recordings when there are some (with consent).

## Decisions and learnings

- **SQLite driver: built-in `node:sqlite` instead of `better-sqlite3`.** The engine has to run in Electron's main process and in plain Node under Vitest. `better-sqlite3` is a native addon that must be rebuilt against Electron's ABI on every Electron upgrade, which in turn means a different binary for tests. Electron 45 ships Node 24 with `node:sqlite` (SQLite 3.54, FTS5 included), so the same code runs everywhere with nothing to compile. The trade-off is an API still marked experimental in Node, and a synchronous one, which is fine for a single-user local database.
- **Quantized model by default: `ggml-large-v3-turbo-q5_0` instead of the f16 `ggml-large-v3-turbo`.** Measured on the M5 during the prototype, it was faster (6.4 s vs 9.1 s for a 168 s file; 0.96 s vs 1.2 s per 5 s chunk), just as accurate (WER 5.8% vs 6.6% on the test clip) and used about 0.8 GB instead of 1.8 GB. Any other ggml model can be used through `MEETING_COPILOT_WHISPER_MODEL`.
- **whisper-server as an on-demand sidecar, not a Node addon** ([ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)). The model's memory lives in a separate process that exits after an idle timeout, and a Whisper crash fails one Meeting instead of the app. When the server dies, the HTTP socket usually breaks before the exit is reported, so the engine waits briefly for the exit and reports the crash, not a bare `ECONNRESET`.
- **Decoding with `afconvert` behind an `AudioDecoder` interface.** whisper-server's `--convert` needs ffmpeg. macOS already ships a decoder, and the interface leaves room for another implementation later.
- **Streaming multipart over `node:http` instead of `fetch`.** Transcribing a long Meeting can take longer than `fetch`'s default headers timeout, and streaming avoids loading a large WAV into memory.
- **The engine reports whisper-server's lifecycle as events** (`transcriber-started`, `transcriber-stopped` with `idle` / `crashed` / `closed`). They are not in the original event list of the spec, but they make ADR 0002's "only lives while needed" guarantee observable through the public interface, so tests verify it without reaching into internals, and the memory benchmark can use them later.
- **Live audio as a WAV file patched on every append.** Each frame is written with a synchronous positional write, then the RIFF and data sizes in the header are rewritten (two 4-byte writes). So after every `appendAudio` the file is a complete, valid WAV with every sample so far: if the app crashes, even with SIGKILL, any tool (and the recovery of interrupted Meetings) can read it with no repair step. The alternatives were a WAV whose header is patched every few seconds (loses up to that much audio, or needs a repair that trusts the file length) and raw PCM plus a header written on stop (unreadable until repaired). Synchronous writes of ~3 KB frames go to the OS page cache in microseconds and keep data and header in order without a write queue. What a crash of the OS itself (power loss) leaves depends on what the OS had flushed; there is no `fsync` per frame.
- **Silence is measured in audio time, not wall-clock time.** A Channel counts as silent for its trailing run of exact zeros plus however far it lags behind the other Channel (frames that never came, e.g. an ended track). The Channel silent warning fires when that reaches 5 seconds of samples, once per silent stretch, and re-arms after any non-zero sample. Counting samples keeps it deterministic and testable without timers; the catch is that if both Channels stop delivering frames at once, nothing advances and nothing is raised, which the capture side has to detect. Exact zeros are what macOS delivers when a capture permission is missing; a real microphone's noise floor is never all zeros. The trade-off: a call app that outputs digital silence while nobody talks can trigger it on the system Channel, which the menu bar should present as a soft warning.
- **Words split across whisper segments: move the fragment, not the segment.** whisper writes every word with a leading space, so a segment that starts without one finishes the previous segment's last word. The transcriber moves only that fragment ("ino") back to the previous Segment instead of merging the two segments: Segment time ranges stay the ones whisper gave, so Speaker separation, which labels each Segment by how much a voice overlaps its time range, sees the same boundaries (merging would chain several segments into long ones that can span a change of Speaker). A segment left with only the fragment is dropped and its end time goes to the Segment that took it. Scripts written without spaces between words (Chinese, Japanese, Thai…, and their full-width punctuation) never start a segment with a space, so they are never joined, and neither is a segment that opens with a bracket or an opening quote (`(risos)`, `“Olá”`), which starts something new. It never crosses Channels. The Provisional Transcript applies the same rule across chunk boundaries: the transcriber takes the text the previous chunk of that Channel ended with, and a fragment that finishes its word is appended to that chunk's last Segment (announced again under the same id), but only when the two chunks are contiguous (no silent chunk skipped in between). In practice it rarely fires: chunks are cut at pauses, so a word is split only by the forced cut at 10 s, and Whisper, which hears the second half without its start, usually writes it as a new word with a leading space. Sending the previous text as a prompt could help and is left for later.
- **Channels are transcribed whole and one after the other**, through the same sidecar as imports. whisper-server serializes requests anyway, and transcribing each Channel separately is what makes "Me" vs "Others" exact without any voice analysis. Frames carry no timestamps, so the engine aligns the Channels by sample count: a Channel whose first frame is more than a second behind the other is padded with silence up to it (smaller gaps are taken as delivery jitter). Gaps in the middle of a recording are not filled, since the engine can't tell lost frames from delayed ones.
- **Provisional chunks cut at pauses by energy, not by Whisper's VAD.** whisper-server's Silero VAD runs inside a request, on audio already sent; it can't say where to cut a stream before sending it. Running Silero in the app would mean loading an ONNX runtime into the main process (sherpa-onnx is kept in a short-lived utilityProcess for that reason). Cutting needs pauses, not a speech/noise verdict, and 30 ms frame energy against an adaptive noise floor finds them for free; whisper-server's VAD still drops non-speech inside each chunk. The floor drops at once to a quieter frame and rises ~2 dB/s otherwise, so a noisy microphone gets a higher threshold than the digital silence of system audio, and a steady sound (a fan, a hold tone) ends up counted as background after a while. Chunk sizes follow ticket 01: ~5 s, cut at a pause between 3 and 10 s, because 2 s chunks drop words and Whisper pads every request to 30 s, so a longer chunk costs about the same.
- **Backpressure: one live request at a time, coalesce, then drop the oldest.** whisper-server serializes requests, so sending every chunk at once would only queue them inside the server, where the Final Transcript (after stop) would wait behind all of them. The engine keeps its own queue instead: oldest chunk first (so the Channels take turns), and a Channel's chunks that piled up go together in one request of up to 30 s, which, thanks to the 30 s padding, costs about as much as one chunk; the transcript catches up after a stall instead of staying behind. Only when more than 30 s of a Channel is waiting (whisper-server busy elsewhere, e.g. a long import) is the oldest audio dropped: the live window is for what is being said now, and the Final Transcript has everything.
- **Provisional Segments in the same table, kept out by `kind`.** The schema always had `segments.kind` (`provisional` / `final`), and the search triggers, `getFinalTranscript` (used by `getMeeting`, the export and the Summary) and the Speakers list only read `final`. Storing provisional Segments (rather than only emitting them) lets a window opened mid-Meeting show everything so far, and lets a word join update a Segment by id. The Final Transcript replaces them in the transaction that stores it; an interrupted Meeting keeps them until it is finished.
- **The live window closes itself.** The main process only opens it, on the engine's `recording` event, whatever started the Meeting. The renderer closes its own window when its Meeting leaves `recording` or is deleted, which keeps that rule in tested code instead of the main process. It reads the transcript so far after subscribing to events, and Segments announced meanwhile are merged by id, so nothing is missed or duplicated.
- **Measured provisional latency** (end of chunk to `provisional-segments` event, warm `whisper-server`, large-v3-turbo q5_0, a 5.7 s chunk of the pt-BR clip, M5, while other test suites were loading the machine): one Channel, median 2.25 s (8 runs, 2.1–2.4 s); both Channels speaking at once, median 2.27 s for the first and 4.55 s for the second, since whisper-server serializes them. Ticket 01 measured 0.96 s per chunk on an idle machine with `response_format=json`; the engine asks for `verbose_json` (segment times and language), which a direct comparison on the same server put at ~0.6 s slower per request. An SRT answer would give segment times without the per-token data; left for the memory and performance pass (ticket 15).
- **whisper-server health checks use `node:http`, not fetch.** Starting the server when a live Meeting starts made it common to close the engine while a health check was connecting; when the process was killed at that moment, undici threw an uncaught `EINVAL` from `setTypeOfService`. Polling now stops before the kill and uses `node:http`.
- **Interrupted is a stage, settled when the engine starts.** The spec only asked to list Meetings left _recording_; a crash during transcription or summarizing left Meetings just as stuck. Rather than computing "interrupted" on every query, the engine rewrites those stages once at startup (it is the only process using the data folder), so the list, the badge and the banner all read the stored stage. What each one becomes depends on what survived: audio (live Meetings) means it can be finished; a stored Final Transcript only needs its Summary; an imported Meeting has nothing to resume from, because keeping a copy of every imported file would double its disk use. A clean quit mid-transcription is treated like a crash, so the User sees the same thing either way. Discarding needs no new command: it is deleting the Meeting.
- **Finishing reads the WAV files back, not the database.** The audio files are the source of truth for an interrupted Meeting: their headers give its length without decoding, and a scan for the first non-zero byte decides whether a Channel has sound to transcribe, just like a live stop. The same command retries a live Meeting whose Final Transcript failed.
- **The audio is deleted right after Speaker separation**, before summarizing, since the Summary only needs text: it spends as little time on disk as possible. A quit or close during separation is not a separation failure: the Meeting becomes _interrupted_ with its audio, like one cut short while transcribing, and **Finish** resumes at separation without transcribing again.
- **Live separation on the system audio only.** The microphone is "Me" by construction, so diarizing it would only add chances to get it wrong (e.g. the User's voice leaking into the system audio could be matched to a microphone Segment). Diarizing the system Channel alone also makes it shorter and cheaper.
- **"Others" can be renamed, "Me" cannot.** "Others" is the fallback for voices that could not be told apart, but the User often knows who it is (most calls are one-on-one, and separation may be off or fail), and the name then reaches Action Item owners. Naming it is the User's call; "Me" is the User and stays fixed. The risk: when separation only partly worked, "Others" may hold Segments of several voices, and a name then attributes all of them to one person.
- **Imported Meetings have no Channel and no "Me".** Their voices are labeled "Speaker 1, 2…" only, and a Segment stays unlabeled when its voice could not be told apart: the labels stay honest about what is known.
- **Speaker separation in a separate, short-lived process.** sherpa-onnx is a native addon; running it in a utilityProcess keeps its ~230 MB peak (measured on the 26 s fixture, about 1.5–4 s depending on machine load) out of the app's main process, keeps a native crash from taking the app down, and gives ADR 0004 a hard guarantee: the voice embeddings die with the process. The engine owns a `Diarizer` interface and the message protocol; the main process only supplies a launcher. sherpa-onnx's own WAV reader rejects the header `afconvert` writes (a `WAVE_FORMAT_EXTENSIBLE` `fmt ` chunk), so the engine reads the header (in tested code) and tells the worker where the samples are; the worker only converts them.
- **Embedding model by measurement.** On a clip of three Portuguese `say` voices all four candidates found the three Speakers at thresholds 0.5–0.6. On a harder one (two similar female voices), only CAM++ told them apart; WeSpeaker ResNet34 merged them and TitaNet split a turn in the middle. CAM++ was also about twice as fast. The clustering threshold started at 0.5, the middle of the range that worked, and the diarization eval moved it to 0.35 (below).
- **Separation starts when transcription is done, not when whisper-server exits.** The sidecar stays up for its idle timeout so back-to-back imports don't reload Whisper; separation adds ~230 MB on top of Whisper's ~0.8 GB for a moment, well inside the ~2.5 GB budget for app plus Whisper. Waiting for the sidecar to exit would add minutes to every import. The memory benchmark (ticket 15) will confirm the peak.
- **Clustering threshold 0.35, tuned for fixable errors.** Over the eight synthetic meetings 0.35 had the lowest DER (6.9% vs 9.2% at the provisional 0.5) and the most Segments right (92.9% vs 91.3%). The deciding argument is the kind of error: below the best value voices get split, which the User undoes by giving two Speakers the same name; above it voices get merged, which nothing undoes. That is why the eval reports a "DER after merges" next to the standard one. 0.35 is close to where similar voices start to merge, a margin chosen on synthetic voices only.
- **DER computed in TypeScript, not with pyannote.metrics.** The scoring (`evals/lib/der.ts`, the Hungarian mapping in `matching.ts`) follows NIST md-eval's definitions: a 250 ms collar, overlapped speech scored, one-to-one mapping that maximizes agreement. It keeps the harness in one language and under the coverage gate; the unit tests check worked examples and the mapping against brute force. The sweep calls the engine's own separation process directly, since DER needs the raw turns, which the engine does not expose; each meeting is still imported through the engine once, for its Final Transcript and the end-to-end check.
- **Overlap per Speaker, not per turn.** A Segment gets the Speaker with the most overlap summed over their turns, since diarization often splits one Speaker's stretch at short pauses. Below 30% coverage the label is dropped rather than guessed.
- **Renames stored apart from the labels.** `speaker_names (meeting_id, label, name)` cascades with the Meeting; queries join it, so a rename is one row, can be undone, and two Speakers named alike read as one person. A Summary keeps the names it was generated with until it is regenerated, which the UI offers after a rename.
- **One test seam.** Tests never reach into the store or the sidecar; they import files and observe events and queries, so the internals can be refactored freely.
- **A fake whisper-server process instead of mocking the transcriber.** The engine's own seam stays the only one; the double sits at the process boundary, and the file passed as `--model` tells it how to answer, so each test sets up its own behavior without environment variables.
- **Search with FTS5, kept in sync by triggers.** Final Segments are indexed in an external-content FTS5 table (`segments_fts`, the text stays only in `segments`, rowid = segment id); text that belongs to the whole Meeting goes in `meeting_text_fts`, one row per field (the title, and the User Notes as field `user-notes`). SQL triggers on `segments`, `meetings` and `user_notes` update both, so every write path (a new Final Transcript, a rename, a notes edit, a delete) keeps the index right without code remembering to. Title matches are listed first, then User Notes, then Segments; each group is ordered by FTS5's bm25 rank. A notes hit opens the Meeting at the top, not scrolled to the notes.
- **User input never reaches FTS5 as syntax.** The query is cut into words (letters, digits and marks, like the tokenizer), and each becomes a quoted prefix term (`"orça"*`), all required. `AND`, `NEAR(`, quotes or `title:` are just words, so a typed query can't raise an FTS5 syntax error, and prefixes make results appear while typing. The trade-off: no phrase or OR search, and all words must be in the same Segment (or the title).
- **Deletion cascades through foreign keys.** Everything attached to a Meeting references `meetings(id)` with `ON DELETE CASCADE` (Segments, Summary, User Notes and Speaker renames), and the search triggers clean the index, so deleting a Meeting is one `DELETE`. Audio files are removed by the engine, and a Meeting deleted while it is still being transcribed is dropped quietly when its job ends.
- **Menu bar only when idle; dock icon only with a window open.** The app is meant to stay open all day, so idle it is a tray icon with no window (windows are created on open and destroyed on close). With the history or Settings window open the dock icon shows, so Cmd-Tab and Mission Control reach the window like any other app's; it hides again when the last one closes. The floating Provisional Transcript window doesn't count: it opens by itself during a call and floats on top anyway, so a dock icon appearing with every Meeting would only be noise. The history window opens at launch only when a Meeting was interrupted, so its banner is seen.
- **Menu bar decisions in a module without Electron.** The recorder state machine, the warnings and the tray view (`src/recorder/`) take the engine, a capture and a clock as inputs, so they are tested against the real engine with no Electron; the main process only maps them to `Tray`, `globalShortcut`, `Notification` and a `BrowserWindow`. The elapsed time is only in the menu bar title: a menu that changed every second would be rebuilt (and closed under the pointer) every second.
- **The Channel silent warning for both Channels lives in the recorder, not the engine.** The engine measures silence in audio time, so when both Channels stop delivering frames nothing advances and it can't tell; the recorder uses the wall clock for that one case. It only counts once a Channel has opened (until then a slow Channel is the capture page's _pending_ report) and starts again at each Channel opening: on the first recording the capture window takes a few seconds to load, which raised a false warning before. A Channel already known to be broken (refused, ended, failed) doesn't also get the Channel silent warning, so one cause gives one notification.
- **Notifications only for warnings that need the User.** A silent system audio is normal while nobody else talks (or a call app outputs digital silence), so it is listed in the menu without a notification or the ⚠ in the title.
- **A capture session of its own.** The display-media and permission handlers are set on the capture window's partition only, so no other window can ever get loopback audio or the microphone.
- **Frames go straight from the worklet to the main process.** The worklet posts each frame on a `MessagePort` whose other end is a `MessagePortMain`, so the page's main thread is never in the way. Frames are copies (`MessagePortMain` turns transferred buffers into `null`); at 20 frames of 3.2 KB per second the copy costs nothing.
- **Microphone without echo cancellation.** Chromium's echo canceller only removes audio the same page plays, not the call app's, so it would not help and could distort the voice. The cost: with speakers instead of headphones, the microphone hears the other side and "Me" Segments repeat what they said. Dropping "Me" Segments that duplicate simultaneous system audio is left for a next version.
- **Running from source through LaunchServices.** The prototype showed that whoever launches Electron holds the capture permissions; `start:mac` makes Electron its own responsible process and runs a copy outside `~/Desktop` to dodge the Files and Folders prompt. `SIGUSR2` toggles recording in unpackaged builds so the capture check can be scripted; packaged builds ignore it.
- **Coverage gate per area, not global.** A global number would let well-covered engine code hide an untested window. Some engine branches stay uncovered on purpose because the public interface cannot reach them (for example, WAV header checks that only fail if `afconvert` writes a broken file).

- **Plain `fetch` instead of the OpenAI SDK.** The adapter makes a single POST request and must also speak to Ollama; `fetch` plus `AbortSignal.timeout` / `AbortSignal.any` covers timeouts and the abort on close with no dependency.
- **Privacy routing hard-coded in the adapter.** Every request to OpenRouter carries `provider: { data_collection: "deny", zdr: true, require_parameters: true }`. `require_parameters` matters as much as the other two: without it, a provider that ignores `response_format` could still be picked. Any `openrouter.ai` base URL always gets these fields, whatever the provider name says; a non-OpenRouter URL (Ollama) gets none of them, and must be on this Mac: a remote server with no zero-data-retention guarantee is refused before any text is sent (ADR 0001).
- **Validation in the engine, not only in the schema.** Strict structured outputs differ across providers (keywords like `minItems` are not supported everywhere), so the schema stays in the common subset and the engine checks the rest: at least one evidence Segment per item and no IDs outside the Meeting. A Summary that cites a Segment that doesn't exist is rejected whole instead of shown with a broken link. The trade-off is that one sloppy item fails the whole Summary; the retry and the Summary evals (ticket 20) are what keep that in check.
- **Provisional default model: `deepseek/deepseek-v4.1-flash`.** Picked from OpenRouter's public listings (`/api/v1/models` and `/api/v1/endpoints/zdr`) as an open-weight model (weights on Hugging Face) served by the most zero-data-retention endpoints that support structured outputs (28 at the time), at about $0.13 / $0.59 per million input/output tokens. The Summary eval (ticket 20) is in place with a winner rule fixed in advance; the default changes in the commit that adds its first real results.
- **User Notes are context, never evidence.** They go to the model in a message of their own, after the Final Transcript (`User Notes:\n…`), so nothing typed in them can pass for a transcript line, and the system prompt gains one paragraph, only when there are notes: use them to know what matters to the User and how names are spelled, but every item must still be supported by the transcript and cite only its Segments, and nothing in the notes changes the rules. The engine's evidence check is unchanged: an item can only point to Segment IDs of the Meeting. A Meeting without notes gets exactly the prompt it got before, so the Summary eval's results still describe it. The privacy routing is untouched: notes travel in the same request as the transcript.
- **User Notes save as you type, debounced in the renderer.** Each save sends the whole text (the last one wins) 600 ms after typing pauses, and at once on blur, before **Stop Meeting**, when the window closes (`beforeunload`) and when another Meeting is opened. The engine writes it to SQLite synchronously, so what reached it survives a crash; a keystroke-by-keystroke save would cost an IPC round trip and a write per key for no real gain. Saves are numbered, so an older one failing late never brings back older text, and **Stop Meeting** doesn't stop while the last notes failed to save (the field says why; the menu bar can still stop). The field reads the stored notes only when it opens, so a refresh never overwrites what you are typing; that is why, while a Meeting records, its detail in the history window shows no field and points to the floating window: one editor at a time, and the detail's field opens with the latest notes once the Meeting stops. A save sent while the app quits is best-effort: the engine may already be closing.
- **The Summary is stored as JSON in one row per Meeting**, alongside provider, model and timestamp. The items are read as a whole and never queried on their own, so a normalized table would add joins for nothing. The model stored is the one the provider reports having used (for example a dated snapshot), not just the one requested.
- **Markdown rendering is a pure engine function.** `renderMeetingMarkdown(meeting)` has no I/O, so the format is tested with hand-built Meetings (Speakers, User Notes, hour-long timestamps, odd titles) and reused for the file, the clipboard and auto-export. The main process only shows the save dialog and writes to the clipboard. Action Items are Markdown task items (`- [ ]`) so they work as checkboxes in Obsidian; evidence is cited as timestamps (`(0:04, 0:14)`) rather than links, which read well anywhere the text is pasted.
- **File names from date, time and title.** `2026-12-20 1530 Title.md` sorts by date in Finder and keeps two same-titled Meetings on one day apart. `/` and `:` (which Finder shows as each other), control characters and leading dots are replaced or dropped, and long titles are cut at 200 bytes of UTF-8 (never mid-character), since APFS limits a name to 255 bytes, not characters. Two Meetings with the same title in the same minute would still share a name; a regenerated Summary overwrites its own file, but a renamed Meeting leaves its old file behind.
- **Auto-export never fails a Meeting.** It runs after the Summary is stored and before the Meeting is announced ready, so "ready" means the file is there. A missing folder (say, an unmounted drive) is reported with a `meeting-export-failed` event, not by creating the folder, which could silently write to the wrong disk.
- **Settings in the engine, read for each Summary.** Settings live in the same SQLite database as a generic key/value `settings` table (one JSON value per key, shared with the auto-export setting), so a new Setting needs no migration, only a default and a validator. The engine reads them when a Summary starts, so a change applies at once with no restart, and it validates every value itself, on write and again on read: the renderer is not trusted, and the rule that Ollama's base URL must be on this Mac lives next to the adapter's own check. The summary language goes into the prompt, so only a short name made of letters is accepted.
- **The API key is encrypted by the main process and stored by the engine.** The engine owns a small `SecretEncryptor` interface (`isAvailable`, `encrypt`, `decrypt`); the app passes Electron's async `safeStorage` API (on macOS its key lives in the Keychain, so other apps can't decrypt it), tests pass a fake. The ciphertext goes to a `secrets` table that no settings read touches, and the key never travels back to a renderer: the Settings window only gets `saved`, `environment` or `missing`. Keeping the encrypted blob in SQLite (instead of a file written by the main process) keeps the logic in tested code and the Electron wiring a three-line adapter.
- **No plain-text fallback.** When `safeStorage` can't encrypt (no Keychain), saving the key is refused with a message pointing at `OPENROUTER_API_KEY` in `.env`, rather than storing it readable. A saved key that can no longer be decrypted fails the Summary with "save it again in Settings". Re-encrypting when `safeStorage` reports a rotated key (`shouldReEncrypt`) is left for later.
- **Settings replace the summary environment variables.** `MEETING_COPILOT_SUMMARY_BASE_URL` and `MEETING_COPILOT_SUMMARY_MODEL` are gone: provider, model and base URL are chosen in Settings. `OPENROUTER_API_KEY` stays as the development fallback.
- **The User's title wins.** Once the User edits a title, a later Summary keeps it instead of overwriting it with a generated one.

- **Summary items matched by a fixed lexical rule, not an LLM judge.** A judge model would add cost, variance and its own bias (possibly toward its own family) to every run; content-word overlap with a calibrated threshold scores the same Summary the same way every time and is unit-tested. The price is that synonyms go unmatched, so precision and recall are lower bounds, fair for comparing models but not absolute numbers.
- **The summary eval goes through the engine and a local relay.** Calling the model directly would have been simpler, but then the eval could drift from what ships (prompt, schema, privacy routing, validation). Pointing the engine's OpenRouter base URL at a local relay keeps the engine untouched and still records usage, cost, provider and latency; the relay also fails the eval if a request ever lacks the privacy routing. It spends money, so it prints an estimate and needs `--yes` (a small wrapper script, since Vitest rejects unknown flags).
- **Evals are Vitest runs with their own config, not scripts.** They import the engine from TypeScript exactly like the tests, with no extra runner (`tsx`) to install; `vitest.evals.config.mts` only matches `evals/commands/*.eval.ts`, so `npm test` never runs them. The scoring logic lives in plain modules (`evals/lib/`) that are unit-tested and under the coverage gate; the eval commands only orchestrate.
- **Synthetic meetings voiced with macOS `say`, audio committed.** The pt-BR voices ship with macOS, differ enough to give each Speaker a distinct voice, and render each turn on its own, so Speaker turns are known to the millisecond. Piper (open-source TTS) has better voices but adds a Python install and only a few pt-BR voices. Since voices change between macOS releases, the 3.9 MB of audio is committed and the ground truth records the macOS version; regenerating is only needed after editing a script.
- **WER keeps diacritics, and reports the gap.** In Portuguese an accent can be the whole difference between two words (`é`/`e`), so a dropped accent counts as an error. Numbers, `%` and `R$` are spelled out before scoring so `19` and `dezenove` match. A second column folds accents to show how much of the error they are.
- **A FLEURS subset streamed, not downloaded whole.** The pt-BR test archive is 620 MB; the download script reads the `.tar.gz` as a stream, keeps the first 25 recordings of distinct sentences from a pinned revision and stops after ~17 MB (21 MB of WAV once decompressed). The audio stays out of git, with checksums in a committed manifest.

**Next:** the rest of Settings (transcription model, Vocabulary, audio retention, changing the global shortcut), missing-permission guidance in the Settings window, removing the microphone's echo of the system audio, and a screenshot of the menu bar for this README (see [`.scratch/mvp/spec.md`](.scratch/mvp/spec.md)).

## Privacy

Audio never leaves your Mac ([ADR 0001](docs/adr/0001-audio-never-leaves-the-machine.md)). whisper-server listens only on `127.0.0.1`. To produce the Summary, only the **transcript text** and your **User Notes** are sent to OpenRouter, and every request requires zero-data-retention endpoints from providers that don't collect data (`zdr: true`, `data_collection: "deny"`). This is enforced in code and can't be configured ([ADR 0003](docs/adr/0003-summaries-via-openrouter-open-weight-models.md)). Each Summary records which provider and model produced it. To keep even the text on your Mac, pick Ollama in Settings: its base URL must be on this Mac. Your OpenRouter API key is stored only encrypted (Electron `safeStorage`, macOS Keychain) and never shown again after it is saved. Recording other people without their knowledge may be regulated where you live; follow local law and your company's policies.
