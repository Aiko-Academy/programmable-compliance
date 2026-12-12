// SPDX-License-Identifier: MIT
// Witness of test-layerzero/run-step-table.mjs, run-step's step table (plan R2b-12, unit U1, tests T1 to T13): the 29
// keyed rows of the runbook, the six keyless check rows, RECORDED_TEST_SAFE, and the pure functions that turn a row and
// the recorded sources into the exact environment forge is handed, the successors used, the chains read and the chain
// checks to run. Nothing here talks to a chain or reads a key: the module is given parsed copies of the pin, the two
// trackers and the discovery file (test-layerzero/fixtures/step-table/), and answers.
//
// What these tests fix where the plan leaves a name open (the module follows them; the lead may rule otherwise):
//   - a row: { id, number (its runbook number, ROWS only), chain (a number), script ('<path>:<Contract>'), sig ('<fn>()'),
//     creates (the pin name a CREATE row deploys, absent or null elsewhere), control (the getters that must answer the
//     signer on what it creates, as update-tracker-set STEPS names them, CREATE rows only) };
//   - ctx: { pin, privateTracker, publicTracker, discovery (or null), reads, signer (S, EIP-55; absent for a check row,
//     which has no key), address(a) (the EIP-55 form, ethers getAddress), createAddress(from, nonce) (ethers
//     getCreateAddress) };
//   - reads: the runner's chain answers, [{ chain, to, getter, value }]; the handover rows take P(adapter).owner() on the
//     step chain from it, and nothing else does;
//   - resolveEnv(row, ctx) returns every variable the row builds, SIGNER (= ctx.signer) included on a keyed row and never
//     on a check row (FOUNDRY_PROFILE and the RPC stay the runner's). Addresses in EIP-55 form, literals as strings.
//     Lists keep the discovery file's order: CONDUITS `<old>:<new>` (both EIP-55), VERIFIERS (EIP-55), KEYS
//     `<orgId>:<key>` (the orgId as the file writes it, the key EIP-55), THRESHOLDS `<orgId>:<n>`, '' when there is none;
//     all joined by commas without spaces;
//   - checksOf(row, ctx): [{ chain, kind, to, getter, arg, expect }], kind one of code, address, zero, bool, bytes32; a
//     getter is its full signature ('owner()', 'composers(address)'); 'code' carries no getter, 'zero' no expect. The
//     section 6 probes may be returned beside the section 7 checks; provenance (P4, P5) is not a check;
//   - provenance(successor, ctx) with successor = { chain, name }, as successorsUsed returns them: P1 to P3;
//   - a refusal is a TableRefusal with .component and .reason; the components fixed here: successor (a successor null or
//     unproven), discovery (the discovery file), tracker (a tracker value), pin (a predecessor);
//   - the functions may answer directly or by a promise: every call is awaited.
// Red: the module does not exist yet; each test fails on loading it, naming it, except T13 (README.md and ci.yml only),
// which fails on the missing line. Run: node --test test-layerzero/run-step-table.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, readdirSync, statSync, accessSync, constants } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, basename, delimiter } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { getAddress, getCreateAddress } from 'ethers';
import { STEPS, PINNED } from '../examples/corridor-fx/update-tracker-set.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODULE_REL = 'test-layerzero/run-step-table.mjs';
const FIXTURES = join(ROOT, 'test-layerzero', 'fixtures', 'step-table');
const SEP = 11155111;
const ARB = 421614;
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const fixture = (name) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
const clone = (v) => structuredClone(v);
const lc = (v) => String(v).toLowerCase();
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The module, loaded for each test: its absence fails the test and names it. */
async function table() {
  try {
    return await import(pathToFileURL(join(ROOT, MODULE_REL)).href);
  } catch (e) {
    return assert.fail(`${MODULE_REL} cannot be loaded (${e.code ?? e.name}): ${String(e.message).split('\n')[0]}`);
  }
}

// ── the runbook (plan R2b-12 section 6), copied, never computed ──────────────────────────────────────────────────────
const RI = 'test-layerzero/ReplaceIdentity.s.sol:ReplaceIdentity';
const RD = 'test-layerzero/RedeployDest.s.sol:RedeployDest';
const RS = 'test-layerzero/RedeploySource.s.sol:RedeploySource';
const CS = 'test-layerzero/CopySanctionsWrapper.s.sol:CopySanctionsWrapper';
const PV = 'test-layerzero/PoseVlei.s.sol:PoseVlei';
const WL = 'scripts/wiring/WireLZ.s.sol:WireLZ';
// [number, id, chain, script, sig, creates]
const RUNBOOK = [
  [1, 'identity-source', SEP, RI, 'run()', null],
  [2, 'identity-dest', ARB, RI, 'run()', null],
  [3, 'dest-wrap-sgd', ARB, RD, 'wrapper()', 'WRAP_SGD'],
  [4, 'dest-wrap-eur', ARB, RD, 'wrapper()', 'WRAP_EUR'],
  [5, 'dest-gate-sgd', ARB, RD, 'gate()', null],
  [6, 'dest-gate-eur', ARB, RD, 'gate()', null],
  [7, 'dest-adapter', ARB, RD, 'adapter()', 'RECV_ADAPTER_EUR'],
  [8, 'src-wrap', SEP, RS, 'wrapper()', 'WRAP_SRC'],
  [9, 'src-gate', SEP, RS, 'gate()', null],
  [10, 'src-adapter', SEP, RS, 'adapter()', 'SRC_ADAPTER_FX'],
  [11, 'src-receiver', SEP, RS, 'returnReceiver()', 'RETURN_RECEIVER'],
  [12, 'src-admit-receiver', SEP, RS, 'admit()', null],
  [13, 'src-sanctions', SEP, CS, 'run()', null],
  [14, 'src-mirror-gate', SEP, RS, 'mirrorGate()', 'BENEFICIARY_GATE'],
  [15, 'src-mirror-keys', SEP, RS, 'mirrorKeys()', null],
  [16, 'src-gate-on-adapter', SEP, RS, 'beneficiaryGate()', null],
  [17, 'wire-src', SEP, WL, 'run()', null],
  [18, 'wire-dest', ARB, WL, 'run()', null],
  [19, 'dest-composer', ARB, RD, 'composer()', 'COMPOSER_ARBITRUM_FX'],
  [20, 'dest-admit-composer', ARB, RD, 'admit()', null],
  [21, 'dest-sanctions', ARB, CS, 'run()', null],
  [22, 'dest-reserve', ARB, RD, 'reserve()', null],
  [23, 'src-bind', SEP, RS, 'bind()', null],
  [24, 'dest-vlei-deploy', ARB, PV, 'deployPolicy()', 'VLEI_POLICY_DST'],
  [25, 'dest-vlei-configure', ARB, PV, 'configurePolicy()', null],
  [26, 'src-vlei-deploy', SEP, PV, 'deployPolicy()', 'VLEI_POLICY_SRC'],
  [27, 'src-vlei-configure', SEP, PV, 'configurePolicy()', null],
  [28, 'handover-src', SEP, WL, 'handover()', null],
  [29, 'handover-dest', ARB, WL, 'handover()', null],
];
const CHECK_ROWS = [
  ['check-wire-old-src', SEP], ['check-wire-old-dest', ARB], ['check-wire-src', SEP], ['check-wire-dest', ARB],
  ['check-handover-src', SEP], ['check-handover-dest', ARB],
];
// the rows that read the discovery file (plan section 6: a D(...) source)
const DISCOVERY_ROWS = ['src-sanctions', 'src-mirror-keys', 'dest-sanctions', 'dest-vlei-configure', 'src-vlei-configure'];
// the files a script's functions read their variables through (RedeployBase.sol for the two Redeploy scripts)
const SOURCES_OF = {
  [RI]: ['test-layerzero/ReplaceIdentity.s.sol'],
  [RD]: ['test-layerzero/RedeployDest.s.sol', 'test-layerzero/RedeployBase.sol'],
  [RS]: ['test-layerzero/RedeploySource.s.sol', 'test-layerzero/RedeployBase.sol'],
  [CS]: ['test-layerzero/CopySanctionsWrapper.s.sol'],
  [PV]: ['test-layerzero/PoseVlei.s.sol'],
  [WL]: ['scripts/wiring/WireLZ.s.sol'],
};

// ── the fixture (test-layerzero/fixtures/step-table/) ───────────────────────────────────────────────────────────────
// pin.json: the committed predecessors (WRAP_SGD in lower case, as the committed pin holds EURX_SEPOLIA), every successor
// set to a CREATE address of the fictional signer S; private-tracker.json: the tracker as update-tracker-set leaves it
// after the ten CREATE steps (two older generations entries first); public-tracker.json: the live wiring block;
// discovery.json: redeploy-parity --discover's shape, addresses in lower case as its norm() writes them.
const FX = {
  pin: fixture('pin.json'),
  privateTracker: fixture('private-tracker.json'),
  publicTracker: fixture('public-tracker.json'),
  discovery: fixture('discovery.json'),
};
const P = { [SEP]: FX.pin.predecessor[SEP], [ARB]: FX.pin.predecessor[ARB] };
const N = { [SEP]: FX.pin.successor[SEP], [ARB]: FX.pin.successor[ARB] };
const sep = P[SEP], arb = P[ARB], nsep = N[SEP], narb = N[ARB];
// the fictional signer of every generations entry (an address, no key)
const S = '0xDB7099aB95C0eC9a75a25981E44b83A07DEa4BC9';
// EIP-55 forms of the values the fixture holds in lower case or that a test puts there, written out
const OLD_WRAP_SGD = '0xd8b0f8795141a0B2736BeF452726A39d55638f40';
const PAYER = '0x1ac908b3159F972e17d238018686aBaE311BF543';
const BENEFICIARY = '0xBd64AedC8704a9ab7cfa9c61772021a0e0bef4b6';
const VERIFIER_SEP = '0x1009f06E2bec1c497e1BFc10B9AD814670da34e8';
const VERIFIER_ARB_ONE = '0x3a345992395512b5d43BF4F1CbbEe225F3163032';
const VERIFIER_ARB_TWO = '0xB1cdD4Da22D9e2a4231691Ed015B60de5A2424b8';
const MIRROR_ONE = '0x1ee904b6a2ED7ba152113e49298d98e71717ca0C';
const MIRROR_TWO = '0x486a97711A15844d93bF639c9d0F3D79Fd8e2490';
const ORG_ONE = '0x1ee468e17f5d2455789e795fadd79233b34bccbb02518db3992e908933e223b8';
const ORG_TWO = '0x0fb76afc7b9d27a57b49e26e7fc740ca50d49d07534d09d0b93851e61d13572f';
// the second required DVN of each side, the one not named "LayerZero Labs" (deployments/fx-corridor.json wiring)
const DVN_SOURCE = '0x843139c725c2FB9814dE6A12fB890D8dBf3e1698';
const DVN_DESTINATION = '0xc6cec4e6b8F3DC87E676D06A24864081311EDa15';
// the test Safe (scripts/wiring/README.md), the old adapters' owner the runner reads
const SAFE = '0x1C3467fa81202766C949433b1131f2f3eA41B8B7';
const READS = [
  { chain: SEP, to: sep.SRC_ADAPTER_FX, getter: 'owner()', value: lc(SAFE) },
  { chain: ARB, to: arb.RECV_ADAPTER_EUR, getter: 'owner()', value: lc(SAFE) },
];

