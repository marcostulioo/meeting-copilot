# Retrieval eval

Generated 2026-12-26T01:12:51.861Z on Apple M5, 16 GB, macOS 26.6.2 (25G83), by `npm run eval:retrieval`.

42 queries written by hand in other words than the 8 synthetic meetings used (312 Segments, transcribed with ggml-large-v3-turbo-q5_0.bin), plus 6 off-topic queries. Every query searches all meetings at once, as the History window does. A query counts as found at k when one of the first k hits is a Segment of its meeting that overlaps a turn that answers it.

| Model | Context | Floor | Words @5 / @10 | Meaning @5 / @10 | Hybrid @5 / @10 | Off-topic hits | Model size | Index / meeting | Query | Process footprint |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| multilingual-e5-small | 0 | 0.86 | 0% / 0% | 81% / 83% | 81% / 83% | 1.8 | 118 MB | 111 ms | 5 ms | 197 MB |
| multilingual-e5-small | 1 | 0.86 | 0% / 0% | 86% / 90% | 86% / 90% | 2.5 | 118 MB | 208 ms | 4 ms | 197 MB |
| multilingual-e5-small | 2 | 0.86 | 0% / 0% | 81% / 90% | 81% / 90% | 1.7 | 118 MB | 310 ms | 4 ms | 197 MB |
| paraphrase-multilingual-MiniLM-L12-v2 | 0 | 0.34 | 0% / 0% | 74% / 88% | 74% / 88% | 6.8 | 118 MB | 101 ms | 4 ms | 210 MB |
| paraphrase-multilingual-MiniLM-L12-v2 | 1 | 0.35 | 0% / 0% | 81% / 88% | 81% / 88% | 6.7 | 118 MB | 211 ms | 4 ms | 210 MB |
| paraphrase-multilingual-MiniLM-L12-v2 | 2 | 0.34 | 0% / 0% | 76% / 79% | 76% / 79% | 7.5 | 118 MB | 309 ms | 4 ms | 210 MB |
| multilingual-e5-base | 0 | 0.80 | 0% / 0% | 90% / 93% | 90% / 93% | 7.3 | 278 MB | 264 ms | 8 ms | 265 MB |
| multilingual-e5-base | 1 | 0.81 | 0% / 0% | 86% / 95% | 86% / 95% | 4.0 | 278 MB | 498 ms | 8 ms | 265 MB |
| multilingual-e5-base | 2 | 0.81 | 0% / 0% | 83% / 95% | 83% / 95% | 3.3 | 278 MB | 749 ms | 8 ms | 265 MB |

- **Context**: Segments embedded before and after each one, with it.
- **Floor**: the similarity under which search by meaning offers nothing; raised from 0 until one more step would lose more than one query found in the first 10 hybrid hits.
- **Hybrid**: word hits and meaning hits fused by reciprocal rank fusion (k = 60), as the app ranks them.
- **Off-topic hits**: Segments search by meaning still offers, on average, for a query no meeting answers.

**Winner: multilingual-e5-small, 1 Segment of context on each side, similarity floor 0.86.**

The winner has the best hybrid recall@10, then recall@5, then the least context. A model stays the pick over one under two thirds its size only if it finds more than 5 points more (hybrid recall@10): the embedding process holds the model in memory while it runs.
