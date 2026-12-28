# 45: Action Item checkboxes

**What to build:** Action Items can be checked off in the Summary tab. The done state is stored per Meeting, kept when the Summary is regenerated if the same item survives, written to the Markdown export as `- [x]` / `- [ ]`, and exposed by the MCP server's `list_action_items` (with a filter for open ones).

**Blocked by:** 38

**Status:** done

Every ticket: follow the plan (`.scratch/v1.2/plan.md`) and the GLOSSARY vocabulary, keep the coverage thresholds and the Resource budget (AGENTS.md).

- [x] Schema migration for the done state; engine commands through the public interface
- [x] Export and Context export show the state; MCP returns and filters it
- [x] Engine, MCP and renderer tests; coverage thresholds kept

## Answer

**Done on `feat/45-action-item-checkboxes`** (rebased on main after tickets 47, 44 and 41).

- **Matching rule ("the same item survives")** (`src/engine/action-items.ts`, `actionItemKey(text)`): the done state is keyed by the item's text normalized: NFKD without accents, lowercased, every run of non-letters/non-digits turned into one space, trimmed (text with no letter or digit keys as written). A regenerated Summary has no stable item IDs, so rewording only case, accents, punctuation or spacing keeps an item checked; any other change of words makes it a new, open item. Two items of one Summary with the same key share one state. Owner, due date, order and evidence don't count.
- **Engine:** migration 14 adds `action_items_done (meeting_id, item_key, done_at)`, PK `(meeting_id, item_key)`, cascading with the Meeting (so the Trash keeps it, restore brings it back, Delete Now and the purge remove it). `ActionItem` gains `done: boolean`; the provider's item without it is the new `GeneratedActionItem` (summary schema, evals). New command `setActionItemDone(meetingId, text, done)`: throws `Meeting not found: <id>` (unknown or trashed), `This Meeting has no Summary`, or `This Action Item is no longer in the Summary: regenerated meanwhile?`. `saveSummary` deletes the keys the new Summary dropped (a dropped item that comes back later is open); re-transcription keeps the texts, so it keeps the state. `getSummary` / `listActionItems` join the keys (`json_group_array`) and set `done`; the stored JSON never carries it. `list_action_items` still leaves trashed Meetings out (same store filter).
- **Exports:** the Markdown export, Copy Summary, Copy as context and `get_meeting` write `- [x]` / `- [ ]`, keeping ticket 47's deep links. Auto-export writes the file once, after the Summary (not rewritten on each check).
- **MCP (still read-only):** `list_action_items` gives `done` per item and takes `status: "open" | "done"` (both when omitted). No write tool.
- **Renderer:** each Action Item in the Summary tab has a real `<input type="checkbox">` before its text, named by the text (`aria-labelledby`), keyboard operable (Tab, Space). The click shows at once (pending map by text), calls `window.meetingCopilot.setActionItemDone` (IPC `meetings:set-action-item-done`) and reloads the Meeting; a refusal restores the box and shows the reason (`role="alert"`) under "Action Items". Checked items read struck through in the secondary label colour; `li` has `data-done`. New `action-items.css` (tokens only, added to the literal-colour test). The ribbon is unchanged (it ticks every Action Item).
- **Tests:** engine `tests/engine/action-items.test.ts` (13: open by default, check/uncheck, idempotent, restart, refusals incl. no Summary and Trash, restore, regenerated Summary keeps/forgets by the rule, shared key, punctuation-only text, exports), plus `retranscribe.test.ts` (kept across re-transcription) and `markdown-export.test.ts` (`[x]`). MCP: done in the listing, `status` filter (and an invalid value refused), `get_meeting` writing `[x]`. Renderer `tests/renderer/action-item-checkboxes.test.tsx` (5). `npm run test:coverage`: 134 files, 1696 tests, all thresholds kept (engine 97.54 % statements / 92.83 % branches, renderer 99.26 / 96.69, MCP 100 / 97.11). Ticket 44's upgrade test now steps the schema back to 12 and drops `action_items_done`.
- **Screenshots** (not committed; built renderer in Electron with a fake preload): `/private/tmp/claude-502/s/933727454076/scratchpad/t45/checkboxes-{light,dark}-{one-checked,two-checked-focus,unchecked}.png`, and `checkboxes-light-one-checked-with-templates.png` (with ticket 44's template picker above).

**Risks / for later:**

- A model that rewords an item ("Avisar o suporte" → "Comunicar o suporte") brings it back open: conservative on purpose (never checks the wrong task), but the User may have to check it again.
- The auto-exported file shows the checkboxes as they were when the Summary was made; Export… again to update it.
- There is no in-app list of open Action Items across Meetings yet (only the MCP server lists them); a natural follow-up for the ⌘K bar or the sidebar.