/** A keyed row's context; `edit` changes copies only. */
function ctxOf(edit) {
  const ctx = {
    pin: clone(FX.pin), privateTracker: clone(FX.privateTracker), publicTracker: clone(FX.publicTracker),
    discovery: clone(FX.discovery), reads: clone(READS), signer: S,
    address: (a) => getAddress(a), createAddress: (from, nonce) => getCreateAddress({ from, nonce }),
  };
  if (edit) edit(ctx);
  return ctx;
}
/** A check row's context: no key, so no signer. */
function keylessCtx(edit) {
  const ctx = ctxOf(edit);
  delete ctx.signer;
  return ctx;
}
const isCheck = (row) => String(row.id).startsWith('check-');
const ctxFor = (row, edit) => (isCheck(row) ? keylessCtx(edit) : ctxOf(edit));
const rowOf = (T, id) => {
  const row = [...T.ROWS, ...T.CHECKS].find((r) => r.id === id);
  assert.ok(row, `the table has no row ${id}`);
  return row;
};
const envOf = async (T, row, ctx) => ({ ...(await T.resolveEnv(row, ctx ?? ctxFor(row))) });
// the lists the module returns, whatever iterable it answers with
const usedOf = async (T, row, ctx) => [...(await T.successorsUsed(row, ctx))];
const checksOfRow = async (T, row, ctx) => [...(await T.checksOf(row, ctx))];

async function refusalOf(fn) {
  try { await fn(); } catch (e) { return e; }
  return null;
}
/** fn must throw a TableRefusal of `component` whose reason matches each pattern and shows none of `hidden`. */
async function assertRefused(T, fn, component, patterns = [], hidden = []) {
  const e = await refusalOf(fn);
  assert.ok(e, `accepted; a refusal (${component}) was expected`);
  assert.ok(e instanceof T.TableRefusal, `not a TableRefusal: ${e?.stack ?? e}`);
  assert.equal(e.component, component, `the component of the refusal (its reason: ${e.reason})`);
  assert.equal(typeof e.reason, 'string', 'a refusal carries its reason');
  for (const p of patterns) assert.match(e.reason, p);
  for (const h of hidden) assert.ok(!lc(e.reason).includes(lc(h)), `the reason shows the refused value: ${e.reason}`);
}

// ── the golden environments (plan section 6, from the fixture) ──────────────────────────────────────────────────────
const GAS = { ENFORCED_LZRECEIVE_GAS: '500000', ENFORCED_COMPOSE_GAS: '4500000' };
const GOLDEN = {
  'identity-source': { SIGNER: S, ACCOUNT: PAYER, IDENTITY_REGISTRY: sep.IDS_SRC, KYB_REGISTRY: sep.CREDS_SRC },
  'identity-dest': { SIGNER: S, ACCOUNT: BENEFICIARY, IDENTITY_REGISTRY: arb.IDS_DST, KYB_REGISTRY: arb.CREDS_DST },
  'dest-wrap-sgd': { SIGNER: S, MODEL_WRAP: OLD_WRAP_SGD, POSE_NAME: 'WRAP_SGD' },
  'dest-wrap-eur': { SIGNER: S, MODEL_WRAP: arb.WRAP_EUR, POSE_NAME: 'WRAP_EUR' },
  'dest-gate-sgd': { SIGNER: S, MODEL_WRAP: OLD_WRAP_SGD, NEW_WRAP: narb.WRAP_SGD, COUNT: '3' },
  'dest-gate-eur': { SIGNER: S, MODEL_WRAP: arb.WRAP_EUR, NEW_WRAP: narb.WRAP_EUR, COUNT: '3' },
  'dest-adapter': { SIGNER: S, MODEL_ADAPTER: arb.RECV_ADAPTER_EUR, NEW_WRAP: narb.WRAP_EUR, POSE_NAME: 'RECV_ADAPTER_EUR' },
  'src-wrap': { SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, POSE_NAME: 'WRAP_SRC' },
  'src-gate': { SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, NEW_WRAP: nsep.WRAP_SRC, COUNT: '3' },
  'src-adapter': { SIGNER: S, MODEL_ADAPTER: sep.SRC_ADAPTER_FX, NEW_WRAP: nsep.WRAP_SRC, POSE_NAME: 'SRC_ADAPTER_FX' },
  'src-receiver': {
    SIGNER: S, MODEL_RETURN_RECEIVER: sep.RETURN_RECEIVER, NEW_ADAPTER: nsep.SRC_ADAPTER_FX, NEW_WRAP: nsep.WRAP_SRC,
    POSE_NAME: 'RETURN_RECEIVER',
  },
  'src-admit-receiver': { SIGNER: S, ADAPTER: nsep.SRC_ADAPTER_FX, COMPOSER: nsep.RETURN_RECEIVER },
  'src-sanctions': {
    SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, NEW_WRAP: nsep.WRAP_SRC,
    CONDUITS: `${sep.SRC_ADAPTER_FX}:${nsep.SRC_ADAPTER_FX},${sep.RETURN_RECEIVER}:${nsep.RETURN_RECEIVER}`,
  },
  'src-mirror-gate': {
    SIGNER: S, MODEL_BENEFICIARY_GATE: sep.BENEFICIARY_GATE, NEW_WRAP_SGD: narb.WRAP_SGD, POSE_NAME: 'BENEFICIARY_GATE',
  },
  'src-mirror-keys': {
    SIGNER: S, MODEL_BENEFICIARY_GATE: sep.BENEFICIARY_GATE, NEW_BENEFICIARY_GATE: nsep.BENEFICIARY_GATE,
    KEYS: `${ORG_ONE}:${MIRROR_ONE},${ORG_TWO}:${MIRROR_TWO}`, THRESHOLDS: `${ORG_ONE}:2`,
  },
  'src-gate-on-adapter': {
    SIGNER: S, NEW_ADAPTER: nsep.SRC_ADAPTER_FX, NEW_BENEFICIARY_GATE: nsep.BENEFICIARY_GATE, NEW_WRAP_SGD: narb.WRAP_SGD,
  },
  'wire-src': {
    SIGNER: S, LOCAL_ADAPTER: nsep.SRC_ADAPTER_FX, REMOTE_ADAPTER: narb.RECV_ADAPTER_EUR, EXTRA_REQUIRED_DVN: DVN_SOURCE, ...GAS,
  },
  'wire-dest': {
    SIGNER: S, LOCAL_ADAPTER: narb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: nsep.SRC_ADAPTER_FX, EXTRA_REQUIRED_DVN: DVN_DESTINATION,
    ...GAS,
  },
  'dest-composer': {
    SIGNER: S, MODEL_COMPOSER: arb.COMPOSER_ARBITRUM_FX, MODEL_RECV: arb.RECV_ADAPTER_EUR, NEW_ADAPTER: narb.RECV_ADAPTER_EUR,
    NEW_WRAP_EUR: narb.WRAP_EUR, NEW_WRAP_SGD: narb.WRAP_SGD, NEW_RETURN_RECEIVER: nsep.RETURN_RECEIVER,
    POSE_NAME: 'COMPOSER_ARBITRUM_FX',
  },
  'dest-admit-composer': { SIGNER: S, ADAPTER: narb.RECV_ADAPTER_EUR, COMPOSER: narb.COMPOSER_ARBITRUM_FX },
  'dest-sanctions': {
    SIGNER: S, MODEL_WRAP: OLD_WRAP_SGD, NEW_WRAP: narb.WRAP_SGD,
    CONDUITS: `${arb.COMPOSER_ARBITRUM_FX}:${narb.COMPOSER_ARBITRUM_FX}`,
  },
  'dest-reserve': { SIGNER: S, MODEL_ADAPTER: arb.RECV_ADAPTER_EUR, NEW_ADAPTER: narb.RECV_ADAPTER_EUR },
  'src-bind': {
    SIGNER: S, MODEL_RETURN_RECEIVER: sep.RETURN_RECEIVER, NEW_RETURN_RECEIVER: nsep.RETURN_RECEIVER,
    NEW_ADAPTER: nsep.SRC_ADAPTER_FX, NEW_WRAP: nsep.WRAP_SRC, NEW_COMPOSER: narb.COMPOSER_ARBITRUM_FX,
  },
  'dest-vlei-deploy': { SIGNER: S, MODEL_WRAP: OLD_WRAP_SGD, MODEL_POLICY: arb.VLEI_POLICY_DST, NEW_WRAP: narb.WRAP_SGD },
  'dest-vlei-configure': {
    SIGNER: S, MODEL_WRAP: OLD_WRAP_SGD, MODEL_POLICY: arb.VLEI_POLICY_DST, NEW_WRAP: narb.WRAP_SGD,
    NEW_POLICY: narb.VLEI_POLICY_DST, VERIFIERS: `${VERIFIER_ARB_ONE},${VERIFIER_ARB_TWO}`, CONDUITS: '',
  },
  'src-vlei-deploy': { SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, MODEL_POLICY: sep.VLEI_POLICY_SRC, NEW_WRAP: nsep.WRAP_SRC },
  'src-vlei-configure': {
    SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, MODEL_POLICY: sep.VLEI_POLICY_SRC, NEW_WRAP: nsep.WRAP_SRC,
    NEW_POLICY: nsep.VLEI_POLICY_SRC, VERIFIERS: VERIFIER_SEP, CONDUITS: `${sep.RETURN_RECEIVER}:${nsep.RETURN_RECEIVER}`,
  },
  'handover-src': {
    SIGNER: S, LOCAL_ADAPTER: nsep.SRC_ADAPTER_FX, REMOTE_ADAPTER: narb.RECV_ADAPTER_EUR, EXTRA_REQUIRED_DVN: DVN_SOURCE,
    NEW_OWNER: SAFE, HANDOVER_CONFIRM: SAFE,
  },
  'handover-dest': {
    SIGNER: S, LOCAL_ADAPTER: narb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: nsep.SRC_ADAPTER_FX, EXTRA_REQUIRED_DVN: DVN_DESTINATION,
    NEW_OWNER: SAFE, HANDOVER_CONFIRM: SAFE,
  },
  'check-wire-old-src': {
    LOCAL_ADAPTER: sep.SRC_ADAPTER_FX, REMOTE_ADAPTER: arb.RECV_ADAPTER_EUR, EXTRA_REQUIRED_DVN: DVN_SOURCE, ...GAS,
    RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'true',
  },
  'check-wire-old-dest': {
    LOCAL_ADAPTER: arb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: sep.SRC_ADAPTER_FX, EXTRA_REQUIRED_DVN: DVN_DESTINATION, ...GAS,
    RECEIVE_OPTIONAL_DVN_COUNT: '0', REQUIRE_CONTRACT_OWNER: 'true',
  },
  'check-wire-src': {
    LOCAL_ADAPTER: nsep.SRC_ADAPTER_FX, REMOTE_ADAPTER: narb.RECV_ADAPTER_EUR, EXTRA_REQUIRED_DVN: DVN_SOURCE, ...GAS,
    RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'false',
  },
  'check-wire-dest': {
    LOCAL_ADAPTER: narb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: nsep.SRC_ADAPTER_FX, EXTRA_REQUIRED_DVN: DVN_DESTINATION, ...GAS,
    RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'false',
  },
  'check-handover-src': {
    LOCAL_ADAPTER: nsep.SRC_ADAPTER_FX, REMOTE_ADAPTER: narb.RECV_ADAPTER_EUR, EXTRA_REQUIRED_DVN: DVN_SOURCE, ...GAS,
    RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'true',
  },
  'check-handover-dest': {
    LOCAL_ADAPTER: narb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: nsep.SRC_ADAPTER_FX, EXTRA_REQUIRED_DVN: DVN_DESTINATION, ...GAS,
    RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'true',
  },
};

