// SPDX-License-Identifier: AGPL-3.0
// Witness of the key reads of four corridor runners that built a Wallet from a raw value: calibrate.mjs
// (DEPLOYER_PRIVATE_KEY, LP1_PRIVATE_KEY, LP2_PRIVATE_KEY), calibrate-pivot.mjs (the same three, the LP keys with
// --execute), recenter.mjs (LP1_PRIVATE_KEY and LP2_PRIVATE_KEY, from the environment or its env files) and
// sanctions-roots.mjs publish (PUBLISHER_PRIVATE_KEY, else DEPLOYER_PRIVATE_KEY, from its env files or the environment,
// or NAME in FILE with --key-from). Each key goes through keyFrom of private-key.mjs, the one reader by name: a malformed
// value (surrounding whitespace, a carriage return at the end, no 0x prefix, 63 or 65 hex digits, a non-hex character)
// is refused with keyFrom's error naming the variable, before any provider call, and no run of 12 characters of it
// reaches stdout or stderr (ethers appends value="..." to its own errors, which the launcher can relay to a public page).
// A well-formed key passes the key reads and the runner goes on to its first provider call, as before.
// Two further rules: (1) with --key-from, the key file reader keeps its contract (it trims, strips quotes,
// accepts an optional 0x); sanctions-roots adds a missing 0x and applies keyFrom's rule under NAME, so 64 hex digits
// with or without 0x pass, and 63 or 65 digits or a non-hex character are refused naming NAME (either refusal text).
// (2) recenter.mjs checks DEPLOYER_PRIVATE_KEY by keyFrom up front, dry run or --execute alike, whenever it is set and
// non-empty (environment or env files); absent or empty, a dry run still goes on without it.
//
// No network, no RPC, no chain. Each runner is spawned as a script with a minimal environment (PATH, HOME, TMPDIR, an
// empty PC_ENV_DIR, both RPC variables at an unused local port, the key variables of the case) and a network guard
// loaded before it with --import: the first connection the process attempts, to any host, prints NETWORK-GUARD and the
// host on stderr and exits 97 before it connects. txutil's provider appends public fallback URLs to the local one, so
// the guard, checked first on a local fetch, is what keeps the runners off the network, and its marker is the witness
// of the first provider call. Keys are random throwaway values drawn at run time; no assertion prints one, and the
// output excerpts in the messages have every run of 12 or more hex digits withheld.
// Run: node --test examples/corridor-fx/runner-key-reads.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const MARKER = 'NETWORK-GUARD';

// The guard: every TCP or TLS connection goes through net.Socket.prototype.connect (http, https, fetch included), and
// DNS is resolved inside it, so replacing it stops the process before any lookup or connection.
const GUARD_SOURCE = `import net from 'node:net';
import { writeSync } from 'node:fs';
net.Socket.prototype.connect = function connect(...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  const where = o && typeof o === 'object' ? String(o.host ?? 'localhost') + ':' + String(o.port ?? o.path) : String(args[1] ?? 'localhost') + ':' + String(o);
  writeSync(2, '\\n${MARKER}: a connection to ' + where + ' was attempted and blocked\\n');
  process.exit(97);
};
`;
const GUARD_URL = `data:text/javascript;base64,${Buffer.from(GUARD_SOURCE).toString('base64')}`;

/** A local port nothing listens on: bound once by this process, then released. */
const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const RPC = `http://127.0.0.1:${await freePort()}`;

/** 64 lower-case hex digits, random at each call: the body of a throwaway key. */
const hex = () => randomBytes(32).toString('hex');
/** Every run of 12 characters of `h`. */
const runs = (h) => Array.from({ length: Math.max(0, h.length - 11) }, (_, i) => h.slice(i, i + 12));
/** The tail of an output for an assertion message, every run of 12 or more hex digits withheld. */
const tail = (text) => {
  const v = String(text).trim().replace(/[0-9a-fA-F]{12,}/g, '<hex withheld>');
  return v.length > 500 ? `...${v.slice(-500)}` : v;
};

