// SPDX-License-Identifier: AGPL-3.0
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
// R2b-5d adds, measured on forge 1.8.5 before that unit (2026-12-12):
// 1. RedeploySource.s.sol mirrorKeys(): KEYS and THRESHOLDS split and parsed in plain Solidity, a refusal naming the
//    variable and the pair's position; a marker in a pair was printed 6 times (vm.split's argument and the quoted pair,
//    in the Error line at default verbosity too).
// 2. A value that is not valid UTF-8 (the marker and one byte 0xff) reaches no env cheatcode but vm.envExists, which
//    treats it as unset: forge's "was not valid unicode" error quotes it (measured: PoseVlei VERIFIERS and CONDUITS
//    3 times, in the Error line; CopySanctionsWrapper SIGNER, MODEL_WRAP and CONDUITS once; PoseVlei's two hand-run
//    functions, retired by R2b-5e, 3 times). node hands a child only valid UTF-8, so /bin/sh's printf appends the byte.
// 3. A single address keeps no escaped copy in forge's trace: vm.envAddress's parse error quoted a value with a
//    trailing carriage return, escaped as \r, at default verbosity too (measured: the marker followed by a carriage
//    return, as $(cat file) leaves a key from a file with CRLF line endings, printed once; an address-shaped marker
//    likewise; a tab and a double quote once, a line feed twice). The value is parsed in plain Solidity: the marker
//    with a carriage return, a tab, a line feed or a quote is refused naming the variable and printed 0 times; an
//    address with a trailing carriage return leaves no escaped copy (vm.envString trims trailing whitespace, measured
//    on forge 1.8.5, so it may be read as the address). 40 hex digits without 0x are refused as the list parsers
//    refuse them (vm.envAddress accepted them, measured): the refusal names the variable and differs from the refusal
//    of the same environment with 0x.
// 4. The lead's ruling 3 of R2b-5d, measured the same day: RedeployBase reads the address variables of every
//    RedeploySource and RedeployDest step through vm.envAddress with no vm.envExists (SIGNER with a byte 0xff, or the
//    marker and a carriage return, printed once; an address with a carriage return left an escaped copy; 40 hex
//    digits without 0x accepted), and RedeploySource reads KEYS and THRESHOLDS through vm.envString with no
//    vm.envExists (a byte 0xff printed once). Each is held to items 2 and 3, through RedeploySource beneficiaryGate()
//    on this chain and RedeployDest reserve() on a second local chain with the chain id of Arbitrum Sepolia. PoseVlei's
//    two hand-run functions read their uint, bytes32 and address variables through typed env cheatcodes then (a value
//    too long for any of them followed by a carriage return was printed 3 times); R2b-5e retires both, and their cases
//    with them. Beyond the ruling, in a block of its own: RedeployBase's COUNT and POSE_NAME, read with no vm.envExists
//    (a byte 0xff printed once each).
//
// R2b-5e adds, measured on forge 1.8.5 before that unit (2026-12-12):
// 5. PoseVlei's two hand-run functions, place() and withdraw(), are retired: they broadcast without SIGNER, check no
//    chain, put their bytes32 values on chain and carry French names into a public tree, and no procedure calls them
//    (searched: this tree and the private predecessor's scripts, documents, runbooks, vLEI folder and renew
//    procedures). Measured before: `forge inspect` listed both among the compiled script's functions, and `forge script
//    --sig` ran them. Now neither is listed, and forge refuses `--sig` of either as a function the script does not
//    implement, while the two redeploy functions stay.
// 6. RedeployBase refuses a COUNT that is not decimal digits ("0x3", which vm.envUint read as 3 before R2b-5d), naming
//    COUNT, with another refusal than the same run with COUNT 3: held by no test before (R2b-5d review, finding 3).
//
// The chain is a throwaway local one (anvil, on 127.0.0.1 only, on a port found free and released at the end) with
// the chain id of Ethereum Sepolia, which the scripts accept. A few accounts get a few bytes of code so that
// PoseVlei's checks of its model pass up to NEW_POLICY, VERIFIERS and CONDUITS: a manager, two wrappers, and a policy
// whose code sits both at MODEL_POLICY and at the first CREATE address of SIGNER (NEW_POLICY); two beneficiary gates
// relayed by SIGNER that hold no key, so that mirrorKeys() reads both lists; and a contract that answers 0 to any call,
// which stands for an adapter whose owner() is not SIGNER on both chains. No key, no
// broadcast, no network; the RPC goes to forge in FOUNDRY_ETH_RPC_URL, never on its
// command line. It needs forge and anvil and the corridor's dependencies (node scripts/fetch-corridor-deps.mjs): the
// scripts are built under profile lz. A missing tool fails the test and says so; it never skips.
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
const REDEPLOY_SOURCE = 'test-layerzero/RedeploySource.s.sol:RedeploySource';
const REDEPLOY_DEST = 'test-layerzero/RedeployDest.s.sol:RedeployDest';
const ARBITRUM_SEPOLIA = 421614;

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
const MODEL_GATE = made('r2b5d a model beneficiary gate');
const NEW_GATE = made('r2b5d a new beneficiary gate');
const MIRRORED_KEY = made('r2b5d a mirrored key');
const ADAPTER_STAND_IN = made('r2b5d a manager that accepts any call');
const NEW_WRAP_SGD = made('r2b5d a new wrapper on the other chain');
// A made-up organisation: 0x and 64 hex digits.
const ORG = keccak256(toUtf8Bytes('r2b5d script values witness: an organisation'));

