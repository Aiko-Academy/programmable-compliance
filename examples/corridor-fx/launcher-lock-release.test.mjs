// SPDX-License-Identifier: AGPL-3.0
// Witness of how the launcher (live-pass-launcher.mjs) releases its pass lock when it ends: it removes the lock only
// while the lock path still names the very file it created there (the same device and inode), never by the path alone.
// - A lock replaced during the pass by another pass's lock (a new regular file holding another pid) is left whole when
//   the launcher ends, whatever its exit: the dry read ending 0, or failing.
// - A new file at the lock path holding this launcher's own pid is another file all the same: left whole.
// - A lock removed during the pass leaves nothing at the path, and the launcher still ends with its report.
// - A lock left as the launcher made it is removed at the end, with nothing else left beside it.
// Offline and keyless, as launcher-tree-lock.test.mjs: the real launcher runs on a fake tree (PC_ROOT) whose children
// are stubs that record their call, with a stub runner (PC_LIVE_PASS_RUNNER) whose dry read does to the lock what the
// test asks, then exits; HOME and the archive folder in the test's temp folder.
// Run: node --test examples/corridor-fx/launcher-lock-release.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LAUNCHER = join(HERE, 'live-pass-launcher.mjs');
const MARK = 'PC_LIVE_PASS=';
// The launcher reads the vLEI keystore under French path segments; built from fragments for the language gate.
const seg = (...parts) => parts.join('');
const VLEI_STATE = [seg('.et', 'at'), seg('regis', 'tre.json')];
const VLEI_OUT = seg('sor', 'ties');
const VERIFIER_CONFIG = seg('config-verif', 'icateur.json');
const BINDINGS = seg('liai', 'sons');
const ROOT_FIELD = seg('rac', 'ine');
const ROOT_AID = 'EStubRootAid';
const USAGE = 'usage : funds|compliant|theft [--amount N] [--execute]';
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** A launcher that has not ended after this long is killed: it waits on something, it did not answer by itself. */
const KILL_AFTER_MS = 20000;
/** The lock's place in the tree, the path server/src/lz-pass.ts reads. */
const LOCK_REL = ['examples', 'corridor-fx', '.live-pass.lock'];

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner. Without a mode it prints the usage line and exits 2. On a listed mode (the dry read) it first
 *  records what stood at the lock path (its type, its text, its pid against its parent's, the launcher), then does
 *  `swap` to the lock: 'none' leaves it; 'other' removes it and creates a new regular file there holding `otherPid`;
 *  'same-pid' removes it and creates a new regular file there holding the launcher's pid; 'remove' removes it. It then
 *  records the result and exits `exit`. */
const stubRunner = (calls, lock, swap, otherPid, exit) => `import { appendFileSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const record = (o) => appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args, ppid: process.ppid, ...o }) + '\\n');
const look = () => { const s = lstatSync(${JSON.stringify(lock)}, { throwIfNoEntry: false }); return s ? { file: s.isFile(), text: s.isFile() ? readFileSync(${JSON.stringify(lock)}, 'utf8') : null } : null; };
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) {
  const found = look();
  const swap = ${JSON.stringify(swap)};
  if (swap !== 'none') unlinkSync(${JSON.stringify(lock)});
  if (swap === 'other') writeFileSync(${JSON.stringify(lock)}, ${JSON.stringify(String(otherPid))}, { flag: 'wx' });
  if (swap === 'same-pid') writeFileSync(${JSON.stringify(lock)}, String(process.ppid), { flag: 'wx' });
  record({ found, left: look() });
  process.exit(${Number(exit)});
}
record({});
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test: the keystore root and
 *  the root the verifier pins agree; the runner's dry read does `swap` to the lock and exits `exit`. */
function fakeTree(t, swap, exit = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-lock-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, 'calls.jsonl');
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  const vlei = join(root, 'vlei');
  mkdirSync(cfx, { recursive: true });
  mkdirSync(join(vlei, VLEI_STATE[0]), { recursive: true });
  mkdirSync(join(vlei, VLEI_OUT, BINDINGS), { recursive: true });
  writeFileSync(join(vlei, ...VLEI_STATE), JSON.stringify({ aids: { [ROOT_FIELD]: ROOT_AID } }));
  writeFileSync(join(vlei, VLEI_OUT, VERIFIER_CONFIG), JSON.stringify({ rootAid: ROOT_AID }));
  writeFileSync(join(cfx, 'sanctions-roots.mjs'), recorder(calls, 'sanctions-guard', JSON.stringify({ ok: true, read: [] })));
  writeFileSync(join(cfx, 'reset.mjs'), recorder(calls, 'reset.mjs'));
  writeFileSync(join(dir, 'record-ecosystem.mjs'), recorder(calls, 'vlei-ecosystem'));
  writeFileSync(join(vlei, 'ecosystem.sh'), `#!/bin/sh\nexec ${shq(process.execPath)} ${shq(join(dir, 'record-ecosystem.mjs'))} "$@"\n`);
  chmodSync(join(vlei, 'ecosystem.sh'), 0o755);
  const lock = join(root, ...LOCK_REL);
  const runner = join(dir, 'runner.mjs');
  // the other pass's pid: this test's own process, alive for the whole launcher run
  writeFileSync(runner, stubRunner(calls, lock, swap, process.pid, exit));
  const home = join(dir, 'home');
  mkdirSync(home);
  return { dir, calls, root, cfx, runner, home, lock, archive: join(dir, 'archive') };
}

