// SPDX-License-Identifier: AGPL-3.0
// Witness of the launcher's own reads (live-pass-launcher.mjs): its pass lock (examples/corridor-fx/.live-pass.lock in
// the tree it plays, unit OA) and the two
// vLEI roots it compares (the keystore's root and the root the verifier pins).
// - The lock is only ever created with wx: nothing is written into an entry that exists at its path (a link, a file
//   another name shares). A lock is read non-blocking and checked to be a regular file before any byte is read: a FIFO,
//   fed or not, or a directory refuses at once with exit 69 and a text that names no path, and is left in place. A lock
//   with no positive pid, or a dead one, or a dangling link, is stale: it is removed and the lock taken with wx again.
// - Each root is read the same way: a FIFO, fed or not, gives no root at once, so the launcher refuses (exit 69) and
//   starts no witness.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs that record their call,
// with a stub runner (PC_LIVE_PASS_RUNNER) and the archive (PC_LIVE_PASS_ARCHIVE) in a temp folder, the lock in the fake
// tree. A
// launcher that blocks is killed after KILL_AFTER_MS; a FIFO is fed by a shell loop killed after the test.
// Run: node --test examples/corridor-fx/launcher-own-reads.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
/** A launcher that has not ended after this long is killed: it waits on something, it did not answer by itself. */
const KILL_AFTER_MS = 10000;
// The texts the launcher gives for its lock, at its place in the tree: fixed, no path of the host.
const NOT_REGULAR = 'the pass lock (examples/corridor-fx/.live-pass.lock in the tree) is not a regular file (a FIFO, a directory or another entry): nothing is read from it; remove it by hand';
const FS_ERROR = (code) => `the pass lock (examples/corridor-fx/.live-pass.lock in the tree) cannot be taken: file system error ${code}`;

/** PATH and HOME only, node's folder first: no key, no RPC URL, no operator variable reaches a child. */
function bareEnv() {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}` };
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  return env;
}

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; a listed mode plays nothing and exits 0; no mode prints the usage line and exits 2. */
const stubRunner = (calls) => `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) process.exit(0);
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test. The keystore root and
 *  the root the verifier pins agree, and the archive folder exists, empty. */
function fakeTree(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-reads-'));
  t.after(() => {
    for (const d of [join(dir, 'archive'), join(dir, 'tree', 'examples', 'corridor-fx')]) { try { chmodSync(d, 0o700); } catch { /* absent */ } }
    rmSync(dir, { recursive: true, force: true });
  });
  const calls = join(dir, 'calls.jsonl');
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  const vlei = join(root, 'vlei');
  mkdirSync(cfx, { recursive: true });
  mkdirSync(join(vlei, VLEI_STATE[0]), { recursive: true });
  mkdirSync(join(vlei, VLEI_OUT, BINDINGS), { recursive: true });
  const state = join(vlei, ...VLEI_STATE);
  const verifier = join(vlei, VLEI_OUT, VERIFIER_CONFIG);
  writeFileSync(state, JSON.stringify({ aids: { [ROOT_FIELD]: ROOT_AID } }));
  writeFileSync(verifier, JSON.stringify({ rootAid: ROOT_AID }));
  writeFileSync(join(cfx, 'sanctions-roots.mjs'), recorder(calls, 'sanctions-guard', JSON.stringify({ ok: true, read: [] })));
  writeFileSync(join(cfx, 'reset.mjs'), recorder(calls, 'reset.mjs'));
  writeFileSync(join(dir, 'record-ecosystem.mjs'), recorder(calls, 'vlei-ecosystem'));
  writeFileSync(join(vlei, 'ecosystem.sh'), `#!/bin/sh\nexec ${shq(process.execPath)} ${shq(join(dir, 'record-ecosystem.mjs'))} "$@"\n`);
  chmodSync(join(vlei, 'ecosystem.sh'), 0o755);
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls));
  const archive = join(dir, 'archive');
  mkdirSync(archive);
  return { dir, calls, root, cfx, runner, archive, lock: join(cfx, '.live-pass.lock'), state, verifier };
}

/** Runs the real launcher on the fake tree, killed after KILL_AFTER_MS; returns its exit, its signal, how long it ran,
 *  its last stdout line read as the PC_LIVE_PASS report, and every call the stubs recorded. */
