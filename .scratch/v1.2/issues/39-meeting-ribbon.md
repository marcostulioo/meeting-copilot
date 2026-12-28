# 39: Meeting ribbon

**What to build:** The signature element: a thin timeline at the top of a Meeting with one coloured band per Speaker turn (Speaker palette) and small ticks wherever a Decision, Action Item or Open Question takes its evidence. Hovering a tick shows the claim; clicking it jumps to that moment in the Transcript tab (the ticket 38 jump) and the tick pulses once. Keyboard: ticks are focusable in time order.

**Blocked by:** 38, 40

**Status:** ready-for-agent

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [ ] Ribbon computed from the Final Transcript and the Summary's evidence in a pure, tested function (turn bands merge consecutive Segments of one Speaker)
- [ ] Ticks use the label colour at 60% and the accent when selected; accessible names read the claim and time
- [ ] Meetings with no Speakers, no Summary or a failed stage show a sensible ribbon or none
- [ ] Reduced motion: no pulse
- [ ] Renderer tests; coverage thresholds kept
