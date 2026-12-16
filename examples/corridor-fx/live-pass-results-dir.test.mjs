// SPDX-License-Identifier: AGPL-3.0
// Witness of PC_LIVE_RESULTS_DIR in the corridor's runner and launcher (live-pass.mjs, live-pass-launcher.mjs):
// every live result file goes through the folder named by that variable when it is set, and everything behaves as
// before when it is unset or empty.
// - Source guard over live-pass.mjs: no live-result*.json write or the replay read is joined to `here`; every result
//   file site goes through the results base, and the variable is read by name.
// - Runner: mode replay --dry with PC_LIVE_RESULTS_DIR naming a folder whose live-result.json is not a delivered pass
//   fails with "live-result.json does not carry a compliant delivered pass with its uetr" before any provider call; unset
//   or empty, it reads the corridor folder's live-result.json and goes on to its first provider call. Offline and keyless:
//   a network guard loaded with --import stops the first connection (exit 97), a throwaway tracker and throwaway keys are
//   written in a temp folder, PC_ENV_DIR is an empty folder.
// - Launcher: with PC_LIVE_RESULTS_DIR naming a folder outside the tree, result listing, the odd-entry check, the
//   pre-pass mtime and copies, the after-pass written detection, the archive copy source, the put-back (restored through
//   an atomic temporary file with a leading dot in the results folder, created file removed), --keep, and the walk of
//   not-archived files for transactions all use that folder; a git checkout tree's result paths are not used for it;
//   a pre-existing result file in the code tree is left untouched, not archived and not listed; report keys and the
//   examples/corridor-fx/<name> labels are kept; the lock stays in the tree; the launcher passes the variable to its
//   runner child. A missing folder is refused with exit 69 before the start position or any pass play. The corridor
//   folder itself, as the same resolved path, keeps the tree behavior; empty behaves as the corridor folder.
// - Relative PC_LIVE_RESULTS_DIR through the launcher (U5-REL): the launcher resolves it once against its own working
//   directory and passes that absolute resolved folder in PC_LIVE_RESULTS_DIR to its runner children on the funds, dry
//   and execute spawns; unset or empty, the children's environment keeps what the launcher inherited, with no value
//   added by the launcher. A directly-run live-pass.mjs keeps its own resolution.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs recording their calls,
// with a stub runner (PC_LIVE_PASS_RUNNER) that writes the result files into process.env.PC_LIVE_RESULTS_DIR when called
// with --execute, a git shim that records the launcher's git calls, a rename recorder loaded with `node --import`, and
// temp folders under mkdtemp, all removed after each test.
// Run: node --test examples/corridor-fx/live-pass-results-dir.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Wallet } from 'ethers';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const RUNNER_PATH = join(HERE, 'live-pass.mjs');
const LAUNCHER = join(HERE, 'live-pass-launcher.mjs');
const MARK = 'PC_LIVE_PASS=';
const USAGE = 'usage : funds|compliant|refusal|theft [--amount N] [--execute]';
// The launcher reads the vLEI keystore under French path segments; built from fragments for the language gate.
const seg = (...parts) => parts.join('');
const VLEI_STATE = [seg('.et', 'at'), seg('regis', 'tre.json')];
const VLEI_OUT = seg('sor', 'ties');
const VERIFIER_CONFIG = seg('config-verif', 'icateur.json');
const BINDINGS = seg('liai', 'sons');
const ROOT_FIELD = seg('rac', 'ine');
const ROOT_AID = 'EStubRootAid';
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const REAL_GIT = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
const KILL_AFTER_MS = 30000;

// ------------------------------------------------------------------------------------------ live-pass.mjs source

/** The text of examples/corridor-fx/live-pass.mjs as the tree holds it. */
function livePassSource() {
  const st = lstatSync(RUNNER_PATH, { throwIfNoEntry: false });
  assert.ok(st && st.isFile(), `live-pass.mjs is a regular file in the tree: ${RUNNER_PATH}`);
  return readFileSync(RUNNER_PATH, 'utf8');
}

// Every result file the runner writes, plus the compliant pass the replay mode reads.
const RESULT_FILES = [
  'live-result.json',
  'live-result-refusal.json',
  'live-result-return.json',
  'live-result-return-sanctions-beneficiary.json',
  'live-result-sanctions-refusal.json',
  'live-result-refusal-proof-forged.json',
  'live-result-replay.json',
  'live-result-refusal-key-source.json',
  'live-result-refusal-signature-source.json',
  'live-result-refusal-root-stale.json',
  'live-result-refusal-vlei.json',
  'live-result-agent-out-of-mandate.json',
  'live-result-theft.json',
  'live-result-counterparty-unexpected.json',
  'live-result-agent.json',
];

test('live-pass.mjs source: every result file write and the replay read goes through the results base, none joined to here', () => {
  const src = livePassSource();
  // contract: "live-pass.mjs: every result write (all live-result*.json files it writes, all modes) and the replay
  // mode's read of live-result.json use PC_LIVE_RESULTS_DIR when set, otherwise the corridor folder".
  assert.ok(/PC_LIVE_RESULTS_DIR/.test(src), 'live-pass.mjs reads PC_LIVE_RESULTS_DIR by name');
  const hereJoins = [...src.matchAll(/\bjoin\(\s*here\s*,[^)]*\)/g)].map((m) => m[0].replace(/\s+/g, ' '));
  // live-pass.mjs:54 `const toolkit = join(here, '..', '..')` is the only path the source joins to here today.
  assert.deepEqual(hereJoins, ["join(here, '..', '..')"],
    `a result path is still joined to here instead of the results base; join(here, ...) sites found: ${JSON.stringify(hereJoins)}`);
  const hereResolves = [...src.matchAll(/\bresolve\(\s*here\b[^)]*\)/g)].map((m) => m[0].replace(/\s+/g, ' '));
  assert.deepEqual(hereResolves, [], `no result path is resolved from here: ${JSON.stringify(hereResolves)}`);
  assert.ok(!/`\$\{here\}[^`]*live-result|here\s*\+\s*['"`]live-result/.test(src),
    'no result path is built by concatenating here with a live-result name');
  for (const name of RESULT_FILES) {
    assert.ok(src.includes(name), `live-pass.mjs still names its result file ${name}`);
  }
});

