#!/usr/bin/env node
// Guard of the public tracker deployments/fx-corridor.json, OFFLINE. Refuses:
//
//   1. a pass with no known outcome (settled, refused, returned) or with no leg;
//   2. a leg whose chain is not one of the two chains of the corridor, or whose transaction hash is not
//      0x followed by 64 lowercase hexadecimal digits (66 characters);
//   3. an `expect_revert` leg without `expected_revert` (error and contains required; selector and policy non-empty when present);
//   4. a `refused` pass with no `expect_revert` leg: a refusal that does not name its cause is no witness;
//   5. an address written in the RUNBOOK or the README that is in no tracker under deployments/ (an address
//      is never completed from memory);
//   6. a refusal WITHOUT transaction (list `vlei_refusals_without_transaction`) that would carry a leg, a
//      transaction hash, an outcome other than `refused`, `transaction_emitted` other than false, or neither
//      reason nor read-only witness: what emitted nothing does not present itself as a transaction;
//   7. a `counterparty_check` where a party lacks its LEI presented and expected, its role, its verification time,
//      or whose `relied_upon` transaction is no leg of the pass on the same chain.
//   8. Nothing lost. For the two trackers and the pin file (FILES_KEPT), an address (0x and 40 hex digits) or a hash
//      (0x and 64 hex digits) of `git show HEAD:<path>` that the working copy no longer holds, compared
//      case-insensitively; a file of HEAD absent from the working copy; a predecessor of the pin that changed. A value
//      may move under another key. A file absent at HEAD loses nothing. No git HEAD at the root is a refusal.
//
// Usage : node scripts/ci/check-traceur.mjs [root]   (root = exposure repository, the current folder by default)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHAINS = new Set([11155111, 421614]);
export const ISSUES = new Set(['settled', 'refused', 'returned']);
const HASH = /^0x[0-9a-f]{64}$/;
const ADDRESS = /0x[0-9a-fA-F]{40}\b/g;
const REVERT_REQUIRED_FIELDS = ['error', 'contains']; // required; `selector` and `policy` are optional for the verifier
const REVERT_OPTIONAL_FIELDS = ['selector', 'policy']; // but never empty when present
export const REFUSAL_WITHOUT_TX = 'vlei_refusals_without_transaction';
const HASH_IN_TEXT = /0x[0-9a-fA-F]{64}(?![0-9a-fA-F])/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const nonEmpty = (v) => typeof v === 'string' && v !== '';

/** Refusal without transaction: off-chain facts or read-only reads, never a leg nor a hash. */
function checkRefusalWithoutTx(list, passNames) {
  const refusals = [];
  if (!Array.isArray(list)) return [`${REFUSAL_WITHOUT_TX} : a list is expected`];
  const seen = new Set();
  list.forEach((r, i) => {
    const where = `${REFUSAL_WITHOUT_TX}[${i}]${r && nonEmpty(r.name) ? ` (${r.name})` : ''}`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) { refusals.push(`${where} : object expected`); return; }
    if (!nonEmpty(r.name)) refusals.push(`${where} : name absent or empty`);
    else if (seen.has(r.name) || passNames.has(r.name)) refusals.push(`${where} : duplicate name`);
    seen.add(r.name);
    if (r.outcome !== 'refused') refusals.push(`${where} : outcome ${JSON.stringify(r.outcome)}, only refused is admitted`);
    if (r.transaction_emitted !== false) refusals.push(`${where} : transaction_emitted must be false`);
    if ('legs' in r || 'tx' in r) refusals.push(`${where} : a refusal without transaction carries neither leg nor tx`);
    if (HASH_IN_TEXT.test(JSON.stringify(r))) refusals.push(`${where} : carries a 32-byte hash while no transaction was emitted`);
    if (!nonEmpty(r.reason)) refusals.push(`${where} : reason absent or empty`);
    if (!Array.isArray(r.read_only_evidence) || r.read_only_evidence.length === 0 || !r.read_only_evidence.every(nonEmpty))
      refusals.push(`${where} : read_only_evidence absent, empty or non-textual`);
  });
  return refusals;
}

/** Counterparty check of a pass: LEI presented and expected, role, time, and the relied_upon transaction is a
 *  leg of the pass on the same chain. */
