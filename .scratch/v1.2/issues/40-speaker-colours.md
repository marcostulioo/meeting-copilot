# 40: Speaker colours and Me as the User's name

**What to build:** Each Speaker gets a stable colour from the palette (Me always graphite), used in the Transcript, Summary owner chips, the Meeting list dots and the floating window. A new Setting, "Your name", makes the app show "Me" as that name everywhere it shows a Speaker (and in the export and the Summary prompt), while the stored label stays "Me".

**Blocked by:** 36

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Colour assignment is deterministic per Meeting (by Speaker order) and tested; more than five Speakers cycle the palette
- [ ] Your name Setting stored with the other Settings; blank means 'Me'; applied in UI, Markdown export, Context export, MCP results and the Summary prompt
- [ ] Engine tests through the public interface; renderer tests; coverage thresholds kept
