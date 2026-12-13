#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// The public record of the neutral-tag corridor generation (expand): the new generation is written beside the live
// one, never in its place. The top level of deployments/fx-corridor.json stays on the live generation; the switch is a
// later step.
//
//   node scripts/demo/record-generation.mjs [--execute]
//
// It reads the pin file (test-layerzero/deployments-leg/redeploy-neutral-tag.json: every successor filled, the source
// sealed), the private tracker's generations[] entries of the generation (one per CREATE step, with the transactions
// update-tracker-set confirmed), the public tracker, deployments/corridor-reference.json and
// vlei/sorties/config-verificateur.json (the new root's AID). Before anything is written, each of the ten successors is
// confirmed on chain, at one block per chain:
//   - code is present: eth_getCode answers hex data of whole bytes, neither empty, nor zero bytes only, nor an EIP-7702
//     delegation designator (0xef0100 and exactly 20 bytes, letter case aside, an EOA that delegates); any other answer
//     that starts with 0xef, letter case aside, is a failed read, never code (EIP-3541 forbids deploying such code);
//   - its control getter answers the signer S (owner(); relayer() for the mirror gate; operator() and complianceAdmin()
//     for the composer). S is the signer the private tracker records, and it must own the reused policy manager of each
//     chain. The two new adapters only may instead be held, owner and endpoint delegate both, by the holder of the
//     predecessor adapter read on chain (the hand-over of the runbook); the record states which;
//   - its identity getters answer what update-tracker-set's step table expects;
//   - a new vLEI policy holds keccak256 of the configured root AID for every new wrapper it is enabled on;
//   - each recorded transaction is the signer's, at its nonce, in its block, and its receipt's status is exactly the
//     string "0x1", as update-tracker-set reads it (a reverted transaction, or any other status, is refused, named by
//     its hash and its index in its entry's txs[], the status itself never printed); the one that created the
//     successor gives its creation block.
// A node's error text is printed through the one filter of the demo readers (scripts/demo/server-text.mjs): each
// PC_RPC value's URL becomes its host, its path, query, path segments and query values of 8 characters or more are
// withheld wherever they appear, then each character outside printable ASCII is "?", 90 characters at most. A
// transaction's from that is not 0x and 40 hex digits is refused without printing it: neither can start a line.
//
// With --execute it writes two files and only those: the target addresses of corridor-reference.json, and
// generations.neutral_tag of the public tracker (date, source_commit, the new root, the ten successors and the
// predecessors they replace, who holds the new adapters, the transactions, and a wiring block). Each successor sits at
// generations.neutral_tag.contracts.<side>.<key>, and every label the record writes in place of an address (control,
// vlei, the keys of replaces, txs[].creates) is that full path: read from the root of the tracker, as
// corridor-fx-e2e.mjs reads a label, it reaches the successor, never the live contract of the top level. The wiring
// block carries only the fields wiring-check.mjs reads from the live block, with its adapters and composers mapped from
// predecessor to successor, and composersFromBlock set to each new adapter's creation block; it is never read from the
// chain, so that `wiring-check.mjs --generation neutral_tag` compares it with the chain and is not circular. The record
// names the successors and their transactions, never a reused contract. Without --execute it prints the record and
// writes nothing.
//
// Files: the tree of PC_ROOT, else this repository. RPCs: PC_RPC_11155111 and PC_RPC_421614, required; each chain id is
// checked first and an endpoint is named by its host only. No transaction, no signature, no key.
// Exit 0: confirmed (and written with --execute); 2: a refusal, printed as `record-generation: refused: <reason>`,
// nothing written.
import { readFileSync, writeFileSync, renameSync, rmSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface, getAddress, getCreateAddress, id, isAddress, keccak256, toUtf8Bytes } from 'ethers';
import { STEPS, PINNED, GENERATION } from '../../examples/corridor-fx/update-tracker-set.mjs';
import { textFilter } from './server-text.mjs';

