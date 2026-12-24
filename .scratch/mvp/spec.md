Status: ready-for-agent

# Spec: Meeting Copilot MVP

## Problem Statement

The User spends much of the day in calls on Google Meet, Zoom, Teams and other platforms. Decisions, commitments and unanswered questions get lost: notes taken by hand are incomplete, and the alternatives either put a bot in the call that everyone sees, send the audio to a cloud service (unacceptable for work meetings with clients), or run a local LLM that eats several GB of RAM on a 16 GB Mac that also has to run the call itself.

The User wants something they can leave running all day on their Mac: it captures any call without a bot, transcribes it on the machine, tells who said what, and hands back the Decisions, Action Items and Open Questions with evidence, while staying light on memory, costing nothing to run, and built on open source. It also has to be a portfolio piece that shows real AI engineering: measured quality, measured resource use, explicit privacy guarantees.

## Solution

A macOS menu bar app (Electron + TypeScript) that records the microphone ("Me") and the system audio (everyone else) of any call, started and stopped by the User from the menu bar or a global shortcut. While the Meeting runs, a small floating window shows the Provisional Transcript live, and the User can type User Notes. When the User stops, the app produces the Final Transcript with whisper.cpp locally, tells the other voices apart (Speaker 1, Speaker 2…), and generates the Summary (Decisions, Action Items and Open Questions, each linked to its evidence Segments) with an open-weight model through OpenRouter, restricted to zero-data-retention endpoints. A title is generated, and the Meeting is optionally exported to Markdown.

Audio never leaves the machine (ADR 0001) and is deleted after the Final Transcript unless the User chooses to keep it. Whisper runs in a sidecar process that only lives while it is needed (ADR 0002), so the idle app stays small. Summaries go through OpenRouter's open-weight models picked by evals, with Ollama as an opt-in offline mode (ADR 0003). Voices are told apart only within a Meeting; no voice profile is ever stored (ADR 0004).

The User can also import an audio file and get the same result, search all past Meetings, rename Speakers, regenerate a Summary, and recover a Meeting interrupted by a crash or shutdown.

## User Stories

### Recording a Meeting

1. As the User, I want to start a Meeting from a menu bar icon, so that I can record any call without opening a big window.
2. As the User, I want to start and stop a Meeting with a global keyboard shortcut, so that I can record without leaving the call app.
3. As the User, I want the app to capture my microphone and the system audio of any call app (Meet, Zoom, Teams, Slack, others), so that I don't depend on a specific platform.
4. As the User, I want no bot or visible participant to join the call, so that the call runs as it normally would.
5. As the User, I want the menu bar icon to clearly show when a Meeting is being recorded, so that I never record by accident or forget to stop.
6. As the User, I want to see the elapsed time of the current Meeting, so that I know the recording is alive.
7. As the User, I want the app to tell me clearly when the System Audio Recording or Microphone permission is missing, so that I don't end up with a silent recording.
8. As the User, I want the app to detect when a Channel delivers no audio at all during a Meeting and warn me, so that I notice a broken capture while the call is still going.
9. As the User, I want to stop a Meeting from the menu bar, the shortcut or the floating window, so that stopping is always one action away.
10. As the User, I want the recorded audio written to disk continuously during the Meeting, so that a crash or shutdown never loses the whole conversation.

### Live transcription

11. As the User, I want to see the Provisional Transcript appear in a small floating window while people talk, so that I can follow or catch up on what was said.
12. As the User, I want each Segment in the live window labeled "Me" or "Others", so that I can tell my side from theirs at a glance.
13. As the User, I want the floating window to stay on top and be movable and closable without stopping the Meeting, so that it doesn't get in the way of the call.
14. As the User, I want transcription to handle Portuguese with English mixed in, so that technical terms and calls with foreigners come out right.
15. As the User, I want to register a Vocabulary of names and terms, so that people, products and jargon are spelled correctly.

### User Notes

16. As the User, I want to type User Notes during the Meeting, so that I can mark things I consider important.
17. As the User, I want to edit User Notes after the Meeting, so that I can complete them.
18. As the User, I want User Notes to be used as context when the Summary is generated, so that what I flagged is reflected in it.

### After the Meeting