// ── reading the scripts: the variable names their functions read ────────────────────────────────────────────────────

/** Solidity source without its comments (strings kept). */
function withoutComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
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

/** The functions with a body: name, parameter list, body, and the body's span. */
function functionsOf(code) {
  const out = [];
  const re = /\bfunction\s+(\w+)\s*\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(code))) {
    const open = code.indexOf('{', re.lastIndex);
    const semi = code.indexOf(';', re.lastIndex);
    if (open < 0 || (semi >= 0 && semi < open)) continue; // a declaration without a body
    let depth = 0;
    let k = open;
    for (; k < code.length; k++) {
      if (code[k] === '{') depth++;
      else if (code[k] === '}' && --depth === 0) break;
    }
    out.push({ name: m[1], params: m[2], body: code.slice(open, k + 1), start: m.index, end: k + 1 });
  }
  return out;
}

const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The names given as string literals to vm.env* or to a helper that hands its first (string) parameter to one. */
function envNames(code) {
  const fns = functionsOf(code);
  const helpers = new Set();
  for (let grew = true; grew;) {
    grew = false;
    const callee = ['vm\\.env\\w*', ...[...helpers].map(reEscape)].join('|');
    for (const f of fns) {
      if (helpers.has(f.name)) continue;
      const p = /^\s*string\s+(?:memory|calldata)\s+(\w+)/.exec(f.params);
      if (p && new RegExp(`(?:^|[^\\w.])(?:${callee})\\s*\\(\\s*${p[1]}\\b`).test(f.body)) {
        helpers.add(f.name);
        grew = true;
      }
    }
  }
  const callee = ['vm\\.env\\w*', ...[...helpers].map(reEscape)].join('|');
  const names = new Set();
  for (const m of code.matchAll(new RegExp(`(?:^|[^\\w.])(?:${callee})\\s*\\(\\s*"([A-Z][A-Z0-9_]*)"`, 'g'))) names.add(m[1]);
  return names;
}

/** The code a script's rows can reach: its files, comments out; PoseVlei without poser() and retirer(), the two older
 *  functions no row runs (PoseVlei.s.sol:82-125). */
function rowCodeOf(script) {
  let code = SOURCES_OF[script].map((rel) => withoutComments(read(rel))).join('\n');
  if (script === PV) {
    const old = functionsOf(code).filter((f) => f.name === 'poser' || f.name === 'retirer').sort((a, b) => b.start - a.start);
    assert.equal(old.length, 2, 'PoseVlei.s.sol: poser() and retirer() are found');
    for (const f of old) code = code.slice(0, f.start) + code.slice(f.end);
  }
  return code;
}

// ── forge ───────────────────────────────────────────────────────────────────────────────────────────────────────────
function tool(name) {
  for (const d of [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.foundry', 'bin')]) {
    if (!d) continue;
    const p = join(d, name);
    try { accessSync(p, constants.X_OK); if (statSync(p).isFile()) return p; } catch { /* next folder */ }
  }
  return null;
}
function run(cmd, args, { cwd, env, timeout = 300000 }) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { cwd, env });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('error', (e) => { clearTimeout(timer); ok({ status: 127, out, err: err + e.message }); });
    p.on('close', (status) => { clearTimeout(timer); ok({ status, out, err }); });
  });
}
const tail = (s, n = 14) => String(s).trim().split('\n').slice(-n).join('\n');

// ── checks: one comparable form ─────────────────────────────────────────────────────────────────────────────────────
function normCheck(c) {
  const low = (v) => (typeof v === 'string' && ADDRESS.test(v) ? lc(v) : v);
  const o = { chain: Number(c?.chain), kind: c?.kind, to: low(c?.to) };
  if (c?.kind !== 'code' && c?.getter != null) o.getter = c.getter;
  if (c?.arg != null) o.arg = low(c.arg);
  if (c?.kind !== 'code' && c?.kind !== 'zero' && c?.expect != null) o.expect = low(c.expect);
  return JSON.stringify(o);
}
const has = (list, item) => list.includes(item);

// ── the tests ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T1: ROWS are the runbook\'s 29 rows in order (number, chain, script, function, what it creates); CHECKS are the six keyless rows', async () => {
  const T = await table();
  assert.ok(Array.isArray(T.ROWS) && Array.isArray(T.CHECKS), 'ROWS and CHECKS are lists');
  assert.deepEqual(
    T.ROWS.map((r) => [r.number, r.id, r.chain, r.script, r.sig, r.creates ?? null]),
    RUNBOOK,
    'ROWS: the runbook\'s rows, in its order',
  );
  assert.deepEqual(T.CHECKS.map((r) => r.id).sort(), CHECK_ROWS.map(([id]) => id).sort(), 'CHECKS: the six check rows');
  for (const [id, chain] of CHECK_ROWS) {
    const row = T.CHECKS.find((r) => r.id === id);
    assert.deepEqual([row.chain, row.script, row.sig, row.creates ?? null], [chain, WL, 'check()', null], `${id}: WireLZ check() on ${chain}`);
  }
  const ids = [...T.ROWS, ...T.CHECKS].map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'every id is unique');
  assert.deepEqual(T.ROWS.filter((r) => r.id.startsWith('check-')).map((r) => r.id), [], 'no keyed row id starts with check-');
  assert.ok(T.CHECKS.every((r) => r.id.startsWith('check-')), 'every check row id starts with check-');
});

test('T2: the CREATE rows equal update-tracker-set STEPS both ways; POSE_NAME only where the script reads it, equal to the created name', async () => {
  // what update-tracker-set reads for the two vLEI deploy rows: PoseVlei prints POSE VLEI_POLICY=, which STEPS expects
  assert.match(read('test-layerzero/PoseVlei.s.sol'), /console2\.log\(string\.concat\("POSE VLEI_POLICY=", vm\.toString\(address\(pol\)\)\)\)/,
    'PoseVlei.s.sol deployPolicy() prints POSE VLEI_POLICY=<address>');
  for (const id of ['dest-vlei-deploy', 'src-vlei-deploy']) assert.ok(STEPS[id]?.pose.includes('VLEI_POLICY'), `STEPS.${id}.pose holds VLEI_POLICY`);

  const T = await table();
  const creating = T.ROWS.filter((r) => r.creates);
  assert.deepEqual(creating.map((r) => r.id).sort(), Object.keys(STEPS).sort(), 'the CREATE rows are the steps of STEPS');
  for (const row of creating) {
    const s = STEPS[row.id];
    assert.equal(row.chain, s.chain, `${row.id}: chain`);
    assert.equal(row.creates, s.name, `${row.id}: the created name`);
    assert.equal(basename(row.script.split(':')[0]), s.script, `${row.id}: the script (STEPS locates the broadcast file by it)`);
    assert.equal(row.sig, `${s.fn}()`, `${row.id}: the function`);
    assert.deepEqual([...(row.control ?? [])], s.control, `${row.id}: the control getters`);
  }
  for (const [id, s] of Object.entries(STEPS)) {
    const row = T.ROWS.find((r) => r.id === id);
    assert.ok(row, `STEPS.${id} has no row`);
    assert.equal(row.creates, s.name, `${id}: the row creates what STEPS records`);
  }
  for (const row of T.ROWS) {
    const env = await envOf(T, row);
    const scriptReads = envNames(rowCodeOf(row.script)).has('POSE_NAME');
    if ('POSE_NAME' in env) {
      assert.ok(scriptReads, `${row.id} builds POSE_NAME, which ${row.script} does not read`);
      assert.ok(row.creates, `${row.id} builds POSE_NAME and creates nothing`);
      assert.equal(env.POSE_NAME, row.creates, `${row.id}: POSE_NAME is the created name`);
      assert.ok(STEPS[row.id].pose.includes(env.POSE_NAME), `${row.id}: POSE_NAME is a POSE name STEPS reads`);
    } else {
      assert.ok(!(row.creates && scriptReads), `${row.id} creates ${row.creates} with a script that reads POSE_NAME, and builds none`);
    }
  }
  for (const id of ['dest-vlei-deploy', 'src-vlei-deploy']) {
    assert.ok(!('POSE_NAME' in (await envOf(T, rowOf(T, id)))), `${id} builds no POSE_NAME (PoseVlei reads none)`);
  }
});

test('T3: every row\'s function is in its compiled script (forge inspect methodIdentifiers, profile lz); a missing forge or dependency fails', async () => {
  const forge = tool('forge');
  assert.ok(forge, 'forge is missing (neither on PATH nor in ~/.foundry/bin): install Foundry 1.8.5; this test never skips');
  const deps = JSON.parse(read('scripts/corridor-deps.json')).dependencies.map((d) => d.dest);
  const missing = [...deps, 'lib/forge-std'].filter((d) => { try { return readdirSync(join(ROOT, d)).length === 0; } catch { return true; } });
  assert.deepEqual(missing, [], `the lz build's dependencies are missing: ${missing.join(', ')} (node scripts/fetch-corridor-deps.mjs fetches the pinned ones; git submodule update --init lib/forge-std); this test never skips`);
  const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? homedir(), TMPDIR: tmpdir(), FOUNDRY_PROFILE: 'lz' };
  const methods = new Map();
  const inspect = async (script) => {
    if (!methods.has(script)) {
      const r = await run(forge, ['inspect', script, 'methodIdentifiers', '--json'], { cwd: ROOT, env });
      assert.equal(r.status, 0, `forge inspect ${script} methodIdentifiers (FOUNDRY_PROFILE=lz) failed:\n${tail(r.err || r.out)}`);
      methods.set(script, Object.keys(JSON.parse(r.out)));
    }
    return methods.get(script);
  };
  // the runbook's own table first: it names functions the compiled scripts have
  for (const [, id, , script, sig] of RUNBOOK) assert.ok((await inspect(script)).includes(sig), `runbook ${id}: ${script} has no ${sig}`);
  assert.ok((await inspect(WL)).includes('check()'), `${WL} has no check()`);
  const T = await table();
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    assert.ok((await inspect(row.script)).includes(row.sig), `${row.id}: ${row.script} has no ${row.sig} (it has ${(await inspect(row.script)).join(', ')})`);
  }
});

test('T4a: every name a row builds is a string literal its script hands vm.env* or an env helper', async () => {
  const T = await table();
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const names = envNames(rowCodeOf(row.script));
    for (const k of Object.keys(await envOf(T, row))) assert.ok(names.has(k), `${row.id} builds ${k}, which ${row.script} never reads`);
  }
});

test('T4b: every variable a script\'s redeploy functions read is built by some row of that script (ALLOW_EOA_OWNER and PoseVlei poser()/retirer() aside)', async () => {
  const T = await table();
  const built = new Map();
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    for (const k of Object.keys(await envOf(T, row))) built.set(row.script, (built.get(row.script) ?? new Set()).add(k));
  }
  for (const script of Object.keys(SOURCES_OF)) {
    const reads = [...envNames(rowCodeOf(script))].filter((n) => n !== 'ALLOW_EOA_OWNER');
    assert.ok(reads.length > 0, `${script}: no variable found (the reader of the script is broken)`);
    const orphans = reads.filter((n) => !built.get(script)?.has(n));
    assert.deepEqual(orphans, [], `${script} reads ${orphans.join(', ')}, which no row of it builds`);
  }
});

