// SPDX-License-Identifier: AGPL-3.0
// Witness, with the real tools, of what a refused scripts/wiring/WireLZ.s.sol prints. A failed `forge script` prints
// its trace, and the trace shows the argument of every call the script makes and what each call answers: forge masks
// what its env cheatcodes return and the value in their parse errors, nothing else (measured on forge 1.8.5). So a
// variable read as a string and then handed to vm.parseAddress or vm.parseUint is printed in the trace even when the
// script's own refusal names the variable only. The fork tests (test-layerzero/fork/WireLZ.t.sol) judge the refusal's
// reason and cannot read what forge prints; this test can.
//
// It places a made-up 64-hex marker (the keccak256 of a sentence, computed when the test runs, never a key) in one
// variable at a time, every other variable well formed, runs the script the documented way, and requires that nothing
// forge prints (stdout and stderr) carries the marker: not in hex, not as the decimal number it parses to, and no run
// of eight of its hex digits.
//
// The chain is a throwaway local one (anvil) with the chain id of Ethereum Sepolia, so that the script accepts it.
// Three accounts get a few bytes of code: the endpoint answers the Sepolia EID to eid() and the holder's address to
// any other call, the adapter answers the holder's address to any call, and the new owner of the handover holds code.
// No key, no broadcast, no network; the RPC goes to forge in FOUNDRY_ETH_RPC_URL, never on its command line.
// It needs forge and anvil, and the corridor's dependencies fetched (node scripts/fetch-corridor-deps.mjs): the script
// is built under profile lz. A missing tool fails the test and says so; it never skips.
//
// R2b-5e adds the second test: WireLZ reads its variables as the redeploy scripts read theirs since R2b-5d (vm.envExists
// first, the text through vm.envString, then a parse in plain Solidity). Measured on forge 1.8.5 before that unit
// (2026-12-12), with the fixture below:
// 1. The script called vm.envOr, vm.envAddress and vm.envUint. Its code (comments and strings out) may call no env
//    cheatcode but vm.envExists and vm.envString.
// 2. A value that is not valid UTF-8 (the marker and one byte 0xff, written by /bin/sh's printf: node hands a child
//    only valid UTF-8) was quoted by vm.envOr's "was not valid unicode" error 3 times, for every variable. Each required
//    variable is refused naming it, the marker printed 0 times; the two flags (REQUIRE_CONTRACT_OWNER, ALLOW_EOA_OWNER)
//    read such a value as unset, so only the printing is judged for them.
// 3. A trailing carriage return (as $(cat file) leaves a value from a file with CRLF line endings) was quoted escaped,
//    as \r: once by vm.envAddress and vm.envUint (the marker, an address-shaped marker, a decimal number), 3 times by
//    vm.envOr's bool parse (the marker, and "true"). The marker with a carriage return is refused naming the variable
//    and printed 0 times; a well-shaped value with a carriage return leaves no escaped copy (vm.envString trims
//    trailing whitespace, measured by R2b-5d, so it may be read as the value).
// 4. An address written as 40 hex digits without 0x was accepted by all seven address reads (check() LOCAL_ADAPTER,
//    REMOTE_ADAPTER, EXTRA_REQUIRED_DVN; run() SIGNER; handover() SIGNER, NEW_OWNER, HANDOVER_CONFIRM). It is refused
//    naming the variable, with another refusal than the same run with 0x.
// 5. A gas amount in hex (0x7a120, 0x44aa20) or with an exponent (5e5) was accepted by vm.envUint. A gas amount is
//    decimal digits: each is refused naming the variable, with another refusal than the well-formed run.
// Kept, green before the unit and proved by a mutant of the script: a 64-hex marker in NEW_OWNER, HANDOVER_CONFIRM and
// either flag is refused naming it and printed 0 times; RECEIVE_OPTIONAL_DVN_COUNT "0xff", or the marker and a carriage
// return, is refused naming it; the flags keep their meaning ("true" is on; "false", the empty value and an unset
// variable are off).
// 6. The lead's ruling on the flags (2026-12-12): REQUIRE_CONTRACT_OWNER and ALLOW_EOA_OWNER are on for exactly "true",
//    off for exactly "false", empty or unset; any other value is refused naming the variable and printed 0 times (no
//    quoted copy anywhere, and no copy of it from forge's Error line to the end). Measured before: forge took "TRUE" and
//    "1" as true; "yes" and "on" were refused by forge's own parse error, which names the variable and masks the value
//    (green before, proved by a mutant that takes any non-empty value as true). A value forge cannot read (not valid
//    UTF-8) reads as unset, so off: a residual the lead accepted, with no test here.
// 7. R2b-12e (the lead's rulings of 2026-12-13 on T218 and T219, carried from the R2b-5e reviews): check() takes the
//    polarity of ALLOW_EOA_OWNER. A contract owner is required unless REQUIRE_CONTRACT_OWNER is exactly "false": "true",
//    the empty value, an unset variable and a value forge cannot read (not valid UTF-8, read as unset) are on, so the
//    owner without code of this fixture is a discrepancy ("DIFF owner is a contract"), never a warning; a malformed
//    value is refused naming the variable, as before, and never read as off. The controls above that read the empty
//    value as off, and the case of the unset variable, change with that ruling. handover() reads ALLOW_EOA_OWNER even
//    when NEW_OWNER holds code: a malformed value next to a new owner with code is refused naming it, its value printed
//    0 times (green before the unit, proved by a mutant that reads the flag only for a new owner without code).
//    Measured on 251c59b: the empty, unset and unreadable values printed "WARN owner is an EOA".
// Run: node --test scripts/wiring/WireLZ.forge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { accessSync, statSync, readFileSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256, toUtf8Bytes } from 'ethers';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = 'scripts/wiring/WireLZ.s.sol:WireLZ';
const SEPOLIA = 11155111;
const SEPOLIA_EID = 40161;
const ENDPOINT = '0x6EDCE65403992e310A62460808c4b910D972f10f'; // the LayerZero endpoint the script pins
// Made-up accounts: the last 20 bytes of the keccak256 of a label.
const made = (label) => '0x' + keccak256(toUtf8Bytes(`wirelz witness: ${label}`)).slice(26);
const ADAPTER = made('the local adapter');
const REMOTE = made('the remote adapter');
const DVN = made('the second required DVN');
const HOLDER = made('the adapter owner and delegate');
const NEW_HOLDER = made('the new owner of a handover');
// The marker: it parses as an integer above uint128 and is not an address.
const MARKER = keccak256(toUtf8Bytes('wirelz witness: a made-up marker, never a key'));
const MARKER_DIGITS = MARKER.slice(2).toLowerCase();
const MARKER_DECIMAL = BigInt(MARKER).toString(10);
const PART = 8; // a shortened or masked value is still a part of it
const MARKER_PARTS = Array.from({ length: MARKER_DIGITS.length - PART + 1 }, (_, i) => MARKER_DIGITS.slice(i, i + PART));