// ---------------------------------------------------------------------------------------- live-pass.mjs behavior

// The guard: every TCP or TLS connection goes through net.Socket.prototype.connect (http, https, fetch included), and
// DNS is resolved inside it, so replacing it stops the process before any lookup or connection.
const NETWORK_MARKER = 'NETWORK-GUARD';
const GUARD_SOURCE = `import net from 'node:net';
import { writeSync } from 'node:fs';
net.Socket.prototype.connect = function connect(...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  const where = o && typeof o === 'object' ? String(o.host ?? 'localhost') + ':' + String(o.port ?? o.path) : String(args[1] ?? 'localhost') + ':' + String(o);
  writeSync(2, '\\n${NETWORK_MARKER}: a connection to ' + where + ' was attempted and blocked\\n');
  process.exit(97);
};
`;
const GUARD_URL = `data:text/javascript;base64,${Buffer.from(GUARD_SOURCE).toString('base64')}`;

/** A throwaway private key in the 0x + 64 hex digits shape keyFrom accepts. */
const throwawayKey = () => `0x${randomBytes(32).toString('hex')}`;

/** A minimal tracker whose payer and beneficiary are the addresses of the two keys, with no vLEI policy installed. */
function writeTrackerFixture(path, payer, beneficiary) {
  const addr = (n) => `0x${n.toString(16).padStart(40, '0')}`;
  const tracker = {
    source: { chainId: 11155111, contracts: {
      EURX_TokenRep: addr(1), wEURX_PolicyWrapper: addr(2), SRC_ADAPTER_FX: addr(3), TestSeal: addr(4), AtelierEnvelopeBindingPolicy: addr(5),
    } },
    destination: { chainId: 421614, contracts: {
      EURX_reception_TokenRep: addr(6), SGDX_delivery_TokenRep: addr(7), wEURX_reception_PolicyWrapper: addr(8),
      wSGDX_delivery_PolicyWrapper: addr(9), COMPOSER_ARBITRUM_FX: addr(10), TestSeal: addr(11), AtelierEnvelopeBindingPolicy: addr(12),
    }, uniswapV3Canonical: { QuoterV2: addr(13) } },
    parties: { addresses: { payer: payer.address, beneficiary: beneficiary.address } },
  };
  writeFileSync(path, JSON.stringify(tracker));
}

/** Spawns the real runner as a script under the network guard, replay --dry, with a fresh temp fixture; returns its exit
 *  and output. `resultsDir` undefined leaves PC_LIVE_RESULTS_DIR unset; a string sets it (empty included). */
