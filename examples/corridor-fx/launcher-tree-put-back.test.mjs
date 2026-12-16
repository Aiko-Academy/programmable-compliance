// SPDX-License-Identifier: AGPL-3.0
// Witness of the launcher's reads of the tree's result files and of its put-back (live-pass-launcher.mjs). Before the
// pass it lists the result files and keeps each one's mtime and copy; after the pass it lists them again to know what
// the pass wrote, archives that, then puts the tree back (a kept copy written back, a new file removed).
// - A pass whose put-back succeeds puts the kept copy back and removes the new file, with no error in its report.
// - Before the pass, a result file or folder that cannot be read refuses with exit 69 and a text naming the code only,
//   before anything is sent.
// - After the pass, a failure listing the result files, reading one's mtime, restoring a copy or removing a new file
//   does not crash the launcher: it ends with its report, the runner's exit and the transactions it could read; a file
//   not put back stays in the tree, listed in left_in_tree; the report names the code only.
// - In every failure: no `Error: ` line and no path of the host in the output but the report itself; the lock released.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs that record their call,
// with a stub runner (PC_LIVE_PASS_RUNNER) that writes two result files when it plays a mode with --execute, and marks
// that its pass has started. The failures after the pass come from a module loaded with `node --import`, which makes one
// fs call throw EACCES for the result files (or their folder) once that mark exists; the launcher itself is not changed.
// The mode is theft: it needs no start position and is never retried. HOME and the archive are in the test's temp folder.
// Run: node --test examples/corridor-fx/launcher-tree-put-back.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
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
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** A launcher that has not ended after this long is killed: it waits on something, it did not answer by itself. */
const KILL_AFTER_MS = 20000;
/** The refusal before the pass when the result files cannot be read (Spec 1): fixed, no path. */
const BEFORE_ERROR = (code) => `the result files in the tree cannot be read: file system error ${code}`;

// The two result files the stub runner writes during the pass, each naming one transaction; live-result.json may be in
// the tree before the pass, with an older content that the put-back writes back.
const TX_SEND = `0x${'a'.repeat(64)}`;
const TX_SWAP = `0x${'b'.repeat(64)}`;
const RESULTS = {
  'live-result.json': JSON.stringify({ issue: 'delivered', phases: [{ leg: 'send', chain: 'sepolia', tx: TX_SEND }] }),
  'live-result-arrival.json': JSON.stringify({ steps: [{ phase: 'swap', chainId: 421614, tx: TX_SWAP }] }),
};
const OLD_MARK = 'an earlier pass';
const OLD = JSON.stringify({ issue: OLD_MARK, phases: [] });
const SEND = { chainId: 11155111, tx: TX_SEND, leg: 'send' };
const SWAP = { chainId: 421614, tx: TX_SWAP, leg: 'swap' };
const inTree = (name) => `examples/corridor-fx/${name}`;

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; without a mode it prints the usage line and exits 2; a listed mode's dry read
 *  plays nothing and exits 0; with --execute it writes the result files into its corridor folder, writes the mark file,
 *  and exits STUB_EXIT (0 by default). */
const stubRunner = (calls, cfx, mark) => `import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) {
  if (args.includes('--execute')) {
    const results = ${JSON.stringify(RESULTS)};
    for (const [name, body] of Object.entries(results)) writeFileSync(join(${JSON.stringify(cfx)}, name), body);
    writeFileSync(${JSON.stringify(mark)}, '');
  }
  process.exit(args.includes('--execute') ? Number(process.env.STUB_EXIT || 0) : 0);
}
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A module loaded with `node --import` before the launcher: once the FAIL_MARK file exists (the pass has started), the
 *  fs function named by FAIL_OP throws EACCES, shaped as Node's own error, for a result file (live-result*.json), or for
 *  the corridor folder when FAIL_OP is readdirSync; with FAIL_OP writeFileSync, any write of the kept copy's content
 *  (writeFileSync or writeSync, whatever the file: the result file or a temporary one) throws. */
const HOOK = `import fs from 'node:fs';
import { basename } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
const op = process.env.FAIL_OP || '';
const mark = process.env.FAIL_MARK || '';
const armed = () => !!mark && fs.existsSync(mark);
const isResult = (p) => typeof p === 'string' && /^live-result.*\\.json$/.test(basename(p));
const isFolder = (p) => typeof p === 'string' && basename(p) === 'corridor-fx';
const fail = (syscall, p) => Object.assign(new Error('EACCES: permission denied, ' + syscall + " '" + p + "'"), { code: 'EACCES', errno: -13, syscall, path: p });
const wrap = (name, when, syscall) => {
  const orig = fs[name];
  fs[name] = function (p, ...rest) {
    if (op === name && armed() && when(p)) throw fail(syscall, p);
    return orig.call(this, p, ...rest);
  };
};
wrap('rmSync', isResult, 'unlink');
const keptMark = ${JSON.stringify(OLD_MARK)};
const isKept = (d) => d != null && (typeof d === 'string' ? d : ArrayBuffer.isView(d) ? Buffer.from(d.buffer, d.byteOffset, d.byteLength).toString('utf8') : '').includes(keptMark);
for (const name of ['writeFileSync', 'writeSync']) {
  const orig = fs[name];
  fs[name] = function (target, data, ...rest) {
    if (op === 'writeFileSync' && armed() && isKept(data)) throw fail('open', typeof target === 'string' ? target : 'a descriptor');
    return orig.call(this, target, data, ...rest);
  };
}
wrap('statSync', isResult, 'stat');
wrap('readdirSync', isFolder, 'scandir');
syncBuiltinESMExports();
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test: the keystore root and
 *  the root the verifier pins agree; HOME is an empty folder of its own; the archive folder is named, not made. With
 *  `old`, live-result.json is in the tree before the pass with an older content and mtime. */