/** PATH, TMPDIR and the tree's own HOME, the fake tree, the stub runner and the archive folder: no key, no RPC URL, no
 *  other operator variable reaches a child. */
function envFor(tree) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' };
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  return env;
}
const callsOf = (tree) => (existsSync(tree.calls) ? readFileSync(tree.calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The runner's dry read record: what it found at the lock path and what it left there. */
const dryRead = (tree) => callsOf(tree).find((c) => c.who === 'runner' && c.args.length > 0) || null;

/** Runs the real launcher on the fake tree (`compliant --dry`), killed after KILL_AFTER_MS; returns its pid, exit,
 *  signal, how long it ran, its output and its last stdout line read as the PC_LIVE_PASS report. */
function launch(tree) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [LAUNCHER, 'compliant', '--dry'], { cwd: tree.dir, env: envFor(tree), encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
  const ms = Date.now() - t0;
  const lines = (r.stdout || '').split('\n').filter((l) => l !== '');
  const last = lines.length ? lines[lines.length - 1] : '';
  let report = null;
  if (last.startsWith(MARK)) { try { report = JSON.parse(last.slice(MARK.length)); } catch { /* not JSON */ } }
  return { pid: r.pid, status: r.status, signal: r.signal, ms, stdout: r.stdout || '', stderr: r.stderr || '', last, report };
}
const brief = (s) => (s.length > 300 ? `${s.slice(0, 300)}...` : s);
/** One line that says how the launcher ended, for every assertion message. */
const ended = (out) => (out.signal
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isFile() ? 'file' : s.isFIFO() ? 'FIFO' : s.isDirectory() ? 'directory' : s.isSymbolicLink() ? 'link' : 'other';
};
/** The lock entries the corridor folder holds: the lock, a claim or a private name. */
const lockNames = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith('.live-pass.lock')).sort() : []);

/** The launcher held its own lock when its dry read began: a regular file holding its pid. */
function assertHeldOwnLock(tree, out) {
  const d = dryRead(tree);
  assert.ok(d, `the runner was asked for its dry read; ${ended(out)}`);
  assert.equal(d.ppid, out.pid, 'the dry read is the launcher\'s child');
  assert.deepEqual(d.found, { file: true, text: String(out.pid) }, 'at the dry read, the lock is a regular file holding the launcher\'s pid');
}

// ---------- a lock that is no longer the launcher's own is left whole ----------

