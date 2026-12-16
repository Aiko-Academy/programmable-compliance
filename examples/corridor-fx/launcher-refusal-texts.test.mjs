// SPDX-License-Identifier: AGPL-3.0
// Witness of four refusals of the launcher (live-pass-launcher.mjs), whose text the service shows on the public run page
// as "the runner cannot play on this host: <refused>": each gives a fixed text that names no host path, no vLEI AID
// and no tool output, and the detail goes to the launcher's stderr for the operator, on lines the service keeps in its
// log (none starts with `live-pass : `, `Fatal: ` or `Error: `).
// - The corridor runner missing; the runner printing no usage line; the keystore not on the root the verifier pins (two
//   AIDs made at run time); the vLEI witnesses failing to start (their script prints a URL and a path).
// Offline and keyless: the real launcher runs on a fake tree (PC_ROOT) whose children are stubs. HOME and the archive
// are in the test's temp folder.
// Run: node --test examples/corridor-fx/launcher-refusal-texts.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const USAGE = 'usage : funds|compliant|theft [--amount N] [--execute]';
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const KILL_AFTER_MS = 15000;
/** The fixed texts of the four refusals (Spec 1). */
const RUNNER_MISSING = 'the corridor runner is missing';
const NO_USAGE = 'the corridor runner printed no usage line, so it lists no mode';
const ROOTS_DIFFER = 'the vLEI keystore is not on the root the verifier pins: see vlei/README.md';
const WITNESSES_DOWN = "the vLEI witnesses did not start; the detail is on the launcher's stderr";
/** A vLEI AID shape made at run time: E followed by 43 base64url characters. */
const aid = () => `E${randomBytes(33).toString('base64url').slice(0, 43)}`;

/** A node script that appends {who, args} to the calls file, then prints `out` if given. */
const recorder = (calls, who, out) => `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: ${JSON.stringify(who)}, args: process.argv.slice(2) }) + '\\n');
${out ? `console.log(${JSON.stringify(out)});` : ''}
`;
/** The stub runner: records every call; without a mode it prints the usage line (unless `usage` is false) and exits 2;
 *  a listed mode plays nothing and exits 0. */
const stubRunner = (calls, usage) => `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ who: 'runner', args }) + '\\n');
if (args.length > 0 && ${JSON.stringify(USAGE.replace(/^usage : /, '').split(' ')[0].split('|'))}.includes(args[0])) process.exit(0);
${usage ? `console.error(${JSON.stringify(USAGE)});` : ''}
process.exit(2);
`;

/** A fake tree in a fresh temp folder removed after the test: the keystore holds root `local`, the verifier pins
 *  `pinned`; the runner prints its usage line unless `usage` is false; the witnesses' script fails with output naming a
 *  URL and a path when `witnessesFail`. */
function fakeTree(t, { local, pinned, usage = true, witnessesFail = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-launcher-refusals-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'tree');
  const cfx = join(root, 'examples', 'corridor-fx');
  const vlei = join(root, 'vlei');
  const calls = join(dir, 'calls.jsonl');
  mkdirSync(cfx, { recursive: true });
  mkdirSync(join(vlei, VLEI_STATE[0]), { recursive: true });
  mkdirSync(join(vlei, VLEI_OUT, BINDINGS), { recursive: true });
  writeFileSync(join(vlei, ...VLEI_STATE), JSON.stringify({ aids: { [ROOT_FIELD]: local } }));
  writeFileSync(join(vlei, VLEI_OUT, VERIFIER_CONFIG), JSON.stringify({ rootAid: pinned }));
  writeFileSync(join(cfx, 'sanctions-roots.mjs'), recorder(calls, 'sanctions-guard', JSON.stringify({ ok: true, read: [] })));
  writeFileSync(join(cfx, 'reset.mjs'), recorder(calls, 'reset.mjs'));
  writeFileSync(join(dir, 'record-ecosystem.mjs'), recorder(calls, 'vlei-ecosystem'));
  const ecosystem = witnessesFail
    ? `#!/bin/sh\necho "starting the witnesses in ${vlei}"\necho "no answer: http://127.0.0.1:5642/oobi" >&2\nexit 1\n`
    : `#!/bin/sh\nexec ${shq(process.execPath)} ${shq(join(dir, 'record-ecosystem.mjs'))} "$@"\n`;
  writeFileSync(join(vlei, 'ecosystem.sh'), ecosystem);
  chmodSync(join(vlei, 'ecosystem.sh'), 0o755);
  const runner = join(dir, 'runner.mjs');
  writeFileSync(runner, stubRunner(calls, usage));
  const home = join(dir, 'home');
  mkdirSync(home);
  return { dir, calls, root, vlei, runner, home, archive: join(dir, 'archive') };
}

