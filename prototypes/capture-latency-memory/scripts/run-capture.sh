#!/usr/bin/env bash
# PROTOTYPE: runs the capture check for DURATION seconds while `afplay` plays the test clip as system audio.
# Usage: npm run capture [-- --video=frame|screen|none]   (DURATION=20 by default)
#   LAUNCH=terminal (default): Electron is a child of the terminal, so macOS attributes System Audio Recording to the terminal app.
#   LAUNCH=open: Electron.app is launched through LaunchServices, so it is its own responsible process
#                (its Info.plist already declares NSAudioCaptureUsageDescription) and asks for the permission itself.
set -euo pipefail
cd "$(dirname "$0")/.."
DURATION="${DURATION:-20}"
[ -f out/clip-ptbr.aiff ] || bash scripts/make-clip.sh
OUT="out/capture-$(date +%s)"
( sleep 3; afplay -t $((DURATION - 5)) out/clip-ptbr.aiff ) &
PLAYER=$!
if [ "${LAUNCH:-terminal}" = open ]; then
  # Launched via LaunchServices, Electron reading files under ~/Desktop blocks on a "Files and Folders" TCC prompt,
  # so run a copy of the app from a temp dir and copy the results back.
  TMP="$(mktemp -d)"
  cp -R package.json electron "$TMP/"
  open -n -W --stdout "$TMP/stdout.log" --stderr "$TMP/stderr.log" node_modules/electron/dist/Electron.app \
    --args "$TMP" --capture --duration="$DURATION" --out="$TMP/out" "$@" || true
  mkdir -p "$OUT" && cp -R "$TMP"/out/. "$TMP"/*.log "$OUT"/ 2>/dev/null || true
  cat "$OUT/stdout.log"
else
  npx electron . --capture --duration="$DURATION" --out="$OUT" "$@" || true
fi
kill "$PLAYER" 2>/dev/null || true
echo "report: $OUT/report.json"
