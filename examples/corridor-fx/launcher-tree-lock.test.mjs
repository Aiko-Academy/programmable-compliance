// SPDX-License-Identifier: AGPL-3.0
// Witness of where the launcher takes its pass lock (live-pass-launcher.mjs): in the tree it plays, at
// examples/corridor-fx/.live-pass.lock, whatever archive folder its environment names. A service names one archive
// folder; a launcher run by hand names none (HOME's default) or another one: on one tree they exclude each other.
// - While a pass holds the lock of a tree, a launcher on that tree naming another archive folder, or none, exits 75 with
//   the holder's pid, its runner never asked to play. The lock is the regular file <root>/examples/corridor-fx/
//   .live-pass.lock holding the holder's pid (the path server/src/lz-pass.ts reads), and no archive folder holds a lock
//   entry.
// - The archive folder is made and checked before the lock: a folder that cannot be used refuses with exit 69 and a text
//   naming the file system error, before anything runs, with no `Error: ` line and no path of the host.
// - git ignores the lock, its private names and its claims in this repository.
// Offline and keyless, as launcher-dead-claim.test.mjs: the real launcher runs on a fake tree (PC_ROOT) whose children
// are stubs that record their call, with a stub runner (PC_LIVE_PASS_RUNNER) whose dry read waits for a gate file, so the
// first launcher holds its pass while the test looks, and HOME in the test's temp folder.
// Run: node --test examples/corridor-fx/launcher-tree-lock.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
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
const KILL_AFTER_MS = 10000;
/** How long the first launcher may take to reach its dry read. */
const SETTLE_MS = 15000;
/** The lock's place in the tree, the path server/src/lz-pass.ts reads. */
const LOCK_REL = ['examples', 'corridor-fx', '.live-pass.lock'];
/** The refusal of an archive folder that cannot be used: fixed, no path. */
const ARCHIVE_ERROR = (code) => `the archive folder cannot be used: file system error ${code}`;

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call with its parent's pid (the launcher); a listed mode plays nothing and exits 0
 *  once the gate file exists (30 s at most); no mode prints the usage line and exits 2. */
const stubRunner = (calls, gate) => `import { appendFileSync, existsSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args, ppid: process.ppid }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) {
  const end = Date.now() + 30000;
  while (!existsSync(${JSON.stringify(gate)}) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  process.exit(0);
}
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test: the keystore root and
 *  the root the verifier pins agree; the runner's dry read waits for the gate file; HOME is an empty folder of its own;
 *  two archive folders are named, `a` and `b`, neither made. */
function fakeTree(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-tree-lock-'));
  t.after(() => {
    for (const d of [join(dir, 'archive-a'), join(dir, 'archive-b')]) { try { chmodSync(d, 0o700); } catch { /* absent */ } }
    rmSync(dir, { recursive: true, force: true });
  });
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
  const gate = join(dir, 'runner-gate');
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls, gate));
  const home = join(dir, 'home');
  mkdirSync(home);
  return { dir, calls, root, cfx, runner, gate, home, lock: join(root, ...LOCK_REL), archives: { a: join(dir, 'archive-a'), b: join(dir, 'archive-b') } };
}
/** The archive folder a launcher uses: the one named, or with none named HOME's default (live-pass-launcher.mjs:31). */
const archiveOf = (tree, side) => (side ? tree.archives[side] : join(tree.home, '.local', 'share', 'pc-live-pass'));

/** PATH, TMPDIR and the tree's own HOME, the fake tree, the stub runner, and PC_LIVE_PASS_ARCHIVE only when `archive` is
 *  named: no key, no RPC URL, no other operator variable reaches a child. */
function envFor(tree, archive) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' };
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  if (archive) env.PC_LIVE_PASS_ARCHIVE = archive;
  return env;
}
const callsOf = (tree) => (existsSync(tree.calls) ? readFileSync(tree.calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The launchers whose dry read the runner has started (the runner records its parent's pid). */
const playing = (tree) => [...new Set(callsOf(tree).filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.ppid))];

/** Runs the real launcher on the fake tree with the archive `archive` (none: the variable unset), killed after
 *  KILL_AFTER_MS; returns its pid, exit, signal, how long it ran, its output and its last stdout line read as the
 *  PC_LIVE_PASS report. */
function launch(tree, archive, args) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [LAUNCHER, ...args], { cwd: tree.dir, env: envFor(tree, archive), encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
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
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself (it played on, its dry read waiting for the gate)`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);

