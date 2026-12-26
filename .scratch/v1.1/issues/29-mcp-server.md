# 29: Read-only MCP server

**What to build:** assistant apps (e.g. Claude Desktop) can read the User's Meetings through a local, read-only MCP server shipped inside the app: tools to search Meetings, get one Meeting (Summary and Final Transcript in the Context export format) and list Action Items (filter by owner, due date, Folder when available). Settings shows the configuration snippet to paste into the assistant.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] stdio server launched by the assistant (not by the app), using the packaged app's binary (e.g. `ELECTRON_RUN_AS_NODE`) in production and Node in dev; opens the SQLite database read-only and never writes; works while the app runs
- [x] Tools: `search_meetings`, `get_meeting`, `list_action_items`, with clear descriptions and bounded output sizes; Meeting text from the shared export formatter (ticket 32 changes it; reuse, don't fork)
- [x] Tests with a real MCP client against a fixture database
- [x] README and Settings warn that Meeting text sent to an assistant follows that assistant's data policy, not the OpenRouter zero-retention guarantee
- [x] Zero cost in the app when unused; benchmark gains an "MCP connected" phase for the server process

## Answer

Done on `feat/29-mcp-server` (`src/mcp/`). Tools (read-only annotations, zod schemas): `search_meetings` `{query?≤200, since?, until?, limit 1–25}` (excerpts grouped by Meeting, recent Meetings without a query; reads up to 2,000 hits before the date filter and says `more` at the cap); `get_meeting` `{meetingId, part?: all|summary|transcript, offset?}` using ticket 32's `renderMeetingMarkdown`/`renderContext`/`estimateTokens` (over ~12k tokens it is shortened like Copy as context; `part` pages through the Summary or transcript); `list_action_items` `{owner?, due?, since?, until?, limit 1–200}`. Every answer stays under ~12k tokens; dates in are validated local days (reversed range refused), dates out are local time with UTC offset. Launch: packaged = Electron binary with `ELECTRON_RUN_AS_NODE=1` and `app.asar/out/main/mcp-server.js` (Settings shows and copies the snippet and warns when running from the disk image or a translocated copy); dev = `node out/main/mcp-server.js`. Database opened `readOnly` + `query_only`, never migrated (WAL); tests confirm the db hash is unchanged and reads work during an app write. Footprint ~28 MB steady / 31 MB peak, app unchanged at 62 MB idle. Folder filter goes in `MeetingScope` (`src/mcp/server.ts`) once 27 lands.