const NAME = 'record-generation';
const KEY = 'neutral_tag'; // the generation's key in the public tracker
const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROOT = process.env.PC_ROOT ? resolve(process.env.PC_ROOT) : HERE;
const FILES = {
  pin: join(ROOT, 'test-layerzero', 'deployments-leg', 'redeploy-neutral-tag.json'),
  privateTracker: join(ROOT, 'test-layerzero', 'deployments-leg', 'fx-corridor.json'),
  publicTracker: join(ROOT, 'deployments', 'fx-corridor.json'),
  reference: join(ROOT, 'deployments', 'corridor-reference.json'),
  vleiConfig: join(ROOT, 'vlei', 'sorties', 'config-verificateur.json'),
};
const SEP = 11155111;
const ARB = 421614;
const CHAINS = [SEP, ARB];
const LAG = 8; // the block read sits a few blocks behind the head: a public endpoint is several nodes
// The public tracker's name where it differs from the private tracker's.
const PUBLIC_KEY = { BENEFICIARY_GATE: 'BeneficiaryGate' };
// Per chain: the adapter, and the reused policy manager whose owner is the signer.
const ADAPTER = { [SEP]: 'SRC_ADAPTER_FX', [ARB]: 'RECV_ADAPTER_EUR' };
const MANAGER = { [SEP]: 'MANAGER_SRC', [ARB]: 'MANAGER_DST' };

// The fields of a wiring.<side> block that scripts/demo/wiring-check.mjs reads (each p.<field> of its loop; it runs on
// import, so the list is restated here), less one exception. The new pair's block copies these only: any other field
// of the live block (its retired composers, a dated note about the live pair) is about the live adapters. The
// exception, read by wiring-check but never copied, is receiveOptionalDVNCount: it records a live receive side that
// inherits LayerZero's default (0), and the new pair is wired with 255 on both sides (ruled on 2026-12-12), which
// wiring-check reads when the field is absent. The block's note states that difference (receiveCountNote below).
const WIRING_FIELDS = new Set(['chainId', 'eid', 'adapter', 'remoteEid', 'remoteAdapter', 'sendLibrary', 'receiveLibrary',
  'executor', 'maxMessageSize', 'confirmations', 'requiredDVNs', 'requiredDVNNames', 'optionalDVNs', 'enforcedOptions',
  'composers', 'composersFromBlock']);

/** The ten CREATE steps, with their side and their keys in the two trackers. */
const ENTRIES = Object.entries(STEPS).map(([step, s]) => {
  const { side, names } = PINNED[s.chain];
  return { ...s, step, side, key: names[s.name], pubKey: PUBLIC_KEY[s.name] ?? names[s.name] };
});
/** A successor's label in the record: its full path from the root of the public tracker, where the record writes it. */
const labelOf = (e) => `generations.${KEY}.contracts.${e.side}.${e.pubKey}`;

const IF = {
  vlei: (() => {
    const j = JSON.parse(readFileSync(join(HERE, 'abi', 'VleiAttestationPolicy.json'), 'utf8'));
    return new Interface(Array.isArray(j) ? j : j.abi);
  })(),
  endpoint: new Interface(['function delegates(address oapp) view returns (address)']),
};

class Refusal extends Error {}
const refuse = (reason) => { throw new Refusal(reason); };
const lc = (v) => String(v).toLowerCase();
const isAddr = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v) && isAddress(v);
const HASH = /^0x[0-9a-fA-F]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const rel = (p) => relative(ROOT, p) || p;
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

// An endpoint is named by its host only: a keyed provider carries its key in the URL path or query. A node's text goes
// through the one filter of the demo readers (server-text.mjs), told each endpoint this run opens: its URL becomes its
// host, its path, query, segments and query values of 8 characters or more are withheld, then printable ASCII only.
const hostOf = (url) => { try { return new URL(url).host; } catch { return 'an unparsable URL'; } };
const FILTER = textFilter();
// both endpoints before any call: a node may echo the other chain's URL
for (const c of CHAINS) FILTER.add(process.env[`PC_RPC_${c}`]);
const scrub = (s) => FILTER.scrub(s);
const short = (s) => FILTER.printable(s, 200);
// A node's error text, as printed: filtered, 90 characters at most.
const said = (s) => FILTER.printable(s, 90);

// ── arguments and files ─────────────────────────────────────────────────────────────────────────────────────────────
const USAGE = `usage: node scripts/demo/${NAME}.mjs [--execute]`;

function parseArgs(argv) {
  let execute = false;
  for (const [i, a] of argv.entries()) {
    if (a === '--execute' && !execute) execute = true;
    // the value is never printed: an argument typed by mistake may be a key the shell expanded
    else refuse(`unexpected argument ${i + 1}, counted from 1 (its value is not printed); ${USAGE}`);
  }
  return { execute };
}

function readJson(path, what) {
  if (!existsSync(path)) refuse(`${what} is absent: ${rel(path)}`);
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) { refuse(`${what} is unreadable (${rel(path)}): ${e.message}`); }
}