// The malformed shapes of a key, each from a fresh 64-digit body h.
const SHAPES = [
  ['a leading space', (h) => ` 0x${h}`],
  ['a trailing space', (h) => `0x${h} `],
  ['a trailing carriage return', (h) => `0x${h}\r`],
  ['no 0x prefix', (h) => h],
  ['63 hex digits', (h) => `0x${h.slice(0, 63)}`],
  ['65 hex digits', (h) => `0x${h}a`],
  ['a non-hex character', (h) => `0x${h.slice(0, 63)}g`],
];
const pick = (...labels) => SHAPES.filter(([label]) => labels.includes(label));
/** The shapes a line of an env file keeps as written: a line reader drops a carriage return at the end. */
const FILE_SHAPES = pick('a leading space', 'a trailing space', 'no 0x prefix', '63 hex digits', '65 hex digits', 'a non-hex character');
/** The shapes recenter's file loader keeps: it trims a file value, so only the digits can be wrong. */
const TRIMMED_FILE_SHAPES = pick('no 0x prefix', '63 hex digits', '65 hex digits', 'a non-hex character');

/** Spawns `node --import <guard> ...args` from the repository root and collects its output; killed after `ms`. */
function launch(args, env, ms = 60_000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', GUARD_URL, ...args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), ms);
    child.on('error', (e) => { clearTimeout(timer); resolve({ status: null, signal: null, stdout, stderr: `${stderr}\nspawn error: ${e.code || e.message}` }); });
    child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status, signal, stdout, stderr }); });
  });
}

/** The child's whole environment: nothing of this process's but PATH, HOME and TMPDIR (no key of the caller). */
function childEnv(envDir, vars) {
  const env = { PC_ENV_DIR: envDir, ARBITRUM_SEPOLIA_RPC_URL: RPC, SEPOLIA_RPC_URL: RPC, ...vars };
  for (const k of ['PATH', 'HOME', 'TMPDIR']) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}

let guardCheck = null;
/** True when the guard stops a fetch to the local port: exit 97 and the marker. Run once. */
function guardHolds() {
  guardCheck ??= (async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pc-key-reads-guard-'));
    try {
      const r = await launch(['--input-type=module', '-e', `await fetch(${JSON.stringify(RPC)}); console.log('fetched')`], childEnv(dir, {}));
      return { holds: r.status === 97 && r.stderr.includes(MARKER) && !r.stdout.includes('fetched'), r };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  })();
  return guardCheck;
}

/** Runs `node examples/corridor-fx/<script> ...args(dir)` under the guard. `dir` is a fresh folder, PC_ENV_DIR, where
 *  `files` (name to text) are written with mode 600; `vars` (an object, or a function of `dir`) are the child's
 *  variables. */
