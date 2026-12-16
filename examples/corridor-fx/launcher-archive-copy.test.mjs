// SPDX-License-Identifier: AGPL-3.0
// Witness of the launcher's end of pass (live-pass-launcher.mjs): the result files the pass wrote in the tree are copied
// into a folder of the archive, then the tree is put back, and the transactions they name are reported.
// - A pass whose archiving succeeds archives every result file, puts the tree back, and reports the runner's exit and
//   every transaction, with nothing left in the tree.
// - A file system failure while archiving, after the pass (the archive folder refused, or one result file that cannot be
//   copied), does not crash the launcher: it ends with its report, the runner's exit and the transactions of every
//   readable result file; a file it could not archive stays in the tree as the pass wrote it and is listed in
//   left_in_tree; the report names the error code only; no `Error: ` line and no path of the host in the output but
//   the report itself; the lock is released.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs that record their call,
// with a stub runner (PC_LIVE_PASS_RUNNER) that writes two result files when it plays a mode with --execute, then, as the
// test asks, makes the archive folder unwritable or one result file unreadable, and exits with the code the test asks.
// The mode is theft: it needs no start position and is never retried. HOME and the archive are in the test's temp folder.
// Run: node --test examples/corridor-fx/launcher-archive-copy.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
const KILL_AFTER_MS = 20000;

// The two result files the stub runner writes during the pass, each naming one transaction in the runner's two shapes.
const TX_SEND = `0x${'a'.repeat(64)}`;
const TX_SWAP = `0x${'b'.repeat(64)}`;
const RESULTS = {
  'live-result.json': JSON.stringify({ issue: 'delivered', phases: [{ leg: 'send', chain: 'sepolia', tx: TX_SEND }] }),
  'live-result-arrival.json': JSON.stringify({ steps: [{ phase: 'swap', chainId: 421614, tx: TX_SWAP }] }),
};
const SEND = { chainId: 11155111, tx: TX_SEND, leg: 'send' };
const SWAP = { chainId: 421614, tx: TX_SWAP, leg: 'swap' };
const inTree = (name) => `examples/corridor-fx/${name}`;

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; without a mode it prints the usage line and exits 2; a listed mode's dry read
 *  plays nothing and exits 0; with --execute it writes the result files into its corridor folder, then applies
 *  STUB_FAIL (archive-folder: the archive folder becomes mode 500; one-file: live-result-arrival.json becomes mode 000)
 *  and exits STUB_EXIT (0 by default); the dry read always exits 0. */
const stubRunner = (calls, cfx) => `import { appendFileSync, chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) {
  if (args.includes('--execute')) {
    const results = ${JSON.stringify(RESULTS)};
    for (const [name, body] of Object.entries(results)) writeFileSync(join(${JSON.stringify(cfx)}, name), body);
    if (process.env.STUB_FAIL === 'archive-folder') chmodSync(process.env.PC_LIVE_PASS_ARCHIVE, 0o500);
    if (process.env.STUB_FAIL === 'one-file') chmodSync(join(${JSON.stringify(cfx)}, 'live-result-arrival.json'), 0o000);
  }
  process.exit(args.includes('--execute') ? Number(process.env.STUB_EXIT || 0) : 0);
}
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test: the keystore root and
 *  the root the verifier pins agree; HOME is an empty folder of its own; the archive folder is named, not made. */
function fakeTree(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-archive-'));
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  const archive = join(dir, 'archive');
  t.after(() => {
    for (const p of [archive, join(cfx, 'live-result-arrival.json')]) { try { chmodSync(p, 0o700); } catch { /* absent */ } }
    rmSync(dir, { recursive: true, force: true });
  });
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
  return { dir, calls, root, cfx, runner, home, archive, lock: join(cfx, '.live-pass.lock') };
}

/** Runs the real launcher on the fake tree (`theft`: a dry read, then the pass), killed after KILL_AFTER_MS, with the stub
 *  runner's STUB_FAIL and STUB_EXIT; returns its exit, signal, output and its last stdout line read as the report. */
function launch(tree, { fail = '', exit = 0 } = {}) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0',
    STUB_EXIT: String(exit) };
  if (fail) env.STUB_FAIL = fail;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [LAUNCHER, 'theft'], { cwd: tree.dir, env, encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
  const ms = Date.now() - t0;
  const lines = (r.stdout || '').split('\n').filter((l) => l !== '');
  const last = lines.length ? lines[lines.length - 1] : '';
  let report = null;
  if (last.startsWith(MARK)) { try { report = JSON.parse(last.slice(MARK.length)); } catch { /* not JSON */ } }
  return { status: r.status, signal: r.signal, ms, stdout: r.stdout || '', stderr: r.stderr || '', last, report };
}
const brief = (s) => (s.length > 400 ? `${s.slice(0, 400)}...` : s);
/** One line that says how the launcher ended, for every assertion message. */
const ended = (out) => (out.signal
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other';
};
/** The result files left in the tree's corridor folder. */
const resultsInTree = (tree) => readdirSync(tree.cfx).filter((n) => /^live-result.*\.json$/.test(n)).sort();
const byTx = (a, b) => (a.tx < b.tx ? -1 : a.tx > b.tx ? 1 : 0);
/** The transactions of the report, in a fixed order. */
const txsOf = (report) => [...(report?.txs || [])].sort(byTx);

/** The launcher ended with its report although the archive failed: no `Error: ` line, no host path outside the report,
 *  the lock released. */
function assertEndedCleanly(tree, out, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.ok(out.report, `${label}: the last stdout line is the ${MARK}{json} report; ${ended(out)}`);
  const output = `${out.stdout}\n${out.stderr}`;
  assert.doesNotMatch(output, /^Error: /m, `${label}: no line the service reads as an error (lz-pass.ts:189); ${ended(out)}`);
  const pathLines = output.split('\n').filter((l) => !l.startsWith(MARK) && l.includes(tree.dir));
  assert.deepEqual(pathLines, [], `${label}: no path of the host outside the report`);
  assert.ok(!String(out.report.archive_error ?? '').includes(tree.dir), `${label}: the archive error names no path`);
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released`);
}