/** Everything the files must say before a chain is read. Returns the plan of the record. */
function checkFiles({ pin, priv, pub, ref, vlei }) {
  if (pin?.generation !== GENERATION) refuse(`the pin is for generation ${pin?.generation}, not ${GENERATION}`);
  if (!COMMIT.test(pin.source_commit ?? '')) {
    refuse(`the pin's source_commit is ${pin.source_commit === null ? 'null' : 'not a commit'}: seal-source has not run, the generation has no sealed source`);
  }

  // the pin: every predecessor and every successor an address, the successors distinct and new on their chain. An
  // address is per chain: the same address on the two chains is two contracts, so each check, and M (predecessor to
  // successor), is per chain.
  const M = Object.fromEntries(CHAINS.map((c) => [c, new Map()]));
  const seen = Object.fromEntries(CHAINS.map((c) => [c, new Map()]));
  const predecessors = Object.fromEntries(CHAINS.map((c) => [c, new Set(Object.values(pin.predecessor?.[c] ?? {}).map(lc))]));
  for (const e of ENTRIES) {
    const pred = pin.predecessor?.[e.chain]?.[e.name];
    const succ = pin.successor?.[e.chain]?.[e.name];
    if (!isAddr(pred)) refuse(`the pin's predecessor ${e.chain} ${e.name} is not an address`);
    if (succ === null || succ === undefined) refuse(`the pin's successor ${e.chain} ${e.name} is ${succ === null ? 'null' : 'absent'}: the generation is not complete`);
    if (!isAddr(succ)) refuse(`the pin's successor ${e.chain} ${e.name} is not an address`);
    if (predecessors[e.chain].has(lc(succ))) refuse(`the pin's successor ${e.chain} ${e.name} ${succ} is a predecessor`);
    if (seen[e.chain].has(lc(succ))) refuse(`the pin's successors ${seen[e.chain].get(lc(succ))} and ${e.name} share the address ${succ}`);
    seen[e.chain].set(lc(succ), e.name);
    e.pred = getAddress(pred);
    e.succ = getAddress(succ);
    M[e.chain].set(lc(pred), e.succ);
  }
  for (const c of CHAINS) if (!isAddr(pin.predecessor[c]?.[MANAGER[c]])) refuse(`the pin's predecessor ${c} ${MANAGER[c]} is not an address`);

  // the public tracker: not recorded yet, and its top level still the live generation
  if (pub?.generations !== undefined && (pub.generations === null || typeof pub.generations !== 'object' || Array.isArray(pub.generations))) {
    refuse(`generations of ${rel(FILES.publicTracker)} is not an object`);
  }
  if (pub.generations?.[KEY] !== undefined) {
    refuse(`generations.${KEY} already exists in ${rel(FILES.publicTracker)}: a generation is recorded once, never rewritten`);
  }
  for (const e of ENTRIES) {
    if (pub[e.side]?.chainId !== e.chain) refuse(`the public tracker's ${e.side}.chainId is not ${e.chain}`);
    const v = pub[e.side].contracts?.[e.pubKey];
    if (lc(v) !== lc(e.pred)) {
      refuse(`the public tracker's ${e.side}.contracts.${e.pubKey} is ${v}, not the pinned predecessor ${e.pred}: its top level must still be the live generation`);
    }
  }
  if (!isAddr(pub.lzEndpointV2)) refuse('the public tracker has no lzEndpointV2 address');
  for (const c of CHAINS) {
    const side = PINNED[c].side;
    const w = pub.wiring?.[side];
    if (!w || typeof w !== 'object') refuse(`the public tracker has no wiring.${side} block`);
    if (w.chainId !== c) refuse(`the public tracker's wiring.${side}.chainId is not ${c}`);
    const adapter = pin.predecessor[c][ADAPTER[c]];
    if (lc(w.adapter) !== lc(adapter)) refuse(`the public tracker's wiring.${side}.adapter is ${w.adapter}, not the pinned predecessor ${adapter}`);
    const other = CHAINS.find((x) => x !== c);
    if (lc(w.remoteAdapter) !== lc(pin.predecessor[other][ADAPTER[other]])) refuse(`the public tracker's wiring.${side}.remoteAdapter is not the pinned predecessor ${ADAPTER[other]}`);
    if (!Array.isArray(w.composers) || w.composers.length === 0) refuse(`the public tracker's wiring.${side}.composers is not a list`);
    for (const x of w.composers) if (!M[c].has(lc(x))) refuse(`the public tracker's wiring.${side}.composers names ${x}, which has no successor on chain ${c} in the pin`);
  }

  // the private tracker: one entry per CREATE step, by one signer, its transactions
  if (!Array.isArray(priv?.generations)) refuse(`the private tracker ${rel(FILES.privateTracker)} has no generations list`);
  const signers = new Set();
  for (const e of ENTRIES) {
    const path = `${e.side}.${e.key}`;
    const found = priv.generations.filter((g) => g?.generation === GENERATION && g.step === e.step);
    if (found.length !== 1) refuse(`the private tracker holds ${found.length} entries of step ${e.step} (${e.name}), not one`);
    const g = found[0];
    if (g.chainId !== e.chain) refuse(`the private tracker's entry of step ${e.step} is for chain ${g.chainId}, not ${e.chain}`);
    if (lc(g.successor?.[path]) !== lc(e.succ)) refuse(`the private tracker's entry of step ${e.step} records ${g.successor?.[path]}, not the pin's successor ${e.name} ${e.succ}`);
    if (lc(g.replaced?.[path]) !== lc(e.pred)) refuse(`the private tracker's entry of step ${e.step} replaced ${g.replaced?.[path]}, not the pinned predecessor ${e.name} ${e.pred}`);
    if (g.source_commit !== pin.source_commit) refuse(`the private tracker's entry of step ${e.step} ran from source ${g.source_commit}, the pin is sealed at ${pin.source_commit}`);
    if (lc(priv[e.side]?.contracts?.[e.key]) !== lc(e.succ)) refuse(`the private tracker's ${path} is not the successor ${e.name} ${e.succ}`);
    if (!isAddr(g.signer)) refuse(`the private tracker's entry of step ${e.step} has no signer address`);
    signers.add(getAddress(g.signer));
    if (!Array.isArray(g.txs) || g.txs.length === 0) refuse(`the private tracker's entry of step ${e.step} records no transaction`);
    for (const t of g.txs) {
      if (typeof t?.tx !== 'string' || !HASH.test(t.tx) || !isCount(t.nonce) || !isCount(t.block)) {
        refuse(`the private tracker's entry of step ${e.step} holds a transaction without a hash, a nonce and a block`);
      }
    }
    e.txs = g.txs.map((t) => ({ tx: lc(t.tx), nonce: t.nonce, block: t.block }));
    e.signer = getAddress(g.signer);
  }
  if (signers.size !== 1) refuse(`the private tracker's entries name ${signers.size} signers, not one`);
  const S = [...signers][0];
  for (const e of ENTRIES) {
    const creating = e.txs.filter((t) => lc(getCreateAddress({ from: S, nonce: t.nonce })) === lc(e.succ));
    if (creating.length !== 1) refuse(`no single transaction of step ${e.step} creates the successor ${e.name} ${e.succ} from the signer ${S}`);
    e.create = creating[0];
  }

  // the bytecode reference: one target per successor, empty or already the successor
  if (!Array.isArray(ref?.entries)) refuse(`${rel(FILES.reference)} has no entries list`);
  const targets = new Map();
  for (const t of ref.entries.filter((x) => x?.kind === 'target')) {
    const e = ENTRIES.find((x) => x.chain === t.chain && x.key === t.name);
    if (!e) refuse(`${rel(FILES.reference)} has a target ${t.chain} ${t.name} that is none of the ten successors`);
    if (targets.has(e.step)) refuse(`${rel(FILES.reference)} has two targets ${t.chain} ${t.name}`);
    if (t.address !== null && lc(t.address) !== lc(e.succ)) refuse(`${rel(FILES.reference)} target ${t.chain} ${t.name} is already ${t.address}, not the successor ${e.succ}`);
    targets.set(e.step, t);
  }
  for (const e of ENTRIES) if (!targets.has(e.step)) refuse(`${rel(FILES.reference)} has no target ${e.chain} ${e.key} for the successor ${e.name}`);

  if (typeof vlei?.rootAid !== 'string' || vlei.rootAid === '') refuse(`${rel(FILES.vleiConfig)} has no rootAid`);
  return { M, S, rootAid: vlei.rootAid, newRoot: keccak256(toUtf8Bytes(vlei.rootAid)) };
}

