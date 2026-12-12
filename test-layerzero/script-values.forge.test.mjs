// SPDX-License-Identifier: MIT
// Witness, with the real tools, of what a refused redeploy script prints (R2b-5c, item 1). A failed `forge script`
// prints its trace, and the trace shows the argument of every cheatcode the script calls: forge masks what its env
// cheatcodes return and the value in their parse errors, nothing else (measured on forge 1.8.5). So a variable read as
// a string and then handed to vm.parseAddress, or a list handed to vm.split, is printed even when the script's own
// refusal names the variable only. The fork tests judge a refusal's reason and cannot read what forge prints; this
// test can.
//
// The contract under test: a single address is read through vm.envAddress in try and catch, after the vm.envExists
// check; a part of a list (CONDUITS, VERIFIERS) is checked in plain Solidity (0x and 40 hex digits) before any
// cheatcode sees it. Scripts: test-layerzero/ReplaceIdentity.s.sol, test-layerzero/CopySanctionsWrapper.s.sol and
// test-layerzero/PoseVlei.s.sol.
//
// It places a made-up 64-hex marker (the keccak256 of a sentence, computed when the test runs, never a key) in one
// variable, or in one part of a list, at a time, every other variable well formed, runs the script at -vvvv, and
// requires that the run is refused naming the variable and that nothing forge prints (stdout and stderr) carries the
// marker: not in hex, not as the decimal number it parses to, and no run of eight of its hex digits. A control per
// entry point first shows that, with every value well formed, the run gets past the variable under test to a later
// refusal of the script's own: so a refusal about the marker is the script's reading of that variable.
//
// The chain is a throwaway local one (anvil, on 127.0.0.1 only, on a port found free and released at the end) with
// the chain id of Ethereum Sepolia, which the scripts accept. A few accounts get a few bytes of code so that
// PoseVlei's checks of its model pass up to NEW_POLICY, VERIFIERS and CONDUITS: a manager, two wrappers, and a policy
// whose code sits both at MODEL_POLICY and at the first CREATE address of SIGNER (NEW_POLICY). No key, no broadcast,
// no network; the RPC goes to forge in FOUNDRY_ETH_RPC_URL, never on its command line. It needs forge and anvil and
// the corridor's dependencies (node scripts/fetch-corridor-deps.mjs): the scripts are built under profile lz. A
// missing tool fails the test and says so; it never skips.
// Run: node --test test-layerzero/script-values.forge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { accessSync, statSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256, toUtf8Bytes, id, getCreateAddress } from 'ethers';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SEPOLIA = 11155111;
const REPLACE_IDENTITY = 'test-layerzero/ReplaceIdentity.s.sol:ReplaceIdentity';
const COPY_SANCTIONS = 'test-layerzero/CopySanctionsWrapper.s.sol:CopySanctionsWrapper';
const POSE_VLEI = 'test-layerzero/PoseVlei.s.sol:PoseVlei';

// Made-up accounts: the last 20 bytes of the keccak256 of a label.
const made = (label) => '0x' + keccak256(toUtf8Bytes(`r2b5c script values witness: ${label}`)).slice(26);
const SIGNER = made('the signer');
const MANAGER = made('the manager');
const MODEL_WRAP = made('the model wrapper');
const NEW_WRAP = made('the new wrapper');
const MODEL_POLICY = made('the model policy');
const NEW_POLICY = getCreateAddress({ from: SIGNER, nonce: 0 }); // SIGNER's first CREATE address
const IDENTITY_REGISTRY = made('the identity registry');
const KYB_REGISTRY = made('the kyb registry');
const ACCOUNT = made('an account that is not the binding wallet');
const VERIFIER = made('a verifier');
const OLD_CONDUIT = made('an old conduit');
const NEW_CONDUIT = made('a new conduit');
const OLD_CONDUIT_2 = made('a second old conduit');
const NEW_CONDUIT_2 = made('a second new conduit');
const NO_CODE = made('an address with no code');

// The marker: 0x and 64 hex digits, so not an address; it parses as an integer above uint128.
const MARKER = keccak256(toUtf8Bytes('r2b5c script values witness: a made-up marker, never a key'));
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

