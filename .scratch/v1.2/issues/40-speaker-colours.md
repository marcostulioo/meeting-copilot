# 40: Speaker colours and Me as the User's name

**What to build:** Each Speaker gets a stable colour from the palette (Me always graphite), used in the Transcript, Summary owner chips, the Meeting list dots and the floating window. A new Setting, "Your name", makes the app show "Me" as that name everywhere it shows a Speaker (and in the export and the Summary prompt), while the stored label stays "Me".

**Blocked by:** 36

**Status:** done

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [x] Colour assignment is deterministic per Meeting (by Speaker order) and tested; more than five Speakers cycle the palette
- [x] Your name Setting stored with the other Settings; blank means 'Me'; applied in UI, Markdown export, Context export, MCP results and the Summary prompt
- [x] Engine tests through the public interface; renderer tests; coverage thresholds kept

## Answer

**Done on `feat/40-speaker-colours`.** Every Speaker has a stable colour, and "Me" can show as the User's name, without changing what is stored.

- **Colour module:** `src/renderer/src/speaker-colours.ts`, pure and tested (`tests/renderer/speaker-colours.test.ts`). `type SpeakerColour = 'me' | 1 | 2 | 3 | 4 | 5`; `assignSpeakerColours(voices: Iterable<{ name, isUser }>)` returns a `ReadonlyMap<name, SpeakerColour>`: the User `'me'`, the others 1…5 in order of first appearance, cycling after five, voices with no name skipped, "Me" always the User. Helpers: `coloursOfTranscript(segments)` (the microphone Channel is the User), `coloursOfSpeakers(speakers: Speaker[])` (the label "Me" is the User: what ticket 37's Meeting list dots need), `speakerColourOf(colours, name)` (case and spaces ignored, "Me" is `'me'`, undefined for someone not heard) and `speakerShown(name, segments)` (an owner "Me" from an older Summary shows as the User's name). Elements carry `data-speaker-colour`; the new `speakers.css` maps it to `--speaker-me` / `--speaker-1…5`.
- **Where:** a colour bar left of each Final Transcript turn (name in Headline weight), a dot before each Speaker in the Speakers section, tinted owner chips with a dot in Action Items (a plain chip for an owner no Speaker matches), and the bar in the floating window (Me graphite, Others the first colour). Names stay in the label colour: the palette has 3:1, enough for marks, not for text. `tests/main/design-tokens.test.ts` now checks `speakers.css` for literal colours too.
- **Your name:** `Settings.userName` (default `''`, trimmed, one line, at most 60 characters; validated in `src/engine/user-name.ts`). The store reads it when it reads Segments: `SPEAKER_NAME` became `CASE WHEN s.speaker = 'Me' THEN :me ELSE COALESCE(n.name, s.speaker) END`, used by `getFinalTranscript`, `getSpeakers`, `getProvisionalTranscript` and the Segments `addProvisionalSegments` returns (so `provisional-segments` events). So `getMeeting`, the Markdown export (front matter, turns and the note, now `_"Marcos" is the User…_`, found by the microphone Channel), Copy as context, Copy Summary/Transcript, Ask, the MCP server (reads that one Setting from the same database) and the Summary prompt all show the name. Segments keep the label "Me"; "Me" is still not renamable nor listed in `meeting.speakers`. Tests: `tests/engine/your-name.test.ts` (Setting, Final and Provisional Transcripts, export, context, Summary prompt) and one MCP `get_meeting` test (the fixture writer can now store Settings and puts "Me" on the microphone Channel).
- **UI:** `src/renderer/src/YourNameSetting.tsx`, self-contained (reads `getSettings`, saves `updateSettings({ userName })` on Return or blur, shows its refusal), mounted in `SettingsWindow` after the permissions. The form's draft now leaves `userName` out, so its **Save** cannot send an older name back (the only other change in `SettingsWindow.tsx`, besides the import and the mount).
- **Screenshots** (built renderer in Electron with the fake preload API, ticket 36's harness, Reduce transparency emulated): `/private/tmp/claude-502/s/933727454076/scratchpad/t40/`: `history-{light,dark}.png` (Summary owner chips, Speakers), `history-{light,dark}-transcript.png` (Speakers and the transcript with Me plus six others, the sixth cycling back to harbor), `live-{light,dark}.png`, `settings-{light,dark}.png`.
- **Resource budget:** no process, timer or resident data added; one indexed settings lookup per transcript read. `benchmark:memory` not run.

**Left for later / risks:**

- An open History window shows the old name until the Meeting is opened again: Settings changes are not pushed to other windows (no event exists for them).
- Existing Summaries keep the owners they were written with; "Me" owners show as the name, other spellings need a regenerate.
- If the User renames another Speaker to their own name, the chips match the first Speaker with that name in the transcript.
- Ticket 43 (Settings panes): mount `YourNameSetting` in its pane and keep `userName` out of any form draft that saves Settings as a whole.