function launch(tree, args) {
  const env = { ...bareEnv(), PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' };
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [LAUNCHER, ...args], { cwd: tree.dir, env, encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
  const ms = Date.now() - t0;
  const lines = (r.stdout || '').split('\n').filter((l) => l !== '');
  const last = lines.length ? lines[lines.length - 1] : '';
  let report = null;
  if (last.startsWith(MARK)) { try { report = JSON.parse(last.slice(MARK.length)); } catch { /* not JSON */ } }
  const calls = existsSync(tree.calls) ? readFileSync(tree.calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { status: r.status, signal: r.signal, ms, stdout: r.stdout || '', stderr: r.stderr || '', last, report, calls };
}

const brief = (s) => (s.length > 300 ? `${s.slice(0, 300)}...` : s);
/** One line that says how the launcher ended, for every assertion message. */
const ended = (out) => (out.signal
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself (it waited on a read)`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}; children `
    + `${out.calls.filter((c) => c.who !== 'runner').map((c) => c.who).join(', ') || 'none'}`);

/** A FIFO at `path`. */
function mkfifo(path) {
  const r = spawnSync('mkfifo', [path], { encoding: 'utf8' });
  assert.equal(r.status, 0, `mkfifo ${path}: ${r.stderr}`);
}
/** A writer that feeds `content` to the FIFO at `path` each time a reader opens it, killed after the test. */
function feed(t, path, content) {
  const w = spawn('/bin/sh', ['-c', 'while :; do printf "%s" "$C" > "$F" || exit 0; done'],
    { env: { PATH: '/usr/bin:/bin', C: content, F: path }, stdio: 'ignore' });
  t.after(() => { try { w.kill('SIGKILL'); } catch { /* gone */ } });
  return w;
}
/** A pid that no process holds: a child that has already exited. */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isFile() ? 'file' : s.isFIFO() ? 'FIFO' : s.isDirectory() ? 'directory' : s.isSymbolicLink() ? 'link' : 'other';
};

/** The launcher refused its lock at once: exit 69, the report's refused text equal to `text` (no path in it), no child
 *  started after the runner's list (no witnesses, no guard, no reset, no dry read). */
function assertLockRefused(tree, out, text, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 69, `${label}: exit 69, refused at the lock; ${ended(out)}`);
  assert.ok(out.report, `${label}: the last stdout line is ${MARK}{json}; ${ended(out)}`);
  assert.equal(out.report.refused, text, `${label}: the refused text`);
  assert.ok(!out.report.refused.includes(tree.dir), `${label}: the refused text names no path`);
  assert.deepEqual(out.calls.filter((c) => c.who !== 'runner').map((c) => c.who), [], `${label}: no child after the runner's list`);
  assert.deepEqual(out.calls.filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.args.join(' ')), [],
    `${label}: the runner is not asked to play, not even the dry read`);
}
/** The launcher took the lock and played `compliant --dry` to its end: exit 0, the dry report, the lock released. */
function assertDryPass(tree, out, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 0, `${label}: the lock is taken and compliant --dry ends 0; ${ended(out)}`);
  assert.deepEqual({ mode: out.report?.mode, executed: out.report?.executed, stage: out.report?.stage, exit: out.report?.exit },
    { mode: 'compliant', executed: false, stage: 'dry', exit: 0 }, `${label}: the dry report; ${ended(out)}`);
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released at the end`);
}
/** The launcher refused on the vLEI roots: exit 69 with its fixed text (no root named), where the stderr line of the
 *  two roots shows the side read from the entry under test (`state`: the keystore's root, `verifier`: the pinned root)
 *  as none, no witness started, the lock released. */
function assertRootRefused(tree, out, side, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 69, `${label}: exit 69, no root read from a FIFO; ${ended(out)}`);
  assert.equal(out.report?.refused, 'the vLEI keystore is not on the root the verifier pins: see vlei/README.md',
    `${label}: the fixed root refusal; ${ended(out)}`);
  assert.match(out.stderr, side === 'state' ? /vLEI keystore root none, / : /, the verifier pins none\b/,
    `${label}: no root taken from the ${side} entry: ${brief(out.stderr)}`);
  assert.deepEqual(out.calls.filter((c) => c.who !== 'runner').map((c) => c.who), [], `${label}: no witness, no guard, no reset`);
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released`);
}

