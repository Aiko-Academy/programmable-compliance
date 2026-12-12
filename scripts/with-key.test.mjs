// SPDX-License-Identifier: AGPL-3.0
// Witness of scripts/with-key.mjs, the one way a script of this repository signs with a key (trust rule F): keys are
// read by NAME from a key file under trust rule C, each becomes an encrypted keystore in a private temporary folder,
// and the command runs with ETH_KEYSTORE and ETH_PASSWORD (a password FILE, as Foundry reads it) in its environment.
// No key reaches a command line, an environment variable or an output. The keys here are random, made by the test.
// Run: node --test scripts/with-key.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, rmSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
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
