#!/usr/bin/env bash
# PROTOTYPE: downloads the models the benchmarks need into the shared app data folder.
# Skips files that already exist; downloads to .part then renames, so a partial file never looks complete.
set -euo pipefail
DIR="${MODELS_DIR:-$HOME/Library/Application Support/Meeting Copilot/models}"
mkdir -p "$DIR"
HF=https://huggingface.co/ggerganov/whisper.cpp/resolve/main
get() { # name url
  local out="$DIR/$1"
  if [ -f "$out" ]; then echo "skip $1 (exists)"; return; fi
  echo "downloading $1"
  local part="$out.part.$$"  # per-process name: another download may run concurrently
  curl -fL --retry 3 -o "$part" "$2"
  if [ -f "$out" ]; then rm -f "$part"; else mv "$part" "$out"; fi
}
get ggml-silero-v6.2.0.bin https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin
get ggml-large-v3-turbo.bin "$HF/ggml-large-v3-turbo.bin"
get ggml-small.bin "$HF/ggml-small.bin"
get ggml-large-v3-turbo-q5_0.bin "$HF/ggml-large-v3-turbo-q5_0.bin"
ls -la "$DIR"
