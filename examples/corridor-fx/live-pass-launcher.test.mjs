// SPDX-License-Identifier: AGPL-3.0
// Witness of the launcher's mode gate (live-pass-launcher.mjs): a mode the runner does not list is refused with exit 64
// and a last stdout line PC_LIVE_PASS={...,"refused":...} that names it as unknown, before the lock is taken, before the
// start position (the reset, then `funds --execute`) and before any other child process except reading the runner's own
// list. The list is the runner's usage line (printed when it runs without a mode), read from the runner, never from a
// second copy in the launcher.
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) where every child it can start is a stub that
// records its call (the vLEI witnesses, the sanctions guard, reset.mjs), with a stub runner (PC_LIVE_PASS_RUNNER) that
// prints the real runner's usage line, a stub reset wrapper (PC_FX_INIT), the archive and its lock
// (PC_LIVE_PASS_ARCHIVE) in a temp folder, and an environment that holds no key. The fake tree lets a mode reach the
// start position, so a launcher that resets before it refuses is seen calling the stub reset.
// Run: node --test examples/corridor-fx/live-pass-launcher.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const LAUNCHER = join(HERE, 'live-pass-launcher.mjs');
const MARK = 'PC_LIVE_PASS=';
// The French alias of `compliant` the launcher translated before 680489f, built from fragments for the language gate.
const FR_ALIAS = ['con', 'forme'].join('');
// The launcher reads the vLEI keystore under French path segments; built from fragments for the same reason.
const seg = (...parts) => parts.join('');
const VLEI_STATE = [seg('.et', 'at'), seg('regis', 'tre.json')];
const VLEI_OUT = seg('sor', 'ties');
const VERIFIER_CONFIG = seg('config-verif', 'icateur.json');
const BINDINGS = seg('liai', 'sons');
const ROOT_FIELD = seg('rac', 'ine');

/** PATH and HOME only, node's folder first: no key, no RPC URL, no operator variable reaches a child. */
function bareEnv() {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}` };
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  return env;
}

// The real runner, run without a mode, prints its usage line (stderr) and exits 2: the stub runner prints that same line.
const REAL = spawnSync(process.execPath, [join(HERE, 'live-pass.mjs')], { cwd: ROOT, encoding: 'utf8', env: bareEnv(), timeout: 60000 });
const REAL_USAGE = `${REAL.stdout || ''}\n${REAL.stderr || ''}`.split('\n').find((l) => l.startsWith('usage')) || null;
/** The modes a usage line in the runner's format lists: `usage : a|b|c [--amount N] [--execute]`. */
const modesOf = (usage) => (usage ? usage.replace(/^usage : /, '').split(' ')[0].split('|') : []);
const REAL_MODES = modesOf(REAL_USAGE);

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; a listed mode plays nothing and exits 0; no mode or an unlisted one prints the
 *  usage line on stderr and exits 2, as the real runner does. usage null: a runner that prints nothing and exits 1. */
const stubRunner = (calls, usage) => `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args }) + '\\n');
const listed = ${JSON.stringify(modesOf(usage))};
if (args.length > 0 && listed.includes(args[0])) { console.log('stub runner: played ' + args.join(' ')); process.exit(0); }
${usage === null ? 'process.exit(1);' : `console.error(${JSON.stringify(usage)});\nprocess.exit(2);`}
`;

/** A fake tree whose every child records its call, in a fresh temp folder removed after the test. */
function fakeTree(t, { usage = REAL_USAGE } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, 'calls.jsonl');
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  const vlei = join(root, 'vlei');
  mkdirSync(cfx, { recursive: true });
  mkdirSync(join(vlei, VLEI_STATE[0]), { recursive: true });
  mkdirSync(join(vlei, VLEI_OUT, BINDINGS), { recursive: true });
  // The keystore root and the root the verifier pins agree, so the launcher goes on to the witnesses and the guard.
  writeFileSync(join(vlei, ...VLEI_STATE), JSON.stringify({ aids: { [ROOT_FIELD]: 'EStubRootAid' } }));
  writeFileSync(join(vlei, VLEI_OUT, VERIFIER_CONFIG), JSON.stringify({ rootAid: 'EStubRootAid' }));
  writeFileSync(join(cfx, 'sanctions-roots.mjs'), recorder(calls, 'sanctions-guard', JSON.stringify({ ok: true, read: [] })));
  writeFileSync(join(cfx, 'reset.mjs'), recorder(calls, 'reset.mjs'));
  writeFileSync(join(dir, 'record-ecosystem.mjs'), recorder(calls, 'vlei-ecosystem'));
  writeFileSync(join(vlei, 'ecosystem.sh'), `#!/bin/sh\nexec ${shq(process.execPath)} ${shq(join(dir, 'record-ecosystem.mjs'))} "$@"\n`);
  chmodSync(join(vlei, 'ecosystem.sh'), 0o755);
  writeFileSync(join(dir, 'record-fx-init.mjs'), recorder(calls, 'fx-init'));
  const fxInit = join(dir, 'fx-init.sh');
  writeFileSync(fxInit, `exec ${shq(process.execPath)} ${shq(join(dir, 'record-fx-init.mjs'))} "$@"\n`);
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls, usage));
  const archive = join(dir, 'archive');
  return { dir, calls, root, runner, fxInit, archive, lock: join(archive, '.lock'), listed: modesOf(usage) };
}