// The marker: 0x and 64 hex digits, so not an address; it parses as an integer above uint128.
const MARKER = keccak256(toUtf8Bytes('r2b5c script values witness: a made-up marker, never a key'));
const MARKER_DIGITS = MARKER.slice(2).toLowerCase();
const MARKER_DECIMAL = BigInt(MARKER).toString(10);
// An address-shaped marker: 0x and the marker's first 40 digits (R2b-5d item 3).
const MARKER_40 = MARKER_DIGITS.slice(0, 40);
const ADDRESS_MARKER = `0x${MARKER_40}`;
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
// A beneficiary gate relayed by SIGNER that holds no key and no threshold: relayer() answers SIGNER, any other call
// (keyActive, thresholdOf) answers 0.
const GATE_CODE = dispatcher([['relayer()', [SIGNER]]], [0n]);

/** The environment of one run: the inherited one without forge's, the chain's and the scripts' variables, then `vars`. */
function scriptEnv(url, vars) {
  const env = { ...process.env };
  const theirs = /^(PC_|ETH_|FOUNDRY_|DAPP_)|^(SIGNER|ACCOUNT|IDENTITY_REGISTRY|KYB_REGISTRY|MODEL_WRAP|NEW_WRAP|MODEL_POLICY|NEW_POLICY|VERIFIERS|CONDUITS|MODEL_BENEFICIARY_GATE|NEW_BENEFICIARY_GATE|KEYS|THRESHOLDS|MANAGER|WRAP|SIDE|ROLE_MASK|MAX_AGE|ROOT_AID|TERMS_HASH|ALLOCATION|DISPUTE_REF|VLEI_VERIFIER|CONDUIT|POLICY|NEW_ADAPTER|NEW_WRAP_SGD|MODEL_ADAPTER|COUNT|POSE_NAME)$/;
  for (const k of Object.keys(env)) if (theirs.test(k)) delete env[k];
  return { ...env, FOUNDRY_PROFILE: 'lz', FOUNDRY_ETH_RPC_URL: url, ...vars };
}

/**
 * The /bin/sh script that appends one byte 0xff (not valid UTF-8) to the variable `name` and then runs its arguments:
 * node hands a child's environment only valid UTF-8, so the shell's printf writes the byte.
 */
function appendByteFF(name) {
  assert.match(name, /^[A-Z][A-Z0-9_]*$/, `fixture: ${name} is a variable name`);
  return `${name}="$${name}$(printf '\\377')"; export ${name}; exec "$@"`;
}

/** Runs a command and returns its exit status and its raw standard output. */
function runRaw(cmd, args, { cwd, env }) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    p.stdout.on('data', (c) => chunks.push(c));
    p.on('error', () => ok({ status: 127, out: Buffer.concat(chunks) }));
    p.on('close', (status) => ok({ status, out: Buffer.concat(chunks) }));
  });
}

