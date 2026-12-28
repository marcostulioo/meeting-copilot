# 44: Summary templates

**What to build:** The User picks how a Meeting is summarized: built-in templates (Default, 1:1, Stand-up, Client call, Interview) plus custom instructions, with a default in Settings and a per-Meeting picker next to Regenerate. The template shapes the prompt's instructions only; the Summary schema, evidence rules and privacy routing stay the same.

**Blocked by:** 38, 43

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Templates are data (name + instructions) in the engine; custom instructions stored with Settings; the chosen template stored per Meeting
- [ ] Regenerate with another template keeps evidence validation as today
- [ ] The Summary eval's dry run still passes; no paid eval run (that needs the User)
- [ ] Engine and renderer tests; coverage thresholds kept
