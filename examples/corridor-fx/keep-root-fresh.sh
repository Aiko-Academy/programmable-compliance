#!/bin/bash
# Keeps the SAN01 sanctions root fresh on Sepolia and Arbitrum Sepolia, so a live pass never meets a stale root (the
# policies refuse a root older than their maxRootAge, 7 days). For a scheduled (launchd) run, twice a day, on a machine
# on 24/7; installed by install-keeper.sh root. Owner's choice of 2026-11-08: the demo works all the time, the 7-day
# rule stays (the refusal-root-stale case still refuses on purpose).
#   keep-root-fresh.sh           publish the same root again, version current+1, once the youngest is MIN_AGE_H old
#   keep-root-fresh.sh --check   read only: age, version, and whether the publisher key is found by name
# The publisher key is read BY NAME (KEY_FROM=FILE:NAME, required, as republish-root.sh does), never printed. Never removes itself.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 2
ROOT=${ROOT:-0x0ff6db9c007a179f54161b2d55706ebdd0ac5f0fe968aea4cb458b1884ee6bc4}
KEY_FROM=${KEY_FROM:?KEY_FROM=FILE:NAME expected (the publisher key, read by name)}
MIN_AGE_H=${MIN_AGE_H:-72}
NODE=${NODE:-$(command -v node)}
LOG=${LOG:-$HOME/Library/Logs/pc-sanctions-root.log}
export ROOT KEY_FROM NODE LOG
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

state="$("$NODE" examples/corridor-fx/sanctions-roots.mjs guard --expected "$ROOT" 2>>"$LOG" | tail -1)"
read -r age version <<<"$(printf '%s' "$state" | "$NODE" -e '
let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
  try {
    const j = JSON.parse(s), t = Math.floor(Date.now() / 1000);
    console.log(t - Math.max(...j.read.map(r => Number(r.publishedAt))), Math.max(...j.read.map(r => Number(r.listVersion))));
  } catch { console.log("-1 -1"); }
});')"

if [ "${age:--1}" -lt 0 ]; then
  echo "== $(now) keep: guard unreadable, nothing published" >>"$LOG"
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  # the same reader as the publication (trust rule C, a private key as the value); only its verdict is printed
  key="$("$NODE" --input-type=module -e '
import { cleDepuis } from "./examples/corridor-fx/key-file.mjs";
try { cleDepuis(process.env.KEY_FROM); console.log("accepted"); } catch (e) { console.log(`refused (${e.message})`); }')"
  echo "root version $version, age $((age / 3600)) h (republish from ${MIN_AGE_H} h, stale at 168 h); publisher key $key"
  exit 0
fi

if [ "$age" -ge $((MIN_AGE_H * 3600)) ]; then
  echo "== $(now) keep: root version $version is $((age / 3600)) h old, publishing version $((version + 1))" >>"$LOG"
  env -u LAUNCHD_LABEL bash examples/corridor-fx/republish-root.sh $((version + 1))
  exit $?
fi
echo "== $(now) keep: root version $version is $((age / 3600)) h old, fresh" >>"$LOG"
exit 0
