# 39: Meeting ribbon

**What to build:** The signature element: a thin timeline at the top of a Meeting with one coloured band per Speaker turn (Speaker palette) and small ticks wherever a Decision, Action Item or Open Question takes its evidence. Hovering a tick shows the claim; clicking it jumps to that moment in the Transcript tab (the ticket 38 jump) and the tick pulses once. Keyboard: ticks are focusable in time order.

**Blocked by:** 38, 40

**Status:** done

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [x] Ribbon computed from the Final Transcript and the Summary's evidence in a pure, tested function (turn bands merge consecutive Segments of one Speaker)
- [x] Ticks use the label colour at 60% and the accent when selected; accessible names read the claim and time
- [x] Meetings with no Speakers, no Summary or a failed stage show a sensible ribbon or none
- [x] Reduced motion: no pulse
- [x] Renderer tests; coverage thresholds kept

## Answer

**Done on `feat/39-meeting-ribbon`.** The detail now has the Meeting ribbon between the Speaker chips and the tabs.

- **Pure model** (`meeting-ribbon.ts`): `meetingRibbon({ transcript, summary, userNotes, durationMs }): { lengthMs, turns, ticks } | null`. Turns come from ticket 42's `speakerTurns` (consecutive Segments of one Speaker with < 2 s between them make one band; kept separate from 38's reading `transcript-turns.ts`). One `RibbonTick` per Decision, Action Item and Open Question (`kind`, `text`, `atMs` = its earliest cited Segment still in the transcript, `target: { segmentIds }`); a claim whose Segments are all gone gets none. One tick per marked moment (`markedMoments(notes)` reads `★ Marked at m:ss|h:mm:ss <note>` lines; `target: { atMs }`). Ticks in time order, ties in Summary order. Length = max(duration, transcript end). `null` without a Final Transcript, or with no Speakers and nothing to tick. Also `tickPosition` (clamped %) and `tickName` ("Decision: Launch on Friday, at 1:05").
- **Component** (`MeetingRibbon.tsx`, rendered by `MeetingView` with `onJump={jumpTo}`, keyed by Meeting id + Summary `createdAt`): a track with a band per turn (`data-speaker-colour` from 40's `coloursOfTranscript`, a `title` with Speaker and times; `role="img"` "Speaker turns: N", hidden when there are none) and a `role="toolbar"` "Evidence" of tick buttons. Claim ticks are a 2 px line in `--label` at 60% opacity; marked moments a small ★; the selected tick (last jumped to) is `aria-current="true"` and takes `--accent`. Roving `tabIndex` (one Tab stop; ← → Home End in time order). Hover or focus opens the claim (kind, time, text, hint) in the `.evidence-popover` (top layer, anchor-positioned, `span-inline-end`); Escape closes it. Click → `jumpTo(target)`, select, and one pulse: a halo `<span>` remounted per jump (new `key`), its CSS animation runs once; under reduced motion it is not rendered at all and the CSS also says `animation: none`.
- **Layout:** the ribbon and the tab list share one sticky bar (`.detail-bar`, which took over the tab list's sticky/background/separator), so the ribbon and its pulse stay in view while the jump scrolls the Transcript. `selectTab` now measures that bar.
- **Refactor:** `canPopover` and `reducedMotion` moved from `MeetingView.tsx` to `browser-support.ts`, used by both.
- **Styles:** new `ribbon.css` (loaded after `detail.css`), tokens only, added to the literal-colour test.
- **Tests:** `tests/renderer/meeting-ribbon.test.ts` (13: bands, length, ticks and their order, lost evidence, ties, marked moments, no Speakers, none without transcript or content, positions, names) and `tests/renderer/meeting-ribbon-ui.test.tsx` (12: placement between chips and tabs, band colours and geometry, tick names/order/positions, hover tooltip and description, click → Transcript + highlight + selected + pulse, reduced motion → no pulse, keyboard roving + Enter, marked moment tick, Summary failed → bands only, no Speakers → ticks only, failed Meeting and empty → no ribbon).
- **Screenshots** (not committed; built renderer in Electron with the fake preload, sidebar on its opaque fallback): `/private/tmp/claude-502/s/933727454076/scratchpad/t39/` (`ribbon-{light,dark}-{summary,hover,pulse,jumped,mark,other}.png`).
- **Resource budget:** no process, timer, IPC or listener beyond the ticks' own events; one popover element while hovered, one halo span after a jump.

**Left for later / risks:**

- A jump started from the Summary (or a deep link) does not select a tick; only ribbon clicks do.
- Ticks that cite the same moment overlap at one position (each is still its own focusable button and reads its own claim); grouping them is left for later.
- Clicking a band does nothing (only ticks jump); `onJump({ atMs: turn.startMs })` would be a one-liner if wanted.
- Marked moments are read from `meeting.userNotes` as loaded; edits typed in the Notes tab show on the ribbon after the Meeting reloads.
- The marked-moment parser duplicates the line format of `src/engine/marked-moments.ts` (the renderer's tsconfig does not compile engine modules); a format change there must change `MARKED_LINE` in `meeting-ribbon.ts` too.
- 51 (screenshots): the ribbon appears in every ready Meeting's detail; README screenshots of the detail will need retaking.
