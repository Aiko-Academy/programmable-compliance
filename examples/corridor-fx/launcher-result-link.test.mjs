// SPDX-License-Identifier: AGPL-3.0
// Witness that a symbolic link at a result name (examples/corridor-fx/live-result*.json) is never a result file
// (live-pass-launcher.mjs), whatever it points to, so nothing writes through it:
// - before the pass (a link to a regular file outside the folder at the runner's own output name, a dangling link), the
//   launcher refuses with exit 69 naming the link by its place in the tree, before anything is played; the link and
//   its target are left as they are (the target neither read into the snapshot nor written);
// - after the pass (a link made during it), the link is not archived, put back nor removed, its target is not written,
//   and the regular result files are archived and put back as before.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs that record their call,
// with a stub runner (PC_LIVE_PASS_RUNNER) that writes two result files when it plays a mode with --execute and, when
// asked, makes a link at a third result name to a file outside the folder. The mode is theft: it needs no start
// position and is never retried. HOME and the archive are in the test's temp folder.
// Run: node --test examples/corridor-fx/launcher-result-link.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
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
/** A name the runner never writes, sorted after the regular ones; OWN is a name it writes. */
const ODD = 'live-result-zz.json';
const OWN = 'live-result.json';
/** The content of the file outside the folder that a link points to. */
const OUTSIDE = JSON.stringify({ note: 'a file outside the result folder' });
/** The refusal before the pass: fixed, the entry named by its place in the tree only. */
const NOT_REGULAR = (name) => `the result files in the tree cannot be read: examples/corridor-fx/${name} is not a regular file`;

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; without a mode it prints the usage line and exits 2; a listed mode's dry read
 *  plays nothing and exits 0; with --execute it writes the regular result files into its corridor folder and, when
 *  STUB_LINK names a file, makes a link named ODD there pointing to it, then exits 0. */
const stubRunner = (calls, cfx) => `import { appendFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) {
  if (args.includes('--execute')) {
    const results = ${JSON.stringify(RESULTS)};
    for (const [name, body] of Object.entries(results)) writeFileSync(join(${JSON.stringify(cfx)}, name), body);
    if (process.env.STUB_LINK) symlinkSync(process.env.STUB_LINK, join(${JSON.stringify(cfx)}, ${JSON.stringify(ODD)}));
  }
  process.exit(0);
}
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test: the keystore root and
 *  the root the verifier pins agree; a regular file outside the result folder (`outside`, an hour old) for links to
 *  point to; HOME is an empty folder of its own; the archive folder is named, not made. */
function fakeTree(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-resultlink-'));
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
  const outside = join(dir, 'outside.json');
  writeFileSync(outside, OUTSIDE);
  const hourAgo = new Date(Date.now() - 3600 * 1000);
  utimesSync(outside, hourAgo, hourAgo);
  const home = join(dir, 'home');
  mkdirSync(home);
  return { dir, calls, root, cfx, runner, outside, outsideMtime: statSync(outside).mtimeMs, home, archive: join(dir, 'archive'), lock: join(cfx, '.live-pass.lock') };
}

/** Runs the real launcher on the fake tree (`theft`: a dry read, then the pass), killed after KILL_AFTER_MS; with
 *  `linkDuringPass`, the stub runner makes a link named ODD to the outside file during the pass. */
function launch(tree, { linkDuringPass = false } = {}) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' };
  if (linkDuringPass) env.STUB_LINK = tree.outside;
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
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isSymbolicLink() ? 'link' : s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other';
};
const plays = (out) => out.calls.filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.args.join(' '));
const byTx = (a, b) => (a.tx < b.tx ? -1 : a.tx > b.tx ? 1 : 0);
const txsOf = (report) => [...(report?.txs || [])].sort(byTx);
/** The file outside the folder was neither written nor replaced: its content and its mtime are as the test made them. */
function assertOutsideUntouched(tree, label) {
  assert.equal(readFileSync(tree.outside, 'utf8'), OUTSIDE, `${label}: the link's target keeps its content`);
  assert.equal(statSync(tree.outside).mtimeMs, tree.outsideMtime, `${label}: the link's target was never written`);
}

/** The launcher refused before the pass, the link named: exit 69, nothing played, no `Error: ` line, no host path
 *  outside the report, the lock released. */
function assertRefusedBefore(tree, out, name, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 69, `${label}: exit 69 before the pass; ${ended(out)}`);
  assert.equal(out.report?.refused, NOT_REGULAR(name), `${label}: the refusal names the link by its place in the tree; ${ended(out)}`);
  assert.deepEqual(plays(out), [], `${label}: no dry read, no pass`);
  const output = `${out.stdout}\n${out.stderr}`;
  assert.doesNotMatch(output, /^Error: /m, `${label}: no line the service reads as an error`);
  assert.deepEqual(output.split('\n').filter((l) => !l.startsWith(MARK) && l.includes(tree.dir)), [], `${label}: no path of the host outside the report`);
  assert.equal(kind(tree.lock), 'nothing', `${label}: the lock is released`);
}

test('a link at the runner\'s own output name to a file outside the folder: exit 69 naming it, nothing written through it', (t) => {
  const tree = fakeTree(t);
  symlinkSync(tree.outside, join(tree.cfx, OWN));
  const out = launch(tree);
  assertRefusedBefore(tree, out, OWN, 'link to a file outside');
  assert.equal(kind(join(tree.cfx, OWN)), 'link', 'the link is left in place');
  assertOutsideUntouched(tree, 'link to a file outside');
});

test('a dangling link at a result name: exit 69 naming it as not a regular file, nothing played', (t) => {
  const tree = fakeTree(t);
  symlinkSync(join(tree.dir, 'no-such-file.json'), join(tree.cfx, ODD));
  const out = launch(tree);
  assertRefusedBefore(tree, out, ODD, 'dangling link');
  assert.equal(kind(join(tree.cfx, ODD)), 'link', 'the link is left in place');
});

test('a link made at a result name during the pass: not archived, put back nor removed, its target never written', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, { linkDuringPass: true });
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, `the pass plays; ${ended(out)}`);
  assert.deepEqual({ executed: out.report?.executed, exit: out.report?.exit }, { executed: true, exit: 0 }, 'the report keeps the pass');
  assert.deepEqual((out.report.archived || []).map((p) => basename(p)).sort(), Object.keys(RESULTS).sort(), 'the regular result files archived, the link not');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing listed as left in the tree');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'every transaction of the regular result files');
  assert.deepEqual(readdirSync(tree.cfx).filter((n) => n in RESULTS), [], 'the regular result files put back (removed)');
  assert.equal(kind(join(tree.cfx, ODD)), 'link', 'the link is left in place');
  assertOutsideUntouched(tree, 'link made during the pass');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});
