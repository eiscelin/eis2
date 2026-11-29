#!/bin/sh
# The app gives every phone the same experience (see AGENTS.md). This fails when a
# change or a merged branch brings per-device branching back.
set -e
cd "$(dirname "$0")/.."

hits=$(grep -rn -E 'device-adaptive|media-adaptive|DeviceProfile|fb-perf-|fb-lite|deviceMemory|hardwareConcurrency|effectiveType|saveData' \
  --include='*.js' --include='*.css' --include='*.html' . \
  | grep -v 'tools/check-no-device-branches.sh' || true)

if [ -n "$hits" ]; then
  echo "Per-device branching found — the app must behave the same on every phone:" >&2
  echo "$hits" >&2
  exit 1
fi

echo "OK: one experience on every device"