// ── JSON-RPC ───────────────────────────────────────────────────────────────────────────────────────────────────────
let rpcId = 0;
async function rpc(ch, method, params) {
  for (let attempt = 1; ; attempt++) {
    let r;
    try {
      r = await fetch(ch.url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }), signal: AbortSignal.timeout(30_000) });
    } catch (e) { refuse(`RPC ${ch.host} (chain ${ch.id}) unreachable (${method}): ${short(e.cause?.message ?? e.message)}`); }
    let j = null;
    if (r.ok) { try { j = await r.json(); } catch { refuse(`RPC ${ch.host} (chain ${ch.id}) answered ${method} with something else than JSON`); } }
    const limited = r.status === 429 || /rate limit|too many requests/i.test(String(j?.error?.message ?? ''));
    if (limited && attempt < 5) { await new Promise((ok) => setTimeout(ok, 1000 * attempt)); continue; }
    if (!r.ok) refuse(`RPC ${ch.host} (chain ${ch.id}) answered HTTP ${r.status} to ${method}`);
    if (j?.error) refuse(`RPC ${ch.host} (chain ${ch.id}) ${method}: ${said(j.error.message)}`);
    if (!j || !('result' in j)) refuse(`RPC ${ch.host} (chain ${ch.id}) answered ${method} without a result`);
    return j.result;
  }
}
const quantity = (v, what) => {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]+$/.test(v)) refuse(`${what} is not a number`);
  return Number(BigInt(v));
};