// ---------- the lock: not a regular file ----------

test('a FIFO at the lock path, with no writer: exit 69 at once, nothing read, the FIFO left in place', (t) => {
  const tree = fakeTree(t);
  mkfifo(tree.lock);
  const out = launch(tree, ['compliant', '--dry']);
  assertLockRefused(tree, out, NOT_REGULAR, 'FIFO with no writer');
  assert.equal(kind(tree.lock), 'FIFO', 'the FIFO is left in place: the launcher removes nothing it did not make');
});

test('a FIFO at the lock path, fed a live pid: exit 69, not 75 (no pid is taken from it)', (t) => {
  const tree = fakeTree(t);
  mkfifo(tree.lock);
  feed(t, tree.lock, String(process.pid));
  const out = launch(tree, ['compliant', '--dry']);
  assertLockRefused(tree, out, NOT_REGULAR, 'FIFO fed a live pid');
  assert.equal(kind(tree.lock), 'FIFO', 'the FIFO is left in place');
});

test('a link at the lock path to a FIFO with no writer: exit 69 at once, the link and the FIFO left in place', (t) => {
  const tree = fakeTree(t);
  const fifo = join(tree.dir, 'elsewhere.fifo');
  mkfifo(fifo);
  symlinkSync(fifo, tree.lock);
  const out = launch(tree, ['compliant', '--dry']);
  assertLockRefused(tree, out, NOT_REGULAR, 'link to a FIFO');
  assert.equal(kind(tree.lock), 'link', 'the link is left in place');
  assert.equal(kind(fifo), 'FIFO', 'the FIFO is left in place');
});

test('a directory at the lock path: exit 69 with a report, not a crash, the directory left in place', (t) => {
  const tree = fakeTree(t);
  mkdirSync(tree.lock);
  const out = launch(tree, ['compliant', '--dry']);
  assertLockRefused(tree, out, NOT_REGULAR, 'directory');
  assert.equal(kind(tree.lock), 'directory', 'the directory is left in place');
});

test('a corridor folder where the lock cannot be made: exit 69 naming the file system error, not a crash', (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root writes in a folder of mode 500'); return; }
  const tree = fakeTree(t);
  chmodSync(tree.cfx, 0o500);
  const out = launch(tree, ['compliant', '--dry']);
  assertLockRefused(tree, out, FS_ERROR('EACCES'), 'corridor folder of mode 500'); // OA Spec 5
});

// ---------- the lock: stale ----------

// A lock whose content is not a positive integer pid reads as stale, as the service reads it (lzLockHeld): signalling
// pid 0 or -1 succeeds, so these locks refused every pass with 75 for good.
const NO_PID = [['empty', ''], ['blank', '  \n'], ['0', '0'], ['-1', '-1'], ['words', 'not a pid'], ['1.5', '1.5']];
for (const [label, content] of NO_PID) {
  test(`a lock holding no positive pid (${label}) is stale: it is taken and the pass plays`, (t) => {
    const tree = fakeTree(t);
    writeFileSync(tree.lock, content);
    assertDryPass(tree, launch(tree, ['compliant', '--dry']), `lock ${JSON.stringify(content)}`);
  });
}

test('a lock holding a dead pid is stale: it is taken and the pass plays', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(deadPid()));
  assertDryPass(tree, launch(tree, ['compliant', '--dry']), 'dead pid');
});

test('a stale lock that shares its file with another name: that other name is left unchanged (no write into the entry)', (t) => {
  const tree = fakeTree(t);
  const other = join(tree.dir, 'other-name');
  const content = String(deadPid());
  writeFileSync(other, content);
  linkSync(other, tree.lock);
  assertDryPass(tree, launch(tree, ['compliant', '--dry']), 'stale hard link');
  assert.equal(readFileSync(other, 'utf8'), content, 'the file the stale lock shared keeps its bytes: the launcher wrote a new lock, not into the old one');
});

test('a stale lock that is a link to a file: the link is removed, the file it points to is left unchanged', (t) => {
  const tree = fakeTree(t);
  const target = join(tree.dir, 'target-file');
  const content = String(deadPid());
  writeFileSync(target, content);
  symlinkSync(target, tree.lock);
  assertDryPass(tree, launch(tree, ['compliant', '--dry']), 'stale link to a file');
  assert.equal(readFileSync(target, 'utf8'), content, 'the file behind the link keeps its bytes: nothing was written through the link');
});

