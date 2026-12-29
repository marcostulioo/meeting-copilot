<img src="docs/images/logo.svg" width="88" alt="The Meeting Copilot logo: a turn of the conversation, the moment that gets cited, and the next turn">

# Meeting Copilot

[![CI](https://github.com/marcostulioo/meeting-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/marcostulioo/meeting-copilot/actions/workflows/ci.yml)
![macOS 14.2+ on Apple Silicon](https://img.shields.io/badge/macOS-14.2%2B%20%C2%B7%20Apple%20Silicon-black)
![Electron + TypeScript](https://img.shields.io/badge/Electron%20%2B%20TypeScript-local--first-blue)

**A meeting assistant for macOS that takes notes without joining the call.** It records your microphone and your Mac's audio during a meeting on any platform (Meet, Zoom, Teams…), transcribes it **on your Mac** with whisper.cpp, and gives back the Decisions, Action Items and Open Questions, each linked to the moment it was said.

Notes taken by hand during meetings are incomplete, and the usual fixes have a price: a bot that joins the meeting, audio uploaded to a cloud service (not an option for client meetings), or a local LLM that takes several GB of RAM on a 16 GB laptop. Meeting Copilot keeps the audio on your machine, stays at ~45 MB of memory while idle in the menu bar, and only sends the transcript text, never audio, to a zero-data-retention summary endpoint (OpenRouter by default, or Groq directly once you confirm Zero Data Retention is on in your Groq account). You can also keep that text on your Mac with Ollama.

![The history window on "Planejamento da sprint 42": hovering a Decision's time opens a popover with its three evidence Segments, clicking it opens the Transcript tab with them tinted; back on the Summary, hovering a tick of the Meeting ribbon shows its Decision and clicking it jumps to that moment in the Transcript](docs/images/summary-evidence.gif)

> **Recording responsibly.** Meeting Copilot is for keeping your own notes of calls you take part in. No bot joins, so the other participants get no notice from the app. **You** are responsible for telling them and for following the law where you are and your company's policy on recording.

## Contents

[Highlights](#highlights) · [Demo](#demo) · [Results](#results) · [Stack](#stack) · [Architecture](#architecture) · [Install](#install) · [How to run](#how-to-run) · [Tests](#tests) · [Evals and benchmark](#evals-and-benchmark) · [Decisions and learnings](#decisions-and-learnings) · [What's next](#whats-next) · [Privacy](#privacy)

## Highlights

- **No bot in the room.** Electron's own loopback capture (Core Audio Tap) records the system audio of any call app. Capture needs no native helper and no Screen Recording permission.
- **Offers to record when a call starts** (opt-in). A 117 KB Swift helper listens to Core Audio for apps using the microphone and the speakers, without polling and without any permission. When Zoom, Teams, Slack, FaceTime, Webex, Discord or a browser on Meet opens the microphone, a notification offers to record; it never records on its own. When the call ends, the Meeting can stop by itself. The helper uses ~3.6 MB and 0% CPU while it waits.
- **Audio never leaves the Mac** ([ADR 0001](docs/adr/0001-audio-never-leaves-the-machine.md)). whisper.cpp runs with Metal in a sidecar process that only exists while there is work to do ([ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)).
- **Summaries with evidence.** Every Decision, Action Item (owner and due date included) and Open Question cites the transcript Segments it came from. The engine rejects a Summary that cites anything else. **Summary templates** (Default, 1:1, Stand-up, Client call, Interview, or your own instructions) change what the Summary looks for, per Meeting, never these rules.
- **Two transcripts.** A Provisional Transcript appears a couple of seconds behind the conversation in a floating window, labeled **Me** and **Others** by Channel. After the call, a Final Transcript is produced in a second full pass over each Channel. On speakers instead of headphones, the call's echo picked up by the microphone is dropped from **Me**.
- **Voices told apart on-device** (sherpa-onnx, in a process that is killed after each job), so every Speaker can be renamed, by hand or from a name suggestion read in the transcript's text. Voice profiles are never kept between Meetings ([ADR 0004](docs/adr/0004-no-voice-profiles-across-meetings.md)).
- **Measured, not assumed.** WER, DER, provisional latency and memory per phase are measured on committed datasets, and the results are versioned in the repo. The default Whisper model and the clustering threshold were picked from these numbers.
- **Made to feed your assistant.** Export and **Copy as context** render one or many Meetings as Markdown for an LLM: front matter, the Summary first with evidence timestamps, labeled User Notes and a compact transcript, trimmed to a token budget so it fits a context window.
- **Light enough to leave running.** About 45–75 MB idle in the menu bar; whisper-server, Speaker separation and every other extra process start on demand and exit when idle. A whisper-server left behind by a force quit or crash is stopped at the next launch. The budget is an acceptance criterion for every change, checked with `npm run benchmark:memory`.
- **Your Meetings in your assistant, read-only.** A local MCP server ships inside the app, so Claude Desktop (or any MCP client) can search Meetings, read one and list Action Items. The assistant starts it with the app's own binary; it opens the database read-only and costs the app nothing while unused ([ADR 0005](docs/adr/0005-assistants-read-meetings-through-a-read-only-mcp-server.md)).
- **Search by meaning, computed on the Mac.** Type _"quanto vamos gastar"_ and find where someone said _"precisamos fechar o orçamento do trimestre"_. A 118 MB multilingual model, picked by a retrieval eval, embeds recent Meetings in a process that waits for whisper-server to finish and exits after a minute idle. Its vectors expire after 7–30 days, since the Markdown is what you keep ([ADR 0006](docs/adr/0006-search-by-meaning-with-a-local-embedding-model.md)).
- **Ask your Meetings, with Citations.** Ask _"quem ficou de corrigir o bug do login?"_ and get a few short statements, each citing the Segments it rests on; a click opens the Meeting at that moment. Only the passages that pass a relevance gate (about 13 Segments, ~950 tokens; nothing for 7 of the 14 off-topic Questions in the eval, the others being close to a Meeting's topic) go to the same zero-retention provider as Summaries, any statement that cites nothing it was sent is dropped, and when nothing answers it the app says so instead of guessing. When the gate can't run (while a Meeting is recorded or processed, for example), nothing is sent and the pane says when Questions work again. No new process: it reuses search by meaning.
- **Deletes you can take back.** Deleting a Meeting moves it to a Trash for 30 days, where nothing reads it (search, Ask, the MCP server), and the existing hourly housekeeping deletes it for good afterwards, audio and vectors included. No new timer, no new process.
- **A Mac app, not a web form** (v1.2). A three-pane history with a sidebar, a Meeting list grouped by day and the Meeting in **Summary**, **Notes** and **Transcript** tabs (⌘1–3); a **Meeting ribbon** that lays the Meeting out in time, a band per Speaker turn in the Speaker's colour and a tick wherever a claim takes its evidence; a **⌘K command bar**; a System Settings-style **Settings window**; a floating window that shrinks to a **pill** at the screen edge, with **★ Mark** (⌥⌘K) to flag a moment for the Summary; SF Symbols in the native menus; system font and materials with one fixed **purple accent**, the User's choice.
- **Built to fail safely.** Audio is written as a valid WAV on every frame, so a crash, even a SIGKILL, loses at most the last 100 ms frame. The next launch offers to finish the Meeting from that audio.

## Demo

The Meetings in these images are the project's **synthetic eval meetings** (scripted Portuguese conversations, the same ones the evals use), shown in light mode by the app's real interface. **The transcripts, Speakers and Summaries come from the dataset's scripts and ground truth, not from a model run:** the Summaries carry the label `demo-ground-truth via Ollama` for that reason, and the one Answer in the Ask image is hand-written and says so. The name suggestion in the participants image is computed by the app's own rule from those scripts. The images show the interface, not a model's quality. [How the images were made](#how-the-demo-images-were-made).

**The floating window during a call.** It floats over the call app without taking focus. Your microphone is labeled **Me** and the system audio **Others**, a thin ribbon grows as people talk, **★ Mark** (or **⌥⌘K** from any app) writes `★ Marked at 0:50` into your User Notes so the Summary weighs that moment, and you type your notes underneath; the Summary reads them as context.

<p align="center"><img src="docs/images/provisional-transcript.gif" width="380" alt="The floating Provisional Transcript window during a call: Me and Others lines arrive one by one while the elapsed time and the ribbon grow, then Mark adds “★ Marked at 0:50” to the User Notes and “Cliente pediu o status do login na quarta.” is typed above it"></p>

The pill button shrinks it to a **pill** docked at the screen edge: just the header row, with the notes sliding out on hover.

<p align="center"><img src="docs/images/floating-pill.png" width="300" alt="The floating window as a pill: recording dot, 0:59, the live ribbon, a star button, Stop and the button back to the full window, with the User Notes field slid out below"></p>

**A Meeting once it is ready.** The history window has three panes: the sidebar (**Recent**, **Ask**, **Trash** and your **Folders**), the Meeting list grouped by day with a dot per Speaker, and the Meeting. It has a generated title, its Folder chip, a chip per Speaker in that Speaker's colour, the participants (**With**) and three tabs (⌘1/⌘2/⌘3): the **Summary** (Decisions, Action Items with owners, due dates and a checkbox to check them off, kept in the export as `- [x]` and readable by the MCP server, and Open Questions; hover a claim's time to read its evidence, click it to jump to that moment in the transcript), your **Notes** and the **Transcript** in Turns. **Template** picks how the Summary is written for this Meeting (Default, 1:1, Stand-up, Client call, Interview or your own Custom instructions); every template keeps the evidence rule. The toolbar has **Ask**, **Copy as context**, **Export…** and **More**, and right-clicking a Meeting or a Folder opens a native menu with SF Symbols. Meetings can be grouped into **Folders**: the sidebar filters the history (and search) by Folder, and a Meeting moves through its Folder chip, its context menu or by dragging it onto a Folder.

![History window: the sidebar with Recent, Ask, Trash (2) and four Folders; the Meeting list grouped into Today, Yesterday, This week and December 2026; and "Planejamento da sprint 42" open with its Engenharia Folder chip, Speakers Ana, Bruno and Carla, the participants, the Meeting ribbon and the Summary tab: template Default, two Decisions, three Action Items with owner chips and due dates (the first checked off and struck through) and one Open Question](docs/images/history-summary.png)

**The Meeting ribbon.** Above the tabs, the whole Meeting as a thin line: a band each time a Speaker talks, in the Speaker's colour, a tick wherever a Decision, Action Item or Open Question takes its evidence, and a ★ where you marked a moment. Hover a tick to read its claim; click it to jump to that moment in the Transcript.

<p align="center"><img src="docs/images/meeting-ribbon.png" width="600" alt="The top of a Meeting: title, date, Folder chip, Speaker chips, participants and the Meeting ribbon with blue, green and amber bands, one tick highlighted and a popover reading “Open Question 1:31 O banco será migrado para o Postgres 17 nesta sprint ou na próxima? Click to show it in the Transcript”, above the Summary with a checked Action Item"></p>

**Participants and name suggestions.** **With** lists who took part, as you type them. When a Speaker has no name yet, the app may suggest one from what was said ("aqui é o Bruno", "Obrigado, Ana"), with the lines that support it, never from the voice: **Use** names the Speaker and **Dismiss** hides the suggestion for good. A participant's spelling wins, so a first name said in the call can suggest the full name you listed.

<p align="center"><img src="docs/images/participants.png" width="600" alt="A Meeting with Speaker 1 and Speaker 2 not yet named, participants Helena Prado and Igor Santos, and a suggestion: “Speaker 1 may be Helena Prado · was called by name 1:26 +1” with the buttons Use “Helena Prado” and Dismiss, above the ribbon and the Summary with the 1:1 template"></p>

**Copy as context.** One Meeting, or several picked in the history (ticked, by date range or all), goes to the clipboard as one Markdown document for an assistant, within a token budget (150,000 by default). Front matter first, then the Summary with evidence timestamps that also appear in the transcript, your labeled User Notes and a compact Final Transcript with one line per Turn. When it doesn't fit, transcripts are left out first, then User Notes, then Summaries, oldest Meetings first, and the document says what was cut.

![History window: the Copy as context panel above the Meeting list, with "Planejamento da sprint 42" and "Post-mortem do incidente na API de pagamentos" ticked and the message “Copied 2 Meetings as context (about 3,298 tokens)”](docs/images/copy-as-context.png)

The exported file and auto-export use the same format:

```markdown
---
title: 'Lançamento da versão nova'
date: 2026-12-20T15:30
duration: '12:34'
speakers: ['Me', 'Ana']
source: live
language: portuguese
id: '6f1c2a'
link: 'meetingcopilot://meeting/6f1c2a'
---

# Lançamento da versão nova

_"Me" is the User, who recorded the Meeting._

## Summary

### Decisions

- Lançar a versão nova na sexta [0:05](meetingcopilot://meeting/6f1c2a?t=5)

### Action Items

- [ ] Preparar o release notes (owner: Ana; due: quinta) [0:09](meetingcopilot://meeting/6f1c2a?t=9)

### Open Questions

- O suporte estará pronto? [0:14](meetingcopilot://meeting/6f1c2a?t=14)

## User Notes

_Typed by the User; not said in the Meeting._

Ana é a PM do app mobile.

## Final Transcript

[0:00](meetingcopilot://meeting/6f1c2a?t=0) Me: Bom dia, vamos falar do lançamento.

[0:03](meetingcopilot://meeting/6f1c2a?t=3) Ana: Bom dia! [0:05] Decidimos lançar a versão nova na sexta. [0:09] Eu preparo o release notes até quinta.

[0:14](meetingcopilot://meeting/6f1c2a?t=14) Me: Ainda não sabemos se o suporte estará pronto.
```

**Deep links.** Every time in the export, in Copy as context and in what the MCP server gives an assistant is a `meetingcopilot://meeting/<id>?t=<seconds>` link: clicking one (in Obsidian, or in Claude's answer) opens Meeting Copilot at that Meeting, on its Transcript, at that moment, starting the app if it is closed. A deleted Meeting or one in the Trash gets a clear message instead, and a link can never do anything but open a Meeting. From source, macOS can't route the scheme to the unbundled Electron, so pass a link with `npm run open:link -- "<link>"`.

**Command bar.** **⌘K** opens a bar over the history window, from any of the app's windows, that finds Meetings (the same search as the list, by words and by meaning), Folders and commands (New Folder, Import Audio…, Copy Link to Meeting, Show Trash, Settings… and more) as you type; ↑ ↓ and Return pick one, and **Ask** sends what you typed to the Ask pane as a Question.

<p align="center"><img src="docs/images/command-bar.png" width="640" alt="The ⌘K command bar over the history window with “pro” typed: six Meetings, each with its date and the time of the match, the first selected; the Folder Produto with 2 Meetings, and the command Ask “pro”"></p>

**Search across Meetings.** Search covers titles, User Notes and what was said. Accents and case don't matter, and a result opens the Meeting scrolled to the matching Segment. For the last 30 days it also searches **by meaning**: a moment said in other words shows up marked _similar meaning_, after the hits with your words.

![Searching "deploy": the list shows hits in three Meetings ("Planejamento da sprint 42" three times, "Conversa individual entre Helena e Igor" twice and "Monolito modular ou microservices"), each with its time and an excerpt with the word highlighted, and the last one open on its Transcript tab, the matching sentence in the 0:21 Turn tinted](docs/images/search.png)

**Ask your Meetings.** **Ask** in the sidebar opens a pane for Questions about the Meetings of the last 30 days (or of the Folder shown). Each Answer is a list of short statements with **Citations**, the Meeting and the time, that open the Meeting scrolled to the cited Segment; **← Back to Questions** returns to the pane. When nothing in your Meetings answers it, it says so, and says when nothing was even sent. Questions stay while the window is open and are never saved. **The Answer in this image is a hand-written stand-in, not a model's output** (it is labeled as such in the image): no API key was available to call a model, and the [ask eval](#questions)'s answer part has not run yet. The Meetings, the pane and the Citations are the real interface.

![Ask pane: "Quem ficou de corrigir o bug do login?" answered by two statements with Citations to "Planejamento da sprint 42" at 0:42 and 0:38, labeled "Answered by OpenRouter (stand-in Answer, not a model)", and "Qual é a senha do Wi-Fi do escritório?" answered "I didn't find that in your Meetings from the last 30 days. Nothing was sent to the Summary provider."](docs/images/ask-meetings.png)

**Settings.** A System Settings-style window (sidebar panes General, Recording, Transcription, Summary, Calls and Assistant; every change applies as you make it, with an inline confirmation or the reason it was refused) explains the macOS permissions, lets you pick the summary provider (OpenRouter, Groq or Ollama, offline), the default Summary template and your custom instructions, stores the API keys encrypted with the Keychain, and holds the Whisper model that transcribes (picked from the downloaded ones, with their measured size, memory, speed and WER), the Vocabulary of names Whisper should spell right, the audio retention, echo removal, **call detection** (offer to record when a call app opens the microphone, stop when the call ends, and which apps count), the global shortcut, auto-export and the context token budget. A recorded Meeting whose audio was kept can be **transcribed again** with the current model and Vocabulary.

<p align="center"><img src="docs/images/settings-window.png" width="420" alt="The Settings window on its Summary pane: the panes General, Recording, Transcription, Summary, Calls and Assistant in the sidebar; Provider OpenRouter or Ollama, the model, the API key saved in the macOS Keychain, Summary language, and the Template section with the Default template and Custom instructions"></p>

**Your Meetings in an assistant (MCP).** Settings shows the configuration to paste into Claude Desktop, with this app's paths filled in. From then on you can ask Claude things like _"what did we decide about the budget last week?"_ or _"list my open Action Items"_: it calls the app's read-only tools and reads the same Markdown the app exports. [Details](#use-your-meetings-in-an-assistant-mcp).

<p align="center"><img src="docs/images/assistant-settings.png" width="420" alt="The Settings window on its Assistant pane: the Claude Desktop configuration as JSON with this app's paths, a red warning that Meeting text the assistant reads follows the assistant's own data policy, and Copy configuration"></p>

**The Trash.** **Move to Trash** takes a Meeting out of the list at once, without asking, since you can take it back: for 30 days it waits in the **Trash**, where nothing reads it (not search, Ask, Copy as context, export or your assistant). **Restore** puts it back in its Folder; **Delete Now…** asks first and removes it for good, transcript, Summary and any audio included. After 30 days the app deletes it by itself.

<p align="center"><img src="docs/images/trash.png" width="600" alt="The Trash: two Meetings, “Teste de microfone” and “Daily de segunda”, each with the day it was deleted and the days left, the first selected with Restore and Delete Now… buttons"></p>

**The menu bar** (not pictured: macOS menus can't be captured offscreen). While idle, the app is just its mark in the menu bar, with no window and no dock icon. **Start Meeting** (or **⌥⌘R** from any app) adds a small red dot to the icon and shows the elapsed time. The menu, with SF Symbols, also lists the last three Meetings, each opening the history at it. Missing permissions and silent Channels show up as warnings in the menu and as notifications, which lead to the right System Settings pane. [User guide](docs/user-guide.md) covers every screen in detail.

## Results

All numbers below were measured on one machine (Apple M5, 16 GB, macOS 26.6.2) mostly against **synthetic** data (only the FLEURS clips are real speech, read aloud). Treat them as a regression baseline and a floor, not a forecast for real calls: synthetic speech has no noise, crosstalk or call-app compression. Full tables are versioned in [`evals/results/`](evals/results/) and [`benchmarks/results/`](benchmarks/results/).

### Transcription (WER)

Eight scripted meetings in Portuguese with English tech terms (16.7 min, 2 to 4 Speakers) plus 25 real read-speech clips from Google's [FLEURS](https://huggingface.co/datasets/google/fleurs) pt-BR (5.7 min). Diacritics count: in Portuguese, `é` and `e` are different words.

| Whisper model                     | WER, synthetic meetings | WER, FLEURS pt-BR |    Real-time factor (meetings) |
| --------------------------------- | ----------------------: | ----------------: | -----------------------------: |
| **large-v3-turbo q5_0** (default) |                **5.0%** |          **3.7%** | 0.046 (2 min of audio in ~5 s) |
| large-v3-turbo (f16)              |                    5.6% |              3.6% |                          0.061 |
| small                             |                   11.2% |              7.4% |                          0.035 |

The 5-bit quantized model matches the f16 build at less than half the memory (~0.8 GB vs 1.9 GB while transcribing). All three can be picked in Settings, which shows these numbers next to each one. Most remaining errors are English terms read by a Portuguese voice and proper names. Joining words that whisper-server splits across segments took the default from 6.7% to 5.0% on the meetings and from 7.0% to 3.7% on FLEURS. **Vocabulary:** on a meeting full of rare names, giving Whisper the names as its prompt raised term recall from 10% to 85% with `small` and from 46% to 56% with the default model ([details](evals/results/vocabulary.md); one meeting, so a direction rather than a measurement).

### Speaker separation (DER)

Diarization error rate on the eight meetings, with a 250 ms collar and the best one-to-one mapping. "After merges" forgives a voice split in two, since you can fix that by giving both Speakers the same name. Two people merged into one can't be fixed, so the threshold was tuned to avoid merges.

| Clustering threshold |      DER | DER after merges | Exact Speaker count | Segments with the right Speaker |
| -------------------- | -------: | ---------------: | ------------------: | ------------------------------: |
| 0.30                 |    12.4% |             2.2% |                 1/8 |                           86.2% |
| **0.35** (default)   | **6.9%** |         **2.2%** |                 5/8 |                       **92.9%** |
| 0.50 (first guess)   |     9.2% |             9.2% |                 6/8 |                           91.3% |
| 0.70                 |    24.9% |            24.9% |                 2/8 |                           75.3% |

End to end through the app's import, 292 of 312 Segments (93.6%) got the right Speaker. **Caveat:** 8 of the 9 voices come from one synthesizer, and there is no overlapping speech, so the threshold should be retuned on real recordings, made with consent. [All thresholds](evals/results/der.md).

### Echo removal

With the call on speakers, the microphone hears the others too and **Me** repeats their words. The engine drops a "Me" Segment when the "Others" Segments at the same time say at least 85% of its words, in order (3 words or more). Measured on the eight synthetic meetings played as live calls, with the system audio mixed back into the microphone (band-limited, with room reflections, delayed and attenuated) and 29 moments where the User talks over someone:

| Scenario                             | "Me" Segments: User / echo | Echo dropped | User dropped | WER of "Me", off → on |
| ------------------------------------ | -------------------------: | -----------: | -----------: | --------------------: |
| Headphones (no echo)                 |                    174 / 0 |            – |     0 of 174 |           4.7% → 4.7% |
| Speakers, −25 dB, 80 ms              |                   169 / 94 |     47 of 94 |     0 of 169 |         66.9% → 31.3% |
| Speakers, −20 dB, 50 ms              |                  168 / 166 |   108 of 166 |     0 of 168 |        117.3% → 34.4% |
| Speakers, −15 dB, 20 ms              |                  166 / 185 |   135 of 185 |     0 of 166 |        123.3% → 29.2% |
| −20 dB, 50 ms, noisy room (−45 dBFS) |                   175 / 13 |      8 of 13 |     0 of 175 |          16.1% → 9.9% |

No real "Me" Segment was dropped in any scenario; about two thirds of the echo goes. What stays is echo Whisper misheard too much, or Segments mixing the User and the echo. The WER "on" comes from a second engine run, not a replay. **Caveat:** synthetic voices and a simulated room; a real speaker and microphone are still to be checked. [Full results and the threshold grid](evals/results/echo.md).

### Provisional Transcript latency (provisional)

Measured from the end of a speech chunk until its text reaches the window, with whisper-server warm and a ~5.7 s chunk: **median 2.25 s** with one Channel speaking, and 2.27 s / 4.55 s when both Channels speak at once (whisper-server handles one request at a time). These were taken while other test suites loaded the machine. A live run on an idle machine is still to do.

### Memory (phys_footprint, what Activity Monitor shows)

Budget: **under ~150 MB idle**, **under ~2.5 GB for everything during a Meeting**, sidecars included. RSS is published in the full tables, but it counts the shared Electron framework once per process (~185 MB of RSS for 45 MB of real footprint), so the budget is set in phys_footprint.

| Phase                                                                 |  Whole app, steady / peak |
| --------------------------------------------------------------------- | ------------------------: |
| Idle, menu bar only                                                   |            **46 / 46 MB** |
| History window open → closed                                          | 105 / 196 MB → 63 / 64 MB |
| Call detection on (its helper waiting for calls)³                     |                67 / 68 MB |
| Recording (capture + Provisional Transcript windows, whisper-server)¹ |             853 / 1066 MB |
| Processing (Final Transcript, Speaker separation)²                    |             908 / 1057 MB |
| Search by meaning indexing the Meeting (after whisper-server stops)²  |               81 / 213 MB |
| Four searches by words and meaning, then the process's idle exit²     |              163 / 189 MB |
| Idle again, sidecars gone                                             |                65 / 65 MB |
| MCP server while an assistant is connected (its own process)⁴         |                28 / 31 MB |

Budget met in every phase measured: idle stays at 46–68 MB and the worst moment is ~1.1 GB. About three quarters of a Meeting's memory is whisper-server (670–820 MB), which exits 3 minutes after its last job. The Speaker separation process (~210 MB) exits as soon as it answers. The search by meaning process (147 MB at most) starts only once whisper-server is gone and exits a minute after its last search, so it adds nothing to the Meeting's peak or to idle.

¹ **Pending:** the live run's capture was blocked by an unanswered macOS permission prompt, so it recorded silence. A recording with real audio should land around 1.2 GB and still needs measuring. ² Measured on an import of the same clip, which goes through the same Final Transcript and separation. ³ The call-watcher helper itself is **4 MB** (10 MB budget) and used **0.00 s of CPU** over 30 s idle; it runs only while call detection is on and exits when it is turned off. ⁴ Started by the assistant, outside the app; the app stayed at the same footprint and nothing was left behind after disconnecting. [Import run](benchmarks/results/memory-import.md) · [live run](benchmarks/results/memory-live.md) · [seeded run with the MCP server](benchmarks/results/memory-seeded.md) · [method](docs/architecture.md#memory-benchmark-method).

### Search by meaning

42 questions written by hand in other words than the 8 synthetic meetings use, each searching all of them at once ([full table](evals/results/retrieval.md), [method](evals/README.md#running-the-retrieval-eval)):

| Model (int8 ONNX)                     |   Size | Found in the first 10 hits: words / meaning / both fused | Unrelated hits per off-topic query | Process footprint |
| ------------------------------------- | -----: | -------------------------------------------------------: | ---------------------------------: | ----------------: |
| **multilingual-e5-small** (picked)    | 118 MB |                                   0% / **90%** / **90%** |                            **2.5** |            197 MB |
| paraphrase-multilingual-MiniLM-L12-v2 | 118 MB |                                           0% / 88% / 88% |                                6.7 |            210 MB |
| multilingual-e5-base                  | 278 MB |                                           0% / 95% / 95% |                                4.0 |            265 MB |

Each Segment is embedded with one neighbor on each side (83% alone, no gain from two). e5-base finds two more questions, but the rule written before the run keeps a model under two thirds the size unless the bigger one finds more than 5 points more. A query takes ~4 ms once the model is loaded, and a Meeting indexes in ~0.2 s. Word search finds none of these questions by design, since they share no words with the answer. The engine tests check that a Segment found both ways still ranks first.

### Questions

27 Questions written by hand in pt-BR about the 8 synthetic meetings, each with the turns that answer it and a short expected answer, plus 14 off-topic Questions, all asked across every meeting at once through the engine ([full table](evals/results/ask.md), [method](evals/README.md#running-the-ask-eval)). **The retrieval part is free and ran**: the engine built each request exactly as the app does and a stand-in on this Mac recorded it. The relevance gate (ticket 33) was tuned on the first 21 + 6; the other 6 + 8 were written before tuning, as a held-out check, and six of those eight off-topic Questions are close to a meeting's topic on purpose.

| Relevance gate                                      | Questions whose request held an answering Segment | Segments sent per Question | Prompt per Question (estimated) | Off-topic Questions that sent nothing (tuning set / held-out) |
| --------------------------------------------------- | ------------------------------------------------: | -------------------------: | ------------------------------: | ------------------------------------------------------------: |
| none (ticket 28)                                    |                                          27 of 27 |                       20.8 |                   ~1,170 tokens |                                               1 of 6 / 0 of 8 |
| **0.875 by meaning alone, 0.86 with a shared word** |                                      **27 of 27** |                   **12.8** |                 **~950 tokens** |                                           **5 of 6 / 2 of 8** |

So the passages that answer each Question still reach the model, out of 312 Segments, while about 4% of the Meetings' text leaves the Mac per Question (7% before). Off-topic Questions sent 5.8 Segments on average instead of 15.4: the one left in the tuning set (Igor's vacation) sends 2 Segments about Igor, and the near-topic ones (Kubernetes documentation, a tablet version…) still reach the Segments on that topic, where answering "not found" is up to the model. That, and whether the Answers are right and cite the right Segments, is the **answer part, which has not run yet**. It needs an API key (estimated $0.01–$0.14 for the 34 Answers that call the model): `OPENROUTER_API_KEY=… npm run eval:ask -- --yes`.

### Summaries

The harness is ready: precision, recall and F1 for Decisions and Action Items, owner and due-date accuracy, evidence validity, failure rate, latency and cost for three open-weight models on OpenRouter, with a winner rule written down before the first run ([method](evals/README.md#running-the-summary-eval)). **It has not run yet.** It needs an API key and a few cents (estimated $0.04–$0.36): `OPENROUTER_API_KEY=… npm run eval:summary -- --yes`. Until then, `deepseek/deepseek-v4.1-flash` is a provisional default, picked as the open-weight model with the most zero-data-retention endpoints that support structured outputs.

### Tests

**1,800 tests in 140 files** (Vitest), against a real `whisper-server`, real sherpa-onnx and real SQLite. Coverage gates are set per area and enforced in CI: engine, recorder, desktop shell logic, first-run setup, MCP server and eval/benchmark logic at ≥ 90% lines and ≥ 80% branches, renderer at ≥ 80%. Overall coverage: 98.54% statements, 94.53% branches, 99.03% functions, 99.47% lines. Per area, lines / branches: engine 98.9% / 93.0%, recorder 99.6% / 94.9%, desktop 100% / 100%, setup 100% / 86.7%, renderer 99.9% / 96.7%, MCP server 100% / 97.1%, eval and benchmark logic 99.8% / 92.2% and 100% / 96.6%. See [Tests](#tests).

## Stack

| Technology                                                             | Why                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Electron + TypeScript**, electron-vite, React                        | One language for capture, UI and the AI pipeline. Electron's loopback capture records system audio without a Swift helper ([ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)).                                                                                                                                                                                                                      |
| **electron-builder**                                                   | `npm run package` builds the `.app` and `.dmg` from electron-vite's output with one config file: Info.plist keys, ad-hoc signing, the native addon kept out of `app.asar`, unused locales dropped. Electron Forge would also work, but it wants to own the build that electron-vite already does.                                                                                                                      |
| **Swift + Core Audio process objects** (`call-watcher`)                | Call detection needs to know which app uses the microphone, which only Core Audio tells, without polling or a permission. A 117 KB `swiftc -O` helper speaks JSON lines to the main process and runs only while its Setting is on.                                                                                                                                                                                     |
| **Electron `Tray`, `globalShortcut`, `utilityProcess`, `safeStorage`** | The menu bar app, the ⌥⌘R shortcut, an isolated process for native ML code, and an API key encrypted with a Keychain-held key, all built in.                                                                                                                                                                                                                                                                           |
| **AudioWorklet + `MessagePort`**                                       | Downmixes and resamples each Channel to 16 kHz mono Int16 on the audio thread, then sends 100 ms frames straight to the main process. No DSP library.                                                                                                                                                                                                                                                                  |
| **whisper.cpp (`whisper-server`)**, large-v3-turbo q5_0 + Silero VAD   | Local transcription with Metal, in a sidecar started on demand, so the ~0.8 GB model isn't held in memory all day. The model was picked by measuring WER, speed and memory.                                                                                                                                                                                                                                            |
| **sherpa-onnx** (pyannote segmentation 3.0 + 3D-Speaker CAM++)         | Offline Speaker separation on the CPU, Apache 2.0. Its prebuilt Node addon loads unchanged in Node and in Electron, with no rebuild per Electron version. CAM++ won a measured comparison against three other embedding models.                                                                                                                                                                                        |
| **OpenRouter (open-weight models) over plain `fetch`**                 | Summaries from an open-weight model, restricted in code to zero-data-retention endpoints, instead of a local LLM that would need GBs of RAM ([ADR 0003](docs/adr/0003-summaries-via-openrouter-open-weight-models.md)). The same OpenAI-compatible adapter also talks to Ollama for offline use. Strict JSON Schema output, validated again by the engine.                                                             |
| **Groq, direct, through the same adapter**                             | An opt-in provider for a User who wants one processor under a direct contract and fast open-weight inference (`openai/gpt-oss-120b` by default: a production model with strict JSON Schema output). No SDK: Groq's API is OpenAI-compatible. Groq's ZDR can't be checked through its API, so nothing is sent until the User confirms it ([ADR 0007](docs/adr/0007-groq-as-a-direct-summary-provider-gated-by-zdr.md)). |
| **SQLite via `node:sqlite` + FTS5**                                    | Built into Node 24 and Electron 45, so there's no native addon to rebuild. FTS5 with `remove_diacritics` gives accent-insensitive search without a search server.                                                                                                                                                                                                                                                      |
| **ONNX Runtime (`onnxruntime-node`) + multilingual-e5-small int8**     | Search by meaning on the CPU, in an on-demand `utilityProcess`. Its weights are mapped from the model file (an external-data graph written at first use), and a byte-level tokenizer replaces Hugging Face's ~200 MB one. Vectors are int8 blobs in SQLite, ranked in JavaScript: a few thousand need no vector extension ([ADR 0006](docs/adr/0006-search-by-meaning-with-a-local-embedding-model.md)).               |
| **`afconvert`**                                                        | Ships with macOS and decodes mp3/m4a/wav, so ffmpeg isn't needed.                                                                                                                                                                                                                                                                                                                                                      |
| **Vitest, Testing Library + jsdom, `@vitest/coverage-v8`**             | Fast TypeScript tests in plain Node that drive the engine without Electron. Component tests check what the User sees, and coverage gates are set per area.                                                                                                                                                                                                                                                             |
| **macOS `say` + FLEURS**                                               | Reproducible synthetic meetings with known Speaker turns and Summary items, plus real read speech for WER. No real meetings are ever used.                                                                                                                                                                                                                                                                             |

## Architecture

The code has two layers. The **Meeting engine** (`src/engine/`) is plain TypeScript with no Electron dependency and owns every domain rule. Everything goes through one interface: commands go in, events and queries come out. The **Electron shell** (`src/main/`, `src/preload/`, `src/renderer/`) only draws windows and forwards calls and events, and its IPC handlers contain no logic. The menu bar's state machine (`src/recorder/`) and the first-run setup (`src/setup/`: which models are installed, downloads checked against their SHA-256) are plain TypeScript too, so they are tested without Electron.

### Processes

```mermaid
flowchart TB
  subgraph Mac["Your Mac"]
    Capture["Hidden capture window<br/>mic: getUserMedia<br/>system audio: loopback<br/>AudioWorklet to 16 kHz"]
    Windows["React windows<br/>History, Settings,<br/>floating Provisional Transcript"]
    subgraph Main["Electron main process"]
      Tray["Menu bar icon<br/>+ global shortcut"]
      Recorder["Recorder<br/>state machine, warnings"]
      IPC["Thin IPC bridge"]
      Engine["Meeting engine<br/>plain TypeScript, no Electron"]
      DB[("SQLite + FTS5")]
    end
    subgraph Workers["Child processes, started on demand"]
      Whisper["whisper-server<br/>whisper.cpp + Metal<br/>stops after 3 min idle"]
      Diar["Speaker separation<br/>utilityProcess + sherpa-onnx<br/>killed after each job"]
      Embed["Search by meaning<br/>utilityProcess + ONNX Runtime<br/>after whisper-server, exits 60 s idle"]
      Calls["call-watcher (Swift)<br/>who uses mic / speakers<br/>only while its Setting is on"]
    end
    Ollama["Ollama<br/>optional, offline"]
  end
  OpenRouter["OpenRouter<br/>zero-data-retention endpoints"]
  Groq["Groq<br/>optional, after the User<br/>confirms Zero Data Retention"]

  Capture -- "100 ms frames" --> Recorder
  Tray -- "start / stop" --> Recorder
  Calls -- "JSON lines" --> Recorder
  Windows <-->|"preload API"| IPC
  Recorder -- "appendAudio" --> Engine
  IPC -- "commands, events" --> Engine
  Engine --> DB
  Engine -- "audio, localhost HTTP" --> Whisper
  Engine -- "WAV path" --> Diar
  Engine -- "Segment and query text" --> Embed
  Engine -. "text only: transcripts,<br/>Question passages" .-> OpenRouter
  Engine -. "the same text,<br/>instead of OpenRouter" .-> Groq
  Engine -.-> Ollama
```

### Meeting lifecycle

Every stage is stored, so the history window, the menu bar and crash recovery all read the same state. At startup, a Meeting left in a working stage is settled: a live one becomes _interrupted_ (its audio is still on disk), and **Finish** resumes it from the step it reached.

```mermaid
flowchart LR
  live(["Start Meeting"]) --> recording
  file(["Import audio file"]) --> transcribing
  recording -- "Stop Meeting" --> transcribing
  transcribing --> separating["separating-speakers"]
  separating --> summarizing --> ready
  ready -- "Regenerate Summary" --> summarizing
  transcribing -- "error" --> failed
  recording & separating -. "crash or quit" .-> interrupted
  interrupted -. "Finish" .-> transcribing
  interrupted -. "Discard" .-> deleted(["deleted"])
```

- **Live Meeting:** each Channel is written to its own WAV, patched on every frame so the file is always valid. Meanwhile, chunks cut at pauses go to whisper-server one request at a time for the Provisional Transcript. When the Meeting stops, each Channel is transcribed whole, labeled **Me** or **Others** and merged by time. The voices on the system audio are told apart, the audio is deleted (or kept, per Settings), and only then is the text summarized.
- **Imported file:** decoded with `afconvert`, then the same Final Transcript, separation and Summary steps, with voices labeled "Speaker 1, 2…".
- **Summary:** the transcript is sent as `#<segment id> [time] Speaker: text`, with a strict JSON Schema (title, Decisions, Action Items with owner and due date, Open Questions, each with `evidenceSegmentIds`). A Summary is rejected if any item cites no Segment or a Segment outside the Meeting. Any failure (no key, no network, invalid answer) still leaves the Meeting _ready_ with its transcript, showing "Summary failed" and a retry button.

```
src/
  engine/     Meeting engine: store, decoder, transcriber, sidecar, diarizer, summary, export (no Electron)
  recorder/   Menu bar logic: recorder state machine, capture warnings, tray view (no Electron)
  desktop/    Window chrome and frames, app and context menu templates (no Electron at run time)
  main/       Electron main process: lifecycle, windows, tray, capture window, IPC bridge
  preload/    Sandboxed bridges for the windows and the capture window
  renderer/   React windows (history, Settings, Provisional Transcript) and the capture page
  shared/     IPC contract and model list
tests/        Engine integration, renderer component, recorder, eval and benchmark logic tests
evals/        Datasets, eval commands, scoring logic and versioned results
benchmarks/   Memory benchmark and its results
```

Further reading: [architecture in depth](docs/architecture.md) (engine interface, every pipeline, live capture, testing strategy), [all decisions](docs/decisions.md), [ADRs](docs/adr/), and the domain vocabulary in [`GLOSSARY.md`](GLOSSARY.md).

## Install

Meeting Copilot is a personal project, so there is no signed download: you build the app once on your Mac, and from then on it runs from `/Applications` like any other app, without a terminal.

```bash
brew install whisper.cpp                 # provides whisper-server (the app finds Homebrew's)
git clone https://github.com/marcostulioo/meeting-copilot.git
cd meeting-copilot
npm install
npm run make:signing-identity            # optional, once: keeps the permissions across updates
npm run package                          # → dist/Meeting Copilot-0.1.0-arm64.dmg
```

Open the `.dmg` and drag **Meeting Copilot** to **Applications** (the app alone is in `dist/mac-arm64/`). It is an arm64 build for macOS 14.2+: about 290 MB installed, a 128 MB `.dmg`. A build made on your own Mac carries no quarantine flag, so Gatekeeper lets it open.

**First run.** While whisper.cpp or a model is missing, opening the app shows a setup window instead of the history. It shows the `brew install whisper.cpp` command with a **Check again** button and downloads the missing models (~745 MB) into `~/Library/Application Support/Meeting Copilot/models/` with a progress bar. Each file is checked against the size and SHA-256 in [`src/shared/models.json`](src/shared/models.json), and a file that doesn't match is thrown away. This is the same code as `npm run setup:models`, so models you already downloaded count.

<p align="center"><img src="docs/images/first-run-window.png" width="420" alt="The first-run window: a sidebar of setup steps (whisper.cpp and Models missing, Ready not yet); whisper.cpp not found, with the brew install command and Check again; the six models, three missing and three installed, and a progress bar reading “Downloading ggml-large-v3-turbo-q5_0.bin (1 of 3): 220 of 580 MB”"></p>

**Permissions.** The first Meeting you start makes macOS ask for **Microphone** and **System Audio Recording** for "Meeting Copilot", with its own icon and an explanation of why. Allow both. If you said no, **Settings…** › _Recording permissions_ opens each System Settings pane. Screen Recording is never needed.

**Day to day.** The app lives in the menu bar. The dock icon appears only while the history, Settings or setup window is open. It shares its data folder with the app run from source (Meetings, Settings, models), so quit one before starting the other, or give the source copy its own folder with `MEETING_COPILOT_DATA_DIR`.

**Updates.** Pull, run `npm run package` again and replace the app in `/Applications`. The bundle id (`io.github.marcostulioo.meetingcopilot`) and the data folder stay the same, so Meetings and Settings carry over. The permissions carry over only if the code identity stays the same:

- With the **local signing certificate** from `npm run make:signing-identity`, every build is signed by the same self-signed certificate, so macOS sees the same app and keeps the grants. The script puts it in your login keychain. The first `npm run package` after that may ask to let `codesign` use the key: choose **Always Allow**.
- **Without it**, the build is signed ad hoc. Its identity is the hash of that exact build, so after an update macOS asks again, or the menu bar warns that a permission is missing. Run `tccutil reset All io.github.marcostulioo.meetingcopilot` and allow both again when asked.

Signed and notarized distribution (Apple Developer ID, hardened runtime, notarization) is out of scope: it needs a paid Apple Developer account, and the app is built for one Mac. Packaging also stays out of CI, since macOS runner minutes are costly on a private repo.

### Use your Meetings in an assistant (MCP)

Meeting Copilot ships a local, read-only [MCP](https://modelcontextprotocol.io) server. An assistant that speaks MCP over stdio, such as Claude Desktop, starts it when it needs it and stops it when it quits. The app does not need to be running, and nothing runs in the app for it.

1. Open **Settings…** › _Use your Meetings in an assistant_ and click **Copy configuration**.
2. In Claude Desktop, open **Settings › Developer › Edit Config**. Merge the copied JSON into `~/Library/Application Support/Claude/claude_desktop_config.json`, next to any servers already there, and restart Claude Desktop.

For the app in `/Applications` the snippet is:

```json
{
  "mcpServers": {
    "meeting-copilot": {
      "command": "/Applications/Meeting Copilot.app/Contents/MacOS/Meeting Copilot",
      "args": [
        "/Applications/Meeting Copilot.app/Contents/Resources/app.asar/out/main/mcp-server.js"
      ],
      "env": { "ELECTRON_RUN_AS_NODE": "1" }
    }
  }
}
```

`ELECTRON_RUN_AS_NODE` makes the app's binary run the server as plain Node: no window, no Dock icon, no second copy of the app. From source, after `npm run build`, use `"command": "node", "args": ["<repo>/out/main/mcp-server.js"]` (or `npm run --silent mcp` to try it in a terminal). Set `MEETING_COPILOT_DATA_DIR` in `env` to read another data folder.

| Tool                | What it does                                                                                                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_meetings`   | Searches titles, User Notes and transcripts like the app does (`query`, optional `since`/`until` dates, `folder` name or `noFolder`, `limit` up to 25), with excerpts, each Meeting's Folder and deep links (to each Meeting and each transcript match). Without a query, lists the most recent Meetings. Dates are local time. |
| `get_meeting`       | One Meeting as the export's Markdown (its Folder in the front matter): Summary with evidence times (deep links), User Notes and Final Transcript. Over about 12,000 tokens it is shortened like Copy as context; `part` reads the Summary or the transcript in full, in pages.                                                  |
| `list_action_items` | Action Items with owner, due date, done state (checked off in the app) and Meeting, filtered by `owner`, `due`, `status` (`open` or `done`), dates and `folder`/`noFolder` (`limit` up to 200).                                                                                                                                 |

The server opens the database read-only and never writes to it, never touches audio or the API key, and reads while the app records (the database is in WAL mode). **Meeting text the assistant reads follows the assistant's data policy, not the OpenRouter zero-retention guarantee** that covers Summaries. While connected it uses about 28 MB (phys_footprint, 31 MB peak), the app's own footprint does not change, and it exits when the assistant disconnects ([seeded run](benchmarks/results/memory-seeded.md)).

## How to run

To work on the code: run it from source.

### Prerequisites

- macOS 14.2 or newer on Apple Silicon
- Node.js 24+ and npm
- whisper.cpp: `brew install whisper.cpp` (provides `whisper-server`)
- Optional, for call detection: `swiftc`, from Xcode or the Command Line Tools (`xcode-select --install`). `npm run build`, `npm run dev` and `npm run package` compile the helper with it; without it they build the app without the helper, and Settings › Calls says call detection is unavailable
- About 650 MB of free disk space for the models (1.1 GB with the optional test model)
- For Summaries: an [OpenRouter API key](https://openrouter.ai/settings/keys) entered in **Settings…**, or a [Groq API key](https://console.groq.com/keys) with [Zero Data Retention](https://console.groq.com/settings/data-controls) turned on in the Groq console, or a local [Ollama](https://ollama.com). Without any of them, Meetings still get their Final Transcript.

No Xcode, cmake or ffmpeg needed.

### Install and set up

```bash
git clone https://github.com/marcostulioo/meeting-copilot.git
cd meeting-copilot
npm install                # also downloads the Electron binary
npm run setup:models       # Whisper large-v3-turbo (q5_0) + Silero VAD + Speaker separation + search by meaning models
```

`setup:models` downloads into `~/Library/Application Support/Meeting Copilot/models/` and skips files that are already there. Add `-- --with-test-model` to also fetch the smaller `ggml-small.bin` the tests prefer, or `-- --test-models-only` for just what the tests need. `-- --whisper <file>` fetches another Whisper model to pick in Settings (`ggml-large-v3-turbo.bin` or `ggml-small.bin`; Settings shows the exact command for each model that is missing).

### Run

```bash
npm run start:mac      # build and launch through LaunchServices (recommended, see Permissions)
npm run dev            # run from source with HMR
```

The app appears as an icon in the menu bar. To try it without a call, choose **Open History**, then **File › Import Audio…** (⌘O), and pick one of the synthetic meetings in [`evals/datasets/synthetic-meetings/`](evals/datasets/synthetic-meetings/). To record, use **Start Meeting** or **⌥⌘R**.

Other commands:

```bash
npm run package        # build the .app and .dmg into dist/ (see Install)
npm run build          # typecheck and build to out/
npm start              # run the built app
npm run typecheck      # main/engine and renderer
npm run check:capture  # scripted manual check of the live capture (see the testing strategy)
npm run --silent mcp   # the MCP server from out/ on stdin/stdout (after npm run build)
npm run check:calls    # manual check of call detection with your call apps (see Tests)
```

### Environment variables

All are optional. Copy [`.env.example`](.env.example) to `.env` to override them. The summary provider, model and language are chosen in Settings.

| Variable                             | Default                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `WHISPER_SERVER_PATH`                | `/opt/homebrew/bin/whisper-server`, then `PATH`                                                                          |
| `MEETING_COPILOT_WHISPER_MODEL`      | `<app data>/models/ggml-large-v3-turbo-q5_0.bin`                                                                         |
| `MEETING_COPILOT_DATA_DIR`           | `~/Library/Application Support/Meeting Copilot` (development: another data folder and single-instance lock, same models) |
| `MEETING_COPILOT_TEST_WHISPER_MODEL` | `<app data>/models/ggml-small.bin`, then the app's model                                                                 |
| `OPENROUTER_API_KEY`                 | none. A development fallback, used only while no key is saved in Settings                                                |
| `GROQ_API_KEY`                       | none. The same fallback for Groq (which still needs the Zero Data Retention box ticked in Settings)                      |
| `MEETING_COPILOT_DEV_COMMANDS`       | off in the packaged app. `1` makes it accept the scripted checks' `SIGUSR2` commands, as the app run from source does    |

### Permissions

Recording needs two macOS permissions: **Microphone** and **System Audio Recording** (System Settings › Privacy & Security › Screen & System Audio Recording › _System Audio Recording Only_). Screen Recording is not needed. macOS grants them to the app's _responsible process_, which depends on how the app was started:

- **`npm run start:mac`** launches the built Electron.app through LaunchServices, so **Electron** asks for both permissions itself (allow them for "Electron"). It runs a copy of the build from `$TMPDIR/meeting-copilot-app`, because files under `~/Desktop`, `~/Documents` or `~/Downloads` would trigger a "Files and Folders" prompt. Its output goes to that folder's `app.log`, and Ctrl-C quits.
- **`npm run dev` / `npm start`** make Electron a child of your terminal, so macOS checks the **terminal app's** permissions instead. VS Code's integrated terminal can hold System Audio Recording. **Ghostty and Terminal.app can't**: the system audio arrives silent and the menu bar warns about it.

The packaged app (see [Install](#install)) asks for both permissions under its own name, with `NSMicrophoneUsageDescription` and `NSAudioCaptureUsageDescription` in its Info.plist. That avoids granting them to a generic "Electron" whose grants follow each copy's path.

**Troubleshooting:** if `npm run dev` builds but never opens, Vite's file watcher is stalled. Run `VITE_USE_POLLING=1 npm run dev` instead.

## Tests

```bash
npm test               # run once (the TDD loop)
npm run test:watch     # watch mode
npm run test:coverage  # with coverage; fails below the thresholds
```

Nine Vitest projects: **engine** (Node), **renderer** (jsdom), **recorder**, **desktop** (window frames and native menu templates), **main** (design tokens), **setup** (model checks and downloads against a local HTTP server), **mcp** (the MCP server through the SDK's real client, in memory and over stdio with Node and Electron's binary), **evals** and **benchmarks** (the scoring and measuring logic). The engine tests only use the engine's public interface, with a real `whisper-server`, real sherpa-onnx, real SQLite in a temp folder and short synthetic Portuguese clips. Test doubles sit at process boundaries, never inside the code: a fake `whisper-server` script for answers a real model never gives (crashes, HTTP errors, split words, slow answers), fake OpenAI-compatible HTTP servers for OpenRouter and Ollama (no test calls a real provider), a fake Keychain, a fake separation process and a fake embedding process whose vectors count hand-picked concepts, so a test knows which Segments mean the same. Crash recovery is tested by abandoning an engine mid-Meeting and starting a new one on the same data folder. Tests that need a Whisper model skip with a message when none is installed, so run `npm run setup:models` first.

| Coverage gate (`vitest.config.mts`)                               | Lines / statements / functions | Branches |
| ----------------------------------------------------------------- | ------------------------------ | -------- |
| Meeting engine (`src/engine`)                                     | ≥ 90%                          | ≥ 80%    |
| Recorder (`src/recorder`)                                         | ≥ 90%                          | ≥ 80%    |
| Desktop shell logic (`src/desktop`)                               | ≥ 90%                          | ≥ 80%    |
| First-run setup (`src/setup`)                                     | ≥ 90%                          | ≥ 80%    |
| MCP server (`src/mcp`)                                            | ≥ 90%                          | ≥ 80%    |
| Renderer (`src/renderer`)                                         | ≥ 80%                          | ≥ 80%    |
| Eval harness (`evals/lib`) and benchmark logic (`benchmarks/lib`) | ≥ 90%                          | ≥ 80%    |

The thin Electron wiring (`src/main`, `src/preload`, `src/shared`) and entry files are excluded on purpose. The live capture depends on macOS permissions and hardware, so it can't run in a test. It has a scripted manual check instead (`npm run check:capture`).

Call detection is tested without Swift or real call apps: the decisions (offer, browsers, mute, stop) run against a real recorder with a fake helper that the test feeds "who uses the mic and the speakers", and the process lifecycle (flags, JSON lines, stdin close, kill, crash, missing build) against a fake helper process that speaks the same JSON lines. What only real apps can show has a manual check, about 10 minutes:

1. **Which apps it sees:** `npm run check:calls` runs the helper alone and walks you through joining, muting, unmuting and leaving a call in each app you have (Zoom, Meet in Chrome and Safari, Teams, Slack, FaceTime), plus Voice Memos and dictation as apps that aren't calls; `s` skips one. It prints when each app used the microphone and the speakers next to your marks. An app missing from the timeline under its call isn't seen; one listed as "not a call app" needs its bundle id added in **Settings › Calls**.
2. **The app itself:** `npm run start:mac`, turn on both options in **Settings › Calls**, join a Zoom test call (https://zoom.us/test): a notification offers to record. Click it: the Meeting starts. Mute for a minute (it keeps recording), then leave: about 30 s later the Meeting stops and a notification says so. Leaving a call before answering takes the offer away.

**CI** ([`ci.yml`](.github/workflows/ci.yml)) runs `npm run typecheck` and `npm run test:coverage` on every push to `main` and every pull request, on an Apple Silicon runner (`macos-26`), with whisper.cpp from Homebrew and the cached test models. The full strategy, test by test, is in [architecture in depth](docs/architecture.md#testing-strategy).

## Evals and benchmark

Evals measure quality on fixed datasets and are **not** part of `npm test`: they are slow, need the models, and write versioned results. They drive the same seam as the tests (the engine's file import, or a live Meeting for the echo eval). See [`evals/README.md`](evals/README.md) for the method, dataset licenses and ground-truth format.

```bash
npm run setup:models -- --with-test-model   # the evals compare every installed model
npm run eval:download-fleurs                # public pt-BR speech: ~17 MB download, not committed
npm run eval:wer                            # WER and real-time factor per Whisper model
npm run eval:vocabulary                     # spelling of rare names, without and with a Vocabulary
npm run eval:der                            # diarization error rate per clustering threshold (~10 min)
npm run eval:echo                           # echo removal with the call on speakers (~15 min)
npm run eval:retrieval                      # search by meaning: recall per embedding model (~5 min)
npm run eval:ask                            # Questions: free retrieval part, then the answer part's estimated cost (~3 min)
OPENROUTER_API_KEY=sk-or-… npm run eval:ask -- --yes       # also the answer part (estimated $0.01–$0.14)
npm run eval:summary                        # Summary eval: prints the estimated cost and stops
OPENROUTER_API_KEY=sk-or-… npm run eval:summary -- --yes   # runs it (a few cents)
EVAL_SUMMARY_PROVIDER=groq npm run eval:summary            # the same through Groq: estimate only
EVAL_SUMMARY_PROVIDER=groq EVAL_GROQ_ZDR_CONFIRMED=yes GROQ_API_KEY=gsk_… npm run eval:summary -- --yes
npm run benchmark:memory                    # memory per process and phase, against the budget
```

`benchmark:memory` builds the app, launches it on a throwaway data folder and samples every app process once per second from outside the app, and ends with an assistant connected to the MCP server. `BENCHMARK_SOURCE=import` needs no capture permissions; `BENCHMARK_SOURCE=seeded` skips the Meeting and measures idle, the history window and the MCP server over 30 seeded Meetings in about 3 minutes.

## Decisions and learnings

The main trade-offs are below. Each of the others, from the SQLite driver to how search queries are escaped, is written up in [`docs/decisions.md`](docs/decisions.md).

- **Local transcription, cloud summaries of text only** ([ADR 0001](docs/adr/0001-audio-never-leaves-the-machine.md), [ADR 0003](docs/adr/0003-summaries-via-openrouter-open-weight-models.md)). A local LLM would take several GB of RAM next to Whisper on a 16 GB Mac and summarize worse. So only text leaves the Mac, and every OpenRouter request carries `zdr: true`, `data_collection: "deny"` and `require_parameters: true`, hard-coded and tested. Groq is the one other remote provider, sent to only at `api.groq.com` and only after the User confirms Zero Data Retention, since Groq offers no per-request guarantee the app could set or check ([ADR 0007](docs/adr/0007-groq-as-a-direct-summary-provider-gated-by-zdr.md)). Any other base URL must be on localhost. The trade-off is a network dependency for Summaries, mitigated by an Ollama mode.
- **Electron with an on-demand whisper.cpp sidecar** instead of a Swift app or a Node addon ([ADR 0002](docs/adr/0002-electron-with-on-demand-whisper-sidecar.md)). A single language, the model's memory kept outside the app and released after 3 idle minutes, and a Whisper crash fails one Meeting instead of the app. The prototype (ticket 01) checked loopback capture first, since without it the plan would have fallen back to a native helper.
- **Two transcription passes, "Me" and "Others" by Channel.** Each Channel is transcribed separately, so who spoke on your side is exact without any voice analysis. The Provisional Transcript is cut at pauses by energy against an adaptive noise floor, one request at a time. When it falls behind, waiting chunks are merged into one request (Whisper pads every request to 30 s anyway), and only past 30 s of waiting audio is the oldest dropped.
- **Speaker separation tuned for errors you can fix.** At threshold 0.35 every remaining error is a voice split in two, which renaming fixes. From 0.40 up, people merge, which nothing fixes. The embeddings live only in a short-lived `utilityProcess`, so no voice profile can outlive a Meeting ([ADR 0004](docs/adr/0004-no-voice-profiles-across-meetings.md)). That's an LGPD (Brazil's data protection law) concern turned into a design constraint.
- **Evidence or nothing.** Structured-output support differs across providers, so the schema stays in the common subset and the engine checks the rest: each item needs evidence, and every cited Segment must belong to the Meeting. One sloppy item fails the whole Summary, which a retry button and the Summary eval keep in check.
- **Crash safety by construction.** The WAV header is rewritten after every 100 ms frame (two 4-byte writes), so the file on disk is always playable. "Interrupted" is a real stage, settled once at startup under a single-instance lock, rather than computed on every query.
- **Memory budget in phys_footprint, measured from outside.** RSS made the 150 MB idle target impossible, because it counts the Electron framework once per process. phys_footprint is what macOS and Activity Monitor use, so the budget moved there, and the benchmark reads `footprint` and `ps` from a separate process instead of adding code to the app.
- **One test seam, fakes at process boundaries.** Tests never reach into the store or the sidecar, so the internals stayed free to change over 22 tickets. Coverage gates per area stop well-tested engine code from hiding an untested window.
- **Echo removed by comparing text, not the signal.** A real echo canceller would run on every frame and could eat the User's voice when both talk. Both Channels are transcribed anyway, so a "Me" Segment is dropped when the "Others" at the same time say the same words in order. The threshold (85%, 3 words or more) sits above the User's most call-like Segment on the eval (0.80), so no real "Me" was dropped. The trade-off: it removes whole Segments, never the echo inside one.
- **Markdown written for an assistant first.** The main use of an export is pasting it into an assistant as context, so there is one format for the file, auto-export, the clipboard and the MCP server, rendered by a pure engine module. The Summary comes first, evidence is cited with the timestamps the transcript itself shows, and the transcript is compacted into Turns to save tokens. User Notes are included but labeled, so an assistant never puts them in a Speaker's mouth. The token count is a rough estimate (a third of a token per ASCII character, one per other character, so about three characters a token where English averages four) rather than a shipped tokenizer. Tokenizers differ between assistants and would add weight to the app, and an estimate that errs high is enough to stay under a budget with headroom.
- **Search by meaning that never adds to a Meeting's peak.** The embedding process waits until no Meeting is recording or processing and whisper-server has stopped, a starting Meeting kills it, and searches fall back to words meanwhile. Fitting it in ~200 MB took three measured fixes: weights mapped from the file instead of copied (ONNX external data pointing back into the original model, ~160 MB less), a tokenizer kept as UTF-8 bytes in one buffer (the Hugging Face one took ~200 MB, a `Map` of 250,000 strings still ~60 MB), and batches bounded by tokens with the arena off (16 long texts held ~500 MB). Vectors expire after 7–30 days: they are derived, and the Markdown is what the User keeps and gives assistants. Hits are fused by reciprocal rank fusion, which needs no common scale between bm25 and cosine scores.
- **Questions that refuse instead of guessing** (ticket 28). Retrieval runs on the Mac and only its passages leave it: the 10 Segments closest to the Question (by meaning, and by any of its words, so a name the small model doesn't know still matches), each with its neighbors, the Meeting's title and date, and the Question in a message of its own so nothing in it can pass for a transcript line. The model must cite a Segment ID it was sent for every statement; the engine drops a Citation to anything else and a statement left without one, and turns an empty result into "not found". Nothing close enough means nothing is sent at all. Unlike a Summary, where one bad item fails the whole Summary, here a bad statement is dropped and the rest kept, since every statement left is still backed. Questions cover only the vector retention window, the same one search by meaning uses, so they stay cheap and need no other process; older Meetings stay available through export and the MCP server.
- **A relevance gate keeps off-topic Questions on the Mac** (ticket 33). A shared word used to be enough to send a Segment, so a Question about the office party sent passages that mentioned "ano". Now a Segment with a shared word must also be as close in meaning as search asks (0.86), and one found by meaning alone must be closer (0.875): two weak signals stand in for one strong one. No single floor worked, since e5 squeezes similarities into 0.80–0.95 and the hardest on-topic and off-topic Questions overlap there; the pair was picked on the ask eval, checked on Questions written before tuning, and preferred over a pair that refused one more off-topic Question but lost on-topic ones as soon as similarities moved by a few thousandths. Search keeps its own 0.86 floor: nothing leaves the Mac there, and 0.875 would cost it 6 of 42 queries.
- **Questions fail closed when the gate can't run** (ticket 34). Ticket 33 still sent unchecked word hits whenever search by meaning couldn't run. Now a Question sends nothing then, and the Ask pane says why and when it will work again: a Meeting being recorded ("once it is processed") or processed ("once it is ready"), a recent Meeting still being indexed, the model not downloaded, or no vector within 5 s or an error ("try again"), with **Try again** on the same Question. A Question asked while whisper-server only idles after its work (up to 3 minutes) stops it at once and then loads the embedding model, instead of refusing, waiting or loading both: the two models never share memory, so the Meeting peak doesn't grow, the idle whisper-server is freed earlier, and the cost is a model reload if transcription comes back within those minutes. The Question then waits up to 5 s for the Meeting just processed to be indexed, so it can usually be asked about right away. Search still answers by words meanwhile, since its results never leave the Mac.
- **Deterministic evals.** Summary items are matched to the ground truth by a calibrated lexical rule instead of an LLM judge. Synonyms are missed, so scores are lower bounds, but the same Summary always gets the same score. The synthetic audio is committed because macOS voices change between releases.
- **Call detection offers, it never records on its own** (ticket 31, prototype verdict in ticket 30). macOS 14.4+ lists every process using audio (Core Audio process objects), with no permission. A small Swift helper listens to them (on macOS 26.6 only the per-process device list notifies, so it listens to that and reads the input and output flags again) and prints JSON lines. It runs only while its Setting is on, or during a Meeting when only "stop" is on, and exits when its stdin closes, so it can't outlive the app. "The mic is in use" is not "a call", so only the listed call apps count. A browser counts after 20 s on the microphone, since voice search and dictation use it too, and a false offer costs one dismissed notification. Stopping is the risky side: a Meeting stops only once every call app it recorded has left both the microphone and the speakers for 30 s (or the microphone for 10 minutes), so a muted call that releases the microphone keeps recording, and a Meeting without a call in it is never stopped.
- **A packaged app with a stable identity, not a signed one.** macOS ties privacy grants to the code identity. Every dev copy of Electron.app counted as another app, and an ad-hoc signature changes with every build. A self-signed certificate made by a script gives every build the same designated requirement (bundle id plus certificate), so the grants survive updates. electron-builder only signs with trusted identities, so an `afterSign` hook re-signs with `codesign`, which accepts the self-signed one. A Developer ID would also give Gatekeeper approval and notarization, which a single-Mac app doesn't need.

- **One fixed purple accent, the User's choice** (ticket 36). The app paints its accent as `#820AD1` (`#B57BFF` in dark mode) instead of following the system accent, so the app icon and every window share one colour; recording stays system red. It lives in one token in `tokens.css` with the rest of the design (system font, 4-pt spacing, materials), and a test measures its WCAG contrast on every opaque surface in light and dark (accent text 7.2:1 on the content pane in light, at least 4.5:1 everywhere). The Speaker palette avoids purple, so no Speaker looks like a control. The trade-off: a User who set another accent in System Settings doesn't see it here.

What building it taught:

- **macOS privacy permissions follow the "responsible process".** Launched from a terminal, Electron inherits the terminal's grants, and Ghostty and Terminal.app can't hold System Audio Recording at all. Launching through LaunchServices fixed it. A loopback grant also needs a video source, even though no video is used.
- **`MessagePortMain` turns transferred `ArrayBuffer`s into `null`.** Frames are posted as copies, which costs nothing at 20 frames of 3.2 KB per second.
- **Whisper's initial prompt only reaches the first 30 s windows** unless `carry_initial_prompt` is on. The Vocabulary eval caught this: without it, a long Meeting gained nothing late in the call.
- **An ad-hoc signature is a different app after every build.** `codesign -d -r-` shows its designated requirement is just `cdhash H"…"`. Signed with any certificate, even an untrusted self-signed one, it becomes `identifier "…" and certificate leaf = H"…"`, which is stable.
- **whisper-server ends segments mid-word.** Joining the fragment back, without merging segments, which would blur Speaker boundaries, was worth 1.7 WER points.
- **A logo drawn by code.** The mark is three bars: a turn of the conversation, the moment that gets cited, and the next turn, which is the Meeting ribbon cut down to its idea. One geometry in [`scripts/logo.mts`](scripts/logo.mts) draws the app icon (the mark in white on a tile in the app's purple accent), the menu bar icons and the SVG above with a small rasterizer and no image dependency; `npm run make:logo` writes them all. While recording, the menu bar icon is the same mark in gray with a small red dot: an image with a red dot can't be a template that macOS tints, and gray reads on light and dark menu bars.

## What's next

- **Finish the measurements:** run the Summary eval with a key and set the default model from it, run the ask eval's answer part, rerun the memory benchmark with real recorded audio, and measure provisional latency on an idle machine.
- **v1.1, done except measurements** (tickets in [`.scratch/v1.1/issues/`](.scratch/v1.1/issues/)):
  - ✅ **Context export:** Markdown made to paste into an assistant, single or several Meetings within a token budget.
  - ✅ **Read-only MCP server:** assistant apps such as Claude Desktop read Meetings directly, from a process the assistant starts, outside the app; search and Action Items can keep one Folder (or none).
  - ✅ **Folders:** group Meetings, filter the history by Folder, search within one, copy a whole Folder as context; the export names the Folder.
  - ✅ **Call detection:** an event-driven Core Audio helper (4 MB, 0% CPU idle) notices when a call app takes the microphone, offers to record (never starts on its own) and stops when the call ends. Still to do: the manual check with Zoom, Teams, Slack, FaceTime and Meet in Safari (`npm run check:calls`).
  - ✅ **Search by meaning** over recent Meetings: a local multilingual model picked by a retrieval eval, in an on-demand process that never runs beside whisper-server; vectors expire after 7–30 days.
  - ✅ **Questions with Citations** over recent Meetings, built on search by meaning: only the retrieved passages are sent, every statement cites them, and "not found" when nothing does. Still to do: the eval's paid answer part (`npm run eval:ask -- --yes`).
- **v1.2, done:** a native-feeling interface (tickets in [`.scratch/v1.2/issues/`](.scratch/v1.2/issues/)): three-pane history, Summary/Notes/Transcript tabs, the Meeting ribbon, Speaker colours, the ⌘K command bar, the floating window's pill and Mark, the Settings window, Summary templates, Action Item checkboxes, the Trash, deep links and participants with name suggestions.
- **Later:** a Developer ID signed, notarized build; checking echo removal on a real speaker and microphone (a signal-level check could catch echo Whisper mishears too much to match by text); re-transcribing imported files (the app keeps no copy of them today).
- **v2:** link what was said in a Meeting to the code repository it was about.

## Privacy

Audio never leaves your Mac ([ADR 0001](docs/adr/0001-audio-never-leaves-the-machine.md)), and whisper-server listens only on `127.0.0.1`. To produce a Summary, only the **transcript text** with its **Speaker names** (yours from **Your name** in place of "Me", when set), your **User Notes** and the **Summary template's instructions** (your own, for the Custom template) go to OpenRouter, and only to zero-data-retention endpoints of providers that don't collect data. To answer a Question, only the **few Segments retrieved** for it (with their Meeting's title and date) and the Question go there, the same way; Questions and Answers are never stored. This is enforced in code and can't be configured ([ADR 0003](docs/adr/0003-summaries-via-openrouter-open-weight-models.md)). If you pick **Groq** instead, the same text goes straight to Groq (`api.groq.com`, processed in the US), which doesn't train on it or share it with model makers; by default Groq may log requests for up to 30 days to look into abuse or errors, and **Zero Data Retention** in the Groq console (Settings › Data Controls) turns that off. The app can't check that setting, so it sends Groq nothing until you tick "I turned on Zero Data Retention in the Groq console"; usage metadata such as token counts is still kept by Groq ([ADR 0007](docs/adr/0007-groq-as-a-direct-summary-provider-gated-by-zdr.md)). Each Summary records which provider and model produced it. To keep even the text on your Mac, pick Ollama in Settings. Its base URL must be on this Mac. Your OpenRouter and Groq API keys are stored only encrypted (Electron `safeStorage`, macOS Keychain) and are never shown again. If you connect an assistant to the MCP server, the Meeting text it reads goes to that assistant under its own data policy; the server itself only reads the database on this Mac. Recorded audio is deleted once its Final Transcript is done, unless you choose to keep it for a while. Voice embeddings are never stored.

**Consent:** recording people without telling them may be illegal where you live and against your company's policy. Tell the people you meet with, and follow the rules that apply to you.

## How the demo images were made

Every image was retaken for v1.2 (ticket 51) the same way. The shell that built this project has no Screen Recording permission, so the windows were captured **offscreen**: a throwaway Electron script loaded the real renderer bundle (`out/renderer/index.html`, the history, Settings, first-run and floating windows by their URL hash) with a stand-in preload that serves the test suite's fake preload API (`tests/renderer/fake-api.ts`), filled with the eight **synthetic eval meetings** (`evals/datasets/synthetic-meetings/`): their scripted turns as Segments, their Speakers, and their ground truth as Summaries with the evidence the dataset gives. No engine, data folder or real Meeting was involved. Each window was rendered at 2× in light mode with an English (US) locale and saved with `webContents.capturePage()`; hovers, clicks and typing were real input events on the page.

What is a stand-in, and so does not show a model's quality: the Summaries (the dataset's ground truth, labeled `demo-ground-truth via Ollama`), the one Answer in the Ask image (hand-written, labeled _stand-in Answer, not a model_; the "not found" reply is the interface's own text), and the search results (a simple word-prefix match in the stand-in, not the app's FTS5 and meaning search). The name suggestion is computed by the app's own rule (`suggestSpeakerNames`) from the script, and the token count in the Copy as context image is the real formatter's estimate for the two ticked Meetings.

**Without the macOS materials.** Capturing the page shows only web content, so the windows appear with their opaque fallback, as under Reduce transparency: no sidebar or HUD vibrancy behind them, and no window buttons. The GIFs were assembled from captured frames with `gifsicle`, and the PNGs were reduced with `pngquant`.

## License

To be defined.
