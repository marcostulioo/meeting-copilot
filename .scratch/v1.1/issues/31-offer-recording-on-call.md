# 31: Offer to record when a call starts, stop when it ends

**What to build:** when a known call app starts using the microphone, the app shows a notification offering to record (never starts on its own); when the call app releases the microphone for ~30 s during a recording, the app stops the Meeting and notifies. Both behaviours can be turned off in Settings, with a list of recognized call apps.

**Blocked by:** 30 (PROTOTYPE: detect calls via Core Audio).

**Status:** ready-for-agent

- [ ] Helper from the prototype's verdict, built at package time, started only while the Setting is on, event-driven; target < 10 MB
- [ ] Decision logic (state machine: offer, grace period, stop, dismiss) in a tested module
- [ ] Resource budget met; benchmark phase with the helper running