test('T4c-e: no row builds ALLOW_EOA_OWNER; REQUIRE_CONTRACT_OWNER is on every check row and no keyed row; SIGNER on every keyed row (S) and no check row', async () => {
  const T = await table();
  for (const row of T.ROWS) {
    const env = await envOf(T, row);
    assert.ok(!('ALLOW_EOA_OWNER' in env), `${row.id} builds ALLOW_EOA_OWNER`);
    assert.ok(!('REQUIRE_CONTRACT_OWNER' in env), `${row.id} builds REQUIRE_CONTRACT_OWNER, a check row's variable`);
    assert.equal(env.SIGNER, S, `${row.id}: SIGNER is the signer S`);
  }
  for (const row of T.CHECKS) {
    const env = await envOf(T, row);
    assert.ok(!('ALLOW_EOA_OWNER' in env), `${row.id} builds ALLOW_EOA_OWNER`);
    assert.ok('REQUIRE_CONTRACT_OWNER' in env, `${row.id} builds no REQUIRE_CONTRACT_OWNER`);
    assert.ok(!('SIGNER' in env), `${row.id} builds SIGNER: a check row has no key`);
  }
});

test('T4f: "PoseDurcie" appears in neither run-step.mjs nor run-step-table.mjs', async () => {
  assert.ok(!read('test-layerzero/run-step.mjs').includes('PoseDurcie'), 'test-layerzero/run-step.mjs names PoseDurcie');
  await table();
  assert.ok(!read(MODULE_REL).includes('PoseDurcie'), `${MODULE_REL} names PoseDurcie`);
});

test('T5a: MODEL_* come only from predecessors; NEW_* (NEW_OWNER aside) and the keyed rows\' ADAPTER, COMPOSER, LOCAL_ADAPTER, REMOTE_ADAPTER only from successors', async () => {
  const T = await table();
  const preds = new Set([SEP, ARB].flatMap((c) => Object.values(P[c]).map(lc)));
  const succs = new Set([SEP, ARB].flatMap((c) => Object.values(N[c]).map(lc)));
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    for (const [k, v] of Object.entries(await envOf(T, row))) {
      if (k.startsWith('MODEL_')) {
        assert.ok(preds.has(lc(v)) && !succs.has(lc(v)), `${row.id}: ${k} is not a predecessor of the pin`);
        assert.equal(v, getAddress(v), `${row.id}: ${k} is not in EIP-55 form`);
      }
      if ((k.startsWith('NEW_') && k !== 'NEW_OWNER') || (!isCheck(row) && ['ADAPTER', 'COMPOSER', 'LOCAL_ADAPTER', 'REMOTE_ADAPTER'].includes(k))) {
        assert.ok(succs.has(lc(v)), `${row.id}: ${k} is not a successor of the pin`);
        assert.equal(v, getAddress(v), `${row.id}: ${k} is not in EIP-55 form`);
      }
    }
  }
});

test('T5b: NEW_OWNER and HANDOVER_CONFIRM come from the one chain read, P(adapter).owner() on the step chain, on the handover rows only', async () => {
  const T = await table();
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const env = await envOf(T, row);
    if (row.id === 'handover-src' || row.id === 'handover-dest') {
      assert.equal(env.NEW_OWNER, SAFE, `${row.id}: NEW_OWNER is the owner the runner read, in EIP-55 form`);
      assert.equal(env.HANDOVER_CONFIRM, env.NEW_OWNER, `${row.id}: HANDOVER_CONFIRM repeats NEW_OWNER`);
    } else {
      assert.ok(!('NEW_OWNER' in env) && !('HANDOVER_CONFIRM' in env), `${row.id} builds NEW_OWNER or HANDOVER_CONFIRM`);
    }
  }
  const src = rowOf(T, 'handover-src');
  const dest = rowOf(T, 'handover-dest');
  // no read: nothing to take NEW_OWNER from
  for (const row of [src, dest]) {
    const e = await refusalOf(() => T.resolveEnv(row, ctxOf((c) => { c.reads = []; })));
    assert.ok(e instanceof T.TableRefusal, `${row.id}: resolved without the owner read (${e?.stack ?? 'accepted'})`);
  }
  // only the other chain's read
  let e = await refusalOf(() => T.resolveEnv(src, ctxOf((c) => { c.reads = c.reads.filter((r) => r.chain === ARB); })));
  assert.ok(e instanceof T.TableRefusal, `handover-src: resolved from the Arbitrum read (${e?.stack ?? 'accepted'})`);
  e = await refusalOf(() => T.resolveEnv(dest, ctxOf((c) => { c.reads = c.reads.filter((r) => r.chain === SEP); })));
  assert.ok(e instanceof T.TableRefusal, `handover-dest: resolved from the Sepolia read (${e?.stack ?? 'accepted'})`);
  // a read of another contract (the new adapter) is not the predecessor's owner
  e = await refusalOf(() => T.resolveEnv(src, ctxOf((c) => {
    c.reads = [{ chain: SEP, to: nsep.SRC_ADAPTER_FX, getter: 'owner()', value: lc(SAFE) }, c.reads[1]];
  })));
  assert.ok(e instanceof T.TableRefusal, `handover-src: resolved from the owner() of another contract (${e?.stack ?? 'accepted'})`);
});

test('T5c: COUNT is the literal 3 on the three gate rows and nowhere else', async () => {
  const T = await table();
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const env = await envOf(T, row);
    if (['dest-gate-sgd', 'dest-gate-eur', 'src-gate'].includes(row.id)) assert.equal(env.COUNT, '3', `${row.id}: COUNT`);
    else assert.ok(!('COUNT' in env), `${row.id} builds COUNT`);
  }
});

test('T5d: ACCOUNT is the private tracker\'s parties.adresses.payeur on Sepolia and .beneficiaire on Arbitrum, in EIP-55 form', async () => {
  const T = await table();
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const env = await envOf(T, row);
    if (!['identity-source', 'identity-dest'].includes(row.id)) assert.ok(!('ACCOUNT' in env), `${row.id} builds ACCOUNT`);
  }
  const edited = ctxOf((c) => { c.privateTracker.parties.adresses.payeur = lc(VERIFIER_SEP); });
  assert.equal((await envOf(T, rowOf(T, 'identity-source'), edited)).ACCOUNT, VERIFIER_SEP, 'identity-source follows .payeur');
  assert.equal((await envOf(T, rowOf(T, 'identity-dest'), edited)).ACCOUNT, BENEFICIARY, 'identity-dest does not read .payeur');
  const edited2 = ctxOf((c) => { c.privateTracker.parties.adresses.beneficiaire = MIRROR_TWO; });
  assert.equal((await envOf(T, rowOf(T, 'identity-dest'), edited2)).ACCOUNT, MIRROR_TWO, 'identity-dest follows .beneficiaire');
  assert.equal((await envOf(T, rowOf(T, 'identity-source'), edited2)).ACCOUNT, PAYER, 'identity-source does not read .beneficiaire');
});

test('T5e: CONDUITS, VERIFIERS, KEYS and THRESHOLDS come only from the discovery file; THRESHOLDS may be empty', async () => {
  const T = await table();
  const where = { CONDUITS: ['src-sanctions', 'dest-sanctions', 'dest-vlei-configure', 'src-vlei-configure'],
    VERIFIERS: ['dest-vlei-configure', 'src-vlei-configure'], KEYS: ['src-mirror-keys'], THRESHOLDS: ['src-mirror-keys'] };
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const env = await envOf(T, row);
    for (const [k, ids] of Object.entries(where)) assert.equal(k in env, ids.includes(row.id), `${row.id}: ${k} ${k in env ? 'built' : 'not built'}`);
  }
  const keys = rowOf(T, 'src-mirror-keys');
  const noThreshold = await envOf(T, keys, ctxOf((c) => { c.discovery.chains[SEP].mirror_gates[0].thresholds = []; }));
  assert.equal(noThreshold.THRESHOLDS, '', 'no threshold discovered: THRESHOLDS is set and empty');
  assert.equal(noThreshold.KEYS, GOLDEN['src-mirror-keys'].KEYS, 'KEYS unchanged');
  const moreVerifiers = await envOf(T, rowOf(T, 'src-vlei-configure'), ctxOf((c) => {
    c.discovery.chains[SEP].vlei_verifiers[0].verifiers.push(lc(MIRROR_TWO));
  }));
  assert.equal(moreVerifiers.VERIFIERS, `${VERIFIER_SEP},${MIRROR_TWO}`, 'VERIFIERS follows the discovery file, in its order');
  const otherKey = await envOf(T, keys, ctxOf((c) => { c.discovery.chains[SEP].mirror_gates[0].keys[1].key = lc(VERIFIER_SEP); }));
  assert.equal(otherKey.KEYS, `${ORG_ONE}:${MIRROR_ONE},${ORG_TWO}:${VERIFIER_SEP}`, 'KEYS follows the discovery file');
});

test('T5f: EXTRA_REQUIRED_DVN is the public tracker\'s one required DVN of the row\'s side not named LayerZero Labs; RECEIVE_OPTIONAL_DVN_COUNT follows it on the old pair only', async () => {
  const T = await table();
  const sepRows = ['wire-src', 'handover-src', 'check-wire-old-src', 'check-wire-src', 'check-handover-src'];
  const arbRows = ['wire-dest', 'handover-dest', 'check-wire-old-dest', 'check-wire-dest', 'check-handover-dest'];
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const env = await envOf(T, row);
    assert.equal('EXTRA_REQUIRED_DVN' in env, [...sepRows, ...arbRows].includes(row.id), `${row.id}: EXTRA_REQUIRED_DVN`);
  }
  // the Horizen entry of the source side replaced: the Sepolia rows follow, the Arbitrum rows do not
  const edit = (c) => { c.publicTracker.wiring.source.requiredDVNs[0] = lc(VERIFIER_SEP); };
  for (const id of sepRows) assert.equal((await envOf(T, rowOf(T, id), ctxFor({ id }, edit))).EXTRA_REQUIRED_DVN, VERIFIER_SEP, `${id} follows wiring.source`);
  for (const id of arbRows) assert.equal((await envOf(T, rowOf(T, id), ctxFor({ id }, edit))).EXTRA_REQUIRED_DVN, DVN_DESTINATION, `${id} reads wiring.destination`);
  // the receive count of the old source pair, absent today (255), followed when the tracker records one
  const count0 = (c) => { c.publicTracker.wiring.source.receiveOptionalDVNCount = 0; };
  assert.equal((await envOf(T, rowOf(T, 'check-wire-old-src'), keylessCtx(count0))).RECEIVE_OPTIONAL_DVN_COUNT, '0', 'check-wire-old-src follows wiring.source.receiveOptionalDVNCount');
  assert.equal((await envOf(T, rowOf(T, 'check-wire-src'), keylessCtx(count0))).RECEIVE_OPTIONAL_DVN_COUNT, '255', 'check-wire-src: the new pair is 255 whatever the tracker says');
});

/** The gas amounts in a type-3 options string: executor (worker 1) lzReceive (type 1) and lzCompose (type 3). */
function decodeOptions(hex) {
  const b = Buffer.from(hex.slice(2), 'hex');
  const out = { lzReceive: [], compose: [] };
  if (b.length === 0) return out;
  assert.equal(b.readUInt16BE(0), 3, `options ${hex}: type 3 expected`);
  for (let i = 2; i < b.length;) {
    const worker = b[i];
    const size = b.readUInt16BE(i + 1);
    const type = b[i + 3];
    const data = b.subarray(i + 4, i + 3 + size);
    assert.equal(worker, 1, `options ${hex}: an executor option expected`);
    if (type === 1) out.lzReceive.push(BigInt(`0x${data.subarray(0, 16).toString('hex')}`).toString());
    if (type === 3) out.compose.push(BigInt(`0x${data.subarray(2, 18).toString('hex')}`).toString());
    i += 3 + size;
  }
  return out;
}

