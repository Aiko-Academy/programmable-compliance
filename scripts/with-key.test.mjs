// SPDX-License-Identifier: AGPL-3.0
// Witness of scripts/with-key.mjs, the one way a script of this repository signs with a key (trust rule F): keys are
// read by NAME from a key file under trust rule C, each becomes an encrypted keystore in a private temporary folder,
// and the command runs with ETH_KEYSTORE and ETH_PASSWORD (a password FILE, as Foundry reads it) in its environment.
// No key reaches a command line, an environment variable or an output. The keys here are random, made by the test.
// Run: node --test scripts/with-key.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, rmSync, readFileSync, realpathSync, symlinkSync, copyFileSync,
  cpSync, readdirSync, lstatSync, appendFileSync, renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Wallet } from 'ethers';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const HELPER = join(RACINE, 'scripts', 'with-key.mjs');
const A = Wallet.createRandom(), B = Wallet.createRandom();
const hexOf = (w) => w.privateKey.slice(2);

function keyFile({ mode = 0o600, dirMode = 0o700, lines } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'with-key-'));
  chmodSync(d, dirMode);
  const f = join(d, 'keys');
  writeFileSync(f, lines ?? `KEY_A=${A.privateKey}\nKEY_B=${hexOf(B)}\nBAD_KEY=not-a-key-${hexOf(A).slice(0, 10)}\n`);
  chmodSync(f, mode);
  return { d, f, cleanup: () => rmSync(d, { recursive: true, force: true }) };
}

// The child reads what the helper gave it, decrypts each keystore, and reports; it prints no key.
const CHILD = `
import { Wallet } from 'ethers';
import { readFileSync, writeFileSync } from 'node:fs';
const pw = readFileSync(process.env.ETH_PASSWORD, 'utf8');
const dec = async (f) => (await Wallet.fromEncryptedJson(readFileSync(f, 'utf8'), pw)).address;
const keys = JSON.parse(process.env.TEST_SECRETS);
const { TEST_SECRETS: _probe, ...envSansProbe } = process.env; // the fragments to look for are not a leak
const everything = JSON.stringify(process.argv) + JSON.stringify(envSansProbe);
writeFileSync(process.env.TEST_REPORT, JSON.stringify({
  ethFrom: process.env.ETH_FROM, ethKeystore: process.env.ETH_KEYSTORE,
  a: process.env.PC_ADDRESS_KEY_A, b: process.env.PC_ADDRESS_KEY_B,
  decA: await dec(process.env.PC_KEYSTORE_KEY_A), decB: await dec(process.env.PC_KEYSTORE_KEY_B),
  sameAsFirst: process.env.ETH_KEYSTORE === process.env.PC_KEYSTORE_KEY_A,
  rawNamesLeft: ['KEY_A', 'KEY_B'].filter((n) => n in process.env),
  keyInArgvOrEnv: keys.some((k) => everything.toLowerCase().includes(k.toLowerCase())),
}));
`;

function lancer(args, env = {}) {
  return spawnSync(process.execPath, [HELPER, ...args], { cwd: RACINE, encoding: 'utf8', env: { ...process.env, ...env } });
}

test('each key becomes a keystore the command can use, its address is printed, the key itself goes nowhere', () => {
  const k = keyFile();
  const report = join(k.d, 'report.json');
  try {
    // TEST_SECRETS carries the keys' tails only to the child's check; a key in the parent's environment under its own
    // name must not reach the command either.
    const secrets = JSON.stringify([hexOf(A).slice(8, 40), hexOf(B).slice(8, 40)]);
    const r = lancer(['--key-file', k.f, '--key', 'KEY_A', '--key', 'KEY_B', '--', process.execPath, '--input-type=module', '-e', CHILD],
      { TEST_REPORT: report, TEST_SECRETS: secrets, KEY_A: A.privateKey });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout + r.stderr;
    assert.ok(out.includes(`signer KEY_A ${A.address}`) && out.includes(`signer KEY_B ${B.address}`), out);
    for (const w of [A, B]) assert.ok(!out.toLowerCase().includes(hexOf(w).slice(8, 40).toLowerCase()), 'a key fragment in the output');
    const rep = JSON.parse(readFileSync(report, 'utf8'));
    assert.equal(rep.ethFrom, A.address);
    assert.equal(rep.a, A.address); assert.equal(rep.b, B.address);
    assert.equal(rep.decA, A.address); assert.equal(rep.decB, B.address);
    assert.equal(rep.sameAsFirst, true);
    assert.deepEqual(rep.rawNamesLeft, []);
    assert.equal(rep.keyInArgvOrEnv, false);
    assert.ok(!existsSync(dirname(rep.ethKeystore)), 'the temporary keystore folder outlived the command');
  } finally { k.cleanup(); }
});

test("the command's exit code is the helper's", () => {
  const k = keyFile();
  try {
    const r = lancer(['--key-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', 'process.exit(7)']);
    assert.equal(r.status, 7, r.stderr);
  } finally { k.cleanup(); }
});

