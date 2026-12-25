#!/usr/bin/env bash
# PROTOTYPE (ticket 30). Automated run: builds the binaries, starts callwatch, drives the mic with
# michold (plain, voice processing, pause/resume, two overlapping processes, already-open at start)
# and, with CHROME=1 / BRAVE=1, a getUserMedia page in a throwaway browser profile. Writes out/auto-*/.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p out
swiftc -O src/callwatch.swift -o out/callwatch
swiftc -O src/michold.swift -o out/michold
OUT="out/auto-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$OUT"
PROFILE_DIR="${TMPDIR:-/tmp}/callwatch-proto"

# 1. A process already capturing before the watcher starts must show up in "ready".
./out/michold --on 4 > "$OUT/truth-prestart.jsonl" &
sleep 1.5
exec 3> >(./out/callwatch > "$OUT/watch.jsonl")   # stdin of callwatch = fd 3; closing it ends the helper
sleep 3.5

# 2. Plain AVAudioEngine, voice processing (what call apps use), pause/resume.
./out/michold --cycles 5 --on 3 --off 2 > "$OUT/truth-plain.jsonl"
./out/michold --cycles 3 --on 3 --off 2 --vp > "$OUT/truth-vp.jsonl"
./out/michold --cycles 1 --on 4 --pause-mid > "$OUT/truth-pause.jsonl"
# 3. Two processes overlapping: the first stop must not clear the second.
./out/michold --on 6 > "$OUT/truth-overlap-a.jsonl" &
sleep 2; ./out/michold --on 2 > "$OUT/truth-overlap-b.jsonl"; wait

browser() { # $1 app name, $2 src tag
  python3 -I scripts/serve.py 8765 "$PWD/$OUT/truth-$2.jsonl" & local sp=$!
  open -n -a "$1" --args --user-data-dir="$PROFILE_DIR-$2" --no-first-run --no-default-browser-check \
    --use-fake-ui-for-media-stream "http://127.0.0.1:8765/mic.html?cycles=5&on=3&off=2&src=$2&wait=3"
  for _ in $(seq 1 60); do grep -qs '"done"\|"error"' "$OUT/truth-$2.jsonl" && break; sleep 1; done
  pkill -f "user-data-dir=$PROFILE_DIR-$2" || true
  kill "$sp"; sleep 2
}
[[ "${CHROME:-0}" == 1 ]] && browser "Google Chrome" chrome
[[ "${BRAVE:-0}" == 1 ]] && browser "Brave Browser" brave

sleep 1
exec 3>&-   # parent "dies": helper must print bye and exit
sleep 1
echo "== $OUT"
truth=(); for f in "$OUT"/truth-*.jsonl; do [[ "$f" == *prestart* ]] || truth+=("$f"); done
python3 -I scripts/analyze.py "$OUT/watch.jsonl" "${truth[@]}" | tee "$OUT/summary.txt"
head -1 "$OUT/watch.jsonl" | tee -a "$OUT/summary.txt"
tail -1 "$OUT/watch.jsonl" | tee -a "$OUT/summary.txt"
