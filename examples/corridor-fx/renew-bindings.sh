#!/bin/bash
# Renews the vLEI wallet bindings that the live pass presents, when fewer than RENEW_DAYS days remain (default 10; a
# binding lasts 30). Runs on the machine that holds the vLEI keystore (vlei/.etat, ignored by git) and plays the
# passes. For a scheduled (launchd) run, daily and at load; installed by install-keeper.sh bindings.
# Owner's choice of 2026-11-08: the demo works all the time, the 30-day rule stays.
#   renew-bindings.sh            renew what is due, commit the renewed files by explicit path (no push); refuses when
#                                anything else is staged
#   renew-bindings.sh --check    read only: the key file and state rules below, then the days left per binding
#   renew-bindings.sh --force    renew all three now
# EVM keys are read BY NAME from ENV_FILE (default: .env.local at the repository root) through `attester.mjs bind
# --key-from`, never printed. ENV_FILE must be a regular file of this user, mode 600, not a link, and ignored by git when
# it lies inside this tree; vlei/.etat a directory of this user, mode 700, not a link, ignored by git. A refusal exits 2,
# is logged and notified; in every mode, --check included.
# fi-fr-ancien-revoque is not renewed: its OOR is revoked, refusal-vlei refuses it either way.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 2
ENV_FILE=${ENV_FILE:-$(pwd)/.env.local}
RENEW_DAYS=${RENEW_DAYS:-10}
NODE=${NODE:-$(command -v node)}
LOG=${LOG:-$HOME/Library/Logs/pc-vlei-bindings.log}
MODE=${1:-}
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
notify() { osascript -e 'display notification "vLEI binding renewal failed, see its log" with title "Programmable Compliance demo"' 2>/dev/null; }
refuse() { echo "== $(now) refused: $1" >>"$LOG"; echo "renew-bindings: refused: $1" >&2; notify; exit 2; }
if stat -c %u / >/dev/null 2>&1; then owner_of() { stat -c %u "$1"; }; mode_of() { stat -c %a "$1"; }
else owner_of() { stat -f %u "$1"; }; mode_of() { stat -f %Lp "$1"; }; fi

# Trust rule C, in every mode
[ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ] || refuse "ENV_FILE is not a regular file"
[ "$(owner_of "$ENV_FILE")" = "$(id -u)" ] && [ "$(mode_of "$ENV_FILE")" = 600 ] \
  || refuse "ENV_FILE is not this user's with mode 600"
case "$(cd "$(dirname "$ENV_FILE")" && pwd -P)/" in
  "$(pwd -P)"/*) git check-ignore -q -- "$ENV_FILE" || refuse "ENV_FILE lies in this tree and is not ignored by git" ;;
esac
[ -d vlei/.etat ] && [ ! -L vlei/.etat ] || refuse "vlei/.etat is not a directory"
[ "$(owner_of vlei/.etat)" = "$(id -u)" ] && [ "$(mode_of vlei/.etat)" = 700 ] \
  || refuse "vlei/.etat is not this user's with mode 700"
git check-ignore -q -- vlei/.etat || refuse "vlei/.etat is not ignored by git"
# the keeper commits only its own files: anything staged by someone else stops it before it renews a binding
if [ "$MODE" != "--check" ] && ! git diff --cached --quiet; then refuse "files are already staged, nothing renewed"; fi

renewed=()
rc=0
for spec in fi-fr-payeur:11155111:BANK_FR_PRIVATE_KEY fi-fr-agent-mandate:11155111:BANK_FR_PRIVATE_KEY \
            fi-sg1-beneficiaire:421614:BANK_SG1_PRIVATE_KEY; do
  IFS=: read -r party chain key <<<"$spec"
  f="vlei/sorties/liaisons/$party-$chain.json"
  left="$("$NODE" -e '
const l = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
console.log(Math.floor((Number(l.statement.validUntil) - Date.now() / 1000) / 86400));' "$f" 2>>"$LOG" || echo -1)"
  if [ "$MODE" = "--check" ]; then
    echo "$party $chain: $left days left"
    continue
  fi
  if [ "$MODE" = "--force" ] || [ "$left" -lt "$RENEW_DAYS" ]; then
    if "$NODE" vlei/attester/attester.mjs bind --party "$party" --chain "$chain" --key-from "$ENV_FILE:$key" >>"$LOG" 2>&1; then
      renewed+=("$f")
      echo "== $(now) $party $chain renewed (had $left days)" >>"$LOG"
    else
      rc=1
      echo "== $(now) $party $chain renewal FAILED (has $left days), see above" >>"$LOG"
    fi
  else
    echo "== $(now) $party $chain: $left days left" >>"$LOG"
  fi
done

if [ "${#renewed[@]}" -gt 0 ]; then
  # only the renewed bindings: anything else already staged stops the commit (it would not be this keeper's)
  others="$(git diff --cached --name-only | grep -v -x -F -f <(printf '%s\n' "${renewed[@]}") || true)"
  [ -z "$others" ] || refuse "other files are staged, nothing committed"
  git commit -q -F - -- "${renewed[@]}" >>"$LOG" 2>&1 <<'MSG' || rc=1
chore(vlei): wallet bindings renewed by renew-bindings.sh (30 days)
MSG
fi
if [ "$rc" -ne 0 ]; then notify; fi
exit "$rc"
