#!/usr/bin/env bash
# Builds the app and launches it through LaunchServices (`open`), so Electron is its own
# "responsible process" for macOS privacy permissions (TCC) and asks for Microphone and System
# Audio Recording itself. Launched any other way from a terminal, Electron is the terminal's
# child and macOS checks the terminal's permissions instead; Ghostty and Terminal.app can't hold
# System Audio Recording at all (no NSAudioCaptureUsageDescription), so system audio would
# arrive as silence there.
#
# The built app runs from a copy outside ~/Desktop: launched through LaunchServices, Electron
# reading files under ~/Desktop (or ~/Documents, ~/Downloads) blocks on a "Files and Folders"
# prompt. The copy holds out/, package.json, the tray icons and the one runtime dependency.
#
# macOS ties the Microphone and System Audio Recording grants of this ad-hoc signed Electron.app
# to its path, so a second checkout (a git worktree) asks again. MEETING_COPILOT_ELECTRON_APP
# points at an Electron.app that already holds the grants, e.g. the main checkout's.
#
# Usage: npm run start:mac            (Ctrl-C quits the app; MEETING_COPILOT_STAGE moves the copy)
#        SKIP_BUILD=1 npm run start:mac
set -euo pipefail
cd "$(dirname "$0")/.."

[ -n "${SKIP_BUILD:-}" ] || npm run build
STAGE="${MEETING_COPILOT_STAGE:-${TMPDIR:-/tmp}/meeting-copilot-app}"
mkdir -p "$STAGE/node_modules"
rsync -a --delete out package.json resources "$STAGE/"
rsync -a --delete node_modules/sherpa-onnx-node node_modules/sherpa-onnx-darwin-arm64 \
  node_modules/onnxruntime-node node_modules/onnxruntime-common "$STAGE/node_modules/"

# `open` starts the app from / with LaunchServices' environment: pass .env along explicitly,
# then the app's variables set in this shell, which win as they do with `npm run dev`.
ENV_ARGS=()
if [ -f .env ]; then
  while IFS= read -r line; do
    [[ "$line" =~ ^[A-Z_][A-Z0-9_]*=.+$ ]] && ENV_ARGS+=(--env "$line")
  done < .env
fi
for name in MEETING_COPILOT_DATA_DIR MEETING_COPILOT_WHISPER_MODEL WHISPER_SERVER_PATH OPENROUTER_API_KEY; do
  [ -n "${!name:-}" ] && ENV_ARGS+=(--env "$name=${!name}")
done

LOG="$STAGE/app.log"
: > "$LOG"
echo "Starting Meeting Copilot from $STAGE (log: $LOG)"
tail -n +1 -f "$LOG" &
TAIL=$!
trap 'kill $TAIL 2>/dev/null; pkill -f "MacOS/Electron $STAGE" 2>/dev/null || true' INT TERM
open -n -W --stdout "$LOG" --stderr "$LOG" ${ENV_ARGS[@]+"${ENV_ARGS[@]}"} \
  "${MEETING_COPILOT_ELECTRON_APP:-node_modules/electron/dist/Electron.app}" --args "$STAGE" || true
kill $TAIL 2>/dev/null || true
