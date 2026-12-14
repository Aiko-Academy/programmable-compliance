// SPDX-License-Identifier: AGPL-3.0
// Each guard rule is proved on a FALSE input: node --test scripts/ci/check-traceur.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { checkPasses, unknownAddresses } from './check-traceur.mjs';

const H = '0x' + 'a'.repeat(64);
const refusedPass = () => ({
  outcome: 'refused',
  legs: [{ chainId: 11155111, phase: 'expect_revert', tx: H, expected_revert: { error: 'E', selector: 's', policy: 'p', contains: 'c' } }],
});
const tracker = (p) => ({ demonstration_passes: { note: 'x', not_played: ['y'], p } });

test('a compliant pass gives no refusal', () => {
  assert.deepEqual(checkPasses(tracker(refusedPass())), []);
  assert.deepEqual(checkPasses(tracker({ outcome: 'settled', legs: [{ chainId: 421614, phase: 'lock', tx: H }] })), []);
});
test('unknown outcome', () => {
  const p = refusedPass(); p.outcome = 'maybe';
  assert.match(checkPasses(tracker(p))[0], /unknown outcome/);
});
test('hash too short, uppercase, foreign chain', () => {
  for (const [field, v, pattern] of [['tx', '0x' + 'a'.repeat(63), /hash/], ['tx', '0x' + 'A'.repeat(64), /hash/], ['chainId', 1, /outside the corridor/]]) {
    const p = refusedPass(); p.legs[0][field] = v;
    assert.match(checkPasses(tracker(p)).join('|'), pattern);
  }
});
test('expect_revert without expected_revert, or empty field', () => {
  let p = refusedPass(); delete p.legs[0].expected_revert;
  assert.match(checkPasses(tracker(p)).join('|'), /expected_revert absent/);
  p = refusedPass(); p.legs[0].expected_revert.contains = '';
  assert.match(checkPasses(tracker(p)).join('|'), /contains absent or empty/);
});
test('selector present but empty', () => {
  const p = refusedPass(); p.legs[0].expected_revert.selector = '';
  assert.match(checkPasses(tracker(p)).join('|'), /selector present but empty/);
});
test('refusal with no expect_revert leg', () => {
  const p = refusedPass(); p.legs[0].phase = 'lock';
  assert.match(checkPasses(tracker(p)).join('|'), /refusal with no expect_revert leg/);
});
test('pass with no leg', () => {
  assert.match(checkPasses(tracker({ outcome: 'settled', legs: [] }))[0], /no leg/);
});
test('an address in the RUNBOOK absent from the tracker', () => {
  const a = '0x' + '1'.repeat(40), b = '0x' + '2'.repeat(40);
  assert.deepEqual(unknownAddresses({ 'RUNBOOK.md': `see ${a}` }, [`{"x":"${a.toUpperCase().replace('0X', '0x')}"}`]), []);
  assert.match(unknownAddresses({ 'RUNBOOK.md': `see ${b}` }, [`{"x":"${a}"}`])[0], /RUNBOOK.md/);
});

