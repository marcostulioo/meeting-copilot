# 16: Portfolio README

**What to build:** the README a first-time visitor needs: what it is and why, screenshots and GIFs of the main flows taken from the running app (in `docs/images/`), stack and the reason for each choice, architecture with a Mermaid diagram, how to run from scratch, how to test and run the evals, eval and memory results, the consent note, and decisions and learnings (trade-offs and what's next: v1.1 and v2).

**Blocked by:** 09 (Export and copy), 20 (Summary evals and default model), 14 (Eval: diarization DER), 15 (Memory benchmark and budget).

**Status:** done

- [x] All sections above, following the personal-projects README rules
- [x] Screenshots/GIFs captured from the running app
- [x] Setup steps verified from a clean clone

## Answer

Done on `docs/16-portfolio-readme`. README order: pitch, problem and bot-free/local-first promise, evidence GIF, note that the User must inform participants and follow law and company policy, Highlights, Demo, Results, Stack, two Mermaid diagrams (processes, Meeting lifecycle), How to run, Tests, Evals and benchmark, Decisions and learnings (linked to ADRs), What's next, Privacy, how the images were made, "License: to be defined". Long detail moved to `docs/architecture.md`, `docs/decisions.md`, `docs/user-guide.md`. Images (788 KB): `summary-evidence.gif`, `provisional-transcript.gif`, `history-summary.png`, `search.png`, `provisional-transcript-window.png`, `settings-window.png`, captured offscreen from the real app on a throwaway data folder with real transcription and separation; the Summaries are a disclosed stand-in seeded from ground truth (`demo-ground-truth via Ollama`) until the Summary eval runs with a key — replace those images then. No menu bar image (can't be captured offscreen). Verified from a clean clone: install, setup:models, build, eval:summary dry run, `dev` and `start:mac` to "[menu bar] ready".