/** A tool on PATH, or in Foundry's own folder; null when absent. */
function tool(name) {
  for (const d of [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.foundry', 'bin')]) {
    if (!d) continue;
    const p = join(d, name);
    try { accessSync(p, constants.X_OK); if (statSync(p).isFile()) return p; } catch { /* next folder */ }
  }
  return null;
}

function freePort() {
  return new Promise((ok, ko) => {
    const s = createServer();
    s.on('error', ko);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

async function rpc(url, method, params = []) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

/** Runs a command and returns its exit status and everything it printed, stdout and stderr together. */
function run(cmd, args, { cwd, env, timeout = 300000 }) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { out += c; });
    p.on('error', (e) => { clearTimeout(timer); ok({ status: 127, out: out + e.message }); });
    p.on('close', (status) => { clearTimeout(timer); ok({ status, out }); });
  });
}

const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
// Runtime code that answers one 32-byte word to any call: PUSH32 word, PUSH0, MSTORE, PUSH1 32, PUSH0, RETURN.
const answers = (w) => `0x7f${word(w)}5f5260205ff3`;
// Runtime code that answers `eid` to eid() (selector 0x416ecebf) and `other` to any other call: the selector is
// compared, and a jump to byte 0x35 (the JUMPDEST after the first answer) returns the EID.
const endpointCode = (eid, other) => `0x5f3560e01c63416ecebf14603557${answers(other).slice(2)}5b${answers('0x' + eid.toString(16)).slice(2)}`;

/** The environment of one run: every variable the three entry points read, well formed, then `over`. */
function scriptEnv(url, over) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^PC_|^ETH_|^FOUNDRY_/.test(k)) delete env[k];
  return {
    ...env, FOUNDRY_PROFILE: 'lz', FOUNDRY_ETH_RPC_URL: url,
    SIGNER: HOLDER, LOCAL_ADAPTER: ADAPTER, REMOTE_ADAPTER: REMOTE, EXTRA_REQUIRED_DVN: DVN,
    ENFORCED_LZRECEIVE_GAS: '500000', ENFORCED_COMPOSE_GAS: '4500000', RECEIVE_OPTIONAL_DVN_COUNT: '255',
    NEW_OWNER: NEW_HOLDER, HANDOVER_CONFIRM: NEW_HOLDER, REQUIRE_CONTRACT_OWNER: '', ALLOW_EOA_OWNER: '',
    ...over,
  };
}

/** forge's last word on a failed script: its "Error:" lines. */
const errorLines = (out) => out.split('\n').filter((l) => /^Error:/.test(l)).join('\n');
/** The output with the marker replaced, so that a failure message never repeats it. */
const shown = (out) => out.split(MARKER).join('<marker>').split(MARKER.slice(2)).join('<marker digits>').split(MARKER_DECIMAL).join('<marker in decimal>');

// Each entry point, and the variables it must refuse when they hold the marker.
const CASES = [
  ['check()', ['LOCAL_ADAPTER', 'REMOTE_ADAPTER', 'EXTRA_REQUIRED_DVN', 'ENFORCED_LZRECEIVE_GAS', 'ENFORCED_COMPOSE_GAS', 'RECEIVE_OPTIONAL_DVN_COUNT']],
  ['run()', ['SIGNER']],
  ['handover()', ['SIGNER']],
];

