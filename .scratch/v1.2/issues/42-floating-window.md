# 42: Floating window: hud material, pill mode and Mark moment

**What to build:** During a call the floating Provisional Transcript window uses the hud material and has two modes: full (header with recording dot, elapsed time, live mini-ribbon, Mark and Stop; Turns with Speaker colours; Notes field) and a compact pill at the screen edge that expands on hover. Mark moment (button and a global shortcut) adds a timestamped User Note the Summary is told to weigh.

**Blocked by:** 36, 40

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Pill/full toggle remembered; the window never steals focus (showInactive) and stays above other windows as today
- [ ] Mark moment creates a timestamped User Note through the engine; the Summary prompt gives marked moments weight; global shortcut configurable next to the recording shortcut
- [ ] Engine tests for marks; renderer tests for both modes; coverage thresholds kept
- [ ] No new resident process; idle memory unchanged