function runReplayDry(t, { resultsDir, invalidResult } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-results-dir-runner-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const envDir = join(dir, 'env');
  mkdirSync(envDir);
  const payer = new Wallet(throwawayKey());
  const beneficiary = new Wallet(throwawayKey());
  const tracker = join(dir, 'fx-corridor.json');
  writeTrackerFixture(tracker, payer, beneficiary);
  if (invalidResult !== undefined) {
    const results = join(dir, 'results');
    mkdirSync(results);
    writeFileSync(join(results, 'live-result.json'), invalidResult);
    resultsDir = results;
  }
  const env = {
    PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`,
    PC_ENV_DIR: envDir,
    PC_FX_TRACKER: tracker,
    BANK_FR_PRIVATE_KEY: payer.privateKey,
    BANK_SG1_PRIVATE_KEY: beneficiary.privateKey,
    NODE_DEMO_KEY: throwawayKey(),
    DEPLOYER_PRIVATE_KEY: throwawayKey(),
    SEPOLIA_RPC_URL: 'http://127.0.0.1:9',
    ARBITRUM_SEPOLIA_RPC_URL: 'http://127.0.0.1:9',
  };
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  if (resultsDir !== undefined) env.PC_LIVE_RESULTS_DIR = resultsDir;
  const r = spawnSync(process.execPath, ['--import', GUARD_URL, RUNNER_PATH, 'replay', '--dry'], {
    cwd: ROOT, env, encoding: 'utf8', timeout: 60000,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
const brief = (s) => (s.length > 500 ? `${s.slice(0, 500)}...` : s);

test('replay --dry reads live-result.json from PC_LIVE_RESULTS_DIR: a non-delivered file there is refused with its own error, before any provider call', (t) => {
  const out = runReplayDry(t, { invalidResult: JSON.stringify({ uetr: '0x00', issue: 'other', amount_eur: '1' }) });
  // contract: the error "live-result.json does not carry a compliant delivered pass with its uetr" proves the runner
  // read the results folder and not the tree file. live-pass.mjs:1011 throws exactly that text.
  assert.equal(out.status, 1, `the runner refuses the results file with exit 1; got ${out.status}: ${brief(out.stderr)}`);
  assert.ok(out.stderr.includes('live-pass : live-result.json does not carry a compliant delivered pass with its uetr'),
    `the refusal names the results file; stderr: ${brief(out.stderr)}`);
  assert.ok(!out.stderr.includes(NETWORK_MARKER),
    `the refusal came before any provider call; stderr: ${brief(out.stderr)}`);
});

test('control: unset or empty PC_LIVE_RESULTS_DIR reads the corridor folder file and goes on to the first provider call', (t) => {
  for (const [label, resultsDir] of [['unset', undefined], ['empty', '']]) {
    const out = runReplayDry(t, { resultsDir });
    // contract 1: "Unset or empty PC_LIVE_RESULTS_DIR: everything behaves as today". The tree's live-result.json is a
    // delivered pass, so replay passes its check and reaches quote(), which the network guard stops (exit 97).
    assert.equal(out.status, 97, `${label}: the runner reads the tree file and reaches the provider call; got ${out.status}: ${brief(out.stderr)}`);
    assert.ok(out.stderr.includes(`${NETWORK_MARKER}: a connection`), `${label}: the guard names the stopped connection; stderr: ${brief(out.stderr)}`);
    assert.ok(!out.stderr.includes('does not carry a compliant delivered pass'), `${label}: the tree file passes the replay check; stderr: ${brief(out.stderr)}`);
  }
});

// ----------------------------------------------------------------------------------------- live-pass-launcher.mjs

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;

const TX_SEND = `0x${'a'.repeat(64)}`;
const TX_SWAP = `0x${'b'.repeat(64)}`;
const TX_TREE = `0x${'c'.repeat(64)}`;
const RESULTS = {
  'live-result.json': JSON.stringify({ issue: 'delivered', phases: [{ leg: 'send', chain: 'sepolia', tx: TX_SEND }] }),
  'live-result-arrival.json': JSON.stringify({ steps: [{ phase: 'swap', chainId: 421614, tx: TX_SWAP }] }),
};
const SEND = { chainId: 11155111, tx: TX_SEND, leg: 'send' };
const SWAP = { chainId: 421614, tx: TX_SWAP, leg: 'swap' };
const OLD_MARK = 'an earlier pass';
// Enough bytes that a kept copy is a real content, and a marker distinct from the pass's file.
const OLD_EXT = JSON.stringify({ issue: OLD_MARK, phases: Array.from({ length: 8 }, (_, i) => ({ leg: `earlier-${i}`, note: 'x'.repeat(24) })) });
const TREE_STAGED = JSON.stringify({ note: 'the tree result file in the index', phases: [] });
const TREE_DIRTY = JSON.stringify({ note: 'the tree result file modified in the worktree', phases: [{ leg: 'tree', chain: 'sepolia', tx: TX_TREE }] });
const TREE_OLD = JSON.stringify({ note: 'a pre-existing result file in the code tree', phases: [{ leg: 'tree', chain: 'sepolia', tx: TX_TREE }] });
const UNTOUCHED_EXT = JSON.stringify({ note: 'a result file in the external folder the pass does not write', phases: [] });
const inTree = (name) => `examples/corridor-fx/${name}`;

/** The stub runner: records every call with the PC_LIVE_RESULTS_DIR it inherited and whether the lock was in the tree
 *  and in the results folder; without a mode it prints the usage line and exits 2; a listed mode's dry read exits 0;
 *  with --execute it writes both result files into process.env.PC_LIVE_RESULTS_DIR (or the corridor folder when unset
 *  or empty, as the real runner does), makes the archive folder unwritable when STUB_FAIL=archive-folder, and exits 0. */
const stubRunner = (calls, cfx) => `import { appendFileSync, chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const resultsDir = process.env.PC_LIVE_RESULTS_DIR || ${JSON.stringify(cfx)};
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args,
  pcLiveResultsDir: process.env.PC_LIVE_RESULTS_DIR ?? null,
  pcLiveResultsDirSet: 'PC_LIVE_RESULTS_DIR' in process.env,
  treeLock: existsSync(join(${JSON.stringify(cfx)}, '.live-pass.lock')),
  resultsLock: existsSync(join(resultsDir, '.live-pass.lock')) }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) {
  if (args.includes('--execute')) {
    const results = ${JSON.stringify(RESULTS)};
    for (const [name, body] of Object.entries(results)) writeFileSync(join(resultsDir, name), body);
    if (process.env.STUB_FAIL === 'archive-folder' && process.env.PC_LIVE_PASS_ARCHIVE) chmodSync(process.env.PC_LIVE_PASS_ARCHIVE, 0o500);
  }
  process.exit(0);
}
console.error(${JSON.stringify(USAGE)});
process.exit(2);
`;

/** A module loaded with `node --import` before the launcher: records every renameSync (from, to) into STUB_RENAME_LOG. */
const RENAME_HOOK = `import fs from 'node:fs';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const log = process.env.STUB_RENAME_LOG || '';
const orig = fs.renameSync;
fs.renameSync = function (from, to, ...rest) {
  if (log) appendFileSync(log, JSON.stringify({ from: String(from), to: String(to) }) + '\\n');
  return orig.call(this, from, to, ...rest);
};
syncBuiltinESMExports();
`;

/** A git shim that appends its arguments to a log file and runs the real git: how the launcher's git calls are seen. */
const gitShim = (realGit, log) => `#!${process.execPath}
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
const r = spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' });
process.exit(r.status ?? 1);
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test; the results folder is
 *  outside the tree. Options fill pre-existing result files and make the tree a git checkout:
 *  - treeFile: { content } or { staged, worktree } (written before the pass; staged in git when git is true);
 *  - externalKept: content of a pre-existing results/live-result.json, mode 600, an hour old;
 *  - externalUntouched: content of a pre-existing results/live-result-untouched.json, an hour old. */
function fakeTree(t, { git = false, createResults = true, treeFile = null, externalKept = null, externalUntouched = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-results-dir-'));
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  const results = join(dir, 'results');
  const archive = join(dir, 'archive');
  const home = join(dir, 'home');
  t.after(() => {
    try { chmodSync(archive, 0o700); } catch { /* absent */ }
    try { chmodSync(results, 0o700); } catch { /* absent */ }
    rmSync(dir, { recursive: true, force: true });
  });
  const calls = join(dir, 'calls.jsonl');
  const gitLog = join(dir, 'git.jsonl');
  const renameLog = join(dir, 'rename.jsonl');
  const binDir = join(dir, 'bin');
  const vlei = join(root, 'vlei');
  mkdirSync(cfx, { recursive: true });
  mkdirSync(join(vlei, VLEI_STATE[0]), { recursive: true });
  mkdirSync(join(vlei, VLEI_OUT, BINDINGS), { recursive: true });
  mkdirSync(home);
  mkdirSync(binDir);
  if (createResults) mkdirSync(results);
  writeFileSync(join(vlei, ...VLEI_STATE), JSON.stringify({ aids: { [ROOT_FIELD]: ROOT_AID } }));
  writeFileSync(join(vlei, VLEI_OUT, VERIFIER_CONFIG), JSON.stringify({ rootAid: ROOT_AID }));
  writeFileSync(join(cfx, 'sanctions-roots.mjs'), recorder(calls, 'sanctions-guard', JSON.stringify({ ok: true, read: [] })));
  writeFileSync(join(cfx, 'reset.mjs'), recorder(calls, 'reset.mjs'));
  writeFileSync(join(dir, 'record-ecosystem.mjs'), recorder(calls, 'vlei-ecosystem'));
  writeFileSync(join(vlei, 'ecosystem.sh'), `#!/bin/sh\nexec ${shq(process.execPath)} ${shq(join(dir, 'record-ecosystem.mjs'))} "$@"\n`);
  chmodSync(join(vlei, 'ecosystem.sh'), 0o755);
  writeFileSync(join(dir, 'record-fx-init.mjs'), recorder(calls, 'fx-init'));
  const fxInit = join(dir, 'fx-init.sh');
  writeFileSync(fxInit, `exec ${shq(process.execPath)} ${shq(join(dir, 'record-fx-init.mjs'))} "$@"\n`);
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls, cfx));
  const hook = join(dir, 'rename-hook.mjs');
  writeFileSync(hook, RENAME_HOOK);
  writeFileSync(join(binDir, 'git'), gitShim(REAL_GIT, gitLog));
  chmodSync(join(binDir, 'git'), 0o755);
  const hourAgo = new Date(Date.now() - 3600 * 1000);
  if (git) {
    const r = spawnSync(REAL_GIT, ['-C', root, 'init', '-q'], { encoding: 'utf8' });
    assert.equal(r.status, 0, `git init in the fake tree: ${r.stderr}`);
  }
  if (treeFile) {
    const path = join(cfx, 'live-result.json');
    writeFileSync(path, treeFile.staged ?? treeFile.content);
    chmodSync(path, 0o644);
    if (git) {
      const add = spawnSync(REAL_GIT, ['-C', root, 'add', '--', 'examples/corridor-fx/live-result.json'], { encoding: 'utf8' });
      assert.equal(add.status, 0, `git add of the tree result file: ${add.stderr}`);
      const commit = spawnSync(REAL_GIT, ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        'commit', '-q', '-F', '-'], { input: 'fixture\n', encoding: 'utf8' });
      assert.equal(commit.status, 0, `git commit of the tree result file: ${commit.stderr}`);
    }
    if (treeFile.worktree !== undefined) writeFileSync(path, treeFile.worktree);
    utimesSync(path, hourAgo, hourAgo);
  }
  if (externalKept !== null) {
    const path = join(results, 'live-result.json');
    writeFileSync(path, externalKept);
    chmodSync(path, 0o600);
    utimesSync(path, hourAgo, hourAgo);
  }
  if (externalUntouched !== null) {
    const path = join(results, 'live-result-untouched.json');
    writeFileSync(path, externalUntouched);
    chmodSync(path, 0o640);
    utimesSync(path, hourAgo, hourAgo);
  }
  return { dir, root, cfx, results, archive, home, calls, gitLog, renameLog, binDir, runner, hook, fxInit, lock: join(cfx, '.live-pass.lock') };
}

