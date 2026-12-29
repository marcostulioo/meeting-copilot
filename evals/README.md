# Evals

On-demand measurements of how well Meeting Copilot works, kept apart from the test suite: they are slow, need the Whisper models (the summary eval also an OpenRouter key and a few cents), and write their results into the repo. They drive the same seam as the tests (the Meeting engine's public interface: file import, or recording a live Meeting for the echo eval) and never use real meetings.

| Command                          | What it does                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| `npm run eval:wer`               | WER and real-time factor per Whisper model on both datasets → `results/wer.json`, `results/wer.md` |
| `npm run eval:vocabulary`        | WER and term recall without and with a Vocabulary on a meeting full of rare names, alone and late in a long meeting → `results/vocabulary.json`, `results/vocabulary.md` |
| `npm run eval:der`               | Diarization error rate per clustering threshold on the synthetic meetings → `results/der.json`, `results/der.md` |
| `npm run eval:echo`              | "Me" Segments dropped as echo, and the WER of "Me", with the call on speakers and on headphones → `results/echo.json`, `results/echo.md` |
| `npm run eval:retrieval`         | Search by meaning: recall@5 and @10 by words, by meaning and both fused, per embedding model and context size, with the similarity floor, model size, index time, query latency and process footprint → `results/retrieval.json`, `results/retrieval.md` |
| `npm run eval:download-fleurs`   | Downloads the FLEURS pt-BR clips the WER eval needs (~17 MB download, 21 MB on disk, not committed)                      |
| `npm run eval:summary`           | Summary quality, latency and cost per OpenRouter (or Groq) model → `results/summary.json`, `results/summary.md` (asks for `--yes` before spending) |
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

## Running the Vocabulary eval

```bash
npm run setup:models -- --with-test-model   # turbo q5_0 (default) + small
npm run eval:vocabulary                      # both models; EVAL_MODELS=small for one
```

`datasets/vocabulary-meetings/` holds scripted meetings voiced like the synthetic ones (`npm run eval:generate-meetings` voices both datasets) whose people, clients and tools Whisper has no reason to spell right, and `vocabulary.json` lists the terms a User would register for each. It is a dataset of its own so the WER, DER and summary evals keep comparing the same eight meetings.

Each meeting is imported through the engine twice per model: with an empty Vocabulary, then with its terms set through `updateSettings`, as the User would (the eval stops if they do not all fit the prompt). It is also measured _late_: preceded by three synthetic meetings that name none of its terms (~7.7 min), since Whisper decodes in 30 s windows and a prompt that only reached the first ones would not help a long Meeting.

- **WER** as in the WER eval (same normalization), over the whole transcript.
- **Term recall** = occurrences of the Vocabulary's terms in the reference (whole words, after the WER normalization, so case, punctuation and hyphens do not count) that the transcript spells the same, over all their occurrences. A term written more often than it was said gets no credit for the extras; WER counts those.

## Running the summary eval

```bash
npm run setup:models                                 # Whisper turbo q5_0, VAD, Speaker separation
npm run eval:summary                                 # prints the estimated cost and stops: nothing is sent
OPENROUTER_API_KEY=sk-or-… npm run eval:summary -- --yes   # runs it (the key may also come from .env)
EVAL_MODELS=z-ai/glm-5.3-flash EVAL_RUNS=1 npm run eval:summary -- --yes   # fewer models or runs
```

It is the only eval that costs money, so without `--yes` it only prints an estimate: the prompt of each meeting is the engine's real request body (`summaryRequestBody`) for the scripted transcript, counted at 3 characters a token (an overestimate: Portuguese and JSON run 3.5–4.5), plus an assumed 3,000 completion tokens per Summary (the JSON is 500–1,000; reasoning models spend more), priced at the cheapest and the dearest of the model's zero-data-retention endpoints from OpenRouter's public [`/api/v1/endpoints/zdr`](https://openrouter.ai/api/v1/endpoints/zdr) list (no key needed). With the three candidates, 8 meetings and 3 runs, that was **$0.04 to $0.36** on 2026-12-22. The real cost is what OpenRouter reports in each answer's `usage.cost`, and goes into the results.

**What runs.** The eight synthetic meetings are imported once through the Meeting engine (Whisper turbo q5_0, Silero VAD and Speaker separation, as in the app), so every model summarizes the same Final Transcripts, errors included: the eval measures what ships, not a perfect transcript. Then, per model and run, the eval switches Settings to the model and regenerates each meeting's Summary, one request at a time. The engine's OpenRouter base URL points at a local relay (`lib/summary-relay.ts`) that passes each request on unchanged and records what the engine does not keep: usage, cost, the provider that served it and the latency. The relay refuses any request without the engine's privacy routing (`zdr: true`, `data_collection: "deny"`, `require_parameters: true`) and fails the eval, and relays only to OpenRouter or localhost. `EVAL_SUMMARY_UPSTREAM=http://127.0.0.1:…/v1` swaps OpenRouter for a local OpenAI-compatible server to try the harness for free; those results are printed, not written.

**Through Groq** (ticket 52, [ADR 0007](../docs/adr/0007-groq-as-a-direct-summary-provider-gated-by-zdr.md)). `EVAL_SUMMARY_PROVIDER=groq` runs the same eval against Groq's API with `GROQ_API_KEY`, over `openai/gpt-oss-120b` (the app's default for Groq) and `openai/gpt-oss-20b`, Groq's two production models with strict JSON Schema output. The estimate uses Groq's published prices (`GROQ_PRICES` in `lib/summary-cost.ts`, checked on 2026-12-29; Groq has no price API), and the cost of each Summary is its tokens at those prices. Like the app, it sends Groq nothing until you say Zero Data Retention is on: turn it on in the Groq console (Settings › Data Controls), then add `EVAL_GROQ_ZDR_CONFIRMED=yes`. The relay then checks every request is a strict JSON Schema one without OpenRouter's routing, and relays only to `api.groq.com` or localhost. Results go to `results/summary-groq.json` and `.md`, beside OpenRouter's. It has not been run yet.