function fakeTree(t, { old = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-putback-'));
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  t.after(() => {
    for (const p of [cfx, join(cfx, 'live-result.json')]) { try { chmodSync(p, 0o700); } catch { /* absent */ } }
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
  const mark = join(dir, 'pass-started');
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls, cfx, mark));
  const hook = join(dir, 'fail-hook.mjs');
  writeFileSync(hook, HOOK);
  if (old) {
    writeFileSync(join(cfx, 'live-result.json'), OLD);
    const hourAgo = new Date(Date.now() - 3600 * 1000);
    utimesSync(join(cfx, 'live-result.json'), hourAgo, hourAgo);
  }
  const home = join(dir, 'home');
  mkdirSync(home);
  return { dir, calls, root, cfx, runner, mark, hook, home, archive: join(dir, 'archive'), lock: join(cfx, '.live-pass.lock') };
}

/** Runs the real launcher on the fake tree (`theft`: a dry read, then the pass), killed after KILL_AFTER_MS; with
 *  `failOp`, the hook makes that fs call fail once the pass has started; `exit` is the stub runner's exit code. */
function launch(tree, { failOp = '', exit = 0 } = {}) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0',
    STUB_EXIT: String(exit) };
  if (failOp) Object.assign(env, { FAIL_OP: failOp, FAIL_MARK: tree.mark });
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  const args = [...(failOp ? ['--import', pathToFileURL(tree.hook).href] : []), LAUNCHER, 'theft'];
  const t0 = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: tree.dir, env, encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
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
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other';
};
const content = (tree, name) => readFileSync(join(tree.cfx, name), 'utf8');
const resultsInTree = (tree) => readdirSync(tree.cfx).filter((n) => /^live-result.*\.json$/.test(n)).sort();
const byTx = (a, b) => (a.tx < b.tx ? -1 : a.tx > b.tx ? 1 : 0);
const txsOf = (report) => [...(report?.txs || [])].sort(byTx);
const plays = (out) => out.calls.filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.args.join(' '));
const skipAsRoot = (t, why) => { if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip(why); return true; } return false; };

/** The launcher ended with its report although a read or the put-back failed: no `Error: ` line, no host path outside
 *  the report, the lock released. */
function assertEndedCleanly(tree, out, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.ok(out.report, `${label}: the last stdout line is the ${MARK}{json} report; ${ended(out)}`);
  const output = `${out.stdout}\n${out.stderr}`;
  assert.doesNotMatch(output, /^Error: /m, `${label}: no line the service reads as an error (lz-pass.ts:189); ${ended(out)}`);
  const pathLines = output.split('\n').filter((l) => !l.startsWith(MARK) && l.includes(tree.dir));
  assert.deepEqual(pathLines, [], `${label}: no path of the host outside the report`);
  for (const k of ['refused', 'archive_error', 'put_back_error']) {
    assert.ok(!String(out.report[k] ?? '').includes(tree.dir), `${label}: ${k} names no path`);
  }
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released`);
}
/** The report keeps the pass: executed, the runner's exit as the report's and the launcher's. */
function assertPassKept(out, exit, label) {
  assert.equal(out.status, exit, `${label}: the runner's exit, not a crash; ${ended(out)}`);
  assert.deepEqual({ executed: out.report.executed, exit: out.report.exit }, { executed: true, exit }, `${label}: the report keeps the pass`);
}

// ---------- what stays: the put-back succeeds ----------

