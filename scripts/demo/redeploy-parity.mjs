#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// Parity reader of the neutral-tag corridor generation, read only. The pin file (written once by
// examples/corridor-fx/update-tracker-set.mjs pin) names, per chain, the ten replaced contracts of the live generation
// (the predecessors) and their successors, null until each step of the redeployment is broadcast and confirmed. M maps each
// predecessor to its successor and is the identity elsewhere.
//
//   node scripts/demo/redeploy-parity.mjs [--partial]
//     final mode (the default): every getter of each successor equals M(its predecessor); the vLEI root is the one of
//     vlei/sorties/config-verificateur.json. --partial, run after each step: a successor still null, or a policy list
//     that is a prefix of the model's, is pending, not a difference. In final mode nothing is pending: a fact that waits
//     for a successor not recorded is a difference. Pending is the reader's own mark, never a value read on chain.
//   node scripts/demo/redeploy-parity.mjs --discover --out <file>
//     writes what no getter gives (mirror keys and thresholds, vLEI verifiers, adapter composers, by event replay; the
//     conduits of the old sanctions and vLEI policies, by an isConduit probe over every address of both trackers and
//     the pin file, with their count). A restriction or a freeze on an old wrapper stops it: the copy needs the owner.
//   node scripts/demo/redeploy-parity.mjs --snapshot <file> | --against <file>
//     records the old generation's configuration, then proves it unchanged.
//   --after <chain id>:<block>, at most once per chain, in final mode, --partial and --against: the block of the step
//     just broadcast (block_after in the step log). Every read sits a few blocks behind the head; while that block is
//     below the given one the state after the step is not visible yet, and the run is refused.
//
// What is compared is configuration: runtime state (a last refusal, a last failure, a supply, counters) and values bound
// to a contract's own address (a domain separator) are not. Events are replayed from each contract's creation block:
// the block the trackers record (composersFromBlock, the vLEI policies' block), else a bisection on eth_getCode, which
// needs an endpoint that keeps historical state; log queries are paged under 100,000 blocks, and pruned history is an
// error, never an empty set. An eth_getCode answer that is not hex is an RPC error, and the bisection trusts a "no code"
// only where the LayerZero endpoint, older than the corridor, has code; its three witnesses go out in one JSON-RPC
// batch, the answers matched by id. A log of a queried event that does not decode is an error, never dropped, and so is
// a log whose address is not 0x and 40 hex digits (not printed), a log whose topic0 is outside the queried set (or that
// has none), and a log whose removed field is present and not a boolean. A log with removed true (a reorganised block)
// is dropped; a log without the field is kept and compared.
// An eth_call result that is not hex data of whole bytes is an RPC error (not printed), never a revert; "0x" means "no such getter" only where the
// address has code at the block read. An eth_getStorageAt answer other than a word of 64 hex digits is an RPC error.
// Hex data that does not decode to the getter's return type is an RPC error too, naming the chain, the contract and the
// function: a policy reads as "other" only when every kind probe reverted.
// One exception, owner batch 19: the destination pair's raw receive ULN config at optional DVN count 0 on the old
// adapter and 255 on the new one, both with no optional DVN and threshold 0 and every other field equal, is no
// difference when the public tracker's live wiring block (wiring.destination, chainId 421614, adapter the pin's
// predecessor RECV_ADAPTER_EUR, letter case aside) records receiveOptionalDVNCount 0 beside its dated note, and the old
// adapter's effective receive config (its receive library's getUlnConfig at the block read, merged with LayerZero's
// default) holds no optional DVN either; one line names it. A getUlnConfig that reverts grants nothing. The send side,
// and any other combination, stays a difference.
//
// Files: the tree of PC_ROOT, else this repository. RPCs: PC_RPC_11155111 and PC_RPC_421614, else the public endpoints of
// scripts/check-bytecode-corridor.mjs; each chain id is checked first, every state read of a chain is made at one block,
// and an endpoint is named by its host only. A node's text quoted in a refusal goes through the one filter of the demo
// readers (scripts/demo/server-text.mjs): each endpoint's URL becomes its host, its path, query, path segments and
// query values of 8 characters or more are withheld wherever they appear, then each character outside printable ASCII
// is "?", 200 characters at most.
// No transaction, no signature, no key.
// Exit 0: no difference (or the file written); 1: a difference, or a discovery stopped; 2: an RPC, file or usage error
// (a silent RPC is not a pass).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface, keccak256, toUtf8Bytes, toBeHex } from 'ethers';
import { shownPath } from '../../examples/corridor-fx/shown.mjs';
import { textFilter } from './server-text.mjs';

const NAME = 'redeploy-parity';
const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROOT = process.env.PC_ROOT ? resolve(process.env.PC_ROOT) : HERE;
const FILES = {
  pin: join(ROOT, 'test-layerzero', 'deployments-leg', 'redeploy-neutral-tag.json'),
  privateTracker: join(ROOT, 'test-layerzero', 'deployments-leg', 'fx-corridor.json'),
  publicTracker: join(ROOT, 'deployments', 'fx-corridor.json'),
  vleiConfig: join(ROOT, 'vlei', 'sorties', 'config-verificateur.json'),
};
const SEP = 11155111;
const ARB = 421614;
// the defaults of scripts/check-bytecode-corridor.mjs
const DEFAULT_RPC = { [SEP]: 'https://ethereum-sepolia-rpc.publicnode.com', [ARB]: 'https://sepolia-rollup.arbitrum.io/rpc' };
const ZERO = '0x' + '0'.repeat(40);
const PAGE = 100_000; // the log page cap, in blocks
const MIN_PAGE = 1_000; // a range error below this size is an error
const LAG = 8; // the block read sits a few blocks behind the head: a public endpoint is several nodes
const SELECTORS = [['transfer', '0xa9059cbb'], ['transferFrom', '0x23b872dd']];

// The ten replaced contracts, by their name in the pin file.
const REPLACED = [
  { chain: SEP, name: 'WRAP_SRC', kind: 'wrapper' },
  { chain: SEP, name: 'SRC_ADAPTER_FX', kind: 'adapter' },
  { chain: SEP, name: 'RETURN_RECEIVER', kind: 'receiver' },
  { chain: SEP, name: 'BENEFICIARY_GATE', kind: 'gate' },
  { chain: SEP, name: 'VLEI_POLICY_SRC', kind: 'vlei' },
  { chain: ARB, name: 'WRAP_EUR', kind: 'wrapper' },
  { chain: ARB, name: 'WRAP_SGD', kind: 'wrapper' },
  { chain: ARB, name: 'RECV_ADAPTER_EUR', kind: 'adapter' },
  { chain: ARB, name: 'COMPOSER_ARBITRUM_FX', kind: 'composer' },
  { chain: ARB, name: 'VLEI_POLICY_DST', kind: 'vlei' },
];
const ADAPTER_OF = { [SEP]: 'SRC_ADAPTER_FX', [ARB]: 'RECV_ADAPTER_EUR' };

