#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// Records in the trackers what a deployment printed, and keeps what it replaced: nothing is erased.
//
//   node examples/corridor-fx/update-tracker-set.mjs pin [--execute]
//   node examples/corridor-fx/update-tracker-set.mjs seal-source [--execute]
//   node examples/corridor-fx/update-tracker-set.mjs <redeploy-step> <log> [--broadcast <file>] [--execute]
//
// pin             writes test-layerzero/deployments-leg/redeploy-neutral-tag.json once: generation neutral-tag, the
//                 time of the call, source_commit null, the predecessor of each replaced contract and of the reused
//                 contracts the redeploy scripts read (taken from the private tracker), every successor null.
// seal-source     records HEAD as the pin's source_commit, once.
// <redeploy-step>  one CREATE step of the redeployment (STEPS below). The log is the broadcast log run-step wrote, read under
//                 trust rule F: PC_STEP_LOG_DIR walked from / (scripts/with-key.mjs cheminSur), the user's, mode 700,
//                 outside this tree; the log in it, not a link, the user's, mode 600, its first line run-step's header
//                 of this step with its run token, its last the footer of a run that exited 0 with the same token, and
//                 every line between them that starts with RUN-STEP exactly `RUN-STEP exit=<digits> token=` of that
//                 run, its exit the footer's. A sim or check log is refused as one before its form is read. The header
//                 carries step=, chain=, mode=, head=, source=, signer=, nonce=, block= and token=, each key matching
//                 [a-z][a-z0-9_]* and none twice; its other fields are never read.
//                 Only the POSE names the step expects are read. Before anything is written, the address is confirmed
//                 on chain (PC_RPC_<chainId>): created by the log's signer at a nonce of the log's range, code present
//                 as the demo readers read it (no EIP-7702 delegation designator, no other answer starting with 0xef),
//                 the control getter (owner(), or relayer(), operator() where there is no owner) equal to the signer,
//                 the identifying getter equal to the model's or to a successor already recorded. The transactions of
//                 forge's broadcast file (default broadcast/<script>/<chainId>/<function>-latest.json) are leads only:
//                 each is read back by hash, from the signer, its nonce in [nonce, nonce_after), and the range is
//                 covered with no gap. Each of them has a receipt on chain with status 1 (forge's receipts are leads
//                 too); a refusal names it by its place, txs[i] in nonce order. The successor goes into the pin and the
//                 tracker's contracts{}, the replaced value into generations[]. A lead is lower-cased before duplicates
//                 are removed: a hash cited in two letter cases is read once, recorded once, counted once.
// Any other step is refused on the command line with one text, the step never echoed, nothing read or written: the
// PoseDurcie steps are no longer recorded, and the redeploy steps record through chain reads.
//
// Without --execute: prints the change, writes nothing. A refusal prints `update-tracker-set: refused: <reason>` and
// exits 2, nothing written. apply() is the logic without the command line: it reads, never writes. A refusal names an
// option, and apply() an unknown step, by the rule of ./shown.mjs, the log or forge's broadcast file only by a basename
// of their shape, and a node's text only through scripts/demo/server-text.mjs, as the demo readers print it.
import {
  readFileSync, writeFileSync, renameSync, lstatSync, realpathSync, openSync, fstatSync, closeSync,
  statSync, rmSync, constants as fsc,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, resolve, basename, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAddress, getCreateAddress, isAddress, id } from 'ethers';
import { cheminSur } from '../../scripts/with-key.mjs';
import { shown, shownPath } from './shown.mjs';
import { textFilter } from '../../scripts/demo/server-text.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TRACKER = join(ROOT, 'test-layerzero', 'deployments-leg', 'fx-corridor.json');
export const PIN = join(ROOT, 'test-layerzero', 'deployments-leg', 'redeploy-neutral-tag.json');
export const GENERATION = 'neutral-tag';
const SEPOLIA = 11155111;
const ARBITRUM = 421614;

export class Refusal extends Error {}
const refuse = (reason) => { throw new Refusal(reason); };
const lc = (v) => String(v).toLowerCase();
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const isAddr = (v) => typeof v === 'string' && ADDRESS.test(v) && isAddress(v);

/** The pinned names per chain, with the tracker side and the tracker key each name stands for. A name serves one
 *  chain only, so that corridor-env --redeploy can export MODEL_<NAME> and NEW_<NAME> without a collision. */