test('every refusal exits 2 before the command runs, and shows no key', () => {
  const cases = [
    ['no key file named', (k) => ['--key', 'KEY_A', '--']],
    ['no key named', (k) => ['--key-file', k.f, '--']],
    ['no command', (k) => ['--key-file', k.f, '--key', 'KEY_A']],
    ['a malformed value', (k) => ['--key-file', k.f, '--key', 'BAD_KEY', '--']],
    ['a missing name', (k) => ['--key-file', k.f, '--key', 'MISSING_KEY', '--']],
    ['a key file readable by others', (k) => (chmodSync(k.f, 0o644), ['--key-file', k.f, '--key', 'KEY_A', '--'])],
    ['a key file in a folder others may write', (k) => (chmodSync(k.d, 0o777), ['--key-file', k.f, '--key', 'KEY_A', '--'])],
  ];
  for (const [label, argsOf] of cases) {
    const k = keyFile();
    const marker = join(k.d, 'ran');
    try {
      const args = argsOf(k);
      const cmd = args.at(-1) === '--' ? [process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`] : [];
      const r = lancer([...args, ...cmd]);
      assert.equal(r.status, 2, `${label}: ${r.stdout}${r.stderr}`);
      assert.ok(!existsSync(marker), `${label}: the command ran`);
      assert.ok(!(r.stdout + r.stderr).toLowerCase().includes(hexOf(A).slice(0, 10).toLowerCase()), `${label}: a key fragment shown`);
    } finally { chmodSync(k.d, 0o700); k.cleanup(); }
  }
});

// Round 2 (reviews of 36c21e69): the temporary folder's parent, stale folders, every key-like variable of the
// caller, the exit code of a signalled command, and a key file under a sticky folder of root.
test('a temporary folder parent that others may write (no sticky bit) is refused', () => {
  const k = keyFile();
  const open = mkdtempSync(join(k.d, 'open-'));
  try {
    chmodSync(open, 0o777);
    const r = lancer(['--key-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', '0'], { TMPDIR: open });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /writable by group or others/);
  } finally { chmodSync(open, 0o700); k.cleanup(); }
});

test("stale folders of a dead helper are removed at start, a live one's are kept", () => {
  const k = keyFile();
  const tmp = mkdtempSync(join(k.d, 'tmp-'));
  try {
    chmodSync(tmp, 0o700);
    const dead = join(tmp, 'with-key-999999-stale');
    const alive = join(tmp, `with-key-${process.pid}-alive`);
    for (const p of [dead, alive]) { writeFileSync(join(k.d, 'x'), ''); spawnSync('mkdir', ['-m', '700', p]); }
    const r = lancer(['--key-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', '0'], { TMPDIR: tmp });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!existsSync(dead), 'the dead helper folder stayed');
    assert.ok(existsSync(alive), 'a live helper folder was removed');
  } finally { k.cleanup(); }
});

test("no key-like variable of the caller reaches the command, named or not", () => {
  const k = keyFile();
  const report = join(k.d, 'env.json');
  try {
    const child = `require('fs').writeFileSync(${JSON.stringify(report)}, JSON.stringify(Object.keys(process.env).filter((n) => /PRIVATE_KEY|MNEMONIC/i.test(n))))`;
    const r = lancer(['--key-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', child],
      { OTHER_PRIVATE_KEY: B.privateKey, SOME_MNEMONIC: 'test test test', deployer_private_key: B.privateKey });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(report, 'utf8')), []);
  } finally { k.cleanup(); }
});

test('a command ended by a signal gives 128 plus the signal number', () => {
  const k = keyFile();
  try {
    const r = lancer(['--key-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', "process.kill(process.pid, 'SIGTERM')"]);
    assert.equal(r.status, 143, r.stderr);
  } finally { k.cleanup(); }
});

test('a key file under a sticky folder of root is accepted', { skip: !existsSync('/tmp') && 'no /tmp' }, () => {
  const d = mkdtempSync('/tmp/with-key-test-');
  try {
    chmodSync(d, 0o700);
    const f = join(d, 'keys');
    writeFileSync(f, `KEY_A=${A.privateKey}\n`); chmodSync(f, 0o600);
    const r = lancer(['--key-file', f, '--key', 'KEY_A', '--', process.execPath, '-e', '0']);
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// R2b-3 (plan R2-b, trust rule F): the path of --key-file, and TMPDIR, are walked AS GIVEN, from / one component at a
// time with lstat. A link is followed only when its parent folder has already been accepted; the walk then restarts
// from / on its target (a relative target resolved against the parent), at most 8 links per path. Before, only the
// realpath was walked, so the folder holding a link was never checked. The bases below are realpaths, so the only links
// on a path are the test's own.
function walkBase() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'with-key-walk-')));
  chmodSync(d, 0o700);
  return d;
}
function folder(p, mode = 0o700) { mkdirSync(p); chmodSync(p, mode); return p; }
function keysIn(dir) {
  const f = join(dir, 'keys');
  writeFileSync(f, `KEY_A=${A.privateKey}\n`);
  chmodSync(f, 0o600);
  return f;
}
/** Runs the helper on a key file path (and an optional TMPDIR); says whether the command ran. */
function walk(envFile, base, env = {}) {
  const marker = join(base, `ran-${Math.random().toString(36).slice(2)}`);
  const r = lancer(['--key-file', envFile, '--key', 'KEY_A', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`], env);
  return { r, ran: existsSync(marker), out: r.stdout + r.stderr };
}

test('a key file reached through a link whose folder is group-writable is refused before the command runs', () => {
  const base = walkBase();
  try {
    const safe = folder(join(base, 'safe'));
    keysIn(safe);
    const open = folder(join(base, 'open'));
    symlinkSync(safe, join(open, 'link'));
    chmodSync(open, 0o775);
    const { r, ran, out } = walk(join(open, 'link', 'keys'), base);
    assert.equal(r.status, 2, `the link's folder is group-writable, the key file was accepted: ${out}`);
    assert.ok(!ran, 'the command ran');
    assert.ok(!out.toLowerCase().includes(hexOf(A).slice(0, 10).toLowerCase()), 'a key fragment shown');
  } finally { spawnSync('chmod', ['-R', 'u+rwx', base]); rmSync(base, { recursive: true, force: true }); }
});

test('TMPDIR reached through a link whose folder is group-writable is refused', () => {
  const base = walkBase();
  try {
    const safe = folder(join(base, 'safe'));
    const f = keysIn(safe);
    const realTmp = folder(join(base, 'tmp'));
    const open = folder(join(base, 'open'));
    symlinkSync(realTmp, join(open, 'tmplink'));
    chmodSync(open, 0o775);
    const { r, ran, out } = walk(f, base, { TMPDIR: join(open, 'tmplink') });
    assert.equal(r.status, 2, `TMPDIR's link sits in a group-writable folder, it was accepted: ${out}`);
    assert.ok(!ran, 'the command ran');
  } finally { spawnSync('chmod', ['-R', 'u+rwx', base]); rmSync(base, { recursive: true, force: true }); }
});

test('at most 8 links are followed on the path of the key file: 8 pass, 9 are refused', () => {
  const base = walkBase();
  try {
    const safe = folder(join(base, 'safe'));
    keysIn(safe);
    const chain = folder(join(base, 'chain'));
    // l9 -> safe, l8 -> l9, ..., l1 -> l2: from l2 the path crosses 8 links, from l1 it crosses 9
    symlinkSync(safe, join(chain, 'l9'));
    for (let i = 8; i >= 1; i--) symlinkSync(join(chain, `l${i + 1}`), join(chain, `l${i}`));
    const eight = walk(join(chain, 'l2', 'keys'), base);
    assert.equal(eight.r.status, 0, `8 links were refused: ${eight.out}`);
    assert.ok(eight.ran, 'the command did not run through 8 links');
    const nine = walk(join(chain, 'l1', 'keys'), base);
    assert.equal(nine.r.status, 2, `9 links were followed: ${nine.out}`);
    assert.ok(!nine.ran, 'the command ran through 9 links');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a link whose folder is accepted is followed, with an absolute or a relative target', () => {
  const base = walkBase();
  try {
    const safe = folder(join(base, 'safe'));
    keysIn(safe);
    const links = folder(join(base, 'links'));
    symlinkSync(safe, join(links, 'abs'));
    symlinkSync(join('..', 'safe'), join(links, 'rel'));
    for (const l of ['abs', 'rel']) {
      const { r, ran, out } = walk(join(links, l, 'keys'), base);
      assert.equal(r.status, 0, `${l}: a link from an accepted folder to an accepted folder was refused: ${out}`);
      assert.ok(ran, `${l}: the command did not run`);
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a link from an accepted folder into a group-writable one is refused', () => {
  const base = walkBase();
  try {
    const open = folder(join(base, 'open'));
    const inner = folder(join(open, 'inner'));
    keysIn(inner);
    chmodSync(open, 0o775);
    const links = folder(join(base, 'links'));
    symlinkSync(inner, join(links, 'to-open'));
    const { r, ran, out } = walk(join(links, 'to-open', 'keys'), base);
    assert.equal(r.status, 2, `the target lies under a group-writable folder, it was accepted: ${out}`);
    assert.ok(!ran, 'the command ran');
  } finally { spawnSync('chmod', ['-R', 'u+rwx', base]); rmSync(base, { recursive: true, force: true }); }
});

test('cheminSur is exported for run-step, and importing with-key.mjs runs nothing', () => {
  const base = walkBase();
  try {
    const safe = folder(join(base, 'safe'));
    const child = `const m = await import(${JSON.stringify(pathToFileURL(HELPER).href)});
const kind = typeof m.cheminSur;
if (kind === 'function') m.cheminSur(${JSON.stringify(safe)});
process.stdout.write(JSON.stringify({ kind, after: true }));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', child], { cwd: RACINE, encoding: 'utf8', env: { ...process.env } });
    assert.equal(r.status, 0, `importing with-key.mjs exited ${r.status}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `importing with-key.mjs wrote to stderr: ${r.stderr}`);
    assert.deepEqual(JSON.parse(r.stdout || '{}'), { kind: 'function', after: true }, 'cheminSur is not an exported function that accepts a safe folder');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// R2b-3 round 2 (reviews of round 1): with-key works on the physical paths its walk returns (F5), and scripts/ is
// AGPL-3.0 (F12, README: scripts/).
test('TMPDIR given through a link: the keystore lies under its physical path (F5)', () => {
  const base = walkBase();
  try {
    const f = keysIn(folder(join(base, 'safe')));
    const real = folder(join(base, 'realtmp'));
    const links = folder(join(base, 'links'));
    symlinkSync(real, join(links, 'tmplink'));
    const report = join(base, 'report.json');
    const child = `require('fs').writeFileSync(${JSON.stringify(report)}, JSON.stringify({ keystore: process.env.ETH_KEYSTORE, password: process.env.ETH_PASSWORD }))`;
    const r = lancer(['--key-file', f, '--key', 'KEY_A', '--', process.execPath, '-e', child], { TMPDIR: join(links, 'tmplink') });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const physical = realpathSync.native(real); // the kernel's answer, independent of the walk
    const rep = JSON.parse(readFileSync(report, 'utf8'));
    assert.ok(rep.keystore.startsWith(physical + sep), `ETH_KEYSTORE ${rep.keystore} does not start with the physical path ${physical}`);
    assert.ok(rep.password.startsWith(physical + sep), `ETH_PASSWORD ${rep.password} does not start with the physical path ${physical}`);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('cheminSur resolves .. after a link as the kernel does, not lexically (F5)', async () => {
  const { cheminSur } = await import(pathToFileURL(HELPER).href);
  const base = walkBase();
  try {
    const deep = folder(join(base, 'deep'));
    folder(join(deep, 'inner'));
    folder(join(deep, 'keys'));
    const links = folder(join(base, 'links'));
    folder(join(links, 'keys'));
    symlinkSync(join(deep, 'inner'), join(links, 'abs'));
    symlinkSync(join('..', 'deep', 'inner'), join(links, 'rel'));
    for (const l of ['abs', 'rel']) {
      // built by hand: join() would clean the .. up lexically
      for (const p of [`${base}/links/${l}/..`, `${base}/links/${l}/../keys`, `${base}/links/${l}/../inner/..`]) {
        assert.equal(cheminSur(p), realpathSync.native(p), `cheminSur(${p}) is not the folder the kernel reaches`);
      }
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a key file named through .. after a link is the file the kernel opens (F5)', () => {
  const base = walkBase();
  try {
    // links/l -> deep/inner: for the kernel links/l/../keys is deep/keys (key A); a lexical clean-up says links/keys (B)
    const deep = folder(join(base, 'deep'));
    folder(join(deep, 'inner'));
    const kernel = folder(join(deep, 'keys'));
    writeFileSync(join(kernel, 'keys'), `KEY_A=${A.privateKey}\n`);
    chmodSync(join(kernel, 'keys'), 0o600);
    const links = folder(join(base, 'links'));
    symlinkSync(join(deep, 'inner'), join(links, 'l'));
    const lexical = folder(join(links, 'keys'));
    writeFileSync(join(lexical, 'keys'), `KEY_A=${B.privateKey}\n`);
    chmodSync(join(lexical, 'keys'), 0o600);
    const given = `${base}/links/l/../keys/keys`;
    assert.ok(readFileSync(given, 'utf8').includes(A.privateKey), 'fixture: the kernel does not open deep/keys at that path');
    const report = join(base, 'from.json');
    const r = lancer(['--key-file', given, '--key', 'KEY_A', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(report)}, JSON.stringify(process.env.ETH_FROM))`]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(JSON.parse(readFileSync(report, 'utf8')), A.address, 'the key read is not the one the kernel opens at that path');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('with-key.mjs and its test carry the AGPL-3.0 licence header of scripts/ (F12)', () => {
  for (const f of [HELPER, fileURLToPath(import.meta.url)]) {
    const head = readFileSync(f, 'utf8').split('\n').slice(0, 2);
    assert.ok(head.includes('// SPDX-License-Identifier: AGPL-3.0'), `${f}: no "// SPDX-License-Identifier: AGPL-3.0" in its first two lines`);
  }
});

// F13 (round 2): node itself scans `--env-file` anywhere in its argv, after the script name too (measured on node
// 20.20.2, 22.23.3, 24.15.0): a missing file stops node with its own message and exit 9 before with-key runs, and a
// NODE_OPTIONS line in the file is applied to with-key's process, which holds the decrypted key. with-key's option is
// therefore --key-file; the old name is gone.
test('a --key-file that does not exist is refused by with-key itself: one line, exit 2, never node\'s exit 9 (F13)', () => {
  const base = walkBase();
  try {
    const safe = folder(join(base, 'safe'));
    const absent = join(safe, 'absent-key-file');
    const { r, ran, out } = walk(absent, base);
    assert.notEqual(r.status, 9, `node refused the option itself (exit 9): ${out}`);
    assert.equal(r.status, 2, `exit ${r.status}: ${out}`);
    assert.ok(!ran, 'the command ran');
    const lines = r.stderr.trim().split('\n').filter(Boolean);
    assert.equal(lines.length, 1, `not one line: ${r.stderr}`);
    assert.match(lines[0], /^with-key: refused: /, `not with-key's own refusal: ${lines[0]}`);
    assert.ok(!/unknown option/.test(lines[0]), `--key-file is not an option of with-key: ${lines[0]}`);
    assert.ok(lines[0].includes('absent-key-file'), `the refusal does not name the missing file: ${lines[0]}`);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a NODE_OPTIONS line in the --key-file is applied neither to with-key nor to its child (F13)', () => {
  const base = walkBase();
  try {
    const records = join(base, 'probe-records');
    const probe = join(base, 'probe.cjs');
    writeFileSync(probe, `require('fs').appendFileSync(${JSON.stringify(records)}, JSON.stringify({ script: process.argv[1] ?? null, execArgv: process.execArgv }) + '\\n');\n`);
    // fixture: the probe runs in a node process that is given it
    spawnSync(process.execPath, ['-e', '0'], { env: { ...process.env, NODE_OPTIONS: `--require ${probe}` } });
    assert.ok(existsSync(records), 'fixture: the probe does not run under NODE_OPTIONS, so it proves nothing');
    rmSync(records);
    const safe = folder(join(base, 'safe'));
    const f = join(safe, 'keys');
    writeFileSync(f, `NODE_OPTIONS=--require ${probe}\nKEY_A=${A.privateKey}\n`);
    chmodSync(f, 0o600);
    const { r, ran, out } = walk(f, base);
    assert.equal(r.status, 0, `with-key did not run the command with this key file: ${out}`);
    assert.ok(ran, 'the command did not run');
    const seen = existsSync(records) ? readFileSync(records, 'utf8').trim().split('\n') : [];
    assert.deepEqual(seen, [], 'the NODE_OPTIONS line of the key file was applied to with-key or to its child');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('the old option name --env-file is refused as unknown, before the command runs (F13)', () => {
  const k = keyFile();
  const marker = join(k.d, 'ran');
  try {
    const r = lancer([['--env', 'file'].join('-'), k.f, '--key', 'KEY_A', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`]);
    assert.equal(r.status, 2, `the old name was accepted (exit ${r.status}): ${r.stdout}${r.stderr}`);
    assert.ok(!existsSync(marker), 'the command ran under the old option name');
  } finally { k.cleanup(); }
});

test('no tracked file outside the tests still calls with-key with --env-file (F13)', () => {
  const needles = [['with-key.mjs --env', 'file'].join('-'), ["WITH_KEY, '--env", "file'"].join('-')];
  const r = spawnSync('git', ['-C', RACINE, 'grep', '-n', '-I', '-F', ...needles.flatMap((n) => ['-e', n]), '--', '.', ':(exclude)*.test.mjs'], { encoding: 'utf8' });
  assert.ok(r.status === 0 || r.status === 1, `git grep failed (exit ${r.status}): ${r.stderr}`);
  assert.equal(r.stdout, '', `tracked files still name the old option:\n${r.stdout}`);
});

// R2b-3b, residual 2 of the round-2 security review: the process that loads the ethers module is the one that holds the
// decrypted key, and node_modules/ is outside git's view. Contract: with-key walks the folder of the ethers module it
// loads under rule F (cheminSur: every folder from / the user's or root's, writable by neither group nor others) before
// it reads any key. The fixture is a tree of its own, laid out as this repository: scripts/with-key.mjs and
// examples/corridor-fx/key-file.mjs copied at their paths, and a node_modules folder holding a full copy of ethers (the
// folder a case makes unsafe; ethers carries no link of its own) beside links to the packages ethers imports. The copied
// with-key resolves 'ethers' from its own folder, so it loads the copy. Each case is a subtest.

/** Takes the group's and others' write bit off every folder and file under `dir` (links left as they are), whatever the
 *  umask: an unsafe mode is only ever the one a case sets. */
function normalize(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = lstatSync(p);
    if (s.isSymbolicLink()) continue;
    chmodSync(p, s.mode & 0o7755);
    if (s.isDirectory()) normalize(p);
  }
  chmodSync(dir, lstatSync(dir).mode & 0o7755);
}

function ethersTree() {
  const base = walkBase();
  const tree = folder(join(base, 'tree'));
  for (const rel of ['scripts/with-key.mjs', 'examples/corridor-fx/key-file.mjs']) {
    mkdirSync(dirname(join(tree, rel)), { recursive: true });
    copyFileSync(join(RACINE, rel), join(tree, rel));
  }
  const modules = folder(join(tree, 'node_modules'));
  for (const name of readdirSync(join(RACINE, 'node_modules'))) {
    if (name.startsWith('.')) continue; // npm's own lock file
    if (name === 'ethers') cpSync(join(RACINE, 'node_modules', name), join(modules, name), { recursive: true });
    else symlinkSync(join(RACINE, 'node_modules', name), join(modules, name));
  }
  normalize(tree);
  const keys = folder(join(base, 'keys'));
  const f = join(keys, 'keys');
  writeFileSync(f, `KEY_A=${A.privateKey}\nBAD_KEY=not-a-key-${hexOf(B).slice(0, 10)}\n`);
  chmodSync(f, 0o600);
  let n = 0;
  /** One run of the copied with-key, with a TMPDIR of its own that holds the folder of a helper that died (pid 999999):
   *  with-key removes such a folder only once it has read its keys, so that folder gone means a key was read. */
  const run = (keyName) => {
    n += 1;
    const tmp = folder(join(base, `tmp-${n}`));
    const dead = folder(join(tmp, 'with-key-999999-witness'));
    const marker = join(base, `ran-${n}`);
    const r = spawnSync(process.execPath, [join(tree, 'scripts', 'with-key.mjs'), '--key-file', f, '--key', keyName, '--',
      process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`],
    { cwd: base, encoding: 'utf8', env: { ...process.env, TMPDIR: tmp } });
    return { r, ran: existsSync(marker), keyRead: !existsSync(dead), out: r.stdout + r.stderr };
  };
  return {
    tree, modules, ethers: join(modules, 'ethers'), run,
    cleanup: () => { spawnSync('chmod', ['-R', 'u+rwx', base]); rmSync(base, { recursive: true, force: true }); },
  };
}

test('residual 2: the folder of the ethers module with-key loads is walked under rule F before any key is read: writable by group or others, or under such a folder, it is refused', async (t) => {
  const fixture = ethersTree();
  try {
    // control: the copied tree as made reads the key and runs the command, so each witness below can say yes
    const ok = fixture.run('KEY_A');
    assert.equal(ok.r.status, 0, `fixture: the copied tree does not run with-key (exit ${ok.r.status}): ${ok.out}`);
    assert.ok(ok.ran, 'fixture: the command did not run in the copied tree');
    assert.ok(ok.keyRead, "fixture: an accepted run left the dead helper's folder, so that witness cannot see a key read");
    assert.ok(ok.r.stderr.includes(`signer KEY_A ${A.address}`), `fixture: no signer line in an accepted run: ${ok.out}`);
    // [label, the folder made unsafe, its mode, the key named, the folder the refusal must name]
    const cases = [
      ['the ethers folder group-writable (775)', fixture.ethers, 0o775, 'KEY_A', fixture.ethers],
      ['the ethers folder writable by others (757)', fixture.ethers, 0o757, 'KEY_A', fixture.ethers],
      ['node_modules, the folder above ethers, group-writable (775)', fixture.modules, 0o775, 'KEY_A', fixture.modules],
      // a key whose value with-key refuses when it reads it: a refusal that names the ethers folder came before the read
      ['the ethers folder group-writable, with a key with-key would refuse on reading it', fixture.ethers, 0o775, 'BAD_KEY', fixture.ethers],
    ];
    for (const [label, dir, mode, key, named] of cases) {
      await t.test(label, () => {
        chmodSync(dir, mode);
        let res;
        try { res = fixture.run(key); } finally { chmodSync(dir, 0o755); }
        const { r, ran, keyRead, out } = res;
        assert.equal(r.status, 2, `${label}: exit ${r.status}, an unsafe ethers folder must be refused (exit 2): ${out}`);
        assert.ok(!ran, `${label}: the command ran`);
        assert.ok(!r.stderr.includes('signer '), `${label}: with-key derived a signer before it refused`);
        assert.ok(!keyRead, `${label}: with-key read the keys (it removed the dead helper's folder) before it refused`);
        const last = r.stderr.trim().split('\n').at(-1) ?? '';
        assert.match(last, /^with-key: refused: /, `${label}: the last line is not with-key's refusal: ${last}`);
        assert.ok(last.includes(named), `${label}: the refusal does not name the unsafe folder ${named}: ${last}`);
        assert.ok(!out.toLowerCase().includes(hexOf(A).slice(0, 10).toLowerCase()), `${label}: a key fragment shown`);
      });
    }
    const again = fixture.run('KEY_A');
    assert.equal(again.r.status, 0, `the tree restored to mode 755 was refused (exit ${again.r.status}): ${again.out}`);
  } finally { fixture.cleanup(); }
});

// R2b-3b part 2, the owner's ruling Q1 (2026-12-12): ethers loads after the walk. with-key.mjs imported ethers
// statically, so a module planted in node_modules ran, in the process that then decrypts the key, before any check.
// Contract: run directly, with-key loads no ethers module before it has walked under rule F (cheminSur) the folder of the
// ethers package it will load and the folder of each package of ethers' package.json dependencies as resolved from that
// folder (node's lookup: ethers/node_modules first, then the node_modules folders above it); imported as a module for
// cheminSur and fichierSur, it loads no ethers at all. The fixture is a tree of its own laid out as this repository: the
// modules of scripts/ and examples/corridor-fx/ copied at their paths, and a node_modules folder holding a full copy of
// each package of this worktree. In the copies of ethers and @noble/hashes, the modules every import of them reaches
// (ethers' index.js and _version.js, @noble/hashes' utils.js, in their ESM and CommonJS builds) end with a planted line
// that appends its name to a marker file outside the tree: no line in the marker after a run means no planted code ran.

/** Appends to a module a line that records in `marker` that it was loaded, in the module's own syntax (an ESM binding
 *  of its own per plant, so a module planted twice still parses). */
let plants = 0;
function plant(file, marker, label, esm) {
  assert.ok(existsSync(file), `fixture: ${file} does not exist, a plant there would prove nothing`);
  const binding = `plantedAppend${++plants}`;
  appendFileSync(file, esm
    ? `\nimport { appendFileSync as ${binding} } from 'node:fs';\n${binding}(${JSON.stringify(marker)}, ${JSON.stringify(`${label}\n`)});\n`
    : `\nrequire('node:fs').appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(`${label}\n`)});\n`);
}
function plantEthers(dir, marker, label = 'ethers') {
  for (const build of ['lib.esm', 'lib.commonjs']) {
    for (const m of ['index.js', '_version.js']) plant(join(dir, build, m), marker, `${label} ${build}/${m}`, build === 'lib.esm');
  }
}
function plantNobleHashes(dir, marker, label = '@noble/hashes') {
  plant(join(dir, 'esm', 'utils.js'), marker, `${label} esm/utils.js`, true);
  plant(join(dir, 'utils.js'), marker, `${label} utils.js`, false);
}

/** The modules of scripts/ and examples/corridor-fx/ (tests excepted), copied at their paths under `tree`. */
function copyModules(tree) {
  for (const rel of ['scripts', join('examples', 'corridor-fx')]) {
    mkdirSync(join(tree, rel), { recursive: true });
    for (const name of readdirSync(join(RACINE, rel))) {
      if (!name.endsWith('.mjs') || name.endsWith('.test.mjs')) continue;
      copyFileSync(join(RACINE, rel, name), join(tree, rel, name));
    }
  }
}

function plantedTree() {
  const base = walkBase();
  const tree = folder(join(base, 'tree'));
  copyModules(tree);
  const modules = folder(join(tree, 'node_modules'));
  for (const name of readdirSync(join(RACINE, 'node_modules'))) {
    if (name.startsWith('.')) continue; // npm's own lock file
    cpSync(join(RACINE, 'node_modules', name), join(modules, name), { recursive: true });
  }
  const marker = join(base, 'loaded');
  const ethers = join(modules, 'ethers');
  plantEthers(ethers, marker);
  plantNobleHashes(join(modules, '@noble', 'hashes'), marker);
  normalize(tree);
  const keys = folder(join(base, 'keys'));
  const f = join(keys, 'keys');
  writeFileSync(f, `KEY_A=${A.privateKey}\n`);
  chmodSync(f, 0o600);
  let n = 0;
  /** One run of the copied with-key, with a TMPDIR of its own holding the folder of a helper that died (pid 999999):
   *  with-key removes such a folder only once it has read its keys, so that folder gone means a key was read. */
  const run = () => {
    n += 1;
    const tmp = folder(join(base, `tmp-${n}`));
    const dead = folder(join(tmp, 'with-key-999999-witness'));
    const ran = join(base, `ran-${n}`);
    const r = spawnSync(process.execPath, [join(tree, 'scripts', 'with-key.mjs'), '--key-file', f, '--key', 'KEY_A', '--',
      process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(ran)}, 'x')`],
    { cwd: base, encoding: 'utf8', env: { ...process.env, TMPDIR: tmp } });
    return { r, ran: existsSync(ran), keyRead: !existsSync(dead), out: r.stdout + r.stderr };
  };
  return {
    base, tree, modules, ethers, keys, keyFile: f, marker, run,
    loaded: () => (existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean) : []),
    forget: () => rmSync(marker, { force: true }),
    cleanup: () => { spawnSync('chmod', ['-R', 'u+rwx', base]); rmSync(base, { recursive: true, force: true }); },
  };
}

/** A run of the planted tree refused for the folder `dir`: exit 2, no command, no planted line, no key read, the last
 *  line with-key's refusal naming `dir`. */
function refusedForFolder(fx, { r, ran, keyRead, out }, dir, what,
  need = 'a group-writable folder of the ethers with-key loads, or of one of its dependencies, must be refused') {
  assert.equal(r.status, 2, `${what}: exit ${r.status}, ${need} (exit 2): ${out}`);
  assert.ok(!ran, `${what}: the command ran`);
  assert.deepEqual(fx.loaded(), [], `${what}: a planted module ran: ethers or a dependency was loaded before the walk refused`);
  assert.ok(!r.stderr.includes('signer '), `${what}: with-key derived a signer before it refused`);
  assert.ok(!keyRead, `${what}: with-key read the keys (it removed the dead helper's folder) before it refused`);
  const last = r.stderr.trim().split('\n').at(-1) ?? '';
  assert.match(last, /^with-key: refused: /, `${what}: the last line is not with-key's refusal: ${last}`);
  assert.ok(last.includes(dir), `${what}: the refusal does not name the unsafe folder ${dir}: ${last}`);
  assert.ok(!out.toLowerCase().includes(hexOf(A).slice(0, 10).toLowerCase()), `${what}: a key fragment shown`);
}

test('Q1: run directly, with-key walks the ethers it will load and each dependency of ethers, as resolved from its folder, before any ethers module loads: a planted module in a group-writable folder never runs', async (t) => {
  const fx = plantedTree();
  try {
    // the dependencies are read from the package itself: the contract names every package of ethers' package.json
    // dependencies, the owner at least these three
    const deps = Object.keys(JSON.parse(readFileSync(join(fx.ethers, 'package.json'), 'utf8')).dependencies ?? {}).sort();
    for (const named of ['@noble/curves', '@noble/hashes', 'aes-js']) assert.ok(deps.includes(named), `fixture: ethers' package.json does not name ${named} among its dependencies`);
    for (const d of deps) assert.ok(lstatSync(join(fx.modules, d)).isDirectory(), `fixture: ${d} is not a folder of the tree's node_modules`);
    assert.ok(!existsSync(join(fx.ethers, 'node_modules')), 'fixture: the copied ethers carries a node_modules of its own; the cases below assume it does not');
    // control: the tree as made runs the command, and the planted lines run when ethers loads, so an empty marker below
    // means that no planted module ran
    const ok = fx.run();
    assert.equal(ok.r.status, 0, `fixture: the planted tree does not run with-key (exit ${ok.r.status}): ${ok.out}`);
    assert.ok(ok.ran && ok.keyRead, `fixture: the accepted run did not run the command or did not read the key: ${ok.out}`);
    const seen = fx.loaded();
    assert.ok(seen.some((l) => l.startsWith('ethers ')), `fixture: the planted ethers did not run when with-key loaded ethers: ${JSON.stringify(seen)}`);
    assert.ok(seen.some((l) => l.startsWith('@noble/hashes ')), `fixture: the planted @noble/hashes did not run when with-key loaded ethers: ${JSON.stringify(seen)}`);
    const cases = [
      ['the ethers folder', fx.ethers],
      ...deps.map((d) => [`the folder of ${d}, a dependency of ethers`, join(fx.modules, d)]),
      ['the scope folder @noble, above @noble/curves and @noble/hashes', join(fx.modules, '@noble')],
    ];
    for (const [what, dir] of cases) {
      await t.test(`${what} group-writable (775)`, () => {
        fx.forget();
        const mode = lstatSync(dir).mode & 0o7777;
        chmodSync(dir, 0o775);
        let res;
        try { res = fx.run(); } finally { chmodSync(dir, mode); }
        refusedForFolder(fx, res, dir, `${what} group-writable`);
      });
    }
    // node resolves a dependency of ethers from ethers' own folder first: a copy nested in ethers/node_modules is the one
    // it loads, whatever the folder of the same name at the top of node_modules
    await t.test('a copy of @noble/hashes nested in ethers/node_modules, the one node loads for ethers, group-writable (775)', () => {
      const nested = join(fx.ethers, 'node_modules', '@noble', 'hashes');
      mkdirSync(dirname(nested), { recursive: true });
      cpSync(join(fx.modules, '@noble', 'hashes'), nested, { recursive: true });
      plantNobleHashes(nested, fx.marker, 'nested @noble/hashes');
      normalize(fx.tree);
      try {
        fx.forget();
        const control = fx.run();
        assert.equal(control.r.status, 0, `fixture: the tree with a nested @noble/hashes does not run (exit ${control.r.status}): ${control.out}`);
        assert.ok(fx.loaded().some((l) => l.startsWith('nested @noble/hashes ')), 'fixture: node did not load the nested copy for ethers, so the case proves nothing');
        fx.forget();
        chmodSync(nested, 0o775);
        let res;
        try { res = fx.run(); } finally { chmodSync(nested, 0o755); }
        refusedForFolder(fx, res, nested, 'the nested @noble/hashes group-writable');
      } finally { spawnSync('chmod', ['-R', 'u+rwx', join(fx.ethers, 'node_modules')]); rmSync(join(fx.ethers, 'node_modules'), { recursive: true, force: true }); }
    });
    fx.forget();
    const again = fx.run();
    assert.equal(again.r.status, 0, `the planted tree restored was refused (exit ${again.r.status}): ${again.out}`);
  } finally { fx.cleanup(); }
});

test('Q1: imported as a module for cheminSur and fichierSur, with-key.mjs loads no ethers module', () => {
  const fx = plantedTree();
  try {
    // control: run as the entry point, the same copy loads the planted ethers, so the witness can say yes
    const ok = fx.run();
    assert.equal(ok.r.status, 0, `fixture: the planted tree does not run with-key (exit ${ok.r.status}): ${ok.out}`);
    assert.ok(fx.loaded().some((l) => l.startsWith('ethers ')), `fixture: the planted ethers did not run when with-key ran: ${JSON.stringify(fx.loaded())}`);
    fx.forget();
    const url = pathToFileURL(join(fx.tree, 'scripts', 'with-key.mjs')).href;
    const child = `const m = await import(${JSON.stringify(url)});
const dir = m.cheminSur(${JSON.stringify(fx.keys)});
const file = m.fichierSur(${JSON.stringify(fx.keyFile)});
process.stdout.write(JSON.stringify({ dir, file }));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', child], { cwd: fx.base, encoding: 'utf8', env: { ...process.env } });
    assert.equal(r.status, 0, `importing the copied with-key.mjs exited ${r.status}: ${r.stdout}${r.stderr}`);
    const physical = realpathSync.native(fx.keys); // the kernel's answer
    assert.deepEqual(JSON.parse(r.stdout || '{}'), { dir: physical, file: join(physical, 'keys') }, 'cheminSur or fichierSur did not answer the physical paths');
    assert.deepEqual(fx.loaded(), [], 'importing with-key.mjs for cheminSur and fichierSur loaded ethers (a planted module ran)');
  } finally { fx.cleanup(); }
});

// R2b-3b part 3, gap 2 (reported by the developer, ruled by the lead): the walk of Q1 checks each package's folder path
// only, so a folder or a module inside ethers, or inside a dependency of ethers, that group or others may write is
// loaded. Contract: every folder and file inside the ethers package and inside each of its dependencies' packages (a
// node_modules nested in ethers included) belongs to the user or root and is writable by neither group nor others,
// checked before any of their code loads and before any key is read; the refusal names it.
const INSIDE = 'a folder or file inside the ethers package, or inside the package of one of its dependencies, that group or others may write must be refused';

test('part 3, gap 2: run directly, with-key refuses a folder or a module inside ethers or inside a dependency of ethers that group or others may write, before any of their code loads; the same tree with modes 755 and 644 runs', async (t) => {
  const fx = plantedTree();
  try {
    // control: the planted tree as made (folders 755, files 644) runs, and its planted lines run when ethers loads
    const ok = fx.run();
    assert.equal(ok.r.status, 0, `fixture: the planted tree does not run with-key (exit ${ok.r.status}): ${ok.out}`);
    assert.ok(ok.ran && ok.keyRead, `fixture: the accepted run did not run the command or did not read the key: ${ok.out}`);
    const seen = fx.loaded();
    assert.ok(seen.some((l) => l.startsWith('ethers ')) && seen.some((l) => l.startsWith('@noble/hashes ')), `fixture: the planted modules did not run in the accepted run: ${JSON.stringify(seen)}`);
    const hashes = join(fx.modules, '@noble', 'hashes');
    const cases = [
      ['a folder inside ethers, lib.esm, group-writable (775)', join(fx.ethers, 'lib.esm'), 0o775],
      ['a module inside ethers, lib.esm/_version.js, group-writable (664)', join(fx.ethers, 'lib.esm', '_version.js'), 0o664],
      ['a folder inside @noble/hashes, esm, group-writable (775)', join(hashes, 'esm'), 0o775],
      ['a module inside @noble/hashes, esm/utils.js, writable by others (646)', join(hashes, 'esm', 'utils.js'), 0o646],
    ];
    for (const [what, path, unsafe] of cases) {
      await t.test(what, () => {
        fx.forget();
        const mode = lstatSync(path).mode & 0o7777;
        assert.equal(mode & 0o022, 0, `fixture: ${path} is already writable by group or others`);
        chmodSync(path, unsafe);
        let res;
        try { res = fx.run(); } finally { chmodSync(path, mode); }
        refusedForFolder(fx, res, path, what, INSIDE);
      });
    }
    await t.test('a folder inside a copy of @noble/hashes nested in ethers/node_modules, esm, group-writable (775)', () => {
      const nested = join(fx.ethers, 'node_modules', '@noble', 'hashes');
      mkdirSync(dirname(nested), { recursive: true });
      cpSync(hashes, nested, { recursive: true });
      plantNobleHashes(nested, fx.marker, 'nested @noble/hashes');
      normalize(fx.tree);
      try {
        fx.forget();
        const control = fx.run();
        assert.equal(control.r.status, 0, `fixture: the tree with a nested @noble/hashes does not run (exit ${control.r.status}): ${control.out}`);
        assert.ok(fx.loaded().some((l) => l.startsWith('nested @noble/hashes ')), 'fixture: node did not load the nested copy for ethers, so the case proves nothing');
        fx.forget();
        const inner = join(nested, 'esm');
        chmodSync(inner, 0o775);
        let res;
        try { res = fx.run(); } finally { chmodSync(inner, 0o755); }
        refusedForFolder(fx, res, inner, 'esm inside the nested @noble/hashes group-writable', INSIDE);
      } finally { spawnSync('chmod', ['-R', 'u+rwx', join(fx.ethers, 'node_modules')]); rmSync(join(fx.ethers, 'node_modules'), { recursive: true, force: true }); }
    });
    fx.forget();
    const again = fx.run();
    assert.equal(again.r.status, 0, `the planted tree restored to its modes was refused (exit ${again.r.status}): ${again.out}`);
  } finally { fx.cleanup(); }
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-3b round 3, the lead's ruling R3 (the reviewer's finding 3 on c980fbc2): the link rule inside a walked package and
// the check that ethers resolves inside the folder walked had no test (a link rule that accepts every link kept every test
// green). Contract: a link inside the ethers package, or inside the package of one of its dependencies, that leads
// outside that package (to a module outside the tree, to a copy beside it, or into another package that is walked on its
// own) is refused before any key and before any of their code loads, naming the link; a link that stays inside its
// package (relative or absolute, to a file or a folder) is accepted; an ethers whose entry resolves outside the folder
// walked (its package.json main leads out of it, no link on the way: measured on node 20.20.2, node's ESM resolver takes
// such a main) is refused before any of it loads. Where each bad link or entry leads, a planted module would leave a line
// in the marker if it were loaded. Each case runs on a planted tree of its own.

/** A folder `dir` holding an ES module `name` with `text`, the folder marked "type": "module" as ethers' lib.esm is. */
function esmModule(dir, name, text) {
  if (!existsSync(dir)) folder(dir);
  writeFileSync(join(dir, 'package.json'), '{ "type": "module" }\n');
  writeFileSync(join(dir, name), text);
  return join(dir, name);
}

const ETHERS_VERSION = 'export const version = "6.17.0";\n';

test('R3: a link inside ethers or inside a dependency of ethers that stays inside its package, relative or absolute, to a file or a folder, is accepted', () => {
  const fx = plantedTree();
  try {
    const esm = join(fx.ethers, 'lib.esm');
    const hashesEsm = join(fx.modules, '@noble', 'hashes', 'esm');
    // a relative link to a file, a relative link to a folder, an absolute link to a folder, all inside ethers; an absolute
    // link to a file inside @noble/hashes
    renameSync(join(esm, '_version.js'), join(esm, 'version-inside.js'));
    symlinkSync('version-inside.js', join(esm, '_version.js'));
    renameSync(join(esm, 'wordlists'), join(esm, 'wordlists-inside'));
    symlinkSync('wordlists-inside', join(esm, 'wordlists'));
    renameSync(join(esm, 'abi'), join(esm, 'abi-inside'));
    symlinkSync(join(esm, 'abi-inside'), join(esm, 'abi'));
    renameSync(join(hashesEsm, 'cryptoNode.js'), join(hashesEsm, 'cryptoNode-inside.js'));
    symlinkSync(join(hashesEsm, 'cryptoNode-inside.js'), join(hashesEsm, 'cryptoNode.js'));
    const res = fx.run();
    assert.equal(res.r.status, 0, `links that stay inside their package were refused (exit ${res.r.status}): ${res.out}`);
    assert.ok(res.ran && res.keyRead, `the command did not run or the key was not read: ${res.out}`);
    assert.ok(fx.loaded().includes('ethers lib.esm/_version.js'), `fixture: the module behind the link lib.esm/_version.js did not load: ${JSON.stringify(fx.loaded())}`);
  } finally { fx.cleanup(); }
});

test('R3: a link inside ethers or inside a dependency of ethers that leads outside its package is refused before any key and before any of their code loads, naming the link', async (t) => {
  // label; set(fx): makes the link, plants what it leads to, returns the link's path
  const cases = [
    ['a module inside ethers, lib.esm/_version.js, replaced by a link to a module outside the tree', (fx) => {
      const target = esmModule(join(fx.base, 'outside-version'), '_version.js', ETHERS_VERSION);
      plant(target, fx.marker, 'outside _version.js', true);
      const link = join(fx.ethers, 'lib.esm', '_version.js');
      rmSync(link);
      symlinkSync(target, link);
      return link;
    }],
    // the copy lies in node_modules beside ethers, where its own imports of ethers' dependencies resolve, so that it would
    // load (a copy outside the tree fails to link and runs nothing, which would leave the marker empty either way)
    ['a folder inside ethers, lib.esm/wordlists, replaced by a relative link to a copy of it beside the package, in node_modules', (fx) => {
      const copy = join(fx.modules, 'ethers-esm-copy');
      cpSync(join(fx.ethers, 'lib.esm'), copy, { recursive: true });
      plant(join(copy, 'wordlists', 'index.js'), fx.marker, 'copied wordlists/index.js', true);
      const link = join(fx.ethers, 'lib.esm', 'wordlists');
      rmSync(link, { recursive: true });
      symlinkSync(join('..', '..', 'ethers-esm-copy', 'wordlists'), link);
      assert.equal(realpathSync(link), realpathSync(join(copy, 'wordlists')), 'fixture: the link does not reach the copy');
      return link;
    }],
    ['a module inside @noble/hashes, esm/cryptoNode.js, replaced by a link to a module outside the tree', (fx) => {
      const hashesEsm = join(fx.modules, '@noble', 'hashes', 'esm');
      const target = esmModule(join(fx.base, 'outside-crypto'), 'cryptoNode.js', readFileSync(join(hashesEsm, 'cryptoNode.js')));
      plant(target, fx.marker, 'outside cryptoNode.js', true);
      const link = join(hashesEsm, 'cryptoNode.js');
      rmSync(link);
      symlinkSync(target, link);
      return link;
    }],
    ["a module inside ethers, lib.esm/_version.js, replaced by a relative link into @noble/hashes, a package walked on its own: outside ethers' package", (fx) => {
      const target = join(fx.modules, '@noble', 'hashes', 'esm', 'ethers-version.js');
      writeFileSync(target, ETHERS_VERSION);
      plant(target, fx.marker, '@noble/hashes esm/ethers-version.js', true);
      const link = join(fx.ethers, 'lib.esm', '_version.js');
      rmSync(link);
      symlinkSync(join('..', '..', '@noble', 'hashes', 'esm', 'ethers-version.js'), link);
      assert.equal(realpathSync(link), realpathSync(target), 'fixture: the link does not reach the module in @noble/hashes');
      return link;
    }],
  ];
  for (const [label, set] of cases) {
    await t.test(label, () => {
      const fx = plantedTree();
      try {
        const link = set(fx);
        normalize(fx.tree);
        fx.forget();
        refusedForFolder(fx, fx.run(), link, label, 'a link that leads outside its package must be refused, naming it');
      } finally { fx.cleanup(); }
    });
  }
});

test("R3: an ethers whose entry resolves outside the folder walked (its package.json main leads out of it, no link on the way) is refused before any key and before any of it loads", () => {
  const fx = plantedTree();
  try {
    // the module the entry leads to records that it loaded, then hands over the planted ethers, so that a run that loaded
    // it would otherwise succeed
    const evil = folder(join(fx.modules, 'evil-ethers'), 0o755);
    writeFileSync(join(evil, 'index.mjs'), `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(fx.marker)}, 'evil-ethers index.mjs\\n');\nexport * from '../ethers/lib.esm/index.js';\n`);
    const manifest = join(fx.ethers, 'package.json');
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    delete pkg.exports;
    pkg.main = '../evil-ethers/index.mjs';
    writeFileSync(manifest, JSON.stringify(pkg, null, 2) + '\n');
    normalize(fx.tree);
    const resolved = spawnSync(process.execPath, ['--input-type=module', '-e', "process.stdout.write(import.meta.resolve('ethers'))"],
      { cwd: join(fx.tree, 'scripts'), encoding: 'utf8', env: { ...process.env } });
    assert.equal(resolved.status, 0, `fixture: node does not resolve ethers in the tree: ${resolved.stderr}`);
    assert.equal(realpathSync(fileURLToPath(resolved.stdout)), realpathSync(join(evil, 'index.mjs')), 'fixture: node does not resolve ethers to the module outside its folder');
    fx.forget();
    const { r, ran, keyRead, out } = fx.run();
    const what = 'an ethers whose main leads outside its folder';
    assert.equal(r.status, 2, `${what}: exit ${r.status}, an ethers that resolves outside the folder walked must be refused (exit 2): ${out}`);
    assert.ok(!ran, `${what}: the command ran`);
    assert.deepEqual(fx.loaded(), [], `${what}: a planted module ran: the module ethers resolves to was loaded`);
    assert.ok(!r.stderr.includes('signer '), `${what}: with-key derived a signer before it refused`);
    assert.ok(!keyRead, `${what}: with-key read the keys (it removed the dead helper's folder) before it refused`);
    const last = r.stderr.trim().split('\n').at(-1) ?? '';
    assert.match(last, /^with-key: refused: /, `${what}: the last line is not with-key's refusal: ${last}`);
    assert.ok(last.includes(fx.ethers) || last.includes(evil), `${what}: the refusal names neither the ethers folder nor the module it resolves to: ${last}`);
  } finally { fx.cleanup(); }
});

// R2b-3b round 3, the lead's ruling R4 (the reviewer's finding 4): ws, a dependency of ethers, calls require('bufferutil')
// at load unless WS_NO_BUFFER_UTIL is set, and require('utf-8-validate') unless WS_NO_UTF_8_VALIDATE is set or node has
// buffer.isUtf8 (ws 8.21.0); node looks those up in the folders above the tree, which the walk never reaches (measured on
// node 20.20.2: a bufferutil planted above the tree loads when ethers is imported). Contract: both variables read "1"
// when loadEthers imports ethers. ws's two modules record, where they read them, the values the variables hold.

/** ws's two modules that read the variables, planted to record in `marker` the values they hold where ws reads them; and
 *  a bufferutil in `above`/node_modules, on node's lookup path from the tree's node_modules/ws, that records it loaded. */
function plantWs(modules, above, marker) {
  for (const m of ['buffer-util.js', 'validation.js']) {
    const file = join(modules, 'ws', 'lib', m);
    assert.ok(existsSync(file), `fixture: ${file} does not exist, a plant there would prove nothing`);
    appendFileSync(file, `\nrequire('node:fs').appendFileSync(${JSON.stringify(marker)}, 'ws ${m} ' + JSON.stringify([process.env.WS_NO_BUFFER_UTIL ?? null, process.env.WS_NO_UTF_8_VALIDATE ?? null]) + '\\n');\n`);
  }
  const bufferutil = join(above, 'node_modules', 'bufferutil');
  mkdirSync(bufferutil, { recursive: true });
  writeFileSync(join(bufferutil, 'package.json'), JSON.stringify({ name: 'bufferutil', version: '4.0.9', main: 'index.js' }));
  writeFileSync(join(bufferutil, 'index.js'), `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'bufferutil loaded from above the tree\\n');\nmodule.exports = { mask() {}, unmask() {} };\n`);
}
const BUFFERUTIL_LOADED = 'bufferutil loaded from above the tree';

test('R4: run directly, with-key loads ethers with WS_NO_BUFFER_UTIL and WS_NO_UTF_8_VALIDATE at "1": a bufferutil planted above the tree never loads', () => {
  assert.equal(process.env.WS_NO_BUFFER_UTIL, undefined, 'fixture: the test runs with WS_NO_BUFFER_UTIL set, the run would prove nothing');
  const fx = plantedTree();
  try {
    plantWs(fx.modules, fx.base, fx.marker);
    normalize(fx.tree);
    // control: ethers imported from the tree without the variables loads the planted bufferutil, so the witness can say yes
    const direct = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(join(fx.ethers, 'lib.esm', 'index.js')).href)});`],
      { cwd: fx.base, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } });
    assert.equal(direct.status, 0, `fixture: ethers does not import from the tree: ${direct.stderr}`);
    const before = fx.loaded();
    assert.ok(before.includes(BUFFERUTIL_LOADED), `fixture: the bufferutil above the tree did not load when ethers was imported without the variables: ${JSON.stringify(before)}`);
    assert.ok(before.includes('ws buffer-util.js [null,null]'), `fixture: ws did not record the variables unset: ${JSON.stringify(before)}`);
    fx.forget();
    const res = fx.run();
    assert.equal(res.r.status, 0, `with-key did not run with the planted ws (exit ${res.r.status}): ${res.out}`);
    assert.ok(res.ran && res.keyRead, `the command did not run or the key was not read: ${res.out}`);
    const seen = fx.loaded();
    const ws = seen.filter((l) => l.startsWith('ws '));
    assert.ok(seen.some((l) => l.startsWith('ethers ')) && ws.length >= 2, `fixture: ethers or ws did not load: ${JSON.stringify(seen)}`);
    assert.ok(!seen.includes(BUFFERUTIL_LOADED), `a bufferutil found above the tree loaded in with-key, the process that holds the decrypted key: WS_NO_BUFFER_UTIL was not "1" (${JSON.stringify(ws)})`);
    assert.deepEqual(ws.filter((l) => !l.endsWith(' ["1","1"]')), [], 'ws read WS_NO_BUFFER_UTIL and WS_NO_UTF_8_VALIDATE as something else than "1" when with-key loaded ethers');
  } finally { fx.cleanup(); }
});