async function runner(t, script, { args = () => [], vars = {}, files = {} } = {}) {
  const g = await guardHolds();
  assert.ok(g.holds, `the network guard stops a local fetch (exit 97 and ${MARKER}), so no runner is spawned without it; got ${g.r.status}: ${tail(g.r.stderr)}`);
  const dir = mkdtempSync(join(tmpdir(), 'pc-key-reads-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) { writeFileSync(join(dir, name), text); chmodSync(join(dir, name), 0o600); }
  return launch([join(HERE, script), ...args(dir)], childEnv(dir, typeof vars === 'function' ? vars(dir) : vars));
}

const exitOf = (out) => (out.status === null ? `killed (${out.signal})` : out.status === 0 ? 'zero' : 'non-zero');

/** What a refusal of the variable `name`, whose value was built from the body `h`, must look like. `refusal` is the text
 *  that names the variable (keyFrom's, unless the case says otherwise). */
function refusalFacts(out, name, h, refusal) {
  const all = `${out.stdout}\n${out.stderr}`;
  return {
    refusalNamesTheVariable: refusal.test(out.stderr),
    runsOfTheValueShown: runs(h).filter((r) => all.toLowerCase().includes(r)).length,
    providerCallBeforeTheRefusal: all.includes(MARKER),
    exit: exitOf(out),
  };
}
const REFUSED = { refusalNamesTheVariable: true, runsOfTheValueShown: 0, providerCallBeforeTheRefusal: false, exit: 'non-zero' };
const keyFromText = (name) => new RegExp(`variable ${name} is not a private key`);

/** For each shape, the runner is spawned with `name` malformed in that shape (in the environment, in the env file
 *  `file` of PC_ENV_DIR, or in the file `file` that the variable `pathVar` names, or in a key file given by
 *  `keyFile(path)` as arguments) and the other variables of `wellFormed` well-formed; every shape must be refused as
 *  REFUSED says. One assertion over the table of shapes. */
async function assertRefused(t, script, name, { args = [], wellFormed = [], shapes = SHAPES, file, pathVar, keyFile, refusal = keyFromText(name) } = {}) {
  const cases = await Promise.all(shapes.map(async ([label, make]) => {
    const h = hex();
    const value = make(h);
    const vars = Object.fromEntries(wellFormed.map((n) => [n, `0x${hex()}`]));
    const files = {};
    let extra = () => [];
    if (keyFile) { files.keys = `${name}=${value}\n`; extra = (dir) => keyFile(join(dir, 'keys')); }
    else if (file) files[file] = `${name}=${value}\n`;
    else vars[name] = value;
    const varsOf = pathVar ? (dir) => ({ ...vars, [pathVar]: join(dir, file) }) : vars;
    const out = await runner(t, script, { args: (dir) => [...args, ...extra(dir)], vars: varsOf, files });
    return { label, facts: refusalFacts(out, name, h, refusal), out };
  }));
  const actual = Object.fromEntries(cases.map((c) => [c.label, c.facts]));
  const expected = Object.fromEntries(cases.map((c) => [c.label, REFUSED]));
  const first = cases.find((c) => !isDeepStrictEqual(c.facts, REFUSED));
  const where = keyFile ? 'in the --key-from file' : pathVar ? `in the file ${pathVar} names` : file ? `in PC_ENV_DIR/${file}` : 'in the environment';
  assert.deepEqual(actual, expected, `${script} ${tail(args.join(' '))}: a malformed ${name} ${where} is refused naming the variable `
    + `(${refusal.source}), before any provider call, and no run of 12 characters of it is shown`
    + (first ? `; first deviation, ${first.label}, exit ${first.out.status}, stderr: ${tail(first.out.stderr)}` : ''));
}

/** The runner, given well-formed keys only (`keys`: name to { where: 'environment' | <env file name>, quoted? }), passes
 *  its key reads and goes on to its first provider call, which the guard stops; no run of a key is shown. `vars` and
 *  `files` add raw values (an empty variable, an empty line); `keyFile.form(h)` writes the key file's value (0x and h by
 *  default). */
async function assertPasses(t, script, label, { args = [], keys = {}, keyFile, vars: rawVars = {}, files: rawFiles = {} } = {}) {
  const vars = { ...rawVars }, files = { ...rawFiles }, bodies = [];
  for (const [name, { where = 'environment', quoted = false } = {}] of Object.entries(keys)) {
    const h = hex();
    bodies.push(h);
    if (where === 'environment') vars[name] = `0x${h}`;
    else files[where] = `${files[where] || ''}${name}=${quoted ? `"0x${h}"` : `0x${h}`}\n`;
  }
  let extra = () => [];
  if (keyFile) {
    const h = hex();
    bodies.push(h);
    files.keys = `${keyFile.name}=${(keyFile.form || ((x) => `0x${x}`))(h)}\n`;
    extra = (dir) => keyFile.args(join(dir, 'keys'));
  }
  const out = await runner(t, script, { args: (dir) => [...args, ...extra(dir)], vars, files });
  const all = `${out.stdout}\n${out.stderr}`;
  const actual = {
    keyRefusalShown: /not a private key|not found \(read by name\)|invalid private key|invalid BytesLike/i.test(all),
    runsOfAKeyShown: bodies.flatMap(runs).filter((r) => all.toLowerCase().includes(r)).length,
    reachedTheFirstProviderCall: out.status === 97 && out.stderr.includes(MARKER),
  };
  assert.deepEqual(actual, { keyRefusalShown: false, runsOfAKeyShown: 0, reachedTheFirstProviderCall: true },
    `${script} ${tail(args.join(' '))}, ${label}: the key reads pass and the runner goes on to its first provider call; exit ${out.status}, stderr: ${tail(out.stderr)}`);
}

// ------------------------------------------------------------------------------------------------------ the guard

test('the network guard: a fetch to the local port is stopped before it connects, with exit 97 and the marker', async () => {
  const g = await guardHolds();
  assert.equal(g.r.status, 97, `the guard exits 97; stderr: ${tail(g.r.stderr)}`);
  assert.ok(g.r.stderr.includes(`${MARKER}: a connection to 127.0.0.1:`), `the guard names the host it stopped; stderr: ${tail(g.r.stderr)}`);
  assert.ok(!g.r.stdout.includes('fetched'), 'the fetch never completes');
});

// ----------------------------------------------------------------------------------------------------- calibrate.mjs

const LP = ['LP1_PRIVATE_KEY', 'LP2_PRIVATE_KEY'];
const ALL3 = ['DEPLOYER_PRIVATE_KEY', ...LP];

test('calibrate.mjs: a malformed DEPLOYER_PRIVATE_KEY is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'calibrate.mjs', 'DEPLOYER_PRIVATE_KEY', { wellFormed: LP });
});

test('calibrate.mjs: a malformed LP1_PRIVATE_KEY is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'calibrate.mjs', 'LP1_PRIVATE_KEY', { wellFormed: ['DEPLOYER_PRIVATE_KEY', 'LP2_PRIVATE_KEY'] });
});

