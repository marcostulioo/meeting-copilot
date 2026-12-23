# 22: Polish follow-ups from tickets 06, 11 and 18

**What to build:** small fixes the User would notice in daily use, collected from agents' reports.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Errors from the engine reach the UI without Electron's "Error invoking remote method…" prefix
- [x] With audio retention "delete right away", audio whose deletion failed is retried (at startup and on the hourly check)
- [x] A search hit in User Notes opens the Meeting scrolled to the User Notes
- [x] Settings explains how to grant Microphone and System Audio Recording when a capture warning says permission is missing (link to the right System Settings pane)

## Answer

Done on `fix/22-polish-follow-ups`. (1) The renderer's shared `errorText` strips Electron's "Error invoking remote method…" prefix; tested with the exact Electron text. (2) Audio whose deletion failed is marked as kept, so the startup and hourly retention check deletes it later (tested with a read-only audio folder); a failure during crash recovery at startup is still not retried. (3) A User Notes search hit opens the Meeting scrolled to the User Notes. (4) Settings has a "Recording permissions" section with one button per System Settings pane (`Privacy_Microphone`, `Privacy_AudioCapture`, checked against macOS 26.6); main builds the link from the Channel name and refuses anything else; permission warnings in the menu bar and their notifications open Settings. The buttons weren't clicked in the running app.