19. As the User, I want the Final Transcript, Speaker separation, Summary, title and export to run automatically when I stop, so that I don't have to trigger each step.
20. As the User, I want to see the current processing stage of a Meeting (transcribing, separating Speakers, summarizing, ready, failed), so that I know when it will be ready.
21. As the User, I want the Final Transcript to replace the Provisional Transcript, so that what I keep is the most accurate version.
22. As the User, I want the other voices in the system audio told apart as "Speaker 1", "Speaker 2" and so on, so that I know who said what.
23. As the User, I want speech whose voice could not be told apart labeled "Others", so that a failed separation never blocks the rest of the Meeting.
24. As the User, I want to rename a Speaker in a Meeting (e.g. "Speaker 2" to "Ana"), so that the transcript and Summary use real names.
25. As the User, I want renamed Speakers reflected in Action Item owners, so that I know who committed to what.
26. As the User, I want the audio deleted after the Final Transcript by default, so that recordings don't pile up on my disk.
27. As the User, I want a setting to keep audio, so that I can re-transcribe or build evaluation data when I choose to.

### Summary

28. As the User, I want a Summary with Decisions, Action Items and Open Questions, so that I get what matters without rereading the transcript.
29. As the User, I want every Decision and Action Item linked to the Segments that support it, so that I can verify it and trust the Summary.
30. As the User, I want to jump from a Decision or Action Item to its evidence in the transcript, so that I can check the context in one click.
31. As the User, I want Action Items to include owner and due date when they were said, so that follow-up is clear.
32. As the User, I want the Summary to say when there were no Decisions or Action Items instead of inventing them, so that it stays honest.
33. As the User, I want the Summary written in the Meeting's main language by default, so that it reads naturally.
34. As the User, I want a setting to always write Summaries in a chosen language, so that I can standardize, e.g. always Portuguese.
35. As the User, I want a title generated for each Meeting, so that I can find it in the history.
36. As the User, I want to edit the title, so that I can fix a bad one.
37. As the User, I want a "generate Summary" action when summarization failed (e.g. no internet), so that I can retry later without losing the Final Transcript.
38. As the User, I want to regenerate a Summary after renaming Speakers or editing User Notes, so that it reflects the corrections.

### Privacy and providers

39. As the User, I want audio never to leave my Mac, so that I can use the app in work meetings with clients.
40. As the User, I want every request to OpenRouter restricted to providers that don't collect data and to zero-data-retention endpoints, with no way to turn this off, so that transcript text is never stored or used for training.
41. As the User, I want to switch to an offline mode with Ollama, so that nothing leaves my Mac in the most sensitive Meetings.
42. As the User, I want to choose the summary model in Settings, with an eval-backed default, so that I balance quality and cost.
43. As the User, I want to enter my OpenRouter API key in Settings and have it stored in the macOS Keychain, so that it never sits in a plain file.
44. As the User, I want to know which provider and model produced each Summary, so that I know where the text went.

### Importing audio

45. As the User, I want to import an audio file (mp3, m4a, wav), so that I can process recordings made elsewhere.
46. As the User, I want an imported Meeting to go through the same Final Transcript, Speaker separation, Summary, title and export, so that it behaves like a live one.
47. As the User, I want an imported Meeting to label voices "Speaker 1, 2…" without a "Me", so that the labels stay honest about what is known.

### History, search and export

48. As the User, I want a history window listing my Meetings by date with title and duration, so that I can browse past Meetings.
49. As the User, I want to open a Meeting and see its Final Transcript, Summary and User Notes, so that I can review it.
50. As the User, I want to search across titles, User Notes and transcripts, so that I can find what was said about a topic.
51. As the User, I want search results to point to the matching Segment, so that I land on the right moment.
52. As the User, I want to delete a Meeting and everything produced from it, so that I control what is kept.
53. As the User, I want to copy the Summary or transcript to the clipboard, so that I can paste it into chat or email.
54. As the User, I want to export a Meeting to a Markdown file with Summary and transcript, so that it fits my notes (e.g. Obsidian).
55. As the User, I want a setting to export every Meeting automatically to a chosen folder, so that my notes vault stays up to date.

### Recovery

56. As the User, I want the app to find a Meeting interrupted by a crash or shutdown when it reopens, so that the conversation isn't lost.
57. As the User, I want to finish an interrupted Meeting (Final Transcript, Speakers, Summary) from the audio saved so far, so that I still get a usable result.
58. As the User, I want to discard an interrupted Meeting, so that unwanted partial recordings don't linger.

### Resource use