```bash
EVAL_SUMMARY_PROVIDER=groq npm run eval:summary      # estimate only
EVAL_SUMMARY_PROVIDER=groq EVAL_GROQ_ZDR_CONFIRMED=yes GROQ_API_KEY=gsk_… npm run eval:summary -- --yes
```

Each meeting is summarized **3 times per model** (`EVAL_RUNS`): even at temperature 0, OpenRouter may route each request to a different provider, with a different quantization, so the same model can answer differently. The results show the score of each run apart.

### Metrics

Per model, pooled over every meeting and run (micro-average: a meeting with more items weighs more):

- **Decision and Action Item precision, recall and F1.** Precision = matched ÷ items the model wrote; recall = matched ÷ items the ground truth expects; F1 = their harmonic mean.
- **Open Question recall** (precision is in the JSON too).
- **Owner and due-date accuracy**, over matched Action Items. The owner is right when it names the expected Speaker by the name the dialogue uses ("Fábio" in "Fábio Souza"), or when both say nobody; "Speaker 2" counts as wrong, since the meetings name every owner aloud. The due date is right when both say none or when both name the same day with the same content words once normalized ("quarta" for "quarta-feira", "hoje" for "hoje à tarde", "próxima semana" for "semana que vem", "final da sprint" for "fim da sprint"); sharing one word is not enough ("próxima segunda" is not "próxima sexta-feira"); a date the model worked out ("2027-01-15" for "dia 15") counts as wrong, since the meeting never said it.
- **Evidence-link validity**: of the matched items, how many cite at least one Segment that overlaps in time a turn the ground truth gives as evidence. Whisper cuts Segments differently from the script's turns, so a Segment maps to every turn its time range overlaps. One overlapping Segment is enough: extra, wrong Segments cited next to it are not penalized.
- **Failure rate**, split into **schema failures** (invalid JSON, wrong shape, evidence citing Segments that don't exist: the engine rejects the Summary) and provider failures (HTTP errors, timeouts). A failed Summary finds nothing, so it also costs recall.
- **Latency** (median and max, from the relay passing the request on to the whole answer arriving), **tokens** (prompt, completion, reasoning) and **cost** per Summary.

### Matching rule

A generated item counts as an expected one by a deterministic lexical rule (`lib/item-matching.ts`), not an LLM judge: a judge would add its own cost, variance and bias (and could favor models of its own family), while a fixed rule scores the same Summary the same way on every run and can be read and tested.

1. Both texts go through the WER normalization (numbers spelled out), with diacritics folded, stopwords dropped (articles, prepositions, pronouns, question words, auxiliaries, the "feira" of weekdays) and each word cut to its first **4 letters**, a crude Portuguese stemmer ("migração"/"migrar", "leva"/"levar").
2. Similarity is the **Dice coefficient** of the two word sets: 2 × shared ÷ (size A + size B).
3. Pairs at **0.4 or more** are candidates; the most similar pair is taken first, then the most similar among the rest, one to one, so a Decision written three times counts once and two items that share words ("Montar uma proposta com duas opções de cronograma…" and "Preparar uma estimativa técnica das duas opções de cronograma") pair with their own.
4. Matching is within a category: a Decision written as an Action Item counts as a miss and an extra.

The threshold, the stem length and Dice (over Jaccard and the overlap coefficient) were chosen on a calibration set: every expected item of the dataset reworded by hand the way a model writes it, owners and due dates folded into the text (`tests/evals/fixtures/reworded-items.json`). With these settings every reworded item pairs with its own and with no other (a test). The lowest true pair scores 0.40 ("Levar à diretoria a pergunta sobre o reembolso de quem pagou duas vezes" vs "Diego leva para a diretoria a questão do reembolso dos clientes cobrados em duplicidade"), the highest wrong one 0.43, which the one-to-one pairing resolves. A lexical rule misses synonyms a person would accept, so **precision and recall are lower bounds**; they compare models fairly as long as no model paraphrases much more than the others. Evidence is deliberately not part of the match, so an item with the right text and the wrong evidence shows up as an evidence failure instead of a miss.

### Picking the default model

Written down before the first run (`WINNER_RULE` in `lib/summary-report.ts`, applied by the eval and printed with the results):

1. **Eligible**: at most 10% of Summaries failed, at least 80% of the found items' evidence links valid, median latency at most 30 s and at most $0.01 per Summary.
2. Among eligible models the best **score**, the mean of the Decision F1 and the Action Item F1, wins.
3. When others score within **0.05** of the best (the noise level of 8 meetings), the fastest of them wins instead: at these prices every candidate costs a fraction of a cent per Summary, while latency is what the User waits for at the end of a meeting.
4. No eligible model: the provisional default stays, and the results say why.

The eval does not change the default; `DEFAULT_SUMMARY_MODEL` in `src/engine/summary-provider.ts` is changed by hand, in the commit that adds the results.

### Candidate models

Open-weight models (weights on Hugging Face) with zero-data-retention endpoints that support structured outputs on OpenRouter, from [`/api/v1/endpoints/zdr`](https://openrouter.ai/api/v1/endpoints/zdr) on 2026-12-22; three families, so the comparison is not one lab against itself:

| Model                          | Why                                                                                                      | ZDR endpoints with structured outputs | Price per M tokens (in / out, cheapest endpoint) |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------: | ------------------------------------------------ |
| `deepseek/deepseek-v4.1-flash` | The provisional default (ticket 03): sparse MoE, 1M context                                              |                                    27 | $0.03 / $0.20                                    |
| `z-ai/glm-5.3-flash`           | Another family at the same price, with the most ZDR endpoints (resilience if one provider goes down)     |                                    42 | $0.04 / $0.13                                    |
| `google/gemma-4-31b-it`        | A dense model from a third family, strong in multilingual text, 256K context (enough for a long meeting) |                                    16 | $0.10 / $0.10                                    |

Left out: larger reasoning models (`z-ai/glm-5.3`, `moonshotai/kimi-k3.1-pro`) at 10–40× the output price and with long thinking before answering, and closed models, which ADR 0003 rules out.

### Limits

- **Synthetic meetings are easy**: clean speech, scripted Decisions said explicitly, short meetings (1.5–3 min, under 2,000 prompt tokens each). Real hour-long meetings have longer prompts, implicit decisions and crosstalk; read the results as a ranking of models, not as a forecast of precision on real meetings.
- **Every meeting has Decisions and Action Items**, so the eval never checks that a model returns empty lists for a meeting that settled nothing instead of inventing items; a meeting without them would be a useful addition to the dataset.
- **Small set**: 17 Decisions, 22 Action Items and 11 Open Questions. A difference of a few points of F1 is within noise, hence the 0.05 near-tie rule.
- Providers change: endpoints, quantizations and prices move from week to week, and the results record which provider served each request.

## Running the diarization eval

```bash
npm run setup:models                       # Speaker separation models + Whisper turbo q5_0
npm run eval:der                           # thresholds 0.25 to 0.80 in steps of 0.05 (about 10 minutes)
EVAL_THRESHOLDS=0.5,0.6 npm run eval:der   # only some thresholds
```

**What is measured.** Each synthetic meeting is first imported once through the Meeting engine with Speaker separation on, at the engine's default threshold: that gives its Final Transcript (with the default Whisper model) and the Speaker labels the app itself stores (the "end to end" line). Then, for each threshold, every meeting is separated again by the engine's own separation process (`ProcessDiarizer`, same models and worker) and scored against its ground-truth Speaker turns. Going around the engine here is deliberate: DER needs the raw Speaker turns, which the engine does not expose, and importing again for each threshold would transcribe everything 12 times.

- **DER** = (missed speech + false alarm + speaker confusion) ÷ reference speech, after mapping each hypothesis voice to at most one reference Speaker with the mapping that makes them agree the longest (the Hungarian algorithm, as NIST's md-eval and pyannote.metrics do). Pooled over all meetings, so a long meeting weighs more.
- **Collar: 250 ms** around each reference turn boundary (start and end) is not scored, on either side: the usual collar of the NIST RT evaluations and pyannote.metrics. The ground-truth boundaries are exact here, so the collar only forgives the model's boundary placement, which does not matter to a Segment several seconds long. A second column scores without a collar (DIHARD's stricter rule).
- **Overlapped speech is scored** (both voices must be found), although the meetings have none.
- **DER after merges**: the same, but each voice found maps to the Speaker it agrees with longest even when another voice already maps there. A Speaker split in two costs the User one rename (two Speakers given the same name merge), while two people merged into one Speaker cannot be undone, so this column is the error renaming cannot fix.
- **Speaker count**: the voices the separation found against the meeting's Speakers, per meeting.
- **Segments right**: the Final Transcript's Segments labeled from each threshold's turns by the engine's own rule (`labelSegments`: most overlap, nothing under 30% coverage), each judged by the Speaker who says most of it in the ground truth, after mapping labels to Speakers so the most Segments agree. An unlabeled Segment counts as wrong; **Segments unlabeled** is how often the 30% coverage fallback left one without a Speaker.
- **Real-time factor**: separation time (starting the process, loading the models, separating) ÷ audio duration.

## Running the echo eval

```bash
npm run setup:models    # Whisper turbo q5_0 and Silero VAD
npm run eval:echo       # about 15 minutes
```

**The fixture.** Each synthetic meeting is recorded as a **live** Meeting through the engine (`startMeeting`, `appendAudio` in 100 ms frames on both Channels, `stopMeeting`), with its first Speaker playing the User (`lib/echo-fixture.ts`):

- **System audio**: the meeting with the User's turns silenced.
- **Microphone**: the User's turns; moments where the User talks over another Speaker (`datasets/echo/overlaps.json`: 29 lines, from "Sim." to whole sentences, some repeating a few of the words being said, as people do to agree); room noise at −60 dBFS (seeded, the same on every run); and, with the call on speakers, an **echo** of the system audio: a 200 Hz high-pass and 5 kHz low-pass (a laptop speaker and a small room, second-order Butterworth), three early reflections (9, 21 and 37 ms, at −6, −10 and −15 dB from the direct sound, all scaled so their total energy is the scenario's gain) and the scenario's delay.
- **Scenarios**: headphones (no echo: the rule must drop nothing), then echo at −25 dB / 80 ms, −20 dB / 50 ms and −15 dB / 20 ms, from a quiet laptop speaker to a loud one close to the microphone, and once more at −20 dB / 50 ms in a noisy room (−45 dBFS).

The User's overlaps are voiced with `say` in the User's voice the first time and committed under `datasets/echo/audio/` as AAC, like the meetings; each file name carries a hash of its voice, rate and text, so editing a line voices it again (and the stale clip is deleted).

**What is measured.** Every meeting of every scenario is recorded twice: with echo removal off (the "before" transcript) and on (what the engine keeps: a second Whisper pass over the same audio, so it can differ slightly from replaying the rule). Each "Me" Segment of the "before" transcript is labeled from the scripts: the User's when the User's lines within 1 s of it explain at least as many of its words (in order) as the other Speakers' lines, echo otherwise; a tie, e.g. a Segment that mixes both, counts as the User's, so dropping it counts against the rule.

- **Echo dropped / User dropped**: "Me" Segments of each kind the rule removes. User dropped must be 0.
- **WER of "Me"**: the "Me" Segments against everything the User said, with the WER normalization. Echo shows up as insertions; User speech the rule drops, as deletions.
- **Sweep**: every similarity threshold with every minimum of words, then each other time tolerance, replayed over the "before" transcripts; plus the User Segment most similar to the system audio, which bounds where the similarity threshold can go.

**Limits.** The echo is a linear model (filter, delay, reflections) of a real speaker and room: no loudspeaker distortion, no automatic gain control, no call-app compression, no clock drift between the two Channels. The User's overlaps are synthetic and scripted, and the hard cases (repeating the others' words) were written on purpose; real people may repeat more. The thresholds are chosen on this one fixture.