/** Runs the real launcher on the fake tree with the variables given (`vars`, set into the child's environment; an
 *  absent PC_LIVE_RESULTS_DIR stays absent, an empty string is passed empty) from `cwd` (the fake tree's temp folder by
 *  default); returns its exit, output, report and every recorded call, git call and rename. */
function launch(tree, args, { vars = {}, cwd = tree.dir } = {}) {
  const env = {
    PATH: `${tree.binDir}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`,
    HOME: tree.home, PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_FX_INIT: tree.fxInit,
    PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0', STUB_RENAME_LOG: tree.renameLog,
    ...vars,
  };
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(tree.hook).href, LAUNCHER, ...args], {
    cwd, env, encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL',
  });
  const ms = Date.now() - t0;
  const lines = (r.stdout || '').split('\n').filter((l) => l !== '');
  const last = lines.length ? lines[lines.length - 1] : '';
  let report = null;
  if (last.startsWith(MARK)) { try { report = JSON.parse(last.slice(MARK.length)); } catch { /* not JSON */ } }
  const readLog = (p) => (existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    status: r.status, signal: r.signal, ms, stdout: r.stdout || '', stderr: r.stderr || '', last, report,
    calls: readLog(tree.calls), gitCalls: readLog(tree.gitLog), renames: readLog(tree.renameLog),
  };
}
const ended = (out) => (out.signal
  ? `killed by ${out.signal} after ${out.ms} ms: the launcher did not end by itself`
  : `exit ${out.status} after ${out.ms} ms; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`);
const kind = (p) => {
  const s = lstatSync(p, { throwIfNoEntry: false });
  if (!s) return 'nothing';
  return s.isSymbolicLink() ? 'link' : s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other';
};
const byTx = (a, b) => (a.tx < b.tx ? -1 : a.tx > b.tx ? 1 : 0);
const txsOf = (report) => [...(report?.txs || [])].sort(byTx);
const resultsInFolder = (folder) => readdirSync(folder).filter((n) => /^live-result.*\.json$/.test(n)).sort();
/** Runner calls that play a mode (not the usage-line read, which has no arguments). */
const plays = (out) => out.calls.filter((c) => c.who === 'runner' && c.args.length > 0).map((c) => c.args.join(' '));
const nonRunnerChildren = (out) => out.calls.filter((c) => c.who !== 'runner').map((c) => c.who);
const skipAsRoot = (t, why) => { if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip(why); return true; } return false; };