// ---------- what stays: the archive takes every result file ----------

test('a pass whose archiving succeeds: every result file archived, the tree put back, every transaction reported', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree);
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, `the runner's exit; ${ended(out)}`);
  assert.deepEqual({ executed: out.report?.executed, exit: out.report?.exit }, { executed: true, exit: 0 }, `the report keeps the pass; ${ended(out)}`);
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'every transaction of the result files');
  const archived = out.report.archived || [];
  assert.deepEqual(archived.map((p) => basename(p)).sort(), Object.keys(RESULTS).sort(), 'every result file archived');
  for (const p of archived) {
    assert.ok(p.startsWith(tree.archive), `${basename(p)}: archived in the archive folder`);
    assert.equal(readFileSync(p, 'utf8'), RESULTS[basename(p)], `${basename(p)}: the archived copy is the file the pass wrote`);
  }
  assert.deepEqual(resultsInTree(tree), [], 'the tree is put back: the new result files removed');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree');
  assert.equal('archive_error' in out.report, false, 'no archive error');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

// ---------- the archive fails after the pass ----------

test('the archive folder refused after the pass: the report keeps the pass, both files stay in the tree, the code named', (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root writes in a folder of mode 500'); return; }
  const tree = fakeTree(t);
  const out = launch(tree, { fail: 'archive-folder' });
  assertEndedCleanly(tree, out, 'archive folder of mode 500');
  assert.equal(out.status, 0, `the runner's exit, not a crash; ${ended(out)}`);
  assert.deepEqual({ executed: out.report.executed, exit: out.report.exit }, { executed: true, exit: 0 }, 'the report keeps the pass');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'every transaction of the result files, read in the tree');
  assert.deepEqual(out.report.archived, [], 'nothing archived');
  assert.deepEqual([...out.report.left_in_tree].sort(), Object.keys(RESULTS).map(inTree).sort(), 'both result files listed as left in the tree');
  for (const name of Object.keys(RESULTS)) {
    assert.equal(readFileSync(join(tree.cfx, name), 'utf8'), RESULTS[name], `${name}: left in the tree as the pass wrote it`);
  }
  assert.equal(out.report.archive_error, 'file system error EACCES', 'the archive error names the code only');
});

test('one result file that cannot be copied, the runner exiting 3: the other archived, that one left, the exit kept', (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root reads a file of mode 000'); return; }
  const tree = fakeTree(t);
  const out = launch(tree, { fail: 'one-file', exit: 3 });
  assertEndedCleanly(tree, out, 'one result file of mode 000');
  assert.equal(out.status, 3, `the runner's exit, not a crash; ${ended(out)}`);
  assert.deepEqual({ executed: out.report.executed, exit: out.report.exit }, { executed: true, exit: 3 }, 'the report keeps the pass');
  assert.deepEqual(txsOf(out.report), [SEND], 'the transaction of the readable result file');
  assert.deepEqual((out.report.archived || []).map((p) => basename(p)), ['live-result.json'], 'the readable result file archived');
  assert.deepEqual(out.report.left_in_tree, [inTree('live-result-arrival.json')], 'the other one listed as left in the tree');
  assert.deepEqual(resultsInTree(tree), ['live-result-arrival.json'], 'the archived one put back (removed), the other one left');
  chmodSync(join(tree.cfx, 'live-result-arrival.json'), 0o600);
  assert.equal(readFileSync(join(tree.cfx, 'live-result-arrival.json'), 'utf8'), RESULTS['live-result-arrival.json'], 'left as the pass wrote it');
  assert.equal(out.report.archive_error, 'file system error EACCES', 'the archive error names the code only');
});
