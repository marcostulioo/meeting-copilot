# 17: Coverage gates and component tests

**What to build:** a coverage gate every later ticket must pass, and tests for the UI that ticket 02 shipped untested. `npm run test:coverage` reports coverage and fails below the thresholds in `AGENTS.md` (engine ≥ 90% lines/statements/functions, ≥ 80% branches; renderer ≥ 80%), with the Electron main process, preload, IPC wiring and entry files excluded on purpose. The history window is covered by Testing Library tests against a fake preload API, and the engine's uncovered branches get behavior tests through its public interface.

**Blocked by:** 02 (Import an audio file and see its Final Transcript).

**Status:** done

- [x] `@vitest/coverage-v8` configured; `npm run test:coverage` enforces the thresholds and is documented in the README's test section
- [x] Renderer tests run in a DOM environment (Vitest projects or per-file environment) while engine tests stay in Node
- [x] History window tests: empty state, list of Meetings with stage, opening a Meeting shows its Final Transcript, import result feedback (imported/failed), live stage updates from engine events
- [x] Engine branch coverage ≥ 80% via behavior tests (e.g. decoder and transcriber error paths, store migrations), not by testing internals
- [x] `npm test` stays fast enough for TDD; coverage gate passes

## Answer

Done on `test/17-coverage-gates`. Engine 96.5/75.8 → 98.8/87.4 (lines/branches); renderer 0 → 100/97.8. Two inline Vitest projects: `engine` (node, long timeouts) and `renderer` (jsdom + jest-dom); per-folder thresholds in `vitest.config.mts`; main, preload, shared and entry files excluded. Engine error paths use a fake `whisper-server` script at the process boundary. The gate needs the Whisper models (without them model tests skip and engine branches fall to ~77%). Possible bug found, not fixed: `close()` called while whisper-server is starting may wait up to the 60 s startup timeout; pick it up in 07 or the next ticket touching the sidecar.