// ── read surfaces: the published ABIs, and the getters of the corridor sources and LayerZero (lib/) ──────────────────
const abi = (n) => { const j = JSON.parse(readFileSync(join(HERE, 'abi', `${n}.json`), 'utf8')); return new Interface(Array.isArray(j) ? j : j.abi); };
const ULN = 'tuple(uint64 confirmations, uint8 requiredDVNCount, uint8 optionalDVNCount, uint8 optionalDVNThreshold, address[] requiredDVNs, address[] optionalDVNs)';
const IF = {
  wrapper: abi('PolicyWrapperOZ4'),
  adapter: abi('ComplianceOFTAdapter'),
  receiver: abi('ReturnReceiver'),
  composer: abi('ArrivalComposerFX'),
  vlei: abi('VleiAttestationPolicy'),
  manager: new Interface([ // test-layerzero/AtelierPolicies.sol
    'function isAttached(address target) view returns (bool)',
    'function getPolicies(address target, bytes4 selector) view returns (address[])',
    'function getPolicyParameterNames(address target, bytes4 selector, address policy) view returns (bytes32[])',
  ]),
  rc: new Interface(['function requiredChecks(address target) view returns (string[])']),
  eb: new Interface([
    'function binding(address target) view returns (tuple(bool enabled, uint32 ttl, uint32 skew, bool singleUse))',
    'function isRange(address target) view returns (bool)',
  ]),
  tv: new Interface(['function seal() view returns (address)']),
  san: new Interface([ // test-layerzero/AtelierZkSanctionsWrapperPolicy.sol
    'function isConduit(address subject, address account) view returns (bool)',
    'function listsOf(address subject) view returns (tuple(address roots, bytes32 listId, uint32 maxRootAge, string label)[])',
    'function configOf(address subject) view returns (tuple(bool enabled, bool rangeMode))',
  ]),
  gate: new Interface([ // test-layerzero/BeneficiaryMirrorGate.sol
    'function relayer() view returns (address)', 'function foreignChainId() view returns (uint256)',
    'function arrivalSeal() view returns (address)', 'function arrivalWrapper() view returns (address)',
    'function ttl() view returns (uint32)', 'function skew() view returns (uint32)',
    'function transitMargin() view returns (uint32)', 'function quoteLen() view returns (uint16)',
    'event KeyMirrored(bytes32 indexed orgId, address indexed key, bool active)',
    'event ThresholdMirrored(bytes32 indexed orgId, uint256 threshold)',
  ]),
  endpoint: new Interface([ // EndpointV2 and MessageLibManager
    'function eid() view returns (uint32)',
    'function delegates(address oapp) view returns (address)',
    'function getSendLibrary(address sender, uint32 dstEid) view returns (address)',
    'function isDefaultSendLibrary(address sender, uint32 dstEid) view returns (bool)',
    'function getReceiveLibrary(address receiver, uint32 srcEid) view returns (address lib, bool isDefault)',
  ]),
  lib: new Interface([ // UlnBase and SendLibBase: the raw values set by the application, and the effective ULN config
    `function getAppUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`,
    `function getUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`,
    'function executorConfigs(address oapp, uint32 eid) view returns (uint32 maxMessageSize, address executor)',
  ]),
};
const GETTERS = {
  wrapper: ['underlying', 'name', 'symbol', 'decimals', 'owner', 'policyManager', 'paused'],
  adapter: ['endpoint', 'underlyingToken', 'policyWrapper', 'token', 'beneficiaryGate', 'owner', 'msgInspector', 'preCrime'],
  receiver: ['endpoint', 'adapter', 'wrapper', 'owner', 'trustedComposer'],
  composer: ['endpoint', 'adapter', 'wrapperEur', 'wrapperSgd', 'eurToken', 'sgdToken', 'router', 'poolFee', 'usdToken',
    'feeEurUsd', 'feeUsdSgd', 'quoteSigner', 'maxDeviationBps', 'complianceAdmin', 'rescueDelay', 'minReturnReceiveGas',
    'minReturnComposeGas', 'returnReceiver', 'operator', 'surplusSink'],
  gate: ['relayer', 'foreignChainId', 'arrivalSeal', 'arrivalWrapper', 'ttl', 'skew', 'transitMargin', 'quoteLen'],
  vlei: ['owner', 'policyManager'],
};
// The events replayed per kind of contract.
const EVENTS = {
  wrapper: [IF.wrapper, ['AddressRestricted', 'BalanceFrozen']],
  adapter: [IF.adapter, ['ComposerSet']],
  gate: [IF.gate, ['KeyMirrored', 'ThresholdMirrored']],
  vlei: [IF.vlei, ['VerifierSet']],
};
// A policy in a wrapper's list is recognised by a getter only its kind has.
const PROBES = [
  ['required-checks', IF.rc, 'requiredChecks', (s) => [s]],
  ['envelope-binding', IF.eb, 'binding', (s) => [s]],
  ['sanctions', IF.san, 'listsOf', (s) => [s]],
  ['vlei', IF.vlei, 'isVerifier', () => [ZERO]],
  ['validator', IF.tv, 'seal', () => []],
];

class Refusal extends Error {}
class RpcError extends Refusal {
  constructor(text, code, message) { super(text); this.code = code; this.rpcMessage = message; }
}
class Revert extends Error {}

const lc = (a) => String(a).toLowerCase();
const isAddr = (v) => typeof v === 'string' && /^0x[0-9a-f]{40}$/.test(v);
const hex = (n) => '0x' + BigInt(n).toString(16);
const rel = (p) => relative(ROOT, p) || p;
const PRUNED = /prun|histor|archive|not available|missing trie/i;

// An endpoint is named by its host only: a keyed provider carries its key in the URL path or query. A node's text goes
// through the one filter of the demo readers (server-text.mjs), told each endpoint this run opens: its URL becomes its
// host, its path, query, segments and query values of 8 characters or more are withheld; a node's text quoted in a
// refusal is then printable ASCII only (a newline, ESC, a C1 control, U+2028, a bidi override as "?"), 200 characters
// at most.
const hostOf = (url) => { try { return new URL(url).host; } catch { return 'an unparsable URL'; } };
const FILTER = textFilter();
// both endpoints (each PC_RPC value, or the default in its place) before any call: a node may echo the other's URL
for (const id of [SEP, ARB]) FILTER.add(process.env[`PC_RPC_${id}`] || DEFAULT_RPC[id]);
const scrub = (s) => FILTER.scrub(s);
const short = (s) => FILTER.printable(s, 200);

// ── arguments and files ─────────────────────────────────────────────────────────────────────────────────────────────
const USAGE = `usage: node scripts/demo/${NAME}.mjs [--partial] | --discover --out <file> | --snapshot <file> | --against <file>`
  + ` (final, --partial and --against take --after <chain id>:<block>, at most once per chain)`;

function parseArgs(argv) {
  const o = { partial: false, after: {} };
  let discover = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const file = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Refusal(`${a} needs a file; ${USAGE}`);
      return resolve(v);
    };
    if (a === '--discover' && !discover) discover = true;
    else if (a === '--partial' && !o.partial) o.partial = true;
    else if (a === '--out' && o.out === undefined) o.out = file();
    else if (a === '--snapshot' && o.snapshot === undefined) o.snapshot = file();
    else if (a === '--against' && o.against === undefined) o.against = file();
    else if (a === '--after') {
      const v = argv[++i];
      const m = /^(\d+):(\d+)$/.exec(v ?? '');
      const id = m ? Number(m[1]) : NaN;
      // the value is never printed: an argument typed by mistake may be a key the shell expanded
      if (!m || (id !== SEP && id !== ARB) || !Number.isSafeInteger(Number(m[2]))) {
        throw new Refusal(`--after needs <chain id>:<block> with the chain ${SEP} or ${ARB}, ${v === undefined ? 'and none follows' : `and argument ${i + 1} is not of that form (its value is not printed)`}; ${USAGE}`);
      }
      if (id in o.after) throw new Refusal(`--after is given twice for chain ${id}; ${USAGE}`);
      o.after[id] = Number(m[2]);
    } else throw new Refusal(`unexpected argument ${i + 1}, counted from 1 (its value is not printed); ${USAGE}`);
  }
  if (discover !== (o.out !== undefined)) throw new Refusal(`--discover and --out <file> go together; ${USAGE}`);
  const modes = [discover && 'discover', o.snapshot && 'snapshot', o.against && 'against'].filter(Boolean);
  if (modes.length > 1) throw new Refusal(`--${modes.join(' and --')} are separate runs; ${USAGE}`);
  if (o.partial && modes.length) throw new Refusal(`--partial applies to the comparison of the new generation only; ${USAGE}`);
  o.mode = modes[0] ?? 'compare';
  if (Object.keys(o.after).length && (o.mode === 'discover' || o.mode === 'snapshot')) {
    throw new Refusal(`--after applies to the comparisons (final, --partial, --against) only; ${USAGE}`);
  }
  return o;
}

// A path given on the command line (--against, --snapshot, --out) is named through shownPath() in a refusal and in a
// success line, and its error by its code: a key typed in its place, or a folder named by one, must not reach a log; fs's own message carries
// the whole path, and a JSON message may quote the file's text.
function readJson(path, what, given = false) {
  const named = given ? shownPath(path) : rel(path);
  if (!existsSync(path)) throw new Refusal(`${what} absent: ${named}`);
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) {
    throw new Refusal(`${what} unreadable (${named}): ${given ? e.code ?? 'not JSON' : e.message}`);
  }
}