export const PINNED = {
  [SEPOLIA]: {
    side: 'source',
    names: {
      WRAP_SRC: 'wEURX_PolicyWrapper', SRC_ADAPTER_FX: 'SRC_ADAPTER_FX', RETURN_RECEIVER: 'RETURN_RECEIVER',
      BENEFICIARY_GATE: 'BeneficiaryMirrorGate', VLEI_POLICY_SRC: 'VleiAttestationPolicy',
      MANAGER_SRC: 'AtelierPolicyManager', ZK_POLICY_SRC: 'AtelierZkSanctionsWrapperPolicy', EURX_SEPOLIA: 'EURX_TokenRep',
      SEAL_SRC: 'TestSeal', IDS_SRC: 'AtelierIds', CREDS_SRC: 'AtelierCreds',
    },
  },
  [ARBITRUM]: {
    side: 'destination',
    names: {
      WRAP_SGD: 'wSGDX_delivery_PolicyWrapper', WRAP_EUR: 'wEURX_reception_PolicyWrapper', RECV_ADAPTER_EUR: 'RECV_ADAPTER_EUR',
      COMPOSER_ARBITRUM_FX: 'COMPOSER_ARBITRUM_FX', VLEI_POLICY_DST: 'VleiAttestationPolicy',
      MANAGER_DST: 'AtelierPolicyManager', ZK_POLICY_DST: 'AtelierZkSanctionsWrapperPolicy',
      EURX_ARBITRUM: 'EURX_reception_TokenRep', SGDX_ARBITRUM: 'SGDX_delivery_TokenRep',
      SEAL_DST: 'TestSeal', IDS_DST: 'AtelierIds', CREDS_DST: 'AtelierCreds',
    },
  },
};

// The CREATE steps of the redeployment, one replaced contract each. `pose`: the POSE names the step's log may print for it
// (PoseVlei prints the contract name). `control`: the getters that must answer the signer. `identity`: a getter of the
// new contract and the values it must equal: { model } read on the predecessor, { pinned } a predecessor of the same
// chain, { successor: [chain, NAME] } a successor already recorded. `script` and `fn` locate forge's broadcast file.
const wrapper = (chain, name, token, script) => ({
  chain, name, pose: [name], script, fn: 'wrapper', control: ['owner()'],
  identity: [['underlying()', { model: 'underlying()' }, { pinned: token }]],
});
const vlei = (chain, name, manager) => ({
  chain, name, pose: ['VLEI_POLICY', 'VleiAttestationPolicy'], script: 'PoseVlei.s.sol', fn: 'deployPolicy', control: ['owner()'],
  identity: [['policyManager()', { model: 'policyManager()' }, { pinned: manager }]],
});
export const STEPS = {
  'dest-wrap-sgd': wrapper(ARBITRUM, 'WRAP_SGD', 'SGDX_ARBITRUM', 'RedeployDest.s.sol'),
  'dest-wrap-eur': wrapper(ARBITRUM, 'WRAP_EUR', 'EURX_ARBITRUM', 'RedeployDest.s.sol'),
  'dest-adapter': {
    chain: ARBITRUM, name: 'RECV_ADAPTER_EUR', pose: ['RECV_ADAPTER_EUR'], script: 'RedeployDest.s.sol', fn: 'adapter',
    control: ['owner()'], identity: [['policyWrapper()', { successor: [ARBITRUM, 'WRAP_EUR'] }]],
  },
  'src-wrap': wrapper(SEPOLIA, 'WRAP_SRC', 'EURX_SEPOLIA', 'RedeploySource.s.sol'),
  'src-adapter': {
    chain: SEPOLIA, name: 'SRC_ADAPTER_FX', pose: ['SRC_ADAPTER_FX'], script: 'RedeploySource.s.sol', fn: 'adapter',
    control: ['owner()'], identity: [['policyWrapper()', { successor: [SEPOLIA, 'WRAP_SRC'] }]],
  },
  'src-receiver': {
    chain: SEPOLIA, name: 'RETURN_RECEIVER', pose: ['RETURN_RECEIVER'], script: 'RedeploySource.s.sol', fn: 'returnReceiver',
    control: ['owner()'], identity: [['adapter()', { successor: [SEPOLIA, 'SRC_ADAPTER_FX'] }]],
  },
  'src-mirror-gate': {
    chain: SEPOLIA, name: 'BENEFICIARY_GATE', pose: ['BENEFICIARY_GATE'], script: 'RedeploySource.s.sol', fn: 'mirrorGate',
    control: ['relayer()'], identity: [['arrivalWrapper()', { successor: [ARBITRUM, 'WRAP_SGD'] }]],
  },
  'dest-composer': {
    chain: ARBITRUM, name: 'COMPOSER_ARBITRUM_FX', pose: ['COMPOSER_ARBITRUM_FX'], script: 'RedeployDest.s.sol', fn: 'composer',
    control: ['operator()', 'complianceAdmin()'],
    identity: [['adapter()', { successor: [ARBITRUM, 'RECV_ADAPTER_EUR'] }], ['returnReceiver()', { successor: [SEPOLIA, 'RETURN_RECEIVER'] }]],
  },
  'dest-vlei-deploy': vlei(ARBITRUM, 'VLEI_POLICY_DST', 'MANAGER_DST'),
  'src-vlei-deploy': vlei(SEPOLIA, 'VLEI_POLICY_SRC', 'MANAGER_SRC'),
};
/** The replaced contracts per chain: the successors the pin holds. */
export const REPLACED = Object.fromEntries([SEPOLIA, ARBITRUM].map((c) => [c, Object.values(STEPS).filter((s) => s.chain === c).map((s) => s.name)]));

