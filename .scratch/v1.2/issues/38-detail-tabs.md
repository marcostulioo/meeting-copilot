# 38: Detail tabs, chips, toolbar and hover-to-source

**What to build:** A Meeting's detail shows the title (Large Title), metadata chips (date, duration, Folder picker, Speakers) and three tabs: Summary, Notes, Transcript (Cmd+1/2/3), instead of one long scroll. The Summary is a typeset list of Decisions, Action Items and Open Questions; hovering a timestamp opens a popover with the cited Segments, and clicking it switches to Transcript scrolled to that moment with the Segment highlighted. Transcript shows Turns with the Speaker colour bar, the name in Headline weight and the time in the margin. Toolbar actions (Ask, Copy as context, Export, more) sit in the window's toolbar row.

**Blocked by:** 37

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Tabs keyboard-accessible (Cmd+1-3, arrow keys in the tab list) and the selected tab remembered per window
- [ ] Hover-to-source popover shows the cited Segments' text, Speaker and time; works for every claim with evidence
- [ ] Evidence jump across tabs highlights the Segment and moves focus to it
- [ ] Summary regenerate, interrupted/failed states and the Provisional Transcript fallback still shown
- [ ] Renderer tests; coverage thresholds kept