test('T5g: the gas literals equal the amounts decoded from the public tracker\'s enforced options (500000 lzReceive, 4500000 compose), on the wire and check rows only', async () => {
  const live = JSON.parse(read('deployments/fx-corridor.json')).wiring;
  const decoded = ['source', 'destination'].flatMap((s) => Object.values(live[s].enforcedOptions).map(decodeOptions));
  const receive = [...new Set(decoded.flatMap((d) => d.lzReceive))];
  const compose = [...new Set(decoded.flatMap((d) => d.compose))];
  assert.deepEqual([receive, compose], [['500000'], ['4500000']], 'the live enforced options carry one lzReceive and one compose amount');
  assert.deepEqual(FX.publicTracker.wiring.source.enforcedOptions, live.source.enforcedOptions, 'the fixture copies the live options');
  const T = await table();
  const gasRows = ['wire-src', 'wire-dest', ...CHECK_ROWS.map(([id]) => id)];
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const env = await envOf(T, row);
    if (gasRows.includes(row.id)) {
      assert.equal(env.ENFORCED_LZRECEIVE_GAS, receive[0], `${row.id}: ENFORCED_LZRECEIVE_GAS`);
      assert.equal(env.ENFORCED_COMPOSE_GAS, compose[0], `${row.id}: ENFORCED_COMPOSE_GAS`);
    } else {
      assert.ok(!('ENFORCED_LZRECEIVE_GAS' in env) && !('ENFORCED_COMPOSE_GAS' in env), `${row.id} builds a gas amount`);
    }
  }
});

test('T5h: no probe or check reads a VLEI_POLICY_* predecessor', async () => {
  const T = await table();
  const banned = new Set([lc(sep.VLEI_POLICY_SRC), lc(arb.VLEI_POLICY_DST)]);
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    for (const c of await checksOfRow(T, row, ctxFor(row))) {
      assert.ok(!banned.has(lc(c.to)), `${row.id} reads ${c.getter ?? 'the code'} of a VLEI_POLICY predecessor (another account's)`);
    }
  }
});

test('T6: every successor a row uses (its discovery mappings included) is created by an earlier row; handover last; dest-wrap-eur after dest-wrap-sgd; vlei-configure after its sanctions row', async () => {
  const T = await table();
  const ctx = ctxOf();
  for (const [i, row] of T.ROWS.entries()) {
    for (const u of await usedOf(T, row, ctx)) {
      const j = T.ROWS.findIndex((r) => r.creates === u.name && r.chain === Number(u.chain));
      assert.ok(j >= 0, `${row.id} uses ${u.chain} ${u.name}, which no row creates`);
      assert.ok(j < i, `${row.id} (${row.number}) uses ${u.name}, created later by ${T.ROWS[j].id} (${T.ROWS[j].number})`);
    }
  }
  const ids = T.ROWS.map((r) => r.id);
  assert.deepEqual(ids.slice(-2), ['handover-src', 'handover-dest'], 'the handover rows come last');
  assert.ok(ids.indexOf('dest-wrap-eur') > ids.indexOf('dest-wrap-sgd'), 'dest-wrap-eur after dest-wrap-sgd');
  assert.ok(ids.indexOf('dest-vlei-configure') > ids.indexOf('dest-sanctions'), 'dest-vlei-configure after dest-sanctions');
  assert.ok(ids.indexOf('src-vlei-configure') > ids.indexOf('src-sanctions'), 'src-vlei-configure after src-sanctions');
});

test('T6: successorsUsed covers the successors in the environment, the conduit mappings and the checks, and names pin successors only', async () => {
  const T = await table();
  const byAddress = new Map([SEP, ARB].flatMap((c) => Object.entries(N[c]).map(([name, a]) => [lc(a), `${c} ${name}`])));
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const ctx = ctxFor(row);
    const list = await usedOf(T, row, ctx);
    for (const u of list) assert.ok(Object.hasOwn(N[Number(u.chain)] ?? {}, u.name), `${row.id}: ${u.chain} ${u.name} is not a successor of the pin`);
    const used = list.map((u) => `${Number(u.chain)} ${u.name}`);
    const text = JSON.stringify([await envOf(T, row, ctx), await checksOfRow(T, row, ctx)]);
    for (const a of text.match(/0x[0-9a-fA-F]{40}/g) ?? []) {
      if (byAddress.has(lc(a))) assert.ok(used.includes(byAddress.get(lc(a))), `${row.id} uses ${byAddress.get(lc(a))} and successorsUsed omits it`);
    }
  }
  const must = {
    'src-sanctions': [`${SEP} SRC_ADAPTER_FX`, `${SEP} RETURN_RECEIVER`, `${SEP} WRAP_SRC`],
    'src-vlei-configure': [`${SEP} RETURN_RECEIVER`, `${SEP} WRAP_SRC`, `${SEP} VLEI_POLICY_SRC`],
    'dest-sanctions': [`${ARB} COMPOSER_ARBITRUM_FX`, `${ARB} WRAP_SGD`],
    'dest-composer': [`${SEP} RETURN_RECEIVER`, `${SEP} SRC_ADAPTER_FX`, `${SEP} WRAP_SRC`, `${ARB} RECV_ADAPTER_EUR`, `${ARB} WRAP_EUR`, `${ARB} WRAP_SGD`],
    'src-bind': [`${ARB} COMPOSER_ARBITRUM_FX`, `${ARB} RECV_ADAPTER_EUR`, `${ARB} WRAP_SGD`, `${ARB} WRAP_EUR`, `${SEP} BENEFICIARY_GATE`,
      `${SEP} RETURN_RECEIVER`, `${SEP} SRC_ADAPTER_FX`, `${SEP} WRAP_SRC`],
  };
  for (const [id, list] of Object.entries(must)) {
    const used = (await usedOf(T, rowOf(T, id), ctxOf())).map((u) => `${Number(u.chain)} ${u.name}`);
    for (const u of list) assert.ok(used.includes(u), `${id}: successorsUsed omits ${u}`);
  }
});

test('chainsRead (section 7 E1, P4, C4, X2 to X4): the step chain, the chain of every successor and check, both chains for a CREATE row and a handover row', async () => {
  const T = await table();
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    const ctx = ctxFor(row);
    const chains = [...(await T.chainsRead(row))].map(Number);
    assert.ok(chains.every((c) => c === SEP || c === ARB), `${row.id}: chains ${chains}`);
    assert.equal(new Set(chains).size, chains.length, `${row.id}: a chain twice`);
    assert.ok(chains.includes(row.chain), `${row.id}: the step chain is not read`);
    for (const u of await usedOf(T, row, ctx)) assert.ok(chains.includes(Number(u.chain)), `${row.id} uses ${u.name} on ${u.chain} (P4, P5) and does not read that chain`);
    for (const c of await checksOfRow(T, row, ctx)) assert.ok(chains.includes(Number(c.chain)), `${row.id} checks on ${c.chain} and does not read that chain`);
    if (row.creates || row.id.startsWith('handover-')) assert.deepEqual([...chains].sort(), [ARB, SEP].sort(), `${row.id} reads both chains (C4: no code at the predicted address on the other chain; X4: the other chain's owner)`);
  }
});

test('T7: the checks are resolved checks; src-bind\'s are exactly X3 beside its section 6 probes; dest-composer\'s include X2', async () => {
  const T = await table();
  for (const row of [...T.ROWS, ...T.CHECKS]) {
    for (const c of await checksOfRow(T, row, ctxFor(row))) {
      assert.ok([SEP, ARB].includes(Number(c.chain)), `${row.id}: check chain ${c.chain}`);
      assert.ok(['code', 'address', 'zero', 'bool', 'bytes32'].includes(c.kind), `${row.id}: check kind ${c.kind}`);
      assert.match(String(c.to), ADDRESS, `${row.id}: a check names its target by address`);
      if (c.kind !== 'code') assert.match(String(c.getter), /^[a-zA-Z_]\w*\([\w,]*\)$/, `${row.id}: a getter by its full signature`);
    }
  }
  const composerNew = narb.COMPOSER_ARBITRUM_FX;
  const X3 = [
    { chain: ARB, kind: 'code', to: composerNew },
    { chain: ARB, kind: 'address', to: composerNew, getter: 'returnReceiver()', expect: nsep.RETURN_RECEIVER },
    { chain: ARB, kind: 'address', to: composerNew, getter: 'adapter()', expect: narb.RECV_ADAPTER_EUR },
    { chain: ARB, kind: 'bool', to: narb.RECV_ADAPTER_EUR, getter: 'composers(address)', arg: composerNew, expect: true },
    { chain: ARB, kind: 'address', to: composerNew, getter: 'wrapperSgd()', expect: narb.WRAP_SGD },
    { chain: ARB, kind: 'address', to: composerNew, getter: 'wrapperEur()', expect: narb.WRAP_EUR },
    { chain: ARB, kind: 'address', to: composerNew, getter: 'operator()', expect: S },
    { chain: ARB, kind: 'address', to: composerNew, getter: 'complianceAdmin()', expect: S },
    { chain: SEP, kind: 'address', to: nsep.BENEFICIARY_GATE, getter: 'arrivalWrapper()', expect: narb.WRAP_SGD },
    { chain: SEP, kind: 'zero', to: nsep.RETURN_RECEIVER, getter: 'trustedComposer()' },
  ].map(normCheck);
  const probes = [
    { chain: SEP, kind: 'address', to: nsep.RETURN_RECEIVER, getter: 'owner()', expect: S },
    { chain: SEP, kind: 'address', to: sep.RETURN_RECEIVER, getter: 'owner()', expect: S },
  ].map(normCheck);
  const bind = (await checksOfRow(T, rowOf(T, 'src-bind'), ctxOf())).map(normCheck);
  for (const x of X3) assert.ok(has(bind, x), `src-bind does not check ${x}`);
  for (const g of bind) assert.ok(has(X3, g) || has(probes, g), `src-bind checks ${g}, outside X3 and its probes`);

  const X2 = [
    { chain: SEP, kind: 'zero', to: nsep.RETURN_RECEIVER, getter: 'trustedComposer()' },
    { chain: SEP, kind: 'address', to: nsep.RETURN_RECEIVER, getter: 'adapter()', expect: nsep.SRC_ADAPTER_FX },
    { chain: SEP, kind: 'address', to: nsep.RETURN_RECEIVER, getter: 'wrapper()', expect: nsep.WRAP_SRC },
  ].map(normCheck);
  const composer = (await checksOfRow(T, rowOf(T, 'dest-composer'), ctxOf())).map(normCheck);
  for (const x of X2) assert.ok(has(composer, x), `dest-composer does not check ${x}`);
});