// ------------------------------------------------------------------------------------------------- pin and seal

function pinFrom({ pin, tracker }) {
  if (pin) refuse('the pin file already exists: a pin is written once, never rewritten');
  const out = { generation: GENERATION, pinned_at: new Date().toISOString(), source_commit: null, predecessor: {}, successor: {} };
  for (const [chain, { side, names }] of Object.entries(PINNED)) {
    if (tracker?.[side]?.chainId !== Number(chain)) refuse(`the tracker's ${side}.chainId is not ${chain}`);
    out.predecessor[chain] = {};
    for (const [name, key] of Object.entries(names)) {
      const v = tracker[side].contracts?.[key];
      if (!isAddr(v)) refuse(`the tracker's ${side}.contracts.${key} (pin name ${name}) is ${v === undefined ? 'absent' : 'not an address'}`);
      out.predecessor[chain][name] = v;
    }
    out.successor[chain] = Object.fromEntries(REPLACED[chain].map((n) => [n, null]));
  }
  return { pin: out, tracker: structuredClone(tracker) };
}

function seal({ pin, tracker, head }) {
  if (!pin) refuse('no pin file: run "pin --execute" first');
  if (pin.source_commit !== null) refuse(`source_commit is already set (${pin.source_commit}): the source is sealed once`);
  if (!COMMIT.test(head ?? '')) refuse('HEAD is not a commit');
  const out = structuredClone(pin);
  out.source_commit = head;
  return { pin: out, tracker: structuredClone(tracker) };
}

// ------------------------------------------------------------------------------------------------ trust rule F

const userId = () => (typeof process.getuid === 'function' ? process.getuid() : null);
const mode = (s) => (s.mode & 0o777).toString(8);

/** The accepted log directory: walked from / by scripts/with-key.mjs's cheminSur (every folder root's or the user's
 *  and writable by neither group nor others, a sticky folder of root excepted; a link followed only from a folder
 *  already accepted, 8 at most; `..` taken as the kernel takes it), the user's, mode 700, outside this tree. Returns
 *  its physical path. */
function logDirectory(given) {
  if (typeof given !== 'string' || given === '') refuse('PC_STEP_LOG_DIR is unset: the log directory has no default');
  let real;
  try { real = cheminSur(given); } catch (e) { refuse(`PC_STEP_LOG_DIR: ${e.message}`); }
  const s = lstatSync(real);
  if (!s.isDirectory()) refuse(`PC_STEP_LOG_DIR: ${real} is not a directory`);
  if (userId() !== null && s.uid !== userId()) refuse(`PC_STEP_LOG_DIR: ${real} is not the user's`);
  if ((s.mode & 0o777) !== 0o700) refuse(`PC_STEP_LOG_DIR: ${real} is mode ${mode(s)}, not 700`);
  const tree = realpathSync(ROOT);
  if (real === tree || real.startsWith(tree + sep)) refuse(`PC_STEP_LOG_DIR: ${real} lies inside this tree; the logs live outside it`);
  return real;
}