test('a refused WireLZ run prints the value of no variable: nothing forge prints carries a 64-hex marker placed in a variable, in hex, in decimal or in part', async (t) => {
  const forge = tool('forge');
  const anvil = tool('anvil');
  assert.ok(forge, 'forge is required by this test (not on PATH nor in ~/.foundry/bin)');
  assert.ok(anvil, 'anvil is required by this test (not on PATH nor in ~/.foundry/bin)');
  assert.match(MARKER, /^0x[0-9a-f]{64}$/, 'fixture: the marker is 0x and 64 hex digits');
  assert.ok(BigInt(MARKER) > (1n << 128n), 'fixture: the marker parses as an integer above uint128');

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const chain = spawn(anvil, ['--port', String(port), '--chain-id', String(SEPOLIA), '--silent'], { stdio: 'ignore' });
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { up = Number(BigInt(await rpc(url, 'eth_chainId'))) === SEPOLIA; } catch { await new Promise((ok) => setTimeout(ok, 100)); }
    }
    assert.ok(up, 'fixture: the local chain answers the chain id of Ethereum Sepolia');
    await rpc(url, 'anvil_setCode', [ENDPOINT, endpointCode(SEPOLIA_EID, HOLDER)]);
    await rpc(url, 'anvil_setCode', [ADAPTER, answers(HOLDER)]);
    await rpc(url, 'anvil_setCode', [NEW_HOLDER, '0x00']);
    // fixture: the endpoint answers the EID to eid() and the holder to delegates(adapter); the adapter answers the
    // holder to owner(); the new owner holds code
    assert.equal(Number(BigInt(await rpc(url, 'eth_call', [{ to: ENDPOINT, data: '0x416ecebf' }, 'latest']))), SEPOLIA_EID, 'fixture: eid()');
    assert.equal(await rpc(url, 'eth_call', [{ to: ENDPOINT, data: '0x587cde1e' + word(ADAPTER) }, 'latest']), '0x' + word(HOLDER), 'fixture: delegates(adapter)');
    assert.equal(await rpc(url, 'eth_call', [{ to: ADAPTER, data: '0x8da5cb5b' }, 'latest']), '0x' + word(HOLDER), 'fixture: owner()');
    assert.equal(await rpc(url, 'eth_getCode', [NEW_HOLDER, 'latest']), '0x00', 'fixture: the new owner holds code');

    const script = (entry, over) => run(forge, ['script', SCRIPT, '--sig', entry, '--sender', HOLDER], { cwd: ROOT, env: scriptEnv(url, over) });

    // control: with a well-formed SIGNER that is not the owner, run() gets as far as comparing SIGNER with the owner.
    // So the script builds, reads this chain and its variables, and a refusal about one of them is the script's own,
    // not the fixture's.
    const control = await script('run()', { SIGNER: made('another account') });
    assert.notEqual(control.status, 0, `control: run() by another account than the owner is refused: ${control.out.slice(-800)}`);
    assert.match(errorLines(control.out), /SIGNER[^\n]*owner/i, `control: the refusal is about SIGNER and the owner: ${control.out.slice(-800)}`);

    for (const [entry, names] of CASES) {
      for (const name of names) {
        await t.test(`${entry} with ${name} set to the marker`, async () => {
          const r = await script(entry, { [name]: MARKER });
          assert.notEqual(r.status, 0, `${entry} with ${name} at the marker is refused: ${shown(r.out).slice(-800)}`);
          assert.ok(errorLines(r.out).includes(name), `the refusal names ${name}: ${shown(r.out).slice(-800)}`);
          const lower = r.out.toLowerCase();
          const hex = lower.split(MARKER_DIGITS).length - 1;
          const decimal = r.out.split(MARKER_DECIMAL).length - 1;
          const parts = MARKER_PARTS.filter((p) => lower.includes(p)).length;
          const where = shown(r.out).split('\n').filter((l) => l.includes('<marker')).slice(0, 6).join('\n');
          assert.equal(hex + decimal, 0, `forge prints the value of ${name} ${hex} time(s) in hex and ${decimal} time(s) in decimal:\n${where}`);
          assert.equal(parts, 0, `forge prints a part of the value of ${name} (${parts} of its runs of ${PART} hex digits)`);
        });
      }
    }
  } finally {
    chain.kill('SIGKILL');
  }
});

// ── R2b-5e: every variable read strictly ──────────────────────────────────────────────────────────────────────────

// A new owner without code, for the handover runs that read ALLOW_EOA_OWNER (handover() reads it only then).
const EOA_OWNER = made('a new owner without code');
const EOA_ENV = { NEW_OWNER: EOA_OWNER, HANDOVER_CONFIRM: EOA_OWNER };
// An address-shaped marker: 0x and the marker's first 40 digits.
const MARKER_40 = MARKER_DIGITS.slice(0, 40);
const ADDRESS_MARKER = `0x${MARKER_40}`;
// A decimal marker below uint128: the marker's top 120 bits, written in decimal digits.
const DECIMAL_MARKER = (BigInt(MARKER) >> 136n).toString(10);
const ANOTHER_SIGNER = made('another account');

// The reads of each kind: [entry point, variable, the variables of a run that gets past it]. The run() rows give SIGNER
// another account than the owner, so that the well-formed run ends on the script's own refusal of SIGNER.
const ADDRESS_READS = [
  ['check()', 'LOCAL_ADAPTER', {}],
  ['check()', 'REMOTE_ADAPTER', {}],
  ['check()', 'EXTRA_REQUIRED_DVN', {}],
  ['run()', 'SIGNER', { SIGNER: ANOTHER_SIGNER }],
  ['handover()', 'SIGNER', {}],
  ['handover()', 'NEW_OWNER', {}],
  ['handover()', 'HANDOVER_CONFIRM', {}],
];
const GAS_READS = [['check()', 'ENFORCED_LZRECEIVE_GAS', {}], ['check()', 'ENFORCED_COMPOSE_GAS', {}]];
const COUNT_READ = ['check()', 'RECEIVE_OPTIONAL_DVN_COUNT', {}];
const FLAG_READS = [['check()', 'REQUIRE_CONTRACT_OWNER', {}], ['handover()', 'ALLOW_EOA_OWNER', EOA_ENV]];
const REQUIRED_READS = [...ADDRESS_READS, ...GAS_READS, COUNT_READ];

/** Whether a listener can take `port` on 127.0.0.1 now: false while another listener holds it. */
function portIsFree(port) {
  return new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.listen(port, '127.0.0.1', () => s.close(() => ok(true)));
  });
}

/** The /bin/sh script that appends one byte 0xff (not valid UTF-8) to the variable `name`, then runs its arguments. */
function appendByteFF(name) {
  assert.match(name, /^[A-Z][A-Z0-9_]*$/, `fixture: ${name} is a variable name`);
  return `${name}="$${name}$(printf '\\377')"; export ${name}; exec "$@"`;
}

/** How many times forge printed the marker: whole in hex (any case), its first 40 digits, in decimal, its decimal
 *  marker, and how many of its 8-digit runs. */
function count(out) {
  const lower = out.toLowerCase();
  return {
    hex: lower.split(MARKER_DIGITS).length - 1,
    hex40: lower.split(MARKER_40).length - 1,
    decimal: out.split(MARKER_DECIMAL).length - 1 + out.split(DECIMAL_MARKER).length - 1,
    parts: MARKER_PARTS.filter((p) => lower.includes(p)).length,
  };
}
/** The output with every form of the marker replaced, so that a failure message never repeats it. */
const shownAll = (out) => shown(out).split(MARKER_40).join('<marker 40 digits>').split(MARKER_40.toUpperCase()).join('<marker 40 digits>')
  .split(DECIMAL_MARKER).join('<decimal marker>');
const where = (out) => shownAll(out).split('\n').filter((l) => l.includes('<marker') || l.includes('<decimal marker')).slice(0, 8).join('\n');
/** How many times forge printed `value` followed by an escaped carriage return (the two characters \ and r). */
const escapedCR = (out, value) => out.toLowerCase().split(`${value.toLowerCase()}\\r`).length - 1;

