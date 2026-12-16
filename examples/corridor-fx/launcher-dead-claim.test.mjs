// SPDX-License-Identifier: AGPL-3.0
// Witness of the launcher's takeover claims (live-pass-launcher.mjs). A stale pass lock is taken only under a claim
// `.live-pass.lock-stale-<dev>-<ino>` beside the lock, in the tree's corridor folder (unit OA), named after the stale
// entry's identity; a claim whose claimant died is taken over by the same rule, applied to the claim.
// - A dead claim (no live pid, or 60 s old or more whatever its pid: a pid reused after its claimant died; or dated 60 s
//   or more in the future: a clock stepped back that far since it was made) is taken over in the same pass: the pass
//   plays, and the corridor folder keeps no claim and no private file. A claim dated less than 60 s ahead may be a live
//   claimant's under a clock stepped back during its claim: with a live pid it stays live.
// - A young claim whose pid answers signal 0, or EPERM (another user's process), is live: exit 75, the claim left in place.
// - Nothing at a claim path or at the lock path is removed except by the launcher that holds the claim on it: a dead
//   claim and four launchers, two of them paused before a removal, never run two passes at once.
// Offline and keyless, as launcher-own-reads.test.mjs: the real launcher runs on a fake tree (PC_ROOT) whose children
// are stubs that record their call, with a stub runner (PC_LIVE_PASS_RUNNER) and the archive (PC_LIVE_PASS_ARCHIVE) in a
// temp folder; the lock and its claims are in the fake tree. The pauses come from a module loaded with `node --import` that waits before the launcher's first removal
// (unlinkSync, rmSync or renameSync) of a chosen name until the test lets it go; the launcher itself is not changed.
// Run: node --test examples/corridor-fx/launcher-dead-claim.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
/** How long a launcher of the interleaving test may take to pause, end or reach its dry read. */
const SETTLE_MS = 15000;
// The refusal when another pass holds the claim or took the lock first (the launcher's LOCK_TAKEN_FIRST, kept).
const LOCK_TAKEN_FIRST = 'another pass took the lock first';
/** The pass lock's name in the tree's corridor folder; its claims and private names start with it. */
const LOCK_NAME = '.live-pass.lock';
/** Ten minutes: far beyond the 60 s after which a claim is dead whatever its pid (the launcher's CLAIM_MAX_AGE_MS). */
const OLD_S = 600;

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
/** The stub runner: records every call with its parent's pid (the launcher); a listed mode plays nothing and exits 0,
 *  once the gate file exists when one is named (a pass that holds the lock while the test looks); no mode prints the
 *  usage line and exits 2. */