/** A port on 127.0.0.1 that a listener could take just now. */
function freePort() {
  return new Promise((ok, ko) => {
    const s = createServer();
    s.on('error', ko);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

/** Whether a listener can take `port` on 127.0.0.1 now: false while another listener holds it. */
function portIsFree(port) {
  return new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.listen(port, '127.0.0.1', () => s.close(() => ok(true)));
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

// ── runtime code built by hand: each answers fixed words, by selector ─────────────────────────────────────────────

const word = (v) => (typeof v === 'bigint' ? v.toString(16) : String(v).replace(/^0x/, '')).toLowerCase().padStart(64, '0');
const two = (n) => n.toString(16).padStart(4, '0');
const selector = (signature) => id(signature).slice(2, 10);
/** Code that returns `words`: PUSH32 word, PUSH2 offset, MSTORE for each, then PUSH2 length, PUSH0, RETURN. */
const returns = (words) => words.map((w, i) => `7f${word(w)}61${two(i * 32)}52`).join('') + `61${two(words.length * 32)}5ff3`;
/**
 * Code that answers `words` to a call whose selector is in `cases` ([signature, words] pairs) and `fallback` to any
 * other call: the selector (PUSH0 CALLDATALOAD PUSH1 0xe0 SHR) is compared with each case (DUP1 PUSH4 EQ PUSH2
 * JUMPI), each jump lands on a JUMPDEST followed by its answer.
 */
function dispatcher(cases, fallback) {
  const head = '5f3560e01c';
  const fallbackCode = returns(fallback);
  let at = head.length / 2 + cases.length * 11 + fallbackCode.length / 2;
  let checks = '';
  let bodies = '';
  for (const [signature, words] of cases) {
    checks += `8063${selector(signature)}1461${two(at)}57`;
    const body = `5b${returns(words)}`;
    bodies += body;
    at += body.length / 2;
  }
  return `0x${head}${checks}${fallbackCode}${bodies}`;
}

// PoseVlei's model, as far as its checks read it. MODEL_WRAP answers the manager to any call (policyManager() and the
// four twin getters); NEW_WRAP answers the same, and SIGNER to owner(); the manager answers SIGNER to owner() and the
// list [MODEL_POLICY] to getPolicies(); both policies carry one code, followed by an empty metadata trace (its length,
// 0, in the last two bytes): SIGNER to owner(), an enabled configuration to configOf(), true to isVerifier() and
// isConduit(), the manager to any other call (policyManager()).
const OTHER_ROOT = keccak256(toUtf8Bytes('r2b5c script values witness: a root that is not the root file one'));
const CONFIG = [1n, 0n, 3600n, 2n, OTHER_ROOT, made('terms'), 1n, made('dispute')];
const MANAGER_CODE = dispatcher([['owner()', [SIGNER]]], [32n, 1n, MODEL_POLICY]);
const MODEL_WRAP_CODE = dispatcher([], [MANAGER]);
const NEW_WRAP_CODE = dispatcher([['owner()', [SIGNER]]], [MANAGER]);
const POLICY_CODE = dispatcher(
  [['owner()', [SIGNER]], ['configOf(address)', CONFIG], ['isVerifier(address)', [1n]], ['isConduit(address,address)', [1n]]],
  [MANAGER],
) + '0000';
const ANY_CODE = dispatcher([], [0n]);

/** The environment of one run: the inherited one without forge's, the chain's and the scripts' variables, then `vars`. */
function scriptEnv(url, vars) {
  const env = { ...process.env };
  const theirs = /^(PC_|ETH_|FOUNDRY_|DAPP_)|^(SIGNER|ACCOUNT|IDENTITY_REGISTRY|KYB_REGISTRY|MODEL_WRAP|NEW_WRAP|MODEL_POLICY|NEW_POLICY|VERIFIERS|CONDUITS)$/;
  for (const k of Object.keys(env)) if (theirs.test(k)) delete env[k];
  return { ...env, FOUNDRY_PROFILE: 'lz', FOUNDRY_ETH_RPC_URL: url, ...vars };
}

/** forge's last word on a failed script: its "Error:" lines. */
const errorLines = (out) => out.split('\n').filter((l) => /^Error:/.test(l)).join('\n');
/** The output with the marker replaced, so that a failure message never repeats it. */
const shown = (out) => out.split(MARKER).join('<marker>').split(MARKER.slice(2)).join('<marker digits>')
  .split(MARKER.slice(2).toUpperCase()).join('<marker digits>').split(MARKER_DECIMAL).join('<marker in decimal>');

/** How many times forge printed the marker: in hex (any case), in decimal, and how many of its 8-digit runs. */
function count(out) {
  const lower = out.toLowerCase();
  return {
    hex: lower.split(MARKER_DIGITS).length - 1,
    decimal: out.split(MARKER_DECIMAL).length - 1,
    parts: MARKER_PARTS.filter((p) => lower.includes(p)).length,
  };
}

// Each script's well-formed environment.
const RI_ENV = { SIGNER, ACCOUNT, IDENTITY_REGISTRY, KYB_REGISTRY };
const CSW_ENV = { SIGNER, MODEL_WRAP: NO_CODE, NEW_WRAP, CONDUITS: `${OLD_CONDUIT}:${NEW_CONDUIT},${OLD_CONDUIT_2}:${NEW_CONDUIT_2}` };
const PV_MODEL_ENV = { SIGNER, MODEL_WRAP, MODEL_POLICY, NEW_WRAP };
const PV_ENV = { ...PV_MODEL_ENV, NEW_POLICY, VERIFIERS: `${VERIFIER},${made('a second verifier')}`, CONDUITS: `${OLD_CONDUIT}:${NEW_CONDUIT}` };

// The cases: [script, entry point, what the marker replaces, the variable the refusal must name, the environment].
const CASES = [
  [REPLACE_IDENTITY, 'run()', 'SIGNER', 'SIGNER', { ...RI_ENV, SIGNER: MARKER }],
  [REPLACE_IDENTITY, 'run()', 'ACCOUNT', 'ACCOUNT', { ...RI_ENV, ACCOUNT: MARKER }],
  [REPLACE_IDENTITY, 'run()', 'IDENTITY_REGISTRY', 'IDENTITY_REGISTRY', { ...RI_ENV, IDENTITY_REGISTRY: MARKER }],
  [REPLACE_IDENTITY, 'run()', 'KYB_REGISTRY', 'KYB_REGISTRY', { ...RI_ENV, KYB_REGISTRY: MARKER }],
  [COPY_SANCTIONS, 'run()', 'SIGNER', 'SIGNER', { ...CSW_ENV, SIGNER: MARKER }],
  [COPY_SANCTIONS, 'run()', 'MODEL_WRAP', 'MODEL_WRAP', { ...CSW_ENV, MODEL_WRAP: MARKER }],
  [COPY_SANCTIONS, 'run()', 'NEW_WRAP', 'NEW_WRAP', { ...CSW_ENV, NEW_WRAP: MARKER }],
  [COPY_SANCTIONS, 'run()', 'the new address of a CONDUITS pair', 'CONDUITS', { ...CSW_ENV, CONDUITS: `${OLD_CONDUIT}:${MARKER}` }],
  [COPY_SANCTIONS, 'run()', 'the old address of a CONDUITS pair', 'CONDUITS', { ...CSW_ENV, CONDUITS: `${MARKER}:${NEW_CONDUIT}` }],
  [COPY_SANCTIONS, 'run()', 'the second CONDUITS pair', 'CONDUITS', { ...CSW_ENV, CONDUITS: `${OLD_CONDUIT}:${NEW_CONDUIT},${MARKER}` }],
  [POSE_VLEI, 'deployPolicy()', 'SIGNER', 'SIGNER', { ...PV_MODEL_ENV, SIGNER: MARKER }],
  [POSE_VLEI, 'deployPolicy()', 'MODEL_WRAP', 'MODEL_WRAP', { ...PV_MODEL_ENV, MODEL_WRAP: MARKER }],
  [POSE_VLEI, 'deployPolicy()', 'MODEL_POLICY', 'MODEL_POLICY', { ...PV_MODEL_ENV, MODEL_POLICY: MARKER }],
  [POSE_VLEI, 'deployPolicy()', 'NEW_WRAP', 'NEW_WRAP', { ...PV_MODEL_ENV, NEW_WRAP: MARKER }],
  [POSE_VLEI, 'configurePolicy()', 'SIGNER', 'SIGNER', { ...PV_ENV, SIGNER: MARKER }],
  [POSE_VLEI, 'configurePolicy()', 'NEW_POLICY', 'NEW_POLICY', { ...PV_ENV, NEW_POLICY: MARKER }],
  [POSE_VLEI, 'configurePolicy()', 'the only VERIFIERS entry', 'VERIFIERS', { ...PV_ENV, VERIFIERS: MARKER }],
  [POSE_VLEI, 'configurePolicy()', 'the second VERIFIERS entry', 'VERIFIERS', { ...PV_ENV, VERIFIERS: `${VERIFIER},${MARKER}` }],
  [POSE_VLEI, 'configurePolicy()', 'the new address of a CONDUITS pair', 'CONDUITS', { ...PV_ENV, CONDUITS: `${OLD_CONDUIT}:${MARKER}` }],
  [POSE_VLEI, 'configurePolicy()', 'the old address of a CONDUITS pair', 'CONDUITS', { ...PV_ENV, CONDUITS: `${MARKER}:${NEW_CONDUIT}` }],
];

// The controls: every value well formed, and a refusal of the script's own that comes after the reading of every
// variable the cases above give the marker. [script, entry point, environment, pattern of the refusal, what it shows].
const CONTROLS = [
  [REPLACE_IDENTITY, 'run()', RI_ENV, /ACCOUNT[^\n]*binding/,
    'ReplaceIdentity reads SIGNER, ACCOUNT, IDENTITY_REGISTRY and KYB_REGISTRY, then refuses an ACCOUNT that is not the binding wallet'],
  [COPY_SANCTIONS, 'run()', CSW_ENV, /MODEL_WRAP[^\n]*no code/,
    'CopySanctionsWrapper reads SIGNER, MODEL_WRAP, NEW_WRAP and both CONDUITS pairs, then refuses a MODEL_WRAP with no code'],
  [POSE_VLEI, 'deployPolicy()', { ...PV_MODEL_ENV, NEW_WRAP: NO_CODE }, /NEW_WRAP[^\n]*no code/,
    'PoseVlei reads SIGNER, MODEL_WRAP and MODEL_POLICY, then refuses a NEW_WRAP with no code'],
  [POSE_VLEI, 'configurePolicy()', { ...PV_ENV, NEW_POLICY: NO_CODE }, /NEW_POLICY[^\n]*no code/,
    "PoseVlei's model passes on this chain up to NEW_POLICY, then refuses a NEW_POLICY with no code"],
  [POSE_VLEI, 'configurePolicy()', { ...PV_ENV, VERIFIERS: `${VERIFIER},${VERIFIER}` }, /VERIFIERS[^\n]*twice/,
    'PoseVlei gets past NEW_POLICY to VERIFIERS, reads both entries and refuses one named twice'],
  [POSE_VLEI, 'configurePolicy()', { ...PV_ENV, CONDUITS: `${OLD_CONDUIT}:${OLD_CONDUIT}` }, /CONDUITS[^\n]*itself/,
    'PoseVlei gets past VERIFIERS to CONDUITS, reads both addresses of the pair and refuses one mapped to itself'],
];

test('a refused redeploy script prints the value of no variable: a 64-hex marker placed in a variable, or in a part of a list, is in nothing forge prints at -vvvv, and the refusal names the variable', async (t) => {
  const forge = tool('forge');
  const anvil = tool('anvil');
  assert.ok(forge, 'forge is required by this test (not on PATH nor in ~/.foundry/bin)');
  assert.ok(anvil, 'anvil is required by this test (not on PATH nor in ~/.foundry/bin)');
  assert.match(MARKER, /^0x[0-9a-f]{64}$/, 'fixture: the marker is 0x and 64 hex digits');
  assert.ok(BigInt(MARKER) > (1n << 128n), 'fixture: the marker parses as an integer above uint128');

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
    for (const [a, code] of [[MANAGER, MANAGER_CODE], [MODEL_WRAP, MODEL_WRAP_CODE], [NEW_WRAP, NEW_WRAP_CODE],
      [MODEL_POLICY, POLICY_CODE], [NEW_POLICY, POLICY_CODE], [IDENTITY_REGISTRY, ANY_CODE], [KYB_REGISTRY, ANY_CODE],
      [OLD_CONDUIT, ANY_CODE], [NEW_CONDUIT, ANY_CODE]]) {
      await rpc(url, 'anvil_setCode', [a, code]);
    }
    await rpc(url, 'anvil_setNonce', [SIGNER, '0x1']);
    // fixture: the answers the scripts read
    const call = (to, data) => rpc(url, 'eth_call', [{ to, data }, 'latest']);
    assert.equal(await call(MANAGER, '0x' + selector('owner()')), '0x' + word(SIGNER), "fixture: the manager's owner() is SIGNER");
    assert.equal(await call(MANAGER, '0x' + selector('getPolicies(address,bytes4)') + word(MODEL_WRAP) + word(0n)),
      '0x' + word(32n) + word(1n) + word(MODEL_POLICY), "fixture: the manager's list is [MODEL_POLICY]");
    assert.equal(await call(MODEL_WRAP, '0x' + selector('policyManager()')), '0x' + word(MANAGER), "fixture: MODEL_WRAP's manager");
    assert.equal(await call(NEW_WRAP, '0x' + selector('policyManager()')), '0x' + word(MANAGER), "fixture: NEW_WRAP's manager");
    assert.equal(await call(NEW_WRAP, '0x' + selector('owner()')), '0x' + word(SIGNER), "fixture: NEW_WRAP's owner() is SIGNER");
    assert.equal(await call(NEW_POLICY, '0x' + selector('configOf(address)') + word(NEW_WRAP)), '0x' + CONFIG.map(word).join(''),
      "fixture: the policy's configOf()");
    assert.equal(await rpc(url, 'eth_getCode', [NEW_POLICY, 'latest']), POLICY_CODE, 'fixture: NEW_POLICY carries the policy code');
    assert.equal(Number(BigInt(await rpc(url, 'eth_getTransactionCount', [SIGNER, 'latest']))), 1, "fixture: SIGNER's nonce is 1");
    assert.equal(await rpc(url, 'eth_getCode', [SIGNER, 'latest']), '0x', 'fixture: SIGNER holds no code');

    const script = (target, entry, vars) =>
      run(forge, ['script', target, '--sig', entry, '-vvvv'], { cwd: ROOT, env: scriptEnv(url, vars) });

    for (const [target, entry, vars, refusal, what] of CONTROLS) {
      await t.test(`control: ${what}`, async () => {
        const r = await script(target, entry, vars);
        assert.notEqual(r.status, 0, `control (${target} ${entry}) is refused: ${r.out.slice(-1200)}`);
        assert.match(errorLines(r.out), refusal, `control (${target} ${entry}): ${what}: ${r.out.slice(-1200)}`);
      });
    }

    for (const [target, entry, place, name, vars] of CASES) {
      await t.test(`${target.split(':')[1]} ${entry} with ${place} set to the marker`, async () => {
        const r = await script(target, entry, vars);
        assert.notEqual(r.status, 0, `${entry} with ${place} at the marker is refused: ${shown(r.out).slice(-1200)}`);
        assert.ok(errorLines(r.out).includes(name), `the refusal names ${name}: ${shown(errorLines(r.out) || r.out.slice(-1200))}`);
        const n = count(r.out);
        const where = shown(r.out).split('\n').filter((l) => l.includes('<marker')).slice(0, 8).join('\n');
        assert.equal(n.hex + n.decimal, 0,
          `forge prints the value of ${place} ${n.hex} time(s) in hex and ${n.decimal} time(s) in decimal:\n${where}`);
        assert.equal(n.parts, 0, `forge prints a part of the value of ${place} (${n.parts} of its runs of ${PART} hex digits)`);
      });
    }
  } finally {
    chain.kill('SIGKILL');
    await stopped;
  }
  assert.ok(await portIsFree(port), `the local chain is stopped: port ${port} on 127.0.0.1 is free again`);
});