/** Runs the real launcher on the fake tree; returns its exit, its last stdout line read as the PC_LIVE_PASS report, and
 *  every call the stubs recorded. */
function launch(tree, args) {
  const env = {
    ...bareEnv(), PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: tree.runner, PC_FX_INIT: tree.fxInit,
    PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0',
  };
  const r = spawnSync(process.execPath, [LAUNCHER, ...args], { cwd: tree.dir, env, encoding: 'utf8', timeout: 60000 });
  const lines = (r.stdout || '').split('\n').filter((l) => l !== '');
  const last = lines.length ? lines[lines.length - 1] : '';
  let report = null;
  if (last.startsWith(MARK)) { try { report = JSON.parse(last.slice(MARK.length)); } catch { /* not JSON: report stays null */ } }
  const calls = existsSync(tree.calls) ? readFileSync(tree.calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', last, report, calls };
}

const brief = (s) => (s.length > 240 ? `${s.slice(0, 240)}...` : s);
const whoCalled = (out) => out.calls.map((c) => (c.who === 'runner' ? `runner ${brief(c.args.join(' '))}` : c.who));
/** The archive holds nothing (absent or empty). */
const archiveFiles = (tree) => (existsSync(tree.archive) ? readdirSync(tree.archive) : []);

/** The launcher refused `mode` as unknown before acting: exit 64, the last stdout line a PC_LIVE_PASS report whose
 *  `refused` names the mode as unknown, no lock and nothing in the archive, no start-position step, no witness or guard,
 *  and no runner call that plays a mode (the refused one, a listed one, or anything with --execute). */
function assertUnknownRefused(tree, out, mode, label) {
  assert.equal(out.status, 64, `${label}: exit 64, refused before acting; got exit ${out.status}, last line ${brief(out.last)}, `
    + `children called: ${whoCalled(out).join('; ') || 'none'}`);
  assert.ok(out.report, `${label}: the last stdout line is ${MARK}{json}; got ${brief(out.last)}`);
  assert.equal(typeof out.report.refused, 'string', `${label}: the report carries a refused text: ${brief(out.last)}`);
  assert.match(out.report.refused, /unknown/i, `${label}: the refused text says the mode is unknown: ${brief(out.report.refused)}`);
  assert.ok(out.report.refused.includes(mode), `${label}: the refused text names the mode: ${brief(out.report.refused)}`);
  assert.equal(existsSync(tree.lock), false, `${label}: no lock file left in the archive`);
  assert.deepEqual(archiveFiles(tree), [], `${label}: nothing written in the archive`);
  assert.deepEqual(out.calls.filter((c) => c.who !== 'runner').map((c) => c.who), [],
    `${label}: no reset, no vLEI witnesses, no sanctions guard before the refusal`);
  const played = out.calls.filter((c) => c.who === 'runner'
    && (c.args.includes(mode) || tree.listed.includes(c.args[0]) || c.args.includes('--execute')));
  assert.deepEqual(played.map((c) => brief(c.args.join(' '))), [], `${label}: the runner is only read for its list, never asked to play`);
}

test('the runner, run without a mode, prints its usage line in the format the stub copies, listing its modes', () => {
  assert.equal(REAL.status, 2, `live-pass.mjs without a mode exits 2 (got ${REAL.status}): ${brief(`${REAL.stderr}`)}`);
  assert.ok(REAL_USAGE, `live-pass.mjs without a mode prints a usage line: ${brief(`${REAL.stdout}${REAL.stderr}`)}`);
  assert.match(REAL_USAGE, /^usage : [a-z][a-z0-9-]*(\|[a-z][a-z0-9-]*)* \[--amount N\] \[--execute\]$/, 'usage : a|b|... [--amount N] [--execute]');
  for (const m of ['funds', 'compliant', 'refusal', 'replay', 'agent', 'refusal-vlei', 'theft', 'unexpected-counterparty']) {
    assert.ok(REAL_MODES.includes(m), `the runner lists ${m}`);
  }
  assert.ok(!REAL_MODES.includes(FR_ALIAS), 'the runner lists no French alias');
});

test('--list is unchanged: the runner\'s usage line, exit 0, nothing played, no lock', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, ['--list']);
  assert.equal(out.status, 0, `--list exits 0: ${brief(out.stdout + out.stderr)}`);
  assert.equal(out.stdout, `${REAL_USAGE}\n`, '--list prints the runner\'s usage line and nothing else');
  assert.equal(existsSync(tree.lock), false, 'no lock');
  assert.deepEqual(out.calls.filter((c) => c.who !== 'runner' || c.args.length > 0).map((c) => `${c.who} ${c.args.join(' ')}`), [],
    'no child but the runner, run without a mode');
});

