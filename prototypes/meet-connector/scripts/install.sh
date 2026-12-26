#!/bin/bash
# PROTOTYPE: registers the native messaging host for Chrome and Brave, so the extension
# (fixed ID eejddfneekeapbnanmlbcfkpolcnmgeb, from the "key" in extension/manifest.json) can reach it.
# Undo with: scripts/install.sh --uninstall
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
NAME=io.github.marcostulioo.meetingcopilot.meet
DIRS=(
  "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"
)
if [[ "${1:-}" == "--uninstall" ]]; then
  for dir in "${DIRS[@]}"; do rm -f "$dir/$NAME.json"; done
  echo "Native host removed. Remove the extension in chrome://extensions."
  exit 0
fi
NODE="$(command -v node)"
# Chrome starts the host with a bare PATH, so the wrapper names node by its full path.
cat > "$HERE/host/run-host.sh" <<WRAP
#!/bin/bash
exec "$NODE" "$HERE/host/meet-connector-host.mjs"
WRAP
chmod +x "$HERE/host/run-host.sh"
for dir in "${DIRS[@]}"; do
  [[ -d "$(dirname "$dir")" ]] || continue
  mkdir -p "$dir"
  cat > "$dir/$NAME.json" <<JSON
{
  "name": "$NAME",
  "description": "Meeting Copilot Meet connector (PROTOTYPE)",
  "path": "$HERE/host/run-host.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://eejddfneekeapbnanmlbcfkpolcnmgeb/"]
}
JSON
  echo "Registered in $dir"
done
echo
echo "Now load the extension: chrome://extensions → Developer mode → Load unpacked → $HERE/extension"
echo "Its ID must be eejddfneekeapbnanmlbcfkpolcnmgeb."