## Running the retrieval eval

```bash
npm run setup:models                                              # Whisper turbo q5_0 + VAD
npm run eval:retrieval                                            # three models × three context sizes (~5 minutes)
EVAL_RETRIEVAL_MODELS=multilingual-e5-small npm run eval:retrieval   # only some models
```

It picks search by meaning's embedding model, how much context each Segment is embedded with and the similarity floor (ticket 26, [ADR 0006](../docs/adr/0006-search-by-meaning-with-a-local-embedding-model.md)). The candidates (int8 ONNX exports, checksum checked) are downloaded into `evals/models/` (git-ignored) on the first run.

**What is measured.** The eight synthetic meetings are imported once through the Meeting engine, so the Final Transcripts and word search are exactly the app's. [`datasets/retrieval/queries.json`](datasets/retrieval/queries.json) holds 42 questions written by hand in other words than the meetings use (synonyms, the gist instead of the words: _"devolver o dinheiro de quem foi cobrado em dobro"_ for _"reembolsar automaticamente quem pagou duas vezes"_), each with the ground-truth turns that answer it, and 6 off-topic queries no meeting answers. Then, for each candidate and each context size (0, 1 or 2 Segments on each side), every Segment is embedded with the engine's own embedding process (`ProcessEmbedder`, same worker, threads and batches) and every query searches **all meetings at once**: by words (the engine's FTS5 search), by meaning (the closest stored vectors, as the app ranks them) and both fused with the app's own `fuseHits`.

- **recall@k**: the share of queries with, among the first k hits, a Segment of their meeting that overlaps one of their answering turns in time.
- **Similarity floor**: per model and context, raised from 0 in steps of 0.01 until one more step would lose more than one query found in the first 10 hybrid hits. Under the floor, search by meaning offers nothing: with a model every text has nearest neighbors, related or not.
- **Off-topic hits**: Segments search by meaning still offers, on average, for an off-topic query at that floor: noise.
- **Index / meeting**: embedding one meeting's Segments, averaged; **query**: embedding a query and ranking every stored vector, median; **process footprint**: the embedding process's phys_footprint after indexing everything.
- **Winner rule**, written before the run: the best hybrid recall@10, then recall@5, then the least context; a model must find more than 5 points more (hybrid recall@10) than one under two thirds its size to be picked over it, since the process holds the model in memory while it runs.

Word recall is low by design: the queries avoid the meetings' words, and word search needs every word of the query. The engine tests check the other side, that a Segment found by both ranks first.

## Running the ask eval

```bash
npm run eval:ask                                   # free: retrieval, then the answer part's estimated cost (~3 minutes)
OPENROUTER_API_KEY=… npm run eval:ask -- --yes     # also the answer part, through OpenRouter (costs money)
EVAL_MODEL=z-ai/glm-5.3-flash EVAL_RUNS=3 npm run eval:ask -- --yes   # another model, more runs
EVAL_ASK_UPSTREAM=http://127.0.0.1:11434/v1 npm run eval:ask -- --yes  # the answer part against a local server (not written)
```

It measures Questions about recent Meetings (ticket 28) end to end through the Meeting engine's `askMeetings`, exactly as the app asks them. The eight synthetic meetings are imported once (Whisper, Speaker separation when its models are installed, titles set from the dataset as a Summary would) and indexed by search by meaning with the app's model. [`datasets/ask/questions.json`](datasets/ask/questions.json) holds 27 pt-BR Questions written by hand, each with the meeting and ground-truth turns that answer it and a **short expected answer** (_"Bruno"_, _"50 minutos"_, _"React Native"_), plus 14 off-topic Questions no meeting answers. Every Question is asked across all meetings at once. The last 6 Questions (`a22`–`a27`) and the last 8 off-topic ones were added for ticket 33 **before** its relevance gate was tuned, as a held-out check: the gate was picked on the first 21 + 6 and only checked on these. Six of the eight added off-topic Questions are close to a meeting's topic on purpose (Kubernetes documentation, an onboarding A/B test, frontend openings, a marketing budget, a tablet version, Ana's vacation); their words and meaning reach real Segments, so they test the prompt more than the gate.