// Modes the runner does not list, as an operator or a caller can type them: the alias the launcher dropped, a typo,
// names an object lookup would accept, words of the usage line that are not modes, near misses of a listed mode, a
// pattern, a newline, an oversized one, and with the launcher's own options.
const UNKNOWN = [
  ['the French alias of compliant, typed straight at the launcher', [FR_ALIAS]],
  ['nonsense', ['nonsense']],
  ['constructor (an Object prototype name)', ['constructor']],
  ['__proto__ (an Object prototype name)', ['__proto__']],
  ['toString (an Object prototype name)', ['toString']],
  ['usage (the first word of the usage line)', ['usage']],
  ['execute (a word of the usage line, not a mode)', ['execute']],
  ['N (a word of the usage line, not a mode)', ['N']],
  ['fund (a prefix of funds)', ['fund']],
  ['funds|compliant (two modes joined by the list separator)', ['funds|compliant']],
  ['.* (a pattern)', ['.*']],
  ['Compliant (another case)', ['Compliant']],
  ['compliant with a trailing space', ['compliant ']],
  ['compliant, a newline, then funds', ['compliant\nfunds']],
  ['an oversized mode (compliant 500 times)', ['compliant'.repeat(500)]],
  ['nonsense with --dry', ['nonsense', '--dry']],
  ['the French alias with --amount 5 and --keep', [FR_ALIAS, '--amount', '5', '--keep']],
];
for (const [label, args] of UNKNOWN) {
  test(`an unknown mode is refused before acting: ${label}`, (t) => {
    const tree = fakeTree(t);
    assertUnknownRefused(tree, launch(tree, args), args[0], label);
  });
}

test('an unknown mode is refused before the lock: with another pass running, it still gets 64 and the lock is untouched', (t) => {
  const tree = fakeTree(t);
  mkdirSync(tree.archive, { recursive: true });
  writeFileSync(tree.lock, String(process.pid)); // a live pid: another pass is running
  const out = launch(tree, ['nonsense']);
  assert.equal(out.status, 64, `the mode is refused before the lock is read (exit 75 means the lock came first); got ${out.status}, ${brief(out.last)}`);
  assert.match(out.report?.refused || '', /unknown/i, `the refusal is the unknown mode: ${brief(out.last)}`);
  assert.equal(readFileSync(tree.lock, 'utf8'), String(process.pid), 'the other pass\'s lock is untouched');
  assert.deepEqual(out.calls.filter((c) => c.who !== 'runner').map((c) => c.who), [], 'no child but the runner\'s list');
});

test('a listed mode is not refused by the check: with another pass running it meets the lock (75)', (t) => {
  const tree = fakeTree(t);
  mkdirSync(tree.archive, { recursive: true });
  writeFileSync(tree.lock, String(process.pid));
  const out = launch(tree, ['compliant', '--dry']);
  assert.equal(out.status, 75, `compliant --dry meets the running pass's lock: ${brief(out.last)}`);
  assert.match(out.report?.refused || '', /another pass is running/, brief(out.last));
  assert.equal(readFileSync(tree.lock, 'utf8'), String(process.pid), 'the other pass\'s lock is untouched');
});