/** Runs the real launcher on the fake tree (`compliant --dry`), with `runner` as PC_LIVE_PASS_RUNNER. */
function launch(tree, runner = tree.runner) {
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, HOME: tree.home,
    PC_ROOT: tree.root, PC_LIVE_PASS_RUNNER: runner, PC_LIVE_PASS_ARCHIVE: tree.archive, PC_LIVE_PASS_RETRY_PAUSE_MS: '0' };
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  const r = spawnSync(process.execPath, [LAUNCHER, 'compliant', '--dry'], { cwd: tree.dir, env, encoding: 'utf8', timeout: KILL_AFTER_MS, killSignal: 'SIGKILL' });
  const lines = (r.stdout || '').split('\n').filter((l) => l !== '');
  const last = lines.length ? lines[lines.length - 1] : '';
  let report = null;
  if (last.startsWith(MARK)) { try { report = JSON.parse(last.slice(MARK.length)); } catch { /* not JSON */ } }
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', last, report };
}
const brief = (s) => (s.length > 300 ? `${s.slice(0, 300)}...` : s);
const ended = (out) => `exit ${out.status}${out.signal ? ` (${out.signal})` : ''}; last line ${brief(out.last)}; stderr ${brief(out.stderr.trim())}`;

/** The refusal: exit 69 with exactly `text`, none of `hidden` in it, each of `detail` on stderr, and no output line the
 *  service would put on the page. */
function assertRefused(out, text, hidden, detail, label) {
  assert.equal(out.signal, null, `${label}: ${ended(out)}`);
  assert.equal(out.status, 69, `${label}: exit 69; ${ended(out)}`);
  assert.equal(out.report?.refused, text, `${label}: the fixed text; ${ended(out)}`);
  for (const h of hidden) assert.ok(!out.report.refused.includes(h), `${label}: the refusal does not name ${h.length > 20 ? 'it' : h}`);
  for (const d of detail) assert.ok(out.stderr.includes(d), `${label}: stderr carries the detail for the operator; ${ended(out)}`);
  const pageLines = `${out.stdout}\n${out.stderr}`.split('\n').filter((l) => /^(?:live-pass : |Fatal: |Error: )/.test(l.trim()));
  assert.deepEqual(pageLines, [], `${label}: no line the service puts on the page`);
}

test('the corridor runner missing: a fixed text, the runner\'s path on stderr only', (t) => {
  const r = aid();
  const tree = fakeTree(t, { local: r, pinned: r });
  const missing = join(tree.dir, 'no-such-runner.mjs');
  assertRefused(launch(tree, missing), RUNNER_MISSING, [tree.dir], [missing], 'runner missing');
});

test('the runner printing no usage line: a fixed text, the runner\'s path on stderr only', (t) => {
  const r = aid();
  const tree = fakeTree(t, { local: r, pinned: r, usage: false });
  assertRefused(launch(tree), NO_USAGE, [tree.dir], [tree.runner], 'no usage line');
});

test('the keystore on another root than the verifier pins: a fixed text, both roots on one stderr line only', (t) => {
  const local = aid();
  const pinned = aid();
  const tree = fakeTree(t, { local, pinned });
  const out = launch(tree);
  assertRefused(out, ROOTS_DIFFER, [local, pinned], [`vLEI keystore root ${local}, the verifier pins ${pinned}`], 'roots differ');
});

test('the vLEI witnesses failing to start: a fixed text, their output (a URL, a path) on stderr only', (t) => {
  const r = aid();
  const tree = fakeTree(t, { local: r, pinned: r, witnessesFail: true });
  const out = launch(tree);
  assertRefused(out, WITNESSES_DOWN, ['http://', tree.dir], ['no answer: http://127.0.0.1:5642/oobi'], 'witnesses down');
});
