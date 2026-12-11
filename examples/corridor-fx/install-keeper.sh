#!/bin/bash
# Installs one of the two demonstration keepers as a launchd agent of the current user; idempotent (reinstall replaces).
#   KEY_FROM=FILE:NAME install-keeper.sh root   keep-root-fresh.sh at 06:10 and 18:10 (a machine on 24/7); KEY_FROM
#                                               names the file and the variable of the publisher key (required)
#   install-keeper.sh bindings                  renew-bindings.sh daily at 08:40 and at load (the machine that holds
#                                               the vLEI keystore and plays the passes); ENV_FILE passed on when set
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${1:-}" in
  root) label=com.aiko.pc-sanctions-root-keep; script="$here/keep-root-fresh.sh"
        log="$HOME/Library/Logs/pc-sanctions-root.log"; hours="6:10 18:10"; atload=false
        extra="KEY_FROM=${KEY_FROM:?KEY_FROM=FILE:NAME expected: the file and the variable of the publisher key}" ;;
  bindings) label=com.aiko.pc-vlei-bindings-keep; script="$here/renew-bindings.sh"
        log="$HOME/Library/Logs/pc-vlei-bindings.log"; hours="8:40"; atload=true
        extra="${ENV_FILE:+ENV_FILE=$ENV_FILE}" ;;
  *) echo "usage: install-keeper.sh root|bindings" >&2; exit 2 ;;
esac
node="${NODE:-$(command -v node || true)}"
[ -x "$node" ] || { echo "node not found: set NODE" >&2; exit 2; }
plist="$HOME/Library/LaunchAgents/$label.plist"
python3 -I - "$plist" "$label" "$script" "$log" "$node" "$hours" "$atload" "$extra" <<'PY'
import plistlib, sys, os
plist, label, script, log, node, hours, atload, extra = sys.argv[1:]
slots = [{"Hour": int(h), "Minute": int(m)} for h, m in (x.split(":") for x in hours.split())]
d = {"Label": label, "ProgramArguments": ["/bin/bash", script], "StartCalendarInterval": slots,
     "RunAtLoad": atload == "true", "StandardOutPath": log, "StandardErrorPath": log,
     "EnvironmentVariables": {"NODE": node, "LOG": log,
                              "PATH": os.path.dirname(node) + ":/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin"}}
if extra:  # NAME=value: a file and a variable name, never a key
    k, _, v = extra.partition("=")
    d["EnvironmentVariables"][k] = v
with open(plist, "wb") as f:
    plistlib.dump(d, f)
PY
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
launchctl print "gui/$(id -u)/$label" | grep -E '^\s*(state|program|path) =' | head -3
echo "installed $label ($hours$( [ "$atload" = true ] && echo ', at load'))"