/** The pin file: every predecessor and every successor an address (a successor may be null), the ten names present. */
function loadPin() {
  const pin = readJson(FILES.pin, 'pin file');
  const where = `pin file ${rel(FILES.pin)}`;
  for (const id of [SEP, ARB]) {
    const pred = pin?.predecessor?.[id];
    const succ = pin?.successor?.[id];
    // an address is per chain: the two checks below compare the successors with their own chain only
    const seen = new Map();
    if (!pred || typeof pred !== 'object' || !succ || typeof succ !== 'object') throw new Refusal(`${where}: no predecessor or successor block for chain ${id}`);
    for (const [k, v] of Object.entries(pred)) {
      if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Refusal(`${where}: predecessor ${id}.${k} is not an address`);
    }
    for (const [k, v] of Object.entries(succ)) {
      if (!REPLACED.some((r) => r.chain === id && r.name === k)) throw new Refusal(`${where}: successor ${id}.${k} is not one of the replaced contracts`);
      if (v === null) continue;
      if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Refusal(`${where}: successor ${id}.${k} is not an address`);
      // a successor that is a predecessor, or two successors at one address, on one chain, would make the parity a
      // tautology; the same address on the two chains is two contracts
      if (Object.values(pred).some((x) => lc(x) === lc(v))) throw new Refusal(`${where}: successor ${id}.${k} is a predecessor`);
      if (seen.has(lc(v))) throw new Refusal(`${where}: successors ${seen.get(lc(v))} and ${id}.${k} share one address`);
      seen.set(lc(v), `${id}.${k}`);
    }
  }
  for (const r of REPLACED) {
    if (!pin.predecessor[r.chain][r.name]) throw new Refusal(`${where}: no predecessor ${r.chain}.${r.name}`);
    if (!(r.name in pin.successor[r.chain])) throw new Refusal(`${where}: no successor entry ${r.chain}.${r.name}`);
  }
  return pin;
}

/** keccak256 of the new root AID, as R2b-9 pins it (the public tracker's convention keccak256(utf8(AID))). */
function loadNewRoot() {
  const c = readJson(FILES.vleiConfig, 'verifier configuration (the new root)');
  if (typeof c.rootAid !== 'string' || !c.rootAid) throw new Refusal(`verifier configuration ${rel(FILES.vleiConfig)}: no rootAid`);
  return keccak256(toUtf8Bytes(c.rootAid));
}

/** Every address of both trackers and the pin file (also inside a sentence), lower case: the conduit candidates. */
function addressesIn(...texts) {
  const out = new Set();
  for (const t of texts) for (const m of t.matchAll(/(?<![0-9a-zA-Z])0x[0-9a-fA-F]{40}(?![0-9a-zA-Z])/g)) out.add(lc(m[0]));
  out.delete(ZERO);
  return out;
}

/** Creation blocks the public tracker records, by chain and address: composersFromBlock, the vLEI policies' block. */
function knownBlocks(tracker) {
  const known = new Map();
  const put = (id, a, b) => {
    if (!Number.isInteger(Number(id)) || typeof a !== 'string' || !Number.isInteger(b) || b < 1) return;
    const k = `${Number(id)}:${lc(a)}`;
    known.set(k, Math.min(b, known.get(k) ?? b));
  };
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if ('composersFromBlock' in o) put(o.chainId, o.adapter, o.composersFromBlock);
    for (const v of Object.values(o)) walk(v);
  };
  walk(tracker);
  for (const side of ['source', 'destination']) {
    put(tracker?.[side]?.chainId, tracker?.[side]?.contracts?.VleiAttestationPolicy, tracker?.generation?.vlei?.[side]?.block);
  }
  return known;
}

// ── JSON-RPC ───────────────────────────────────────────────────────────────────────────────────────────────────────
// At most ch.limit requests per chain at once: reads run in parallel. An endpoint that answers "rate limit" halves the
// limit and pauses the whole chain, then the limit grows back one step per 25 answers; seven refusals of one request
// fail the run loudly.
const IN_FLIGHT = 8;
const ATTEMPTS = 7;
const pump = (ch) => {
  const wait = ch.pausedUntil - Date.now();
  if (wait > 0) { ch.timer ??= setTimeout(() => { ch.timer = null; pump(ch); }, wait); return; }
  while (ch.busy < ch.limit && ch.waiting.length) { ch.busy++; ch.waiting.shift()(); }
};
const acquire = (ch) => new Promise((ok) => { ch.waiting.push(ok); pump(ch); });
const release = (ch) => { ch.busy--; pump(ch); };
const throttled = (ch, attempt) => {
  ch.limit = Math.max(1, Math.floor(ch.limit / 2));
  ch.answers = 0;
  ch.pausedUntil = Math.max(ch.pausedUntil, Date.now() + 400 * 2 ** attempt * (1 + Math.random() / 2));
};
const answered = (ch) => { if (ch.limit < IN_FLIGHT && ++ch.answers % 25 === 0) ch.limit++; };