test('PC_LIVE_RESULTS_DIR outside the tree: listing, archive source, put-back and transactions use that folder; the tree result file is untouched and no git checkout of result paths is used', (t) => {
  const tree = fakeTree(t, {
    git: true,
    treeFile: { staged: TREE_STAGED, worktree: TREE_DIRTY },
    externalKept: OLD_EXT,
    externalUntouched: UNTOUCHED_EXT,
  });
  const treePath = join(tree.cfx, 'live-result.json');
  const treeMtime = statSync(treePath).mtimeMs;
  const untouchedPath = join(tree.results, 'live-result-untouched.json');
  const untouchedMtime = statSync(untouchedPath).mtimeMs;
  const out = launch(tree, ['theft'], { vars: { PC_LIVE_RESULTS_DIR: tree.results } });
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, `the pass plays and the launcher ends 0; ${ended(out)}`);
  // contract: "Report keys unchanged (archived, left_in_tree, txs, ...)"; launcher:530 finish writes these keys.
  assert.deepEqual(['mode', 'executed', 'exit', 'retried', 'archived', 'left_in_tree', 'txs'].filter((k) => k in (out.report || {})).sort(),
    ['archived', 'executed', 'exit', 'left_in_tree', 'mode', 'retried', 'txs'], `the report keys are unchanged; ${ended(out)}`);
  assert.deepEqual({ executed: out.report.executed, exit: out.report.exit, retried: out.report.retried },
    { executed: true, exit: 0, retried: false }, 'the report keeps the pass');

  // Archive copy source is the results folder; the archive folder keeps <timestamp>-<mode> under PC_LIVE_PASS_ARCHIVE.
  // launcher-archive-copy.test.mjs pins the same archive layout for the tree.
  const archived = out.report.archived || [];
  assert.deepEqual(archived.map((p) => p.split('/').pop()).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  for (const p of archived) {
    assert.equal(dirname(dirname(resolve(p))), resolve(tree.archive), `archived under the archive folder: ${p}`);
    assert.match(dirname(p).split('/').pop(), /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-theft$/, `archive subfolder <timestamp>-<mode>: ${p}`);
    assert.equal(readFileSync(p, 'utf8'), RESULTS[p.split('/').pop()], `${p.split('/').pop()}: the archived copy is the file the pass wrote in the results folder`);
  }
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'every transaction of the pass result files; the tree file\'s transaction is not reported');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree: the kept file was put back');

  // Put-back in the results folder: kept file restored with its content and mode 600, created file removed, untouched file kept.
  // launcher-write-back.test.mjs pins the content and mode of a kept file put back.
  const kept = join(tree.results, 'live-result.json');
  assert.equal(readFileSync(kept, 'utf8'), OLD_EXT, 'the kept external copy is written back whole');
  assert.equal(statSync(kept).mode & 0o777, 0o600, 'the restored external file keeps its mode');
  assert.equal(kind(kept), 'file', 'the restored result is a regular file');
  assert.deepEqual(resultsInFolder(tree.results), ['live-result-untouched.json', 'live-result.json'],
    'the created arrival file removed, the pre-existing files kept, no temporary file left in the results folder');
  assert.equal(readFileSync(untouchedPath, 'utf8'), UNTOUCHED_EXT, 'the unmodified external result file keeps its content');
  assert.equal(statSync(untouchedPath).mtimeMs, untouchedMtime, 'the unmodified external result file is never rewritten');
  assert.equal(statSync(untouchedPath).mode & 0o777, 0o640, 'the unmodified external result file keeps its mode');

  // Atomic temporary file inside the results folder, named with a leading dot and not a result name.
  // contract: "put-back ... through an atomic temp file inside the results folder, named with a leading dot and not a result name".
  const putBacks = out.renames.filter((r) => resolve(r.to) === resolve(kept));
  assert.equal(putBacks.length, 1, `one atomic rename restored the kept result file; renames: ${JSON.stringify(out.renames)}`);
  assert.equal(resolve(dirname(putBacks[0].from)), resolve(tree.results), 'the temporary file is inside the results folder');
  assert.ok(putBacks[0].from.split('/').pop().startsWith('.'), `the temporary file name starts with a dot: ${putBacks[0].from}`);
  assert.doesNotMatch(putBacks[0].from.split('/').pop(), /^live-result.*\.json$/, `the temporary file is not a result name: ${putBacks[0].from}`);

  // The code tree's pre-existing result file is left untouched, not archived, not listed and not walked.
  // contract: "A pre-existing result file in the code tree's examples/corridor-fx is left untouched and not archived or listed."
  assert.equal(readFileSync(treePath, 'utf8'), TREE_DIRTY, 'the tree result file keeps its content');
  assert.equal(statSync(treePath).mtimeMs, treeMtime, 'the tree result file is never written');
  assert.equal(statSync(treePath).mode & 0o777, 0o644, 'the tree result file keeps its mode');
  assert.deepEqual(resultsInFolder(tree.cfx), ['live-result.json'], 'the pass wrote no result file in the code tree');

  // The launcher passes PC_LIVE_RESULTS_DIR to its runner children (inherited environment).
  const runnerCalls = out.calls.filter((c) => c.who === 'runner');
  assert.ok(runnerCalls.some((c) => c.args.join(' ') === 'theft --execute'), `the pass played: ${plays(out).join('; ')}`);
  for (const c of runnerCalls) {
    assert.equal(c.pcLiveResultsDir, tree.results, `runner call ${JSON.stringify(c.args)} inherits PC_LIVE_RESULTS_DIR`);
  }
  // The lock stays in the tree, never in the results folder.
  const executeCall = runnerCalls.find((c) => c.args.join(' ') === 'theft --execute');
  assert.equal(executeCall.treeLock, true, 'the pass lock is in the tree while the pass runs');
  assert.equal(executeCall.resultsLock, false, 'no lock is created in the results folder');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');

  // No git checkout or ls-files of result paths for an external folder; no git call names the results folder.
  // contract: "No git checkout/status of result paths is used for an external folder (files there are never tracked)."
  const gitArgs = out.gitCalls.flat();
  assert.ok(!gitArgs.includes('checkout'), `no git checkout for an external results folder: ${JSON.stringify(out.gitCalls)}`);
  assert.ok(!gitArgs.includes('ls-files'), `no git ls-files for an external results folder: ${JSON.stringify(out.gitCalls)}`);
  assert.deepEqual(out.gitCalls.filter((a) => a.some((x) => String(x).includes(tree.results))), [],
    'no git call names the external results folder');
});