/** The log's text: in the accepted directory, not a link, a regular file of the user, mode 600. */
function readLog(log, dir) {
  if (typeof log !== 'string' || log === '') refuse('the step log is required');
  const base = basename(log);
  const name = shownPath(base);
  let s;
  try { s = lstatSync(log); } catch { refuse(`the log ${name} cannot be read`); }
  if (s.isSymbolicLink()) refuse(`the log ${name} is a link`);
  let parent;
  try { parent = realpathSync(dirname(resolve(log))); } catch { refuse(`the folder of the log ${name} cannot be read`); }
  if (parent !== dir) refuse(`the log ${name} lies outside the log directory`);
  let fd;
  try { fd = openSync(join(dir, base), fsc.O_RDONLY | fsc.O_NOFOLLOW); } catch (e) {
    refuse(e.code === 'ELOOP' ? `the log ${name} is a link` : `the log ${name} cannot be opened`);
  }
  try {
    const f = fstatSync(fd);
    if (!f.isFile()) refuse(`the log ${name} is not a regular file`);
    if (userId() !== null && f.uid !== userId()) refuse(`the log ${name} is not the user's`);
    if ((f.mode & 0o777) !== 0o600) refuse(`the log ${name} is mode ${mode(f)}, not 600`);
    if (f.size > 64 * 1024 * 1024) refuse(`the log ${name} is larger than 64 MiB`);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

const POSE_LINE = /^\s*POSE ([A-Za-z_][A-Za-z0-9_]*)=(0x[0-9a-fA-F]{40})\s*$/;
const MAX_RANGE = 32;

// The lines run-step writes (test-layerzero/run-step.mjs): its header first, `RUN-STEP exit= token=` once forge ends,
// its footer last. HEADER lists the fields a header must carry; its other fields (forge=, files=, env=) are allowed and
// never read. The run token, drawn for each run, ties the footer to the header: forge prints what it likes, never it.
const HEADER = ['step', 'chain', 'mode', 'head', 'source', 'signer', 'nonce', 'block', 'token'];
const FOOTER = ['exit', 'nonce_after', 'block_after', 'token'];
const TOKEN = /^[0-9a-f]{32}$/;
const EXIT_LINE = /^RUN-STEP exit=([0-9]+) token=(\S+)$/;

/** The fields of a line `RUN-STEP k=v k=v ...`; null when the line is not one, has a word that is not k=v with k
 *  matching [a-z][a-z0-9_]*, or a key twice. */
function runStepFields(line) {
  const words = line.split(' ');
  if (words[0] !== 'RUN-STEP') return null;
  const o = Object.create(null);
  for (const w of words.slice(1)) {
    const m = /^([a-z][a-z0-9_]*)=(.*)$/.exec(w);
    if (!m || m[1] in o) return null;
    o[m[1]] = m[2];
  }
  return o;
}
const exactly = (o, keys) => o !== null && Object.keys(o).length === keys.length && keys.every((k) => k in o);

/** The header, the footer and the step's POSE address, from the log's text. */
function readRun(text, step, s, sourceCommit) {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  while (lines.length && lines.at(-1).trim() === '') lines.pop();
  // a simulation's log is refused as one, before its form is read: any mode= word of the first line but mode=broadcast
  const first = (lines[0] ?? '').split(' ');
  if (first[0] === 'RUN-STEP') {
    for (const w of first) if (w.startsWith('mode=') && w !== 'mode=broadcast') refuse(`the log is a ${w.slice(5)} log: a tracker is written from a broadcast only`);
  }
  const h = runStepFields(lines[0] ?? '');
  if (!h || !('step' in h)) refuse('the first line of the log is not a RUN-STEP header');
  for (const k of HEADER) if (!(k in h)) refuse(`the log header has no ${k}=`);
  if (!TOKEN.test(h.token)) refuse('the log header token is not a run token (32 hex digits)');
  const f = lines.length > 1 ? runStepFields(lines.at(-1)) : null;
  if (!f || !('nonce_after' in f)) refuse('the log ends without a RUN-STEP footer: the step did not finish');
  if (f.token !== h.token) refuse('the log footer does not carry the header\'s token: it is not the footer of this run');
  if (!exactly(f, FOOTER)) refuse(`the log footer is not RUN-STEP ${FOOTER.map((k) => `${k}=`).join(' ')}`);
  const body = lines.slice(1, -1);
  // every body line that starts with RUN-STEP, whatever follows it (a space, a tab, nothing), is this run's exit line
  for (const l of body) {
    if (!l.startsWith('RUN-STEP')) continue;
    const m = runStepFields(l);
    if (m && 'step' in m) refuse('the log holds two RUN-STEP headers');
    const x = EXIT_LINE.exec(l);
    if (!x || x[2] !== h.token) refuse('a RUN-STEP line between the header and the footer is not this run\'s RUN-STEP exit=<digits> token=');
    if (x[1] !== f.exit) refuse('a RUN-STEP exit= line between the header and the footer disagrees with the footer\'s exit=');
  }
  if (h.step !== step) refuse(`the log header is for step ${h.step}, not ${step}`);
  if (h.chain !== String(s.chain)) refuse(`the log header names chain ${h.chain}, step ${step} runs on ${s.chain}`);
  if (h.source !== sourceCommit) refuse(`the log ran from source ${h.source}, the pin is sealed at ${sourceCommit}`);
  if (!isAddr(h.signer)) refuse('the log header signer is not an address');
  if (!/^\d+$/.test(h.nonce)) refuse('the log header nonce is not a number');
  if (f.exit !== '0') refuse(`the step exited ${f.exit}: a tracker is written from a successful broadcast only`);
  if (!/^\d+$/.test(f.nonce_after)) refuse('the log footer nonce_after is not a number');
  const nonce = Number(h.nonce), nonceAfter = Number(f.nonce_after);
  if (nonceAfter <= nonce) refuse(`the nonce range [${nonce}, ${nonceAfter}) is empty: nothing was sent`);
  if (nonceAfter - nonce > MAX_RANGE) refuse(`the nonce range [${nonce}, ${nonceAfter}) is wider than ${MAX_RANGE}`);
  const found = new Map();
  for (const l of body) {
    const m = POSE_LINE.exec(l);
    if (m && s.pose.includes(m[1])) found.set(lc(m[2]), m[2]);
  }
  const names = s.pose.map((p) => `POSE ${p}=`).join(' or ');
  if (found.size === 0) refuse(`the log prints no ${names}`);
  if (found.size > 1) refuse(`${names} is printed more than once, with two addresses`);
  return { signer: getAddress(h.signer), nonce, nonceAfter, address: getAddress([...found.values()][0]) };
}

// ------------------------------------------------------------------------------------------------------ the chain

// An endpoint is named by its host only: a keyed provider carries its key in the URL path or query.
const hostOf = (url) => { try { return new URL(url).host; } catch { return 'an unparsable URL'; } };
const TEXT_MAX = 160;

/** The chain reads of one apply(), given its endpoints (chain id to URL). A node's text (the error of its answer, or the
 *  message of a fetch that failed) goes through the one filter of the demo readers, scripts/demo/server-text.mjs, as
 *  check-bytecode-corridor and run-step print it: told every endpoint before any call (a node may echo the other chain's
 *  URL) and the URL of each call, it names each URL by its host, withholds its path, query, path segments and query
 *  values of 8 characters or more (a node may echo one bare), writes each character outside printable ASCII as "?" and
 *  keeps the first 160 characters. fetch's own error quotes a value that is not a URL, which the filter is not told: that
 *  value is replaced by its host first. */
function chainReads(urls) {
  const filter = textFilter();
  for (const v of Object.values(urls ?? {})) filter.add(v);
  const short = (s, url) => filter.printable(String(s ?? '').split(url).join(hostOf(url)), TEXT_MAX);

  async function rpc(url, method, params) {
    filter.add(url);
    let r;
    try {
      r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000) });
    } catch (e) { refuse(`RPC ${hostOf(url)} unreachable: ${short(e.message, url)}`); }
    if (!r.ok) refuse(`RPC ${hostOf(url)} answered HTTP ${r.status} to ${method}`);
    let j;
    try { j = await r.json(); } catch { refuse(`RPC ${hostOf(url)} answered ${method} with something else than JSON`); }
    if (j.error) refuse(`RPC ${hostOf(url)} ${method}: ${short(j.error.message, url)}`);
    return j.result;
  }

  async function readAddress(url, to, getter) {
    const word = await rpc(url, 'eth_call', [{ to, data: id(getter).slice(0, 10) }, 'latest']);
    if (typeof word !== 'string' || !/^0x0{24}[0-9a-fA-F]{40}$/.test(word)) refuse(`${getter} of ${to} answered no address`);
    return getAddress('0x' + word.slice(26));
  }

  return { rpc, readAddress };
}