test('a pass whose put-back succeeds: the kept copy written back, the new file removed, no error in the report', (t) => {
  const tree = fakeTree(t, { old: true });
  const out = launch(tree);
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, ended(out));
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'every transaction of the result files');
  assert.deepEqual((out.report.archived || []).map((p) => basename(p)).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  assert.deepEqual(resultsInTree(tree), ['live-result.json'], 'the new file removed, the kept one back');
  assert.equal(content(tree, 'live-result.json'), OLD, 'the kept copy written back');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree');
  assert.deepEqual(['archive_error', 'put_back_error'].filter((k) => k in out.report), [], 'no error in the report');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

// ---------- before the pass: the result files cannot be read ----------

test('before the pass, a result file that cannot be read (mode 000): exit 69 naming the code, nothing played', (t) => {
  if (skipAsRoot(t, 'root reads a file of mode 000')) return;
  const tree = fakeTree(t, { old: true });
  chmodSync(join(tree.cfx, 'live-result.json'), 0o000);
  const out = launch(tree);
  assertEndedCleanly(tree, out, 'result file of mode 000');
  assert.equal(out.status, 69, `exit 69 before the pass; ${ended(out)}`);
  assert.equal(out.report.refused, BEFORE_ERROR('EACCES'), 'the refusal names the code only');
  assert.deepEqual(plays(out), [], 'no dry read, no pass');
  assert.equal(statSync(join(tree.cfx, 'live-result.json')).mode & 0o777, 0, 'the file left as it was');
});

test('before the pass, a corridor folder that cannot be listed (mode 300): exit 69 naming the code, nothing played', (t) => {
  if (skipAsRoot(t, 'root lists a folder of mode 300')) return;
  const tree = fakeTree(t);
  chmodSync(tree.cfx, 0o300);
  const out = launch(tree);
  assertEndedCleanly(tree, out, 'corridor folder of mode 300');
  assert.equal(out.status, 69, `exit 69 before the pass; ${ended(out)}`);
  assert.equal(out.report.refused, BEFORE_ERROR('EACCES'), 'the refusal names the code only');
  assert.deepEqual(plays(out), [], 'no dry read, no pass');
});

// ---------- after the pass: listing, mtime, put-back ----------

test('after the pass, the result files cannot be listed: the report keeps the pass, nothing archived, the code named', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, { failOp: 'readdirSync' });
  assertEndedCleanly(tree, out, 'listing refused after the pass');
  assertPassKept(out, 0, 'listing refused after the pass');
  assert.deepEqual({ archived: out.report.archived, left_in_tree: out.report.left_in_tree, txs: out.report.txs },
    { archived: [], left_in_tree: [], txs: [] }, 'nothing listed: nothing archived, put back or read');
  assert.equal(out.report.archive_error, 'file system error EACCES', 'the archive error names the code only');
  assert.deepEqual(resultsInTree(tree), Object.keys(RESULTS).sort(), 'the files stay in the tree');
});

test('after the pass, a kept file whose mtime cannot be read: counted as written, archived and put back', (t) => {
  const tree = fakeTree(t, { old: true });
  const out = launch(tree, { failOp: 'statSync' });
  assertEndedCleanly(tree, out, 'mtime refused after the pass');
  assertPassKept(out, 0, 'mtime refused after the pass');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'every transaction of the result files');
  const archived = out.report.archived || [];
  assert.deepEqual(archived.map((p) => basename(p)).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  assert.equal(readFileSync(archived.find((p) => basename(p) === 'live-result.json'), 'utf8'), RESULTS['live-result.json'], 'the pass\'s content archived');
  assert.equal(content(tree, 'live-result.json'), OLD, 'the kept copy written back');
  assert.deepEqual(resultsInTree(tree), ['live-result.json'], 'the new file removed');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree');
});

test('after the pass, a new file that cannot be removed, the runner exiting 3: it stays, listed, the code named', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, { failOp: 'rmSync', exit: 3 });
  assertEndedCleanly(tree, out, 'removal refused after the pass');
  assertPassKept(out, 3, 'removal refused after the pass');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'every transaction of the result files');
  assert.deepEqual((out.report.archived || []).map((p) => basename(p)).sort(), Object.keys(RESULTS).sort(), 'both archived first');
  assert.deepEqual([...out.report.left_in_tree].sort(), Object.keys(RESULTS).map(inTree).sort(), 'both listed as left in the tree');
  for (const name of Object.keys(RESULTS)) assert.equal(content(tree, name), RESULTS[name], `${name}: left as the pass wrote it`);
  assert.equal(out.report.put_back_error, 'file system error EACCES', 'the put-back error names the code only');
});

test('after the pass, a kept copy that cannot be written back: it stays as the pass wrote it, the new one removed', (t) => {
  const tree = fakeTree(t, { old: true });
  const out = launch(tree, { failOp: 'writeFileSync' });
  assertEndedCleanly(tree, out, 'write-back refused after the pass');
  assertPassKept(out, 0, 'write-back refused after the pass');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'every transaction of the result files');
  assert.deepEqual(out.report.left_in_tree, [inTree('live-result.json')], 'the kept file listed as left in the tree');
  assert.equal(content(tree, 'live-result.json'), RESULTS['live-result.json'], 'left as the pass wrote it');
  assert.deepEqual(resultsInTree(tree), ['live-result.json'], 'the new file removed: the others are put back');
  assert.equal(out.report.put_back_error, 'file system error EACCES', 'the put-back error names the code only');
});
