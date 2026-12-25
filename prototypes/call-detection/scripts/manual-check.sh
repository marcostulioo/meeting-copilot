#!/usr/bin/env bash
# PROTOTYPE (ticket 30). Manual check with real call apps (~10 min). Run from any terminal:
#   prototypes/call-detection/scripts/manual-check.sh
# For each app it asks you to join, mute, unmute and leave, and marks the moment you press Enter.
# callwatch needs no permission. Skip any app you don't have with "s". At the end it prints a
# timeline per step; paste out/manual-*/timeline.txt into ticket 30.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p out
swiftc -O src/callwatch.swift -o out/callwatch
OUT="out/manual-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$OUT"
exec 3> >(./out/callwatch > "$OUT/watch.jsonl")
ms() { python3 -I -c 'import time; print(int(time.time() * 1000))'; }
mark() { printf '{"event":"mark","step":"%s","what":"%s","t":%s}\n' "$1" "$2" "$(ms)" >> "$OUT/marks.jsonl"; }

step() { # $1 step id, $2 instructions, rest: moments to mark
  local id=$1 text=$2; shift 2
  echo; echo "== $id: $text"
  read -r -p "   Enter to start this step, s to skip: " ans
  [[ "$ans" == s ]] && { mark "$id" skipped; return; }
  for what in "$@"; do
    read -r -p "   Press Enter right when you $what " _
    mark "$id" "$what"
  done
}

CALL=("joined the call (mic on)" "muted the mic (wait ~10 s after)" "unmuted" "left the call (wait ~10 s after)")
step zoom "Zoom app: join the test meeting at https://zoom.us/test" "${CALL[@]}"
step meet-chrome "Google Meet in Chrome: open https://meet.new and join" "${CALL[@]}"
step meet-safari "Google Meet in Safari: open https://meet.new and join" "${CALL[@]}"
step teams "Microsoft Teams (app, or teams.live.com in a browser): start a Meet now call" "${CALL[@]}"
step slack "Slack: start a huddle in your own DM" "${CALL[@]}"
step facetime "FaceTime: Create Link, then join it yourself" "${CALL[@]}"
step voice-memos "Voice Memos (not a call: false-positive check): record ~5 s" "started recording" "stopped recording (wait ~5 s after)"
step dictation "Dictation (not a call): in any text field press the Dictation key, talk ~5 s" "started dictating" "stopped dictating (wait ~5 s after)"
step idle "Nothing: leave the Mac idle for ~20 s with no audio app" "start waiting" "finished waiting"

exec 3>&-
sleep 1
python3 -I scripts/timeline.py "$OUT/watch.jsonl" "$OUT/marks.jsonl" | tee "$OUT/timeline.txt"
echo; echo "Saved: $OUT/timeline.txt"
