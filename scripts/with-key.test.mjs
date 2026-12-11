// Witness of scripts/with-key.mjs, the one way a script of this repository signs with a key (trust rule F): keys are
// read by NAME from a key file under trust rule C, each becomes an encrypted keystore in a private temporary folder,
// and the command runs with ETH_KEYSTORE and ETH_PASSWORD (a password FILE, as Foundry reads it) in its environment.
// No key reaches a command line, an environment variable or an output. The keys here are random, made by the test.
// Run: node --test scripts/with-key.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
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
    const r = lancer(['--env-file', k.f, '--key', 'KEY_A', '--key', 'KEY_B', '--', process.execPath, '--input-type=module', '-e', CHILD],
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
    const r = lancer(['--env-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', 'process.exit(7)']);
    assert.equal(r.status, 7, r.stderr);
  } finally { k.cleanup(); }
});

test('every refusal exits 2 before the command runs, and shows no key', () => {
  const cases = [
    ['no key file named', (k) => ['--key', 'KEY_A', '--']],
    ['no key named', (k) => ['--env-file', k.f, '--']],
    ['no command', (k) => ['--env-file', k.f, '--key', 'KEY_A']],
    ['a malformed value', (k) => ['--env-file', k.f, '--key', 'BAD_KEY', '--']],
    ['a missing name', (k) => ['--env-file', k.f, '--key', 'MISSING_KEY', '--']],
    ['a key file readable by others', (k) => (chmodSync(k.f, 0o644), ['--env-file', k.f, '--key', 'KEY_A', '--'])],
    ['a key file in a folder others may write', (k) => (chmodSync(k.d, 0o777), ['--env-file', k.f, '--key', 'KEY_A', '--'])],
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
    const r = lancer(['--env-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', '0'], { TMPDIR: open });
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
    const r = lancer(['--env-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', '0'], { TMPDIR: tmp });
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
    const r = lancer(['--env-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', child],
      { OTHER_PRIVATE_KEY: B.privateKey, SOME_MNEMONIC: 'test test test', deployer_private_key: B.privateKey });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(report, 'utf8')), []);
  } finally { k.cleanup(); }
});

test('a command ended by a signal gives 128 plus the signal number', () => {
  const k = keyFile();
  try {
    const r = lancer(['--env-file', k.f, '--key', 'KEY_A', '--', process.execPath, '-e', "process.kill(process.pid, 'SIGTERM')"]);
    assert.equal(r.status, 143, r.stderr);
  } finally { k.cleanup(); }
});

test('a key file under a sticky folder of root is accepted', { skip: !existsSync('/tmp') && 'no /tmp' }, () => {
  const d = mkdtempSync('/tmp/with-key-test-');
  try {
    chmodSync(d, 0o700);
    const f = join(d, 'keys');
    writeFileSync(f, `KEY_A=${A.privateKey}\n`); chmodSync(f, 0o600);
    const r = lancer(['--env-file', f, '--key', 'KEY_A', '--', process.execPath, '-e', '0']);
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