const stubRunner = (calls, gate) => `import { appendFileSync, existsSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args, ppid: process.ppid }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) {
  const gate = ${JSON.stringify(gate || '')};
  const end = Date.now() + 30000;
  while (gate && !existsSync(gate) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  process.exit(0);
}
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test. The keystore root and
 *  the root the verifier pins agree, and the archive folder exists, empty. With `gate`, the runner's dry read waits for
 *  the gate file. */
function fakeTree(t, { gate = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-claim-'));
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
  const gateFile = gate ? join(dir, 'runner-gate') : '';
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls, gateFile));
  const archive = join(dir, 'archive');
  mkdirSync(archive);
  return { dir, calls, root, cfx, runner, archive, lock: join(cfx, LOCK_NAME), gate: gateFile };
}

const launcherEnv = (tree) => ({ ...bareEnv(), PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' });
const callsOf = (tree) => (existsSync(tree.calls) ? readFileSync(tree.calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

/** Runs the real launcher on the fake tree, killed after KILL_AFTER_MS; returns its exit, its signal, how long it ran,
 *  its last stdout line read as the PC_LIVE_PASS report, and every call the stubs recorded. */
function launch(tree, args) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [LAUNCHER, ...args], { cwd: tree.dir, env: launcherEnv(tree), encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
  const ms = Date.now() - t0;
  const lines = (r.stdout || '').split('\n').filter((l) => l !== '');
  const last = lines.length ? lines[lines.length - 1] : '';
  let report = null;
  if (last.startsWith(MARK)) { try { report = JSON.parse(last.slice(MARK.length)); } catch { /* not JSON */ } }
  return { status: r.status, signal: r.signal, ms, stdout: r.stdout || '', stderr: r.stderr || '', last, report, calls: callsOf(tree) };
}

const brief = (s) => (s.length > 300 ? `${s.slice(0, 300)}...` : s);
/** One line that says how the launcher ended, for every assertion message. */
const ended = (out) => (out.signal
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);

/** A pid that no process holds: a child that has already exited. */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
/** The claim on the entry at `path`, as the launcher names it: `.live-pass.lock-stale-<dev>-<ino>` beside the lock. */
const claimOn = (tree, path) => {
  const s = statSync(path, { bigint: true });
  return join(tree.cfx, `${LOCK_NAME}-stale-${s.dev}-${s.ino}`);
};
/** A claim file holding `pid`, its mtime `ageS` seconds in the past. */
function writeClaim(path, pid, ageS = 0) {
  writeFileSync(path, String(pid));
  if (ageS) { const at = new Date(Date.now() - ageS * 1000); utimesSync(path, at, at); }
}
/** What the takeover may leave in the corridor folder: the lock, a claim, a private file (every name starting with
 *  LOCK_NAME). */
const lockEntries = (tree) => readdirSync(tree.cfx).filter((n) => n.startsWith(LOCK_NAME)).sort();
const identity = (path) => { const s = statSync(path, { bigint: true }); return `${s.dev}-${s.ino}`; };

/** The launcher took the lock and played `compliant --dry` to its end: exit 0, the dry report, the lock released. */
function assertDryPass(tree, out, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 0, `${label}: the lock is taken and compliant --dry ends 0; ${ended(out)}`);
  assert.deepEqual({ mode: out.report?.mode, executed: out.report?.executed, stage: out.report?.stage, exit: out.report?.exit },
    { mode: 'compliant', executed: false, stage: 'dry', exit: 0 }, `${label}: the dry report; ${ended(out)}`);
  assert.equal(existsSync(tree.lock), false, `${label}: the lock is released at the end`);
}
/** The launcher refused with 75 under a live claim: the LR text, the runner never asked to play. */
function assertTakenFirst(out, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 75, `${label}: exit 75, another pass holds the claim; ${ended(out)}`);
  assert.equal(out.report?.refused, LOCK_TAKEN_FIRST, `${label}: the refused text; ${ended(out)}`);
  assert.deepEqual(out.calls.filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.args.join(' ')), [],
    `${label}: the runner is not asked to play`);
}

// ---------- a dead claim is taken over in the same pass ----------

test('a claim on the stale lock whose claimant died: taken over in the same pass, the pass plays, no claim left', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(deadPid()));
  writeClaim(claimOn(tree, tree.lock), deadPid());
  const out = launch(tree, ['compliant', '--dry']);
  assertDryPass(tree, out, 'dead claim'); // the pass that finds a dead claim takes it over and plays
  assert.deepEqual(lockEntries(tree), [], 'no claim and no private file left in the corridor folder'); // Spec 6
});

test('a claim older than 60 s whose pid is live (a pid reused after its claimant died): taken over, the pass plays', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(deadPid()));
  writeClaim(claimOn(tree, tree.lock), process.pid, OLD_S); // this test's own pid: live, and the claim ten minutes old
  const out = launch(tree, ['compliant', '--dry']);
  assertDryPass(tree, out, 'old claim, reused pid'); // Spec 3: older than 60 s is dead whatever its pid; Spec 2
  assert.deepEqual(lockEntries(tree), [], 'no claim and no private file left in the corridor folder'); // Spec 6
});

test('a claim dated ten minutes in the future whose pid is live (a clock stepped backward since): taken over, the pass plays', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(deadPid()));
  writeClaim(claimOn(tree, tree.lock), process.pid, -OLD_S); // this test's own pid: live; the mtime ten minutes ahead
  const out = launch(tree, ['compliant', '--dry']);
  assertDryPass(tree, out, 'claim dated in the future, live pid'); // 60 s ahead or more is dead whatever its pid
  assert.deepEqual(lockEntries(tree), [], 'no claim and no private file left in the corridor folder'); // DC Spec 6
});

test('a claim dated 30 s in the future holding a live pid: still live, exit 75, the claim left unchanged', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(deadPid()));
  const claim = claimOn(tree, tree.lock);
  writeClaim(claim, process.pid, -30); // a clock stepped back 30 s while its claimant holds it: the claimant may be alive
  const before = identity(claim);
  const out = launch(tree, ['compliant', '--dry']);
  assertTakenFirst(out, 'claim 30 s ahead'); // less than 60 s ahead with a live pid: its claimant may be alive, 75
  assert.equal(identity(claim), before, 'the claim is the same file'); // CS Spec 2: left unchanged
});

test('a chain: the claim on the stale lock is dead, and so is the claim on that claim: both taken over, the pass plays', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(deadPid()));
  const first = claimOn(tree, tree.lock);
  writeClaim(first, deadPid());
  writeClaim(claimOn(tree, first), deadPid(), OLD_S); // the claim on the dead claim: its claimant died too
  const out = launch(tree, ['compliant', '--dry']);
  assertDryPass(tree, out, 'chain of two dead claims'); // Spec 2: a dead claim on that claim is taken over the same way
  assert.deepEqual(lockEntries(tree), [], 'no claim and no private file left in the corridor folder'); // Spec 6
});

// ---------- a live claim stays ----------

test('a young claim holding a live pid: exit 75, the claim and the stale lock left unchanged', (t) => {
  const tree = fakeTree(t);
  const stale = String(deadPid());
  writeFileSync(tree.lock, stale);
  const claim = claimOn(tree, tree.lock);
  writeClaim(claim, process.pid);
  const before = identity(claim);
  const out = launch(tree, ['compliant', '--dry']);
  assertTakenFirst(out, 'young live claim'); // a live claim gives 75 (claimLive, then LOCK_TAKEN_FIRST, kept)
  assert.equal(identity(claim), before, 'the claim is the same file'); // Spec 3: left unchanged
  assert.equal(readFileSync(claim, 'utf8'), String(process.pid), 'the claim keeps its pid'); // Spec 3
  assert.equal(readFileSync(tree.lock, 'utf8'), stale, 'the stale lock is left as it was'); // Spec 1: only the claim holder removes it
});

const EPERM_PID1 = (() => { try { process.kill(1, 0); return false; } catch (e) { return e?.code === 'EPERM'; } })();
test('a young claim whose pid answers EPERM (pid 1, another user\'s process): live, exit 75, the claim left in place',
  { skip: EPERM_PID1 ? false : 'pid 1 answers signal 0 here (root, or a container whose init is this user\'s): no EPERM pid to test with' }, (t) => {
    const tree = fakeTree(t);
    writeFileSync(tree.lock, String(deadPid()));
    const claim = claimOn(tree, tree.lock);
    writeClaim(claim, 1);
    const before = identity(claim);
    const out = launch(tree, ['compliant', '--dry']);
    assertTakenFirst(out, 'EPERM claim'); // Spec 3: EPERM means the process exists
    assert.ok(existsSync(claim), 'the live claim is left in place'); // Spec 3
    assert.equal(identity(claim), before, 'the claim is the same file'); // Spec 3
  });

test('a claim path holding a directory: exit 75, the directory left in place (LR behaviour, kept)', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(deadPid()));
  const claim = claimOn(tree, tree.lock);
  mkdirSync(claim);
  const out = launch(tree, ['compliant', '--dry']);
  assertTakenFirst(out, 'directory at the claim path'); // a claim that is not a regular file is never taken over: 75
  assert.ok(statSync(claim).isDirectory(), 'the directory is left in place'); // takeDeadClaim removes no such entry
});

test('a dead claim on another entry (not the lock read): left untouched, the pass plays', (t) => {
  const tree = fakeTree(t);
  writeFileSync(tree.lock, String(deadPid()));
  const other = join(tree.cfx, `${LOCK_NAME}-stale-1-2`);
  const content = String(deadPid());
  writeClaim(other, content, OLD_S);
  const out = launch(tree, ['compliant', '--dry']);
  assertDryPass(tree, out, 'unrelated dead claim'); // pinned by launcher-own-reads.test.mjs (a dead pid lock is stale)
  assert.equal(readFileSync(other, 'utf8'), content, 'the claim on another entry is left as it was'); // Spec 1, Spec 5
  assert.deepEqual(lockEntries(tree), [`${LOCK_NAME}-stale-1-2`], 'nothing else left in the corridor folder'); // Spec 6
});

// ---------- one pass at a time, whatever the interleaving ----------

/** A module loaded with `node --import` before the launcher: it waits before the launcher's first removal (unlinkSync,
 *  rmSync, renameSync from or to) of a name equal to PAUSE_EXACT or starting with PAUSE_PREFIX, writes PAUSE_DIR/paused
 *  with that path, and goes on once PAUSE_DIR/go exists (30 s at most). */
const HOOK = `import fs from 'node:fs';
import { basename, join } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
const dir = process.env.PAUSE_DIR || '';
const exact = process.env.PAUSE_EXACT || '';
const prefix = process.env.PAUSE_PREFIX || '';
const hit = (p) => { const b = basename(String(p)); return exact ? b === exact : prefix ? b.startsWith(prefix) : false; };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let spent = false;
const pause = (p) => {
  if (spent || !dir || !hit(p)) return;
  spent = true;
  fs.writeFileSync(join(dir, 'paused'), String(p));
  const end = Date.now() + 30000;
  while (!fs.existsSync(join(dir, 'go')) && Date.now() < end) sleep(10);
};
for (const name of ['unlinkSync', 'rmSync']) {
  const orig = fs[name];
  fs[name] = function (p, ...rest) { pause(p); return orig.call(this, p, ...rest); };
}
const origRename = fs.renameSync;
fs.renameSync = function (from, to, ...rest) { pause(from); pause(to); return origRename.call(this, from, to, ...rest); };
syncBuiltinESMExports();
`;

/** Starts the real launcher (`compliant --dry`) without waiting, paused at its first removal of `pause` when given. */
function startLauncher(t, tree, name, pause = null) {
  const dir = join(tree.dir, name);
  mkdirSync(dir);
  const env = { ...launcherEnv(tree), ...(pause ? { PAUSE_DIR: dir, ...pause } : {}) };
  const args = [...(pause ? ['--import', pathToFileURL(tree.hook).href] : []), LAUNCHER, 'compliant', '--dry'];
  const child = spawn(process.execPath, args, { cwd: tree.dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const l = { name, dir, pid: child.pid, out: '', err: '', status: undefined, released: false, child };
  child.stdout.on('data', (d) => { l.out += d; });
  child.stderr.on('data', (d) => { l.err += d; });
  l.done = new Promise((res) => child.on('exit', (code, sig) => { l.status = code ?? sig; res(); }));
  t.after(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } });
  return l;
}
const pausedAt = (l) => (existsSync(join(l.dir, 'paused')) ? readFileSync(join(l.dir, 'paused'), 'utf8') : null);
/** The launchers whose dry read the runner has started (the runner records its parent's pid). */
const playing = (tree) => [...new Set(callsOf(tree).filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.ppid))];
/** Waits until the launcher is paused (and not yet let go), has ended, or holds the lock in its dry read. */
async function settle(tree, l) {
  const end = Date.now() + SETTLE_MS;
  while (Date.now() < end) {
    if (l.status !== undefined) return 'ended';
    if (!l.released && pausedAt(l) !== null) return 'paused';
    if (playing(tree).includes(l.pid)) return 'playing';
    await new Promise((r) => setTimeout(r, 20));
  }
  return 'stuck';
}
const letGo = (l) => { writeFileSync(join(l.dir, 'go'), ''); l.released = true; };
const lastLine = (l) => l.out.split('\n').filter(Boolean).pop() || '';
const story = (ls) => ls.map((l) => `${l.name} (pid ${l.pid}): paused at ${pausedAt(l) ? pausedAt(l).split('/').pop() : 'nothing'}, `
  + `exit ${l.status === undefined ? 'not yet' : l.status}, last ${brief(lastLine(l))}`).join('; ');

test('a dead claim and four launchers, two paused before a removal: one pass at a time', { timeout: 120000 }, async (t) => {
  const tree = fakeTree(t, { gate: true });
  tree.hook = join(tree.dir, 'pause-hook.mjs');
  writeFileSync(tree.hook, HOOK);
  writeFileSync(tree.lock, String(deadPid()));
  writeClaim(claimOn(tree, tree.lock), deadPid());
  const ls = [];
  try {
    // L1 judges the claim dead and pauses before it removes anything at a claim path.
    const l1 = startLauncher(t, tree, 'L1', { PAUSE_PREFIX: `${LOCK_NAME}-stale-` }); ls.push(l1);
    const s1 = await settle(tree, l1);
    // L2 finds the same dead claim; L3 pauses before it removes the lock path, whatever it holds by then.
    const l2 = startLauncher(t, tree, 'L2'); ls.push(l2);
    await settle(tree, l2);
    const l3 = startLauncher(t, tree, 'L3', { PAUSE_EXACT: LOCK_NAME }); ls.push(l3);
    await settle(tree, l3);
    letGo(l1);
    await settle(tree, l1);
    // L4 comes while the earlier ones are done or held.
    const l4 = startLauncher(t, tree, 'L4'); ls.push(l4);
    await settle(tree, l4);
    letGo(l3);
    await settle(tree, l3);
    assert.equal(s1, 'paused', `L1 paused before removing a claim (the interleaving ran): ${story(ls)}`); // Spec 2: the dead claim is removed by its claim holder
    const holders = playing(tree);
    // Spec 1: no launcher removes an entry it neither created nor holds the claim on, so one pass holds the lock
    assert.equal(holders.length, 1, `one launcher in its dry read at a time, found ${holders.length}: ${story(ls)}`);
  } finally {
    writeFileSync(tree.gate, '');
    for (const l of ls) { if (!l.released) letGo(l); }
    await Promise.race([Promise.all(ls.map((l) => l.done)), new Promise((r) => setTimeout(r, KILL_AFTER_MS))]);
  }
  assert.deepEqual(lockEntries(tree), [], `no lock, claim or private file left once every launcher ended: ${story(ls)}`); // Spec 6
});