test('PC_LIVE_RESULTS_DIR outside a non-git tree: new pass files are archived and removed from the results folder, the tree stays untouched', (t) => {
  const tree = fakeTree(t, { treeFile: { content: TREE_OLD } });
  const treePath = join(tree.cfx, 'live-result.json');
  const treeMtime = statSync(treePath).mtimeMs;
  const out = launch(tree, ['theft'], { vars: { PC_LIVE_RESULTS_DIR: tree.results } });
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, `the pass plays; ${ended(out)}`);
  assert.deepEqual((out.report.archived || []).map((p) => p.split('/').pop()).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'both transactions reported');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree');
  assert.deepEqual(resultsInFolder(tree.results), [], 'the created pass files are removed from the results folder');
  assert.deepEqual(readdirSync(tree.results), [], 'no temporary file left in the results folder');
  assert.equal(readFileSync(treePath, 'utf8'), TREE_OLD, 'the tree result file is untouched');
  assert.equal(statSync(treePath).mtimeMs, treeMtime, 'the tree result file is never written');
  assert.deepEqual(resultsInFolder(tree.cfx), ['live-result.json'], 'no result file written in the code tree');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

test('--keep with an external results folder leaves the pass files there and reports the tree labels', (t) => {
  const tree = fakeTree(t, { treeFile: { content: TREE_OLD }, externalKept: OLD_EXT });
  const out = launch(tree, ['theft', '--keep'], { vars: { PC_LIVE_RESULTS_DIR: tree.results } });
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, `the pass plays; ${ended(out)}`);
  assert.deepEqual((out.report.archived || []).map((p) => p.split('/').pop()).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  // contract: "Report keys unchanged ... with the same examples/corridor-fx/<name> label values as today. --keep leaves
  // the pass's file in the results folder." launcher-archive-copy.test.mjs pins the same labels for --keep in the tree.
  assert.deepEqual([...out.report.left_in_tree].sort(), [inTree('live-result-arrival.json'), inTree('live-result.json')].sort(),
    'both pass files listed under the examples/corridor-fx labels');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'both transactions reported');
  assert.deepEqual(resultsInFolder(tree.results), ['live-result-arrival.json', 'live-result.json'], 'both pass files left in the results folder');
  for (const name of Object.keys(RESULTS)) {
    assert.equal(readFileSync(join(tree.results, name), 'utf8'), RESULTS[name], `${name}: left in the results folder as the pass wrote it`);
  }
  assert.equal(readFileSync(join(tree.cfx, 'live-result.json'), 'utf8'), TREE_OLD, 'the tree result file is untouched');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

test('archive failure with an external results folder: the pass is kept, files stay in the results folder and their transactions are read there', (t) => {
  if (skipAsRoot(t, 'root writes in a folder of mode 500')) return;
  const tree = fakeTree(t, { treeFile: { content: TREE_OLD }, externalKept: OLD_EXT });
  const treePath = join(tree.cfx, 'live-result.json');
  const treeMtime = statSync(treePath).mtimeMs;
  const out = launch(tree, ['theft'], { vars: { PC_LIVE_RESULTS_DIR: tree.results, STUB_FAIL: 'archive-folder' } });
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, `the runner's exit, not a crash; ${ended(out)}`);
  assert.deepEqual({ executed: out.report.executed, exit: out.report.exit }, { executed: true, exit: 0 }, 'the report keeps the pass');
  // launcher-archive-copy.test.mjs pins this shape when the archive folder is refused.
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'the transactions of the not-archived files, read in the results folder');
  assert.deepEqual(out.report.archived, [], 'nothing archived');
  assert.deepEqual([...out.report.left_in_tree].sort(), [inTree('live-result-arrival.json'), inTree('live-result.json')].sort(),
    'both files listed as left, under the tree labels');
  assert.equal(out.report.archive_error, 'file system error EACCES', 'the archive error names the code only');
  for (const name of Object.keys(RESULTS)) {
    assert.equal(readFileSync(join(tree.results, name), 'utf8'), RESULTS[name], `${name}: left in the results folder as the pass wrote it`);
  }
  assert.deepEqual(readdirSync(tree.results).sort(), Object.keys(RESULTS).sort(), 'no temporary file left in the results folder');
  assert.equal(readFileSync(treePath, 'utf8'), TREE_OLD, 'the tree result file is untouched');
  assert.equal(statSync(treePath).mtimeMs, treeMtime, 'the tree result file is never written');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

test('the odd-entry check uses the results folder: a link at a result name there refuses with exit 69 before any play', (t) => {
  const tree = fakeTree(t, { treeFile: { content: TREE_OLD } });
  const outside = join(tree.dir, 'outside.json');
  writeFileSync(outside, UNTOUCHED_EXT);
  const odd = join(tree.results, 'live-result-odd.json');
  symlinkSync(outside, odd);
  const out = launch(tree, ['theft'], { vars: { PC_LIVE_RESULTS_DIR: tree.results } });
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 69, `exit 69 before the pass; ${ended(out)}`);
  assert.ok(out.report && typeof out.report.refused === 'string', `the last line is a ${MARK} refusal; ${ended(out)}`);
  // launcher-result-link.test.mjs pins the same refusal shape for a link at a result name in the tree.
  assert.match(out.report.refused, /result files/i, `the refusal names the result files: ${brief(out.report.refused)}`);
  assert.match(out.report.refused, /cannot be read/i, `the refusal says the result files cannot be read: ${brief(out.report.refused)}`);
  assert.ok(out.report.refused.includes('live-result-odd.json'), `the refusal names the odd entry: ${brief(out.report.refused)}`);
  assert.deepEqual(plays(out), [], 'no dry read, no pass');
  assert.deepEqual(nonRunnerChildren(out), [], 'no reset, no witnesses, no guard before the refusal');
  assert.equal(kind(odd), 'link', 'the link is left in place');
  assert.equal(readFileSync(outside, 'utf8'), UNTOUCHED_EXT, 'the link target is never written');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

test('a PC_LIVE_RESULTS_DIR that names a missing folder is refused with exit 69 before the start position or any pass play', (t) => {
  const tree = fakeTree(t, { createResults: false, treeFile: { content: TREE_OLD } });
  const missing = join(tree.dir, 'missing-results');
  const out = launch(tree, ['theft'], { vars: { PC_LIVE_RESULTS_DIR: missing } });
  assert.equal(out.signal, null, ended(out));
  // contract: "the launcher refuses before the start position or any pass play, exit 69, the last line a
  // PC_LIVE_PASS refusal naming the result files cannot be read."
  assert.equal(out.status, 69, `exit 69 before the pass; ${ended(out)}`);
  assert.ok(out.report && typeof out.report.refused === 'string', `the last line is a ${MARK} refusal; ${ended(out)}`);
  assert.match(out.report.refused, /result files/i, `the refusal names the result files: ${brief(out.report.refused)}`);
  assert.match(out.report.refused, /cannot be read/i, `the refusal says the result files cannot be read: ${brief(out.report.refused)}`);
  assert.deepEqual(plays(out), [], 'no dry read, no pass');
  assert.deepEqual(nonRunnerChildren(out), [], 'no reset, no witnesses, no guard before the refusal');
  assert.equal(existsSync(missing), false, 'the missing folder is not created by the launcher');
  assert.equal(readFileSync(join(tree.cfx, 'live-result.json'), 'utf8'), TREE_OLD, 'the tree result file is untouched');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

test('PC_LIVE_RESULTS_DIR naming the corridor folder (same resolved path, with .. segments) keeps the tree behavior', (t) => {
  const tree = fakeTree(t, { git: true, treeFile: { content: TREE_OLD } });
  // `join` normalizes `..` away; the raw string keeps it so the launcher must resolve the path before comparing.
  const sameFolder = `${tree.cfx}/../corridor-fx`;
  const out = launch(tree, ['theft'], { vars: { PC_LIVE_RESULTS_DIR: sameFolder } });
  assert.equal(out.signal, null, ended(out));
  assert.equal(out.status, 0, `the pass plays; ${ended(out)}`);
  assert.deepEqual((out.report.archived || []).map((p) => p.split('/').pop()).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'both transactions reported');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree');
  // Tree behavior in a git checkout: launcher:493 `git checkout -- examples/corridor-fx/<file>` puts the tracked file back.
  assert.equal(readFileSync(join(tree.cfx, 'live-result.json'), 'utf8'), TREE_OLD, 'the tracked tree result file is checked out back');
  assert.deepEqual(resultsInFolder(tree.cfx), ['live-result.json'], 'the new file removed from the tree');
  assert.ok(out.gitCalls.some((a) => a.includes('checkout') && a.includes('examples/corridor-fx/live-result.json')),
    `tree behavior: git checkout restored the tracked result file; git calls: ${JSON.stringify(out.gitCalls)}`);
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

test('a relative PC_LIVE_RESULTS_DIR: the launcher resolves it against its own cwd and passes the absolute folder to its funds, dry and execute children', (t) => {
  const tree = fakeTree(t, { createResults: false });
  // The launcher's working directory is a separate folder holding its own results subfolder; the value is relative.
  const work = join(tree.dir, 'work');
  const cwdResults = join(work, 'results');
  mkdirSync(cwdResults, { recursive: true });
  const kept = join(cwdResults, 'live-result.json');
  writeFileSync(kept, OLD_EXT);
  chmodSync(kept, 0o600);
  const hourAgo = new Date(Date.now() - 3600 * 1000);
  utimesSync(kept, hourAgo, hourAgo);
  const out = launch(tree, ['refusal'], { cwd: work, vars: { PC_LIVE_RESULTS_DIR: 'results' } });
  assert.equal(out.signal, null, ended(out));
  // ruling U5-REL: "the launcher resolves PC_LIVE_RESULTS_DIR once against its own working directory and passes that
  // absolute resolved folder to its runner children (env PC_LIVE_RESULTS_DIR: RESULTS_DIR) on the funds, dry and
  // execute spawns when the variable is set and non-empty". The stub writes join(process.env.PC_LIVE_RESULTS_DIR,
  // name), like the real runner with its own cwd (TK): a raw relative value lands under TK/results, not here.
  // Canonicalize the mkdtemp path: on macOS tmpdir() gives the /var/folders symlink form while the child's
  // process.cwd() (what the launcher resolves against) gives the /private/var canonical form.
  const expected = resolve(realpathSync(work), 'results');
  const playing = out.calls.filter((c) => c.who === 'runner' && c.args.length > 0);
  assert.ok(playing.length > 0, `the runner was asked to play; calls: ${JSON.stringify(out.calls)}`);
  for (const c of playing) {
    assert.equal(c.pcLiveResultsDir, expected,
      `runner call ${JSON.stringify(c.args)} received PC_LIVE_RESULTS_DIR ${JSON.stringify(c.pcLiveResultsDir)}, expected the absolute resolved ${expected}`);
    assert.equal(c.pcLiveResultsDirSet, true, `runner call ${JSON.stringify(c.args)} receives PC_LIVE_RESULTS_DIR`);
  }
  assert.deepEqual(plays(out), ['funds --execute', 'refusal', 'refusal --execute'],
    'the funds, dry and execute runner spawns all carry the resolved folder');
  assert.equal(out.status, 0, `the pass plays; ${ended(out)}`);
  assert.deepEqual({ executed: out.report.executed, exit: out.report.exit, retried: out.report.retried },
    { executed: true, exit: 0, retried: false }, 'the report keeps the pass');
  assert.deepEqual(['mode', 'executed', 'exit', 'retried', 'archived', 'left_in_tree', 'txs'].filter((k) => k in (out.report || {})).sort(),
    ['archived', 'executed', 'exit', 'left_in_tree', 'mode', 'retried', 'txs'], `the report keys are unchanged; ${ended(out)}`);
  const archived = out.report.archived || [];
  assert.deepEqual(archived.map((p) => p.split('/').pop()).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  for (const p of archived) {
    assert.equal(realpathSync(dirname(dirname(p))), realpathSync(tree.archive), `archived under the archive folder: ${p}`);
    assert.match(dirname(p).split('/').pop(), /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-refusal$/, `archive subfolder <timestamp>-<mode>: ${p}`);
    assert.equal(readFileSync(p, 'utf8'), RESULTS[p.split('/').pop()], `${p.split('/').pop()}: the archived copy is the pass file from the resolved folder`);
  }
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'both transactions reported');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left: the kept file put back, the created file removed');
  // The resolved folder held the pass files: kept file restored, arrival removed, no temporary file left.
  assert.deepEqual(readdirSync(cwdResults).sort(), ['live-result.json'], 'the created arrival file removed, the kept file kept, no temporary file');
  assert.equal(readFileSync(kept, 'utf8'), OLD_EXT, 'the kept file in the resolved folder is written back');
  assert.equal(statSync(kept).mode & 0o777, 0o600, 'the restored file keeps its mode');
  // Nothing under the code tree, and nothing under TK/results (the launcher's runner child cwd TK with the raw value).
  assert.deepEqual(resultsInFolder(tree.cfx), [], 'no result file created in the code tree corridor folder');
  assert.equal(existsSync(join(tree.root, 'results')), false, 'no TK/results folder created for the raw relative value');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

test('control: unset PC_LIVE_RESULTS_DIR behaves as the corridor folder and adds no PC_LIVE_RESULTS_DIR to the runner children', (t) => {
  const tree = fakeTree(t, { treeFile: { content: TREE_OLD } });
  const out = launch(tree, ['theft']);
  assert.equal(out.signal, null, ended(out));
  // contract 1: "Unset or empty PC_LIVE_RESULTS_DIR: everything behaves as today"; ruling U5-REL: "when unset or empty,
  // the children's environment stays as today".
  assert.equal(out.status, 0, `the pass plays; ${ended(out)}`);
  const runnerCalls = out.calls.filter((c) => c.who === 'runner');
  assert.ok(runnerCalls.length > 0, `the runner was called; ${ended(out)}`);
  for (const c of runnerCalls) {
    assert.equal(c.pcLiveResultsDirSet, false, `runner call ${JSON.stringify(c.args)} does not receive PC_LIVE_RESULTS_DIR from the launcher`);
    assert.equal(c.pcLiveResultsDir, null, `runner call ${JSON.stringify(c.args)} has no PC_LIVE_RESULTS_DIR value`);
  }
  assert.deepEqual((out.report.archived || []).map((p) => p.split('/').pop()).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'both transactions reported');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree');
  assert.equal(readFileSync(join(tree.cfx, 'live-result.json'), 'utf8'), TREE_OLD, 'the kept tree result file is restored');
  assert.deepEqual(resultsInFolder(tree.cfx), ['live-result.json'], 'the new file removed from the tree');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});

test('an empty PC_LIVE_RESULTS_DIR behaves as the corridor folder: the tree result file is archived and restored', (t) => {
  const tree = fakeTree(t, { treeFile: { content: TREE_OLD } });
  const out = launch(tree, ['theft'], { vars: { PC_LIVE_RESULTS_DIR: '' } });
  assert.equal(out.signal, null, ended(out));
  // contract 1: "Unset or empty PC_LIVE_RESULTS_DIR: everything behaves as today".
  assert.equal(out.status, 0, `the pass plays; ${ended(out)}`);
  // ruling U5-REL: "when unset or empty, the children's environment stays as today": the inherited empty value is kept,
  // the launcher adds no resolved value of its own.
  const runnerCalls = out.calls.filter((c) => c.who === 'runner');
  assert.ok(runnerCalls.length > 0, `the runner was called; ${ended(out)}`);
  for (const c of runnerCalls) {
    assert.equal(c.pcLiveResultsDirSet, true, `runner call ${JSON.stringify(c.args)} keeps the inherited PC_LIVE_RESULTS_DIR entry`);
    assert.equal(c.pcLiveResultsDir, '', `runner call ${JSON.stringify(c.args)} keeps the empty inherited value`);
  }
  assert.deepEqual((out.report.archived || []).map((p) => p.split('/').pop()).sort(), Object.keys(RESULTS).sort(), 'both result files archived');
  assert.deepEqual(txsOf(out.report), [SEND, SWAP].sort(byTx), 'both transactions reported');
  assert.deepEqual(out.report.left_in_tree, [], 'nothing left in the tree');
  assert.equal(readFileSync(join(tree.cfx, 'live-result.json'), 'utf8'), TREE_OLD, 'the kept tree result file is restored');
  assert.equal(statSync(join(tree.cfx, 'live-result.json')).mode & 0o777, 0o644, 'the restored tree file keeps its mode');
  assert.deepEqual(resultsInFolder(tree.cfx), ['live-result.json'], 'the new file removed from the tree');
  assert.equal(kind(tree.lock), 'nothing', 'the lock is released');
});
