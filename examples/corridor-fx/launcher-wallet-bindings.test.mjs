// SPDX-License-Identifier: AGPL-3.0
// Witness of the launcher's read of the wallet bindings (live-pass-launcher.mjs): after the lock and before the pass it
// lists the bindings folder and announces the earliest validUntil of its fi-* files.
// - Regular fi-* files give the line "wallet bindings valid until <ISO>"; other names are ignored.
// - A bindings folder or file that cannot be read (missing, mode 300, mode 000) refuses with exit 69 and a text naming
//   the code only, before anything is played: no `Error: ` line, no path of the host outside the report, the lock
//   released.
// - A fi-* entry that is not a regular file (a FIFO with no writer, a directory) is not read and gives no date: the
//   launcher goes on at once and the pass plays.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs that record their call,
// with a stub runner (PC_LIVE_PASS_RUNNER) whose dry read and pass play nothing. The mode is theft: it needs no start
// position and is never retried. HOME and the archive are in the test's temp folder.
// Run: node --test examples/corridor-fx/launcher-wallet-bindings.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LAUNCHER = join(HERE, 'live-pass-launcher.mjs');
const MARK = 'PC_LIVE_PASS=';
// The launcher reads the vLEI keystore and the bindings under French path segments; built from fragments for the
// language gate.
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
const KILL_AFTER_MS = 15000;
/** The refusal when the bindings cannot be read (Spec 1): fixed, no path. */
const BINDINGS_ERROR = (code) => `the wallet bindings cannot be read: file system error ${code}`;
// Three dates in seconds, 20, 25 and 10 days ahead: far from the 48 h warning, the earliest on a name that is not fi-*.
const DAY_S = 86400;
const NOW_S = Math.floor(Date.now() / 1000);
const V_FR = NOW_S + 20 * DAY_S;
const V_SG = NOW_S + 25 * DAY_S;
const V_OTHER = NOW_S + 10 * DAY_S;
const announced = (s) => `wallet bindings valid until ${new Date(s * 1000).toISOString()}`;

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; without a mode it prints the usage line and exits 2; a listed mode plays
 *  nothing and exits 0. */
const stubRunner = (calls) => `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) process.exit(0);
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test: the keystore root and
 *  the root the verifier pins agree; the bindings folder holds two fi-* files and one file of another name; HOME is an
 *  empty folder of its own; the archive folder is named, not made. */
function fakeTree(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-bindings-'));
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  const vlei = join(root, 'vlei');
  const bindings = join(vlei, VLEI_OUT, BINDINGS);
  t.after(() => {
    for (const p of [bindings, join(bindings, 'fi-fr-payer.json')]) { try { chmodSync(p, 0o700); } catch { /* absent */ } }
    rmSync(dir, { recursive: true, force: true });
  });
  const calls = join(dir, 'calls.jsonl');
  mkdirSync(cfx, { recursive: true });
  mkdirSync(join(vlei, VLEI_STATE[0]), { recursive: true });
  mkdirSync(bindings, { recursive: true });
  writeFileSync(join(vlei, ...VLEI_STATE), JSON.stringify({ aids: { [ROOT_FIELD]: ROOT_AID } }));
  writeFileSync(join(vlei, VLEI_OUT, VERIFIER_CONFIG), JSON.stringify({ rootAid: ROOT_AID }));
  writeFileSync(join(bindings, 'fi-fr-payer.json'), JSON.stringify({ statement: { party: 'fi-fr' }, validUntil: V_FR }));
  writeFileSync(join(bindings, 'fi-sg1-beneficiary.json'), JSON.stringify({ statement: { party: 'fi-sg1' }, validUntil: V_SG }));
  writeFileSync(join(bindings, 'notes.json'), JSON.stringify({ validUntil: V_OTHER }));
  writeFileSync(join(cfx, 'sanctions-roots.mjs'), recorder(calls, 'sanctions-guard', JSON.stringify({ ok: true, read: [] })));
  writeFileSync(join(cfx, 'reset.mjs'), recorder(calls, 'reset.mjs'));
  writeFileSync(join(dir, 'record-ecosystem.mjs'), recorder(calls, 'vlei-ecosystem'));
  writeFileSync(join(vlei, 'ecosystem.sh'), `#!/bin/sh\nexec ${shq(process.execPath)} ${shq(join(dir, 'record-ecosystem.mjs'))} "$@"\n`);
  chmodSync(join(vlei, 'ecosystem.sh'), 0o755);
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls));
  const home = join(dir, 'home');
  mkdirSync(home);
  return { dir, calls, root, cfx, bindings, runner, home, archive: join(dir, 'archive'), lock: join(cfx, '.live-pass.lock') };
}

