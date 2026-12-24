# Meeting Copilot

Personal, local-first, bot-free meeting assistant for macOS (Electron + TypeScript). Domain language lives in `GLOSSARY.md`; architectural decisions live in `docs/adr/`.

## Commits

- Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), written in English: `<type>(<optional scope>): <imperative summary>`, e.g. `feat(capture): record system audio via loopback`.
- Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, `style`, `revert`. Mark breaking changes with `!` or a `BREAKING CHANGE:` footer.
- Keep the summary under ~72 characters, lowercase after the colon, with no trailing period; explain the why in the body when it isn't obvious.

## Tests and coverage

- Build behavior test-first (Vitest). Engine tests go through the Meeting engine's public interface; React components are tested with Testing Library against a fake preload API. Test external behavior, never internals.
- `npm run test:coverage` enforces thresholds and must pass before a ticket is done: engine (`src/engine`), recorder (`src/recorder`), first-run setup (`src/setup`), `evals/lib` and `benchmarks/lib` ≥ 90% lines/statements/functions and ≥ 80% branches; renderer (`src/renderer`) ≥ 80% on all four. The source of truth is `vitest.config.mts`. Never lower a threshold to make a change pass; add the missing tests.
- Excluded from coverage, on purpose: the Electron main process, preload and IPC wiring (kept thin, no domain logic) and entry files. If logic creeps into them, move it into the engine or a tested module instead of excluding it.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), recorded as a `Status:` line in each issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
