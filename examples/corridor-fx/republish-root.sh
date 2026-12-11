#!/bin/bash
# Publishes the SAN01 sanctions root again, version N, on Sepolia and Arbitrum Sepolia, for a scheduled (launchd) run.
#   republish-root.sh <version>
# The root stays the one of the snapshot lists/demo-sanctions-v1.json (7 entries, 2026-10-18), checked by the guard
# (--expected). The runner simulates each chain first and sends nothing where the version is already reached, so a
# rerun after success is harmless. The publisher key is read BY NAME (KEY_FROM=FILE:NAME, required), never printed.
# Writes to $LOG and, on success, removes its own launchd agent when LAUNCHD_LABEL is set.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 2
VERSION=${1:?version expected}
ROOT=${ROOT:-0x0ff6db9c007a179f54161b2d55706ebdd0ac5f0fe968aea4cb458b1884ee6bc4}
KEY_FROM=${KEY_FROM:?KEY_FROM=FILE:NAME expected (the publisher key, read by name)}
NODE=${NODE:-$(command -v node)}
LOG=${LOG:-$HOME/Library/Logs/pc-sanctions-root.log}

{
  echo "== $(date -u +%Y-%m-%dT%H:%M:%SZ) publish SAN01 root, version $VERSION"
  "$NODE" examples/corridor-fx/sanctions-roots.mjs publish --root "$ROOT" --version "$VERSION" --key-from "$KEY_FROM"
  rc=$?
  "$NODE" examples/corridor-fx/sanctions-roots.mjs guard --expected "$ROOT"
  guard=$?
  echo "== $(date -u +%Y-%m-%dT%H:%M:%SZ) publish exit $rc, guard exit $guard"
} >>"$LOG" 2>&1

if [ "${rc:-1}" -eq 0 ] && [ "${guard:-1}" -eq 0 ]; then
  osascript -e "display notification \"SAN01 root version $VERSION published, guard OK\" with title \"Programmable Compliance demo\"" 2>/dev/null
  if [ -n "${LAUNCHD_LABEL:-}" ]; then
    rm -f "$HOME/Library/LaunchAgents/$LAUNCHD_LABEL.plist"
    launchctl bootout "gui/$(id -u)/$LAUNCHD_LABEL" 2>/dev/null
  fi
  exit 0
fi
osascript -e "display notification \"SAN01 root version $VERSION: publication or guard failed, see $LOG\" with title \"Programmable Compliance demo\"" 2>/dev/null
exit 1
