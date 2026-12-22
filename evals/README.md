# Evals

On-demand measurements of how well Meeting Copilot works, kept apart from the test suite: they are slow, need the Whisper models, and write their results into the repo. They drive the same seam as the tests (the Meeting engine's file import) and never use real meetings.

| Command                          | What it does                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| `npm run eval:wer`               | WER and real-time factor per Whisper model on both datasets → `results/wer.json`, `results/wer.md` |
| `npm run eval:download-fleurs`   | Downloads the FLEURS pt-BR clips the WER eval needs (~17 MB download, 21 MB on disk, not committed)                      |
| `npm run eval:generate-meetings` | Voices the meeting scripts again with macOS `say` (only after editing a script)                    |

Each command is a Vitest run against `vitest.evals.config.mts`, so it runs TypeScript and imports the engine exactly like the tests do; `npm test` never picks them up. The scoring logic they use (`lib/`) is unit-tested in `tests/evals/` and is part of `npm test` and of the coverage gate.

## Running the WER eval

```bash
npm run setup:models -- --with-test-model   # turbo q5_0 (default) + small
npm run eval:download-fleurs
npm run eval:wer                             # every known model that is installed
EVAL_MODELS=small npm run eval:wer           # only some: large-v3-turbo-q5_0, large-v3-turbo, small
```

The f16 `ggml-large-v3-turbo.bin` is not downloaded by the setup script; put it in the models folder to include it. A run overwrites `results/`, and git history keeps the earlier versions, so commit the results together with the change that explains them.

**What is measured.** Each clip is imported as a Meeting, one at a time, after an untimed warm-up import (so starting whisper-server and loading the model are not charged to the first clip). The app's Silero VAD model is used when installed, as in the app.

- **WER** = (substitutions + deletions + insertions) ÷ reference words, from a word-level Levenshtein alignment. A dataset's WER pools all its words (a long meeting weighs more than a short clip), rather than averaging per-clip rates.
- **WER without diacritics**: the same with accents folded on both sides. The gap between the two columns is the share of errors that are accents alone.
- **Real-time factor** = time from `importFile` until the Final Transcript is stored (decode + transcription) ÷ audio duration. 0.05 means one minute of audio in three seconds.

Timings depend on what else the Mac is doing; another `whisper-server` running at the same time (from a test run or the app) slows everything down. Run the eval on an idle machine and rerun if the real-time factors look off.

### Normalization

Both the reference and the transcript go through `lib/normalize.ts` before scoring, so formatting that is not a recognition error does not count:

- Unicode NFC (macOS sometimes hands out decomposed accents), lowercase, punctuation and hyphens removed (`sexta-feira` → `sexta feira`).
- Numbers spelled out the way pt-BR reads them: `19` → `dezenove`, `2026` → `dois mil e vinte e seis`, `1.500` → `mil e quinhentos`, `3,5` → `três vírgula cinco`, `10%` → `dez por cento`, `R$ 50 mil` → `cinquenta mil reais`. Whisper writes numbers either way, and the scripts use digits where people would.
- Feminine cardinals folded to the masculine (`duas` → `dois`, `uma` → `um`), since digits carry no gender. The cost: the articles `um`/`uma` are not told apart either.
- `quatorze` → `catorze` (both spellings are correct).

**Diacritics are kept.** In Portuguese they distinguish words (`é`/`e`, `está`/`esta`, `avó`/`avô`), and a transcript that drops them reads wrong and summarizes worse. This follows Whisper's own multilingual normalizer, which keeps them too. The second WER column shows how much of the error is accents.

Not handled (counted as errors): Roman numerals (`século III` vs `século 3`), times written as `14h30`, ordinals (`1º`), and spellings like `e-mail` vs `email`.

## Datasets

### Synthetic meetings (`datasets/synthetic-meetings/`)

Eight scripted meetings in Portuguese with English tech terms (deploy, pull request, rollback, microservices…), 1.5 to 3 minutes each, 2 to 4 Speakers, 16.7 minutes in all: a sprint planning, an incident post-mortem, a one-on-one, a roadmap, a client kickoff, a design review, a hiring sync and an architecture discussion. They contain Decisions, Action Items (with and without owner or due date) and Open Questions on purpose, with owners called by name in the dialogue, since an imported Meeting only knows "Speaker 1", "Speaker 2"….

Each Speaker is voiced by a different pt-BR macOS voice (Luciana, Eddy, Flo, Grandma, Grandpa, Reed, Rocko, Sandy, Shelley), so who speaks when is known to the millisecond. Turns are joined with 350–750 ms pauses and no overlap. The audio is AAC at 32 kbps (3.9 MB in all) and **committed**: `say` voices vary between macOS releases and installs, and committing the audio keeps results reproducible on any Mac. Rerunning `eval:generate-meetings` on the same macOS reproduces the same turn timings, but `say` does not always write bit-identical samples (and the m4a container stores its creation time), so the generator keeps a meeting's committed audio unless its turns (text, voice, rate or timing) changed.

Files per meeting:

| File                     | Written by               | Content                                                                          |
| ------------------------ | ------------------------ | -------------------------------------------------------------------------------- |
| `scripts/<id>.json`      | a person                 | The script: Speakers, turns, expected Decisions, Action Items and Open Questions |
| `<id>.m4a`               | `eval:generate-meetings` | The meeting's audio                                                              |
| `<id>.ground-truth.json` | `eval:generate-meetings` | The script plus each turn's time range in the audio                              |

To change a meeting, edit its script and run `npm run eval:generate-meetings`; never edit a ground-truth file by hand.

#### Ground-truth format (schema version 1)

For ticket 14 (diarization error rate) and ticket 20 (Summary evals). Types and validation: `lib/ground-truth.ts` (`parseGroundTruth` validates a file and returns typed data; `referenceTranscript` joins the turns).

```jsonc
{
  "schemaVersion": 1,
  "id": "01-sprint-planning", // also the file names
  "title": "Planejamento da sprint 42",
  "language": "pt-BR",
  "audio": "01-sprint-planning.m4a", // next to this file
  "durationMs": 119182,
  "generatedWith": {
    "generator": "macOS say",
    "os": "macOS 26.6.2 (25G83)",
    "voices": { "ana": "Luciana", "bruno": "Reed (Português (Brasil))" } // full say names used
  },
  "speakers": [
    { "id": "ana", "name": "Ana", "voice": "Luciana", "rate": 180 } // rate: words per minute
  ],
  "turns": [
    // in order, never overlapping
    { "speaker": "ana", "text": "Bom dia, pessoal…", "startMs": 500, "endMs": 13212 }
  ],
  "decisions": [
    { "text": "Deploys só de segunda a quinta, nunca na sexta", "evidenceTurns": [9, 10] }
  ],
  "actionItems": [
    {
      "text": "Corrigir o bug do login…",
      "owner": "bruno",
      "dueDate": "quarta-feira",
      "evidenceTurns": [4, 5]
    }
  ],
  "openQuestions": [
    {
      "text": "O banco será migrado para o Postgres 17 nesta sprint ou na próxima?",
      "evidenceTurns": [11, 12]
    }
  ]
}
```

- **Speaker turns**: `startMs`/`endMs` mark where the voice starts and stops (each turn's silence is trimmed before joining). They are exact up to the AAC encoder's handling of the first few milliseconds, well within the usual 250 ms DER collar.
- **`evidenceTurns`**: 1-based positions in `turns` of the turns that support the item. A Summary's evidence Segments can be matched to turns by time overlap.
- **`owner`**: a Speaker `id`, or `null` when nobody took the item on aloud; the Speaker's `name` is how the dialogue refers to them. **`dueDate`**: the due date as said (`"quarta-feira"`, `"dia 15"`, `"semana que vem"`), or `null`.
- Item `text` is how a careful person would write it; matching a generated Summary to it needs a fuzzy or LLM-judged comparison, not string equality.

### FLEURS pt-BR (`datasets/fleurs-pt-br/`)

25 recordings (5.7 minutes) from the test split of [FLEURS](https://huggingface.co/datasets/google/fleurs) (Google): native speakers reading Wikipedia sentences, a standard multilingual ASR benchmark. They are the first recordings in the archive's order with distinct sentences, from a pinned revision, so the subset is always the same. The reference is FLEURS' raw transcription (with case, punctuation and digits), scored through the same normalization.

- **License:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Attribution: Conneau et al., ["FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech"](https://arxiv.org/abs/2205.12446), 2022. The audio is used unmodified and is **not committed**: `eval:download-fleurs` fetches it into `datasets/fleurs-pt-br/audio/` (git-ignored) and `manifest.json` records the source, revision, license, references and SHA-256 of each clip. The WER eval refuses to run if a clip is missing or differs.
- Common Voice (CC0) and Multilingual LibriSpeech (CC BY 4.0) were the alternatives. FLEURS won on being one pinned, anonymous download with carefully written references in Brazilian Portuguese; MLS ships Portuguese as one multi-gigabyte archive of audiobook readings, and Common Voice clips are short sentences of uneven recording quality.

## Limits

- **Synthetic speech is easier than real calls.** TTS voices are clean, evenly paced and never overlap; there is no crosstalk, background noise, compression from a call app, accents or hesitations. WER on the synthetic meetings is a regression check and a floor, not a prediction for real meetings; FLEURS (real human voices, read speech) is closer to reality but still read, not conversational.
- **The pt-BR voices read English words with Portuguese phonetics** ("migration" comes out close to "migrêixon"), which makes English terms harder than a Brazilian speaker usually would. Some errors on the synthetic set are the voice's, not Whisper's.
- Eight of the nine voices come from the same synthesizer family (Eloquence), so they differ mostly in pitch and timbre: an easier case for transcription, a harder one for telling Speakers apart (ticket 14).
- A small set: differences of a point or two of WER between models are within noise.
