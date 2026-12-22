# 06: User Notes

**What to build:** the User types User Notes in the floating window during a Meeting and edits them later in the Meeting detail. User Notes are sent as context when the Summary is generated, and the User can regenerate the Summary after editing them.

**Blocked by:** 05 (Live Provisional Transcript window).

**Status:** ready-for-agent

- [ ] User Notes field in the floating window and in the Meeting detail, persisted per Meeting
- [ ] User Notes included in the Summary request
- [ ] "Regenerate Summary" action in the Meeting detail
- [ ] Engine tests assert User Notes reach the Summary request and regeneration replaces the Summary