/** forge's last word on a failed script: its "Error:" lines. */
const errorLines = (out) => out.split('\n').filter((l) => /^Error:/.test(l)).join('\n');
/** The output with the marker replaced, so that a failure message never repeats it. */
const shown = (out) => out.split(MARKER).join('<marker>').split(MARKER.slice(2)).join('<marker digits>')
  .split(MARKER.slice(2).toUpperCase()).join('<marker digits>').split(MARKER_DECIMAL).join('<marker in decimal>')
  .split(MARKER_40).join('<marker 40 digits>').split(MARKER_40.toUpperCase()).join('<marker 40 digits>');

/**
 * How many times forge printed the marker: in hex (any case), its first 40 digits (the address-shaped marker), in
 * decimal, and how many of its 8-digit runs.
 */
function count(out) {
  const lower = out.toLowerCase();
  return {
    hex: lower.split(MARKER_DIGITS).length - 1,
    hex40: lower.split(MARKER_40).length - 1,
    decimal: out.split(MARKER_DECIMAL).length - 1,
    parts: MARKER_PARTS.filter((p) => lower.includes(p)).length,
  };
}

/** The value of an address variable written as its 40 hex digits, without 0x, in lower case. */
const without0x = (value) => {
  assert.match(value, /^0x[0-9a-fA-F]{40}$/, `fixture: ${value} is 0x and 40 hex digits`);
  return value.slice(2).toLowerCase();
};

// Each script's well-formed environment.
const RI_ENV = { SIGNER, ACCOUNT, IDENTITY_REGISTRY, KYB_REGISTRY };
const CSW_ENV = { SIGNER, MODEL_WRAP: NO_CODE, NEW_WRAP, CONDUITS: `${OLD_CONDUIT}:${NEW_CONDUIT},${OLD_CONDUIT_2}:${NEW_CONDUIT_2}` };
const PV_MODEL_ENV = { SIGNER, MODEL_WRAP, MODEL_POLICY, NEW_WRAP };
const PV_ENV = { ...PV_MODEL_ENV, NEW_POLICY, VERIFIERS: `${VERIFIER},${made('a second verifier')}`, CONDUITS: `${OLD_CONDUIT}:${NEW_CONDUIT}` };
const RS_ENV = { SIGNER, MODEL_BENEFICIARY_GATE: MODEL_GATE, NEW_BENEFICIARY_GATE: NEW_GATE, KEYS: `${ORG}:${MIRRORED_KEY}`, THRESHOLDS: `${ORG}:0` };
// R2b-5d ruling 3: RedeploySource beneficiaryGate() reads SIGNER, NEW_ADAPTER, NEW_BENEFICIARY_GATE and NEW_WRAP_SGD,
// then refuses an adapter whose owner() is not SIGNER; RedeployDest reserve(), on the second chain, reads SIGNER,
// MODEL_ADAPTER and NEW_ADAPTER, then refuses a NEW_ADAPTER with no code.
const RSB_ENV = { SIGNER, NEW_ADAPTER: ADAPTER_STAND_IN, NEW_BENEFICIARY_GATE: NEW_GATE, NEW_WRAP_SGD };
const RD_ENV = { SIGNER, MODEL_ADAPTER: ADAPTER_STAND_IN, NEW_ADAPTER: NO_CODE };
// Beyond the ruling: gate() reads COUNT, then refuses a NEW_WRAP equal to MODEL_WRAP; wrapper() reads POSE_NAME, then
// refuses a MODEL_WRAP whose owner() is not SIGNER.
const RS_GATE_ENV = { SIGNER, MODEL_WRAP, NEW_WRAP: MODEL_WRAP, COUNT: '3' };
const RS_WRAPPER_ENV = { SIGNER, MODEL_WRAP, POSE_NAME: 'WRAP_SRC' };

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
  // R2b-5d item 1: a marker in a pair of KEYS or THRESHOLDS (measured: printed 6 times each)
  [REDEPLOY_SOURCE, 'mirrorKeys()', 'the key of a KEYS pair', 'KEYS', { ...RS_ENV, KEYS: `${ORG}:${MARKER}` }],
  [REDEPLOY_SOURCE, 'mirrorKeys()', 'the second KEYS pair', 'KEYS', { ...RS_ENV, KEYS: `${ORG}:${MIRRORED_KEY},${MARKER}` }],
  [REDEPLOY_SOURCE, 'mirrorKeys()', 'the number of a THRESHOLDS pair', 'THRESHOLDS', { ...RS_ENV, THRESHOLDS: `${ORG}:${MARKER}` }],
  [REDEPLOY_SOURCE, 'mirrorKeys()', 'the second THRESHOLDS pair', 'THRESHOLDS', { ...RS_ENV, THRESHOLDS: `${ORG}:0,${MARKER}` }],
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
  [REDEPLOY_SOURCE, 'mirrorKeys()', RS_ENV, /KEYS[^\n]*does not hold/,
    'RedeploySource reads SIGNER, both gates, KEYS and THRESHOLDS, then refuses a key the model gate does not hold'],
  [REDEPLOY_SOURCE, 'beneficiaryGate()', RSB_ENV, /SIGNER[^\n]*owner\(\)[^\n]*NEW_ADAPTER/,
    'RedeploySource beneficiaryGate() reads SIGNER, NEW_ADAPTER, NEW_BENEFICIARY_GATE and NEW_WRAP_SGD, then refuses an adapter SIGNER does not own'],
  [REDEPLOY_DEST, 'reserve()', RD_ENV, /NEW_ADAPTER[^\n]*no code/,
    'RedeployDest reserve() on the second chain reads SIGNER, MODEL_ADAPTER and NEW_ADAPTER, then refuses a NEW_ADAPTER with no code'],
  [REDEPLOY_SOURCE, 'gate()', RS_GATE_ENV, /NEW_WRAP is MODEL_WRAP/,
    'RedeploySource gate() reads MODEL_WRAP, NEW_WRAP and COUNT, then refuses a NEW_WRAP equal to MODEL_WRAP'],
  [REDEPLOY_SOURCE, 'wrapper()', RS_WRAPPER_ENV, /SIGNER[^\n]*owner\(\)[^\n]*MODEL_WRAP/,
    'RedeploySource wrapper() reads MODEL_WRAP and POSE_NAME, then refuses a MODEL_WRAP SIGNER does not own'],
];