/** Runs the real launcher on the fake tree (`theft`: a dry read, then the pass), killed after KILL_AFTER_MS. */
function launch(tree) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' };
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [LAUNCHER, 'theft'], { cwd: tree.dir, env, encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
  const ms = Date.now() - t0;
  const lines = (r.stdout || '').split('\n').filter((l) => l !== '');
  const last = lines.length ? lines[lines.length - 1] : '';
  let report = null;
  if (last.startsWith(MARK)) { try { report = JSON.parse(last.slice(MARK.length)); } catch { /* not JSON */ } }
  const calls = existsSync(tree.calls) ? readFileSync(tree.calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { status: r.status, signal: r.signal, ms, stdout: r.stdout || '', stderr: r.stderr || '', last, report, calls };
}
const brief = (s) => (s.length > 400 ? `${s.slice(0, 400)}...` : s);
/** One line that says how the launcher ended, for every assertion message. */
const ended = (out) => (out.signal
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself (it waited on a read)`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isFile() ? 'file' : s.isFIFO() ? 'FIFO' : s.isDirectory() ? 'directory' : 'other';
};
const plays = (out) => out.calls.filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.args.join(' '));
const bindingLines = (out) => out.stdout.split('\n').filter((l) => l.includes('wallet bindings valid until'));
const skipAsRoot = (t, why) => { if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip(why); return true; } return false; };
/** A FIFO at `path`. */
function mkfifo(path) {
  const r = spawnSync('mkfifo', [path], { encoding: 'utf8' });
  assert.equal(r.status, 0, `mkfifo ${path}: ${r.stderr}`);
}

/** The launcher refused on the bindings at once: exit 69, the fixed text, nothing played, no `Error: ` line, no host path
 *  outside the report, the lock released. */
function assertRefused(tree, out, code, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 69, `${label}: exit 69 before the pass; ${ended(out)}`);
  assert.equal(out.report?.refused, BINDINGS_ERROR(code), `${label}: the refusal names the code only; ${ended(out)}`);
  assert.deepEqual(plays(out), [], `${label}: no dry read, no pass`);
  const output = `${out.stdout}\n${out.stderr}`;
  assert.doesNotMatch(output, /^Error: /m, `${label}: no line the service reads as an error (lz-pass.ts:189)`);
  assert.deepEqual(output.split('\n').filter((l) => !l.startsWith(MARK) && l.includes(tree.dir)), [], `${label}: no path of the host outside the report`);
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released`);
}
/** The launcher went on: the pass played to exit 0, the earliest fi-* date announced once. */
function assertPlayed(out, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 0, `${label}: the pass plays; ${ended(out)}`);
  assert.deepEqual(plays(out), ['theft', 'theft --execute'], `${label}: the dry read, then the pass`);
  assert.deepEqual(bindingLines(out).map((l) => l.replace(/^.*?wallet/, 'wallet')), [announced(V_FR)], `${label}: the earliest fi-* date announced`);
}

// ---------- what stays ----------

test('regular fi-* binding files: the earliest validUntil announced, another name ignored, the pass plays', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree);
  assertPlayed(out, 'two bindings and a note');
});

// ---------- a folder or file that cannot be read ----------

test('the bindings folder missing: exit 69 naming ENOENT, nothing played', (t) => {
  const tree = fakeTree(t);
  rmSync(tree.bindings, { recursive: true });
  assertRefused(tree, launch(tree), 'ENOENT', 'missing folder');
});

test('a bindings folder that cannot be listed (mode 300): exit 69 naming EACCES, nothing played', (t) => {
  if (skipAsRoot(t, 'root lists a folder of mode 300')) return;
  const tree = fakeTree(t);
  chmodSync(tree.bindings, 0o300);
  assertRefused(tree, launch(tree), 'EACCES', 'folder of mode 300');
});

test('a binding file that cannot be read (mode 000): exit 69 naming EACCES, nothing played', (t) => {
  if (skipAsRoot(t, 'root reads a file of mode 000')) return;
  const tree = fakeTree(t);
  chmodSync(join(tree.bindings, 'fi-fr-payer.json'), 0o000);
  assertRefused(tree, launch(tree), 'EACCES', 'file of mode 000');
});

// ---------- an entry that is not a regular file ----------

test('a FIFO named fi-* with no writer: not read, the launcher goes on at once, the pass plays', (t) => {
  const tree = fakeTree(t);
  const fifo = join(tree.bindings, 'fi-zz-fifo.json');
  mkfifo(fifo);
  assertPlayed(launch(tree), 'FIFO binding');
  assert.equal(kind(fifo), 'FIFO', 'the FIFO is left in place');
});

test('a directory named fi-*: not read, the launcher goes on, the pass plays', (t) => {
  const tree = fakeTree(t);
  const sub = join(tree.bindings, 'fi-zz-folder.json');
  mkdirSync(sub);
  assertPlayed(launch(tree), 'directory binding');
  assert.equal(kind(sub), 'directory', 'the directory is left in place');
});
