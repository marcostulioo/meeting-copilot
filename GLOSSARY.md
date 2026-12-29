# Meeting Copilot

A personal, local-first, bot-free assistant that captures the User's meetings on any platform, transcribes them and extracts what matters.

## Language

### Capture

**User**:
The person who owns the Mac the app runs on; the only person who operates the app.
_Avoid_: owner, host

**Meeting**:
A single recorded conversation, captured live or imported from an audio file, together with everything produced from it.
_Avoid_: call, session, note, recording (as a synonym for Meeting)

**Channel**:
The source of a piece of audio: the User's microphone or the system audio.
_Avoid_: track, stream (as a synonym)

**Channel silent warning**:
A warning raised while recording when a Channel delivers only silence (all-zero samples) or no audio at all for a few seconds, usually because a capture permission is missing.
_Avoid_: mute alert, no-audio error

**Call**:
A conversation in another app on this Mac (Zoom, Teams, Meet in a browser…), noticed while a Call app uses the microphone and over once it has used neither the microphone nor the speakers for a while. A Meeting may record a Call; the app offers to, and can stop the Meeting when the Call ends.
_Avoid_: meeting (as a synonym), session

**Call app**:
An app whose use of the microphone counts as a Call, listed by macOS bundle id in Settings; browsers count only after a while on the microphone.
_Avoid_: meeting app, conferencing tool

**Interrupted Meeting**:
A Meeting that Meeting Copilot quit in the middle of (a crash, a shutdown) while it was being recorded or transcribed; at the next launch the User finishes it from the audio saved so far or discards it.
_Avoid_: crashed meeting, orphan, lost recording

**Speaker**:
Who said a Segment: "Me" (the microphone Channel) or one of the other voices, labeled "Speaker 1", "Speaker 2"… until the User renames them for that Meeting. "Me" is never renamed, but shows as the User's name when the "Your name" Setting has one; the label stays "Me". Each Speaker has a colour per Meeting: "Me" graphite, the others by order of first appearance.
_Avoid_: participant (a Participant is a person the User lists, not a voice), attendee, voice

**Participant**:
A person the User lists as having taken part in a Meeting, by name. Only typed (or accepted from a Name suggestion), never recognized from a voice; a Participant is not tied to a Speaker.
_Avoid_: attendee, guest, member, contact

**Name suggestion**:
A name the app proposes for a Speaker the User has not named, from what was said in the Final Transcript (an introduction, thanks or a question addressed by name) and never from voices, with the Segments that support it. Accepting it names the Speaker as a rename does and lists the name as a Participant; dismissing it hides it for good.
_Avoid_: auto-naming, speaker recognition, identification

**Others**:
The fallback Speaker for system-audio speech whose voice could not be told apart. The User can rename it in a Meeting, like any Speaker but "Me".
_Avoid_: them, remote side

**User Notes**:
Text the User types during or after a Meeting, used as extra context for its Summary.
_Avoid_: annotations, comments

**Marked moment**:
A line "★ Marked at <time>" the User adds to a Meeting's User Notes while it records (the Mark button or its global shortcut), the time being where the Meeting was. The Summary weighs what was said around it; like any User Note it is context, never evidence.
_Avoid_: bookmark, highlight, flag

**Vocabulary**:
Names and terms the User registers so transcription spells them correctly; given to Whisper as its initial prompt, first terms first, as many as fit.
_Avoid_: dictionary, glossary (as a synonym)

**Audio retention**:
What happens to a recorded Meeting's audio once its Final Transcript is done: deleted right away (the default), kept for a number of days, or kept until the User deletes the Meeting. A Meeting whose audio is kept is marked as having audio.
_Avoid_: archive, backup

### Transcription

**Provisional Transcript**:
The text produced live during a Meeting, which may later be corrected.
_Avoid_: draft, live transcript

**Final Transcript**:
The definitive text of a Meeting, produced by a higher-quality pass after it ends.
_Avoid_: full transcript

**Segment**:
A continuous stretch of a transcript with one Speaker and a time range.
_Avoid_: line, sentence, chunk

**Turn**:
Consecutive Segments of one Speaker shown as one paragraph with one timestamp: how a Context export writes the Final Transcript compactly (a long one is split about every minute).
_Avoid_: utterance, block

**Meeting ribbon**:
A thin timeline of a whole Meeting at the top of its detail: one band each time a Speaker talks (Segments of that Speaker less than 2 s apart; shorter than a Turn) in the Speaker's colour, and a tick wherever a Decision, Action Item or Open Question takes its evidence (and wherever the User marked a moment); a tick jumps to its moment in the Final Transcript. The floating window shows the same bands growing live (the live ribbon).
_Avoid_: timeline, scrubber, waveform