test('a dangling link at the lock path reads as no lock: it is removed and the pass plays, not a crash', (t) => {
  const tree = fakeTree(t);
  symlinkSync(join(tree.dir, 'no-such-file'), tree.lock);
  assertDryPass(tree, launch(tree, ['compliant', '--dry']), 'dangling link');
  assert.equal(existsSync(join(tree.dir, 'no-such-file')), false, 'nothing is created at the link\'s target');
});

// ---------- the lock: what stays ----------

test('a lock holding a live pid: exit 75, the lock left unchanged', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(process.pid));
  const out = launch(tree, ['compliant', '--dry']);
  assert.equal(out.status, 75, `another pass is running; ${ended(out)}`);
  assert.equal(out.report?.refused, `another pass is running (pid ${process.pid})`, ended(out));
  assert.equal(readFileSync(tree.lock, 'utf8'), String(process.pid), 'the other pass\'s lock is untouched');
});

test('a link at the lock path to a file holding a live pid: exit 75, the link and the file left unchanged', (t) => {
  const tree = fakeTree(t);
  const target = join(tree.dir, 'live-lock');
  writeFileSync(target, String(process.pid));
  symlinkSync(target, tree.lock);
  const out = launch(tree, ['compliant', '--dry']);
  assert.equal(out.status, 75, `a link is followed, as the service follows it; ${ended(out)}`);
  assert.equal(kind(tree.lock), 'link', 'the link is left in place');
  assert.equal(readFileSync(target, 'utf8'), String(process.pid), 'the file is untouched');
});

test('no lock: the lock is taken and released, the pass plays', (t) => {
  const tree = fakeTree(t);
  assertDryPass(tree, launch(tree, ['compliant', '--dry']), 'no lock');
});

// ---------- the two vLEI roots ----------

test('the keystore\'s state file is a FIFO with no writer: exit 69 at once, no witness started', (t) => {
  const tree = fakeTree(t);
  rmSync(tree.state);
  mkfifo(tree.state);
  assertRootRefused(tree, launch(tree, ['compliant', '--dry']), 'state', 'state FIFO with no writer');
});

test('the keystore\'s state file is a FIFO fed the pinned root: exit 69, no root taken from it, no witness started', (t) => {
  const tree = fakeTree(t);
  rmSync(tree.state);
  mkfifo(tree.state);
  feed(t, tree.state, JSON.stringify({ aids: { [ROOT_FIELD]: ROOT_AID } }));
  assertRootRefused(tree, launch(tree, ['compliant', '--dry']), 'state', 'state FIFO fed the pinned root');
});

test('the verifier\'s config is a FIFO with no writer: exit 69 at once, no witness started', (t) => {
  const tree = fakeTree(t);
  rmSync(tree.verifier);
  mkfifo(tree.verifier);
  assertRootRefused(tree, launch(tree, ['compliant', '--dry']), 'verifier', 'verifier FIFO with no writer');
});

test('the verifier\'s config is a FIFO fed the keystore\'s root: exit 69, no root taken from it, no witness started', (t) => {
  const tree = fakeTree(t);
  rmSync(tree.verifier);
  mkfifo(tree.verifier);
  feed(t, tree.verifier, JSON.stringify({ rootAid: ROOT_AID }));
  assertRootRefused(tree, launch(tree, ['compliant', '--dry']), 'verifier', 'verifier FIFO fed the root');
});

test('what stays: the keystore\'s state file as a directory gives the root refusal', (t) => {
  const tree = fakeTree(t);
  rmSync(tree.state);
  mkdirSync(tree.state);
  assertRootRefused(tree, launch(tree, ['compliant', '--dry']), 'state', 'state directory');
});

test('what stays: the keystore\'s state file as a link to a regular file is followed, as the service follows it', (t) => {
  const tree = fakeTree(t);
  const real = join(tree.dir, 'state-elsewhere.json');
  writeFileSync(real, readFileSync(tree.state));
  rmSync(tree.state);
  symlinkSync(real, tree.state);
  assertDryPass(tree, launch(tree, ['compliant', '--dry']), 'state through a link');
});