test('T8: the fixture is redeploy-parity\'s discovery shape and update-tracker-set\'s records, and the table accepts it', async () => {
  const parity = read('scripts/demo/redeploy-parity.mjs');
  const record = /writeRecord\(o\.out,\s*\{\s*record:\s*'([^']+)'/.exec(parity);
  assert.ok(record, 'scripts/demo/redeploy-parity.mjs: the discovery record string is found');
  assert.equal(FX.discovery.record, record[1], 'the fixture carries redeploy-parity\'s record string');
  assert.equal(FX.discovery.generation, FX.pin.generation, 'the discovery fixture is of the pin\'s generation');
  const perChain = /const c = \{ ([a-z_]+): \[\], ([a-z_]+): \[\], ([a-z_]+): \[\], ([a-z_]+): \[\], ([a-z_]+): \[\] \};/.exec(parity);
  assert.ok(perChain, 'scripts/demo/redeploy-parity.mjs: the per-chain lists are found');
  for (const c of [SEP, ARB]) assert.deepEqual(Object.keys(FX.discovery.chains[c]).sort(), perChain.slice(1).sort(), `the fixture's lists of chain ${c}`);
  for (const [c, { side, names }] of Object.entries(PINNED)) {
    for (const name of Object.keys(N[c])) {
      const entries = FX.privateTracker.generations.filter((g) => g.generation === 'neutral-tag' && Number(g.chainId) === Number(c) && Object.keys(g.successor ?? {}).includes(`${side}.${names[name]}`));
      assert.equal(entries.length, 1, `the fixture records ${name} once, under ${side}.${names[name]}`);
      const [g] = entries;
      assert.equal(g.signer, S, `${name}: recorded as S's`);
      assert.equal(getCreateAddress({ from: S, nonce: g.txs[0].nonce }), N[c][name], `${name}: the fixture's successor is S's CREATE at its recorded nonce`);
      assert.equal(FX.privateTracker[side].contracts[names[name]], N[c][name], `${name}: the fixture tracker holds the successor`);
    }
  }
  for (const [c, names] of [[SEP, Object.keys(sep)], [ARB, Object.keys(arb)]]) {
    for (const name of names) {
      const v = P[c][name];
      if (!(c === ARB && name === 'WRAP_SGD') && !['EURX_SEPOLIA', 'SGDX_ARBITRUM'].includes(name)) assert.equal(v, getAddress(v), `the fixture predecessor ${name} is in EIP-55 form`);
    }
  }
  assert.equal(lc(OLD_WRAP_SGD), arb.WRAP_SGD, 'the fixture holds WRAP_SGD\'s predecessor in lower case');
  const T = await table();
  for (const id of DISCOVERY_ROWS) await T.resolveEnv(rowOf(T, id), ctxOf());
});

for (const [id, expected] of Object.entries(GOLDEN)) {
  test(`T8 golden environment: ${id}`, async () => {
    const T = await table();
    const row = rowOf(T, id);
    assert.deepEqual(await envOf(T, row), expected, `${id}: the environment`);
    if (!DISCOVERY_ROWS.includes(id)) {
      assert.deepEqual(await envOf(T, row, ctxFor(row, (c) => { c.discovery = null; })), expected, `${id} reads no discovery value: it resolves without the discovery file`);
    }
  });
}

// ── T9: refusals ─────────────────────────────────────────────────────────────────────────────────────────────────────
const conduitsOf = (c, chain, role, subject) => c.discovery.chains[chain].conduits.find((x) => x.role === role && x.subject === lc(subject));

test('T9: a null successor is refused (successor), naming it and the CREATE row that records it', async () => {
  const T = await table();
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-receiver'), ctxOf((c) => { c.pin.successor[SEP].SRC_ADAPTER_FX = null; })),
    'successor', [/SRC_ADAPTER_FX/, /src-adapter/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'dest-composer'), ctxOf((c) => { c.pin.successor[SEP].RETURN_RECEIVER = null; })),
    'successor', [/RETURN_RECEIVER/, /src-receiver/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'check-wire-src'), keylessCtx((c) => { c.pin.successor[ARB].RECV_ADAPTER_EUR = null; })),
    'successor', [/RECV_ADAPTER_EUR/, /dest-adapter/]);
});

test('T9: an old conduit that is the predecessor of no replaced contract is refused (discovery: the copy needs the owner)', async () => {
  const T = await table();
  for (const stranger of [lc(sep.MANAGER_SRC), lc(MIRROR_ONE)]) {
    await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-sanctions'), ctxOf((c) => {
      conduitsOf(c, SEP, 'sanctions', sep.WRAP_SRC).conduits.push(stranger);
    })), 'discovery', [/the copy needs the owner/]);
  }
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'dest-vlei-configure'), ctxOf((c) => {
    conduitsOf(c, ARB, 'vlei', OLD_WRAP_SGD).conduits.push(lc(arb.MANAGER_DST));
  })), 'discovery', [/the copy needs the owner/]);
});

test('T9: an old conduit whose successor is null is refused (successor), naming the row that records it', async () => {
  const T = await table();
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-sanctions'), ctxOf((c) => { c.pin.successor[SEP].RETURN_RECEIVER = null; })),
    'successor', [/RETURN_RECEIVER/, /src-receiver/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-vlei-configure'), ctxOf((c) => { c.pin.successor[SEP].RETURN_RECEIVER = null; })),
    'successor', [/RETURN_RECEIVER/, /src-receiver/]);
});

test('T9: an empty sanctions CONDUITS, an empty VERIFIERS and an empty KEYS are refused (discovery)', async () => {
  const T = await table();
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-sanctions'), ctxOf((c) => { conduitsOf(c, SEP, 'sanctions', sep.WRAP_SRC).conduits = []; })), 'discovery', [/CONDUITS|conduit/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'dest-sanctions'), ctxOf((c) => { conduitsOf(c, ARB, 'sanctions', OLD_WRAP_SGD).conduits = []; })), 'discovery', [/CONDUITS|conduit/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-vlei-configure'), ctxOf((c) => { c.discovery.chains[SEP].vlei_verifiers[0].verifiers = []; })), 'discovery', [/VERIFIERS|verifier/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'dest-vlei-configure'), ctxOf((c) => { c.discovery.chains[ARB].vlei_verifiers[0].verifiers = []; })), 'discovery', [/VERIFIERS|verifier/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-mirror-keys'), ctxOf((c) => { c.discovery.chains[SEP].mirror_gates[0].keys = []; })), 'discovery', [/KEYS|key/]);
});

test('T9: no discovery file, another generation or record, a chain missing, or a named entry absent is refused (discovery) on every row that reads it', async () => {
  const T = await table();
  const cases = [
    ['no discovery file', (c) => { c.discovery = null; }],
    ['another generation', (c) => { c.discovery.generation = 'other-tag'; }],
    ['another record', (c) => { c.discovery.record = 'configuration of the old generation'; }],
  ];
  for (const id of DISCOVERY_ROWS) {
    for (const [what, edit] of cases) {
      const e = await refusalOf(() => T.resolveEnv(rowOf(T, id), ctxOf(edit)));
      assert.ok(e instanceof T.TableRefusal && e.component === 'discovery', `${id}, ${what}: ${e?.component ?? 'accepted'} ${e?.reason ?? ''}`);
    }
  }
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-mirror-keys'), ctxOf((c) => { delete c.discovery.chains[ARB]; })), 'discovery', [/421614/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'dest-sanctions'), ctxOf((c) => { delete c.discovery.chains[SEP]; })), 'discovery', [/11155111/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-vlei-configure'), ctxOf((c) => { c.discovery.chains[SEP].vlei_verifiers = []; })), 'discovery');
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-mirror-keys'), ctxOf((c) => { c.discovery.chains[SEP].mirror_gates = []; })), 'discovery');
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'dest-vlei-configure'), ctxOf((c) => {
    c.discovery.chains[ARB].conduits = c.discovery.chains[ARB].conduits.filter((x) => x.role !== 'vlei');
  })), 'discovery');
});

test('T9: a named discovery entry present twice is refused (discovery)', async () => {
  const T = await table();
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-sanctions'), ctxOf((c) => {
    c.discovery.chains[SEP].conduits.push(clone(conduitsOf(c, SEP, 'sanctions', sep.WRAP_SRC)));
  })), 'discovery');
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'src-mirror-keys'), ctxOf((c) => {
    c.discovery.chains[SEP].mirror_gates.push(clone(c.discovery.chains[SEP].mirror_gates[0]));
  })), 'discovery');
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'dest-vlei-configure'), ctxOf((c) => {
    c.discovery.chains[ARB].vlei_verifiers.push(clone(c.discovery.chains[ARB].vlei_verifiers[0]));
  })), 'discovery');
});

test('T9: a discovered value that is not an address, a bad orgId or a non-decimal threshold is refused (discovery), the value never shown', async () => {
  const T = await table();
  const keyShaped = `0x${randomBytes(32).toString('hex')}`;
  const cases = [
    ['src-sanctions', 'a conduit of 2 bytes', (c) => { conduitsOf(c, SEP, 'sanctions', sep.WRAP_SRC).conduits.push('0xbeef'); }, '0xbeef'],
    ['src-vlei-configure', 'a 32-byte verifier', (c) => { c.discovery.chains[SEP].vlei_verifiers[0].verifiers.push(keyShaped); }, keyShaped],
    ['src-mirror-keys', 'a 32-byte mirror key', (c) => { c.discovery.chains[SEP].mirror_gates[0].keys[0].key = keyShaped; }, keyShaped],
    ['src-mirror-keys', 'a word as mirror key', (c) => { c.discovery.chains[SEP].mirror_gates[0].keys[0].key = 'oracle-7'; }, 'oracle-7'],
    ['src-mirror-keys', 'an orgId of 63 digits', (c) => { c.discovery.chains[SEP].mirror_gates[0].keys[1].orgId = ORG_TWO.slice(0, -1); }, ORG_TWO.slice(0, -1)],
    ['src-mirror-keys', 'an orgId without 0x', (c) => { c.discovery.chains[SEP].mirror_gates[0].keys[1].orgId = ORG_TWO.slice(2); }, ORG_TWO.slice(2)],
    ['src-mirror-keys', 'a threshold orgId of 20 bytes', (c) => { c.discovery.chains[SEP].mirror_gates[0].thresholds[0].orgId = lc(MIRROR_ONE); }, lc(MIRROR_ONE)],
    ['src-mirror-keys', 'a hex threshold', (c) => { c.discovery.chains[SEP].mirror_gates[0].thresholds[0].threshold = '0x7fff7fff'; }, '0x7fff7fff'],
    ['src-mirror-keys', 'a word threshold', (c) => { c.discovery.chains[SEP].mirror_gates[0].thresholds[0].threshold = 'dozen'; }, 'dozen'],
  ];
  for (const [id, what, edit, value] of cases) {
    const e = await refusalOf(() => T.resolveEnv(rowOf(T, id), ctxOf(edit)));
    assert.ok(e instanceof T.TableRefusal, `${id}, ${what}: ${e?.stack ?? 'accepted'}`);
    assert.equal(e.component, 'discovery', `${id}, ${what}: the component (${e.reason})`);
    assert.ok(!lc(e.reason).includes(lc(value)), `${id}, ${what}: the reason shows the value: ${e.reason}`);
  }
});

test('T9: a wiring side with zero or two required DVNs not named LayerZero Labs is refused (tracker)', async () => {
  const T = await table();
  const lzOnly = (side) => (c) => {
    const w = c.publicTracker.wiring[side];
    const i = w.requiredDVNNames.indexOf('LayerZero Labs');
    w.requiredDVNs = [w.requiredDVNs[i]];
    w.requiredDVNNames = ['LayerZero Labs'];
  };
  const twoOthers = (side) => (c) => {
    const w = c.publicTracker.wiring[side];
    w.requiredDVNs.push(lc(MIRROR_ONE));
    w.requiredDVNNames.push('Another DVN');
  };
  for (const [id, side] of [['wire-src', 'source'], ['handover-dest', 'destination'], ['check-wire-old-dest', 'destination']]) {
    for (const edit of [lzOnly(side), twoOthers(side)]) {
      await assertRefused(T, () => T.resolveEnv(rowOf(T, id), ctxFor({ id }, edit)), 'tracker', [new RegExp(side)]);
    }
  }
});