**Transcription model**:
The Whisper model that produces every transcript, picked by the User in Settings among the known models downloaded to this Mac.
_Avoid_: engine, ASR, speech model

**Re-transcription**:
Producing a recorded Meeting's Final Transcript again from its kept audio, with the current Transcription model, Vocabulary and Speaker separation. Speaker names follow their voices; the Summary stays, marked stale, until the User regenerates it. Only possible while the Meeting's audio is kept.
_Avoid_: reprocessing, redo

**Echo**:
The other participants' speech picked up by the microphone when the call plays on speakers instead of headphones. Transcribed, it repeats their words as "Me"; "Me" Segments that say what an "Others" Segment says at the same time are dropped as echo, unless the User turns that off in Settings.
_Avoid_: feedback, bleed, crosstalk

### Summary

**Summary**:
What is extracted from a Meeting's Final Transcript: Decisions, Action Items and Open Questions.
_Avoid_: minutes, notes, recap

**Summary provider**:
Where Summaries and Answers are generated from text: OpenRouter (default, zero-data-retention endpoints only), Groq (direct, only once the User confirms Zero Data Retention) or Ollama on this Mac. Audio never goes to it.
_Avoid_: LLM backend, AI service

**Zero Data Retention (ZDR)**:
A provider keeping none of the text it is sent, not even for abuse or error checks. OpenRouter enforces it on every request; for Groq it is a console setting the User confirms in Settings, because the app cannot check it.
_Avoid_: no-log mode, private mode

**Decision**:
Something settled in the Meeting, linked to the Segments that serve as its evidence.
_Avoid_: conclusion, agreement

**Action Item**:
A task someone took on in the Meeting, with owner and due date when they were stated, linked to its evidence Segments. The User checks it off once it is done ("done", or "open" until then); a regenerated Summary keeps that for an item with the same words.
_Avoid_: task, to-do, completed

**Open Question**:
A question raised in the Meeting that was left unanswered.
_Avoid_: pending item, issue

**Summary template**:
How a Meeting is summarized: Default, 1:1, Stand-up, Client call, Interview, or Custom (the User's own instructions, written in Settings). It changes what the Summary looks for and how its items read, never its Decisions, Action Items and Open Questions, their evidence or where the text is sent. New Meetings get the default template from Settings; a Meeting keeps the template of its last Summary until the User picks another.
_Avoid_: preset, style, mode, prompt

### Organizing and reusing Meetings

**Folder**:
A named group of Meetings chosen by the User. A Meeting is in at most one Folder, or in none; Folders don't nest.
_Avoid_: tag, project, label

**Trash**:
Where a Meeting the User deletes waits for 30 days, restorable, before it is deleted for good. Nothing reads a Meeting in the Trash (list, search, Ask, Context export, the Assistant). "Delete Now" and "Empty Trash" delete for good at once.
_Avoid_: bin, recycle bin, archive, soft delete (in the UI)

**Context export**:
One or more Meetings rendered as Markdown meant to be pasted into, or served to, an assistant app as context: Summary first, then a compact Final Transcript.
_Avoid_: dump, bundle

**Deep link**:
A `meetingcopilot://meeting/<id>?t=<seconds>` link that opens the history window at a Meeting, on its Transcript at that moment. The exports and the MCP server write one next to each time, so an Answer from an Assistant can open the app where it points. It can only open a Meeting, never change anything.
_Avoid_: URL scheme (in the UI), permalink

**Assistant**:
An app outside Meeting Copilot that the User chats with (e.g. Claude Desktop) and that reads the User's Meetings through Meeting Copilot's read-only MCP server, which the assistant starts and stops itself. What it reads follows the assistant's data policy.
_Avoid_: client, agent, bot

**Command bar**:
The ⌘K panel of the history window that finds Meetings (by their words and meaning, like search), Folders and commands, and runs the one picked with Return.
_Avoid_: command palette, launcher, spotlight

**Search by meaning**:
Search that also finds Segments of recent Meetings saying what the User typed in other words, from vectors computed on the Mac and fused with word search. It reaches back as far as the vector retention Setting (7, 14 or 30 days); older Meetings are found by their words only.
_Avoid_: semantic search (in the UI), AI search, vector search

**Question**:
Something the User asks across their recent Meetings from inside the app. Questions and their Answers are not stored.
_Avoid_: query, prompt, chat

**Answer**:
The reply to a Question, built only from Segments of the User's recent Meetings, each claim backed by a Citation; when no Segment supports it, the Answer says so.
_Avoid_: response, completion

**Citation**:
A link from an Answer to the Segment it relies on, opening the Meeting at that Segment.
_Avoid_: source, reference
