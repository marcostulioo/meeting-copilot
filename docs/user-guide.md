# User guide

How Meeting Copilot behaves, screen by screen. The [README](../README.md) has the overview; the vocabulary (Meeting, Segment, Channel, Speaker…) is defined in [`GLOSSARY.md`](../GLOSSARY.md).

## First run

The installed app (see the README's Install section) opens a setup window while whisper.cpp or a model is missing; its sidebar lists the steps (whisper.cpp, Models, Ready), each marked done or not. Install whisper.cpp with the `brew install whisper.cpp` command it shows, then press **Check again**. **Download models** fetches the missing ones (~580 MB with the default Whisper model, or the model picked in Settings) with a progress bar and checks each against its SHA-256. Closing the window cancels the download, and the next launch offers it again. When everything is in place the window says so. Press **Done**, and the app stays in the menu bar.

## Recording from the menu bar

Meeting Copilot lives in the menu bar: idle, it is just an icon (the app's mark: three bars) with no window and no dock icon. **Start Meeting** in its menu, or **⌥⌘R** (or the shortcut you chose in Settings) from any app, starts recording: the icon gets a small red dot, with the elapsed time next to it, and **Stop Meeting** (or ⌥⌘R again) ends the Meeting (the menu says for how long it has been recording, in minutes), which then moves through _Transcribing_, _Separating Speakers_ and _Summarizing_ to _Ready_ in the history window (**Open History**). If something keeps the capture from working, the menu lists it under _Recording_, the title gets a ⚠ and a notification says what to do: a missing Microphone or System Audio Recording permission (with where to allow it; clicking the warning or its notification opens Settings at its **Recording** pane, which links to the right System Settings pane), a permission prompt still waiting for an answer, a microphone that stopped (unplugged), a silent microphone, or no audio from either Channel. A silent system audio is listed too, without the ⚠ or a notification, since it is normal while nobody else talks. **Quit** while recording keeps the audio saved so far, and the next launch offers to finish that Meeting.

The menu also lists your last three Meetings under **Recent Meetings**, with their date; clicking one opens the history window at that Meeting. On macOS its items carry SF Symbols.

## Offering to record calls

Turn on **Offer to record when a call starts** in **Settings › Calls** and Meeting Copilot watches which apps use the microphone. When a call app (Zoom, Microsoft Teams, Slack, FaceTime, Webex, Discord, or a browser, where Google Meet runs) starts using it, a notification asks **Record this call?** Click it (or **Record**) to start a Meeting, as **Start Meeting** would; **Not now** (or closing it) means no more offers for that call. It never records on its own. One offer per call: muting and unmuting doesn't bring it back, and it goes away by itself when you start the Meeting from the menu bar or the shortcut, or when the call ends before you answer. Nothing is offered while a Meeting is recording, and one offer is up at a time: a call that starts meanwhile is offered once you answer the first. A browser only counts once it kept the microphone for 20 seconds, so voice search and dictation don't bring up an offer.

With **Stop recording when the call ends** on, a Meeting that recorded a call stops by itself once every call app in it has used neither the microphone nor the speakers for 30 seconds (or the microphone for 10 minutes, e.g. a long mute in an app that keeps playing sound), and a notification says so. It applies whether the Meeting started from the offer or by hand during the call. A Meeting with no call in it (in person) is never stopped.

The list under **Call apps** decides what counts as a call, by macOS bundle id: remove an app, or add one by its bundle id (e.g. `net.whatsapp.WhatsApp`). While call detection runs, apps that used the microphone recently and aren't listed show up with an **Add** button. Call detection needs macOS 14.4 or later and no permission: a small helper (about 4 MB) runs only while one of the two options is on (with only **Stop…** on, only during a Meeting) and only sees which apps use audio, never the audio. If the app was built without it (no `swiftc`), Settings says call detection is unavailable and how to fix it.

## The Provisional Transcript window

When a live Meeting starts, a small **Provisional Transcript** window opens and floats above other apps (full-screen ones included) without taking focus from the call. Its header shows a red recording dot, how long the Meeting has been recording, and a thin ribbon that grows as people talk, one band per turn in the Speaker's colour (grey for you). Below it, the Provisional Transcript runs a few seconds behind the conversation, each turn labeled **Me** (your microphone) or **Others** (the system audio) with its time and a colour bar, and keeps the latest one in view unless you scroll up to reread. Drag it by its header; its **Stop** button stops the recording just like the menu bar does, and the window closes once the Meeting stops, however it was stopped.

**★ Mark** (or **⌥⌘K**, or the shortcut you chose in Settings, from any app, the call's included) marks the moment: a line like `★ Marked at 12:34` goes into the User Notes, at that time of the Meeting. The Summary is told that marked moments matter and gives what was said around them more weight. Marks are ordinary notes: you can type after one, edit it or delete it, and the export shows them with your notes.

The pill button at the right of the header shrinks the window into a **pill**: just the header row, docked at the right edge of the screen. Hover it and the User Notes field slides out below (it stays out while you type); move away and it slides back. The window button in the pill brings the full window back. The next Meetings open the way you left it. Under **Reduce motion** the pill grows and shrinks without animating. Below the transcript, a **User Notes** field takes whatever you want to flag ("ask about the support schedule", how a client's name is spelled); it saves itself as you type (when you pause, and before the window closes or the Meeting stops), so a crash loses at most the last second of typing and an interrupted Meeting keeps its notes. Closing it doesn't stop the Meeting, and **Show Provisional Transcript** in the menu bar's menu brings it back. It doesn't add a dock icon. After stop, the Final Transcript (a second, full pass over each Channel) replaces the provisional text in the history window; the provisional text is never searched, exported or summarized.

## The history window

**Open History** shows three panes. On the left, the sidebar: **Recent** (every Meeting), **Ask** (see [Asking your Meetings](#asking-your-meetings)), **Trash** (see [Search and delete](#search-and-delete)) and your **Folders**, each with its icon and how many Meetings it holds, then **New Folder**. In the middle, the Meeting list, grouped by day on your Mac's clock (_Today_, _Yesterday_, _This week_ for the five days before, then one group per month), each row with the title, the duration, one line of the Summary (its first Decision, or else its first item) and a dot per Speaker in that Speaker's colour (**Me** always grey). On the right, the Meeting you opened (see [The Meeting view](#the-meeting-view)). Drag the line between two panes to make one wider (or focus it and press ← →); each pane keeps a minimum width so the Meeting stays readable, and the window remembers the widths.

Right-click a Meeting in the list for **Rename…** (edit the title in place; Enter saves, Escape or clicking elsewhere leaves it), **Move to Folder** (the current one is checked), **Copy as Context** and **Move to Trash**. The app menu has **Settings…** (⌘,) and, under **File**, **Import Audio…** (⌘O), **New Folder** (⇧⌘N), **Copy Meeting as Context** (⇧⌘C, the Meeting shown) and **Copy Meetings as Context…** (pick several); **Edit › Search Meetings** (⌘F) puts the cursor in the search field, and **View** has the **Command Bar…** (⌘K) and the tabs **Summary**, **Notes** and **Transcript** (⌘1, ⌘2, ⌘3).

### Keyboard

**⌘K** opens the **command bar** over the history window (from any of the app's windows): type to find Meetings by their words and by meaning (the same search as the list, over all your Meetings whatever Folder is shown), Folders, and commands such as New Folder, Import Audio…, Ask a Question, Copy Meeting as Context, Copy Link to Meeting, Show Summary/Notes/Transcript, Show Trash and Settings…; each command shows its shortcut. With something typed, the last row asks it as a Question. ↑ and ↓ pick a row, Return runs it (a Meeting found in its transcript opens at that moment), Escape closes the bar and puts you back where you were; ⌘K again closes it too.

In the Meeting list, ↓ from the search field goes to the first Meeting, then ↑ and ↓ move through the list (or the search results, or the Trash), and Return opens the Meeting in focus. ⌘F brings you back to the search field from anywhere in the window.

## The Meeting view

A Meeting shows its title in large type, then its date, duration, whether it was recorded or imported, its **Folder** (click the chip to move it) and a chip per Speaker in that Speaker's colour. Below them, three tabs: **Summary**, **Notes** and **Transcript**. Click one, or press ⌘1, ⌘2 or ⌘3 from anywhere in the window (they are in the **View** menu too); with a tab focused, ← and → move between them. The window keeps the tab you picked while it is open, so the next Meeting you open shows the same one.

Between the Speaker chips and the tabs runs the **Meeting ribbon**: the whole Meeting as a thin line, with a band in a Speaker's colour wherever that Speaker talked, and a small tick wherever a Decision, Action Item or Open Question of the Summary takes its evidence (a ★ where you marked a moment). Hover a tick, or focus it, to read its claim and time; click it to jump to that moment in the **Transcript**, where the tick turns purple and pulses once. With the keyboard, Tab reaches the ticks as one stop and ← → (Home, End) move along them in time order; Return jumps. The ribbon stays at the top with the tabs while you scroll. A Meeting whose voices weren't told apart shows the ticks on a plain line; one without a Summary shows the bands only; one with no Final Transcript (still recording, or failed) shows no ribbon.

The Meeting's actions sit in the window's toolbar, on the right: **Ask** (opens the Ask pane), **Copy as context** (the two-sheets icon), **Export…** (the arrow-out-of-a-tray icon) and **More** (⋯), with **Copy Summary**, **Copy Final Transcript**, **Rename…**, **Transcribe Again…** (when the audio is kept) and **Move to Trash**. Copy and export wait until the Meeting is ready. A Meeting opened from a Citation also has **‹ Questions** in the toolbar, back to the Ask pane.

## Importing an audio file

Choose **File › Import Audio…** (⌘O), or **Import audio…** in an empty history, and pick a file. Its Meeting moves from _Transcribing_ to _Separating Speakers_ to _Summarizing_ to _Ready_ and its **Transcript** tab shows the Final Transcript as **Turns**: consecutive Segments of one Speaker as one paragraph (a new one about every minute), with the Speaker's name and colour bar when the voice could be told apart and the time in the margin.

## Speakers

The Speaker chips under the title show the voices found, in order of appearance. Click one to rename it in place (Return saves, Escape or clicking elsewhere leaves it; e.g. "Speaker 2" → "Ana") and the transcript (and so the export) uses the name right away; if the Meeting already has a Summary, a **Regenerate Summary** button appears so Action Item owners use the names too. Giving two Speakers the same name merges them (useful when one person was split in two), and clearing a name gives back the label. In a recorded Meeting the chips are the other side of the call ("Speaker 1"… and "Others", which you can name too, e.g. the one person on a one-on-one call) but never "Me".

Under the Speaker chips, **With** lists the Meeting's participants: click **+ Add participants** and type one or more names separated by commas (Return adds them; Escape or clicking elsewhere leaves), and click a name's × to remove it. They are only names you type; the Markdown export, **Copy as context** and the MCP server list them in the Meeting's details. Once a Meeting is ready, the app may also suggest a name for a Speaker you haven't named, from what was said: someone introducing themselves ("aqui é o Bruno", "I'm Carla"), someone thanked or agreed with by name right after their turn ("Obrigado, Ana"), or someone asked by name at the end of a turn ("E você, Ana?"). Each suggestion says why and shows when it was said; hover the time to read those lines, or click it to see them in the Transcript. **Use “Ana”** names the Speaker exactly as a rename does (and adds Ana to the participants); **Dismiss** hides that suggestion for good. Suggestions come from the transcript's text on your Mac, never from voices, and nothing is sent anywhere to make them. A participant's spelling wins ("debora" said, "Débora" listed), and a first name matches the one participant who has it.

Each Speaker has a colour, the same every time you open the Meeting: a bar beside each Turn of the transcript, a dot in the Speaker chips, and the Action Item owner chips and evidence popovers in the Summary. You are always grey; the others get blue, green, amber, rose and brick in the order they first spoke, and the colours start over after the fifth. The floating window uses the same colours while you record.

To see your own name instead of "Me", type it in **Your name** in **Settings › General**. It shows wherever "Me" did: the transcript, the floating window, the export, **Copy as context**, what an assistant reads and the next Summaries (regenerate one to update its owners). Leave it blank to go back to "Me".

## User Notes

Every Meeting has a **User Notes** field in its **Notes** tab (while it records, the floating window holds the field), with what you typed in the floating window; complete or fix them there (they save themselves the same way). The Summary reads them as context, so what you flagged is reflected in it, but each item still points only to Segments of the transcript as evidence. Editing the notes of a summarized Meeting brings up the same **Regenerate Summary** button as a Speaker rename (one regeneration covers both).

## Summary with evidence

Once summarized, the Meeting gets a generated title (double-click it, or choose **More › Rename…**, to change it) and a Summary in its **Summary** tab: Decisions, Action Items (with a checkbox, an owner chip in the owner's colour and a due date when they were said) and Open Questions, as a plain list. Check an Action Item off when it's done (click the box, or Tab to it and press Space); it reads struck through, and the Meeting remembers it. If you regenerate the Summary, an item it gives again with the same words stays checked (differences of case, accents, punctuation or spacing don't count); a reworded item comes back unchecked. **Export…**, Copy Summary and Copy as context write checked items as `- [x]` and open ones as `- [ ]`; an auto-exported file is written once, after the Summary, so export again to update its checkboxes. Each item shows, on the right, when it was said (its first evidence Segment, with "+1" and so on when there are more). Hover that time, or reach it with Tab, to read the evidence in a popover: each cited Segment's Speaker, time and text. Click it to switch to the **Transcript** tab at that moment, with the evidence Segments tinted and the first one focused. If summarizing fails (no API key, no internet, an answer that doesn't validate), the Meeting is still ready with its Final Transcript and shows **Summary failed** with the reason and a **Generate Summary** button to retry.

**Template**, at the top of the **Summary** tab, picks how this Meeting is summarized: **Default** (Decisions, Action Items and Open Questions of any Meeting), **1:1** (commitments, feedback and follow-ups between two people), **Stand-up** (what each person will do next and what blocks them), **Client call** (what the client needs, what was promised, next steps) or **Interview** (follow-ups and open questions, with no judgement of anyone), or **Custom**, which follows your own instructions from **Settings › Summary** (it can be picked once you have written them). Picking one keeps it for the Meeting and brings up **Regenerate the Summary to use the … template** with a **Regenerate Summary** button. A template only changes what the Summary looks for and how it reads: it has the same three lists, every item still cites the Segments it came from, and the text goes to the same provider with the same privacy guarantees. A new Meeting uses the default template from Settings; a Meeting keeps the template of its last Summary.

## Search and delete

Type in the search box to find Meetings by title, by their User Notes or by what was said: accents and case don't matter and results show while you type, with the matched words highlighted. Clicking a result opens the Meeting on its **Transcript** tab at the matching Segment, highlighted, or on its **Notes** tab for a hit in the User Notes.

Search also works **by meaning** for recent Meetings: type _"quanto vamos gastar"_ and it finds the moment someone said _"precisamos fechar o orçamento do trimestre"_, with no word in common. Those results say **similar meaning** next to their time and have no highlighted words; results with your words come first when both are found. It is computed on your Mac by a small model, in a process that starts after a Meeting is processed (never while one is recording or being transcribed) and quits a minute after its last search, and it covers the Meetings of the last 30 days by default (see **Search by meaning covers** in Settings). Older Meetings, and any search made while a Meeting is in progress, are found by their words as before; their transcripts, export and the assistant connection don't change.

**Move to Trash** in a Meeting's **More** menu (or in its row's right-click menu) takes it out of the list at once, without asking, since you can take it back: for **30 days** it waits in the **Trash** in the sidebar, which shows how many Meetings are in it. While there, nothing reads it: not the list, search, Ask, Copy as context, export or your assistant (which is told the Meeting is in the Trash). Open **Trash** to see each Meeting with the day you deleted it and how many days it has left; select one, or right-click it, to **Restore** it (back where it was, in its Folder if that Folder still exists) or **Delete Now…**, which asks first and removes it for good, with its transcript, Summary, search entries and any audio still on disk. **Empty Trash** does that to all of them, after asking. After 30 days Meeting Copilot deletes a Meeting in the Trash for good by itself, within the hour. Markdown files you exported are yours and are never deleted. A Meeting being recorded or processed can't go to the Trash: its menus offer **Delete Now…** instead, which asks first.

## Asking your Meetings

**Ask** in the sidebar opens a pane where you ask a **Question** about your recent Meetings in your own words, e.g. _"Quem ficou de corrigir o bug do login?"_ or _"What did we decide about deploys?"_. The **Answer** is a few short statements, each followed by **Citations** (the Meeting's title and the time, e.g. _Sprint planning · 0:42_); clicking one opens that Meeting on its Transcript at the Segment, highlighted, and **‹ Questions** in the toolbar returns to the pane. Hover a Citation to read what was said.

It looks only at the Meetings inside **Search by meaning covers** (the last 30 days by default), and only in the Folder the list shows, if one was selected in the sidebar before (the pane says _Asking in …_). It finds the Segments closest to your Question, by meaning and by its words, and sends **only those few passages**, with the Meeting's title and date, to the Summary provider set in Settings: OpenRouter with the same zero-data-retention routing as Summaries, or Ollama on your Mac. Every statement must cite a passage it was sent; one that cites nothing is dropped. When nothing in your Meetings answers it, the Answer says _I didn't find that in your Meetings from the last 30 days_ instead of guessing (and _Nothing was sent to the Summary provider_ when no passage was even close). Questions and Answers stay in the pane while the history window is open and are never saved; closing the window forgets them. Without an OpenRouter API key (and with OpenRouter selected), the pane says so and **Open Settings** takes you there. The Answer is only as good as the passages found: a Meeting older than the window is not searched by meaning, and the Citations are there so you can check.

What a Question sends is picked by search by meaning, so when it can't run, **nothing is sent** and the pane says why, with **Try again** to ask the same Question once it can: while a Meeting is being recorded (_Questions work again once it is processed_) or processed (_once it is ready_), while a recent Meeting is still being prepared for search by meaning, when it takes too long or fails (_try again in a moment_), or when its model isn't on this Mac (download it in setup, then reopen Meeting Copilot). Right after a Meeting is processed you can ask at once: Meeting Copilot unloads the transcription model, which otherwise stays loaded for a few minutes, before it loads the search by meaning model, so the two never use memory at the same time.

## Folders

Folders group Meetings, e.g. one per client or team. A Meeting is in one Folder or in none, and Folders don't nest. The sidebar lists each Folder with how many Meetings it holds; click one to show only those Meetings, and **Recent** to show them all again. With **Recent** shown, the **No Folder** chip above the list shows only the Meetings in no Folder (click it again to turn it off). **New Folder** (or **File › New Folder**, ⇧⌘N) creates one (names must differ, ignoring case). Right-click a Folder for **Rename…** (in place) and **Delete…**, which asks for confirmation, then deletes it: its Meetings stay, in no Folder. To move a Meeting, right-click it and pick **Move to Folder**, click the Folder chip under its title and pick one, or drag it from the list onto a Folder (or onto the **No Folder** chip). While a Folder is shown, search looks only inside it, and **Copy as context…** lists only its Meetings, so **Select all** copies the whole Folder for an assistant. For a Meeting in a Folder, the Markdown export and **Copy as context** add a `folder:` line to its details; an auto-exported file isn't rewritten when you move the Meeting later, so export it again if you want the new Folder in it.

## Transcribing a Meeting again

A recorded Meeting whose audio is kept (see **Audio after the transcript** in Settings) has **Transcribe Again…** in its **More** menu, available once it is ready, e.g. after picking a more accurate model or adding names to the Vocabulary. After you confirm, it goes through _Transcribing_ and _Separating Speakers_ again with the current transcription model, Vocabulary and Speaker separation, and its Final Transcript is replaced. Names you gave Speakers stay on their voices, even if the voice now has another label (what was "Speaker 2" may be "Speaker 1" now); a voice the new transcript no longer has loses its name. The Summary stays as it was, with its links moved to the new Segments, and says **Regenerate the Summary to use the new Final Transcript** until you regenerate it. If transcribing again fails or the app quits midway, the Meeting keeps its previous Final Transcript, and the window says why it didn't finish. A Meeting whose audio was deleted (the default) or an imported one (the app never keeps a copy of your file) can't be transcribed again: import the file again instead.

## Interrupted Meetings

If Meeting Copilot quits while a Meeting is being recorded or transcribed (a crash, a shutdown, the Mac running out of battery), the next launch shows a banner above the list: each interrupted Meeting with how much audio was saved, a **Finish** button that produces its Final Transcript, Summary and title from that audio, and **Discard…**, which asks first and then deletes the Meeting and its audio. A recorded Meeting whose Final Transcript failed keeps its audio and offers **Try again**.

## Export and copy

Every Meeting is written in one Markdown format, made to be pasted into an assistant (Claude, ChatGPT…) as context and still pleasant to read in Obsidian: YAML front matter with the Meeting's details, the Summary first, then your User Notes, then a compact Final Transcript.

**Copy as context** (in a ready Meeting's toolbar) puts the whole Meeting on the clipboard and says about how many tokens it is. To give an assistant several Meetings at once, click **Copy as context…** above the Meeting list (or choose **File › Copy as Context…**): tick Meetings in the list, or pick a **From**/**To** date range and **Select these dates**, or **Select all**, then **Copy N Meetings**. They go out as one document, oldest first. Only ready Meetings can be ticked; **Cancel** leaves the selection.

The document is kept under the **Context token budget** in Settings (150,000 tokens by default, room for an assistant with a 200k-token window). When the Meetings don't fit, it leaves out, in this order and each time starting from the oldest Meeting: Final Transcripts (the last one it reaches is cut where the budget ends instead), then User Notes, then Summaries. Each shortened part says so in the document ("_Left out to fit the token budget._", "_Final Transcript cut here, after [12:34]…_"), and the notice says how many Meetings were shortened. Every Meeting keeps its title and details. The token count is an estimate (no tokenizer ships with the app) that errs high.

**Export…** saves the Meeting as a Markdown file (the name comes from its date and title, e.g. `2026-12-20 1530 Lançamento da versão nova.md`); a file is never trimmed. **Copy Summary** and **Copy Final Transcript** (in the **More** menu) put just that part on the clipboard, ready to paste into a chat or an email. In the Settings window, **Export each Meeting after its Summary** asks for a folder the first time and from then on writes every Meeting there as soon as its Summary is ready (and again when it is regenerated). If the folder is gone, the history window's sidebar says so and the Meeting is still ready.

An exported Meeting looks like this (sections with nothing in them, like User Notes when there are none, are left out):

<!-- prettier-ignore -->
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

In the exported file and in Copy as context, the times in the Summary and at the start of each turn are links (`[0:05](meetingcopilot://meeting/6f1c2a?t=5)`, shown as a clickable **0:05** in Obsidian or any Markdown viewer): clicking one opens Meeting Copilot at that Meeting, on its Transcript, at that moment. The front matter carries the Meeting's own `link:`. Copy Summary and Copy Final Transcript keep plain times, since a link to your Mac means nothing to whoever you paste them to.

Consecutive Segments of one Speaker are merged into a turn (a new paragraph about every minute), and every timestamp the Summary cites appears in the transcript, inside a turn when needed, so an assistant can check each item against what was said. Several Meetings copied together open with a short preface (how many, the date range, how to read the timestamps) and give each Meeting its details in a `yaml` block under its title instead of front matter.

## Settings

**Settings…** (in the app menu, ⌘,, or in the menu bar) opens the Settings window, laid out like macOS System Settings: a sidebar of panes on the left (**General**, **Recording**, **Transcription**, **Summary**, **Calls**, **Assistant**; ↑ and ↓ move between them) and the picked pane on the right. There is no Save button: every change applies as you make it and says **Saved** next to it for a moment. A text field applies when you leave it or press Return (Esc puts back what was there). When a value is refused, e.g. an Ollama base URL that isn't on this Mac, the reason shows under the field, which keeps what you typed so you can fix it. The OpenRouter API key is the one exception: it is only saved when you press **Save key** (or Return).

**General.** **Your name** is the name shown instead of "Me" (see [Speakers](#speakers)). Under **Global shortcut**, **Change shortcut** listens for the next key pressed with Command, Control or Option; if another app (or macOS) already uses it, the window says so and the old shortcut stays. **Mark moment**, below it, is the shortcut that marks a moment during a Meeting (**⌥⌘K** by default; see [The Provisional Transcript window](#the-provisional-transcript-window)), changed the same way; it can't be the same as the recording shortcut. **Search by meaning covers** sets how far back search by meaning reaches: **The last 7 days**, **14 days** or **30 days** (default). What it needs is deleted after that, a shorter window deletes it at once for older Meetings, and they are still found by their words. Under **Export**, **Export each Meeting after its Summary** turns on auto-export (see [Export and copy](#export-and-copy)), and **Context token budget** sets about how many tokens **Copy as context** fits its Meetings in.

**Recording.** **Recording permissions** says where macOS keeps the two permissions recording needs, each with a button that opens its System Settings pane (Privacy & Security › Microphone, and › Screen & System Audio Recording › _System Audio Recording Only_); a missing-permission warning in the menu bar, or its notification, opens Settings at this pane. **Audio after the transcript** decides what happens to a recorded Meeting's audio once its Final Transcript is done: **Delete right away** (default), **Keep for 7 days**, **Keep for 30 days** or **Keep until I delete the Meeting**, e.g. to transcribe it again or build evaluation data. A Meeting whose audio is kept says _Audio kept on this Mac_. Choosing a shorter time deletes audio already kept longer (the Meetings stay, with their transcript and Summary), so the pane asks first: **Delete older audio** applies it, **Cancel** keeps everything as it was. **Remove the call’s echo from what I say** (on by default) is for calls on speakers instead of headphones: the microphone then hears the others too, and their words would show up a second time as **Me**. With it on, a **Me** Segment that says what an **Others** Segment says at the same time is dropped, from the Final Transcript and, when the others' words were transcribed first, from the Provisional Transcript. Only a near-repetition is dropped, of at least three words, so you talking over someone stays; turn it off if something you said goes missing (e.g. you read aloud what the other person was reading at the same moment). Headphones are still best: the echo also makes your own words harder to transcribe while the others talk.

**Transcription.** **Transcription model** lists the Whisper models Meeting Copilot knows, each with its download size, the memory whisper-server uses while transcribing with it, its speed and its word error rate on the evals' Portuguese meetings: **Large v3 Turbo (q5_0)** (default: about as accurate as the full model at less than half the memory), **Large v3 Turbo** and **Small** (faster, about twice the errors). A model that isn't downloaded can't be picked and shows the command that downloads it (e.g. `npm run setup:models -- --whisper ggml-small.bin`). The picked model is used from the next transcription on: the transcription engine restarts with it, after finishing what it was doing. The **Vocabulary** takes one name or term per line (people, clients, products, jargon: "Thaynara", "Kowalczyk", "Zabbix"), applied when you leave the field; every transcription from then on, imported or recorded, Provisional or Final, is nudged to spell them that way. Whisper's prompt has room for about 200 bytes of terms, so when the list is longer the pane says which term is the first one left out; put the ones that matter most first.

**Summary.** Pick the summary provider: **OpenRouter** (default) with its model and your API key, **Groq** with its model (`openai/gpt-oss-120b` by default) and your Groq API key, or **Ollama (offline, on this Mac)** with its base URL (must be on localhost) and model. Each key is encrypted with Electron's `safeStorage`, whose key lives in the macOS Keychain, and the window only shows whether one is saved, never the key itself. Groq also needs the box **I turned on Zero Data Retention in the Groq console**: turn ZDR on first in the Groq console (Settings › [Data Controls](https://console.groq.com/settings/data-controls)), then tick it. Until it is ticked nothing is sent to Groq: Summaries fail with a message saying so, and the Ask pane asks you to finish setting Groq up. Meeting Copilot cannot check this setting at Groq, so untick the box if you ever turn ZDR off. Without ZDR, Groq may keep requests for up to 30 days to look into abuse or errors; with it, it keeps none (it still keeps usage metadata such as token counts). An HTTP error from any provider comes with a hint: a refused key (401) points to the key, an unknown model (404) to the model name, too many requests (429) says to wait a minute. **Summary language** writes every Summary in the Meeting's main language (default) or in a fixed one, e.g. always Portuguese. **Default template** is the Summary template new Meetings get (see **Summary with evidence**), and **Custom instructions** (up to 2,000 characters, applied when you leave the field) are what the **Custom** template asks for, e.g. _Focus on risks to the deadline and who raised them_; they go to the provider with the transcript when a Meeting uses Custom. Changes apply to the next Summary; each Summary says which provider and model produced it.

**Calls** has the two call detection options and the call apps (see [Offering to record calls](#offering-to-record-calls)); each change applies at once. **Assistant** shows how to let an assistant read your Meetings (next section).

## Using your Meetings in an assistant

In **Settings › Assistant**, **Use your Meetings in an assistant** shows the configuration that lets an assistant app that speaks MCP, such as Claude Desktop, read your Meetings. Click **Copy configuration**, then in Claude Desktop open **Settings › Developer › Edit Config**, merge it into `claude_desktop_config.json` (keep any servers already there) and restart Claude Desktop. The paths in it point at this copy of the app, so copy it again if you move the app.

Claude can then search your Meetings, read one (its Summary, User Notes and Final Transcript, in the same Markdown as **Export…**) and list Action Items by owner, due date, date, or whether you checked them off (e.g. only the open ones), within one Folder or across all of them. Ask in your own words, e.g. _"what did we decide about the budget in last week's meetings?"_ or _"which Action Items does Ana have?"_, or _"summarize the Meetings in my Clients folder"_. It can't change anything: the server only reads. Meeting Copilot doesn't need to be open; Claude starts the server when it needs it and stops it when it quits.

Claude gets the same links next to every time it reads, and is asked to keep them in its answers: click one in Claude's reply (e.g. _"the budget was cut at [12:34]"_) and Meeting Copilot opens that Meeting at that moment.

### Deep links

A link `meetingcopilot://meeting/<id>?t=<seconds>` opens the history window at that Meeting, on its Transcript, at that moment (`?t=` is optional). It works when Meeting Copilot is closed too: the link starts it. If the Meeting was deleted (or recorded on another Mac), the window says **Meeting not found**; if it is in the Trash, **Meeting in the Trash**, with **Show Trash** to restore it; a `meetingcopilot://` link that isn't to a Meeting opens nothing and says so. A link can only open a Meeting: it never changes anything.

What Claude reads is sent to Claude and follows its data policy, not the zero-data-retention routing Meeting Copilot uses for Summaries. Audio is never reachable from the server.