let rpcId = 0;
const RATE = /rate limit|too many requests|429/i;
async function post(ch, body, what) {
  await acquire(ch);
  try {
    let r;
    try {
      r = await fetch(ch.url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    } catch (e) { throw new Refusal(`RPC ${ch.host} unreachable (${what}): ${short(e.cause?.message ?? e.message)}`); }
    if (r.status === 429) return { limited: true };
    if (!r.ok) throw new Refusal(`RPC ${ch.host} answered HTTP ${r.status} to ${what}`);
    try { return { j: await r.json() }; } catch { throw new Refusal(`RPC ${ch.host} answered ${what} with something else than JSON`); }
  } finally { release(ch); }
}

async function rpc(ch, method, params) {
  for (let attempt = 1; ; attempt++) {
    const { limited, j } = await post(ch, { jsonrpc: '2.0', id: ++rpcId, method, params }, method);
    if (limited || (j?.error && RATE.test(String(j.error.message)))) {
      if (attempt === ATTEMPTS) throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered "rate limit" to ${method} ${ATTEMPTS} times`);
      throttled(ch, attempt);
      continue;
    }
    answered(ch);
    if (j?.error) {
      const m = String(j.error.message ?? '');
      throw new RpcError(`RPC ${ch.host} (chain ${ch.id}) ${method}: ${short(m)}`, j.error.code, m);
    }
    if (!j || !('result' in j)) throw new Refusal(`RPC ${ch.host} answered ${method} without a result`);
    return j.result;
  }
}

/** Several reads in one JSON-RPC batch request, so that one backend of a load-balanced gateway answers them all. The
 *  answers are matched by id, in any order (JSON-RPC 2.0, section 6). An answer that is not a list, an answer without
 *  an id or with an id asked for nothing or twice, a request left without its answer, and an error member (a result
 *  beside it included) are RPC errors. Returns the results in the order of `calls` ([method, params] each). */
async function rpcBatch(ch, calls) {
  const what = `a batch of ${calls.length} (${[...new Set(calls.map(([m]) => m))].join(', ')})`;
  for (let attempt = 1; ; attempt++) {
    const body = calls.map(([method, params]) => ({ jsonrpc: '2.0', id: ++rpcId, method, params }));
    const { limited, j } = await post(ch, body, what);
    const said = Array.isArray(j) ? j : [j];
    if (limited || said.some((a) => a?.error && RATE.test(String(a.error.message)))) {
      if (attempt === ATTEMPTS) throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered "rate limit" to ${what} ${ATTEMPTS} times`);
      throttled(ch, attempt);
      continue;
    }
    answered(ch);
    const broken = (why) => new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered ${what} ${why}`);
    if (!Array.isArray(j)) throw broken(j?.error ? `with one error instead of a list: ${short(j.error.message)}` : `with ${short(JSON.stringify(j))}, not a list`);
    const byId = new Map();
    for (const a of j) {
      if (!a || typeof a !== 'object' || a.id === undefined || a.id === null) throw broken(`with an answer without its id: ${short(JSON.stringify(a))}`);
      if (!body.some((m) => m.id === a.id)) throw broken(`with an answer to the id ${short(JSON.stringify(a.id))}, asked for nothing`);
      if (byId.has(a.id)) throw broken(`with two answers to the id ${a.id}`);
      byId.set(a.id, a);
    }
    return body.map((m) => {
      const a = byId.get(m.id);
      if (!a) throw broken(`without an answer to its ${m.method} (id ${m.id})`);
      if ('error' in a) {
        const msg = String(a.error?.message ?? '');
        throw new RpcError(`RPC ${ch.host} (chain ${ch.id}) ${m.method} in ${what}: ${short(msg || JSON.stringify(a.error))}${'result' in a ? ' (a result beside it)' : ''}`, a.error?.code, msg);
      }
      if (!('result' in a)) throw broken(`without a result for its ${m.method} (id ${m.id})`);
      return a.result;
    });
  }
}
const toInt = (v, what) => {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]+$/.test(v)) throw new Refusal(`${what}: not a number`);
  return Number(BigInt(v));
};
const isRevert = (e) => e instanceof RpcError && (e.code === 3 || /revert/i.test(e.rpcMessage));
const historyRefusal = (ch, e) => new Refusal(`history unavailable on ${ch.host} for chain ${ch.id} (${short(e.rpcMessage)}): pass an archive endpoint in PC_RPC_${ch.id}`);

async function openChain(id) {
  const url = process.env[`PC_RPC_${id}`] || DEFAULT_RPC[id];
  const ch = { id, url, host: hostOf(url), busy: 0, waiting: [], limit: IN_FLIGHT, pausedUntil: 0, answers: 0, timer: null };
  const said = toInt(await rpc(ch, 'eth_chainId', []), `chain id from ${ch.host}`);
  if (said !== id) throw new Refusal(`the RPC for chain ${id} (${ch.host}) answers chain ${said}`);
  return ch;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const k = next++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// Normalised values: addresses and bytes in lower case, integers as decimal strings, structs as named objects.
function norm(type, v) {
  if (type.baseType === 'tuple') return Object.fromEntries(type.components.map((c, i) => [c.name || String(i), norm(c, v[i])]));
  if (type.baseType === 'array') return [...v].map((x) => norm(type.arrayChildren, x));
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string' && (type.baseType === 'address' || type.baseType.startsWith('bytes'))) return lc(v);
  return v;
}

// The pin names of the contracts, for the messages: an address alone is hard to place.
const NAMES = new Map();
const named = (a) => (NAMES.has(lc(a)) ? `${lc(a)} (${NAMES.get(lc(a))})` : lc(a));

/** Whether the address has code at the block read, asked once per address and chain. */
function codeAtRead(ch, addr) {
  ch.codeAtRead ??= new Map();
  if (!ch.codeAtRead.has(lc(addr))) ch.codeAtRead.set(lc(addr), hasCode(ch, addr, ch.block));
  return ch.codeAtRead.get(lc(addr));
}

/** One getter at the chain's block. An execution revert, or "0x" from a contract (a fallback that answers nothing), is
 *  a Revert: the contract has no such getter. A result that is not hex, "0x" from an address without code at that block
 *  (a wrong address, or state the endpoint no longer serves), or hex data that does not decode to the getter's return
 *  type, is an RPC error: read as a revert, it would move a kind probe on to the next kind, or to "other". */
async function call(ch, iface, to, fn, args = []) {
  const f = iface.getFunction(fn);
  const where = `RPC ${ch.host} (chain ${ch.id}) eth_call ${fn}() on ${named(to)} at block ${ch.block}`;
  let out;
  try { out = await rpc(ch, 'eth_call', [{ to, data: iface.encodeFunctionData(f, args) }, ch.tag]); } catch (e) {
    if (isRevert(e)) throw new Revert(fn);
    if (e instanceof RpcError) throw new RpcError(`${where}: ${short(e.rpcMessage)}`, e.code, e.rpcMessage);
    throw e;
  }
  if (typeof out !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(out)) throw new Refusal(`${where} answered something that is not hex data of whole bytes (not printed)`);
  if (out === '0x') {
    if (await codeAtRead(ch, to)) throw new Revert(fn);
    throw new Refusal(`${where} answered "0x", and the endpoint reports no code there at that block: a wrong address, or state the endpoint no longer serves (pass an archive endpoint in PC_RPC_${ch.id})`);
  }
  // ethers defers some decode errors (an address word above 160 bits) to the first access of the value: the values are
  // normalised inside the try, so that such an answer is refused here, never thrown later as a stack
  try {
    const res = iface.decodeFunctionResult(f, out);
    return f.outputs.length === 1 ? norm(f.outputs[0], res[0]) : Object.fromEntries(f.outputs.map((o, i) => [o.name || String(i), norm(o, res[i])]));
  } catch (e) {
    throw new Refusal(`${where} answered ${short(out)}, which does not decode as (${f.outputs.map((o) => o.format()).join(', ')}): ${short(e.shortMessage ?? e.message)}`);
  }
}
async function tryCall(ch, iface, to, fn, args) {
  try { return await call(ch, iface, to, fn, args); } catch (e) { if (e instanceof Revert) return undefined; throw e; }
}

/** An eth_getCode answer read as "code" or "no code": null, a number or a string that is not hex is a broken answer. */
function codeIn(ch, addr, block, code) {
  if (typeof code !== 'string' || !/^0x[0-9a-fA-F]*$/.test(code)) {
    throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered eth_getCode for ${addr} at block ${block} with ${short(JSON.stringify(code))}, not hex`);
  }
  return !/^0x0*$/.test(code);
}
const codeError = (ch, e) => (e instanceof RpcError && PRUNED.test(e.rpcMessage) ? historyRefusal(ch, e) : e);

async function hasCode(ch, addr, block) {
  let code;
  try { code = await rpc(ch, 'eth_getCode', [addr, hex(block)]); } catch (e) { throw codeError(ch, e); }
  return codeIn(ch, addr, block, code);
}

/** A contract older than the corridor on the chain: the LayerZero endpoint its predecessor adapter names, read once. */
function endpointOf(ctx, id) {
  ctx.endpoints[id] ??= (async () => {
    const adapter = lc(ctx.pin.predecessor[id][ADAPTER_OF[id]]);
    let ep;
    try { ep = await call(ctx.chains[id], IF.adapter, adapter, 'endpoint'); } catch (e) {
      if (!(e instanceof Revert)) throw e;
    }
    if (!isAddr(ep) || ep === ZERO) throw new Refusal(`chain ${id}: the LayerZero endpoint cannot be read through ${ADAPTER_OF[id]} ${adapter}`);
    return ep;
  })();
  return ctx.endpoints[id];
}

/** The first block with code at the address, by bisection (the code is present at the block read). The answer is
 *  probed again, with the block before it: two load-balanced nodes that disagree would otherwise move the start of the
 *  replay past events without a word. The "no code" before it is trusted only if the LayerZero endpoint, older than
 *  the corridor, has code there: an endpoint that prunes state answers "0x" for every address below its horizon. The
 *  three witnesses (the address at the block before and at the block found, the endpoint at the block before) go out in
 *  one batch request, so that one backend of a load-balanced gateway answers all three. */
async function creationBlock(ctx, ch, addr) {
  let lo = 0;
  let hi = ch.block;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (await hasCode(ch, addr, mid)) hi = mid; else lo = mid + 1;
  }
  const inconsistent = () => new Refusal(`${ch.host} (chain ${ch.id}) answers inconsistently about the code of ${addr} at block ${hi}; pass another archive endpoint in PC_RPC_${ch.id}`);
  if (hi === 0) {
    if (!(await hasCode(ch, addr, 0))) throw inconsistent();
    return 0;
  }
  const ep = await endpointOf(ctx, ch.id);
  const probes = [[addr, hi - 1], [addr, hi], [ep, hi - 1]];
  let codes;
  try { codes = await rpcBatch(ch, probes.map(([x, b]) => ['eth_getCode', [x, hex(b)]])); } catch (e) { throw codeError(ch, e); }
  const [before, at, endpointBefore] = probes.map(([x, b], i) => codeIn(ch, x, b, codes[i]));
  if (before || !at) throw inconsistent();
  if (!endpointBefore) {
    throw new Refusal(`history unavailable on ${ch.host} for chain ${ch.id}: ${addr} has no code before block ${hi}, nor has the LayerZero endpoint ${ep} (older than the corridor) at block ${hi - 1}, so the state there is pruned; pass an archive endpoint in PC_RPC_${ch.id}`);
  }
  return hi;
}

