# 04: Record a live Meeting from the menu bar

**What to build:** the User starts and stops a Meeting from a menu bar icon or a global shortcut; the app captures the microphone ("Me") and system audio ("Others") with Electron's loopback capture, writes audio to disk incrementally, and on stop runs the full pipeline automatically: Final Transcript per Channel, Summary, title, then deletes the audio. The icon shows recording state and elapsed time. Missing permissions and a silent Channel are surfaced to the User.

**Blocked by:** 01 (Prototype), 03 (Summary with evidence for a Meeting).

**Status:** ready-for-agent

- [ ] Menu bar icon and global shortcut start/stop a Meeting; icon reflects recording state and elapsed time
- [ ] Hidden capture renderer resamples each Channel to 16 kHz mono PCM and streams frames to the engine; capture approach follows ticket 01's verdict
- [ ] Engine writes per-Channel audio to disk incrementally while recording
- [ ] On stop: Final Transcript per Channel with Segments labeled "Me"/"Others", then Summary and title, with stage events visible in the history window
- [ ] Audio deleted after the Final Transcript (retention setting arrives in 11)
- [ ] Missing permission and a Channel with no samples for a few seconds raise a visible warning
- [ ] Engine tests append PCM fixtures per Channel and cover the live lifecycle; capture itself verified by a documented manual check