/** The Solidity code of a source without its comments and with its string literals emptied. */
function codeOnly(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      out += `${c}${c}`;
      i = j + 1;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

test('R2b-5e: WireLZ reads every variable after vm.envExists and parses it in plain Solidity: no typed env cheatcode, no quoted value (0xff, carriage return), 40 hex digits without 0x and a gas amount in hex refused naming the variable', async (t) => {
  await t.test('the script calls no env cheatcode but vm.envExists and vm.envString (its code read with comments and strings out)', () => {
    const code = codeOnly(readFileSync(join(ROOT, 'scripts/wiring/WireLZ.s.sol'), 'utf8'));
    assert.match(code, /contract WireLZ is Script/, 'fixture: scripts/wiring/WireLZ.s.sol is read');
    const calls = [...code.matchAll(/\bvm\s*\.\s*(env\w*)\s*\(/g)].map((m) => m[1]);
    assert.ok(calls.length > 0, 'fixture: the scan finds the env cheatcodes the script calls');
    const typed = [...new Set(calls.filter((c) => c !== 'envExists' && c !== 'envString'))];
    assert.deepEqual(typed, [], `WireLZ.s.sol still calls ${typed.map((c) => `vm.${c}`).join(', ')}`);
  });

  const forge = tool('forge');
  const anvil = tool('anvil');
  assert.ok(forge, 'forge is required by this test (not on PATH nor in ~/.foundry/bin)');
  assert.ok(anvil, 'anvil is required by this test (not on PATH nor in ~/.foundry/bin)');
  assert.match(ADDRESS_MARKER, /^0x[0-9a-f]{40}$/, 'fixture: the address-shaped marker is 0x and 40 hex digits');
  assert.ok(DECIMAL_MARKER.length >= 30 && BigInt(DECIMAL_MARKER) < (1n << 128n), 'fixture: the decimal marker has 30 digits or more and is below uint128');

  const port = await freePort();
  assert.ok(await portIsFree(port), `fixture: port ${port} on 127.0.0.1 is free before the local chain starts`);
  const url = `http://127.0.0.1:${port}`;
  const chain = spawn(anvil, ['--host', '127.0.0.1', '--port', String(port), '--chain-id', String(SEPOLIA), '--silent'], { stdio: 'ignore' });
  const stopped = new Promise((ok) => chain.on('exit', ok));
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { up = Number(BigInt(await rpc(url, 'eth_chainId'))) === SEPOLIA; } catch { await new Promise((ok) => setTimeout(ok, 100)); }
    }
    assert.ok(up, 'fixture: the local chain answers the chain id of Ethereum Sepolia');
    await rpc(url, 'anvil_setCode', [ENDPOINT, endpointCode(SEPOLIA_EID, HOLDER)]);
    await rpc(url, 'anvil_setCode', [ADAPTER, answers(HOLDER)]);
    await rpc(url, 'anvil_setCode', [NEW_HOLDER, '0x00']);
    assert.equal(await rpc(url, 'eth_getCode', [EOA_OWNER, 'latest']), '0x', 'fixture: the new owner without code holds none');
    assert.equal(await rpc(url, 'eth_getCode', [HOLDER, 'latest']), '0x', 'fixture: the holder (the owner check() reads) holds no code');

    const script = (entry, vars) => run(forge, ['script', SCRIPT, '--sig', entry, '--sender', HOLDER], { cwd: ROOT, env: scriptEnv(url, vars) });
    const scriptFF = (entry, vars, name) => run('/bin/sh', ['-c', appendByteFF(name), 'sh', forge, 'script', SCRIPT, '--sig', entry, '--sender', HOLDER],
      { cwd: ROOT, env: scriptEnv(url, vars) });
    /** The refusal of the same run with every value well formed (cached): its Error lines. */
    const controls = new Map();
    const controlOf = async (entry, vars) => {
      const key = `${entry} ${JSON.stringify(vars)}`;
      if (!controls.has(key)) {
        const c = await script(entry, vars);
        controls.set(key, { status: c.status, refusal: errorLines(c.out) });
      }
      return controls.get(key);
    };

    // ── controls: the well-formed runs get past every read the cases below spoil ────────────────────────────────
    await t.test('control: check() with every value well formed reads all of them (its log lines), REQUIRE_CONTRACT_OWNER included, then fails on the fixture', async () => {
      const r = await script('check()', {});
      assert.notEqual(r.status, 0, 'control: check() on the fixture fails (the stand-in endpoint answers one word to every call)');
      assert.match(r.out, /read\s+lzCompose gas \(ENFORCED_COMPOSE_GAS\)\s+:\s+4500000/, `control: check() read every variable of _spec(), _gas() and the receive count: ${r.out.slice(-1500)}`);
      // R2b-12e (T218): empty is no longer off; a contract owner is required unless REQUIRE_CONTRACT_OWNER is exactly "false"
      assert.match(r.out, /DIFF\s+owner is a contract/, `control: check() read REQUIRE_CONTRACT_OWNER (empty, so a contract owner is required): ${r.out.slice(-1500)}`);
      assert.doesNotMatch(r.out, /WARN\s+owner is an EOA/, `control: check() with REQUIRE_CONTRACT_OWNER empty took the owner without code as a warning: ${r.out.slice(-1500)}`);
    });
    await t.test('control: run() with every value well formed and SIGNER another account gets to the comparison of SIGNER with the owner', async () => {
      const c = await controlOf('run()', { SIGNER: ANOTHER_SIGNER });
      assert.notEqual(c.status, 0, 'control: run() by another account is refused');
      assert.match(c.refusal, /SIGNER[^\n]*owner/, `control: the refusal is SIGNER and the owner: ${c.refusal}`);
    });
    await t.test('control: handover() with every value well formed is accepted (a simulation)', async () => {
      const c = await controlOf('handover()', {});
      assert.equal(c.status, 0, `control: handover() is accepted: ${c.refusal}`);
    });
    await t.test('control: handover() to a new owner without code, ALLOW_EOA_OWNER empty, is refused for the missing code', async () => {
      const c = await controlOf('handover()', EOA_ENV);
      assert.notEqual(c.status, 0, 'control: refused');
      assert.match(c.refusal, /NEW_OWNER[^\n]*no code/, `control: the refusal is the missing code: ${c.refusal}`);
    });

    // ── kept: a 64-hex marker in the reads the first test does not cover ──────────────────────────────────────────
    for (const [entry, name, base] of [['handover()', 'NEW_OWNER', {}], ['handover()', 'HANDOVER_CONFIRM', {}], ...FLAG_READS]) {
      await t.test(`${entry} with ${name} set to the marker is refused naming it, the marker printed 0 times`, async () => {
        const r = await script(entry, { ...base, [name]: MARKER });
        assert.notEqual(r.status, 0, `${entry} with ${name} at the marker is refused: ${shownAll(r.out).slice(-1200)}`);
        assert.ok(errorLines(r.out).includes(name), `the refusal names ${name}: ${shownAll(errorLines(r.out) || r.out.slice(-1200))}`);
        const n = count(r.out);
        assert.equal(n.hex + n.decimal + n.parts, 0, `forge prints the value of ${name} (${n.hex} in hex, ${n.decimal} in decimal, ${n.parts} runs):\n${where(r.out)}`);
      });
    }

    // ── 2. a value that is not valid UTF-8 ──────────────────────────────────────────────────────────────────────
    for (const [entry, name, base] of REQUIRED_READS) {
      await t.test(`${entry} with ${name} set to the marker and a byte 0xff is refused naming it, the marker printed 0 times`, async () => {
        const r = await scriptFF(entry, { ...base, [name]: MARKER }, name);
        assert.notEqual(r.status, 0, `${entry} with ${name} not valid UTF-8 is refused`);
        assert.ok(errorLines(r.out).includes(name), `the refusal names ${name}: ${shownAll(errorLines(r.out) || r.out.slice(-1200))}`);
        const n = count(r.out);
        assert.equal(n.hex + n.parts, 0, `forge prints the value of ${name} ${n.hex} time(s) (${n.parts} runs):\n${where(r.out)}`);
      });
    }
    for (const [entry, name, base] of FLAG_READS) {
      await t.test(`${entry} with the flag ${name} set to the marker and a byte 0xff: the marker printed 0 times`, async () => {
        const r = await scriptFF(entry, { ...base, [name]: MARKER }, name);
        const n = count(r.out);
        assert.equal(n.hex + n.parts, 0, `forge prints the value of ${name} ${n.hex} time(s) (${n.parts} runs):\n${where(r.out)}`);
      });
    }

    // ── 3. a trailing carriage return ───────────────────────────────────────────────────────────────────────────
    for (const [entry, name, base] of [...REQUIRED_READS, ...FLAG_READS]) {
      await t.test(`${entry} with ${name} set to the marker and a carriage return is refused naming it, the marker printed 0 times`, async () => {
        const r = await script(entry, { ...base, [name]: `${MARKER}\r` });
        assert.notEqual(r.status, 0, `${entry} with ${name} at the marker and a carriage return is refused`);
        assert.ok(errorLines(r.out).includes(name), `the refusal names ${name}: ${shownAll(errorLines(r.out) || r.out.slice(-1200))}`);
        const n = count(r.out);
        assert.equal(n.hex + n.parts, 0, `forge prints the value of ${name} ${n.hex} time(s), escaped (${n.parts} runs):\n${where(r.out)}`);
      });
    }
    const wellShaped = [
      ...ADDRESS_READS.map(([entry, name, base]) => [entry, name, base, ADDRESS_MARKER, 'an address-shaped marker']),
      ...GAS_READS.map(([entry, name, base]) => [entry, name, base, DECIMAL_MARKER, 'a decimal marker below uint128']),
      ...FLAG_READS.map(([entry, name, base]) => [entry, name, base, 'true', '"true"']),
    ];
    for (const [entry, name, base, value, what] of wellShaped) {
      await t.test(`${entry} with ${name} set to ${what} and a carriage return: forge prints no escaped copy of it`, async () => {
        const r = await script(entry, { ...base, [name]: `${value}\r` });
        const n = escapedCR(r.out, value);
        assert.equal(n, 0, `forge prints the value of ${name} with its carriage return escaped ${n} time(s):\n${where(r.out) || errorLines(r.out)}`);
      });
    }

    // ── 4. an address written as 40 hex digits without 0x ───────────────────────────────────────────────────────
    for (const [entry, name, base] of ADDRESS_READS) {
      await t.test(`${entry} with ${name} written as 40 hex digits without 0x is refused naming it`, async () => {
        const vars = scriptEnv(url, base);
        assert.match(vars[name], /^0x[0-9a-fA-F]{40}$/, `fixture: ${name} is 0x and 40 hex digits in the well-formed run`);
        const control = await controlOf(entry, base);
        const r = await script(entry, { ...base, [name]: vars[name].slice(2) });
        const refusal = errorLines(r.out);
        assert.notEqual(r.status, 0, `${entry} with ${name} without 0x is refused (the well-formed run ${control.status === 0 ? 'is accepted' : `ends on: ${control.refusal}`})`);
        assert.notEqual(refusal, control.refusal, `${name} without 0x is read as the same address: the run ends as the well-formed one:\n${refusal}`);
        assert.ok(refusal.includes(name), `the refusal of ${name} without 0x names it:\n${refusal}`);
      });
    }

    // ── 5. a gas amount that is not decimal digits ──────────────────────────────────────────────────────────────
    const notDecimal = [
      ['ENFORCED_LZRECEIVE_GAS', '0x7a120', '500000 in hex'],
      ['ENFORCED_COMPOSE_GAS', '0x44aa20', '4500000 in hex'],
      ['ENFORCED_LZRECEIVE_GAS', '5e5', '500000 with an exponent'],
    ];
    for (const [name, value, what] of notDecimal) {
      await t.test(`check() with ${name} set to ${what} (${value}) is refused naming it: a gas amount is decimal digits`, async () => {
        assert.equal(BigInt(Number(value)), BigInt(name === 'ENFORCED_LZRECEIVE_GAS' ? 500000 : 4500000), `fixture: ${value} is the README's amount`);
        const control = await controlOf('check()', {});
        const r = await script('check()', { [name]: value });
        const refusal = errorLines(r.out);
        assert.notEqual(r.status, 0, `check() with ${name}=${value} is refused`);
        assert.notEqual(refusal, control.refusal, `${name}=${value} is read as the amount: the run ends as the well-formed one:\n${refusal}`);
        assert.ok(refusal.includes(name), `the refusal of ${name}=${value} names it:\n${refusal}`);
      });
    }

    // ── kept: the receive count and the flags' meaning ──────────────────────────────────────────────────────────
    await t.test('check() with RECEIVE_OPTIONAL_DVN_COUNT set to 0xff (255 in hex) is refused naming it: 255 or 0 only', async () => {
      const r = await script('check()', { RECEIVE_OPTIONAL_DVN_COUNT: '0xff' });
      assert.notEqual(r.status, 0, 'refused');
      assert.match(errorLines(r.out), /RECEIVE_OPTIONAL_DVN_COUNT/, `the refusal names RECEIVE_OPTIONAL_DVN_COUNT: ${errorLines(r.out)}`);
    });
    // R2b-12e (T218): the polarity of ALLOW_EOA_OWNER: a contract owner is required unless the flag says exactly "false";
    // the empty value, like an unset one, is on (it was off before)
    for (const [value, on] of [['true', true], ['false', false], ['', true]]) {
      await t.test(`check() with REQUIRE_CONTRACT_OWNER "${value}" reads it as ${on ? 'on' : 'off'} (the owner, an account without code, ${on ? 'is a discrepancy' : 'is a warning'})`, async () => {
        const r = await script('check()', { REQUIRE_CONTRACT_OWNER: value });
        const [said, not] = on ? [/DIFF\s+owner is a contract/, /WARN\s+owner is an EOA/] : [/WARN\s+owner is an EOA/, /DIFF\s+owner is a contract/];
        assert.match(r.out, said, `check() with REQUIRE_CONTRACT_OWNER "${value}": ${errorLines(r.out) || r.out.slice(-800)}`);
        assert.doesNotMatch(r.out, not, `check() with REQUIRE_CONTRACT_OWNER "${value}" also printed the other reading: ${errorLines(r.out) || r.out.slice(-800)}`);
      });
    }
    for (const [value, accepted] of [['true', true], ['false', false], ['', false]]) {
      await t.test(`handover() to a new owner without code with ALLOW_EOA_OWNER "${value}" is ${accepted ? 'accepted' : 'refused for the missing code'}`, async () => {
        const r = await script('handover()', { ...EOA_ENV, ALLOW_EOA_OWNER: value });
        if (accepted) assert.equal(r.status, 0, `handover() under ALLOW_EOA_OWNER=true is accepted: ${errorLines(r.out) || r.out.slice(-800)}`);
        else assert.match(errorLines(r.out), /NEW_OWNER[^\n]*no code/, `handover() under ALLOW_EOA_OWNER "${value}" is refused for the missing code: ${errorLines(r.out) || r.out.slice(-800)}`);
      });
    }

    // ── 6. the lead's ruling on the flags: exactly "true" is on; "false", empty or unset is off; any other refused ──
    /** The same run with the variable `name` removed from forge's environment (unset, not empty). */
    const scriptWithout = (entry, vars, name) => {
      const env = scriptEnv(url, vars);
      delete env[name];
      return run(forge, ['script', SCRIPT, '--sig', entry, '--sender', HOLDER], { cwd: ROOT, env });
    };
    // R2b-12e (T218): unset is on (it was off before)
    await t.test('check() with REQUIRE_CONTRACT_OWNER unset reads it as on (the owner, an account without code, is a discrepancy)', async () => {
      const r = await scriptWithout('check()', {}, 'REQUIRE_CONTRACT_OWNER');
      assert.match(r.out, /DIFF\s+owner is a contract/, `check() with REQUIRE_CONTRACT_OWNER unset: ${errorLines(r.out) || r.out.slice(-800)}`);
      assert.doesNotMatch(r.out, /WARN\s+owner is an EOA/, `check() with REQUIRE_CONTRACT_OWNER unset took the owner without code as a warning: ${errorLines(r.out) || r.out.slice(-800)}`);
    });
    await t.test('handover() to a new owner without code with ALLOW_EOA_OWNER unset is refused for the missing code', async () => {
      const r = await scriptWithout('handover()', EOA_ENV, 'ALLOW_EOA_OWNER');
      assert.match(errorLines(r.out), /NEW_OWNER[^\n]*no code/, `handover() with ALLOW_EOA_OWNER unset: ${errorLines(r.out) || r.out.slice(-800)}`);
    });
    for (const [entry, name, base] of FLAG_READS) {
      for (const value of ['TRUE', '1', 'yes', 'on']) {
        await t.test(`${entry} with the flag ${name} set to "${value}" is refused naming it, the value printed 0 times`, async () => {
          const r = await script(entry, { ...base, [name]: value });
          const refusal = errorLines(r.out);
          assert.notEqual(r.status, 0, `${entry} with ${name}="${value}" is refused (a flag is exactly true or false): ${refusal || 'the run is accepted'}`);
          assert.ok(refusal.includes(name), `the refusal of ${name}="${value}" names it: ${refusal || r.out.slice(-800)}`);
          // A cheatcode's string argument is quoted in the trace; forge's last word runs from its Error line to the end.
          const quoted = r.out.split(`"${value}"`).length - 1;
          const tail = r.out.slice(r.out.indexOf('Error:')).split(name).join('');
          const token = new RegExp(`(^|[^A-Za-z0-9_])${value}([^A-Za-z0-9_]|$)`, 'm');
          assert.equal(quoted, 0, `forge prints "${value}", quoted, ${quoted} time(s)`);
          assert.ok(!token.test(tail), `forge's refusal repeats the value "${value}":\n${tail.slice(0, 600)}`);
        });
      }
    }

    // -- R2b-12e (T218, T219): REQUIRE_CONTRACT_OWNER takes the polarity of ALLOW_EOA_OWNER -----------------------
    // A contract owner is required unless the flag is exactly "false". A value forge cannot read (not valid UTF-8) reads
    // as unset, so on: the owner without code is a discrepancy, never a warning, whatever its readable part says.
    for (const [value, what] of [['false', '"false" and a byte 0xff'], ['true', '"true" and a byte 0xff'], ['', 'the byte 0xff alone']]) {
      await t.test(`check() with REQUIRE_CONTRACT_OWNER set to ${what} (not valid UTF-8, read as unset) reads it as on (the owner, an account without code, is a discrepancy)`, async () => {
        const r = await scriptFF('check()', { REQUIRE_CONTRACT_OWNER: value }, 'REQUIRE_CONTRACT_OWNER');
        assert.doesNotMatch(r.out, /WARN\s+owner is an EOA/, `check() took the owner without code as a warning under an unreadable REQUIRE_CONTRACT_OWNER: ${errorLines(r.out) || r.out.slice(-800)}`);
        assert.match(r.out, /DIFF\s+owner is a contract/, `check() under an unreadable REQUIRE_CONTRACT_OWNER: ${errorLines(r.out) || r.out.slice(-800)}`);
      });
    }
    // A malformed value lands on the strict side: refused naming the variable, as ALLOW_EOA_OWNER is, never read as off.
    for (const value of ['False', 'FALSE', '0', 'off', 'no']) {
      await t.test(`check() with REQUIRE_CONTRACT_OWNER "${value}" is refused naming it, never read as off`, async () => {
        const r = await script('check()', { REQUIRE_CONTRACT_OWNER: value });
        const refusal = errorLines(r.out);
        assert.notEqual(r.status, 0, `check() with REQUIRE_CONTRACT_OWNER="${value}" ends as a run without discrepancy`);
        assert.ok(refusal.includes('REQUIRE_CONTRACT_OWNER'), `the refusal of REQUIRE_CONTRACT_OWNER="${value}" names it: ${refusal || r.out.slice(-800)}`);
        assert.doesNotMatch(r.out, /WARN\s+owner is an EOA/, `check() read REQUIRE_CONTRACT_OWNER="${value}" as off: ${refusal || r.out.slice(-800)}`);
      });
    }
    // T219: handover() reads ALLOW_EOA_OWNER even when NEW_OWNER holds code (the well-formed runs' NEW_OWNER does): a
    // malformed value is refused naming it, never ignored, and its value printed 0 times.
    await t.test('control: handover() to a new owner with code under ALLOW_EOA_OWNER "true" and under "false" is accepted', async () => {
      for (const value of ['true', 'false']) {
        const c = await controlOf('handover()', { ALLOW_EOA_OWNER: value });
        assert.equal(c.status, 0, `handover() to a new owner with code under ALLOW_EOA_OWNER "${value}" is accepted: ${c.refusal}`);
      }
    });
    for (const [value, what] of [['TRUE', '"TRUE"'], ['1', '"1"'], ['yes', '"yes"'], ['on', '"on"'], [MARKER, 'the marker']]) {
      await t.test(`handover() to a new owner with code, ALLOW_EOA_OWNER set to ${what}, is refused naming it, the value printed 0 times`, async () => {
        const r = await script('handover()', { ALLOW_EOA_OWNER: value });
        const refusal = errorLines(r.out);
        assert.notEqual(r.status, 0, `handover() to a new owner with code under ALLOW_EOA_OWNER ${what} is accepted: the flag was not read (${shownAll(r.out).slice(-600)})`);
        assert.ok(refusal.includes('ALLOW_EOA_OWNER'), `the refusal names ALLOW_EOA_OWNER: ${shownAll(refusal || r.out.slice(-800))}`);
        if (value === MARKER) {
          const n = count(r.out);
          assert.equal(n.hex + n.decimal + n.parts, 0, `forge prints the value of ALLOW_EOA_OWNER (${n.hex} in hex, ${n.decimal} in decimal, ${n.parts} runs):\n${where(r.out)}`);
        } else {
          const quoted = r.out.split(`"${value}"`).length - 1;
          const after = r.out.slice(r.out.indexOf('Error:')).split('ALLOW_EOA_OWNER').join('');
          const token = new RegExp(`(^|[^A-Za-z0-9_])${value}([^A-Za-z0-9_]|$)`, 'm');
          assert.equal(quoted, 0, `forge prints "${value}", quoted, ${quoted} time(s)`);
          assert.ok(!token.test(after), `forge's refusal repeats the value "${value}":\n${after.slice(0, 600)}`);
        }
      });
    }
  } finally {
    chain.kill('SIGKILL');
    await stopped;
  }
  assert.ok(await portIsFree(port), `the local chain is stopped: port ${port} on 127.0.0.1 is free again`);
});

