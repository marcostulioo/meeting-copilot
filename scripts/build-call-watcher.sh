#!/usr/bin/env bash
# Compiles the call detection helper (native/call-watcher/main.swift) to out/bin/call-watcher,
# which the app starts while "Offer to record calls" or "Stop when the call ends" is on.
# `npm run build`, `npm run dev` and `npm run package` run it; electron-builder copies the binary
# to Contents/Resources/bin (see electron-builder.yml).
#
# Needs swiftc (Xcode or the Command Line Tools: `xcode-select --install`). Without it the build
# goes on without the helper, and Settings says call detection is unavailable. Skips the compile
# when the binary is newer than the source.
set -euo pipefail
cd "$(dirname "$0")/.."

SOURCE=native/call-watcher/main.swift
OUTPUT=out/bin/call-watcher

if [ -x "$OUTPUT" ] && [ "$OUTPUT" -nt "$SOURCE" ]; then
  exit 0
fi
if ! command -v swiftc > /dev/null 2>&1; then
  echo "warning: swiftc not found, so call detection is left out of this build." >&2
  echo "         Install the Command Line Tools (xcode-select --install) and build again." >&2
  rm -f "$OUTPUT"
  exit 0
fi

mkdir -p "$(dirname "$OUTPUT")"
# The app's minimum macOS (electron-builder.yml), so the helper starts wherever the app does; on
# macOS older than 14.4 it reports that it can't watch and exits.
swiftc -O -target arm64-apple-macos14.2 "$SOURCE" -o "$OUTPUT"
echo "Built $OUTPUT"