// Refusal without transaction (vlei_refusals_without_transaction) and counterparty check (counterparty_check).
const withoutTx = () => ({
  name: 'r1', outcome: 'refused', transaction_emitted: false, reason: 'reason', read_only_evidence: ['runFor : PolicyRejected'],
});
const withRefusals = (...r) => ({ demonstration_passes: { note: 'x', vlei_refusals_without_transaction: r } });
test('a compliant refusal without transaction gives no refusal', () => {
  assert.deepEqual(checkPasses(withRefusals(withoutTx())), []);
});
test('refusal without transaction: expected list, outcome, transaction_emitted, leg, hash, reason, witness, duplicate', () => {
  assert.match(checkPasses({ demonstration_passes: { vlei_refusals_without_transaction: {} } }).join('|'), /a list is expected/);
  for (const [mutate, pattern] of [
    [(r) => { r.outcome = 'settled'; }, /only refused is admitted/],
    [(r) => { r.transaction_emitted = true; }, /transaction_emitted/],
    [(r) => { delete r.transaction_emitted; }, /transaction_emitted/],
    [(r) => { r.legs = []; }, /neither leg nor tx/],
    [(r) => { r.tx = H; }, /neither leg nor tx/],
    [(r) => { r.read_only_evidence = [`see ${H}`]; }, /32-byte hash/],
    [(r) => { r.reason = ''; }, /reason absent/],
    [(r) => { r.read_only_evidence = []; }, /read_only_evidence/],
    [(r) => { delete r.name; }, /name absent/],
  ]) {
    const r = withoutTx(); mutate(r);
    assert.match(checkPasses(withRefusals(r)).join('|'), pattern);
  }
  assert.match(checkPasses(withRefusals(withoutTx(), withoutTx())).join('|'), /duplicate name/);
});
const H2 = '0x' + 'b'.repeat(64);
const settled = () => ({
  outcome: 'settled',
  legs: [{ chainId: 11155111, phase: 'lock', tx: H }, { chainId: 421614, phase: 'swap+deliver', tx: H2 }],
  counterparty_check: {
    payer: { wallet: '0x1', lei_presented: 'L1', lei_expected: 'L1', role: 1, verifiedAt: '2026-10-22T00:59:26Z', relied_upon: { chainId: 11155111, tx: H, policy: 'p' } },
    beneficiary: { wallet: '0x2', lei_presented: 'L2', lei_expected: 'L2', role: 1, verifiedAt: '2026-10-22T00:59:27Z', relied_upon: { chainId: 421614, tx: H2, policy: 'q' } },
  },
});
test('a compliant counterparty check, then each field broken', () => {
  assert.deepEqual(checkPasses(tracker(settled())), []);
  for (const [mutate, pattern] of [
    [(p) => { p.counterparty_check.payer.lei_expected = ''; }, /lei_expected absent/],
    [(p) => { p.counterparty_check.payer.role = 'OOR'; }, /integer role expected/],
    [(p) => { p.counterparty_check.beneficiary.verifiedAt = '22/10/2026'; }, /verifiedAt/],
    [(p) => { p.counterparty_check.beneficiary.relied_upon.tx = H; }, /no leg of the pass on chain 421614/],
    [(p) => { p.counterparty_check.payer.relied_upon.chainId = 1; }, /relied_upon with no corridor chain/],
    [(p) => { p.counterparty_check = {}; }, /neither payer nor beneficiary/],
  ]) {
    const p = settled(); mutate(p);
    assert.match(checkPasses(tracker(p)).join('|'), pattern);
  }
});

