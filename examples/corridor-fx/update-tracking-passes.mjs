#!/usr/bin/env node
// Adds to the public tracking (`programmable-compliance/deployments/fx-corridor.json`, `demonstration_passes`) the entry of a pass REFUSED
// at the source, from its result file `live-result-*.json`. Replaces the small disposable scripts written by hand at
// each pass. Without --execute : prints the entry and the diff, writes nothing. Refuses to overwrite an existing key.
//
//   node examples/corridor-fx/update-tracking-passes.mjs <live-result.json> --name refused_stale_root_safe_2dvn \
//        --model refused_invalid_signature_source_safe_2dvn --reason "..." --note "..." \
//        --error PolicyRunRejected --selector transferFrom --policy zk.source.ZkSanctionsWrapperPolicy --contains "sanctions root is stale" \
//        [--remove-unplayed "stale root"] [--tracking <path of the fx-corridor.json>] [--execute]
//
// The hash of the refused transaction comes from the result file (`send-refuse` leg), never from a typing ; the parties and the
// shape come from the `--model`, an existing entry. After --execute : regenerate the public repository's MANIFEST and run
// `node scripts/ci/all.mjs --fast` and the verifier (see RUNBOOK).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HASH = /^0x[0-9a-f]{64}$/;

/** Pure logic. Returns { name, entry, tracking } ; throws an Error if the request is not safe. */
export function build(tracking, result, o) {
  const passes = tracking.demonstration_passes;
  if (!passes) throw new Error('demonstration_passes absent from the tracking');
  if (!o.name) throw new Error('--name missing');
  if (o.name in passes) throw new Error(`the key ${o.name} already exists : a pass is not overwritten`);
  const model = passes[o.model];
  if (!model || !Array.isArray(model.legs)) throw new Error(`--model ${o.model} unknown or without legs`);
  for (const c of ['reason', 'note', 'error', 'contains']) if (!o[c]) throw new Error(`--${c} missing`);
  if (result.no_funds_moved !== true) throw new Error('the result does not say no_funds_moved: true : this is not a clean refusal');
  const leg = (result.legs || []).find((j) => j.leg === 'send-refuse');
  if (!leg) throw new Error('no send-refuse leg in the result');
  if (leg.status !== 'reverted') throw new Error(`the send-refuse leg is ${leg.status}, not reverted`);
  if (!HASH.test(leg.tx || '')) throw new Error(`invalid hash in the result : ${leg.tx}`);
  const modelLeg = model.legs.find((l) => l.phase === 'expect_revert');
  if (!modelLeg) throw new Error('the model has no expect_revert leg');
  const entry = JSON.parse(JSON.stringify(model));
  entry.reason = o.reason;
  entry.note = o.note;
  entry.legs = [{
    ...modelLeg,
    tx: leg.tx,
    what: o.what || modelLeg.what,
    expected_revert: { error: o.error, ...(o.selector ? { selector: o.selector } : {}), ...(o.policy ? { policy: o.policy } : {}), contains: o.contains },
  }];
  const newTracking = JSON.parse(JSON.stringify(tracking));
  newTracking.demonstration_passes[o.name] = entry;
  if (o.removeUnplayed) {
    const before = newTracking.demonstration_passes.not_played || [];
    const after = before.filter((l) => !l.includes(o.removeUnplayed));
    if (after.length === before.length) throw new Error(`--remove-unplayed "${o.removeUnplayed}" matches no line of not_played`);
    newTracking.demonstration_passes.not_played = after;
  }
  return { name: o.name, entry, tracking: newTracking };
}

// The command-line flags (the usage above) and the keys the code reads.
const FLAGS = { name: 'name', model: 'model', reason: 'reason', note: 'note', error: 'error', selector: 'selector',
  policy: 'policy', contains: 'contains', what: 'what', 'remove-unplayed': 'removeUnplayed', tracking: 'tracking' };

/** Reads the command line; a flag outside the usage is refused, so a typo never falls back to the public tracker. */
export function options(argv) {
  const o = {}; const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--execute') o.execute = true;
    else if (a.startsWith('--')) {
      const k = Object.hasOwn(FLAGS, a.slice(2)) ? FLAGS[a.slice(2)] : undefined;
      if (!k) throw new Error(`unknown option : ${a}`);
      o[k] = argv[++i];
    } else rest.push(a);
  }
  o.file = rest[0];
  return o;
}

/** The public tracker of this repository, written in place unless --tracking names another file. */
export const DEFAULT_TRACKING = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'deployments', 'fx-corridor.json');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let o, path;
  try {
    o = options(process.argv.slice(2));
    path = o.tracking || DEFAULT_TRACKING;
    if (!o.file) throw new Error('result file missing');
    const tracking = JSON.parse(readFileSync(path, 'utf8'));
    const r = build(tracking, JSON.parse(readFileSync(o.file, 'utf8')), o);
    console.log(JSON.stringify({ [r.name]: r.entry }, null, 2));
    if (o.removeUnplayed) console.log(`not_played : line containing "${o.removeUnplayed}" removed`);
    if (!o.execute) { console.log('\n(without --execute : nothing is written)'); process.exit(0); }
    writeFileSync(path, JSON.stringify(r.tracking, null, 2) + '\n');
    console.log(`\nwritten : ${path}`);
  } catch (e) { console.error('refused : ' + e.message); process.exit(1); }
}