test('calibrate.mjs: a malformed LP2_PRIVATE_KEY is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'calibrate.mjs', 'LP2_PRIVATE_KEY', { wellFormed: ['DEPLOYER_PRIVATE_KEY', 'LP1_PRIVATE_KEY'] });
});

test('calibrate.mjs: well-formed keys pass the key reads, and the runner goes on to its first provider call', async (t) => {
  await assertPasses(t, 'calibrate.mjs', 'the three keys in the environment', { keys: Object.fromEntries(ALL3.map((n) => [n, {}])) });
});

// ----------------------------------------------------------------------------------------------- calibrate-pivot.mjs

test('calibrate-pivot.mjs --execute: a malformed DEPLOYER_PRIVATE_KEY is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'calibrate-pivot.mjs', 'DEPLOYER_PRIVATE_KEY', { args: ['--execute'], wellFormed: LP });
});

test('calibrate-pivot.mjs --execute: a malformed LP1_PRIVATE_KEY is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'calibrate-pivot.mjs', 'LP1_PRIVATE_KEY', { args: ['--execute'], wellFormed: ['DEPLOYER_PRIVATE_KEY', 'LP2_PRIVATE_KEY'] });
});

test('calibrate-pivot.mjs --execute: a malformed LP2_PRIVATE_KEY is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'calibrate-pivot.mjs', 'LP2_PRIVATE_KEY', { args: ['--execute'], wellFormed: ['DEPLOYER_PRIVATE_KEY', 'LP1_PRIVATE_KEY'] });
});

test('calibrate-pivot.mjs: well-formed keys pass the key reads, dry and with --execute, and the runner goes on to its first provider call', async (t) => {
  const keys = Object.fromEntries(ALL3.map((n) => [n, {}]));
  await assertPasses(t, 'calibrate-pivot.mjs', 'the three keys in the environment, dry', { keys });
  await assertPasses(t, 'calibrate-pivot.mjs', 'the three keys in the environment, --execute', { args: ['--execute'], keys });
});

// ------------------------------------------------------------------------------------------------------ recenter.mjs
// Given rates (no ECB fetch), dry: the runner reads its rates and the tracker, then its LP keys and the chain.
const RATES = ['--eur-usd', '1.1214', '--eur-sgd', '1.4335', '--date', '2026-11-10'];

test('recenter.mjs: a malformed LP1_PRIVATE_KEY in the environment is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'recenter.mjs', 'LP1_PRIVATE_KEY', { args: RATES, wellFormed: ['LP2_PRIVATE_KEY'] });
});