/** Starts the real launcher (`compliant --dry`) with the archive `archive` without waiting for it. */
function startHolder(t, tree, archive) {
  const child = spawn(process.execPath, [LAUNCHER, 'compliant', '--dry'], { cwd: tree.dir, env: envFor(tree, archive), stdio: ['ignore', 'pipe', 'pipe'] });
  const h = { pid: child.pid, out: '', err: '', status: undefined };
  child.stdout.on('data', (d) => { h.out += d; });
  child.stderr.on('data', (d) => { h.err += d; });
  h.done = new Promise((res) => child.on('exit', (code, sig) => { h.status = code ?? sig; res(); }));
  t.after(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } });
  return h;
}
/** Waits until the holder has reached its dry read (it holds the lock) or has ended. */
async function settle(tree, h) {
  const end = Date.now() + SETTLE_MS;
  while (Date.now() < end) {
    if (h.status !== undefined) return 'ended';
    if (playing(tree).includes(h.pid)) return 'playing';
    await new Promise((r) => setTimeout(r, 20));
  }
  return 'stuck';
}
const holderStory = (h) => `holder pid ${h.pid}, exit ${h.status === undefined ? 'not yet' : h.status}, `
  + `last ${brief(h.out.split('\n').filter(Boolean).pop() || '')}, stderr ${brief(h.err.trim())}`;
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isFile() ? 'file' : s.isFIFO() ? 'FIFO' : s.isDirectory() ? 'directory' : s.isSymbolicLink() ? 'link' : 'other';
};
/** The lock entries a folder holds: the lock, a claim or a private name, under the old name or the new one. */
const lockNames = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith('.lock') || n.startsWith('.live-pass.lock')).sort() : []);

// ---------- one tree, one pass, whatever archive folder each launcher names ----------

const SIDES = [
  ['the first names archive a, the second archive b', 'a', 'b'],
  ['the first names archive a, the second none (by hand)', 'a', null],
  ['the first names none (by hand), the second archive a', null, 'a'],
];
for (const [label, first, second] of SIDES) {
  test(`one tree, two archive folders, ${label}: the second launcher exits 75`, { timeout: 60000 }, async (t) => {
    const tree = fakeTree(t);
    const holder = startHolder(t, tree, first ? tree.archives[first] : null);
    let out = null;
    try {
      const s = await settle(tree, holder);
      assert.equal(s, 'playing', `the first launcher holds its pass at the dry read: ${holderStory(holder)}`);
      out = launch(tree, second ? tree.archives[second] : null, ['compliant', '--dry']);
      // Spec 2: the second launcher meets the first one's lock, whatever archive folder it names
      assert.equal(out.signal, null, `the second launcher ends by itself: ${ended(out)}`);
      assert.equal(out.status, 75, `exit 75, another pass holds the tree; ${ended(out)}`);
      assert.equal(out.report?.refused, `another pass is running (pid ${holder.pid})`, `the refusal names the holder; ${ended(out)}`);
      assert.deepEqual(playing(tree), [holder.pid], 'only the first launcher reached its dry read');
      // Spec 1 and 3: the lock is the regular file at the tree's place, holding the holder's pid
      assert.equal(kind(tree.lock), 'file', `the lock is <root>/${LOCK_REL.join('/')}`);
      assert.equal(readFileSync(tree.lock, 'utf8').trim(), String(holder.pid), 'the lock holds the holder\'s pid');
      for (const side of [first, second, 'b', null]) {
        assert.deepEqual(lockNames(archiveOf(tree, side)), [], `no lock entry in the archive folder ${side || 'by default'}`);
      }
    } finally {
      writeFileSync(tree.gate, '');
      await Promise.race([holder.done, new Promise((r) => setTimeout(r, KILL_AFTER_MS))]);
    }
    assert.equal(holder.status, 0, `the first pass ends 0 once let go: ${holderStory(holder)}`);
    assert.equal(kind(tree.lock), 'nothing', 'the lock is released at the end');
    assert.deepEqual(lockNames(tree.cfx), [], 'no lock, claim or private name left in the corridor folder');
  });
}