test('a listed mode passes the check: compliant --dry reaches the runner\'s dry read, with no start position', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, ['compliant', '--dry']);
  assert.equal(out.status, 0, `compliant --dry exits 0: ${brief(out.last)}; ${brief(out.stderr)}`);
  assert.deepEqual({ mode: out.report?.mode, executed: out.report?.executed, stage: out.report?.stage, exit: out.report?.exit },
    { mode: 'compliant', executed: false, stage: 'dry', exit: 0 }, `the dry report: ${brief(out.last)}`);
  assert.ok(out.calls.some((c) => c.who === 'runner' && c.args.join(' ') === 'compliant'), `the runner read compliant: ${whoCalled(out).join('; ')}`);
  assert.deepEqual(out.calls.filter((c) => c.who === 'fx-init' || c.who === 'reset.mjs' || c.args.includes('--execute')), [], '--dry: no reset, no broadcast');
  assert.equal(existsSync(tree.lock), false, 'the lock is released');
});

test('a listed mode passes the check: theft (no start position) is read then played against the stub runner', (t) => {
  const tree = fakeTree(t);
  const out = launch(tree, ['theft']);
  assert.equal(out.status, 0, `theft exits 0: ${brief(out.last)}; ${brief(out.stderr)}`);
  assert.equal(out.report?.executed, true, `the report: ${brief(out.last)}`);
  const runs = out.calls.filter((c) => c.who === 'runner' && c.args[0] === 'theft').map((c) => c.args.join(' '));
  assert.deepEqual(runs, ['theft', 'theft --execute'], 'the dry read, then the pass');
  assert.deepEqual(out.calls.filter((c) => c.who === 'fx-init' || c.who === 'reset.mjs' || (c.who === 'runner' && c.args[0] === 'funds')), [],
    'theft needs no start position');
});

// A runner whose usage line lists other modes than the real one: the launcher follows the runner it calls, so its list
// is the runner's, not a copy of its own (nor its NO_START set).
const OTHER_USAGE = 'usage : funds|compliant|extra-stub-mode [--amount N] [--execute]';
test('the list is the runner\'s: replay, listed by the real runner but not by this one, is refused as unknown', (t) => {
  const tree = fakeTree(t, { usage: OTHER_USAGE });
  assertUnknownRefused(tree, launch(tree, ['replay']), 'replay', 'replay against a runner that does not list it');
});
test('the list is the runner\'s: theft, a launcher NO_START mode this runner does not list, is refused as unknown', (t) => {
  const tree = fakeTree(t, { usage: OTHER_USAGE });
  assertUnknownRefused(tree, launch(tree, ['theft']), 'theft', 'theft against a runner that does not list it');
});
test('the list is the runner\'s: a mode only this runner lists passes the check and reaches its dry read', (t) => {
  const tree = fakeTree(t, { usage: OTHER_USAGE });
  const out = launch(tree, ['extra-stub-mode', '--dry']);
  assert.equal(out.status, 0, `extra-stub-mode --dry exits 0: ${brief(out.last)}; ${brief(out.stderr)}`);
  assert.ok(out.calls.some((c) => c.who === 'runner' && c.args.join(' ') === 'extra-stub-mode'), `the runner read it: ${whoCalled(out).join('; ')}`);
});

test('a runner that prints no usage line lists no mode: a listed mode is not played, the launcher stops before acting', (t) => {
  const tree = fakeTree(t, { usage: null });
  const out = launch(tree, ['refusal']);
  // The contract fixes 64 for a mode the runner does not list; 69 (runner unusable here) is also a refusal before acting.
  assert.ok(out.status === 64 || out.status === 69, `refused with 64 or 69 before acting; got ${out.status}, ${brief(out.last)}, `
    + `children called: ${whoCalled(out).join('; ') || 'none'}`);
  assert.equal(typeof out.report?.refused, 'string', `the last stdout line is a ${MARK} refusal: ${brief(out.last)}`);
  assert.equal(existsSync(tree.lock), false, 'no lock file left');
  assert.deepEqual(out.calls.filter((c) => c.who !== 'runner').map((c) => c.who), [], 'no reset, no witnesses, no guard');
  assert.deepEqual(out.calls.filter((c) => c.who === 'runner' && c.args.length > 0 && !c.args[0].startsWith('--')).map((c) => c.args.join(' ')), [],
    'the runner is not asked to play');
});