59. As the User, I want the idle app to use under ~150 MB of RAM, so that I can leave it open all day.
60. As the User, I want the Whisper model loaded only while a Meeting is being recorded or processed, so that its memory comes back afterwards.
61. As the User, I want total memory during a Meeting (app plus Whisper) under ~2.5 GB, so that the call app and everything else keep running smoothly.
62. As the User, I want windows destroyed when closed rather than hidden, so that they don't hold memory in the background.

### Settings

63. As the User, I want a Settings window for transcription model, summary provider and model, API key, summary language, Vocabulary, audio retention, export folder and auto-export, so that I can tailor the app.
64. As the User, I want to change the global shortcut, so that it doesn't clash with other apps.

### Portfolio and developers

65. As a recruiter or developer visiting the repo, I want the README to show transcription WER, Summary precision/recall, diarization DER and memory numbers, so that I can see the quality is measured, not claimed.
66. As a recruiter or developer, I want a comparison of open-weight summary models on the evals, so that I can see how the default was chosen.
67. As a developer, I want to run the app from source with documented steps, a `.env.example` and a script that downloads the models, so that it works from scratch without a paid Apple account.
68. As a developer, I want to run the evals with one command on the synthetic dataset, so that I can reproduce the published numbers.
69. As a developer, I want a memory benchmark script, so that I can check the RAM budget after changes.
70. As a developer, I want the engine testable without Electron, so that tests run fast and without macOS permissions.

## Implementation Decisions

### Shape

- **Two layers.** A **Meeting engine**, a deep module in plain TypeScript (Node) with no Electron dependency, owns all domain behavior. A thin **Electron shell** (main process, renderer windows, IPC) only captures audio, renders UI and forwards calls and events. IPC handlers contain no domain logic.
- **Engine interface.** Commands: start a Meeting, append audio for a Channel, stop, import a file, rename a Speaker, edit User Notes, edit title, regenerate the Summary, search, export to Markdown, delete, list/get Meetings, list interrupted Meetings, finish or discard an interrupted Meeting. Events: new Provisional Transcript Segment, Meeting stage changed (recording, transcribing, separating Speakers, summarizing, ready, failed with reason), Channel silent warning.
- **Adapters behind the engine**, each a small interface the engine owns: Transcriber (whisper-server), Diarizer (sherpa-onnx), Summary provider (OpenAI-compatible HTTP), Store (SQLite), Audio sink (incremental files on disk), Secret store (Keychain via Electron `safeStorage` in the app; environment variable in dev and tests).

### Capture (Electron shell)

- System audio comes from Electron's own loopback capture (`setDisplayMediaRequestHandler` with `audio: 'loopback'`, Core Audio Tap, macOS 14.2+, Electron 39+). No native helper (ADR 0002; a Swift helper is the fallback if the prototype shows loopback is unreliable). The microphone comes from `getUserMedia`.
- Capture runs in a hidden renderer, since `getDisplayMedia` needs one. An AudioWorklet downmixes and resamples each Channel to 16 kHz mono PCM and sends frames to the main process over a transferable port; the main process feeds them to the engine.
- The packaged app's Info.plist declares `NSAudioCaptureUsageDescription` and the microphone usage description. When run from source, the terminal holds the System Audio Recording permission; the README says so.
- A Channel that delivers no samples (an `ended` track or all-zero audio) for a few seconds raises the Channel silent warning, because a missing permission fails silently.

### Transcription

- whisper.cpp's `whisper-server` runs as a sidecar the engine starts at Meeting start (or import) and stops a few minutes after the Final Transcript finishes. Communication is HTTP on localhost (`POST /inference`).
- Model: Whisper large-v3-turbo, multilingual, language `auto`, Metal acceleration, VAD enabled. The Vocabulary is passed as the initial prompt.
- **Provisional Transcript**: each Channel is transcribed separately in short VAD-bounded chunks; Segments carry Speaker "Me" (microphone) or "Others" (system audio). If the prototype shows turbo is too slow live, the provisional pass switches to a smaller model while the final pass keeps turbo.
- **Final Transcript**: after stop, each Channel's full audio is transcribed again, and its Segments replace the provisional ones.
- A setup script downloads the models (Whisper, VAD, diarization) into the app data folder; nothing is committed to the repo.

### Speaker separation

