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
// Run: node --test scripts/wiring/WireLZ.forge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { accessSync, statSync, constants } from 'node:fs';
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