function checkCounterparty(name, p) {
  const refusals = [];
  const cc = p.counterparty_check;
  if (cc === undefined) return refusals;
  if (!cc || typeof cc !== 'object') return [`${name} : counterparty_check must be an object`];
  const sides = ['payer', 'beneficiary'].filter((c) => c in cc);
  if (sides.length === 0) refusals.push(`${name} : counterparty_check with neither payer nor beneficiary`);
  for (const c of sides) {
    const x = cc[c], where = `${name} counterparty_check.${c}`;
    for (const k of ['wallet', 'lei_presented', 'lei_expected']) if (!nonEmpty(x?.[k])) refusals.push(`${where} : ${k} absent or empty`);
    if (!Number.isInteger(x?.role)) refusals.push(`${where} : integer role expected (the role code in the event)`);
    if (!nonEmpty(x?.verifiedAt) || !ISO.test(x.verifiedAt)) refusals.push(`${where} : verifiedAt absent or outside the ISO 8601 UTC format`);
    const ru = x?.relied_upon;
    if (!ru || !CHAINS.has(ru.chainId) || typeof ru.tx !== 'string' || !HASH.test(ru.tx)) refusals.push(`${where} : relied_upon with no corridor chain nor valid hash`);
    else if (!(p.legs || []).some((l) => l.chainId === ru.chainId && l.tx === ru.tx)) refusals.push(`${where} : relied_upon.tx is no leg of the pass on chain ${ru.chainId}`);
    if (ru && !nonEmpty(ru.policy)) refusals.push(`${where} : relied_upon.policy absent or empty`);
  }
  return refusals;
}

/** Pure logic: `tracker` = the loaded JSON. Returns the list of refusals (empty = compliant). */
export function checkPasses(tracker) {
  const refusals = [];
  const passes = tracker.demonstration_passes;
  if (!passes || typeof passes !== 'object') return ['demonstration_passes absent'];
  if (REFUSAL_WITHOUT_TX in passes) refusals.push(...checkRefusalWithoutTx(passes[REFUSAL_WITHOUT_TX], new Set(Object.keys(passes))));
  for (const [name, p] of Object.entries(passes)) {
    if (name === REFUSAL_WITHOUT_TX) continue;
    if (!p || typeof p !== 'object' || Array.isArray(p) || !('legs' in p || 'outcome' in p)) continue; // note, not_played
    if (!ISSUES.has(p.outcome)) refusals.push(`${name} : unknown outcome (${JSON.stringify(p.outcome)})`);
    if (!Array.isArray(p.legs) || p.legs.length === 0) { refusals.push(`${name} : no leg`); continue; }
    let reverts = 0;
    p.legs.forEach((l, i) => {
      const where = `${name} leg ${i} (${l.phase})`;
      if (!CHAINS.has(l.chainId)) refusals.push(`${where} : chain ${l.chainId} outside the corridor`);
      if (typeof l.tx !== 'string' || !HASH.test(l.tx)) refusals.push(`${where} : invalid transaction hash (${String(l.tx).slice(0, 18)})`);
      if (l.phase === 'expect_revert') {
        reverts++;
        const e = l.expected_revert;
        if (!e || typeof e !== 'object') refusals.push(`${where} : expected_revert absent`);
        else {
          for (const c of REVERT_REQUIRED_FIELDS) if (typeof e[c] !== 'string' || e[c] === '') refusals.push(`${where} : expected_revert.${c} absent or empty`);
          for (const c of REVERT_OPTIONAL_FIELDS) if (c in e && (typeof e[c] !== 'string' || e[c] === '')) refusals.push(`${where} : expected_revert.${c} present but empty`);
        }
      }
    });
    if (p.outcome === 'refused' && reverts === 0) refusals.push(`${name} : refusal with no expect_revert leg`);
    refusals.push(...checkCounterparty(name, p));
  }
  return refusals;
}

/** Addresses (in lower case) read from a text. */
export function addressesFromText(text) {
  return new Set((text.match(ADDRESS) || []).map((a) => a.toLowerCase()));
}

/** Addresses cited in `texts` that are in none of the `trackers` (JSON texts). */
export function unknownAddresses(texts, trackers) {
  const known = new Set();
  for (const t of trackers) for (const a of addressesFromText(t)) known.add(a);
  const unknown = [];
  for (const [name, t] of Object.entries(texts)) for (const a of addressesFromText(t)) if (!known.has(a)) unknown.push(`${name} : ${a}`);
  return unknown;
}

// Rule 8: the files whose addresses and hashes are never lost, relative to the root.
export const FILES_KEPT = ['deployments/fx-corridor.json', 'test-layerzero/deployments-leg/fx-corridor.json', 'test-layerzero/deployments-leg/redeploy-neutral-tag.json'];
const PIN_FILE = FILES_KEPT[2];
const VALUE = /0x(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{40})(?![0-9a-fA-F])/g;