- sherpa-onnx (Node addon) runs offline diarization in an Electron `utilityProcess` (a plain child process in tests), after the Final Transcript and after the Whisper sidecar has finished: pyannote segmentation 3.0 plus a speaker-embedding model, clustering by a threshold tuned by the diarization eval (speaker count unknown).
- Applied only to the system-audio Channel of live Meetings ("Me" is already known) and to the whole file of imported Meetings.
- Each Segment gets the Speaker label of the diarization turn with the largest time overlap. Segments with no reliable overlap, or every Segment if diarization fails or exceeds a time budget, fall back to "Others" (live) or no label (imported).
- Speaker labels are per Meeting. Renames are stored per Meeting. Voice embeddings are discarded when processing ends and never stored (ADR 0004).
- This is the last slice of the MVP; everything else must work without it.

### Summary

- One Summary provider interface over the OpenAI-compatible Chat Completions API, configured by base URL, model and API key. OpenRouter is the default; Ollama is the offline mode.
- Every OpenRouter request includes `provider: { data_collection: "deny", zdr: true, require_parameters: true }`. This is enforced in the adapter and not configurable (ADR 0003).
- The Summary is requested as structured output (`response_format` with a JSON Schema). Shape: Decisions, Action Items (with optional owner and due date) and Open Questions, each item with the IDs of its evidence Segments; plus the detected main language and a title. The engine validates the response against the schema and rejects evidence IDs that don't exist in the Meeting.
- Input: the Final Transcript with Segment IDs, Speaker names (after renames) and timestamps, plus User Notes. Summary language: the Meeting's main language unless a fixed language is set.
- Each stored Summary records the provider, model and timestamp.
- On failure (network, schema, provider), the Meeting reaches ready with its Final Transcript and a "Summary failed" state that allows a retry.
- The default model is chosen by the summary eval among 2–3 open-weight candidates (e.g. Qwen, DeepSeek, Llama or GLM families), comparing quality and cost.

### Storage

- SQLite in the app data folder, with FTS5 for search across titles, User Notes and Segment text. Core entities: Meeting (source live/imported, stage, title, timestamps, duration, main language, audio retained flag), Segment (Meeting, Channel, Speaker label, start/end, text, provisional/final), Speaker rename (Meeting, label, name), User Notes (Meeting, text), Summary (Meeting, items with evidence Segment IDs, provider, model, created at), Settings, Vocabulary.
- Audio is written incrementally to per-Channel files under the app data folder while recording. After the Final Transcript (and diarization), the audio is deleted unless retention is on.
- Recovery: a Meeting still in the recording stage when the engine starts is listed as interrupted. Finishing it runs the normal post-stop pipeline on the saved audio.

### Export

- Markdown per Meeting: title, date, duration, Speakers, Summary (with timestamp references to evidence), User Notes, then the Final Transcript. Manual export, copy to clipboard, and optional auto-export to a configured folder after the Summary.

### UI (React + electron-vite)

- Menu bar icon with recording state and elapsed time, plus the global shortcut (configurable).
- Floating live window: always on top, Provisional Transcript, User Notes field, stop button. Closing it doesn't stop the Meeting.
- History window: Meeting list, search, Meeting detail (Summary with evidence links, Final Transcript, Speaker renaming, User Notes, title edit, regenerate Summary, export, delete), processing stage and errors, interrupted Meetings banner.
- Settings window: the settings listed in the user stories, plus missing-permission guidance.
- Windows are created on open and destroyed on close. Idle means menu bar only.

### Resource budget