/** eth_getLogs from `from` to the block read, in pages under the cap; a page refused for its size is split. */
async function scanLogs(ch, addresses, topics, from) {
  const logs = [];
  const fetchRange = async (a, b) => {
    let got;
    try {
      got = await rpc(ch, 'eth_getLogs', [{ address: addresses, topics: [topics], fromBlock: hex(a), toBlock: hex(b) }]);
    } catch (e) {
      if (!(e instanceof RpcError)) throw e;
      if (PRUNED.test(e.rpcMessage)) throw historyRefusal(ch, e);
      if (b - a + 1 <= MIN_PAGE) throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) refuses a log query of ${b - a + 1} blocks: ${short(e.rpcMessage)}`);
      const step = Math.ceil((b - a + 1) / 4);
      for (let x = a; x <= b; x += step) await fetchRange(x, Math.min(x + step - 1, b));
      return;
    }
    if (!Array.isArray(got)) throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered eth_getLogs without a list`);
    // a log's address picks the contract it belongs to: one that is not an address is refused, never dropped; so is a
    // log whose topic0 is outside the queried set (or that has none), and one whose removed field is present and not a
    // boolean. A log with removed true (a reorganised block) is dropped; one without the field is kept.
    const queried = new Set(topics.map(lc));
    for (const l of got) {
      if (!l || typeof l !== 'object' || typeof l.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(l.address)) {
        throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered eth_getLogs with a log whose address is not an address (not printed)`);
      }
      if (!Array.isArray(l.topics) || typeof l.topics[0] !== 'string' || !queried.has(lc(l.topics[0]))) {
        throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered eth_getLogs with a log of ${l.address} whose topic0 is outside the queried set (not printed)`);
      }
      if (Object.hasOwn(l, 'removed') && typeof l.removed !== 'boolean') {
        throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered eth_getLogs with a log of ${l.address} whose removed field is not a boolean (not printed)`);
      }
    }
    logs.push(...got.filter((l) => l.removed !== true));
  };
  const pages = [];
  for (let a = from; a <= ch.block; a += PAGE) pages.push([a, Math.min(a + PAGE - 1, ch.block)]);
  await pool(pages, IN_FLIGHT, ([a, b]) => fetchRange(a, b));
  console.log(`chain ${ch.id}: events replayed from block ${from} to ${ch.block} (${pages.length} page(s), ${logs.length} event(s))`);
  return logs.map((l) => ({ ...l, block: toInt(l.blockNumber, 'log block'), index: toInt(l.logIndex, 'log index') }))
    .sort((x, y) => x.block - y.block || x.index - y.index);
}

// ── reading one generation ─────────────────────────────────────────────────────────────────────────────────────────
// A fact is a labelled value. Sets are {set: [...]}, compared without order. A fact whose label starts with "policy "
// belongs to one policy of a wrapper's list: --partial treats it as pending while that policy is not in the new list.

/** Replays the events of every contract of `entries` that has some, one paged scan per chain. */
async function replayEvents(ctx, entries) {
  await Promise.all([SEP, ARB].map(async (id) => {
    const mine = entries.filter((e) => e.chain === id && EVENTS[e.kind]);
    if (!mine.length) return;
    const ch = ctx.chains[id];
    await Promise.all(mine.map(async (e) => {
      const known = ctx.known.get(`${id}:${e.address}`);
      e.from = known !== undefined ? Math.min(known, ch.block) : await creationBlock(ctx, ch, e.address);
    }));
    const topics = [...new Set(mine.flatMap((e) => EVENTS[e.kind][1].map((n) => EVENTS[e.kind][0].getEvent(n).topicHash)))];
    const logs = await scanLogs(ch, [...new Set(mine.map((e) => e.address))], topics, Math.min(...mine.map((e) => e.from)));
    for (const e of mine) {
      const [iface, names] = EVENTS[e.kind];
      // the topics queried for this kind of contract; a log of another kind's topic at its address is not its event
      const own = new Map(names.map((n) => [iface.getEvent(n).topicHash, n]));
      ctx.events.set(`${id}:${e.address}`, logs.filter((l) => lc(l.address) === e.address && l.block >= e.from && own.has(lc(l.topics?.[0]))).map((l) => {
        const name = own.get(lc(l.topics[0]));
        try {
          const p = iface.parseLog({ topics: l.topics, data: l.data });
          if (p?.name !== name) throw new Error(`read as ${p?.name ?? 'nothing'}`);
          return { name, args: p.fragment.inputs.map((t, i) => norm(t, p.args[i])) };
        } catch (err) {
          throw new Refusal(`chain ${id}: a ${name} log (topic ${lc(l.topics[0])}) of ${e.name} ${e.address} at block ${l.block}, index ${l.index}, does not decode (${short(err.shortMessage ?? err.message)}); an event is never dropped`);
        }
      }));
    }
  }));
}

/** The kind of a policy, probed once per chain; a probe that fails on an RPC error is never kept as an answer. */
function kindOf(ctx, ch, policy, subject) {
  const k = `${ch.id}:${policy}`;
  if (!ctx.kinds.has(k)) {
    const probe = (async () => {
      for (const [name, iface, fn, args] of PROBES) {
        if (await tryCall(ch, iface, policy, fn, args(subject)) !== undefined) return name;
      }
      return 'other';
    })();
    ctx.kinds.set(k, probe);
    probe.catch(() => { if (ctx.kinds.get(k) === probe) ctx.kinds.delete(k); });
  }
  return ctx.kinds.get(k);
}

async function conduitsOf(ctx, get, iface, policy, subject) {
  const hits = await pool([...ctx.candidates], 8, async (a) => ((await get(iface, policy, 'isConduit', [subject, a])) === true ? a : null));
  return hits.filter(Boolean).sort();
}

/** The facts of one contract. On the old side a getter that reverts is an error (the pin names another contract). */
async function factsOf(ctx, e) {
  const ch = ctx.chains[e.chain];
  const a = e.address;
  const strict = e.side === 'old';
  const get = async (iface, to, fn, args = []) => {
    try { return await call(ch, iface, to, fn, args); } catch (err) {
      if (!(err instanceof Revert)) throw err;
      if (strict) throw new Refusal(`${e.name} ${a} on chain ${e.chain}: ${fn}() reverted; the pin names another contract`);
      return 'reverted';
    }
  };
  const f = {};
  const meta = { policies: [] };
  // a struct is compared field by field; a getter that reverted stays one value
  const spread = (label, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) f[`${label}.${k}`] = x;
    else f[label] = v;
  };
  for (const [g, v] of await Promise.all(GETTERS[e.kind].map(async (g) => [g, await get(IF[e.kind], a, g)]))) f[g] = v;
  const events = ctx.events.get(`${e.chain}:${a}`) ?? [];
  const replay = (name, keyOf) => {
    const state = new Map();
    for (const x of events.filter((y) => y.name === name)) state.set(JSON.stringify(keyOf(x.args)), x.args);
    return [...state.values()];
  };

  if (e.kind === 'wrapper') {
    const mgr = f.policyManager;
    const lists = {};
    for (const [sel, id] of SELECTORS) lists[sel] = isAddr(mgr) && mgr !== ZERO ? await get(IF.manager, mgr, 'getPolicies', [a, id]) : [];
    if (isAddr(mgr) && mgr !== ZERO) f.isAttached = await get(IF.manager, mgr, 'isAttached', [a]);
    for (const [sel] of SELECTORS) f[`policies ${sel}`] = lists[sel];
    const tags = new Map();
    const count = {};
    for (const [sel] of SELECTORS) {
      for (const p of Array.isArray(lists[sel]) ? lists[sel] : []) {
        if (tags.has(p)) continue;
        const kind = await kindOf(ctx, ch, p, a);
        count[kind] = (count[kind] ?? 0) + 1;
        tags.set(p, { kind, tag: `policy ${kind}${count[kind] > 1 ? ` #${count[kind]}` : ''}` });
      }
    }
    for (const [p, { kind, tag }] of tags) {
      for (const [sel, id] of SELECTORS) {
        if (lists[sel].includes(p)) f[`${tag}: parameter names ${sel}`] = await get(IF.manager, mgr, 'getPolicyParameterNames', [a, id, p]);
      }
      const m = { policy: p, kind };
      if (kind === 'required-checks') f[`${tag}: requiredChecks`] = await get(IF.rc, p, 'requiredChecks', [a]);
      if (kind === 'envelope-binding') {
        spread(`${tag}: binding`, await get(IF.eb, p, 'binding', [a]));
        f[`${tag}: isRange`] = await get(IF.eb, p, 'isRange', [a]);
      }
      if (kind === 'sanctions' || kind === 'vlei') {
        const iface = kind === 'sanctions' ? IF.san : IF.vlei;
        spread(`${tag}: configOf`, await get(iface, p, 'configOf', [a]));
        if (kind === 'sanctions') f[`${tag}: listsOf`] = await get(IF.san, p, 'listsOf', [a]);
        m.conduits = await conduitsOf(ctx, get, iface, p, a);
        f[`${tag}: conduits`] = { set: m.conduits };
      }
      meta.policies.push(m);
    }
    meta.restricted = replay('AddressRestricted', ([acct]) => acct).filter(([, on]) => on).map(([acct]) => acct).sort();
    meta.frozen = replay('BalanceFrozen', ([acct]) => acct).filter(([, amount]) => amount !== '0').map(([acct, amount]) => [acct, amount]).sort();
    f['restricted accounts (AddressRestricted replay)'] = { set: meta.restricted };
    f['frozen balances (BalanceFrozen replay)'] = { set: meta.frozen };
  }

  if (e.kind === 'adapter') {
    const remote = await remoteEid(ctx, e.chain);
    const peer = await get(IF.adapter, a, 'peers', [remote]);
    f[`peers(${remote})`] = typeof peer === 'string' && /^0x0{24}[0-9a-f]{40}$/.test(peer) ? '0x' + peer.slice(26) : peer;
    const ep = f.endpoint;
    if (isAddr(ep)) {
      f.delegate = await get(IF.endpoint, ep, 'delegates', [a]);
      f.sendLibrary = await get(IF.endpoint, ep, 'getSendLibrary', [a, remote]);
      f.isDefaultSendLibrary = await get(IF.endpoint, ep, 'isDefaultSendLibrary', [a, remote]);
      spread('getReceiveLibrary', await get(IF.endpoint, ep, 'getReceiveLibrary', [a, remote]));
      if (isAddr(f.sendLibrary)) {
        f['send ULN config (raw getAppUlnConfig)'] = await get(IF.lib, f.sendLibrary, 'getAppUlnConfig', [a, remote]);
        f['executorConfigs (raw)'] = await get(IF.lib, f.sendLibrary, 'executorConfigs', [a, remote]);
      }
      const recvLib = f['getReceiveLibrary.lib'];
      if (isAddr(recvLib)) f['receive ULN config (raw getAppUlnConfig)'] = await get(IF.lib, recvLib, 'getAppUlnConfig', [a, remote]);
    }
    f['enforcedOptions SEND'] = await get(IF.adapter, a, 'enforcedOptions', [remote, 1]);
    f['enforcedOptions SEND_AND_CALL'] = await get(IF.adapter, a, 'enforcedOptions', [remote, 2]);
    meta.composers = replay('ComposerSet', ([c]) => c).filter(([, on]) => on).map(([c]) => c).sort();
    f['composers (ComposerSet replay)'] = { set: meta.composers };
  }

  if (e.kind === 'gate') {
    // the required check codes: a private string[] at slot 2, its elements from keccak256(2), read word for word
    // a word is "0x" and 64 hex digits: null, "0x", a quantity without its leading zeros or a longer string is broken
    const word = async (slot) => {
      const w = await rpc(ch, 'eth_getStorageAt', [a, toBeHex(slot, 32), ch.tag]);
      if (typeof w !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(w)) {
        throw new Refusal(`RPC ${ch.host} (chain ${ch.id}) answered eth_getStorageAt for ${named(a)} slot ${toBeHex(slot, 32)} at block ${ch.block} with ${short(JSON.stringify(w))}, not a word of 64 hex digits`);
      }
      return lc(w);
    };
    const words = [await word(2n)];
    const n = BigInt(words[0]);
    if (n > 64n) words.push('more than 64 elements: not read');
    else {
      const base = BigInt(keccak256(toBeHex(2n, 32)));
      for (let i = 0n; i < n; i++) {
        const w = await word(base + i);
        words.push(w);
        if (BigInt(w) & 1n) { // a long string: its bytes sit at keccak256(the element's slot)
          const data = BigInt(keccak256(toBeHex(base + i, 32)));
          const len = (BigInt(w) - 1n) / 2n;
          for (let j = 0n; j < (len + 31n) / 32n && j < 64n; j++) words.push(await word(data + j));
        }
      }
    }
    f['codes storage (slot 2 and its elements)'] = words;
    meta.keys = replay('KeyMirrored', ([org, key]) => [org, key]).filter(([, , on]) => on).map(([org, key]) => [org, key]);
    meta.thresholds = replay('ThresholdMirrored', ([org]) => org).filter(([, t]) => t !== '0');
    f['mirror keys (KeyMirrored replay)'] = { set: meta.keys };
    f['thresholds (ThresholdMirrored replay)'] = { set: meta.thresholds };
  }

  if (e.kind === 'vlei') {
    meta.verifiers = replay('VerifierSet', ([v]) => v).filter(([, on]) => on).map(([v]) => v).sort();
    f['verifiers (VerifierSet replay)'] = { set: meta.verifiers };
  }
  return { facts: f, meta };
}

/** The endpoint id of the other chain, read on its endpoint (the one its predecessor adapter names). */
function remoteEid(ctx, id) {
  const other = id === SEP ? ARB : SEP;
  ctx.eids[other] ??= (async () => {
    const ch = ctx.chains[other];
    const adapter = lc(ctx.pin.predecessor[other][ADAPTER_OF[other]]);
    try {
      return Number(await call(ch, IF.endpoint, await call(ch, IF.adapter, adapter, 'endpoint'), 'eid'));
    } catch (e) {
      if (e instanceof Revert) throw new Refusal(`chain ${other}: the endpoint id cannot be read through ${ADAPTER_OF[other]} ${adapter}`);
      throw e;
    }
  })();
  return ctx.eids[other];
}

/** Reads the facts of `entries` ({chain, name, kind, address, side}) at the chains' blocks. */
async function readAll(ctx, entries) {
  await replayEvents(ctx, entries);
  const facts = await Promise.all(entries.map((e) => factsOf(ctx, e)));
  return new Map(entries.map((e, i) => [`${e.side}:${e.name}`, facts[i]]));
}

// ── comparison ─────────────────────────────────────────────────────────────────────────────────────────────────────
// The pending marker is the reader's own object, never a string: a value read on chain ("pending:<NAME>" included) is
// compared as any other value.
class Pending {
  constructor(name) { this.pending = name; }
}
function mapValue(v, M, P) {
  if (typeof v === 'string') return M.get(v) ?? (P.has(v) ? new Pending(P.get(v)) : v);
  if (Array.isArray(v)) return v.map((x) => mapValue(x, M, P));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapValue(x, M, P)]));
  return v;
}
const canonical = (v) => {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, canonical(x)]));
    if (Array.isArray(o.set)) o.set = [...o.set].sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
    return o;
  }
  return v;
};
const show = (v) => { const s = JSON.stringify(canonical(v)) ?? 'absent'; return s.length > 400 ? `${s.slice(0, 400)}...` : s; };
const same = (x, y) => JSON.stringify(canonical(x)) === JSON.stringify(canonical(y));
/** The names of the successors a value waits for: the Pending markers mapValue put in it. */
const pendingIn = (v) => {
  const out = new Set();
  const walk = (x) => {
    if (x instanceof Pending) out.add(x.pending);
    else if (x && typeof x === 'object') Object.values(x).forEach(walk);
  };
  walk(v);
  return [...out];
};

/** Compares the expected facts with the facts read; prints each difference and each pending fact, returns the counts. */
function compare(name, expected, actual, partial) {
  let diffs = 0;
  let pending = 0;
  const diff = (label, text) => { diffs++; console.log(`  DIFF  ${name}: ${label}: ${text}`); };
  const pend = (label, why) => { pending++; console.log(`  pending  ${name}: ${label} (${why})`); };
  for (const label of [...new Set([...Object.keys(expected), ...Object.keys(actual)])]) {
    const e = expected[label];
    const a = actual[label];
    if (e === undefined) { diff(label, `not in the model, read ${show(a)}`); continue; }
    if (a === undefined) {
      if (partial && label.startsWith('policy ')) pend(label, 'its policy is not in the new list yet');
      else diff(label, `expected ${show(e)}, absent`);
      continue;
    }
    if (label.startsWith('policies ') && Array.isArray(e) && Array.isArray(a)) {
      const prefix = a.length <= e.length && a.every((x, i) => x === e[i]);
      if (prefix && a.length === e.length) continue;
      if (prefix && partial) pend(label, `${a.length} of ${e.length} installed, a prefix of the model's list`);
      else diff(label, `expected ${show(e)}, read ${show(a)}`);
      continue;
    }
    // in final mode nothing is pending: a fact that waits for a successor not recorded is a difference
    const waits = pendingIn(e);
    if (waits.length) {
      if (partial) pend(label, `waits for the successor of ${waits.join(', ')}`);
      else diff(label, `waits for the successor of ${waits.join(', ')}, which the pin file does not record`);
      continue;
    }
    if (!same(e, a)) diff(label, `expected ${show(e)}, read ${show(a)}`);
  }
  return { diffs, pending };
}

