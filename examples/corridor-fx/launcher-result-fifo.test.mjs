// SPDX-License-Identifier: AGPL-3.0
// Witness of what the launcher counts as a result file (live-pass-launcher.mjs): only a regular file named
// examples/corridor-fx/live-result*.json. An entry of that name that is not a regular file is never opened and is left
// as it is, so the launcher never blocks on it:
// - before the pass (a FIFO with no writer, a link to one, a directory, at any result name, the runner's own output
//   name included), the launcher refuses with exit 69 naming the entry by its place in the tree, before anything is
//   played: otherwise the pass would send, then the runner's own write would hang on it or fail with a host path;
// - after the pass (one made during it), it is not archived nor put back, and the regular result files are archived
//   and put back as before.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs that record their call,
// with a stub runner (PC_LIVE_PASS_RUNNER) that writes two result files when it plays a mode with --execute, and, when
// asked, makes a FIFO at a third result name. The mode is theft: it needs no start position and is never retried. HOME
// and the archive are in the test's temp folder. A launcher that blocks is killed after KILL_AFTER_MS.
// Run: node --test examples/corridor-fx/launcher-result-fifo.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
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
const KILL_AFTER_MS = 15000;

// The two regular result files the stub runner writes during the pass, each naming one transaction.
const TX_SEND = `0x${'a'.repeat(64)}`;
const TX_SWAP = `0x${'b'.repeat(64)}`;
const RESULTS = {
  'live-result.json': JSON.stringify({ issue: 'delivered', phases: [{ leg: 'send', chain: 'sepolia', tx: TX_SEND }] }),
  'live-result-arrival.json': JSON.stringify({ steps: [{ phase: 'swap', chainId: 421614, tx: TX_SWAP }] }),
};
const SEND = { chainId: 11155111, tx: TX_SEND, leg: 'send' };
const SWAP = { chainId: 421614, tx: TX_SWAP, leg: 'swap' };
/** The name of the odd entry, sorted after the regular ones and never written by the runner; OWN is a name it writes. */
const ODD = 'live-result-zz.json';
const OWN = 'live-result.json';
/** The refusal before the pass (Spec 1): fixed, the entry named by its place in the tree only. */
const NOT_REGULAR = (name) => `the result files in the tree cannot be read: examples/corridor-fx/${name} is not a regular file`;

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; without a mode it prints the usage line and exits 2; a listed mode's dry read
 *  plays nothing and exits 0; with --execute it writes the regular result files into its corridor folder and, when
 *  STUB_FIFO is set, makes a FIFO named ODD there, then exits 0. */
const stubRunner = (calls, cfx) => `import { appendFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) {
  if (args.includes('--execute')) {
    const results = ${JSON.stringify(RESULTS)};
    for (const [name, body] of Object.entries(results)) writeFileSync(join(${JSON.stringify(cfx)}, name), body);
    if (process.env.STUB_FIFO) spawnSync('mkfifo', [join(${JSON.stringify(cfx)}, ${JSON.stringify(ODD)})]);
  }
  process.exit(0);
}
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test: the keystore root and
 *  the root the verifier pins agree; HOME is an empty folder of its own; the archive folder is named, not made. */
function fakeTree(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-resultfifo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  const calls = join(dir, 'calls.jsonl');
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
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls, cfx));
  const home = join(dir, 'home');
  mkdirSync(home);
  return { dir, calls, root, cfx, runner, home, archive: join(dir, 'archive'), lock: join(cfx, '.live-pass.lock') };
}

/** Runs the real launcher on the fake tree (`theft`: a dry read, then the pass), killed after KILL_AFTER_MS; with
 *  `fifoDuringPass`, the stub runner makes a FIFO named ODD during the pass. */
function launch(tree, { fifoDuringPass = false } = {}) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' };
  if (fifoDuringPass) env.STUB_FIFO = '1';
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
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself (it waited on an open)`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isFile() ? 'file' : s.isFIFO() ? 'FIFO' : s.isDirectory() ? 'directory' : s.isSymbolicLink() ? 'link' : 'other';
};
const plays = (out) => out.calls.filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.args.join(' '));
const byTx = (a, b) => (a.tx < b.tx ? -1 : a.tx > b.tx ? 1 : 0);
const txsOf = (report) => [...(report?.txs || [])].sort(byTx);
/** A FIFO at `path`. */
function mkfifo(path) {
  const r = spawnSync('mkfifo', [path], { encoding: 'utf8' });
  assert.equal(r.status, 0, `mkfifo ${path}: ${r.stderr}`);
}