- Targets, in phys_footprint (what Activity Monitor shows; RSS counts the shared Electron framework once per process, so it is published alongside but not budgeted): idle app under ~150 MB; total during a Meeting (all app processes plus whisper-server) under ~2.5 GB. A benchmark script measures them and the README publishes the results (decided in ticket 15 after the prototype's measurements).

### Distribution and repo

- MVP runs from source (`npm run dev`) or as a locally built, ad-hoc signed app. No Apple Developer account and no notarization.
- Repo, code and docs in English; Conventional Commits in English; no AI co-author lines. Study notes live in `docs/estudos/` and are never committed.

### Order of risk

- A throwaway prototype runs first and answers: (1) does Electron loopback deliver real system audio samples on macOS 26 alongside the microphone; (2) is large-v3-turbo fast enough for the Provisional Transcript on the M5; (3) are the memory targets realistic. Its findings may change the capture fallback, the provisional model and the budget numbers above.

## Testing Decisions

- **Good tests check external behavior through the engine's interface**: commands in, events and query results out. They never assert on internal calls, adapter invocations or private state, so the internals can be refactored freely. Development is test-first (Vitest), one red-green slice at a time.
- **One seam: the Meeting engine.** Integration tests drive it with short audio fixtures through file import and by appending PCM frames per Channel, using a real `whisper-server`, real sherpa-onnx, real SQLite in a temp directory, and a **fake OpenAI-compatible HTTP server** in place of OpenRouter/Ollama. Answers a real model never gives (errors, HTTP failures, invalid JSON, a crash while starting) come from a small **fake `whisper-server` process** that takes the same flags, so the engine's interface stays the only seam. The fake server lets tests assert that every request carries `data_collection: "deny"`, `zdr: true` and a JSON Schema response format, and lets them simulate failures (timeouts, invalid JSON, unknown evidence IDs).
- Covered through that seam: live Meeting lifecycle and stage events; Provisional Transcript events labeled by Channel; Final Transcript replacing provisional Segments; Speaker labeling and fallback to "Others"; renames reflected in Summary input and export; Summary validation and evidence linking; Summary failure and retry; title generation; audio deletion vs retention; FTS search; Markdown export content; Vocabulary passed to transcription; crash recovery (write part of a Meeting, discard the engine, start a new engine on the same data folder, find and finish the interrupted Meeting); delete Meeting.
- Fixtures are short, synthetic or public-domain clips committed to the repo; models are downloaded by the setup script, and tests that need them skip with a clear message when the models are missing.
- **React components are tested** with Testing Library (DOM environment) against a fake preload API: what the User sees and can do in each window, not component internals.
- **Coverage is enforced** by `npm run test:coverage`: engine ≥ 90% lines/statements/functions and ≥ 80% branches; renderer ≥ 80%. The Electron main process, preload and IPC wiring stay thin and are excluded from coverage. Thresholds are never lowered to land a change.
- **Not tested automatically in the MVP:** Electron loopback capture and the AudioWorklet (they depend on macOS permissions and hardware; covered by the prototype and a documented manual check) and the thin main/preload/IPC wiring. No end-to-end UI tests.
- **Evals are separate from tests**: on-demand commands, not part of the default test run, since they are slow and the summary eval costs money. They drive the same engine seam (file import) against a synthetic dataset: scripted meetings with known Decisions, Action Items and Speaker turns, voiced with a distinct TTS voice per participant, plus a small public Portuguese speech set for WER. Metrics: WER, Decision/Action Item precision and recall, evidence-link validity, DER, per-model cost. Results are stored in the repo and summarized in the README. Real meetings are never used.
- **Memory benchmark**: a separate script that runs the built app through idle, recording and processing, and records peak and steady phys_footprint and RSS per process.
- Prior art: none yet (greenfield repo).

## Out of Scope

- Asking questions across Meetings with sources (semantic search/RAG): v1.1.
- Local read-only MCP server exposing Meetings to assistant apps: v1.1.
- Detecting calls and offering to record, and stopping automatically when a call ends: v1.1.
- Folders: v1.1.
- Grounding Meetings in a code repository (linking what was said to the code): v2.
- Dictation into other apps; reading participant names from Zoom/Meet/Teams; calendar integration; share links.
- Recognizing the same person across Meetings or storing voice profiles (ADR 0004).
- Cloud transcription of any kind (ADR 0001).
- Windows and Linux; signed and notarized installers; auto-update.
- End-to-end UI tests.

## Further Notes

- Product reference: Yogurt (MIT, Electron + TypeScript). It is used as a feature reference only; no code is copied. If any snippet is ever reused, it carries the MIT notice. Differentiators: eval-chosen open-weight summary model over ZDR endpoints instead of a local LLM, Decisions and Action Items with evidence, published memory numbers, and code grounding as v2.
- Consent: the app records the other side of a call without their knowledge. The README presents it as bot-free and local-first, and reminds Users to follow local law and their company's policies on recording.
- Running cost: zero except OpenRouter usage. The Apple Developer Program is only needed for signed distribution, which is out of scope.
- Hardware baseline for the targets: Apple M5, 16 GB RAM, macOS 26.
- Domain vocabulary: `GLOSSARY.md`. Decisions: ADRs 0001–0004 in `docs/adr/`.