async function openChain(id) {
  const url = process.env[`PC_RPC_${id}`];
  if (!url) refuse(`PC_RPC_${id} is unset: the RPC of chain ${id} has no default`);
  const ch = { id, url, host: hostOf(url) };
  const said = quantity(await rpc(ch, 'eth_chainId', []), `the chain id from ${ch.host}`);
  if (said !== id) refuse(`the RPC for chain ${id} (${ch.host}) answers chain ${said}`);
  ch.block = Math.max(0, quantity(await rpc(ch, 'eth_blockNumber', []), `the head of chain ${id}`) - LAG);
  ch.tag = '0x' + ch.block.toString(16);
  return ch;
}

/** One call at the chain's block; `what` names the contract in a refusal. */
async function call(ch, to, data, what, getter) {
  try { return await rpc(ch, 'eth_call', [{ to, data }, ch.tag]); } catch (e) {
    if (e instanceof Refusal) refuse(`${what}: ${getter} could not be read (${e.message})`);
    throw e;
  }
}
async function readAddress(ch, to, getter, what) {
  const word = await call(ch, to, id(getter).slice(0, 10), what, getter);
  if (typeof word !== 'string' || !/^0x0{24}[0-9a-fA-F]{40}$/.test(word)) refuse(`${what}: ${getter} answered no address`);
  return getAddress('0x' + word.slice(26));
}
async function delegateOf(ch, endpoint, oapp, what) {
  const word = await call(ch, endpoint, IF.endpoint.encodeFunctionData('delegates', [oapp]), what, 'the endpoint\'s delegates()');
  if (typeof word !== 'string' || !/^0x0{24}[0-9a-fA-F]{40}$/.test(word)) refuse(`${what}: the endpoint's delegates() answered no address`);
  return getAddress('0x' + word.slice(26));
}

