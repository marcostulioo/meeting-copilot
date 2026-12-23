#!/usr/bin/env bash
# Manual capture check, scripted: launches the app through LaunchServices (as start-macos.sh),
# starts a Meeting, plays a Portuguese clip with `afplay` as system audio while nobody speaks,
# stops the Meeting and prints what it became. Expect the Meeting to reach "ready" with
# "Others" (or "Speaker 1") Segments that match the clip; the Summary needs an API key or Ollama.
#
# Recording is toggled with SIGUSR2, which the app handles only when run from source. The app
# runs on its own data folder (MEETING_COPILOT_DATA_DIR, default $TMPDIR/meeting-copilot-check)
# with your installed models, so it neither touches your history nor clashes with a copy of the
# app you already have open. The first run may show the Microphone and System Audio Recording
# prompts for "Electron": allow both, then run the check again.
#
# Usage: npm run check:capture   (SKIP_BUILD=1 to reuse out/)
set -euo pipefail
cd "$(dirname "$0")/.."

STAGE="${MEETING_COPILOT_STAGE:-${TMPDIR:-/tmp}/meeting-copilot-app}"
export MEETING_COPILOT_DATA_DIR="${MEETING_COPILOT_DATA_DIR:-${TMPDIR:-/tmp}/meeting-copilot-check}"
DB="$MEETING_COPILOT_DATA_DIR/meeting-copilot.sqlite"
TEXT="${CLIP_TEXT:-Bom dia a todos. Hoje vamos revisar o orçamento do projeto e definir quem fica responsável pela apresentação de sexta-feira.}"
CLIP="$MEETING_COPILOT_DATA_DIR/check-clip.aiff"

if pgrep -f "MacOS/Electron $STAGE" >/dev/null; then
  echo "Meeting Copilot is already running from $STAGE; quit it first." >&2
  exit 1
fi
bash scripts/start-macos.sh >/dev/null 2>&1 &
APP_SCRIPT=$!
# Quit the app however this script ends.
trap 'pkill -f "MacOS/Electron $STAGE" 2>/dev/null || true; wait "$APP_SCRIPT" 2>/dev/null || true' EXIT
# The build comes first; then wait for the menu bar, which installs the SIGUSR2 handler (a
# SIGUSR2 sent before it would kill the app).
PID=""
for _ in $(seq 1 300); do
  if grep -q '^\[menu bar\] ready' "$STAGE/app.log" 2>/dev/null; then
    PID="$(pgrep -f "MacOS/Electron $STAGE" || true)"
    [ -n "$PID" ] && break
  fi
  sleep 1
done
[ -n "$PID" ] || { echo "The app did not start (see $STAGE/app.log)" >&2; exit 1; }
mkdir -p "$MEETING_COPILOT_DATA_DIR"
say -v Luciana -o "$CLIP" "$TEXT"
STARTED="$(date -u +%Y-%m-%dT%H:%M:%S)"

echo "Recording (pid $PID) while afplay plays the clip…"
kill -USR2 "$PID"
sleep 2
afplay "$CLIP"
sleep 2
kill -USR2 "$PID"

query() { sqlite3 -readonly "$DB" "$1" 2>/dev/null || true; }
ID=""
for _ in $(seq 1 180); do
  ID="$(query "SELECT id FROM meetings WHERE source = 'live' AND created_at >= '$STARTED' ORDER BY created_at DESC LIMIT 1")"
  STAGE_NOW="$( [ -n "$ID" ] && query "SELECT stage FROM meetings WHERE id = '$ID'" || true)"
  case "$STAGE_NOW" in ready | failed) break ;; esac
  sleep 1
done

echo
echo "Clip:    $TEXT"
echo "Meeting: ${ID:-none} (${STAGE_NOW:-no stage})"
[ -n "$ID" ] && query "SELECT '  [' || COALESCE(speaker, '?') || '] ' || text FROM segments WHERE meeting_id = '$ID' AND kind = 'final' ORDER BY start_ms"
[ -n "$ID" ] && query "SELECT 'Failure: ' || failure_reason FROM meetings WHERE id = '$ID' AND failure_reason IS NOT NULL"
[ -n "$ID" ] && query "SELECT 'Summary failed: ' || summary_failure_reason FROM meetings WHERE id = '$ID' AND summary_failure_reason IS NOT NULL"
echo "Recorder and capture log ($STAGE/app.log):"
grep -E '^\[(recorder|capture)\]' "$STAGE/app.log" || true