test('T9: a party or a predecessor that is not an address is refused (tracker, pin), the value never shown', async () => {
  const T = await table();
  const keyShaped = ['0x', randomBytes(16).toString('hex'), randomBytes(16).toString('hex')].join('');
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'identity-source'), ctxOf((c) => { c.privateTracker.parties.adresses.payeur = keyShaped; })),
    'tracker', [/payeur/], [keyShaped, keyShaped.slice(2, 18)]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'identity-dest'), ctxOf((c) => { c.privateTracker.parties.adresses.beneficiaire = `BANK SG ${BENEFICIARY}`; })),
    'tracker', [/beneficiaire/], ['BANK SG']);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'identity-dest'), ctxOf((c) => { delete c.privateTracker.parties.adresses.beneficiaire; })),
    'tracker', [/beneficiaire/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'dest-wrap-sgd'), ctxOf((c) => { c.pin.predecessor[ARB].WRAP_SGD = '0xbeef'; })),
    'pin', [/WRAP_SGD/], ['0xbeef']);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'identity-source'), ctxOf((c) => { c.pin.predecessor[SEP].IDS_SRC = null; })),
    'pin', [/IDS_SRC/]);
  await assertRefused(T, () => T.resolveEnv(rowOf(T, 'check-wire-old-src'), keylessCtx((c) => { c.pin.predecessor[ARB].RECV_ADAPTER_EUR = keyShaped; })),
    'pin', [/RECV_ADAPTER_EUR/], [keyShaped.slice(2, 18)]);
});

// ── T10: provenance P1 to P3 ────────────────────────────────────────────────────────────────────────────────────────
test('T10: provenance accepts every successor of the consistent fixture, and every successor any row uses', async () => {
  const T = await table();
  for (const c of [SEP, ARB]) for (const name of Object.keys(N[c])) await T.provenance({ chain: c, name }, ctxOf());
  for (const row of T.ROWS) for (const u of await usedOf(T, row, ctxOf())) await T.provenance(u, ctxOf());
});

const entryOf = (c, step) => c.privateTracker.generations.find((g) => g.step === step);
const KEY = 'source.SRC_ADAPTER_FX';
const BROKEN = [
  ['P1: the successor is null', (c) => { c.pin.successor[SEP].SRC_ADAPTER_FX = null; }, [/src-adapter/]],
  ['P1: the successor is not an address', (c) => { c.pin.successor[SEP].SRC_ADAPTER_FX = '0x1234'; }, []],
  ['P2: no generations entry', (c) => { c.privateTracker.generations = c.privateTracker.generations.filter((g) => g.step !== 'src-adapter'); }, []],
  ['P2: two generations entries', (c) => { c.privateTracker.generations.push(clone(entryOf(c, 'src-adapter'))); }, []],
  ['P2: the entry is of another generation', (c) => { entryOf(c, 'src-adapter').generation = 'other-tag'; }, []],
  ['P2: the entry is of another step', (c) => { entryOf(c, 'src-adapter').step = 'src-receiver'; }, []],
  ['P2: the entry is of another chain', (c) => { entryOf(c, 'src-adapter').chainId = ARB; }, []],
  ['P2: the entry records the value under another side', (c) => { const g = entryOf(c, 'src-adapter'); g.successor = { 'destination.SRC_ADAPTER_FX': g.successor[KEY] }; }, []],
  ['P2: the entry records another value', (c) => { entryOf(c, 'src-adapter').successor[KEY] = nsep.RETURN_RECEIVER; }, []],
  ['P2: the entry records two keys', (c) => { entryOf(c, 'src-adapter').successor['source.RETURN_RECEIVER'] = nsep.RETURN_RECEIVER; }, []],
  ['P2: the tracker\'s contracts hold another value', (c) => { c.privateTracker.source.contracts.SRC_ADAPTER_FX = nsep.RETURN_RECEIVER; }, []],
  ['P3: the entry\'s signer is not S', (c) => { entryOf(c, 'src-adapter').signer = PAYER; }, []],
  ['P3: no nonce of the entry gives the value as S\'s CREATE', (c) => { entryOf(c, 'src-adapter').txs[0].nonce += 1; }, []],
  ['P3: the entry has no transaction', (c) => { entryOf(c, 'src-adapter').txs = []; }, []],
];
for (const [what, edit, patterns] of BROKEN) {
  test(`T10: provenance refuses (successor) ${what}`, async () => {
    const T = await table();
    await assertRefused(T, () => T.provenance({ chain: SEP, name: 'SRC_ADAPTER_FX' }, ctxOf(edit)), 'successor', [/SRC_ADAPTER_FX/, ...patterns]);
  });
}