// R2b-5d item 2: [script, entry point, the variable given the marker and a byte 0xff, the environment]. Each must be
// refused naming the variable, the marker printed 0 times. Measured before R2b-5d: the ReplaceIdentity and PoseVlei
// single addresses passed already (vm.envExists first); VERIFIERS, CONDUITS and CopySanctionsWrapper's four did not.
const NOT_UTF8_CASES = [
  [REPLACE_IDENTITY, 'run()', 'SIGNER', RI_ENV],
  [REPLACE_IDENTITY, 'run()', 'ACCOUNT', RI_ENV],
  [REPLACE_IDENTITY, 'run()', 'IDENTITY_REGISTRY', RI_ENV],
  [REPLACE_IDENTITY, 'run()', 'KYB_REGISTRY', RI_ENV],
  [POSE_VLEI, 'deployPolicy()', 'SIGNER', PV_MODEL_ENV],
  [POSE_VLEI, 'deployPolicy()', 'MODEL_WRAP', PV_MODEL_ENV],
  [POSE_VLEI, 'deployPolicy()', 'MODEL_POLICY', PV_MODEL_ENV],
  [POSE_VLEI, 'deployPolicy()', 'NEW_WRAP', PV_MODEL_ENV],
  [POSE_VLEI, 'configurePolicy()', 'NEW_POLICY', PV_ENV],
  [POSE_VLEI, 'configurePolicy()', 'VERIFIERS', PV_ENV],
  [POSE_VLEI, 'configurePolicy()', 'CONDUITS', PV_ENV],
  [COPY_SANCTIONS, 'run()', 'SIGNER', CSW_ENV],
  [COPY_SANCTIONS, 'run()', 'MODEL_WRAP', CSW_ENV],
  [COPY_SANCTIONS, 'run()', 'NEW_WRAP', CSW_ENV],
  [COPY_SANCTIONS, 'run()', 'CONDUITS', CSW_ENV],
  // ruling 3: RedeploySource's lists, and RedeployBase's addresses through both scripts
  [REDEPLOY_SOURCE, 'mirrorKeys()', 'KEYS', RS_ENV],
  [REDEPLOY_SOURCE, 'mirrorKeys()', 'THRESHOLDS', RS_ENV],
  [REDEPLOY_SOURCE, 'beneficiaryGate()', 'SIGNER', RSB_ENV],
  [REDEPLOY_SOURCE, 'beneficiaryGate()', 'NEW_ADAPTER', RSB_ENV],
  [REDEPLOY_SOURCE, 'beneficiaryGate()', 'NEW_BENEFICIARY_GATE', RSB_ENV],
  [REDEPLOY_SOURCE, 'beneficiaryGate()', 'NEW_WRAP_SGD', RSB_ENV],
  [REDEPLOY_DEST, 'reserve()', 'SIGNER', RD_ENV],
  [REDEPLOY_DEST, 'reserve()', 'MODEL_ADAPTER', RD_ENV],
  [REDEPLOY_DEST, 'reserve()', 'NEW_ADAPTER', RD_ENV],
  // beyond the ruling: RedeployBase's two other variables
  [REDEPLOY_SOURCE, 'gate()', 'COUNT', RS_GATE_ENV],
  [REDEPLOY_SOURCE, 'wrapper()', 'POSE_NAME', RS_WRAPPER_ENV],
];