// -- R2b-12e (T218): the polarity is check()'s, never run()'s read-back -----------------------------------------------
// run() reads its writes back through the same reads as check() (the "state after set"), and its owner is SIGNER, an
// account without code (run-step refuses a signer with code). The keyed rows wire-src and wire-dest hand forge no
// REQUIRE_CONTRACT_OWNER (plan R2b-12 section 6; run-step-table.test.mjs T4c-e): with the variable unset, run()'s
// read-back must not count the owner without code as a discrepancy, or rows 17 and 18 would end on "discrepancies after
// set". Measured in a scratch copy (2026-12-13): the strict default put in the owner check that check() and run() share
// fails 24 of the 36 fork tests of test-layerzero/fork/WireLZ.t.sol on run() alone. The lead's ruling (2026-12-13): the
// strict polarity is check()'s only; run()'s read-back keeps today's reading.
// A second throwaway chain: stand-ins that answer what run() reads, by selector, and 1024 zero bytes to any other call
// (a zero, a false, an empty list, an empty bytes value), so that run() gets through its writes to its read-back.

/** Runtime code that answers, by the call's 4-byte selector, one 32-byte word per entry of `answersBy` ([selector,
 *  word]), and 1024 zero bytes to any other call. */
function dispatcher(answersBy) {
  const hex = (n, bytes) => n.toString(16).padStart(bytes * 2, '0');
  const PROLOGUE = 5; // PUSH0 CALLDATALOAD PUSH1 0xe0 SHR
  const COMPARE = 11; // DUP1 PUSH4 <selector> EQ PUSH2 <destination> JUMPI
  const FALLBACK = 5; // PUSH2 0x0400 PUSH0 RETURN
  const ANSWER = 40; // JUMPDEST PUSH32 <word> PUSH0 MSTORE PUSH1 0x20 PUSH0 RETURN
  const first = PROLOGUE + COMPARE * answersBy.length + FALLBACK;
  let code = '5f3560e01c';
  answersBy.forEach(([selector], i) => { code += `8063${selector.replace(/^0x/, '')}1461${hex(first + ANSWER * i, 2)}57`; });
  code += '6104005ff3';
  for (const [, w] of answersBy) code += `5b7f${word(w)}5f5260205ff3`;
  return `0x${code}`;
}
const SEPOLIA_SEND_LIB = '0xcc1ae8cf5d3904cef3360a9532b477529b177cce'; // the send and receive libraries the script pins
const SEPOLIA_RECEIVE_LIB = '0xdaf00f5ee2158dd58e0d3857851c432e34a3a851';
const RUN_ADAPTER = made('the adapter of the run() read-back');

