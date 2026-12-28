# 48: Participants and Speaker name suggestions

**What to build:** Each Meeting has a list of participants the User can edit (chips under the title). After the Summary, the app suggests a name for each unnamed Speaker from what was said ("Obrigado, Ana" right after a turn, self-introductions), each suggestion with the Segments that support it, like Summary evidence; one click accepts it as the Speaker's name. Nothing biometric is stored (ADR 0004).

**Blocked by:** 38, 40

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Participants stored per Meeting; suggestions computed from the transcript text only, with evidence Segments, never from voice
- [ ] If suggestions use the LLM, they go through the Summary's adapter (privacy routing, fail closed) and only the needed text leaves the Mac; a local rule-based pass runs first
- [ ] Accepting sets the Speaker name as a rename does today; rejecting hides the suggestion
- [ ] Engine and renderer tests; coverage thresholds kept
