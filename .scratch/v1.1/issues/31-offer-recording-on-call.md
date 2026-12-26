# 31: Offer to record when a call starts, stop when it ends

**What to build:** when a known call app starts using the microphone, the app shows a notification offering to record (never starts on its own); when the call app releases the microphone for ~30 s during a recording, the app stops the Meeting and notifies. Both behaviours can be turned off in Settings, with a list of recognized call apps.

**Blocked by:** 30 (PROTOTYPE: detect calls via Core Audio).

**Status:** done

- [x] Helper from the prototype's verdict, built at package time, started only while the Setting is on, event-driven; target < 10 MB
- [x] Decision logic (state machine: offer, grace period, stop, dismiss) in a tested module
- [x] Resource budget met; benchmark phase with the helper running

## Answer

Done on `feat/31-call-detection`. A listed call app opening the microphone counts as a call at once; a browser only after 20 s on the mic (voice search and dictation use it too). One offer per call, one on screen at a time, none while recording; it goes away when the call ends or a Meeting starts from the tray or shortcut; never starts a Meeting by itself. Auto-stop applies to any Meeting a call was in (offered or started by hand, muted calls included): it stops once every call app has used neither mic nor speakers for 30 s, or no mic for 10 min; a muted call keeps recording; an in-person Meeting is never stopped. Settings: on/off for offers and auto-stop, editable call-app list with "Add" for apps seen using the mic recently. Helper: Swift in `native/call-watcher/`, compiled with `swiftc -O` by build/dev/package, shipped outside app.asar; runs only while offers are on (or during a Meeting when only auto-stop is on); exits on stdin close (killed after 2 s otherwise); without swiftc, Settings explains why it's unavailable; verified end to end in the packaged app. Benchmark: helper 4 MB peak, 0.00 s CPU over 30 s idle; app with it on 78 MB. Manual check: `npm run check:calls`. Risks: Zoom, Teams, Slack, FaceTime, Safari untried with real calls; an app keeping its sound on after a call takes 10 min to auto-stop; notification buttons may not show on the unsigned build; private macOS function for app mapping.
