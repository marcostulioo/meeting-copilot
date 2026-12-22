# Meeting Copilot

Personal, local-first, bot-free meeting assistant for macOS (Electron + TypeScript). Domain language lives in `GLOSSARY.md`; architectural decisions live in `docs/adr/`.

## Commits

- Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), written in English: `<type>(<optional scope>): <imperative summary>`, e.g. `feat(capture): record system audio via loopback`.
- Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, `style`, `revert`. Mark breaking changes with `!` or a `BREAKING CHANGE:` footer.
- Keep the summary under ~72 characters, lowercase after the colon, with no trailing period; explain the why in the body when it isn't obvious.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), recorded as a `Status:` line in each issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
