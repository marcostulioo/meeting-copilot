# 29: Read-only MCP server

**What to build:** assistant apps (e.g. Claude Desktop) can read the User's Meetings through a local, read-only MCP server shipped inside the app: tools to search Meetings, get one Meeting (Summary and Final Transcript in the Context export format) and list Action Items (filter by owner, due date, Folder when available). Settings shows the configuration snippet to paste into the assistant.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] stdio server launched by the assistant (not by the app), using the packaged app's binary (e.g. `ELECTRON_RUN_AS_NODE`) in production and Node in dev; opens the SQLite database read-only and never writes; works while the app runs
- [ ] Tools: `search_meetings`, `get_meeting`, `list_action_items`, with clear descriptions and bounded output sizes; Meeting text from the shared export formatter (ticket 32 changes it; reuse, don't fork)
- [ ] Tests with a real MCP client against a fixture database
- [ ] README and Settings warn that Meeting text sent to an assistant follows that assistant's data policy, not the OpenRouter zero-retention guarantee
- [ ] Zero cost in the app when unused; benchmark gains an "MCP connected" phase for the server process