test('recenter.mjs: a malformed LP2_PRIVATE_KEY in the environment is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'recenter.mjs', 'LP2_PRIVATE_KEY', { args: RATES, wellFormed: ['LP1_PRIVATE_KEY'] });
});

test('recenter.mjs: a malformed LP1_PRIVATE_KEY in PC_ENV_DIR/.env is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'recenter.mjs', 'LP1_PRIVATE_KEY', { args: RATES, wellFormed: ['LP2_PRIVATE_KEY'], file: '.env', shapes: TRIMMED_FILE_SHAPES });
});

test('recenter.mjs: well-formed LP keys, one from the environment and one quoted in PC_ENV_DIR/.env.local, pass without DEPLOYER_PRIVATE_KEY on a dry run', async (t) => {
  await assertPasses(t, 'recenter.mjs', 'LP1 in the environment, LP2 quoted in .env.local, no deployer key', {
    args: RATES, keys: { LP1_PRIVATE_KEY: {}, LP2_PRIVATE_KEY: { where: '.env.local', quoted: true } },
  });
});

// Rule 2: DEPLOYER_PRIVATE_KEY, when set and non-empty, is checked by keyFrom up front, dry run or --execute.
test('recenter.mjs: a malformed DEPLOYER_PRIVATE_KEY in the environment is refused by keyFrom up front on a dry run, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'recenter.mjs', 'DEPLOYER_PRIVATE_KEY', { args: RATES, wellFormed: LP });
});

test('recenter.mjs --execute: a malformed DEPLOYER_PRIVATE_KEY in the environment is refused by keyFrom up front, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'recenter.mjs', 'DEPLOYER_PRIVATE_KEY', { args: [...RATES, '--execute'], wellFormed: LP });
});

test('recenter.mjs: a malformed DEPLOYER_PRIVATE_KEY in PC_ENV_DIR/.env.local is refused by keyFrom up front on a dry run, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'recenter.mjs', 'DEPLOYER_PRIVATE_KEY', { args: RATES, wellFormed: LP, file: '.env.local', shapes: TRIMMED_FILE_SHAPES });
});

test('recenter.mjs: a malformed DEPLOYER_PRIVATE_KEY in the file PC_LP_ENV_FILE names is refused by keyFrom up front on a dry run, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'recenter.mjs', 'DEPLOYER_PRIVATE_KEY', { args: RATES, wellFormed: LP, file: 'lp-keys.env', pathVar: 'PC_LP_ENV_FILE', shapes: TRIMMED_FILE_SHAPES });
});

test('recenter.mjs: a well-formed DEPLOYER_PRIVATE_KEY passes, dry and with --execute; an empty one counts as absent, and a dry run goes on without it', async (t) => {
  const lps = { LP1_PRIVATE_KEY: {}, LP2_PRIVATE_KEY: {} };
  await assertPasses(t, 'recenter.mjs', 'the deployer key in the environment, dry', { args: RATES, keys: { ...lps, DEPLOYER_PRIVATE_KEY: {} } });
  await assertPasses(t, 'recenter.mjs', 'the deployer key quoted in .env.local, --execute', { args: [...RATES, '--execute'], keys: { ...lps, DEPLOYER_PRIVATE_KEY: { where: '.env.local', quoted: true } } });
  await assertPasses(t, 'recenter.mjs', 'DEPLOYER_PRIVATE_KEY empty in the environment, dry', { args: RATES, keys: lps, vars: { DEPLOYER_PRIVATE_KEY: '' } });
  await assertPasses(t, 'recenter.mjs', 'an empty DEPLOYER_PRIVATE_KEY= line in PC_ENV_DIR/.env, dry', { args: RATES, keys: lps, files: { '.env': 'DEPLOYER_PRIVATE_KEY=\n' } });
});

// ------------------------------------------------------------------------------------------- sanctions-roots.mjs publish
// The registries are read from the tracked deployments/<chainId>-sanctions-nonmembership.json, so publish reaches its key
// read with a root and a version; the env files are read in PC_ENV_DIR, an empty temp folder unless the case writes one.
const PUBLISH = ['publish', '--root', `0x${'11'.repeat(32)}`, '--version', '1'];