// Rule 8, nothing lost: for the two trackers and the pin file, every address (0x + 40 hex) and hash (0x + 64 hex) of
// `git show HEAD:<path>` is still in the working copy, compared case-insensitively, and a predecessor of the pin never
// changes. Each case runs the guard on a temporary git repository whose HEAD holds copies of this tree's trackers.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GUARD = join(ROOT, 'scripts', 'ci', 'check-traceur.mjs');
const PRIVATE = 'test-layerzero/deployments-leg/fx-corridor.json';
const PUBLIC = 'deployments/fx-corridor.json';
const PIN = 'test-layerzero/deployments-leg/redeploy-neutral-tag.json';
const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid'];
const someAddress = () => '0x' + randomBytes(20).toString('hex');
const pinFixture = () => ({
  generation: 'neutral-tag', pinned_at: '2026-12-11T17:00:00.000Z', source_commit: null,
  predecessor: {
    11155111: { WRAP_SRC: '0x738DE4A03a18891e07Ff001323cA4d150d4B2C84', SEAL_SRC: '0x8b924387CB4425B5Bf171AC3235EBfFB670B9Db0' },
    421614: { WRAP_SGD: '0xd8b0f8795141a0B2736BeF452726A39d55638f40', SEAL_DST: '0x50656CE806dC4cC840cF1f849063a02427526FB1' },
  },
  successor: { 11155111: { WRAP_SRC: null }, 421614: { WRAP_SGD: null } },
});
function git(cwd, ...args) {
  const r = spawnSync('git', [...GIT, ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}
const readJson = (d, f) => JSON.parse(readFileSync(join(d, f), 'utf8'));
function writeJson(d, f, v) {
  mkdirSync(dirname(join(d, f)), { recursive: true });
  writeFileSync(join(d, f), JSON.stringify(v, null, 2) + '\n');
}
function repo({ pin = true, commit = true } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'check-traceur-rule8-'));
  for (const f of [PRIVATE, PUBLIC]) { mkdirSync(dirname(join(d, f)), { recursive: true }); copyFileSync(join(ROOT, f), join(d, f)); }
  if (pin) writeJson(d, PIN, pinFixture());
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'add', PRIVATE, PUBLIC, ...(pin ? [PIN] : []));
  if (commit) git(d, 'commit', '-q', '-m', 'HEAD');
  return d;
}
function guard(d) {
  const r = spawnSync(process.execPath, [GUARD, d], { cwd: d, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
/** Removes `obj[...path]` from the JSON file and proves the value no longer appears anywhere in it. */
function removeOnce(d, file, path) {
  const j = readJson(d, file);
  const parent = path.slice(0, -1).reduce((o, k) => o[k], j);
  const value = parent[path.at(-1)];
  assert.match(String(value), /^0x[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$/, `fixture: ${path.join('.')} holds an address or a hash`);
  delete parent[path.at(-1)];
  writeJson(d, file, j);
  assert.ok(!readFileSync(join(d, file), 'utf8').toLowerCase().includes(value.toLowerCase()), `fixture: ${value} appeared once in ${file}`);
  return value;
}

test('rule 8: an address removed from the private tracker is refused, and the address and its file are named', () => {
  const d = repo();
  try {
    const a = removeOnce(d, PRIVATE, ['destination', 'contracts', 'TestSeal']);
    const r = guard(d);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.toLowerCase().includes(a.toLowerCase()), `names ${a}: ${r.out}`);
    assert.ok(r.out.includes(PRIVATE), `names ${PRIVATE}: ${r.out}`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('rule 8: an address removed from the public tracker is refused, and the address and its file are named', () => {
  const d = repo();
  try {
    const a = removeOnce(d, PUBLIC, ['destination', 'contracts', 'TestSeal']);
    const r = guard(d);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.toLowerCase().includes(a.toLowerCase()), `names ${a}: ${r.out}`);
    assert.ok(r.out.includes(PUBLIC), `names ${PUBLIC}: ${r.out}`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('rule 8: a hash removed from the private tracker is refused, and the hash and its file are named', () => {
  const d = repo();
  try {
    const h = removeOnce(d, PRIVATE, ['destination', 'contracts', 'USDX_pivot_deploy_tx']);
    assert.equal(h.length, 66, 'fixture: a 32-byte hash');
    const r = guard(d);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.toLowerCase().includes(h.toLowerCase()), `names ${h}: ${r.out}`);
    assert.ok(r.out.includes(PRIVATE), `names ${PRIVATE}: ${r.out}`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('rule 8: the pin file removed from the working copy is refused, and named', () => {
  const d = repo();
  try {
    rmSync(join(d, PIN));
    const r = guard(d);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.includes(PIN), `names ${PIN}: ${r.out}`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('rule 8: values moved under another key or written in another case are accepted, and a successor may be filled', () => {
  const d = repo();
  try {
    // witness: the rule sees the removal of the address this case then moves
    const t = readJson(d, PRIVATE);
    const a = t.destination.contracts.TestSeal, h = t.destination.contracts.USDX_pivot_deploy_tx;
    removeOnce(d, PRIVATE, ['destination', 'contracts', 'TestSeal']);
    assert.equal(guard(d).status, 1, 'witness: the removed address is refused');
    // target: the same values moved, in lower and upper case
    delete t.destination.contracts.TestSeal;
    delete t.destination.contracts.USDX_pivot_deploy_tx;
    t.generations.push({ generation: 'neutral-tag', step: 'fixture', replaced: { 'destination.TestSeal': a.toLowerCase() } });
    t.destination.USDX_pivot_deploy_tx_moved = '0x' + h.slice(2).toUpperCase();
    writeJson(d, PRIVATE, t);
    const p = readJson(d, PIN);
    p.successor['11155111'].WRAP_SRC = someAddress();
    writeJson(d, PIN, p);
    const r = guard(d);
    assert.equal(r.status, 0, r.out);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('rule 8: a changed predecessor is refused even when its old value stays in the file; a change of case is no change', () => {
  const d = repo();
  try {
    const p = readJson(d, PIN);
    const old = p.predecessor['421614'].SEAL_DST;
    p.predecessor['421614'].SEAL_DST = old.toLowerCase();
    writeJson(d, PIN, p);
    assert.equal(guard(d).status, 0, 'the same predecessor in lower case is accepted');
    p.predecessor['421614'].SEAL_DST = someAddress();
    p.previous_values = [old];
    writeJson(d, PIN, p);
    const r = guard(d);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.includes(PIN), `names ${PIN}: ${r.out}`);
    assert.ok(r.out.toLowerCase().includes(old.toLowerCase()), `names the predecessor ${old}: ${r.out}`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('rule 8: a file absent at HEAD (the pin before its first commit) is accepted, while the rule still guards the others', () => {
  const d = repo({ pin: false });
  try {
    writeJson(d, PIN, pinFixture());
    assert.equal(guard(d).status, 0, 'a new pin file loses nothing');
    removeOnce(d, PRIVATE, ['destination', 'contracts', 'TestSeal']);
    assert.equal(guard(d).status, 1, 'witness: the private tracker is still guarded');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('rule 8: a tree with no git HEAD to compare with is refused and says so, never a silent pass; once committed it passes', () => {
  const d = repo({ commit: false });
  try {
    const r = guard(d);
    assert.notEqual(r.status, 0, `no HEAD: a refusal (${r.out})`);
    assert.match(r.out, /rule 8/, `the refusal is rule 8's: ${r.out}`);
    assert.match(r.out, /no (git )?HEAD/i, `the refusal says there is no HEAD: ${r.out}`);
    git(d, 'commit', '-q', '-m', 'HEAD');
    assert.equal(guard(d).status, 0, 'witness: the same tree, committed, passes');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
