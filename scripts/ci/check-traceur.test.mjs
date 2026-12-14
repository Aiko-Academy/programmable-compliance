// SPDX-License-Identifier: AGPL-3.0
// Chaque regle du garde se prouve sur une entree FAUSSE : node --test scripts/ci/check-traceur.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { controlerPasses, adressesInconnues } from './check-traceur.mjs';

const H = '0x' + 'a'.repeat(64);
const refusee = () => ({
  outcome: 'refused',
  legs: [{ chainId: 11155111, phase: 'expect_revert', tx: H, expected_revert: { error: 'E', selector: 's', policy: 'p', contains: 'c' } }],
});
const traceur = (p) => ({ demonstration_passes: { note: 'x', not_played: ['y'], p } });

test('une passe conforme ne donne aucun refus', () => {
  assert.deepEqual(controlerPasses(traceur(refusee())), []);
  assert.deepEqual(controlerPasses(traceur({ outcome: 'settled', legs: [{ chainId: 421614, phase: 'lock', tx: H }] })), []);
});
test('issue inconnue', () => {
  const p = refusee(); p.outcome = 'maybe';
  assert.match(controlerPasses(traceur(p))[0], /issue inconnue/);
});
test('hash trop court, majuscules, chaine etrangere', () => {
  for (const [champ, v, motif] of [['tx', '0x' + 'a'.repeat(63), /hash/], ['tx', '0x' + 'A'.repeat(64), /hash/], ['chainId', 1, /hors du corridor/]]) {
    const p = refusee(); p.legs[0][champ] = v;
    assert.match(controlerPasses(traceur(p)).join('|'), motif);
  }
});
test('expect_revert sans expected_revert, ou champ vide', () => {
  let p = refusee(); delete p.legs[0].expected_revert;
  assert.match(controlerPasses(traceur(p)).join('|'), /expected_revert absent/);
  p = refusee(); p.legs[0].expected_revert.contains = '';
  assert.match(controlerPasses(traceur(p)).join('|'), /contains absent ou vide/);
});
test('selector present mais vide', () => {
  const p = refusee(); p.legs[0].expected_revert.selector = '';
  assert.match(controlerPasses(traceur(p)).join('|'), /selector present mais vide/);
});
test('refus sans jambe expect_revert', () => {
  const p = refusee(); p.legs[0].phase = 'lock';
  assert.match(controlerPasses(traceur(p)).join('|'), /sans jambe expect_revert/);
});
test('passe sans jambe', () => {
  assert.match(controlerPasses(traceur({ outcome: 'settled', legs: [] }))[0], /aucune jambe/);
});
test('adresse du RUNBOOK absente du traceur', () => {
  const a = '0x' + '1'.repeat(40), b = '0x' + '2'.repeat(40);
  assert.deepEqual(adressesInconnues({ 'RUNBOOK.md': `voir ${a}` }, [`{"x":"${a.toUpperCase().replace('0X', '0x')}"}`]), []);
  assert.match(adressesInconnues({ 'RUNBOOK.md': `voir ${b}` }, [`{"x":"${a}"}`])[0], /RUNBOOK.md/);
});

// Refus sans transaction (vlei_refusals_without_transaction) et controle de contrepartie (counterparty_check).
const sansTx = () => ({
  name: 'r1', outcome: 'refused', transaction_emitted: false, reason: 'raison', read_only_evidence: ['runFor : PolicyRejected'],
});
const avecSansTx = (...r) => ({ demonstration_passes: { note: 'x', vlei_refusals_without_transaction: r } });
test('un refus sans transaction conforme ne donne aucun refus', () => {
  assert.deepEqual(controlerPasses(avecSansTx(sansTx())), []);
});
test('refus sans transaction : liste attendue, issue, transaction_emitted, jambe, hash, raison, temoin, doublon', () => {
  assert.match(controlerPasses({ demonstration_passes: { vlei_refusals_without_transaction: {} } }).join('|'), /une liste est attendue/);
  for (const [muter, motif] of [
    [(r) => { r.outcome = 'settled'; }, /seul refused/],
    [(r) => { r.transaction_emitted = true; }, /transaction_emitted/],
    [(r) => { delete r.transaction_emitted; }, /transaction_emitted/],
    [(r) => { r.legs = []; }, /ni jambe ni tx/],
    [(r) => { r.tx = H; }, /ni jambe ni tx/],
    [(r) => { r.read_only_evidence = [`voir ${H}`]; }, /hash de 32 octets/],
    [(r) => { r.reason = ''; }, /reason absent/],
    [(r) => { r.read_only_evidence = []; }, /read_only_evidence/],
    [(r) => { delete r.name; }, /name absent/],
  ]) {
    const r = sansTx(); muter(r);
    assert.match(controlerPasses(avecSansTx(r)).join('|'), motif);
  }
  assert.match(controlerPasses(avecSansTx(sansTx(), sansTx())).join('|'), /name en double/);
});
const H2 = '0x' + 'b'.repeat(64);
const reglee = () => ({
  outcome: 'settled',
  legs: [{ chainId: 11155111, phase: 'lock', tx: H }, { chainId: 421614, phase: 'swap+deliver', tx: H2 }],
  counterparty_check: {
    payer: { wallet: '0x1', lei_presented: 'L1', lei_expected: 'L1', role: 1, verifiedAt: '2026-10-22T00:59:26Z', relied_upon: { chainId: 11155111, tx: H, policy: 'p' } },
    beneficiary: { wallet: '0x2', lei_presented: 'L2', lei_expected: 'L2', role: 1, verifiedAt: '2026-10-22T00:59:27Z', relied_upon: { chainId: 421614, tx: H2, policy: 'q' } },
  },
});
test('controle de contrepartie conforme, puis chaque champ fausse', () => {
  assert.deepEqual(controlerPasses(traceur(reglee())), []);
  for (const [muter, motif] of [
    [(p) => { p.counterparty_check.payer.lei_expected = ''; }, /lei_expected absent/],
    [(p) => { p.counterparty_check.payer.role = 'OOR'; }, /role entier/],
    [(p) => { p.counterparty_check.beneficiary.verifiedAt = '22/10/2026'; }, /verifiedAt/],
    [(p) => { p.counterparty_check.beneficiary.relied_upon.tx = H; }, /aucune jambe de la passe sur la chaine 421614/],
    [(p) => { p.counterparty_check.payer.relied_upon.chainId = 1; }, /relied_upon sans chaine/],
    [(p) => { p.counterparty_check = {}; }, /sans payer ni beneficiary/],
  ]) {
    const p = reglee(); muter(p);
    assert.match(controlerPasses(traceur(p)).join('|'), motif);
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
