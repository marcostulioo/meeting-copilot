#!/usr/bin/env bash
# PROTOTYPE: generates the pt-BR test clip (with English tech terms) using macOS `say`, then 16 kHz mono WAV via `afconvert`.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p out
VOICE="${VOICE:-Luciana}"
say -v "$VOICE" -o out/clip-ptbr.aiff -f fixtures/clip-ptbr.txt
afconvert -f WAVE -d LEI16@16000 -c 1 out/clip-ptbr.aiff out/clip-ptbr.wav
afinfo out/clip-ptbr.wav | grep -E 'duration|Data format'