**Retrieval part (free).** The engine's requests go through a local relay to a stand-in on this Mac that records each request and answers "no claims"; no model is called. From each request the eval reads the Segment IDs sent (the `#<id> [` lines of the excerpts message) and scores:

- **Found**: the share of Questions whose request held a Segment overlapping one of their answering turns (a hit rate: one answering Segment is enough, not all of them). If none is sent, no model can answer it.
- **Segments sent** and **prompt tokens** (estimated at 3 characters a token) per Question: what an Answer costs and how much Meeting text leaves the Mac.
- **Off-topic Questions that sent nothing**: nothing passed the relevance gate, so the Answer was "not found" without calling the provider. The report lists the off-topic Questions that still sent Segments, with how many.

**The relevance gate** (ticket 33, `questionHits`): a Segment that shares a word with the Question is sent only when its similarity to the Question also reaches search by meaning's floor (0.86), and a Segment found by meaning alone needs `questionMinSimilarity` (0.875, in `src/shared/models.json`). The pair was picked on the first 21 + 6 Questions: the highest that keeps every on-topic Question found, preferring one that stays so when every similarity moves by a few thousandths (the size of int8 rounding and of a slightly different transcription). Picking it again for another embedding model means rerunning this eval with candidate floors.

**Answer part (`--yes`).** It prints the estimated cost first (OpenRouter's public zero-data-retention price list, the sizes of the requests the retrieval part built, 1,500 completion tokens assumed per Answer), then asks every Question through OpenRouter with the privacy routing (the relay refuses any request without it) and records usage, cost and latency. Scores, with no LLM judge:

- **Correct**: an on-topic Answer whose claims hold every content word of the expected answer, after the summary eval's normalization (WER normalization with numbers spelled out, accents folded, stopwords dropped, 4-letter stems: _"50 minutos"_ matches _"cinquenta minutos"_). Synonyms miss, so it is a lower bound.
- **Valid Citations**: the share of Citations whose Segment overlaps a turn that answers the Question (a Citation off topic is never valid). The engine already drops Citations of Segments it did not send, so this measures whether the model cites the right ones.
- **"Not found" on topic** (it missed an answer it was sent or retrieval missed it) and **off topic** (the right Answer), failures, median latency and cost.

The free run rewrites `results/ask.json` and `ask.md` with the answer part marked as not run; run with `--yes` to fill it in.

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
- Eight of the nine voices come from the same synthesizer family (Eloquence), so they differ mostly in pitch and timbre: an easier case for transcription, a harder one for telling Speakers apart. The clustering threshold is tuned on them, so it may not be the best one for real voices; with no overlap, noise or call-app compression either, DER here is a floor and a regression check.
- A small set: differences of a point or two of WER between models are within noise. The retrieval eval has 42 queries, so one query is 2.4 points of recall.