test('T11: RECORDED_TEST_SAFE is the address recorded at scripts/wiring/README.md and TEST_SAFE of test-layerzero/fork/PredecessorFacts.t.sol', async () => {
  const readme = /`(0x[0-9a-fA-F]{40})` \(Safe 1\.4\.1/.exec(read('scripts/wiring/README.md'));
  assert.ok(readme, 'scripts/wiring/README.md records the test Safe');
  const facts = /address internal constant TEST_SAFE = (0x[0-9a-fA-F]{40});/.exec(read('test-layerzero/fork/PredecessorFacts.t.sol'));
  assert.ok(facts, 'PredecessorFacts.t.sol holds TEST_SAFE');
  assert.equal(facts[1], readme[1], 'the two recorded addresses agree');
  const T = await table();
  assert.equal(T.RECORDED_TEST_SAFE, readme[1], 'RECORDED_TEST_SAFE');
});

test('T12: the module imports nothing and reads no variable: no import, export from, require( or process.', async () => {
  await table();
  const src = read(MODULE_REL);
  assert.ok(src.startsWith('// SPDX-License-Identifier: MIT'), `${MODULE_REL} opens with the MIT SPDX line`);
  for (const [what, re] of [['an import statement', /^\s*import[\s{*'"]/m], ['a dynamic import', /\bimport\s*\(/], ['import.meta', /\bimport\s*\.\s*meta\b/],
    ['an export from', /\bexport\b[^;]*?\bfrom\s*['"]/], ['require(', /\brequire\s*\(/], ['process.', /\bprocess\s*[.[]/]]) {
    assert.ok(!re.test(src), `${MODULE_REL} holds ${what}`);
  }
});

test('T13: README.md\'s fork command runs forge with --threads 1 (W1)', () => {
  const lines = read('README.md').split('\n').filter((l) => /\bforge test\b/.test(l) && /(^|\s)--match-path\s+'test-layerzero\/fork\/\*'/.test(l));
  assert.ok(lines.length > 0, 'README.md documents no fork command (forge test --match-path \'test-layerzero/fork/*\')');
  for (const l of lines) {
    assert.match(l, /(^|\s)--threads 1(\s|$)/, `the fork command lacks --threads 1: ${l.trim()}`);
    for (const v of ['FOUNDRY_PROFILE=lz', 'PC_RPC_11155111=', 'PC_RPC_421614=']) assert.ok(l.includes(v), `the fork command lacks ${v}: ${l.trim()}`);
  }
});

test('T13: ci.yml\'s lz job runs test-layerzero/run-step-table.test.mjs', () => {
  const lines = read('.github/workflows/ci.yml').split('\n');
  const jobs = [];
  let inJobs = false;
  for (const l of lines) {
    if (/^jobs:\s*$/.test(l)) { inJobs = true; continue; }
    if (inJobs && /^\S/.test(l)) inJobs = false;
    const head = inJobs ? /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l) : null;
    if (head) jobs.push({ name: head[1], lines: [] });
    else if (inJobs && jobs.length) jobs.at(-1).lines.push(l);
  }
  const code = (job) => job.lines.filter((l) => !/^\s*#/.test(l));
  const lz = jobs.filter((j) => code(j).some((l) => l.includes('FOUNDRY_PROFILE=lz')));
  assert.ok(lz.length > 0, 'ci.yml has no job building under FOUNDRY_PROFILE=lz');
  const runs = lz.some((j) => code(j).some((l) => /\bnode --test\b.*\btest-layerzero\/run-step-table\.test\.mjs\b/.test(l)));
  assert.ok(runs, `no lz job of ci.yml (${lz.map((j) => j.name).join(', ')}) runs node --test test-layerzero/run-step-table.test.mjs`);
});

// ── round 2 (the two reviews of cb9e0699): the wiring record tied to the pin, and four refusals left untested ────────
// wiring.<side> of the public tracker gives EXTRA_REQUIRED_DVN to wire-src, wire-dest, the handover rows and the check
// rows. WireLZ.s.sol reads a zero EXTRA_REQUIRED_DVN as "no second DVN" (_ulnSpec then builds one required DVN), and the
// check rows read the same record, so a zero anywhere in requiredDVNs is refused (S1). The block must be the pin's old
// pair on its own chain (S2): chainId is the side's chain, adapter the pin's predecessor adapter of that chain and
// remoteAdapter the other chain's, compared without regard to case (scripts/demo/record-generation.mjs checks the same
// block). R3: four refusals the module has, each proved by a mutant of a scratch copy (the line removed fails its test).
// Every case below is an edit of copies made through ctxOf; the shared fixtures are unchanged.
// Red (round 2): the S1 and S2 tests fail on the cb9e0699 module, which accepts each case; every other test is green.
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;
// each side of the wiring block: its chain, the pin name of its adapter, the other side, its second required DVN in
// the fixture, and the rows that read it (the ones T5f names)
const WIRING = {
  source: {
    chain: SEP, adapter: 'SRC_ADAPTER_FX', other: 'destination', dvn: DVN_SOURCE,
    rows: ['wire-src', 'handover-src', 'check-wire-old-src', 'check-wire-src', 'check-handover-src'],
  },
  destination: {
    chain: ARB, adapter: 'RECV_ADAPTER_EUR', other: 'source', dvn: DVN_DESTINATION,
    rows: ['wire-dest', 'handover-dest', 'check-wire-old-dest', 'check-wire-dest', 'check-handover-dest'],
  },
};
const oldAdapter = (side) => P[WIRING[side].chain][WIRING[side].adapter];
const newAdapter = (side) => N[WIRING[side].chain][WIRING[side].adapter];
const sideName = (side) => new RegExp(`\\b${side}\\b`);
// the field a refusal names; 'adapter' alone, not inside remoteAdapter
const FIELD = { chainId: /chainId/, adapter: /(?<![A-Za-z])adapter(?![A-Za-z])/, remoteAdapter: /remoteAdapter/ };

/** assertRefused with the case named in each message. */
async function assertRefusedCase(T, label, fn, component, patterns = [], hidden = []) {
  const e = await refusalOf(fn);
  assert.ok(e, `${label}: accepted; a refusal (${component}) was expected`);
  assert.ok(e instanceof T.TableRefusal, `${label}: not a TableRefusal: ${e?.stack ?? e}`);
  assert.equal(e.component, component, `${label}: the component of the refusal (its reason: ${e.reason})`);
  assert.equal(typeof e.reason, 'string', `${label}: a refusal carries its reason`);
  for (const p of patterns) assert.match(e.reason, p, `${label}: the reason does not name ${p}: ${e.reason}`);
  for (const h of hidden) assert.ok(!lc(e.reason).includes(lc(h)), `${label}: the reason shows the refused value: ${e.reason}`);
}

// ── S1: a zero required DVN ─────────────────────────────────────────────────────────────────────────────────────────
test('T9 (round 2, S1 control): the fixture\'s required DVNs, as written and in lower case, resolve on every row reading wiring, the second DVN in EIP-55 form', async () => {
  const T = await table();
  const lower = (side) => (c) => { const w = c.publicTracker.wiring[side]; w.requiredDVNs = w.requiredDVNs.map(lc); };
  for (const [side, s] of Object.entries(WIRING)) {
    for (const id of s.rows) {
      assert.equal((await envOf(T, rowOf(T, id))).EXTRA_REQUIRED_DVN, s.dvn, `${id}: the fixture's wiring.${side}`);
      assert.equal((await envOf(T, rowOf(T, id), ctxFor({ id }, lower(side)))).EXTRA_REQUIRED_DVN, s.dvn, `${id}: wiring.${side} in lower case`);
    }
  }
});

for (const [side, s] of Object.entries(WIRING)) {
  for (const i of [0, 1]) {
    const entry = FX.publicTracker.wiring[side].requiredDVNNames[i] === 'LayerZero Labs' ? 'the LayerZero Labs entry' : 'the second DVN';
    test(`T9 (round 2, S1): a zero wiring.${side}.requiredDVNs[${i}] (${entry}) is refused (tracker) on every row reading wiring.${side}, naming the side and the index, never the value`, async () => {
      const T = await table();
      assert.equal(FX.publicTracker.wiring[side].requiredDVNs.length, 2, `the fixture's wiring.${side} holds two required DVNs`);
      const edit = (c) => { c.publicTracker.wiring[side].requiredDVNs[i] = ZERO_ADDRESS; };
      for (const id of s.rows) {
        await assertRefusedCase(T, `${id}, a zero wiring.${side}.requiredDVNs[${i}]`, () => T.resolveEnv(rowOf(T, id), ctxFor({ id }, edit)), 'tracker',
          [sideName(side), new RegExp(`requiredDVNs\\[${i}\\]|\\bindex ${i}\\b`)], [ZERO_ADDRESS, '0'.repeat(20)]);
      }
    });
  }
}

// ── S2: the block is the pin's old pair on its chain ────────────────────────────────────────────────────────────────
test('T9 (round 2, S2 control): the fixture\'s wiring blocks are accepted as written, in lower case, in upper-case hex, and when the pin and the blocks name another old source adapter together', async () => {
  const T = await table();
  const both = (f) => (c) => {
    for (const side of Object.keys(WIRING)) {
      const w = c.publicTracker.wiring[side];
      w.adapter = f(w.adapter);
      w.remoteAdapter = f(w.remoteAdapter);
    }
  };
  const moved = lc(MIRROR_ONE);
  const variants = [
    ['as written', null],
    ['in lower case', both(lc)],
    ['in upper-case hex', both((a) => `0x${a.slice(2).toUpperCase()}`)],
    ['moved with the pin', (c) => {
      c.pin.predecessor[SEP].SRC_ADAPTER_FX = moved;
      c.publicTracker.wiring.source.adapter = moved;
      c.publicTracker.wiring.destination.remoteAdapter = moved;
      for (const r of c.reads) if (r.chain === SEP) r.to = moved;
    }],
  ];
  for (const [what, edit] of variants) {
    for (const [side, s] of Object.entries(WIRING)) {
      for (const id of s.rows) {
        const env = await envOf(T, rowOf(T, id), ctxFor({ id }, edit));
        assert.equal(env.EXTRA_REQUIRED_DVN, s.dvn, `${id}, the wiring blocks ${what}: EXTRA_REQUIRED_DVN of wiring.${side}`);
      }
    }
  }
  assert.equal((await envOf(T, rowOf(T, 'check-wire-old-src'), keylessCtx(variants[3][1]))).LOCAL_ADAPTER, MIRROR_ONE,
    'check-wire-old-src, moved with the pin: LOCAL_ADAPTER is the pin\'s predecessor');
});

// [what, edit of wiring.<side>, the value the reason must not show]
const S2_CASES = {
  chainId: (side) => [
    ['the other chain\'s id', (w) => { w.chainId = WIRING[WIRING[side].other].chain; }, null],
    ['absent', (w) => { delete w.chainId; }, null],
  ],
  adapter: (side) => [
    ['the other chain\'s old adapter', (w) => { w.adapter = oldAdapter(WIRING[side].other); }, oldAdapter(WIRING[side].other)],
    ['the pin\'s new adapter of its chain', (w) => { w.adapter = newAdapter(side); }, newAdapter(side)],
    ['two bytes', (w) => { w.adapter = '0xbeef'; }, '0xbeef'],
    ['absent', (w) => { delete w.adapter; }, null],
  ],
  remoteAdapter: (side) => [
    ['its own chain\'s old adapter', (w) => { w.remoteAdapter = oldAdapter(side); }, oldAdapter(side)],
    ['the pin\'s new adapter of the other chain', (w) => { w.remoteAdapter = newAdapter(WIRING[side].other); }, newAdapter(WIRING[side].other)],
    ['absent', (w) => { delete w.remoteAdapter; }, null],
  ],
};
for (const [side, s] of Object.entries(WIRING)) {
  const o = WIRING[s.other];
  const expected = {
    chainId: `${s.chain}`, adapter: `the pin's predecessor ${s.adapter}`, remoteAdapter: `the pin's predecessor ${o.adapter} of ${o.chain}`,
  };
  for (const field of ['chainId', 'adapter', 'remoteAdapter']) {
    test(`T9 (round 2, S2): a wiring.${side}.${field} other than ${expected[field]} is refused (tracker) on every row reading wiring.${side}, naming the field and the side`, async () => {
      const T = await table();
      for (const [what, change, shown] of S2_CASES[field](side)) {
        const edit = (c) => change(c.publicTracker.wiring[side]);
        for (const id of s.rows) {
          await assertRefusedCase(T, `${id}, wiring.${side}.${field} ${what}`, () => T.resolveEnv(rowOf(T, id), ctxFor({ id }, edit)), 'tracker',
            [sideName(side), FIELD[field]], shown ? [shown] : []);
        }
      }
    });
  }
}

test('T9 (round 2, S2): the source and destination wiring blocks swapped are refused (tracker) on every row reading wiring, naming the side', async () => {
  const T = await table();
  const swap = (c) => { const w = c.publicTracker.wiring; [w.source, w.destination] = [w.destination, w.source]; };
  for (const [side, s] of Object.entries(WIRING)) {
    for (const id of s.rows) {
      await assertRefusedCase(T, `${id}, the two blocks swapped`, () => T.resolveEnv(rowOf(T, id), ctxFor({ id }, swap)), 'tracker', [sideName(side)]);
    }
  }
});

// ── R3: refusals that exist, each proved by a mutant ────────────────────────────────────────────────────────────────
test('T9 (round 2, R3): a pin of another generation, of none, or no pin is refused (pin) by resolveEnv, successorsUsed, checksOf and provenance', async () => {
  const T = await table();
  const cases = [
    ['another generation', (c) => { c.pin.generation = 'other-tag'; }],
    ['no generation', (c) => { delete c.pin.generation; }],
    ['no pin', (c) => { c.pin = null; }],
  ];
  for (const [what, edit] of cases) {
    await assertRefusedCase(T, `resolveEnv wire-src, ${what}`, () => T.resolveEnv(rowOf(T, 'wire-src'), ctxOf(edit)), 'pin', [/generation/]);
    await assertRefusedCase(T, `resolveEnv check-wire-old-dest, ${what}`, () => T.resolveEnv(rowOf(T, 'check-wire-old-dest'), keylessCtx(edit)), 'pin', [/generation/]);
    await assertRefusedCase(T, `successorsUsed src-bind, ${what}`, () => T.successorsUsed(rowOf(T, 'src-bind'), ctxOf(edit)), 'pin', [/generation/]);
    await assertRefusedCase(T, `checksOf src-bind, ${what}`, () => T.checksOf(rowOf(T, 'src-bind'), ctxOf(edit)), 'pin', [/generation/]);
    await assertRefusedCase(T, `provenance ${SEP} SRC_ADAPTER_FX, ${what}`, () => T.provenance({ chain: SEP, name: 'SRC_ADAPTER_FX' }, ctxOf(edit)), 'pin', [/generation/]);
  }
});

test('T9 (round 2, R3): a public tracker without wiring.<side> (absent or null), without wiring, or absent is refused (tracker) on every row reading that side, naming the side', async () => {
  const T = await table();
  for (const [side, s] of Object.entries(WIRING)) {
    const cases = [
      [`no wiring.${side}`, (c) => { delete c.publicTracker.wiring[side]; }],
      [`wiring.${side} null`, (c) => { c.publicTracker.wiring[side] = null; }],
      ['no wiring', (c) => { delete c.publicTracker.wiring; }],
      ['no public tracker', (c) => { c.publicTracker = null; }],
    ];
    for (const [what, edit] of cases) {
      for (const id of s.rows) {
        await assertRefusedCase(T, `${id}, ${what}`, () => T.resolveEnv(rowOf(T, id), ctxFor({ id }, edit)), 'tracker', [sideName(side)]);
      }
    }
  }
});

test('T9 (round 2, R3): a receiveOptionalDVNCount of -1, 256, 1.5 or "0" is refused (tracker) on the old pair\'s check rows, naming the side and the field; 0 and 255 are accepted', async () => {
  const T = await table();
  for (const [side, id] of [['source', 'check-wire-old-src'], ['destination', 'check-wire-old-dest']]) {
    const count = (n) => keylessCtx((c) => { c.publicTracker.wiring[side].receiveOptionalDVNCount = n; });
    for (const [n, out] of [[0, '0'], [255, '255']]) {
      assert.equal((await envOf(T, rowOf(T, id), count(n))).RECEIVE_OPTIONAL_DVN_COUNT, out, `${id}: a count of ${n} is accepted`);
    }
    for (const [n, shown] of [[-1, null], [256, '256'], [1.5, '1.5'], ['0', null]]) {
      await assertRefusedCase(T, `${id}, receiveOptionalDVNCount ${JSON.stringify(n)}`, () => T.resolveEnv(rowOf(T, id), count(n)), 'tracker',
        [sideName(side), /receiveOptionalDVNCount/], shown ? [shown] : []);
    }
  }
});

test('T9 (round 2, R3): requiredDVNs and requiredDVNNames of different lengths, or either absent, are refused (tracker) on every row reading that side, naming the side', async () => {
  const T = await table();
  const cases = [
    ['one required DVN more, unnamed', (w) => { w.requiredDVNs.push(lc(MIRROR_ONE)); }],
    ['one name more (LayerZero Labs), with no DVN', (w) => { w.requiredDVNNames.push('LayerZero Labs'); }],
    ['no requiredDVNs', (w) => { delete w.requiredDVNs; }],
    ['no requiredDVNNames', (w) => { delete w.requiredDVNNames; }],
  ];
  for (const [side, s] of Object.entries(WIRING)) {
    for (const [what, change] of cases) {
      for (const id of s.rows) {
        await assertRefusedCase(T, `${id}, wiring.${side}: ${what}`, () => T.resolveEnv(rowOf(T, id), ctxFor({ id }, (c) => change(c.publicTracker.wiring[side]))),
          'tracker', [sideName(side)]);
      }
    }
  }
});