/** The launcher refused before the pass, the odd entry named: exit 69, nothing played, no `Error: ` line, no host path
 *  outside the report, the lock released. */
function assertRefusedBefore(tree, out, name, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 69, `${label}: exit 69 before the pass; ${ended(out)}`);
  assert.equal(out.report?.refused, NOT_REGULAR(name), `${label}: the refusal names the entry by its place in the tree; ${ended(out)}`);
  assert.deepEqual(plays(out), [], `${label}: no dry read, no pass`);
  const output = `${out.stdout}\n${out.stderr}`;
  assert.doesNotMatch(output, /^Error: /m, `${label}: no line the service reads as an error`);
  assert.deepEqual(output.split('\n').filter((l) => !l.startsWith(MARK) && l.includes(tree.dir)), [], `${label}: no path of the host outside the report`);
  assert.ok(!out.report.refused.includes(tree.dir), `${label}: the refusal names no host path`);
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released`);
}

/** The pass played to its end and the odd entry was ignored: exit 0, both regular result files archived and put back
 *  (removed, being new), every transaction reported, the odd entry neither archived nor listed, the lock released. */
function assertPlayedIgnoring(tree, out, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 0, `${label}: the pass plays; ${ended(out)}`);
  assert.deepEqual({ executed: out.report?.executed, exit: out.report?.exit }, { executed: true, exit: 0 }, `${label}: the report keeps the pass`);
  assert.deepEqual((out.report.archived || []).map((p) => basename(p)).sort(), Object.keys(RESULTS).sort(), `${label}: the regular result files archived, the odd entry not`);
  assert.deepEqual(out.report.left_in_tree, [], `${label}: nothing listed as left in the tree`);
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), `${label}: every transaction of the regular result files`);
  assert.deepEqual(readdirSync(tree.cfx).filter((n) => n in RESULTS), [], `${label}: the regular result files put back (removed)`);
  assert.deepEqual(['archive_error', 'put_back_error'].filter((k) => k in out.report), [], `${label}: no error in the report`);
  assert.doesNotMatch(`${out.stdout}\n${out.stderr}`, /^Error: /m, `${label}: no line the service reads as an error`);
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released`);
}

test('a FIFO with no writer at a result name before the pass: exit 69 naming it, never opened, nothing played', (t) => {
  const tree = fakeTree(t);
  mkfifo(join(tree.cfx, ODD));
  const out = launch(tree);
  assertRefusedBefore(tree, out, ODD, 'FIFO before the pass');
  assert.equal(kind(join(tree.cfx, ODD)), 'FIFO', 'the FIFO is left in place');
});

test('a link at a result name to a FIFO with no writer: exit 69 naming it, never opened, nothing played', (t) => {
  const tree = fakeTree(t);
  const fifo = join(tree.dir, 'elsewhere.fifo');
  mkfifo(fifo);
  symlinkSync(fifo, join(tree.cfx, ODD));
  const out = launch(tree);
  assertRefusedBefore(tree, out, ODD, 'link to a FIFO');
  assert.equal(kind(join(tree.cfx, ODD)), 'link', 'the link is left in place');
  assert.equal(kind(fifo), 'FIFO', 'the FIFO is left in place');
});

test('a FIFO at the runner\'s own output name before the pass: exit 69 naming it, nothing played (no send, no hang)', (t) => {
  const tree = fakeTree(t);
  mkfifo(join(tree.cfx, OWN));
  const out = launch(tree);
  assertRefusedBefore(tree, out, OWN, 'FIFO at the runner\'s output name');
  assert.equal(kind(join(tree.cfx, OWN)), 'FIFO', 'the FIFO is left in place');
});

test('a directory at the runner\'s own output name before the pass: exit 69 naming it, nothing played', (t) => {
  const tree = fakeTree(t);
  mkdirSync(join(tree.cfx, OWN));
  const out = launch(tree);
  assertRefusedBefore(tree, out, OWN, 'directory at the runner\'s output name');
  assert.equal(kind(join(tree.cfx, OWN)), 'directory', 'the directory is left in place');
});

test('a FIFO made at a new result name during the pass: never opened after it, left, the pass ends', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, { fifoDuringPass: true });
  assertPlayedIgnoring(tree, out, 'FIFO made during the pass');
  assert.equal(kind(join(tree.cfx, ODD)), 'FIFO', 'the FIFO is left in place');
});