test('R2b-12e (T218): run() by SIGNER, an account without code, reads its writes back without counting that owner as a discrepancy when REQUIRE_CONTRACT_OWNER is unset (the keyed rows set none), empty or "false"; check() on the same chain, the variable unset, counts it', async (t) => {
  const forge = tool('forge');
  const anvil = tool('anvil');
  assert.ok(forge, 'forge is required by this test (not on PATH nor in ~/.foundry/bin)');
  assert.ok(anvil, 'anvil is required by this test (not on PATH nor in ~/.foundry/bin)');
  const port = await freePort();
  assert.ok(await portIsFree(port), `fixture: port ${port} on 127.0.0.1 is free before the local chain starts`);
  const url = `http://127.0.0.1:${port}`;
  const chain = spawn(anvil, ['--host', '127.0.0.1', '--port', String(port), '--chain-id', String(SEPOLIA), '--silent'], { stdio: 'ignore' });
  const stopped = new Promise((ok) => chain.on('exit', ok));
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { up = Number(BigInt(await rpc(url, 'eth_chainId'))) === SEPOLIA; } catch { await new Promise((ok) => setTimeout(ok, 100)); }
    }
    assert.ok(up, 'fixture: the local chain answers the chain id of Ethereum Sepolia');
    await rpc(url, 'anvil_setCode', [ENDPOINT, dispatcher([['0x416ecebf', `0x${SEPOLIA_EID.toString(16)}`], ['0x587cde1e', HOLDER]])]);
    await rpc(url, 'anvil_setCode', [RUN_ADAPTER, dispatcher([['0x8da5cb5b', HOLDER]])]);
    for (const lib of [SEPOLIA_SEND_LIB, SEPOLIA_RECEIVE_LIB]) await rpc(url, 'anvil_setCode', [lib, dispatcher([])]);
    // fixture: eid(), delegates(adapter) and owner() answer as the script needs; any other call 1024 zero bytes
    assert.equal(Number(BigInt(await rpc(url, 'eth_call', [{ to: ENDPOINT, data: '0x416ecebf' }, 'latest']))), SEPOLIA_EID, 'fixture: eid()');
    assert.equal(await rpc(url, 'eth_call', [{ to: ENDPOINT, data: '0x587cde1e' + word(RUN_ADAPTER) }, 'latest']), '0x' + word(HOLDER), 'fixture: delegates(adapter)');
    assert.equal(await rpc(url, 'eth_call', [{ to: RUN_ADAPTER, data: '0x8da5cb5b' }, 'latest']), '0x' + word(HOLDER), 'fixture: owner()');
    assert.equal(await rpc(url, 'eth_call', [{ to: RUN_ADAPTER, data: '0x12345678' }, 'latest']), `0x${'0'.repeat(2048)}`, 'fixture: any other call, 1024 zero bytes');
    assert.equal(await rpc(url, 'eth_getCode', [HOLDER, 'latest']), '0x', 'fixture: the holder (SIGNER, the owner) holds no code');

    const vars = (over) => ({ LOCAL_ADAPTER: RUN_ADAPTER, ...over });
    const runScript = (entry, over, unset) => {
      const env = scriptEnv(url, vars(over));
      if (unset) delete env.REQUIRE_CONTRACT_OWNER;
      return run(forge, ['script', SCRIPT, '--sig', entry, '--sender', HOLDER], { cwd: ROOT, env });
    };
    const READ_BACK = /== state after set/;
    for (const [what, over, unset] of [['unset', {}, true], ['empty', { REQUIRE_CONTRACT_OWNER: '' }, false], ['"false"', { REQUIRE_CONTRACT_OWNER: 'false' }, false]]) {
      await t.test(`run() with REQUIRE_CONTRACT_OWNER ${what}: the read-back counts no owner discrepancy`, async () => {
        const r = await runScript('run()', over, unset);
        assert.match(r.out, READ_BACK, `fixture: run() did not reach its read-back: ${errorLines(r.out) || r.out.slice(-1200)}`);
        assert.doesNotMatch(r.out, /DIFF\s+owner is a contract/, `run()'s read-back counts SIGNER, the owner without code, as a discrepancy under REQUIRE_CONTRACT_OWNER ${what}: wire-src and wire-dest would end on "discrepancies after set"`);
      });
    }
    await t.test('control: check() on the same chain, REQUIRE_CONTRACT_OWNER unset, counts the owner without code as a discrepancy', async () => {
      const r = await runScript('check()', {}, true);
      assert.match(r.out, /DIFF\s+owner is a contract/, `check() with REQUIRE_CONTRACT_OWNER unset: ${errorLines(r.out) || r.out.slice(-1200)}`);
    });
  } finally {
    chain.kill('SIGKILL');
    await stopped;
  }
  assert.ok(await portIsFree(port), `the local chain is stopped: port ${port} on 127.0.0.1 is free again`);
});