const quantity = (v, what) => {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]+$/.test(v)) refuse(`${what} is not a quantity`);
  return Number(BigInt(v));
};

// ------------------------------------------------------------------------------------------------ a redeploy step

async function record(step, s, { pin: pin0, tracker: tracker0, log, logDir, broadcast, rpc: urls }) {
  if (!pin0) refuse('no pin file: run "pin --execute" first');
  const pin = structuredClone(pin0), tracker = structuredClone(tracker0);
  const chain = s.chain, { side } = PINNED[chain], key = PINNED[chain].names[s.name];
  if (pin.generation !== GENERATION) refuse(`the pin is for generation ${pin.generation}, not ${GENERATION}`);
  if (!COMMIT.test(pin.source_commit ?? '')) refuse('the pin has no source_commit: run "seal-source --execute" first');
  const pred = pin.predecessor?.[chain], succ = pin.successor?.[chain];
  if (!pred || !succ || !(s.name in succ)) refuse(`the pin has no successor entry ${chain} ${s.name}`);
  if (succ[s.name] !== null) refuse(`the successor ${s.name} is already recorded (${succ[s.name]}): one CREATE per step`);
  const model = pred[s.name];
  if (!isAddr(model)) refuse(`the pin's predecessor ${chain} ${s.name} is not an address`);
  const current = tracker?.[side]?.contracts?.[key];
  if (lc(current) !== lc(model)) refuse(`the tracker's ${side}.contracts.${key} is ${current}, not the pinned predecessor ${model}`);
  if (tracker.generations !== undefined && !Array.isArray(tracker.generations)) refuse('the tracker\'s generations is not a list');
  const expected = (src) => {
    if (src.pinned) {
      if (!isAddr(pred[src.pinned])) refuse(`the pin has no predecessor ${chain} ${src.pinned}`);
      return { value: pred[src.pinned], what: `the pinned ${src.pinned}` };
    }
    if (src.successor) {
      const [c, n] = src.successor;
      const v = pin.successor?.[c]?.[n];
      if (!isAddr(v)) refuse(`step ${step} needs the successor ${n} recorded first`);
      return { value: v, what: `the successor ${n}` };
    }
    return null;
  };
  for (const [, ...sources] of s.identity) for (const src of sources) expected(src);

  // the log, under trust rule F
  const dir = logDirectory(logDir);
  const run = readRun(readLog(log, dir), step, s, pin.source_commit);
  const range = Array.from({ length: run.nonceAfter - run.nonce }, (_, i) => run.nonce + i);

  // the address: created by the signer in the range, code, control and identity read on chain
  if (!range.some((n) => lc(getCreateAddress({ from: run.signer, nonce: n })) === lc(run.address)))
    refuse(`${run.address} is not created by the signer ${run.signer} at a nonce in [${run.nonce}, ${run.nonceAfter})`);
  const url = urls?.[chain];
  if (typeof url !== 'string' || url === '') refuse(`no RPC for chain ${chain} (PC_RPC_${chain})`);
  const { rpc, readAddress } = chainReads(urls);
  const served = quantity(await rpc(url, 'eth_chainId', []), 'eth_chainId');
  if (served !== chain) refuse(`RPC ${hostOf(url)} serves chain ${served}, step ${step} runs on ${chain}`);
  // the code read as the demo readers read it (record-generation, wiring-check): hex data of whole bytes, else no code;
  // "0x" or zero bytes only is no code; an EIP-7702 delegation designator (0xef0100 and exactly 20 bytes, letter case
  // aside) is an EOA with a delegation, not the contract the signer created; any other answer that starts with 0xef is a
  // failed read (EIP-3541 forbids deploying such code). No refusal prints the answer.
  const code = await rpc(url, 'eth_getCode', [run.address, 'latest']);
  if (typeof code !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(code)) refuse(`no code at ${run.address} on chain ${chain}: eth_getCode answered no hex data of whole bytes (not printed)`);
  if (/^0x(?:00)*$/.test(code)) refuse(`no code at ${run.address} on chain ${chain}`);
  if (/^0xef0100[0-9a-f]{40}$/i.test(code)) refuse(`no code at ${run.address} on chain ${chain}: it answers an EIP-7702 delegation designator, an EOA with a delegation, not the contract the signer created (the delegate not printed)`);
  if (/^0xef/i.test(code)) refuse(`eth_getCode at ${run.address} on chain ${chain} answered data that starts with 0xef, which no code can: a failed read (not printed)`);
  for (const g of s.control) {
    const v = await readAddress(url, run.address, g);
    if (lc(v) !== lc(run.signer)) refuse(`${g} of ${run.address} is ${v}, not the signer ${run.signer} of the log`);
  }
  for (const [g, ...sources] of s.identity) {
    const v = await readAddress(url, run.address, g);
    for (const src of sources) {
      const e = expected(src) ?? { value: await readAddress(url, model, src.model), what: `the model's ${src.model}` };
      if (lc(v) !== lc(e.value)) refuse(`${g} of ${run.address} is ${v}, not ${e.value} (${e.what})`);
    }
  }

  // the transactions: forge's file gives leads, the chain confirms them
  if (!broadcast || !Array.isArray(broadcast.transactions)) refuse('no transaction list in forge\'s broadcast file');
  if (broadcast.chain !== undefined && Number(broadcast.chain) !== chain) refuse(`forge's broadcast file is for chain ${broadcast.chain}, not ${chain}`);
  // a hash is lower-cased before duplicates are removed: the same transaction cited in two letter cases is one lead
  const leads = [...new Set(broadcast.transactions.map((t) => (typeof t?.hash === 'string' ? lc(t.hash) : t?.hash)))];
  const txs = [];
  for (const h of leads) {
    if (typeof h !== 'string' || !HASH.test(h)) refuse(`forge's broadcast file holds a transaction hash that is not one: ${String(h).slice(0, 20)}`);
    const tx = await rpc(url, 'eth_getTransactionByHash', [h]);
    if (!tx) refuse(`transaction ${h} is unknown to chain ${chain}`);
    // as record-generation: a from that is not an address is refused before it is compared or printed
    if (typeof tx.from !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(tx.from)) {
      refuse(`transaction ${h}: eth_getTransactionByHash answered a from that is not an address (not printed)`);
    }
    if (lc(tx.from) !== lc(run.signer)) refuse(`transaction ${h} is from ${tx.from}, not the signer ${run.signer}`);
    const n = quantity(tx.nonce, `the nonce of ${h}`);
    if (n < run.nonce || n >= run.nonceAfter) refuse(`transaction ${h} has nonce ${n}, outside [${run.nonce}, ${run.nonceAfter})`);
    if (tx.blockNumber === null || tx.blockNumber === undefined) refuse(`transaction ${h} is not mined`);
    txs.push({ tx: lc(h), nonce: n, block: quantity(tx.blockNumber, `the block of ${h}`) });
  }
  for (const n of range) {
    if (!txs.some((t) => t.nonce === n)) refuse(`nonce ${n} of [${run.nonce}, ${run.nonceAfter}) has no confirmed transaction: the range has a gap`);
  }
  txs.sort((a, b) => a.nonce - b.nonce);
  // each recorded transaction's receipt, read on chain (forge's file carries receipts too: leads, never counted): a
  // status other than 1, or none, refuses the step, naming the transaction by its place in txs, never a value
  for (const [j, t] of txs.entries()) {
    const at = `step ${step}: txs[${j}] (transaction ${j + 1} of ${txs.length}, in nonce order)`;
    const receipt = await rpc(url, 'eth_getTransactionReceipt', [t.tx]);
    if (!receipt || typeof receipt !== 'object') refuse(`${at} has no receipt on chain ${chain}`);
    if (receipt.status === undefined || receipt.status === null) refuse(`${at} has a receipt without a status`);
    if (receipt.status !== '0x1') refuse(`${at} has a receipt whose status is not 1: the transaction reverted, or the chain gave another status (withheld)`);
  }

  pin.successor[chain][s.name] = run.address;
  tracker[side].contracts[key] = run.address;
  (tracker.generations ??= []).push({
    generation: pin.generation, step, chainId: chain, date: new Date().toISOString(), source_commit: pin.source_commit,
    signer: run.signer, replaced: { [`${side}.${key}`]: current }, successor: { [`${side}.${key}`]: run.address }, txs,
  });
  return { pin, tracker };
}