// R2b-5d item 3: each single address of the three scripts, [script, entry point, variable, the environment of its
// control above]. With the marker and a trailing carriage return the run is refused naming the variable and prints the
// marker 0 times; with the address-shaped marker and a carriage return forge prints no escaped copy; with the
// control's value written without 0x it is refused naming the variable, with another refusal than the control's.
const SINGLE_ADDRESSES = [
  [REPLACE_IDENTITY, 'run()', 'SIGNER', RI_ENV],
  [REPLACE_IDENTITY, 'run()', 'ACCOUNT', RI_ENV],
  [REPLACE_IDENTITY, 'run()', 'IDENTITY_REGISTRY', RI_ENV],
  [REPLACE_IDENTITY, 'run()', 'KYB_REGISTRY', RI_ENV],
  [COPY_SANCTIONS, 'run()', 'SIGNER', CSW_ENV],
  [COPY_SANCTIONS, 'run()', 'MODEL_WRAP', CSW_ENV],
  [COPY_SANCTIONS, 'run()', 'NEW_WRAP', CSW_ENV],
  [POSE_VLEI, 'deployPolicy()', 'SIGNER', { ...PV_MODEL_ENV, NEW_WRAP: NO_CODE }],
  [POSE_VLEI, 'deployPolicy()', 'MODEL_WRAP', { ...PV_MODEL_ENV, NEW_WRAP: NO_CODE }],
  [POSE_VLEI, 'deployPolicy()', 'MODEL_POLICY', { ...PV_MODEL_ENV, NEW_WRAP: NO_CODE }],
  [POSE_VLEI, 'deployPolicy()', 'NEW_WRAP', { ...PV_MODEL_ENV, NEW_WRAP: NO_CODE }],
  [POSE_VLEI, 'configurePolicy()', 'NEW_POLICY', { ...PV_ENV, NEW_POLICY: NO_CODE }],
  // ruling 3: RedeployBase's address variables, through both scripts
  [REDEPLOY_SOURCE, 'beneficiaryGate()', 'SIGNER', RSB_ENV],
  [REDEPLOY_SOURCE, 'beneficiaryGate()', 'NEW_ADAPTER', RSB_ENV],
  [REDEPLOY_SOURCE, 'beneficiaryGate()', 'NEW_BENEFICIARY_GATE', RSB_ENV],
  [REDEPLOY_SOURCE, 'beneficiaryGate()', 'NEW_WRAP_SGD', RSB_ENV],
  [REDEPLOY_DEST, 'reserve()', 'SIGNER', RD_ENV],
  [REDEPLOY_DEST, 'reserve()', 'MODEL_ADAPTER', RD_ENV],
  [REDEPLOY_DEST, 'reserve()', 'NEW_ADAPTER', RD_ENV],
];
// Other characters forge escapes when it quotes a value (measured: each printed the value once, a line feed twice).
const ESCAPED_ENDINGS = [['a tab', '\t'], ['a line feed', '\n'], ['a double quote', '"']];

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
  // R2b-5d ruling 3: a second local chain with the chain id of Arbitrum Sepolia, for RedeployDest
  const arbPort = await freePort();
  assert.ok(arbPort !== port && await portIsFree(arbPort), `fixture: port ${arbPort} on 127.0.0.1 is free before the second chain starts`);
  const arbUrl = `http://127.0.0.1:${arbPort}`;
  const arbChain = spawn(anvil, ['--host', '127.0.0.1', '--port', String(arbPort), '--chain-id', String(ARBITRUM_SEPOLIA), '--silent'], { stdio: 'ignore' });
  const arbStopped = new Promise((ok) => arbChain.on('exit', ok));
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { up = Number(BigInt(await rpc(url, 'eth_chainId'))) === SEPOLIA; } catch { await new Promise((ok) => setTimeout(ok, 100)); }
    }
    assert.ok(up, 'fixture: the local chain answers the chain id of Ethereum Sepolia');
    let arbUp = false;
    for (let i = 0; i < 100 && !arbUp; i++) {
      try { arbUp = Number(BigInt(await rpc(arbUrl, 'eth_chainId'))) === ARBITRUM_SEPOLIA; } catch { await new Promise((ok) => setTimeout(ok, 100)); }
    }
    assert.ok(arbUp, 'fixture: the second local chain answers the chain id of Arbitrum Sepolia');
    await rpc(arbUrl, 'anvil_setCode', [ADAPTER_STAND_IN, ANY_CODE]);
    assert.equal(await rpc(arbUrl, 'eth_call', [{ to: ADAPTER_STAND_IN, data: '0x' + selector('owner()') }, 'latest']), '0x' + word(0n),
      "fixture: on the second chain, the adapter stand-in's owner() is not SIGNER");
    for (const [a, code] of [[MANAGER, MANAGER_CODE], [MODEL_WRAP, MODEL_WRAP_CODE], [NEW_WRAP, NEW_WRAP_CODE],
      [MODEL_POLICY, POLICY_CODE], [NEW_POLICY, POLICY_CODE], [IDENTITY_REGISTRY, ANY_CODE], [KYB_REGISTRY, ANY_CODE],
      [OLD_CONDUIT, ANY_CODE], [NEW_CONDUIT, ANY_CODE], [MODEL_GATE, GATE_CODE], [NEW_GATE, GATE_CODE],
      [ADAPTER_STAND_IN, ANY_CODE]]) {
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
    for (const gate of [MODEL_GATE, NEW_GATE]) {
      assert.equal(await call(gate, '0x' + selector('relayer()')), '0x' + word(SIGNER), "fixture: a gate's relayer() is SIGNER");
      assert.equal(await call(gate, '0x' + selector('keyActive(bytes32,address)') + word(ORG) + word(MIRRORED_KEY)),
        '0x' + word(0n), 'fixture: a gate holds no key');
    }

    /** RedeployDest runs on the second chain, every other script on the first. */
    const urlFor = (target) => (target === REDEPLOY_DEST ? arbUrl : url);
    const script = (target, entry, vars) =>
      run(forge, ['script', target, '--sig', entry, '-vvvv'], { cwd: ROOT, env: scriptEnv(urlFor(target), vars) });
    /** The same run, the variable `name` followed by one byte 0xff, written by /bin/sh. */
    const scriptFF = (target, entry, vars, name) =>
      run('/bin/sh', ['-c', appendByteFF(name), 'sh', forge, 'script', target, '--sig', entry, '-vvvv'],
        { cwd: ROOT, env: scriptEnv(urlFor(target), vars) });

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

    // ── R2b-5d item 2: a value that is not valid UTF-8 ──────────────────────────────────────────────────────────
    await t.test('fixture: the shell hands its child the variable followed by the byte 0xff', async () => {
      const r = await runRaw('/bin/sh', ['-c', appendByteFF('R2B5D_PROBE'), 'sh', '/usr/bin/env'],
        { cwd: ROOT, env: { ...scriptEnv(url, {}), R2B5D_PROBE: MARKER } });
      assert.equal(r.status, 0, 'fixture: /usr/bin/env ran');
      const line = Buffer.concat([Buffer.from(`R2B5D_PROBE=${MARKER}`), Buffer.from([0xff, 0x0a])]);
      assert.ok(r.out.includes(line), 'fixture: the child reads the marker, then the byte 0xff, then the end of the line');
    });
    for (const [target, entry, name, vars] of NOT_UTF8_CASES) {
      await t.test(`${target.split(':')[1]} ${entry} with ${name} set to the marker and a byte 0xff`, async () => {
        const r = await scriptFF(target, entry, { ...vars, [name]: MARKER }, name);
        assert.notEqual(r.status, 0, `${entry} with ${name} not valid UTF-8 is refused: ${shown(r.out).slice(-1200)}`);
        assert.ok(errorLines(r.out).includes(name), `the refusal names ${name}: ${shown(errorLines(r.out) || r.out.slice(-1200))}`);
        const n = count(r.out);
        const where = shown(r.out).split('\n').filter((l) => l.includes('<marker')).slice(0, 8).join('\n');
        assert.equal(n.hex + n.decimal, 0, `forge prints the value of ${name} ${n.hex} time(s):\n${where}`);
        assert.equal(n.parts, 0, `forge prints a part of the value of ${name} (${n.parts} of its runs of ${PART} hex digits)`);
      });
    }

    // ── R2b-5d item 3: a single address, with a trailing carriage return, or written without 0x ────────────────────
    for (const [target, entry, name, vars] of SINGLE_ADDRESSES) {
      // a key typed where an address goes, as $(cat file) leaves it from a file with CRLF line endings
      await t.test(`${target.split(':')[1]} ${entry} with ${name} set to the marker and a carriage return`, async () => {
        const r = await script(target, entry, { ...vars, [name]: `${MARKER}\r` });
        assert.notEqual(r.status, 0, `${entry} with ${name} at the marker and a carriage return is refused: ${shown(r.out).slice(-1200)}`);
        assert.ok(errorLines(r.out).includes(name), `the refusal names ${name}: ${shown(errorLines(r.out) || r.out.slice(-1200))}`);
        const n = count(r.out);
        const where = shown(r.out).split('\n').filter((l) => l.includes('<marker')).slice(0, 8).join('\n');
        assert.equal(n.hex + n.decimal, 0, `forge prints the value of ${name} ${n.hex} time(s), escaped:\n${where}`);
        assert.equal(n.parts, 0, `forge prints a part of the value of ${name} (${n.parts} of its runs of ${PART} hex digits)`);
      });
      // an address with a carriage return: refused or read as the address (forge's vm.envString trims trailing
      // whitespace, measured), never quoted with its carriage return escaped
      await t.test(`${target.split(':')[1]} ${entry} with ${name} set to an address-shaped marker and a carriage return: no escaped copy`, async () => {
        const r = await script(target, entry, { ...vars, [name]: `${ADDRESS_MARKER}\r` });
        const escaped = r.out.toLowerCase().split(`${MARKER_40}\\r`).length - 1;
        const where = shown(r.out).split('\n').filter((l) => l.includes('<marker')).slice(0, 8).join('\n');
        assert.equal(escaped, 0, `forge prints the value of ${name} with its carriage return escaped ${escaped} time(s):\n${where}`);
      });
    }
    for (const [what, ending] of ESCAPED_ENDINGS) {
      await t.test(`ReplaceIdentity run() with SIGNER set to the marker and ${what}`, async () => {
        const r = await script(REPLACE_IDENTITY, 'run()', { ...RI_ENV, SIGNER: `${MARKER}${ending}` });
        assert.notEqual(r.status, 0, `SIGNER ending in ${what} is refused`);
        assert.ok(errorLines(r.out).includes('SIGNER'), `the refusal names SIGNER: ${shown(errorLines(r.out) || r.out.slice(-1200))}`);
        const n = count(r.out);
        const where = shown(r.out).split('\n').filter((l) => l.includes('<marker')).slice(0, 8).join('\n');
        assert.equal(n.hex + n.parts, 0, `forge prints the value of SIGNER ending in ${what} (${n.hex} time(s), ${n.parts} runs):\n${where}`);
      });
    }
    const controls = new Map();
    for (const [target, entry, name, vars] of SINGLE_ADDRESSES) {
      await t.test(`${target.split(':')[1]} ${entry} with ${name} written as 40 hex digits without 0x`, async () => {
        const key = `${target} ${entry} ${JSON.stringify(vars)}`;
        if (!controls.has(key)) {
          const c = await script(target, entry, vars);
          assert.notEqual(c.status, 0, `control (${target} ${entry}) is refused`);
          controls.set(key, errorLines(c.out));
        }
        const control = controls.get(key);
        assert.ok(control.length > 0, `control (${target} ${entry}): forge gives an Error line`);
        const r = await script(target, entry, { ...vars, [name]: without0x(vars[name]) });
        assert.notEqual(r.status, 0, `${entry} with ${name} without 0x is refused: ${r.out.slice(-1200)}`);
        const refusal = errorLines(r.out);
        assert.notEqual(refusal, control,
          `${name} without 0x is read as the same address and the run gets as far as the control with 0x:\n${refusal}`);
        assert.ok(refusal.includes(name), `the refusal of ${name} without 0x names it:\n${refusal}`);
      });
    }

    // ── R2b-5e item 5: PoseVlei's two hand-run functions are retired ────────────────────────────────────────────────
    // The compiled script, read the way test-layerzero/run-step-table.test.mjs reads it (forge inspect
    // methodIdentifiers), and forge's own refusal of a function the script does not implement.
    await t.test('R2b-5e: the compiled PoseVlei lists deployPolicy() and configurePolicy(), and neither place() nor withdraw()', async () => {
      const r = await runRaw(forge, ['inspect', POSE_VLEI, 'methodIdentifiers', '--json'], { cwd: ROOT, env: scriptEnv(url, {}) });
      assert.equal(r.status, 0, `forge inspect ${POSE_VLEI} methodIdentifiers ran`);
      const methods = Object.keys(JSON.parse(r.out.toString('utf8')));
      for (const kept of ['deployPolicy()', 'configurePolicy()']) {
        assert.ok(methods.includes(kept), `control: the compiled PoseVlei lists ${kept} (it lists ${methods.join(', ')})`);
      }
      const left = methods.filter((m) => m === 'place()' || m === 'withdraw()');
      assert.deepEqual(left, [], `the compiled PoseVlei still lists ${left.join(' and ')}`);
    });
    await t.test('control: forge refuses --sig of a function PoseVlei never had as not implemented, and deployPolicy() reaches the script', async () => {
      const absent = await script(POSE_VLEI, 'neverDefined()', {});
      assert.notEqual(absent.status, 0, 'control: neverDefined() is refused');
      assert.match(errorLines(absent.out), /Function `neverDefined\(\)` is not implemented/, `control: forge's wording for an absent function: ${errorLines(absent.out) || absent.out.slice(-800)}`);
      const present = await script(POSE_VLEI, 'deployPolicy()', {});
      assert.notEqual(present.status, 0, 'control: deployPolicy() with no variable is refused');
      assert.match(errorLines(present.out), /PoseVlei: [^\n]*SIGNER/, `control: deployPolicy() is found and refuses SIGNER itself: ${errorLines(present.out) || present.out.slice(-800)}`);
    });
    for (const retired of ['place()', 'withdraw()']) {
      await t.test(`R2b-5e: forge refuses --sig ${retired} on PoseVlei as a function the script does not implement`, async () => {
        const r = await script(POSE_VLEI, retired, {});
        assert.notEqual(r.status, 0, `${retired} is refused`);
        const wording = new RegExp(`Function \`${retired.replace(/[()]/g, '\\$&')}\` is not implemented`);
        assert.match(errorLines(r.out), wording, `${retired} still runs in PoseVlei: ${errorLines(r.out) || r.out.slice(-800)}`);
      });
    }

    // ── R2b-5e item 6: RedeployBase refuses a COUNT that is not decimal digits ──────────────────────────────────────
    await t.test('R2b-5e: RedeploySource gate() with COUNT "0x3" is refused naming COUNT, with another refusal than COUNT 3', async () => {
      const control = await script(REDEPLOY_SOURCE, 'gate()', RS_GATE_ENV);
      assert.match(errorLines(control.out), /NEW_WRAP is MODEL_WRAP/, `control: with COUNT 3 gate() gets past COUNT: ${errorLines(control.out)}`);
      const r = await script(REDEPLOY_SOURCE, 'gate()', { ...RS_GATE_ENV, COUNT: '0x3' });
      assert.notEqual(r.status, 0, 'gate() with COUNT 0x3 is refused');
      const refusal = errorLines(r.out);
      assert.notEqual(refusal, errorLines(control.out), `COUNT 0x3 is read as 3: the run ends as with COUNT 3:\n${refusal}`);
      assert.ok(refusal.includes('COUNT'), `the refusal of COUNT 0x3 names COUNT:\n${refusal}`);
    });
  } finally {
    chain.kill('SIGKILL');
    arbChain.kill('SIGKILL');
    await stopped;
    await arbStopped;
  }
  assert.ok(await portIsFree(port), `the local chain is stopped: port ${port} on 127.0.0.1 is free again`);
  assert.ok(await portIsFree(arbPort), `the second local chain is stopped: port ${arbPort} on 127.0.0.1 is free again`);
});