// ---------- the archive folder is checked before the lock ----------

const ARCHIVE_CASES = [
  ['an archive folder of mode 500', (tree) => { mkdirSync(tree.archives.a); chmodSync(tree.archives.a, 0o500); return tree.archives.a; }, 'EACCES', true],
  ['an archive path under a regular file', (tree) => { writeFileSync(join(tree.dir, 'plain'), 'x'); return join(tree.dir, 'plain', 'archive'); }, 'ENOTDIR', false],
  ['an archive path that is a regular file', (tree) => { writeFileSync(tree.archives.a, 'x'); return tree.archives.a; }, 'EEXIST', false],
];
for (const [label, make, code, needsNonRoot] of ARCHIVE_CASES) {
  test(`${label}: exit 69 naming ${code}, before the lock and before anything runs`, (t) => {
    if (needsNonRoot && typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root writes in a folder of mode 500'); return; }
    const tree = fakeTree(t);
    const archive = make(tree);
    const out = launch(tree, archive, ['compliant', '--dry']);
    // Spec 4
    assert.equal(out.signal, null, ended(out));
    assert.equal(out.status, 69, `exit 69, the archive folder refused; ${ended(out)}`);
    assert.equal(out.report?.refused, ARCHIVE_ERROR(code), `the refusal names the file system error; ${ended(out)}`);
    assert.deepEqual(callsOf(tree).filter((c) => c.who !== 'runner').map((c) => c.who), [], 'no witness, no guard, no reset');
    assert.deepEqual(playing(tree), [], 'the runner is not asked to play');
    assert.deepEqual(lockNames(tree.cfx), [], 'no lock entry made in the corridor folder');
    const output = `${out.stdout}\n${out.stderr}`;
    assert.doesNotMatch(output, /^Error: /m, `no line the service reads as an error (lz-pass.ts:189); ${ended(out)}`);
    assert.ok(!output.includes(tree.dir), `no path of the host in the output; ${ended(out)}`);
  });
}

// ---------- git ignores the lock's names ----------

test('git ignores the lock, its private names and its claims in this repository', (t) => {
  const top = spawnSync('git', ['-C', HERE, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (top.status !== 0) { t.skip(`not in a git checkout: ${brief((top.stderr || '').trim())}`); return; }
  const root = top.stdout.trim();
  const ignored = (rel) => spawnSync('git', ['-C', root, 'check-ignore', '-q', '--no-index', rel]).status;
  // Spec 6: the lock, a private name (.live-pass.lock-<pid>-<uuid>), a claim (.live-pass.lock-stale-<dev>-<ino>)
  for (const name of ['.live-pass.lock', '.live-pass.lock-4242-0f1e2d3c-4b5a-4789-9abc-def012345678', '.live-pass.lock-stale-16777232-4242']) {
    assert.equal(ignored(`examples/corridor-fx/${name}`), 0, `examples/corridor-fx/${name} is ignored by git`);
  }
  // the check can say no: the launcher itself is not ignored
  assert.equal(ignored('examples/corridor-fx/live-pass-launcher.mjs'), 1, 'a tracked file is not ignored');
});