/** The logic without the command line. step: 'pin', 'seal-source' or a redeploy step; pin: the pin's JSON or null;
 *  tracker: the private tracker's JSON; head: the commit seal-source records; log, logDir, broadcast, rpc: what a
 *  redeploy step reads (rpc maps a chain id to its URL). Returns new { pin, tracker }, writes nothing, throws a Refusal. */
export async function apply(input) {
  const { step } = input ?? {};
  if (step === 'pin') return pinFrom(input);
  if (step === 'seal-source') return seal(input);
  if (typeof step !== 'string' || !Object.hasOwn(STEPS, step)) {
    refuse(`${typeof step === 'string' ? `unknown step ${shown(step)}` : 'a step that is not a string (withheld)'}; steps: pin, seal-source, ${Object.keys(STEPS).join(', ')}`);
  }
  return record(step, STEPS[step], input);
}

// ------------------------------------------------------------------------------------------- the command line

const rel = (p) => relative(ROOT, p) || p;
const json = (v) => JSON.stringify(v, null, 2) + '\n';

function exists(p) {
  try { lstatSync(p); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
function readJson(p, what) {
  let text;
  try { text = readFileSync(p, 'utf8'); } catch { refuse(`${what} ${shownPath(rel(p))} cannot be read`); }
  try { return JSON.parse(text); } catch { refuse(`${what} ${shownPath(rel(p))} is not JSON`); }
}
const readPin = () => (exists(PIN) ? readJson(PIN, 'the pin file') : null);

/** Replaces the files together: each new text goes to a temporary file beside it, then every file is renamed. */
function replace(files) {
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

function head() {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete env[k];
  const r = spawnSync('git', ['-C', ROOT, 'rev-parse', '--verify', 'HEAD^{commit}'], { encoding: 'utf8', env });
  if (r.status !== 0) refuse(`${ROOT} has no git HEAD`);
  return r.stdout.trim();
}

/** The options and the other words; `at` holds each word's position, the words after the script's name counted from 1.
 *  An unknown option is named as shown() names it: whole only when name-shaped, its value only when empty or an address,
 *  else withheld. */
function options(argv) {
  const o = { execute: false, broadcast: null, rest: [], at: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--execute') o.execute = true;
    else if (a === '--broadcast') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) refuse('--broadcast needs a value: it is given last or followed by another "--" argument, never taken as its value (withheld)');
      o.broadcast = v; i++;
    }
    else if (a.startsWith('-')) refuse(`unknown option ${shown(a)}`);
    else { o.rest.push(a); o.at.push(i + 1); }
  }
  return o;
}

const USAGE = `usage: pin | seal-source | <step> <log> [--broadcast <file>] [--execute]; steps: ${Object.keys(STEPS).join(', ')}`;
// The one text for a step outside STEPS, whatever it is and whatever follows it: the step is never echoed.
const OUTSIDE_STEPS = `a step outside pin, seal-source and the redeploy steps (withheld): the PoseDurcie steps are no longer recorded, and the redeploy steps record through chain reads; ${USAGE}`;

async function main(argv) {
  const o = options(argv);
  const [step, log, ...extra] = o.rest;
  if (!step) refuse(USAGE);
  if (step !== 'pin' && step !== 'seal-source' && !Object.hasOwn(STEPS, step)) refuse(OUTSIDE_STEPS);
  // a stray argument is named by its position, never echoed: a key typed by mistake must not reach stderr
  const stray = (n) => refuse(`unexpected argument at position ${o.at[n]} (its value withheld)`);
  if (extra.length) stray(2);
  if (step === 'pin' || step === 'seal-source') {
    if (log !== undefined) stray(1);
    if (o.broadcast !== null) refuse('--broadcast applies to a redeploy step only');
    const pin = readPin();
    if (step === 'seal-source' && !pin) refuse(`no pin file ${rel(PIN)}: run "pin --execute" first`);
    const tracker = step === 'pin' ? readJson(TRACKER, 'the tracker') : null;
    const r = await apply(step === 'pin' ? { step, pin, tracker } : { step, pin, tracker, head: head() });
    if (step === 'pin') console.log(json(r.pin).trimEnd());
    else console.log(`source_commit: null -> ${r.pin.source_commit}`);
    if (!o.execute) { console.log(`--execute absent: ${rel(PIN)} not written`); return 0; }
    if (step === 'pin') writeFileSync(PIN, json(r.pin), { flag: 'wx' });
    else replace([[PIN, json(r.pin)]]);
    console.log(`${rel(PIN)} written`);
    return 0;
  }
  const s = STEPS[step];
  const logDir = process.env.PC_STEP_LOG_DIR;
  if (!logDir) refuse('PC_STEP_LOG_DIR is unset: the log directory has no default');
  if (!log) refuse(`step ${step} needs its log`);
  const rpcs = { [SEPOLIA]: process.env[`PC_RPC_${SEPOLIA}`], [ARBITRUM]: process.env[`PC_RPC_${ARBITRUM}`] };
  if (!rpcs[s.chain]) refuse(`PC_RPC_${s.chain} is unset`);
  const pin = readPin();
  if (!pin) refuse(`no pin file ${rel(PIN)}: run "pin --execute" first`);
  const tracker = readJson(TRACKER, 'the tracker');
  const broadcast = readJson(o.broadcast ?? join(ROOT, 'broadcast', s.script, String(s.chain), `${s.fn}-latest.json`), 'forge\'s broadcast file');
  const r = await apply({ step, pin, tracker, log, logDir, broadcast, rpc: rpcs });
  const { side } = PINNED[s.chain], key = PINNED[s.chain].names[s.name], g = r.tracker.generations.at(-1);
  console.log(`pin successor ${s.chain} ${s.name}: null -> ${r.pin.successor[s.chain][s.name]}`);
  console.log(`tracker ${side}.contracts.${key}: ${tracker[side].contracts[key]} -> ${r.tracker[side].contracts[key]}`);
  console.log(`generations[]: ${g.step}, ${g.txs.length} transaction(s) confirmed: ${g.txs.map((t) => `${t.tx} (nonce ${t.nonce})`).join(', ')}`);
  if (!o.execute) { console.log('--execute absent: nothing written'); return 0; }
  replace([[TRACKER, json(r.tracker)], [PIN, json(r.pin)]]);
  console.log(`${rel(TRACKER)} and ${rel(PIN)} written`);
  return 0;
}

const entry = (() => {
  try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (entry) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(`update-tracker-set: refused: ${e instanceof Refusal ? e.message : String(e?.message ?? e).split('\n')[0]}`);
    process.exit(2);
  });
}