// ── on chain ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Confirms the ten successors on chain. Returns who holds the new adapters and the creation blocks. */
async function confirm(plan, pin, pub, chains) {
  const { S } = plan;
  const label = (e) => `the successor ${e.name} ${e.succ} (${e.side}.contracts.${e.pubKey}, chain ${e.chain})`;

  // S: the signer the private tracker records owns the reused policy manager of each chain
  for (const c of CHAINS) {
    const mgr = getAddress(pin.predecessor[c][MANAGER[c]]);
    const owner = await readAddress(chains[c], mgr, 'owner()', `the reused policy manager ${MANAGER[c]} ${mgr} (chain ${c})`);
    if (owner !== S) refuse(`owner() of the reused policy manager ${MANAGER[c]} ${mgr} (chain ${c}) is ${owner}, not the signer ${S} the private tracker records`);
  }

  // code first, for all ten
  for (const e of ENTRIES) {
    const code = await rpc(chains[e.chain], 'eth_getCode', [e.succ, chains[e.chain].tag]);
    if (typeof code !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(code)) refuse(`${label(e)}: eth_getCode answered no hex data of whole bytes (not printed)`);
    if (/^0x0*$/.test(code)) refuse(`no code at ${label(e)}`);
    // an EIP-7702 delegation designator (0xef0100 and exactly 20 bytes, letter case aside) is an EOA that delegates,
    // never a contract; any other answer that starts with 0xef is a failed read: EIP-3541 forbids deploying such code
    if (/^0xef0100[0-9a-f]{40}$/i.test(code)) refuse(`no code at ${label(e)}: it answers an EIP-7702 delegation designator (an EOA)`);
    if (/^0xef/i.test(code)) refuse(`${label(e)}: eth_getCode answered data that starts with 0xef, which no code can (not printed)`);
  }

  // control: the signer, or for the two adapters the holder of the predecessor adapter
  const endpoint = getAddress(pub.lzEndpointV2);
  const holders = {};
  for (const e of ENTRIES) {
    const ch = chains[e.chain];
    if (e.name === ADAPTER[e.chain]) {
      const old = { owner: await readAddress(ch, e.pred, 'owner()', `the predecessor ${e.name} ${e.pred}`),
        delegate: await delegateOf(ch, endpoint, e.pred, `the predecessor ${e.name} ${e.pred}`) };
      const now = { owner: await readAddress(ch, e.succ, 'owner()', label(e)), delegate: await delegateOf(ch, endpoint, e.succ, label(e)) };
      let heldBy;
      if (now.owner === S && now.delegate === S) heldBy = 'the signer';
      else if (now.owner === old.owner && now.delegate === old.delegate) heldBy = 'the holder of the predecessor adapter, read on chain';
      else {
        refuse(`${label(e)} is held by owner ${now.owner} and endpoint delegate ${now.delegate}: neither the signer ${S} nor the holder of the predecessor adapter (owner ${old.owner}, delegate ${old.delegate})`);
      }
      holders[e.side] = { adapter: labelOf(e), owner: now.owner, endpoint_delegate: now.delegate, held_by: heldBy };
      continue;
    }
    for (const g of e.control) {
      const v = await readAddress(ch, e.succ, g, label(e));
      if (v !== S) refuse(`${g} of ${label(e)} is ${v}, not the signer ${S}`);
    }
  }

  // identity: what update-tracker-set's step table expects
  for (const e of ENTRIES) {
    const ch = chains[e.chain];
    for (const [g, ...sources] of e.identity) {
      const v = await readAddress(ch, e.succ, g, label(e));
      for (const src of sources) {
        let want;
        let what;
        if (src.model) { want = await readAddress(ch, e.pred, src.model, `the predecessor ${e.name} ${e.pred}`); what = `the predecessor's ${src.model}`; }
        else if (src.pinned) { want = getAddress(pin.predecessor[e.chain][src.pinned]); what = `the pinned ${src.pinned}`; }
        else { const [c, n] = src.successor; want = getAddress(pin.successor[c][n]); what = `the successor ${n}`; }
        if (v !== want) refuse(`${g} of ${label(e)} is ${v}, not ${want} (${what})`);
      }
    }
  }

  // the vLEI policies: the new root on every new wrapper of their chain they are enabled on
  const subjects = {};
  for (const e of CHAINS.flatMap((c) => ENTRIES.filter((x) => x.chain === c && x.fn === 'deployPolicy'))) {
    const ch = chains[e.chain];
    const wrappers = ENTRIES.filter((x) => x.chain === e.chain && x.fn === 'wrapper');
    const enabled = [];
    for (const w of wrappers) {
      const out = await call(ch, e.succ, IF.vlei.encodeFunctionData('configOf', [w.succ]), label(e), `configOf(${w.name})`);
      let cfg;
      try { [cfg] = IF.vlei.decodeFunctionResult('configOf', out); } catch { refuse(`${label(e)}: configOf(${w.name}) answered no configuration`); }
      if (!cfg.enabled) continue;
      if (lc(cfg.rootAid) !== lc(plan.newRoot)) {
        refuse(`${label(e)} holds the root ${lc(cfg.rootAid)} for ${w.name}, not ${plan.newRoot} (keccak256 of the rootAid of ${rel(FILES.vleiConfig)})`);
      }
      enabled.push(labelOf(w));
    }
    if (enabled.length === 0) refuse(`${label(e)} is enabled on none of the new wrappers of chain ${e.chain}`);
    subjects[e.side] = { policy: labelOf(e), enabled_on: enabled };
  }

  // the transactions: the signer's, at their nonce, in their block, and executed (receipt status 1): a reverted call
  // did nothing, and the record cites every one
  const created = {};
  for (const e of ENTRIES) {
    const ch = chains[e.chain];
    for (const [i, t] of e.txs.entries()) {
      const tx = await rpc(ch, 'eth_getTransactionByHash', [t.tx]);
      if (!tx) refuse(`transaction ${t.tx} of step ${e.step} is unknown to chain ${e.chain}`);
      if (typeof tx.from !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(tx.from)) {
        refuse(`transaction ${t.tx} of step ${e.step}: eth_getTransactionByHash answered a from that is not an address (not printed)`);
      }
      if (lc(tx.from) !== lc(S)) refuse(`transaction ${t.tx} of step ${e.step} is from ${tx.from}, not the signer ${S}`);
      if (quantity(tx.nonce, `the nonce of ${t.tx}`) !== t.nonce) refuse(`transaction ${t.tx} of step ${e.step} has another nonce than the recorded ${t.nonce}`);
      if (tx.blockNumber === null || tx.blockNumber === undefined) refuse(`transaction ${t.tx} of step ${e.step} is not mined`);
      if (quantity(tx.blockNumber, `the block of ${t.tx}`) !== t.block) refuse(`transaction ${t.tx} of step ${e.step} is in another block than the recorded ${t.block}`);
      const receipt = await rpc(ch, 'eth_getTransactionReceipt', [t.tx]);
      const where = `transaction ${t.tx} of step ${e.step} (txs[${i}] of its entry in the private tracker)`;
      if (!receipt) refuse(`${where} has no receipt on chain ${e.chain}`);
      // exactly "0x1", as update-tracker-set reads it; any other form is refused and never printed
      if (receipt.status !== '0x1') {
        const why = receipt.status === '0x0' ? 'reverted (receipt status 0)'
          : receipt.status === undefined || receipt.status === null ? 'has a receipt without a status'
            : 'has a receipt whose status is not "0x1" (withheld)';
        refuse(`${where} ${why}, not 1: the record cites executed transactions only`);
      }
    }
    created[e.name] = e.create.block;
  }
  return { holders, subjects, created };
}