// ── modes ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// path is --snapshot's or --out's: named as readJson names a given path
function writeRecord(path, data) {
  try { writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); } catch (e) {
    throw new Refusal(e.code === 'EEXIST' ? `${shownPath(path)} already exists: a record is never overwritten` : `cannot write ${shownPath(path)}: ${e.code ?? 'an error'}`);
  }
}
const readAt = (ctx) => Object.fromEntries([SEP, ARB].map((id) => [id, { block: ctx.chains[id].block, host: ctx.chains[id].host }]));
const oldEntries = (pin) => REPLACED.map((r) => ({ ...r, side: 'old', address: lc(pin.predecessor[r.chain][r.name]) }));

async function requireCode(ctx, entries) {
  await Promise.all(entries.map(async (e) => {
    if (!(await hasCode(ctx.chains[e.chain], e.address, ctx.chains[e.chain].block))) {
      throw new Refusal(`${e.name} ${e.address}: no code on chain ${e.chain} at block ${ctx.chains[e.chain].block}`);
    }
  }));
}

// The receive ULN exception of owner batch 19 (2026-12-12): the new adapter pair sets optional DVN count 255 (explicitly
// none) on both sides, while the live destination adapter's receive side holds 0 (it inherits LayerZero's default), as
// the public tracker's live wiring block records it beside a dated note (wiring.destination.receiveOptionalDVNCount, the
// number 0). Granted on the destination pair's receive side only, and only when both configs say "no optional DVN" (an
// empty list, threshold 0) and every other field is equal; anything else stays a difference. The tracker's field speaks
// for the predecessor adapter on Arbitrum Sepolia only: wiring.destination must carry chainId 421614 (the number) and,
// as its adapter, the pin's predecessor RECV_ADAPTER_EUR (compared in lower case). And "inherits" is read, not assumed:
// the old adapter's effective receive config, as its receive library merges it with LayerZero's default
// (getUlnConfig(old adapter, remote eid) at the block read), must say "no optional DVN" too; a default that gained an
// optional DVN makes the old adapter wait for it while the new one does not. A getUlnConfig that reverts grants nothing.
const RECV_ULN = 'receive ULN config (raw getAppUlnConfig)';
const EXCEPTION = "0 inherited, 255 explicit, by the tracker's dated note";
async function receiveUlnException(ctx, old, nw, oldFacts, expected, actual) {
  const live = ctx.wiring?.destination;
  if (old.chain !== ARB || old.kind !== 'adapter' || !live || typeof live !== 'object' || live.chainId !== ARB) return null;
  // old.address is the pin's predecessor RECV_ADAPTER_EUR, in lower case
  if (typeof live.adapter !== 'string' || lc(live.adapter) !== old.address) return null;
  if (typeof live.receiveOptionalDVNCount !== 'number' || live.receiveOptionalDVNCount !== 0) return null;
  const e = expected[RECV_ULN];
  const a = actual[RECV_ULN];
  const none = (c, count) => c && typeof c === 'object' && !Array.isArray(c) && c.optionalDVNCount === count
    && c.optionalDVNThreshold === '0' && Array.isArray(c.optionalDVNs) && c.optionalDVNs.length === 0;
  if (!none(e, '0') || !none(a, '255')) return null;
  if (!same({ ...e, optionalDVNCount: null }, { ...a, optionalDVNCount: null })) return null;
  const recvLib = oldFacts['getReceiveLibrary.lib'];
  if (!isAddr(recvLib)) return null;
  const ch = ctx.chains[ARB];
  const effective = await tryCall(ch, IF.lib, recvLib, 'getUlnConfig', [old.address, await remoteEid(ctx, ARB)]);
  if (!none(effective, '0')) return null;
  return `  EXCEPTION  ${old.name} (chain ${old.chain}): ${RECV_ULN}: optional DVN count 0 on the old adapter ${old.address} (its effective config, getUlnConfig on ${recvLib} at block ${ch.block}, holds no optional DVN), 255 on the new adapter ${nw.address}: ${EXCEPTION} (${rel(FILES.publicTracker)}, wiring.destination.receiveOptionalDVNCount)`;
}