test('sanctions-roots.mjs publish: a malformed PUBLISHER_PRIVATE_KEY is refused by keyFrom, never replaced by a well-formed DEPLOYER_PRIVATE_KEY, never shown', async (t) => {
  await assertRefused(t, 'sanctions-roots.mjs', 'PUBLISHER_PRIVATE_KEY', { args: PUBLISH, wellFormed: ['DEPLOYER_PRIVATE_KEY'] });
});

test('sanctions-roots.mjs publish: without PUBLISHER_PRIVATE_KEY, a malformed DEPLOYER_PRIVATE_KEY is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'sanctions-roots.mjs', 'DEPLOYER_PRIVATE_KEY', { args: PUBLISH });
});

test('sanctions-roots.mjs publish: a malformed PUBLISHER_PRIVATE_KEY in PC_ENV_DIR/.env.local is refused by keyFrom, before any provider call, never shown', async (t) => {
  await assertRefused(t, 'sanctions-roots.mjs', 'PUBLISHER_PRIVATE_KEY', { args: PUBLISH, wellFormed: ['DEPLOYER_PRIVATE_KEY'], file: '.env.local', shapes: FILE_SHAPES });
});

test('sanctions-roots.mjs publish --key-from FILE:NAME: a value of the wrong length or with a non-hex character is refused naming NAME, before any provider call, never shown', async (t) => {
  // Either refusal text is accepted here: keyFrom's, or the key file reader's ("variable NAME: not a private key").
  await assertRefused(t, 'sanctions-roots.mjs', 'PUBLISHER_KEY', {
    args: PUBLISH, keyFile: (path) => ['--key-from', `${path}:PUBLISHER_KEY`],
    shapes: pick('63 hex digits', '65 hex digits', 'a non-hex character'), refusal: /variable PUBLISHER_KEY:? (?:is )?not a private key/,
  });
});

test('sanctions-roots.mjs publish: well-formed keys pass the key read, from each place it reads, and the runner goes on to its first provider call', async (t) => {
  await assertPasses(t, 'sanctions-roots.mjs', 'PUBLISHER_PRIVATE_KEY in the environment', { args: PUBLISH, keys: { PUBLISHER_PRIVATE_KEY: {} } });
  await assertPasses(t, 'sanctions-roots.mjs', 'PUBLISHER_PRIVATE_KEY quoted in .env.local', { args: PUBLISH, keys: { PUBLISHER_PRIVATE_KEY: { where: '.env.local', quoted: true } } });
  await assertPasses(t, 'sanctions-roots.mjs', 'no PUBLISHER_PRIVATE_KEY, DEPLOYER_PRIVATE_KEY in the environment', { args: PUBLISH, keys: { DEPLOYER_PRIVATE_KEY: {} } });
  await assertPasses(t, 'sanctions-roots.mjs', '--key-from FILE:PUBLISHER_KEY', {
    args: PUBLISH, keyFile: { name: 'PUBLISHER_KEY', args: (path) => ['--key-from', `${path}:PUBLISHER_KEY`] },
  });
});

// Rule 1: the key file reader keeps its contract; sanctions-roots adds a missing 0x before keyFrom's rule.
test('sanctions-roots.mjs publish --key-from FILE:NAME: 64 hex digits without 0x, plain or quoted, pass the key read and the runner goes on to its first provider call', async (t) => {
  const keyFile = (form) => ({ name: 'PUBLISHER_KEY', form, args: (path) => ['--key-from', `${path}:PUBLISHER_KEY`] });
  await assertPasses(t, 'sanctions-roots.mjs', '--key-from, 64 hex digits without 0x', { args: PUBLISH, keyFile: keyFile((h) => h) });
  await assertPasses(t, 'sanctions-roots.mjs', '--key-from, 64 upper-case hex digits without 0x, quoted', { args: PUBLISH, keyFile: keyFile((h) => `"${h.toUpperCase()}"`) });
  await assertPasses(t, 'sanctions-roots.mjs', '--key-from, 0x and 64 hex digits, quoted', { args: PUBLISH, keyFile: keyFile((h) => `"0x${h}"`) });
});
