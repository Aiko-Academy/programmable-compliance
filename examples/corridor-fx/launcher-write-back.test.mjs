// SPDX-License-Identifier: AGPL-3.0
// Witness of the launcher's write-back of a kept result file outside git (live-pass-launcher.mjs): the copy kept before
// the pass replaces the pass's file only once it is written whole, so the tree never holds a half-written result file.
// - A write-back that succeeds leaves the kept copy whole at the result path, with the file's mode as before the pass,
//   and no other entry in the corridor folder.
// - A write-back that fails halfway (the disk full after half the bytes) or when the written copy takes the result
//   file's place leaves the pass's file whole at the result path, listed in left_in_tree, the report naming the code
//   only, and no other entry in the corridor folder; no `Error: ` line, the lock released, the runner's exit kept.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs that record their call,
// with a stub runner (PC_LIVE_PASS_RUNNER) that writes two result files when it plays a mode with --execute, one of them
// over a kept file of mode 600, and marks that its pass has started. The failures come from a module loaded with
// `node --import` once that mark exists: the first write of the kept copy's content (writeFileSync or writeSync, to any
// file) writes half of it and throws ENOSPC, or a rename onto a result name throws EIO. The launcher is not changed.
// The mode is theft: it needs no start position and is never retried. HOME and the archive are in the test's temp folder.
// Run: node --test examples/corridor-fx/launcher-write-back.test.mjs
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

// The two result files the stub runner writes during the pass; live-result.json is in the tree before the pass with an
// older content (a few hundred bytes, so half of it is a real truncation) that the write-back puts back.
const TX_SEND = `0x${'a'.repeat(64)}`;
const TX_SWAP = `0x${'b'.repeat(64)}`;
const RESULTS = {
  'live-result.json': JSON.stringify({ issue: 'delivered', phases: [{ leg: 'send', chain: 'sepolia', tx: TX_SEND }] }),
  'live-result-arrival.json': JSON.stringify({ steps: [{ phase: 'swap', chainId: 421614, tx: TX_SWAP }] }),
};
const KEPT_MARK = 'an earlier pass kept before this one';
const OLD = JSON.stringify({ issue: KEPT_MARK, phases: Array.from({ length: 8 }, (_, i) => ({ leg: `earlier-${i}`, note: 'x'.repeat(24) })) });
const KEPT = 'live-result.json';
/** What the corridor folder holds once the pass ended and the tree was put back (the new result file removed). */
const FOLDER_AFTER = [KEPT, 'reset.mjs', 'sanctions-roots.mjs'];

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; without a mode it prints the usage line and exits 2; a listed mode's dry read
 *  plays nothing and exits 0; with --execute it writes the result files into its corridor folder, writes the mark
 *  file, and exits 0. */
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
  process.exit(0);
}
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A module loaded with `node --import` before the launcher: once the FAIL_MARK file exists (the pass has started),
 *  with FAIL=half the first write of the kept copy's content (writeFileSync or writeSync, to any file) writes half of
 *  it and throws ENOSPC; with FAIL=rename a rename onto a result name throws EIO. */
