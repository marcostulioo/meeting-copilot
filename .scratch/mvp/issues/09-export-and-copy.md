# 09: Export and copy

**What to build:** the User exports a Meeting to a Markdown file (title, date, duration, Speakers, Summary with timestamp references, User Notes, Final Transcript), copies the Summary or transcript to the clipboard, and can turn on automatic export to a chosen folder after each Summary.

**Blocked by:** 03 (Summary with evidence for a Meeting).

**Status:** done

- [x] Markdown export with the content above; file name derived from date and title
- [x] Copy Summary and copy transcript actions
- [x] Auto-export setting and folder; export runs after each Summary
- [x] Engine tests assert the Markdown content for a known Meeting

## Answer

Done on `feat/09-export-and-copy`. Engine: `exportMarkdown(id)`, `exportMeeting(id, filePath)`, `meetingText(id, 'summary'|'transcript')`, `getExportSettings()`/`setExportSettings({autoExport, folder})`; events `meeting-exported`, `meeting-export-failed`; `clock` option for tests. File name `YYYY-MM-DD HHmm Title.md` (≤200 UTF-8 bytes). Auto-export runs after each Summary (also regenerated) before the Meeting is announced ready; a failed write emits `meeting-export-failed` and the Meeting stays ready; the folder is never created. Settings live in a new `settings (key, value)` table (key `export`); the control `AutoExportSetting` sits in the history sidebar until ticket 10 moves it into Settings. Open: same title in the same minute overwrites; renaming leaves the old file; Markdown in titles/transcripts not escaped; settings read from the DB aren't validated. Note: the first full run failed 3 real-model tests while 4 other agents ran whisper-servers; reruns passed (watch for contention flakiness).
