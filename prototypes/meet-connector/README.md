# PROTOTYPE: Meet connector

Throwaway code. It lives on the `prototype/meet-connector` branch and is never merged.

## The question

**Can a thin Chrome extension read who is speaking on today's Google Meet well enough to name the Speakers that diarization finds in the same call?** If so, how late does it arrive, and which signal works better: Meet's captions (with names) or the "is speaking" animation on participant tiles?

This is the hybrid design. The Mac app stays the brain and Whisper stays the transcript of record. The extension only says "who is speaking now".

## How it works

```
meet.google.com ──content.js──▶ background.js ──native messaging──▶ host (node) ──▶ PROTOTYPE-events/*.jsonl
                                                                                           │
Meeting Copilot (records the same call) ──▶ meeting-copilot.sqlite ──────────▶ scripts/match.mts ──▶ report
```

**`content.js`** watches three signals:
- the captions region: one block per Speaker turn, "Name / words";
- class changes inside each participant tile (`[data-participant-id]`), as a guess at the speaking animation;
- the participant names and the meeting code.

It sends each one as an event. A panel in the corner of the Meet page, visible only to you, shows what it reads live.

**`host/meet-connector-host.mjs`** is started by Chrome. It appends each event to a JSONL file and sends nothing over the network.

**`scripts/match.mts`**:
- finds the Meeting the app recorded at the same time and reads it read-only;
- tries time shifts of ±15 s and keeps the best one;
- prints, per Speaker label, the name each signal votes for;
- prints how late captions arrive compared with Whisper.

If you renamed the Speakers in the app after the call, it also prints the accuracy.

## Run it

1. **Register the native host** for Chrome and Brave:
   ```
   prototypes/meet-connector/scripts/install.sh
   ```
   Undo it later with `--uninstall`.
2. **Load the extension:** open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick `prototypes/meet-connector/extension`. The ID must be `eejddfneekeapbnanmlbcfkpolcnmgeb`.
3. **Join a Meet call with at least two other people.** Tell them it's being transcribed. Then:
   - start the Meeting in Meeting Copilot;
   - turn on captions (CC) in Meet;
   - check that the panel says **App: connected** and **Captions: reading**;
   - talk for about 10 minutes.
4. **Stop the Meeting in the app** and wait until it is ready.
5. **Rename the Speakers** in the app to the people's real names. This is the truth the script checks against.
6. **Run the match:**
   ```
   node prototypes/meet-connector/scripts/match.mts --me "<your name as Meet shows it>"
   ```
7. **If the panel shows "Captions: not found"** or wrong names, click **Copy DOM sample** and paste it into the chat. It copies structure only (tags, roles, attributes and text lengths), never the words.

## Privacy

- Events stay in `PROTOTYPE-events/`, which is gitignored. They include caption text, to measure the delay, so delete them after the test.
- The extension only reads what is already on your screen. Nothing goes over the network.
- Telling the participants is still your responsibility.

## Verdict

_Filled in after the real call. It covers: which signal works best, accuracy per Speaker, caption delay, what broke, and go or no-go for ticket 50._