/** Rule 8: the addresses and hashes of `before` (text) that `after` (text) no longer holds, in lower case. */
export function lostValues(before, after) {
  const kept = new Set((after.match(VALUE) || []).map((v) => v.toLowerCase()));
  return [...new Set((before.match(VALUE) || []).map((v) => v.toLowerCase()))].filter((v) => !kept.has(v));
}

/** Rule 8: the predecessors of the pin `before` (JSON) that `after` (JSON) changed or removed; a change of case is none. */
export function changedPredecessors(before, after) {
  const changed = [];
  for (const [chain, names] of Object.entries(before?.predecessor ?? {})) {
    for (const [name, v] of Object.entries(names ?? {})) {
      const w = after?.predecessor?.[chain]?.[name];
      if (typeof w !== 'string' || w.toLowerCase() !== String(v).toLowerCase()) changed.push(`predecessor ${chain} ${name} was ${v}, now ${w ?? 'absent'}`);
    }
  }
  return changed;
}

/** Rule 8 on the root's working copy against its git HEAD: the refusals, and the number of files compared. */
function nothingLost(root) {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete env[k];
  const git = (...a) => spawnSync('git', ['-C', root, ...a], { encoding: 'utf8', env, maxBuffer: 256 * 1024 * 1024 });
  if (git('rev-parse', '--verify', '--quiet', 'HEAD^{commit}').status !== 0) return { refusals: [`rule 8, nothing lost: ${root} has no git HEAD to compare with`], compared: 0 };
  const refusals = [];
  let compared = 0;
  for (const f of FILES_KEPT) {
    const listed = git('ls-tree', '--name-only', 'HEAD', '--', f);
    if (listed.status !== 0) { refusals.push(`rule 8, nothing lost: ${f}: git ls-tree HEAD failed`); continue; }
    if (listed.stdout.trim() === '') continue; // absent at HEAD: nothing to lose yet
    const head = git('show', `HEAD:./${f}`);
    if (head.status !== 0) { refusals.push(`rule 8, nothing lost: ${f}: git show HEAD failed`); continue; }
    if (!existsSync(join(root, f))) { refusals.push(`rule 8, nothing lost: ${f} is in HEAD and absent from the working copy`); continue; }
    const work = readFileSync(join(root, f), 'utf8');
    compared++;
    for (const v of lostValues(head.stdout, work)) refusals.push(`rule 8, nothing lost: ${f}: ${v} is in HEAD and absent from the working copy`);
    if (f === PIN_FILE) {
      let before, after;
      try { before = JSON.parse(head.stdout); after = JSON.parse(work); } catch { refusals.push(`rule 8, nothing lost: ${f} is not JSON`); continue; }
      for (const m of changedPredecessors(before, after)) refusals.push(`rule 8, nothing lost: ${f}: ${m}; a predecessor never changes`);
    }
  }
  return { refusals, compared };
}

function main() {
  const root = process.argv[2] || process.cwd();
  const tracker = JSON.parse(readFileSync(join(root, 'deployments', 'fx-corridor.json'), 'utf8'));
  const refusals = checkPasses(tracker);
  const folder = join(root, 'deployments');
  const trackers = readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => readFileSync(join(folder, f), 'utf8'));
  const texts = {};
  for (const f of ['RUNBOOK.md', 'README.md']) if (existsSync(join(root, f))) texts[f] = readFileSync(join(root, f), 'utf8');
  refusals.push(...unknownAddresses(texts, trackers).map((m) => `address outside tracker, ${m}`));
  const rule8 = nothingLost(root);
  refusals.push(...rule8.refusals);
  console.log(`rule 8, nothing lost: ${rule8.compared} of ${FILES_KEPT.length} files compared with HEAD (a file absent at HEAD has nothing to lose)`);
  for (const m of refusals) console.error('  REFUSED: ' + m);
  const n = Object.values(tracker.demonstration_passes || {}).filter((p) => p && p.legs).length;
  const withoutTx = (tracker.demonstration_passes || {})[REFUSAL_WITHOUT_TX];
  const m = Array.isArray(withoutTx) ? withoutTx.length : 0;
  console.log(refusals.length ? `check-traceur : ${refusals.length} refusals` : `check-traceur : ${n} passes, ${m} pass refusals without transaction ; no refusal`);
  process.exit(refusals.length ? 1 : 0);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