// ── the record ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Replaces each predecessor address by its successor, anywhere in a value; M is the map of the value's chain. */
const mapped = (v, M) => {
  if (Array.isArray(v)) return v.map((x) => mapped(x, M));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapped(x, M)]));
  return typeof v === 'string' && M.has(lc(v)) ? M.get(lc(v)) : v;
};

const CHAIN_NAME = { [SEP]: 'Ethereum Sepolia', [ARB]: 'Arbitrum Sepolia' };

/** The one further difference from the live block, which the copy does not carry: the receive side's optional DVN
 *  count. Stated from the live block's receiveOptionalDVNCount, never from its dated note (no live block number). */
function receiveCountNote(pub) {
  const inherited = CHAINS.filter((c) => pub.wiring[PINNED[c].side].receiveOptionalDVNCount === 0)
    .map((c) => `the live ${CHAIN_NAME[c]} receive side (wiring.${PINNED[c].side})`);
  const pair = 'the new pair is wired with 255 (explicitly none) on both sides, so neither side of this block carries receiveOptionalDVNCount (absent means 255)';
  if (inherited.length === 0) return `The optional DVN count: ${pair}, as the live block records.`;
  return `One further difference from the live block, the optional DVN count of the receive ULN config: ${inherited.join(' and ')} ${inherited.length === 1 ? 'holds' : 'hold'} 0, inherited from LayerZero's default; ${pair}.`;
}

function buildRecord(plan, pin, pub, chains, found) {
  const contracts = { source: {}, destination: {} };
  const replaces = {};
  for (const side of ['source', 'destination']) {
    // in the order of the live block
    for (const k of Object.keys(pub[side].contracts)) {
      const e = ENTRIES.find((x) => x.side === side && x.pubKey === k);
      if (!e) continue;
      contracts[side][k] = e.succ;
      replaces[labelOf(e)] = e.pred;
    }
  }
  const wiring = {
    note: `The live pathway (wiring, read on ${pub.wiring.read_on ?? 'an unrecorded date'}) with its adapters and composers mapped from each predecessor to its successor, and composersFromBlock set to the new adapter's creation block. Written from the tracker, never read from the chain: scripts/demo/wiring-check.mjs --generation ${KEY} compares it with the chain. ${receiveCountNote(pub)}`,
  };
  for (const c of CHAINS) {
    const side = PINNED[c].side;
    // in the order of the live block, the fields wiring-check reads and only those, each mapped on its own chain: the
    // side's chain, except remoteAdapter, the remote chain's adapter
    const other = CHAINS.find((x) => x !== c);
    const read = Object.fromEntries(Object.entries(pub.wiring[side]).filter(([k]) => WIRING_FIELDS.has(k))
      .map(([k, v]) => [k, mapped(v, plan.M[k === 'remoteAdapter' ? other : c])]));
    wiring[side] = { ...read, composersFromBlock: found.created[ADAPTER[c]] };
  }
  const txs = [];
  for (const c of CHAINS) {
    for (const e of ENTRIES.filter((x) => x.chain === c)) {
      for (const t of e.txs) {
        txs.push({ chainId: c, step: e.step, tx: t.tx, nonce: t.nonce, block: t.block,
          ...(t === e.create ? { creates: labelOf(e) } : {}) });
      }
    }
  }
  return {
    generation: pin.generation,
    date: new Date().toISOString().slice(0, 10),
    note: `The neutral-tag generation, deployed beside the live one. The top level of this file stays on the live generation until the switch. When this block was recorded, the ten successor contracts (code, control and identity getters) and the signer's transactions were confirmed on chain; the wiring block is written from the tracker, not read from the chain, and is confirmed by scripts/demo/wiring-check.mjs --generation ${KEY}. Reused contracts are those of the top level and are not repeated here.`,
    source_commit: pin.source_commit,
    signer: plan.S,
    read_at_block: Object.fromEntries(CHAINS.map((c) => [c, chains[c].block])),
    vlei: { pinned_root_aid: plan.rootAid, pinned_root_keccak256: plan.newRoot, ...found.subjects },
    contracts,
    replaces,
    control: {
      note: 'Every successor other than the two adapters answers the signer through its control getter (owner(); relayer() for the mirror gate; operator() and complianceAdmin() for the composer). Each adapter is held, owner and endpoint delegate both, by the signer or by the holder of its predecessor.',
      source: found.holders.source,
      destination: found.holders.destination,
    },
    txs,
    wiring,
  };
}