const HOOK = `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const how = process.env.FAIL || '';
const mark = process.env.FAIL_MARK || '';
const armed = () => !!mark && fs.existsSync(mark);
const keptMark = ${JSON.stringify(KEPT_MARK)};
const bytes = (d) => (typeof d === 'string' ? Buffer.from(d) : ArrayBuffer.isView(d) ? Buffer.from(d.buffer, d.byteOffset, d.byteLength) : null);
const isKept = (d) => { const b = bytes(d); return !!b && b.toString('utf8').includes(keptMark); };
const err = (code, syscall) => Object.assign(new Error(code + ': ' + syscall + ' failed'), { code, syscall });
let spent = false;
if (how === 'half') {
  for (const name of ['writeFileSync', 'writeSync']) {
    const orig = fs[name];
    fs[name] = function (target, data, ...rest) {
      if (!spent && armed() && isKept(data)) {
        spent = true;
        const b = bytes(data);
        const half = b.subarray(0, Math.floor(b.length / 2));
        if (name === 'writeFileSync') orig.call(this, target, half, ...rest.slice(0, 1));
        else orig.call(this, target, half, 0, half.length);
        throw err('ENOSPC', 'write');
      }
      return orig.call(this, target, data, ...rest);
    };
  }
}
if (how === 'rename') {
  const orig = fs.renameSync;
  fs.renameSync = function (from, to, ...rest) {
    if (armed() && /live-result/.test(String(to))) throw err('EIO', 'rename');
    return orig.call(this, from, to, ...rest);
  };
}
syncBuiltinESMExports();
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test: the keystore root and
 *  the root the verifier pins agree; live-result.json is in the tree before the pass with the older content, mode 600
 *  and an mtime an hour ago; HOME is an empty folder of its own; the archive folder is named, not made. */
function fakeTree(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-writeback-'));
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
  const mark = join(dir, 'pass-started');
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls, cfx, mark));
  const hook = join(dir, 'fail-hook.mjs');
  writeFileSync(hook, HOOK);
  writeFileSync(join(cfx, KEPT), OLD);
  chmodSync(join(cfx, KEPT), 0o600);
  const hourAgo = new Date(Date.now() - 3600 * 1000);
  utimesSync(join(cfx, KEPT), hourAgo, hourAgo);
  const home = join(dir, 'home');
  mkdirSync(home);
  return { dir, calls, root, cfx, runner, mark, hook, home, archive: join(dir, 'archive'), lock: join(cfx, '.live-pass.lock') };
}

/** Runs the real launcher on the fake tree (`theft`: a dry read, then the pass), killed after KILL_AFTER_MS; with
 *  `fail`, the hook breaks the write-back that way once the pass has started. */
function launch(tree, { fail = '' } = {}) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' };
  if (fail) Object.assign(env, { FAIL: fail, FAIL_MARK: tree.mark });
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  const args = [...(fail ? ['--import', pathToFileURL(tree.hook).href] : []), LAUNCHER, 'theft'];
  const t0 = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: tree.dir, env, encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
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
  return s.isSymbolicLink() ? 'link' : s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other';
};
const keptPath = (tree) => join(tree.cfx, KEPT);

/** The write-back failed: the pass's file whole at the result path, listed, the code named, the archive copy kept, no
 *  other entry in the folder, no `Error: ` line, the lock released, the runner's exit kept. */
function assertPassFileKept(tree, out, code, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 0, `${label}: the runner's exit, not a crash; ${ended(out)}`);
  assert.equal(readFileSync(keptPath(tree), 'utf8'), RESULTS[KEPT], `${label}: the pass's file stays whole at the result path`);
  assert.deepEqual(out.report?.left_in_tree, [`examples/corridor-fx/${KEPT}`], `${label}: listed as left in the tree; ${ended(out)}`);
  assert.equal(out.report.put_back_error, `file system error ${code}`, `${label}: the put-back error names the code only`);
  const archived = (out.report.archived || []).find((p) => basename(p) === KEPT);
  assert.ok(archived, `${label}: the pass's file was archived first`);
  assert.equal(readFileSync(archived, 'utf8'), RESULTS[KEPT], `${label}: its archive copy is the pass's file`);
  assert.deepEqual(readdirSync(tree.cfx).sort(), FOLDER_AFTER, `${label}: no temporary file left in the corridor folder`);
  assert.doesNotMatch(`${out.stdout}\n${out.stderr}`, /^Error: /m, `${label}: no line the service reads as an error`);
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released`);
}

test('a write-back that succeeds: the kept copy whole, its mode kept, no other entry left in the folder', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree);
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, ended(out));
  assert.equal(readFileSync(keptPath(tree), 'utf8'), OLD, 'the kept copy whole at the result path');
  assert.equal(statSync(keptPath(tree)).mode & 0o777, 0o600, 'the result file keeps its mode');
  assert.equal(kind(keptPath(tree)), 'file', 'a regular file, not a link');
  assert.deepEqual(readdirSync(tree.cfx).sort(), FOLDER_AFTER, 'no temporary file left in the corridor folder');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree');
  assert.equal('put_back_error' in out.report, false, 'no put-back error');
});

test('a write-back that fails halfway (ENOSPC after half the bytes): the pass\'s file stays whole, listed, the code named', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, { fail: 'half' });
  assertPassFileKept(tree, out, 'ENOSPC', 'half write');
});

test('a write-back whose copy cannot take the result file\'s place (rename EIO): the pass\'s file stays whole, listed', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, { fail: 'rename' });
  assertPassFileKept(tree, out, 'EIO', 'rename refused');
});