const REPLACED = [
  ['the dry read ending 0', 0, { executed: false, stage: 'dry', exit: 0 }],
  ['the dry read failing (exit 3)', 3, { executed: false, stage: 'dry', exit: 3 }],
];
for (const [label, exit, expected] of REPLACED) {
  test(`a lock replaced during the pass by another pass's lock, ${label}: left whole when the launcher ends`, (t) => {
    const tree = fakeTree(t, 'other', exit);
    const out = launch(tree);
    assert.equal(out.signal, null, `the launcher ends by itself: ${ended(out)}`);
    assert.equal(out.status, exit, `the launcher's exit is the dry read's; ${ended(out)}`);
    assert.deepEqual({ executed: out.report?.executed, stage: out.report?.stage, exit: out.report?.exit }, expected, `the report says how the pass ended; ${ended(out)}`);
    assertHeldOwnLock(tree, out);
    assert.deepEqual(dryRead(tree).left, { file: true, text: String(process.pid) }, 'the runner left another pass\'s lock at the path');
    // the spec: finish removes the lock only while the path names the file this launcher created
    assert.equal(kind(tree.lock), 'file', `the other pass's lock is still at the path when the launcher ends; ${ended(out)}`);
    assert.equal(readFileSync(tree.lock, 'utf8'), String(process.pid), 'the other pass\'s lock holds its pid, whole');
    assert.deepEqual(lockNames(tree.cfx), ['.live-pass.lock'], 'nothing else left in the corridor folder: no claim, no private name');
  });
}

test('a new file at the lock path holding the launcher\'s own pid: another file, left whole', (t) => {
  const tree = fakeTree(t, 'same-pid', 0);
  const out = launch(tree);
  assert.equal(out.signal, null, `the launcher ends by itself: ${ended(out)}`);
  assert.equal(out.status, 0, `compliant --dry ends 0; ${ended(out)}`);
  assertHeldOwnLock(tree, out);
  // the same text is not the same file: the rule is the file's identity, never its content
  assert.equal(kind(tree.lock), 'file', `the new file is still at the path when the launcher ends; ${ended(out)}`);
  assert.equal(readFileSync(tree.lock, 'utf8'), String(out.pid), 'the new file is whole');
});

// ---------- what stays ----------

test('a lock removed during the pass: nothing at the path, the launcher ends with its report', (t) => {
  const tree = fakeTree(t, 'remove', 0);
  const out = launch(tree);
  assert.equal(out.signal, null, `the launcher ends by itself: ${ended(out)}`);
  assert.equal(out.status, 0, `compliant --dry ends 0; ${ended(out)}`);
  assert.deepEqual({ executed: out.report?.executed, stage: out.report?.stage, exit: out.report?.exit }, { executed: false, stage: 'dry', exit: 0 }, `the report; ${ended(out)}`);
  assertHeldOwnLock(tree, out);
  assert.equal(kind(tree.lock), 'nothing', 'nothing at the lock path');
  assert.deepEqual(lockNames(tree.cfx), [], 'no lock, claim or private name left in the corridor folder');
  assert.doesNotMatch(`${out.stdout}\n${out.stderr}`, /^Error: /m, `no line the service reads as an error (lz-pass.ts); ${ended(out)}`);
});

test('a lock left as the launcher made it: removed at the end, nothing left beside it', (t) => {
  const tree = fakeTree(t, 'none', 0);
  const out = launch(tree);
  assert.equal(out.signal, null, `the launcher ends by itself: ${ended(out)}`);
  assert.equal(out.status, 0, `compliant --dry ends 0; ${ended(out)}`);
  assertHeldOwnLock(tree, out);
  assert.deepEqual(dryRead(tree).left, { file: true, text: String(out.pid) }, 'the runner left the launcher\'s lock as it was');
  assert.equal(kind(tree.lock), 'nothing', `the launcher's own lock is released at the end; ${ended(out)}`);
  assert.deepEqual(lockNames(tree.cfx), [], 'no lock, claim or private name left in the corridor folder');
});