/** Replaces the files together: each new text goes to a temporary file beside it, then every file is renamed. */
function replaceFiles(files) {
  const tmps = [];
  try {
    for (const [p, text] of files) {
      const t = `${p}.tmp-${process.pid}`;
      writeFileSync(t, text, { flag: 'wx', mode: statSync(p).mode & 0o777 });
      tmps.push([t, p]);
    }
  } catch (e) {
    for (const [t] of tmps) rmSync(t, { force: true });
    throw e;
  }
  for (const [t, p] of tmps) renameSync(t, p);
}

async function main() {
  const { execute } = parseArgs(process.argv.slice(2));
  const pin = readJson(FILES.pin, 'the pin file');
  const priv = readJson(FILES.privateTracker, 'the private tracker');
  const pub = readJson(FILES.publicTracker, 'the public tracker');
  const ref = readJson(FILES.reference, 'the bytecode reference');
  const vlei = readJson(FILES.vleiConfig, 'the verifier configuration (the new root)');
  const plan = checkFiles({ pin, priv, pub, ref, vlei });

  for (const c of CHAINS) if (!process.env[`PC_RPC_${c}`]) refuse(`PC_RPC_${c} is unset: the RPC of chain ${c} has no default`);
  const chains = {};
  for (const c of CHAINS) chains[c] = await openChain(c);
  for (const c of CHAINS) console.log(`chain ${c}: block ${chains[c].block}, read from ${chains[c].host}`);
  const found = await confirm(plan, pin, pub, chains);
  const gen = buildRecord(plan, pin, pub, chains, found);

  const refOut = structuredClone(ref);
  for (const t of refOut.entries.filter((x) => x?.kind === 'target')) t.address = ENTRIES.find((x) => x.chain === t.chain && x.key === t.name).succ;
  const pubOut = { ...pub, generations: { ...(pub.generations ?? {}), [KEY]: gen } };

  console.log(JSON.stringify({ [`generations.${KEY}`]: gen }, null, 2));
  for (const e of ENTRIES) {
    console.log(`${e.side}.contracts.${e.pubKey}: ${e.pred} -> ${e.succ} (step ${e.step}, created in block ${e.create.block} by ${e.create.tx})`);
  }
  for (const h of Object.values(found.holders)) console.log(`${h.adapter} is held by ${h.held_by}: owner ${h.owner}, endpoint delegate ${h.endpoint_delegate}`);
  if (!execute) {
    console.log(`${NAME}: the ten successors are confirmed on chain; --execute absent, nothing written`);
    return 0;
  }
  replaceFiles([[FILES.reference, JSON.stringify(refOut, null, 2) + '\n'], [FILES.publicTracker, JSON.stringify(pubOut, null, 2) + '\n']]);
  console.log(`${NAME}: generations.${KEY} written in ${rel(FILES.publicTracker)}, ${ENTRIES.length} target addresses in ${rel(FILES.reference)}`);
  return 0;
}

// The exit code is set, never forced: on macOS a pipe is written asynchronously, and process.exit() would cut the record.
main().then((code) => { process.exitCode = code; }, (e) => {
  console.error(`${NAME}: refused: ${e instanceof Refusal ? scrub(e.message) : short(String(e?.message ?? e).split('\n')[0])}`);
  process.exitCode = 2;
});