async function runCompare(ctx, o) {
  const { pin, M, P } = ctx;
  let diffs = 0;
  let pending = 0;
  const pairs = [];
  for (const r of REPLACED) {
    const succ = pin.successor[r.chain][r.name];
    if (succ === null) {
      if (o.partial) { pending++; console.log(`  pending  ${r.name} (chain ${r.chain}): no successor recorded yet`); } else {
        diffs++;
        console.log(`  DIFF  ${r.name} (chain ${r.chain}): no successor recorded in the pin file`);
      }
      continue;
    }
    const old = { ...r, side: 'old', address: lc(pin.predecessor[r.chain][r.name]) };
    const nw = { ...r, side: 'new', address: lc(succ) };
    if (!(await hasCode(ctx.chains[r.chain], nw.address, ctx.chains[r.chain].block))) {
      diffs++;
      console.log(`  DIFF  ${r.name} (chain ${r.chain}): no code at the successor ${nw.address}`);
      continue;
    }
    pairs.push([old, nw]);
  }
  await requireCode(ctx, pairs.map(([old]) => old));
  const facts = await readAll(ctx, pairs.flat());
  for (const [old, nw] of pairs) {
    console.log(`== ${old.name} (chain ${old.chain}): ${old.address} -> ${nw.address}`);
    const expected = mapValue(facts.get(`old:${old.name}`).facts, M, P);
    if (old.kind === 'wrapper') expected.paused = false;
    for (const label of Object.keys(expected)) if (/^policy vlei( #\d+)?: configOf\.rootAid$/.test(label)) expected[label] = ctx.newRoot;
    const actual = facts.get(`new:${nw.name}`).facts;
    const excepted = await receiveUlnException(ctx, old, nw, facts.get(`old:${old.name}`).facts, expected, actual);
    if (excepted) { console.log(excepted); expected[RECV_ULN] = actual[RECV_ULN]; }
    const c = compare(old.name, expected, actual, o.partial);
    diffs += c.diffs;
    pending += c.pending;
  }
  return { diffs, pending };
}

async function runSnapshot(ctx, o) {
  const entries = oldEntries(ctx.pin);
  await requireCode(ctx, entries);
  const facts = await readAll(ctx, entries);
  const contracts = Object.fromEntries(entries.map((e) => [e.name, { chain: e.chain, address: e.address, facts: facts.get(`old:${e.name}`).facts }]));
  writeRecord(o.snapshot, { record: 'configuration of the old generation', generation: ctx.pin.generation ?? null, taken_at: new Date().toISOString(), read: readAt(ctx), contracts });
  console.log(`${NAME}: snapshot of the old generation written (${entries.length} contracts): ${shownPath(o.snapshot)}`);
}

async function runAgainst(ctx, snapshot) {
  const entries = oldEntries(ctx.pin);
  const recorded = snapshot?.contracts;
  for (const e of entries) {
    if (lc(recorded?.[e.name]?.address) !== e.address || typeof recorded[e.name].facts !== 'object') {
      throw new Refusal(`the snapshot does not record ${e.name} ${e.address} as the pin file names it`);
    }
  }
  await requireCode(ctx, entries);
  const facts = await readAll(ctx, entries);
  let diffs = 0;
  for (const e of entries) {
    console.log(`== ${e.name} (chain ${e.chain}): ${e.address}, against the snapshot taken at ${snapshot.taken_at ?? 'an unknown time'}`);
    diffs += compare(e.name, recorded[e.name].facts, facts.get(`old:${e.name}`).facts, false).diffs;
  }
  return { diffs, pending: 0 };
}

async function runDiscover(ctx, o) {
  const entries = oldEntries(ctx.pin);
  await requireCode(ctx, entries);
  const facts = await readAll(ctx, entries);
  const chains = {};
  let stop = 0;
  for (const id of [SEP, ARB]) {
    const c = { mirror_gates: [], vlei_verifiers: [], adapter_composers: [], wrapper_restrictions: [], conduits: [] };
    for (const e of entries.filter((x) => x.chain === id)) {
      const { meta } = facts.get(`old:${e.name}`);
      if (e.kind === 'gate') {
        c.mirror_gates.push({ contract: e.name, address: e.address, keys: meta.keys.map(([orgId, key]) => ({ orgId, key })),
          thresholds: meta.thresholds.map(([orgId, threshold]) => ({ orgId, threshold })) });
      }
      if (e.kind === 'vlei') c.vlei_verifiers.push({ contract: e.name, policy: e.address, verifiers: meta.verifiers });
      if (e.kind === 'adapter') c.adapter_composers.push({ contract: e.name, adapter: e.address, composers: meta.composers });
      if (e.kind === 'wrapper') {
        c.wrapper_restrictions.push({ contract: e.name, wrapper: e.address, restricted: meta.restricted, frozen: meta.frozen.map(([account, amount]) => ({ account, amount })) });
        if (meta.restricted.length || meta.frozen.length) {
          stop++;
          console.log(`  STOP  ${e.name} ${e.address}: ${meta.restricted.length} restricted account(s), ${meta.frozen.length} frozen balance(s)`);
        }
        for (const p of meta.policies.filter((x) => x.conduits)) {
          c.conduits.push({ role: p.kind === 'vlei' ? 'vlei' : 'sanctions', policy: p.policy, subject: e.address, subject_contract: e.name, conduits: p.conduits, count: p.conduits.length });
        }
      }
    }
    chains[id] = c;
  }
  if (stop) {
    console.log(`${NAME}: stop: the copy needs the owner (an old wrapper carries a restriction or a freeze); no file written`);
    return 1;
  }
  writeRecord(o.out, {
    record: 'discovery of what no getter gives (addresses only)', generation: ctx.pin.generation ?? null, read: readAt(ctx),
    probe: { candidates: ctx.candidates.size, sources: [rel(FILES.privateTracker), rel(FILES.publicTracker), rel(FILES.pin)] }, chains,
  });
  for (const [id, c] of Object.entries(chains)) {
    console.log(`chain ${id}: ${c.mirror_gates.reduce((n, g) => n + g.keys.length, 0)} mirror key(s), ${c.vlei_verifiers.reduce((n, v) => n + v.verifiers.length, 0)} verifier(s), ${c.adapter_composers.reduce((n, x) => n + x.composers.length, 0)} composer(s), ${c.conduits.map((x) => `${x.role} ${x.subject_contract} ${x.count} conduit(s)`).join(', ') || 'no conduit'}`);
  }
  console.log(`${NAME}: discovery written (${ctx.candidates.size} addresses probed for conduits): ${shownPath(o.out)}`);
  return 0;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const pin = loadPin();
  const texts = [FILES.privateTracker, FILES.publicTracker].map((p) => { readJson(p, 'tracker'); return readFileSync(p, 'utf8'); });
  const publicTracker = JSON.parse(texts[1]);
  const newRoot = o.mode === 'compare' ? loadNewRoot() : null;
  const snapshot = o.mode === 'against' ? readJson(o.against, 'snapshot', true) : null;

  for (const id of [SEP, ARB]) {
    for (const [n, a] of Object.entries(pin.predecessor[id])) NAMES.set(lc(a), n);
    for (const [n, a] of Object.entries(pin.successor[id])) if (a) NAMES.set(lc(a), `successor of ${n}`);
  }
  const M = new Map();
  const P = new Map();
  for (const r of REPLACED) {
    const s = pin.successor[r.chain][r.name];
    if (s) M.set(lc(pin.predecessor[r.chain][r.name]), lc(s)); else P.set(lc(pin.predecessor[r.chain][r.name]), r.name);
  }
  // the conduit candidates: every address of both trackers and the pin file, their images, and the recorded conduits
  const recordedConduits = Object.values(snapshot?.contracts ?? {}).flatMap((c) => Object.entries(c?.facts ?? {})
    .filter(([label]) => label.endsWith(': conduits')).flatMap(([, v]) => (Array.isArray(v?.set) ? v.set : [])));
  const candidates = addressesIn(...texts, readFileSync(FILES.pin, 'utf8'), recordedConduits.join(' '));
  for (const x of [...candidates]) if (M.has(x)) candidates.add(M.get(x));

  const chains = {};
  for (const id of [SEP, ARB]) chains[id] = await openChain(id);
  for (const id of [SEP, ARB]) {
    const ch = chains[id];
    const head = toInt(await rpc(ch, 'eth_blockNumber', []), `head of chain ${id}`);
    ch.block = Math.max(0, head - LAG);
    ch.tag = hex(ch.block);
    // a read before the step's block sees the state before the step: never a pass
    const after = o.after[id];
    if (after !== undefined && ch.block < after) {
      throw new Refusal(`chain ${id}: the block read, ${ch.block} (the head ${head} of ${ch.host} minus ${LAG}), is below block ${after} given by --after; the state after that step is not visible yet: rerun once the head reaches ${after + LAG}`);
    }
    console.log(`chain ${id}: block ${ch.block}, read from ${ch.host}${after !== undefined ? `, at or after block ${after} (--after)` : ''}`);
  }
  const ctx = { pin, M, P, chains, newRoot, candidates, known: knownBlocks(publicTracker), wiring: publicTracker?.wiring,
    events: new Map(), kinds: new Map(), eids: {}, endpoints: {} };

  if (o.mode === 'snapshot') return runSnapshot(ctx, o).then(() => 0);
  if (o.mode === 'discover') return runDiscover(ctx, o);
  const { diffs, pending } = o.mode === 'against' ? await runAgainst(ctx, snapshot) : await runCompare(ctx, o);
  if (diffs) {
    if (pending) console.log(`${pending} pending`);
    console.log(`${NAME}: ${diffs} difference(s)`);
    return 1;
  }
  console.log(pending ? `${NAME}: 0 difference, ${pending} pending` : `${NAME}: 0 difference`);
  return 0;
}

main().then((code) => process.exit(code), (e) => {
  console.error(e instanceof Refusal ? `${NAME}: refused: ${scrub(e.message)}` : `${NAME}: ${scrub(e.stack ?? e.message)}`);
  process.exit(2);
});
