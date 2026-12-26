# Ask eval

Generated 2026-12-26T02:13:38.490Z (commit 2822db8) on Apple M5, 16 GB, macOS 26.6.2 (25G83), by `npm run eval:ask`.

21 Questions written by hand in pt-BR about the 8 synthetic meetings (312 Segments, transcribed with ggml-large-v3-turbo-q5_0.bin, Speakers told apart), plus 6 off-topic Questions. Every Question is asked across all meetings at once, through the Meeting engine as the app asks it (search by meaning with multilingual-e5-small (int8), fused with word search).

## Retrieval (free)

What each Question would send to the Summary provider, read from the request the engine builds; no model is called. A Question counts as found when one of the Segments sent overlaps a turn that answers it.

| Found | Segments sent (mean) | Prompt tokens (mean, estimated) | Off-topic Questions that sent nothing |
| --- | --- | --- | --- |
| 100% | 20.5 | ~1,157 | 1 of 6 |

Every Question was found.

## Answers (paid)

Not run: it calls OpenRouter and costs money. `npm run eval:ask` prints its estimated cost; `OPENROUTER_API_KEY=… npm run eval:ask -- --yes` runs it.
