#!/usr/bin/env node
// LIVE passes of the FX corridor on Sepolia and Arbitrum Sepolia, after the hardening of 2026-10-18.
//
// node examples/corridor-fx/live-pass.mjs funds      [--amount 1000]   prepare: arrival reserve, payer's plain EURX for two passes
// node examples/corridor-fx/live-pass.mjs compliant  [--amount 1000]   wrap, conditioned send, lock, exchange, delivery, unwrap
// node examples/corridor-fx/live-pass.mjs refusal    [--amount 1000]   beneficiary without credential: refused AT THE SOURCE
// node examples/corridor-fx/live-pass.mjs return     [--amount 1000]   residual case: refused at arrival, then funds returned
// node examples/corridor-fx/live-pass.mjs agent      [--amount 1000]   compliant pass paid by the agent under FI FR's mandate (vLEI)
// node examples/corridor-fx/live-pass.mjs refusal-vlei                  the payer presents a REVOKED OOR: no attestation, nothing is sent
// node examples/corridor-fx/live-pass.mjs agent-out-of-mandate [--amount 300000]  beyond the mandate ceiling: refused before any send
// node examples/corridor-fx/live-pass.mjs theft                         FI SG2 presents FI FR's attestation: runFor refuses, nothing is sent
// node examples/corridor-fx/live-pass.mjs unexpected-counterparty       the payer expects a different LEI: KYC_CP refuses before any send
// The sanctions and attestation refusals (refusal-sanctions, refusal-bit, refusal-key-source, refusal-signature-source,
// refusal-root-stale) and replay: run without a mode for the full usage line.
// --dry   (default) reads, computes, prints the plan and the balances, writes nothing; it refuses a pass whose wrap
//         the payer's plain EURX cannot fund (wrap-guard.mjs), which --execute would see as a reverted depositFor
// --execute        broadcasts (testnet demos only; simulate first = run without --execute). The vLEI refusal modes
// (refusal-vlei, agent-out-of-mandate, theft, unexpected-counterparty) NEVER broadcast: --execute there only writes
// their result file.
//
// vLEI (2026-10-22), active as soon as the tracer carries VleiAttestationPolicy on BOTH chains; without it, everything is unchanged.
// It is KYC_CP, knowledge of the counterparty, played BEFORE value moves (before even the wrap):
// - the FI SG1 node, before signing its arrival attestation, has the PAYER's vLEI presentation verified (its OOR, or the
// agent's mandate and the granter's OOR upstream), its wallet linkage and its LEI against the expected LEI;
// - FI FR, before sending, has the BENEFICIARY's vLEI presentation, its linkage and its expected LEI verified, then replays
// in read mode the arrival policy (runFor on Arbitrum).
// The attester (vlei/attester/attester.mjs) then signs the EIP-712 proofs that each wrapper's policy verifies at the
// gated transfer (payer at the source, beneficiary at arrival); the VleiReliedUpon event keeps the record.
// Env: PC_VLEI_PAYER (record, default fi-fr-payeur), PC_VLEI_BENEFICIARY (default fi-sg1-beneficiaire), PC_VLEI_LEI_PAYER and
// PC_VLEI_LEI_BENEFICIARY (expected LEIs, default those of the fi-fr-payeur and fi-sg1-beneficiaire records), VLEI_ATTESTER_PRIVATE_KEY
// (by name), PC_FX_TRACKER (another tracer, read). Pinned TEST root (not GLEIF), fictional LEIs prefixed DEMO.
//
// Everything is READ: addresses from the tracer `fx-corridor.json`, chain balances and events, Policy Manager checks.
// Keys sourced by NAME (DEPLOYER_PRIVATE_KEY, BANK_FR_PRIVATE_KEY, BANK_SG1_PRIVATE_KEY, NODE_DEMO_KEY) in .env.local
// at the repository root (or PC_ENV_DIR from a worktree), never printed. Sends go through txutil.mjs.
// Output: live-result.json (compliant), live-result-refusal.json (refusal at the source), live-result-return.json (return),
// and for the other modes the live-result-<name>.json each one prints as "written".
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Wallet, Contract, Interface, AbiCoder, SigningKey, zeroPadValue, toBeHex, parseUnits, formatUnits, id as idOf, keccak256,
  toUtf8String, getBytes,
} from 'ethers';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { providerFor, withRetries, sendTx } from './txutil.mjs';
import { eurxForWrap, eurxForTwoPasses, wrapRefusal } from './wrap-guard.mjs';
import { attester as attestVlei, PROOF_ABI, POLICY_ABI as VLEI_ABI, party as partyVlei, leiKey } from '../../vlei/attester/attester.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const toolkit = join(here, '..', '..');
const TRACKER = process.env.PC_FX_TRACKER || join(toolkit, 'test-layerzero', 'deployments-leg', 'fx-corridor.json');
const EXECUTE = process.argv.includes('--execute');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const MODE = process.argv[2];
const AMOUNT = parseUnits(arg('--amount', MODE === 'agent-out-of-mandate' ? '300000' : '1000'), 18); // beyond the mandate (250 000) by default
const ORG = idOf('node');
const fmt = (x) => formatUnits(x, 18);
const log = (m) => console.log(m);

function loadEnv() {
  const dir = process.env.PC_ENV_DIR || toolkit;
  for (const f of ['.env', '.env.local']) {
    try {
      for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
        const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    } catch { /* file absent */ }
  }
}
/** The private key in the variable `name` of `env`, an object of loaded variables (never the process environment itself).
 *  Every variable read here holds a private key: it reaches a wallet only as 0x and 64 hex digits, as loaded, untrimmed.
 *  A missing, empty or malformed value throws an Error that names the variable and carries no part of the value (no cause,
 *  no value field), so no library error can echo a key to stderr and the launcher's relay. */
export function keyFrom(name, env) {
  const v = env?.[name];
  if (v === undefined || v === null || v === '') throw new Error(`variable ${name} not found (read by name)`);
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`variable ${name} is not a private key (0x and 64 hex digits expected; its value is not shown)`);
  return v;
}
function key(name) { return keyFrom(name, process.env); }

const ERC20 = [
  'function balanceOf(address) view returns (uint256)', 'function mint(address,uint256)', 'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)', 'function decimals() view returns (uint8)',
];
const WRAP = [
  ...ERC20, 'function depositFor(address,uint256) returns (bool)', 'function withdrawTo(address,uint256) returns (bool)',
  'function totalSupply() view returns (uint256)', 'function underlying() view returns (address)', 'function owner() view returns (address)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event TokenWrap(address indexed from, address indexed to, uint256 amount, address underlying)',
  'event TokenUnwrap(address indexed from, address indexed to, uint256 amount, address underlying)',
];
const ADAPTER = [
  'function stageContext(bytes)', 'function quoteSend((uint32 dstEid,bytes32 to,uint256 amountLD,uint256 minAmountLD,bytes extraOptions,bytes composeMsg,bytes oftCmd),bool) view returns (tuple(uint256 nativeFee,uint256 lzTokenFee))',
  'function send((uint32 dstEid,bytes32 to,uint256 amountLD,uint256 minAmountLD,bytes extraOptions,bytes composeMsg,bytes oftCmd),(uint256 nativeFee,uint256 lzTokenFee),address) payable returns (tuple(bytes32 guid,uint64 nonce,tuple(uint256 nativeFee,uint256 lzTokenFee) fee),tuple(uint256 amountSentLD,uint256 amountReceivedLD))',
  'function beneficiaryGate() view returns (address)', 'function inboundAmount(bytes32) view returns (uint256)',
  'event OFTSent(bytes32 indexed guid, uint32 dstEid, address indexed fromAddress, uint256 amountSentLD, uint256 amountReceivedLD)',
];
const COMPOSER = [
  'function composePayloadFor(address,uint256,uint256,bytes) pure returns (bytes)',
  'function composePayloadForRoute(address,uint256,uint8,uint256,bytes) pure returns (bytes)',
  'function lastRefusal() view returns (bytes)', 'function refusals(bytes32) view returns (address payer,uint32 srcEid,uint8 state,uint256 amount)',
  'function surplus(bytes32) view returns (uint256)', 'function quoteReturn(bytes32,(bytes debitAttestation,bytes creditAttestation,bytes extraOptions)) view returns (uint256)',
  'function returnToSource(bytes32,(bytes debitAttestation,bytes creditAttestation,bytes extraOptions)) payable',
  'event Delivered(bytes32 indexed guid, address indexed beneficiary, uint256 amountInEur, uint256 amountOutSgd)',
  'event Refused(bytes32 indexed guid, address indexed beneficiary, uint256 amountInEur, bytes reason)',
  'event SurplusKept(bytes32 indexed guid, uint256 attestedOut, uint256 surplus)',
  'event ReturnedToSource(bytes32 indexed guid, address indexed payer, uint32 srcEid, uint256 amountLD)',
];
const SEAL = ['function digest((bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp)) view returns (bytes32)'];
const BINDING = [
  'function commitment(bytes16,address,address,uint256,address,string) view returns (bytes32)',
  'function rangeCommitment(bytes16,address,address,bytes32,address,string) view returns (bytes32)',
  'function rangeRef(uint128,uint128) pure returns (bytes32)',
];
const QUOTER = ['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)'];
const POOL = ['event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)'];
const GATE = ['function entryOf(address) view returns (tuple(bool present,uint40 credentialExpiresAt,uint64 mirroredAt))', 'function requireValid(address,bytes) view'];
const CREDS = ['function registerCredential(bytes32,bytes32,uint40,bytes)', 'function isValid(bytes32,bytes32) view returns (bool)'];
const IDS = ['function getIdentity(address) view returns (bytes32)'];
const ITEMS = 'tuple(uint8 kind,bytes32 orgId,tuple(bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp) sig,bytes32 r,bytes32 s,bytes32 qx,bytes32 qy)[]';
const CODES = ['customer-due-diligence', 'sanctions-screening', 'transaction-threshold'];
const MANAGER_EVENTS = [
  'event PolicyRunComplete(address indexed sender, address indexed target, bytes4 selector, uint8 result)',
  'error PolicyRunRejected(bytes4 selector, address policy, string reason)',
];
const ERRS = new Interface([
  ...MANAGER_EVENTS,
  'error BeneficiaryNotMirrored(address beneficiary)', 'error BeneficiaryMirrorStale(address beneficiary, uint64 mirroredAt, uint32 maxAge)',
  'error BeneficiaryCredentialExpired(address beneficiary, uint40 expiredAt)', 'error ProofNotAuthentic(string checkCode)',
  'error ProofMissingCheck(string checkCode)', 'error ProofNotBound(string checkCode)', 'error ProofStale(string checkCode)',
  'error ProofBelowThreshold(string checkCode)', 'error ProofRangeIncoherent(uint256 signedMin,uint256 signedMax,uint256 payloadMin,uint256 payloadMax)',
  'error PriceOutsideReference(uint256 out,uint256 referenceFloor)', 'error OutBelowAttested(uint256 out,uint256 attestedOut)',
  'error TooLittleReceived()', 'error PolicyRejected(string reason)',
]);

/** Decode a revert reason in clear text, inventing nothing: error name and arguments, otherwise the raw bytes. */
export function reason(data) {
  if (!data || data === '0x') return 'empty revert';
  try {
    const e = ERRS.parseError(data);
    return `${e.name}(${e.args.map((a) => String(a)).join(', ')})`;
  } catch { return `selector ${String(data).slice(0, 10)} not decoded`; }
}

function ctx() {
  loadEnv();
  const tr = JSON.parse(readFileSync(TRACKER, 'utf8'));
  const sep = providerFor('sepolia'), arb = providerFor('arbitrum');
  const s = tr.source.contracts, d = tr.destination.contracts;
  const w = (name, p) => new Wallet(key(name), p);
  const node = new Wallet(key('NODE_DEMO_KEY'));
  const c = {
    tr, sep, arb, s, d, node,
    // PC_PAYER_KEY=BANK_SG1_PRIVATE_KEY (2026-10-20): a payer OTHER than FI FR. The key is sourced by NAME; the payer becomes the address it
    // derives from, and the check "the key derives from the tracer's address" then applies to that address.
    walletPayer: w(process.env.PC_PAYER_KEY || 'BANK_FR_PRIVATE_KEY', sep), walletBenef: w('BANK_SG1_PRIVATE_KEY', arb),
    payer: process.env.PC_PAYER_KEY ? new Wallet(key(process.env.PC_PAYER_KEY)).address : tr.parties.addresses.payer, benef: tr.parties.addresses.beneficiary,
    deployerSep: w('DEPLOYER_PRIVATE_KEY', sep), deployerArb: w('DEPLOYER_PRIVATE_KEY', arb),
    eurxSep: new Contract(s.EURX_TokenRep, ERC20, sep), wSrc: new Contract(s.wEURX_PolicyWrapper, WRAP, sep),
    adapter: new Contract(s.SRC_ADAPTER_FX, ADAPTER, sep),
    eurxArb: new Contract(d.EURX_reception_TokenRep, ERC20, arb), sgdx: new Contract(d.SGDX_delivery_TokenRep, ERC20, arb),
    wEurArb: new Contract(d.wEURX_reception_PolicyWrapper, WRAP, arb), wSgd: new Contract(d.wSGDX_delivery_PolicyWrapper, WRAP, arb),
    composer: new Contract(d.COMPOSER_ARBITRUM_FX, COMPOSER, arb),
    sealSrc: new Contract(s.TestSeal, SEAL, sep), sealDst: new Contract(d.TestSeal, SEAL, arb),
    bindSrc: new Contract(s.AtelierEnvelopeBindingPolicy, BINDING, sep), bindDst: new Contract(d.AtelierEnvelopeBindingPolicy, BINDING, arb),
    quoter: new Contract(tr.destination.uniswapV3Canonical.QuoterV2, QUOTER, arb),
  };
  // vLEI: active only if the policy is installed on BOTH wrappers; otherwise no field is read and nothing changes
  c.vleiActive = withVlei(c);
  if (c.vleiActive) {
    c.vleiSrc = new Contract(s.VleiAttestationPolicy, VLEI_ABI, sep);
    c.vleiDst = new Contract(d.VleiAttestationPolicy, VLEI_ABI, arb);
    c.vleiPayerParty = process.env.PC_VLEI_PAYER || 'fi-fr-payeur';
    c.vleiBeneficiaryParty = process.env.PC_VLEI_BENEFICIARY || 'fi-sg1-beneficiaire';
    c.expectedLeis = {
      payer: process.env.PC_VLEI_LEI_PAYER || partyVlei('fi-fr-payeur').lei,
      beneficiary: process.env.PC_VLEI_LEI_BENEFICIARY || partyVlei('fi-sg1-beneficiaire').lei,
    };
    c.vleiCache = new Map();
    c.vleiLatest = {};
  }
  if (c.walletPayer.address.toLowerCase() !== c.payer.toLowerCase()) throw new Error('BANK_FR_PRIVATE_KEY does not derive the payer of the tracker: refusal');
  if (c.walletBenef.address.toLowerCase() !== c.benef.toLowerCase()) throw new Error('BANK_SG1_PRIVATE_KEY does not derive the beneficiary of the tracker: refusal');
  return c;
}

/** An attestation item signed by the node's key, on the digest the seal READS itself (the contract is the source of truth). */
async function item(sealContract, signer, { uetr, code, cdh, ref, ts }) {
  const sig = [uetr, code, true, cdh, ref, ts];
  const digest = await sealContract.digest(sig);
  const s = new SigningKey(signer.privateKey).sign(digest);
  return [0, ORG, sig, s.r, s.s, zeroPadValue(signer.address, 32), zeroPadValue(toBeHex(s.v), 32)];
}
export const enc = (items) => AbiCoder.defaultAbiCoder().encode([ITEMS], [items]);
/** The extended context: the SAME items array, followed by the vLEI proof (policies already installed read the array alone). */
export const encVlei = (items, proof) => AbiCoder.defaultAbiCoder().encode([ITEMS, PROOF_ABI], [items, proof]);

/** Attestation of the SOURCE leg (exact): payer to adapter, EUR amount. With `proof` (vLEI), the extended context. */
async function attSource(c, uetr, from, to, amount, ts, extra = [], proof = null) {
  const items = [];
  for (const code of CODES) {
    const cdh = await c.bindSrc.commitment(uetr, from, to, amount, c.wSrc.target, code);
    items.push(await item(c.sealSrc, c.node, { uetr, code, cdh, ref: '0x' + '00'.repeat(32), ts }));
  }
  const all = [...items, ...extra]; // the ZK items (kind 2) follow the signed items, in the SAME array
  return proof ? encVlei(all, proof) : enc(all);
}
/** Attestation of the ARRIVAL leg (range): composer to beneficiary, wSGDX. With `proof` (vLEI), the extended context. */
async function attArrival(c, uetr, to, minOut, maxOut, ts, extra = [], proof = null) {
  const ref = await c.bindDst.rangeRef(minOut, maxOut);
  const items = [];
  for (const code of CODES) {
    const cdh = await c.bindDst.rangeCommitment(uetr, c.composer.target, to, ref, c.wSgd.target, code);
    items.push(await item(c.sealDst, c.node, { uetr, code, cdh, ref, ts }));
  }
  const all = [...items, ...extra];
  return proof ? encVlei(all, proof) : enc(all);
}

/** The two pools of the USD pivot (EURX/USDX, USDX/SGDX, 0.01 % tier), read once from the factory: the tracer names the
 *  direct pool only, and a pass through the pivot moves these two (2026-11-11). */
async function poolsPivot(c) {
  if (c.poolsPivot) return c.poolsPivot;
  const f = new Contract(c.tr.destination.uniswapV3Canonical.UniswapV3Factory, ['function getPool(address,address,uint24) view returns (address)'], c.arb);
  const usdx = new Contract(c.d.USDX_pivot_TokenRep, ERC20, c.arb);
  const eurusd = await withRetries(() => f.getPool(c.d.EURX_reception_TokenRep, c.d.USDX_pivot_TokenRep, 100), { label: 'pivot pool' });
  const usdsgd = await withRetries(() => f.getPool(c.d.USDX_pivot_TokenRep, c.d.SGDX_delivery_TokenRep, 100), { label: 'pivot pool' });
  c.poolsPivot = { usdx, eurusd, usdsgd };
  return c.poolsPivot;
}

async function readBalances(c) {
  const r = async (f) => withRetries(f, { label: 'balance read' });
  const pv = await poolsPivot(c);
  return {
    time: new Date().toISOString(),
    payer_wEURX: await r(() => c.wSrc.balanceOf(c.payer)), payer_EURX: await r(() => c.eurxSep.balanceOf(c.payer)),
    adapter_lock_EURX: await r(() => c.eurxSep.balanceOf(c.adapter.target)), supply_wEURX_source: await r(() => c.wSrc.totalSupply()),
    arrival_reserve_EURX: await r(() => c.eurxArb.balanceOf(c.d.RECV_ADAPTER_EUR)),
    pool_EURX: await r(() => c.eurxArb.balanceOf(c.d.pool_EURX_SGDX)), pool_SGDX: await r(() => c.sgdx.balanceOf(c.d.pool_EURX_SGDX)),
    beneficiary_wSGDX: await r(() => c.wSgd.balanceOf(c.benef)), beneficiary_SGDX: await r(() => c.sgdx.balanceOf(c.benef)),
    composer_wEURX: await r(() => c.wEurArb.balanceOf(c.composer.target)),
    eurusd_EURX: await r(() => c.eurxArb.balanceOf(pv.eurusd)), eurusd_USDX: await r(() => pv.usdx.balanceOf(pv.eurusd)),
    usdsgd_USDX: await r(() => pv.usdx.balanceOf(pv.usdsgd)), usdsgd_SGDX: await r(() => c.sgdx.balanceOf(pv.usdsgd)),
  };
}
const readable = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'bigint' ? fmt(v) : v]));

// The map of the service shows each transaction as it lands and the balances under the level (owner, 2026-11-11): a
// result made by track() prints one line per leg it records (PC_TX={...}) and one per balance read it stores
// (PC_BALANCES={...}). The launcher relays the lines; the service turns them into events. Nothing else changes.
const CHAIN_ID = { sepolia: 11155111, 'arbitrum-sepolia': 421614 };
const announce = (type, o) => console.log(`PC_${type}=${JSON.stringify(o)}`);
function announceLeg(j) {
  const chainId = CHAIN_ID[j && j.chain];
  if (chainId && typeof j.tx === 'string' && /^0x[0-9a-fA-F]{64}$/.test(j.tx)) announce('TX', { leg: j.leg, chainId, tx: j.tx, status: j.status ?? null });
}
function track(res) {
  const legs = [];
  Object.defineProperty(legs, 'push', { enumerable: false, value: (...ls) => { ls.forEach(announceLeg); return Array.prototype.push.apply(legs, ls); } });
  legs.push(...(res.legs || []));
  res.legs = legs;
  if (res.balances_before) announce('BALANCES', { phase: 'before', ...res.balances_before });
  return new Proxy(res, {
    set(t, k, v) {
      t[k] = v;
      if ((k === 'balances_before' || k === 'balances_after') && v && typeof v === 'object') announce('BALANCES', { phase: k === 'balances_after' ? 'after' : 'before', ...v });
      return true;
    },
  });
}

async function quote(c, tokenIn, tokenOut, fee, amount) {
  const [out] = await c.quoter.quoteExactInputSingle.staticCall([tokenIn, tokenOut, amount, fee, 0]);
  return out;
}

/** The two quotes (direct and pivot) and the route chosen by the rule: highest output, tie goes to direct. */
async function chooseRoute(c, amount) {
  const d = c.d;
  const direct = await quote(c, d.EURX_reception_TokenRep, d.SGDX_delivery_TokenRep, 100, amount);
  const usd = await quote(c, d.EURX_reception_TokenRep, d.USDX_pivot_TokenRep, 100, amount);
  const pivot = await quote(c, d.USDX_pivot_TokenRep, d.SGDX_delivery_TokenRep, 100, usd);
  const route = pivot > direct ? 1 : 0;
  return { direct, pivot, route, output: route === 1 ? pivot : direct };
}

// Gas of the conditioned `send`: 9,000,000 was no longer enough with the vLEI policy (measurement of 2026-10-22: 9,871,350 estimated,
// hard failure at 8,874,788 out of 9,000,000, tx 0x91e75b21... block 11966123). Sepolia per-transaction ceiling: 16,777,216.
const SEND_GAS = BigInt(process.env.PC_SEND_GAS || 13_000_000);
const FEES = { dstEid: null };
function param(c, composeMsg, amount, oftCmd = '0x') {
  return {
    dstEid: c.tr.destination.eid, to: zeroPadValue(c.composer.target, 32), amountLD: amount, minAmountLD: amount,
    extraOptions: '0x', composeMsg, oftCmd,
  };
}

// ── sanctions proofs (lot 6): produced OFF-CHAIN and BEFORE the transfer, one per screened party ────────────
// The Policy Wrapper concentrates all screening (AtelierZkSanctionsWrapperPolicy, a universal policy): it screens the
// `from` and the `to` of the gated transfer, excluding the rail's "conduits" (adapter, composer, return receiver). A leg entering
// the rail therefore has only one screenable party on the source wrapper side (the payer), and the arrival leg has only one (the
// beneficiary). The proofs are kind 2 items, code `sanctions-zkp-public`, in the SAME array as the attestation.
const ZK_DIR = join(toolkit, 'zk', 'sanctions');
// A host without Go names a prover built for it (its deployment cross-compiles the same
// ./cmd/prove-sanctions): PC_SANCTIONS_PROVER. Elsewhere the prover is built from the tree before each proof, as before.
const PROVER = process.env.PC_SANCTIONS_PROVER || join(tmpdir(), 'prove-sanctions-corridor');
const ZK_CODE = 'sanctions-zkp-public';
function buildProver() {
  if (process.env.PC_SANCTIONS_PROVER) { if (!existsSync(PROVER)) throw new Error(`PC_SANCTIONS_PROVER names no file: ${PROVER}`); return; }
  mkdirSync(dirname(PROVER), { recursive: true });
  execFileSync('go', ['build', '-o', PROVER, './cmd/prove-sanctions'], { cwd: ZK_DIR, stdio: 'pipe' });
}
/** One proof for the `id` party of the transfer (from, to) on `wrapper`. Exact amount (`amount`) or range (`min`, `max`).
 *  Returns { code: 3, message } if the party is in the list (NO proof exists), otherwise { code: 0, item }. */
function proveParty(c, { wrapper, chainid, uetr, from, to, id, party: party, amount, min, max }) {
  buildProver();
  const pk = process.env.SANCTIONS_PK || join(homedir(), '.aiko-ceremonies', 'sanctions-v1', 'pk', 'pk.bin');
  if (!existsSync(pk)) throw new Error('proof key not found (SANCTIONS_PK or ~/.aiko-ceremonies/sanctions-v1/pk/pk.bin)');
  const output = join(tmpdir(), `proof-${party}-${Date.now()}.json`);
  const amountArgs = min !== undefined ? ['--min', String(min), '--max', String(max)] : ['--amount', String(amount)];
  const r = spawnSync(PROVER, ['prove', '--snapshot', 'lists/demo-sanctions-v1.json', '--wrapper', wrapper, '--uetr', uetr,
    '--payer', from, '--beneficiary', to, ...amountArgs, '--chainid', String(chainid),
    '--pk', pk, '--circuit', 'ceremony-output/circuit.json', '--vk', 'ceremony-output/vk.bin', '--party', party, '--type', 'address', '--id', id, '--output', output],
  { cwd: ZK_DIR, encoding: 'utf8' });
  if (r.status === 3) return { code: 3, message: (r.stderr || '').trim() };
  if (r.status !== 0) throw new Error(`prove-sanctions (${party}) : ${(r.stderr || r.stdout || '').trim().slice(0, 300)}`);
  const w = JSON.parse(readFileSync(output, 'utf8')).preuve;
  return { code: 0, item: [2, w[0], [uetr, ZK_CODE, true, w[1], w[2], BigInt(w[3])], w[4], w[5], w[6], w[7]] };
}
const withSanctions = (c) => !!(c.s.AtelierZkSanctionsWrapperPolicy && c.d.AtelierZkSanctionsWrapperPolicy);
const POLICY_ZK = ['function runFor(address subject,address from,address to,uint256 amount,bytes context) view returns (uint8)'];
/** Client pre-check: eth_call of `runFor` on the leg's chain, same verdict as the transaction (returns the reason). */
async function zkPrecheck(c, chain, { subject, from, to, amount, context }) {
  const adr = chain === 'sepolia' ? c.s.AtelierZkSanctionsWrapperPolicy : c.d.AtelierZkSanctionsWrapperPolicy;
  const pol = new Contract(adr, POLICY_ZK, chain === 'sepolia' ? c.sep : c.arb);
  try { await pol.runFor.staticCall(subject, from, to, amount, context, { gasLimit: 30_000_000n }); return { ok: true }; } catch (e) { return { ok: false, reason: reason(e.data) }; }
}


// ── vLEI: KYC_CP, knowledge of the counterparty (2026-10-22) ─────────────────────────────────────────────────
// Three questions before value moves: is the institution on the other side the one I believe it is (expected LEI), does the person or
// the agent acting for it have the right to (OOR, or a mandate under an OOR), is this wallet the one linked to it (linkage signed in both
// senses). The attester answers with the KERI/ACDC verifier, then signs an EIP-712 proof bound to THIS transfer; the wrapper's
// `VleiAttestationPolicy` verifies it at the gated transfer and emits `VleiReliedUpon`.
/** True if the vLEI policy is installed on both wrappers; installing it on a single chain is an incoherent state: refusal. */
function withVlei(c) {
  const src = !!c.s.VleiAttestationPolicy, dst = !!c.d.VleiAttestationPolicy;
  if (src !== dst) throw new Error(`vLEI policy set on a single chain (source ${src}, arrival ${dst}): inconsistent state, nothing is sent`);
  return src;
}
const CTL_SG1_ON_FR = 'FI SG1 node, before signing its arrival attestation : payer\'s vLEI presentation (OOR, or mandate and granter\'s OOR), wallet linkage, expected LEI';
const CTL_FR_ON_SG1 = 'FI FR, before sending : beneficiary\'s vLEI presentation, wallet linkage, expected LEI, then runFor of the arrival policy (Arbitrum)';
/** One attestation per (party, wallet, uetr, amount, expected LEI) and per pass: both FIs read the same report. */
async function attestInCache(c, keyCache, args) {
  if (!c.vleiCache.has(keyCache)) c.vleiCache.set(keyCache, await attestVlei({ ...args, attesterKey: key('VLEI_ATTESTER_PRIVATE_KEY') }));
  return c.vleiCache.get(keyCache);
}
/** The payer (controlled party of the source wrapper): its presentation, its linkage, its LEI against the LEI expected by FI SG1. */
async function vleiPayer(c, uetr, { party: party = c.vleiPayerParty, amount = AMOUNT, wallet = c.payer, expectedLei: expectedLei = c.expectedLeis.payer } = {}) {
  const r = await attestInCache(c, `payer|${party}|${wallet}|${uetr}|${amount}|${expectedLei}`, {
    name: party, chainId: c.tr.source.chainId, wallet, asset: c.wSrc.target, policy: c.vleiSrc, uetr, amount, decimals: 18, assetSymbol: 'EURX', expectedLei: expectedLei,
  });
  c.vleiLatest.payer = r;
  return r;
}
/** The beneficiary (controlled party of the arrival wrapper): its presentation, its linkage, its LEI against the LEI expected by FI FR. */
async function vleiBeneficiary(c, uetr, { party: party = c.vleiBeneficiaryParty, wallet = c.benef, expectedLei: expectedLei = c.expectedLeis.beneficiary } = {}) {
  const r = await attestInCache(c, `beneficiary|${party}|${wallet}|${uetr}|${expectedLei}`, {
    name: party, chainId: c.tr.destination.chainId, wallet, asset: c.wSgd.target, policy: c.vleiDst, uetr, assetSymbol: 'SGDX', expectedLei: expectedLei,
  });
  c.vleiLatest.beneficiary = r;
  return r;
}
const kycEntry = (r, control) => ({
  check: control, party: r.report.party, presented_lei: r.report.lei, expected_lei: r.report.expectedLei, role: r.report.role,
  roleTitle: r.report.roleTitle, verdict: r.signed, reasons: r.report.reasons, telStatus: r.report.telStatus, checkedAt: r.report.checkedAt,
});
/** Client pre-check: eth_call of the chain's vLEI policy `runFor`, same verdict as the gated transfer. */
async function vleiPrecheck(c, chain, { subject, from, to, amount, context }) {
  const pol = chain === 'sepolia' ? c.vleiSrc : c.vleiDst;
  try {
    const r = await pol.runFor.staticCall(subject, from, to, amount, context, { gasLimit: 30_000_000n });
    return Number(r) === 2 ? { ok: true } : { ok: false, reason: `result ${r} (Continue = 2 expected)` };
  } catch (e) { return { ok: false, reason: reason(e.data) }; }
}
const preState = (x) => (x.ok ? 'Continue' : x.reason);
/** The source with the payer's proof when vLEI is active (an attester refusal stops everything: nothing is sent). */
async function payerProofIfVlei(c, uetr, amount = AMOUNT) {
  if (!c.vleiActive) return null;
  const p = await vleiPayer(c, uetr, { amount });
  if (!p.signed) throw Object.assign(new Error(`payer vLEI refused (${p.report.party}): ${p.report.reasons.join(' ; ')}; nothing is sent`), { vleiRefusal: p.report });
  return p.proof;
}
async function attSourceControlled(c, uetr, amount, ts, extra = []) {
  return attSource(c, uetr, c.payer, c.adapter.target, amount, ts, extra, await payerProofIfVlei(c, uetr, amount));
}

/**
 * The two KYC_CP controls, BEFORE any transaction, and in this order:
 *  (b) the FI SG1 node checks FI FR (payer's vLEI presentation, linkage, expected LEI): if it refuses, it does not sign;
 *  (a) FI FR checks FI SG1 (beneficiary's vLEI presentation, linkage, expected LEI), then replays the arrival policy
 *      (runFor on Arbitrum) on the beneficiary's attestation; FI FR also replays the source policy (runFor on Sepolia).
 * The runFor contexts carry only the signed items (no sanctions proof): the vLEI policy reads only the first item's
 * uetr and the proof. Returns { ok, reason, payer, beneficiary, kyc_cp, precheck }.
 */
async function kycCp(c, { uetr, minOut, maxOut, amount = AMOUNT, payerParty = c.vleiPayerParty }) {
  const out = { ok: false, kyc_cp: { by_fi_sg1_on_fi_fr: null, by_fi_fr_on_fi_sg1: null }, precheck: { source: 'not played', arrival: 'not played' } };
  const p = await vleiPayer(c, uetr, { party: payerParty, amount });
  out.payer = p;
  out.kyc_cp.by_fi_sg1_on_fi_fr = kycEntry(p, CTL_SG1_ON_FR);
  if (!p.signed) { out.reason = `KYC_CP of FI SG1 on FI FR refused: ${p.report.reasons.join(' ; ')}; the FI SG1 node does not sign its arrival attestation`; return out; }
  const b = await vleiBeneficiary(c, uetr);
  out.beneficiary = b;
  const kFr = kycEntry(b, CTL_FR_ON_SG1);
  out.kyc_cp.by_fi_fr_on_fi_sg1 = kFr;
  if (!b.signed) { kFr.runFor_arbitrum = 'not played : no signed attestation'; out.reason = `KYC_CP of FI FR on FI SG1 refused: ${b.report.reasons.join(' ; ')}`; return out; }
  const ts = Math.floor(Date.now() / 1000) - 5;
  const dst = await attArrival(c, uetr, c.benef, minOut, maxOut, ts, [], b.proof);
  const src = await attSource(c, uetr, c.payer, c.adapter.target, amount, ts, [], p.proof);
  const [arr, dep] = await Promise.all([
    vleiPrecheck(c, 'arbitrum', { subject: c.wSgd.target, from: c.composer.target, to: c.benef, amount: maxOut, context: dst }),
    vleiPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount, context: src }),
  ]);
  kFr.runFor_arbitrum = preState(arr);
  out.precheck = { source: preState(dep), arrival: preState(arr) };
  if (!arr.ok) { kFr.verdict = false; out.reason = `KYC_CP of FI FR on FI SG1: the arrival policy refuses the beneficiary's attestation (${arr.reason})`; return out; }
  if (!dep.ok) { out.reason = `the source policy refuses the payer's attestation (${dep.reason})`; return out; }
  out.ok = true;
  return out;
}
/** The text showKyc prints after « KYC_CP by <FI> on <FI> : » for one kyc_cp entry: the verdict word (OK, or REFUSAL, never
 *  the map's evaluation-refusal word), party, LEIs, role, TEL status and reasons; « not played » when the control was not played. */
export function kycLine(x) {
  return x ? `${x.verdict ? 'OK' : 'REFUSAL'} (${x.party}, LEI ${x.presented_lei} / expected ${x.expected_lei}, ${x.role} ${x.roleTitle || ''}, TEL ${x.telStatus})${x.reasons.length ? ' : ' + x.reasons.join(' ; ') : ''}` : 'not played';
}
function showKyc(k) {
  log(`KYC_CP by FI SG1 on FI FR : ${kycLine(k.kyc_cp.by_fi_sg1_on_fi_fr)}`);
  log(`KYC_CP by FI FR on FI SG1 : ${kycLine(k.kyc_cp.by_fi_fr_on_fi_sg1)}`);
  log(`vLEI precheck (runFor): source ${k.precheck.source} ; arrival ${k.precheck.arrival}`);
}
const VLEI_IFACE = new Interface(VLEI_ABI);
/** The VleiReliedUpon events of a receipt, decoded, and cross-checked against the attester's report (condensed, role, wallet, signer). */
export function relianceVlei(receipt, policy, chain, report) {
  const out = [];
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== policy.toLowerCase()) continue;
    let ev;
    try { ev = VLEI_IFACE.parseLog(l); } catch { continue; }
    if (!ev || ev.name !== 'VleiReliedUpon') continue;
    const a = ev.args;
    const e = {
      chain: chain, tx: receipt.hash, block: receipt.blockNumber, policy: policy, subject: a.subject, uetr: a.uetr, wallet: a.wallet, lei: toUtf8String(getBytes(a.lei)),
      role: Number(a.role), credentialSaid: a.credentialSaid, holderAid: a.holderAid, rootAid: a.rootAid, mandateSaid: a.mandateSaid,
      verifiedAt: new Date(Number(a.verifiedAt) * 1000).toISOString(), verifier: a.verifier,
      terms: { termsHash: a.terms.termsHash, allocation: Number(a.terms.allocation), disputeRef: a.terms.disputeRef, sourceRef: a.terms.sourceRef },
    };
    if (report && report.digests) {
      const k = report.digests;
      e.matches_the_attester = e.lei === report.lei && e.role === report.roleAttestation && e.credentialSaid === k.credentialSaid
        && e.holderAid === k.holderAid && e.rootAid === k.rootAid && e.mandateSaid === k.mandateSaid && e.verifiedAt === report.verifiedAt
        && e.verifier.toLowerCase() === report.attester.toLowerCase() && e.wallet.toLowerCase() === report.wallet.toLowerCase()
        && (!report.terms || (e.terms.termsHash === report.terms.termsHash && e.terms.allocation === report.terms.allocation
          && e.terms.disputeRef === report.terms.disputeRef && e.terms.sourceRef === report.terms.sourceRef));
    }
    out.push(e);
  }
  return out;
}
/** The `vlei` entry of a result: policies, attester, both parties' reports, KYC_CP and whatever the caller adds. */
function vleiSummary(c, kyc, extra = {}) {
  const p = kyc ? kyc.payer : c.vleiLatest.payer, b = kyc ? kyc.beneficiary : c.vleiLatest.beneficiary;
  const one = p || b;
  return {
    warning: 'pinned TEST root (not GLEIF), fictional LEIs prefixed DEMO',
    source_policy: c.s.VleiAttestationPolicy, arrival_policy: c.d.VleiAttestationPolicy,
    attester: (p && p.report.attester) || (b && b.report.attester) || new Wallet(key('VLEI_ATTESTER_PRIVATE_KEY')).address,
    pinned_root: one ? one.report.pinnedRoot : null,
    payer: p ? p.report : null, beneficiary: b ? b.report : null,
    kyc_cp: kyc ? kyc.kyc_cp : { by_fi_sg1_on_fi_fr: p ? kycEntry(p, CTL_SG1_ON_FR) : null, by_fi_fr_on_fi_sg1: b ? kycEntry(b, CTL_FR_ON_SG1) : null },
    ...extra,
  };
}

// ── OFF-CHAIN control by the beneficiary's FI node (institution-node model) ──────────────────────────────────────
// Before any transaction, the beneficiary's node verifies its client with its own data and signs the arrival attestation
// only if the control passes. Here the node reads the identity registry of the arrival chain (its "data"); without
// a valid credential it REFUSES TO SIGN: no attestation, therefore no transaction. Without vLEI, the wrappers carry no
// identity policy (institution-node model): they check the list of required proofs, nothing else.
// vLEI active: the node's control BECOMES the vLEI verification. It first checks the counterparty (KYC_CP on the payer), then
// its client (vLEI presentation, linkage of wallet `address`, expected LEI); a refusal by the attester = no signature.
async function beneficiaryNodeControl(c, address, uetr) {
  if (c.vleiActive) {
    const p = await vleiPayer(c, uetr);
    if (!p.signed) return { ok: false, reason: `beneficiary node: KYC_CP on the payer refused (${p.report.reasons.join(' ; ')}), attestation not signed`, vlei: p };
    const r = await vleiBeneficiary(c, uetr, { wallet: address });
    if (!r.signed) return { ok: false, reason: `beneficiary node: vLEI verification refused for ${address} (${r.report.reasons.join(' ; ')}), attestation not signed`, vlei: r };
    return { ok: true, vlei: r };
  }
  const ids = new Contract(c.d.AtelierIds, IDS, c.arb); // the beneficiary FI's data (demo registry)
  const creds = new Contract(c.d.AtelierCreds, CREDS, c.arb);
  const ccid = await ids.getIdentity(address);
  if (ccid === '0x' + '00'.repeat(32)) return { ok: false, reason: `beneficiary node: ${address} is unknown to its FI (no identity), attestation not signed` };
  if (!(await creds.isValid(ccid, idOf('KYB')))) return { ok: false, reason: `beneficiary node: ${address} has no valid KYB credential, attestation not signed` };
  return { ok: true, ccid };
}
async function attArrivalControlled(c, uetr, to, minOut, maxOut, ts, extra = []) {
  const ctl = await beneficiaryNodeControl(c, to, uetr);
  if (!ctl.ok) throw Object.assign(new Error(ctl.reason), { nodeRefusal: ctl.reason });
  return attArrival(c, uetr, to, minOut, maxOut, ts, extra, ctl.vlei ? ctl.vlei.proof : null);
}

function newUetr() { return keccak256(AbiCoder.defaultAbiCoder().encode(['uint256', 'string'], [Date.now(), 'corridor-fx'])).slice(0, 34); }

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────
async function modeFunds(c) {
  const before = await readBalances(c);
  log(JSON.stringify(readable(before), null, 2));
  const reserveNeed = AMOUNT * 2n; // one compliant pass (consumed) and one return pass (given back)
  const missing = reserveNeed > before.arrival_reserve_EURX ? reserveNeed - before.arrival_reserve_EURX : 0n;
  log(`arrival reserve at ${fmt(before.arrival_reserve_EURX)} EURX, target ${fmt(reserveNeed)} : mint of ${fmt(missing)}`);
  log(`payer holdings: ${fmt(before.payer_EURX)} plain EURX and ${fmt(before.payer_wEURX)} wEURX; the pass wraps ${fmt(AMOUNT)} itself`);
  const plainMissing = eurxForTwoPasses({ amount: AMOUNT, eurx: before.payer_EURX, weurx: before.payer_wEURX });
  log(`plain EURX to mint for the payer (a compliant pass, then a return pass): ${fmt(plainMissing)}`);
  if (!EXECUTE) return log('--dry : nothing is written');
  if (missing > 0n) await sendTx(c.deployerArb, 'arbitrum', { to: c.eurxArb.target, data: c.eurxArb.interface.encodeFunctionData('mint', [c.d.RECV_ADAPTER_EUR, missing]) }, { label: 'mint of the arrival reserve' });
  if (plainMissing > 0n) await sendTx(c.deployerSep, 'sepolia', { to: c.eurxSep.target, data: c.eurxSep.interface.encodeFunctionData('mint', [c.payer, plainMissing]) }, { label: 'mint of the payer EURX' });
  log(JSON.stringify(readable(await readBalances(c)), null, 2));
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────
async function waitFor(fn, what, delayMs = 25 * 60_000) {
  const end = Date.now() + delayMs;
  while (Date.now() < end) {
    const r = await fn().catch(() => null);
    if (r) return r;
    await new Promise((res) => setTimeout(res, 15_000));
  }
  throw new Error(`TIMEOUT EXCEEDED: ${what}`);
}

/** Searches the composer for the Delivered or Refused event of the guid, starting from a block. */
async function arrivalIssue(c, guid, fromBlock) {
  const head = await c.arb.getBlockNumber();
  const dl = await c.composer.queryFilter(c.composer.filters.Delivered(guid), fromBlock, head);
  if (dl.length) return { issue: 'delivered', log: dl[0] };
  const rf = await c.composer.queryFilter(c.composer.filters.Refused(guid), fromBlock, head);
  if (rf.length) return { issue: 'refused', log: rf[0] };
  return null;
}

/** Events of the arrival receipt, decoded with the known ABIs: the two steps of the atomic one. */
async function arrivalLegs(c, hash) {
  const receipt = await c.arb.getTransactionReceipt(hash);
  const ifaces = [new Interface(WRAP), new Interface(POOL), new Interface(COMPOSER)];
  const evs = [];
  for (const l of receipt.logs) {
    for (const i of ifaces) {
      try { const p = i.parseLog(l); if (p) { evs.push({ address: l.address, name: p.name, args: p.args.toArray().map((a) => (typeof a === 'bigint' ? a.toString() : a)) }); break; } } catch { /* other ABI */ }
    }
  }
  return { hash, block: receipt.blockNumber, status: receipt.status, events: evs };
}

/** Refuses, in --dry as in --execute, a pass whose wrap the payer cannot fund (wrap-guard.mjs): a reverted depositFor
 *  on Sepolia is not what a pass shows. `wrapAll`: the compliant pass wraps the whole amount. */
async function requireEurxForWrap(c, amount, { wrapAll = false, read = null } = {}) {
  const s = read || await readBalances(c);
  const { needed, missing } = eurxForWrap({ amount, eurx: s.payer_EURX, weurx: s.payer_wEURX, wrapAll });
  if (missing > 0n) throw new Error(wrapRefusal(fmt(s.payer_EURX), fmt(needed)));
}

/** Wraps whatever is missing so the payer holds `amount` in wEURX: a refusal must be explained by the guard, never by an empty balance. */
async function ensureWrap(c, amount) {
  const wP = c.wSrc.connect(c.walletPayer), eP = c.eurxSep.connect(c.walletPayer);
  const a = await c.wSrc.balanceOf(c.payer);
  if (a >= amount) return null;
  const missing = amount - a;
  await sendTx(c.walletPayer, 'sepolia', { to: eP.target, data: eP.interface.encodeFunctionData('approve', [c.wSrc.target, missing]) }, { label: 'approve for the wrap' });
  return sendTx(c.walletPayer, 'sepolia', { to: wP.target, data: wP.interface.encodeFunctionData('depositFor', [c.payer, missing]) }, { label: 'depositFor (wrap)', gasLimit: 1_500_000n });
}

/** The compliant pass. `payerParty`: the payer's vLEI record (the agent under mandate for mode `agent`); `file`: the result. */
async function modeCompliant(c, { payerParty = c.vleiPayerParty, file = 'live-result.json', pass: pass = 'compliant' } = {}) {
  const { route, output: output, direct, pivot } = await chooseRoute(c, AMOUNT);
  const ref = c.tr.reference_fx.sgd_per_eur;
  const rate = Number(output) / Number(AMOUNT);
  const gapBps = (rate / ref - 1) * 1e4;
  const minOut = output - output / 100n, maxOut = output; // floor -1 %, ceiling = quote
  log(`route ${route} (direct ${fmt(direct)}, pivot ${fmt(pivot)}) ; expected output ${fmt(output)} SGDX ; rate ${rate.toFixed(6)} ; gap to the reference ${gapBps.toFixed(2)} bps ; floor ${fmt(minOut)}`);
  // vLEI: the two KYC_CP controls BEFORE the wrap; a refusal moves nothing, not even the payer's EURX (read-only in --dry too)
  let kyc = null, vleiUetr = null;
  if (c.vleiActive) {
    vleiUetr = newUetr();
    kyc = await kycCp(c, { uetr: vleiUetr, minOut, maxOut, payerParty });
    showKyc(kyc);
    if (!kyc.ok) throw new Error(`${kyc.reason} ; no transaction`);
  }
  const before = await readBalances(c);
  log(JSON.stringify(readable(before), null, 2));
  await requireEurxForWrap(c, AMOUNT, { wrapAll: true, read: before });
  if (!EXECUTE) return log('--dry : nothing is written');

  const res = track({ schema: 2, pass: pass, amount_eur: fmt(AMOUNT), route, direct_quote: fmt(direct), pivot_quote: fmt(pivot), expected_applied_rate: rate, reference_sgd_per_eur: ref, gap_to_reference_bps: Number(gapBps.toFixed(2)), min_out: fmt(minOut), balances_before: readable(before), legs: [] });
  const leg = (name, chain, receipt, extra = {}) => res.legs.push({ leg: name, chain: chain, tx: receipt.hash, block: receipt.blockNumber, status: receipt.status === 1 ? 'ok' : 'failure', ...extra });

  // 1. wrap: payer's approve then depositFor (a leg of the pass, no more hidden wrap)
  const eurxP = c.eurxSep.connect(c.walletPayer), wP = c.wSrc.connect(c.walletPayer);
  const wrapBefore = await c.wSrc.balanceOf(c.payer);
  if (process.env.PC_SKIP_WRAP) log('PC_SKIP_WRAP: wrap skipped (diagnostic only)');
  else await sendTx(c.walletPayer, 'sepolia', { to: eurxP.target, data: eurxP.interface.encodeFunctionData('approve', [c.wSrc.target, AMOUNT]) }, { label: 'approve for the wrap' });
  const rWrap = process.env.PC_SKIP_WRAP ? { hash: '0x', blockNumber: 0, status: 1 } : await sendTx(c.walletPayer, 'sepolia', { to: wP.target, data: wP.interface.encodeFunctionData('depositFor', [c.payer, AMOUNT]) }, { label: 'depositFor (wrap)', gasLimit: 1_500_000n });
  leg('wrap', 'sepolia', rWrap, { wEURX_before: fmt(wrapBefore), wEURX_after: fmt(await c.wSrc.balanceOf(c.payer)) });

  // 2. attestations and payload (with vLEI, the uetr is the one of the already-signed KYC_CP attestations)
  const uetr = vleiUetr || newUetr();
  const ts = Math.floor(Date.now() / 1000) - 5;
  // Sanctions proofs: ONE per screenable party of each leg, produced before the send. Source: the payer (the `to` is
  // the adapter, a conduit). Arrival: the beneficiary (the `from` is the composer, a conduit).
  let zkSrc = [], zkDst = [];
  if (withSanctions(c)) {
    const pS = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, id: c.payer, party: 'from', amount: AMOUNT });
    const pD = proveParty(c, { wrapper: c.wSgd.target, chainid: c.tr.destination.chainId, uetr, from: c.composer.target, to: c.benef, id: c.benef, party: 'to', min: minOut, max: maxOut });
    const listed = [pS, pD].find((x) => x.code === 3);
    if (listed) throw new Error(`sanctions: a party is on the list, no proof exists: ${listed.message}`);
    zkSrc = [pS.item]; zkDst = [pD.item];
  }
  const srcAtt = await attSource(c, uetr, c.payer, c.adapter.target, AMOUNT, ts, zkSrc, kyc ? kyc.payer.proof : null);
  // vLEI: the FI SG1 node already checked the counterparty and its client (kycCp); it now signs its arrival attestation
  const dstAtt = kyc
    ? await attArrival(c, uetr, c.benef, minOut, maxOut, ts, zkDst, kyc.beneficiary.proof)
    : await attArrivalControlled(c, uetr, c.benef, minOut, maxOut, ts, zkDst);
  const composeMsg = route === 0
    ? await c.composer.composePayloadFor(c.benef, minOut, maxOut, dstAtt)
    : await c.composer.composePayloadForRoute(c.benef, minOut, 1, maxOut, dstAtt);

  // 3. client pre-check (eth_call of runFor on each chain), then conditioned send: lock's approve, deposit of the
  // context, send (gated transfer, lock)
  if (withSanctions(c)) {
    const aSrc = await zkPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: srcAtt });
    const aDst = await zkPrecheck(c, 'arbitrum', { subject: c.wSgd.target, from: c.composer.target, to: c.benef, amount: maxOut, context: dstAtt });
    log(`sanctions precheck: source ${aSrc.ok ? 'Continue' : aSrc.reason} ; arrival ${aDst.ok ? 'Continue' : aDst.reason}`);
    if (!aSrc.ok || !aDst.ok) throw new Error(`sanctions precheck refused: ${aSrc.reason || ''} ${aDst.reason || ''}`);
    res.sanctions = {
      source_policy: c.s.AtelierZkSanctionsWrapperPolicy, arrival_policy: c.d.AtelierZkSanctionsWrapperPolicy, circuit: 'sanctions-non-membership-v1',
      list: 'SAN01 demo-sanctions-v1 (public demonstration list)', setup: 'demonstration ceremony',
      screened_parties: { source: ['payer'], arrival: ['beneficiary'] }, conduits: 'source adapter, return receiver, composer',
      client_precheck: { source: 'Continue', arrival: 'Continue' }, verified_by: 'each chain\'s Policy Wrapper, at its gated transfer',
    };
  }
  if (kyc) {
    // pre-check vLEI on the REAL contexts (sanctions proofs included), just before the send
    const [vS, vD] = await Promise.all([
      vleiPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: srcAtt }),
      vleiPrecheck(c, 'arbitrum', { subject: c.wSgd.target, from: c.composer.target, to: c.benef, amount: maxOut, context: dstAtt }),
    ]);
    log(`vLEI precheck (real contexts): source ${preState(vS)} ; arrival ${preState(vD)}`);
    if (!vS.ok || !vD.ok) throw new Error(`vLEI precheck refused: source ${preState(vS)} ; arrival ${preState(vD)}`);
    res.vlei = vleiSummary(c, kyc, {
      client_precheck: { kyc_cp: kyc.precheck, real_contexts: { source: preState(vS), arrival: preState(vD) } },
      reliance: { source: [], arrival: [] }, verified_by: 'VleiAttestationPolicy, at the end of each chain\'s Policy Wrapper list, at its gated transfer',
    });
  }
  const p = param(c, composeMsg, AMOUNT);
  const gasOptions = process.env.PC_LZ_OPTIONS || '0x';
  p.extraOptions = gasOptions;
  let fees;
  try {
    fees = await c.adapter.connect(c.walletPayer).quoteSend.staticCall(p, false, { gasLimit: 30_000_000n }); // called by the payer: the guard reads msg.sender
  } catch (e) {
    if (process.env.PC_DEBUG_CALLDATA && e.transaction) writeFileSync(process.env.PC_DEBUG_CALLDATA, JSON.stringify({ from: c.payer, to: c.adapter.target, data: e.transaction.data }));
    throw e;
  }
  log(`native LayerZero fees: ${fmt(fees.nativeFee)} ETH`);
  await sendTx(c.walletPayer, 'sepolia', { to: c.wSrc.target, data: c.wSrc.interface.encodeFunctionData('approve', [c.adapter.target, AMOUNT]) }, { label: 'adapter approve' });
  await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('stageContext', [srcAtt]), gasLimit: 9_000_000n }, { label: 'deposit of the source attestation', gasLimit: 9_000_000n });
  const rSend = await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('send', [p, [fees.nativeFee, 0n], c.payer]), value: fees.nativeFee, gasLimit: SEND_GAS }, { label: 'conditional send', gasLimit: SEND_GAS });
  const sent = rSend.logs.map((l) => { try { return c.adapter.interface.parseLog(l); } catch { return null; } }).find((x) => x && x.name === 'OFTSent');
  const guid = sent.args.guid;
  const wSrcI = new Interface(WRAP);
  const evSrc = rSend.logs.map((l) => { try { const x = wSrcI.parseLog(l); return x && { name: x.name, args: x.args.toArray().map(String) }; } catch { return null; } }).filter(Boolean);
  leg('transfer-source', 'sepolia', rSend, { note: 'transferFrom payer to adapter, gated by the source leg\'s Policy Manager (identity, attestation, linkage)', events: evSrc.filter((e) => e.name === 'Transfer') });
  leg('lock', 'sepolia', rSend, { note: 'adapter\'s withdrawTo : the wEURX is burned, the EURX stays locked with the adapter', events: evSrc.filter((e) => e.name === 'TokenUnwrap'), lock_after: fmt(await c.eurxSep.balanceOf(c.adapter.target)) });
  res.guid = guid; res.uetr = uetr;
  if (kyc) res.vlei.reliance.source = relianceVlei(rSend, c.s.VleiAttestationPolicy, 'sepolia', kyc.payer.report);
  const startBlock = await c.arb.getBlockNumber();
  log(`sent, guid ${guid}. Waiting for the LayerZero delivery to Arbitrum...`);

  // 4. arrival: the composer exchanges then delivers, in a single atomic transaction
  const arrival = await waitFor(() => arrivalIssue(c, guid, startBlock - 200), `delivery of the guid ${guid}`);
  const tx = arrival.log.transactionHash;
  const ja = await arrivalLegs(c, tx);
  res.issue = arrival.issue;
  if (kyc) res.vlei.reliance.arrival = relianceVlei(await c.arb.getTransactionReceipt(tx), c.d.VleiAttestationPolicy, 'arbitrum-sepolia', kyc.beneficiary.report);
  const named = (names) => ja.events.filter((e) => names.includes(e.name));
  res.legs.push({ leg: 'swap', stage: 1, chain: 'arbitrum-sepolia', tx, block: ja.block, status: 'ok', note: 'first step : unwrapping the wEURX, EURX to the pool, SGDX returned to the composer (market, no control)', events: ja.events.filter((e) => ['Transfer', 'TokenUnwrap', 'Swap'].includes(e.name) && !(e.name === 'Transfer' && e.address.toLowerCase() === c.wSgd.target.toLowerCase())) });
  res.legs.push({ leg: 'deliver', stage: 2, chain: 'arbitrum-sepolia', tx, block: ja.block, status: arrival.issue === 'delivered' ? 'ok' : 'refused', note: 'second step : wrapping the SGDX then transferring the wSGDX to the beneficiary under the controls ; same transaction, therefore atomic', events: [...named(['TokenWrap']), ...ja.events.filter((e) => e.name === 'Transfer' && e.address.toLowerCase() === c.wSgd.target.toLowerCase())] });
  res.arrival = ja;
  if (arrival.issue !== 'delivered') { res.refusal_reason = reason(await c.composer.lastRefusal()); log(`ARRIVAL REFUSED: ${res.refusal_reason}`); }

  // 5. unwrap: the beneficiary returns the wSGDX for SGDX
  if (arrival.issue === 'delivered') {
    const delivered = await c.wSgd.balanceOf(c.benef);
    res.delivered_wSGDX = fmt(delivered);
    const sgdBefore = await c.sgdx.balanceOf(c.benef);
    const wB = c.wSgd.connect(c.walletBenef);
    const rUn = await sendTx(c.walletBenef, 'arbitrum', { to: wB.target, data: wB.interface.encodeFunctionData('withdrawTo', [c.benef, delivered]) }, { label: 'withdrawTo (unwrap)', gasLimit: 1_500_000n });
    leg('unwrap', 'arbitrum-sepolia', rUn, { wSGDX_before: fmt(delivered), wSGDX_after: fmt(await c.wSgd.balanceOf(c.benef)), SGDX_before: fmt(sgdBefore), SGDX_after: fmt(await c.sgdx.balanceOf(c.benef)) });
    res.measured_applied_rate = Number(delivered) / Number(AMOUNT);
    res.measured_gap_to_reference_bps = Number(((res.measured_applied_rate / ref - 1) * 1e4).toFixed(2));
  }
  res.balances_after = readable(await readBalances(c));
  res.measured_at = new Date().toISOString();
  writeFileSync(join(here, file), JSON.stringify(res, null, 2) + '\n');
  log(`written ${file} (issue : ${res.issue})`);
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────
async function modeRefusal(c) {
  // Beneficiary without credential: BANK_SG2, never registered. Two trials, no funds must move:
  // (1) its node refuses to SIGN the attestation: no attestation exists, therefore no transaction;
  // (2) a third party tries to send using ANOTHER beneficiary's (valid) attestation: the pre-transaction guard refuses it.
  // vLEI active: trial (1) is the node's vLEI verification (BANK_SG2 is linked to no credential); trial (2)
  // carries the payer's VALID vLEI proof and BANK_SG1's valid one: only the diversion to `unknown` can cause a refusal.
  const unknown = process.env.BANK_SG2_ADDRESS;
  if (!unknown) throw new Error('BANK_SG2_ADDRESS not found (read by name)');
  const uetr = newUetr();
  const node = await beneficiaryNodeControl(c, unknown, uetr);
  log(`off-chain check by the beneficiary node: ${node.ok ? 'passes (unexpected)' : node.reason}`);
  const { route, output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  const ts = Math.floor(Date.now() / 1000) - 5;
  // The PAYER's sanctions proof is valid: the debit passes the source wrapper's policy, only the missing attestation of the
  // beneficiary can then make the send fail (the pre-transaction guard refuses it). Without that, the refusal would be that of a missing
  // sanctions proof, not the one being tested.
  let zkSrc = [];
  if (withSanctions(c)) {
    const pS = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, id: c.payer, party: 'from', amount: AMOUNT });
    if (pS.code === 3) throw new Error('sanctions: the payer is on the list');
    zkSrc = [pS.item];
  }
  const srcAtt = await attSourceControlled(c, uetr, AMOUNT, ts, zkSrc);
  const vleiSg1 = c.vleiActive ? await vleiBeneficiary(c, uetr) : null;
  if (vleiSg1 && !vleiSg1.signed) throw new Error(`vLEI of BANK_SG1 refused: ${vleiSg1.report.reasons.join(' ; ')}; test 2 would no longer be the guard's`);
  const dstAtt = await attArrival(c, uetr, c.benef, minOut, maxOut, ts, [], vleiSg1 ? vleiSg1.proof : null); // signed for BANK_SG1, presented for `unknown`
  const composeMsg = route === 0 ? await c.composer.composePayloadFor(unknown, minOut, maxOut, dstAtt) : await c.composer.composePayloadForRoute(unknown, minOut, 1, maxOut, dstAtt);
  const p = param(c, composeMsg, AMOUNT);
  await requireEurxForWrap(c, AMOUNT);
  if (EXECUTE) { const rw = await ensureWrap(c, AMOUNT); if (rw) log(`prior wrap ${rw.hash}: the payer holds ${fmt(AMOUNT)} wEURX, so a refusal cannot be explained by an empty balance`); }
  const before = await readBalances(c);
  log(JSON.stringify(readable(before), null, 2));
  let quoteReason;
  try { await c.adapter.connect(c.walletPayer).quoteSend.staticCall(p, false, { gasLimit: 30_000_000n }); quoteReason = 'NO REFUSAL (unexpected)'; } catch (e) { quoteReason = reason(e.data); }
  log(`quoteSend : ${quoteReason}`);
  if (!EXECUTE) return log('--dry : nothing is written');

  // Forced send: explicit gas, so the transaction is sent and reverts; the receipt is the evidence.
  const res = { schema: 2, pass: 'refusal-at-source', amount_eur: fmt(AMOUNT), beneficiary_without_credential: unknown,
    beneficiary_node: { signed: node.ok, reason: node.ok ? null : node.reason, submitted_transaction: false },
    test_2_attestation_of_another_beneficiary: { quoteSend_reason: quoteReason }, balances_before: readable(before), legs: [] };
  if (c.vleiActive) {
    res.vlei = vleiSummary(c, null, { node_refusal_for_the_unknown: node.vlei ? node.vlei.report : null });
    res.vlei.kyc_cp.by_fi_fr_on_fi_sg1 = vleiSg1 ? kycEntry(vleiSg1, `${CTL_FR_ON_SG1} ; attestation of BANK_SG1, presented for ${unknown}`) : null;
  }
  await sendTx(c.walletPayer, 'sepolia', { to: c.wSrc.target, data: c.wSrc.interface.encodeFunctionData('approve', [c.adapter.target, AMOUNT]) }, { label: 'adapter approve' });
  await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('stageContext', [srcAtt]), gasLimit: 9_000_000n }, { label: 'deposit of the source attestation', gasLimit: 9_000_000n });
  const feesForce = 20_000_000_000_000_000n; // 0.02 ETH: the revert happens before any payment
  let tx, status = 'unknown';
  try {
    await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('send', [p, [feesForce, 0n], c.payer]), value: feesForce, gasLimit: SEND_GAS }, { label: 'send with another beneficiary attestation', gasLimit: SEND_GAS });
    status = 'PASSES (unexpected)';
  } catch (e) {
    const m = String(e.message).match(/transaction (0x[0-9a-fA-F]{64}) REVERTED/);
    tx = m && m[1]; status = m ? 'reverted' : `error: ${e.message.slice(0, 160)}`;
  }
  res.legs.push({ leg: 'send-refuse', chain: 'sepolia', tx, status: status, note: 'another beneficiary\'s attestation : refused by the pre-transaction guard (binding to the party), before any lock' });
  // the deposited context is consumed only by a debit: removing it by redepositing an empty one
  await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('stageContext', ['0x']), gasLimit: 9_000_000n }, { label: 'removal of the deposited context', gasLimit: 9_000_000n });
  const after = await readBalances(c);
  const same = ['payer_wEURX', 'adapter_lock_EURX', 'supply_wEURX_source', 'arrival_reserve_EURX', 'pool_EURX', 'pool_SGDX', 'composer_wEURX'].every((k) => before[k] === after[k]);
  res.balances_after = readable(after); res.no_funds_moved = same; res.measured_at = new Date().toISOString();
  writeFileSync(join(here, 'live-result-refusal.json'), JSON.stringify(res, null, 2) + '\n');
  log(`no funds moved: ${same} ; written live-result-refusal.json`);
  if (!same) process.exit(1);
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────
async function modeReturn(c) {
  // Residual case: the beneficiary's node attestation is valid, then its KEY is revoked at the arrival seal before
  // delivery. Arrival refuses, the key is RESTORED (rotation: the return is also gated by this seal), the funds are returned.
  const sealArr = new Contract(c.d.TestSeal, ['function revokeKey(bytes32,address)', 'function registerKey(bytes32,address)', 'function isKeyActive(bytes32,address) view returns (bool)'], c.arb);
  const nodeKey = c.node.address;
  // THE ARRIVAL OPERATOR (2026-11-06): the arrival seal's owner and the composer's operator are IMMUTABLE and
  // are still the previous deployer 0x0012b891 (rotation of 2026-10-25), so DEPLOYER_PRIVATE_KEY reverts NotOwner at revokeKey. The
  // return's Arbitrum steps sign with the key named by PC_ARRIVAL_OPERATOR_KEY (default DEPLOYER_PRIVATE_KEY, read by NAME, never
  // printed), checked on chain against both before anything is sent.
  const opName = process.env.PC_ARRIVAL_OPERATOR_KEY || 'DEPLOYER_PRIVATE_KEY';
  const opArb = new Wallet(key(opName), c.arb);
  const operator = await new Contract(c.composer.target, ['function operator() view returns (address)'], c.arb).operator();
  const owner = await new Contract(sealArr.target, ['function owner() view returns (address)'], c.arb).owner();
  if (operator.toLowerCase() !== opArb.address.toLowerCase() || owner.toLowerCase() !== opArb.address.toLowerCase()) {
    throw new Error(`the composer's operator is ${operator} and the arrival seal's owner ${owner}, the key named ${opName} gives ${opArb.address}: set PC_ARRIVAL_OPERATOR_KEY to their key; nothing is sent`);
  }
  log(`arrival operator ${opArb.address} (key named ${opName}): the composer's operator and the arrival seal's owner`);
  // PC_RETURN_CAUSE=sanctions-beneficiary: no key revocation; the sanctions proof of the arrival leg is made for an identifier OTHER
  // than the beneficiary (a listed beneficiary obtains no proof), arrival refuses, the funds come back.
  const SANC = process.env.PC_RETURN_CAUSE === 'sanctions-beneficiary';
  const OTHER_ID = '0x00000000000000000000000000000000000b0b0b';
  const { route, output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  // vLEI: the return credit (return receiver to payer) passes the source wrapper WITHOUT a vLEI proof, which is possible only
  // if the receiver is declared a conduit of the policy (read on chain, before any action). Then the two KYC_CP checks, before the wrap.
  let kyc = null, vleiUetr = null;
  if (c.vleiActive) {
    const conduit = await c.vleiSrc.isConduit(c.wSrc.target, c.s.RETURN_RECEIVER);
    log(`return receiver ${c.s.RETURN_RECEIVER} conduit of the source vLEI policy : ${conduit}`);
    if (!conduit) throw new Error('return receiver not declared as a conduit of the source vLEI policy: the return credit would be refused, nothing is sent');
    vleiUetr = newUetr();
    kyc = await kycCp(c, { uetr: vleiUetr, minOut, maxOut });
    showKyc(kyc);
    if (!kyc.ok) throw new Error(`${kyc.reason} ; no transaction`);
  }
  await requireEurxForWrap(c, AMOUNT);
  if (EXECUTE) { const rw = await ensureWrap(c, AMOUNT); if (rw) log(`prior wrap ${rw.hash}`); }
  const before = await readBalances(c);
  log(JSON.stringify(readable(before), null, 2));
  if (!EXECUTE) return log('--dry : nothing is written');
  const res = { schema: 2, pass: 'return-residual', amount_eur: fmt(AMOUNT), balances_before: readable(before), legs: [] };
  const revoke = () => sendTx(opArb, 'arbitrum', { to: sealArr.target, data: sealArr.interface.encodeFunctionData('revokeKey', [ORG, nodeKey]) }, { label: 'revocation of the node key at the arrival seal' });
  const restore = () => sendTx(opArb, 'arbitrum', { to: sealArr.target, data: sealArr.interface.encodeFunctionData('registerKey', [ORG, nodeKey]) }, { label: 'restoration of the node key' });
  let keyRevoked = false;
  try {
    const uetr = vleiUetr || newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
    let zkSrc = [], zkDst = [];
    if (withSanctions(c)) {
      const pS = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, id: c.payer, party: 'from', amount: AMOUNT });
      const pD = proveParty(c, { wrapper: c.wSgd.target, chainid: c.tr.destination.chainId, uetr, from: c.composer.target, to: c.benef, id: SANC ? OTHER_ID : c.benef, party: 'to', min: minOut, max: maxOut });
      if (pS.code === 3 || pD.code === 3) throw new Error('sanctions: a party is on the list');
      zkSrc = [pS.item]; zkDst = [pD.item];
    }
    const srcAtt = await attSource(c, uetr, c.payer, c.adapter.target, AMOUNT, ts, zkSrc, kyc ? kyc.payer.proof : null);
    // the beneficiary's node verifies its client and SIGNS (the control passes); only afterwards is the key revoked at arrival.
    // With vLEI, the arrival attestation carries the beneficiary's proof: the refusal at arrival remains the revoked key's.
    const dstAtt = kyc
      ? await attArrival(c, uetr, c.benef, minOut, maxOut, ts, zkDst, kyc.beneficiary.proof)
      : await attArrivalControlled(c, uetr, c.benef, minOut, maxOut, ts, zkDst);
    const composeMsg = route === 0 ? await c.composer.composePayloadFor(c.benef, minOut, maxOut, dstAtt) : await c.composer.composePayloadForRoute(c.benef, minOut, 1, maxOut, dstAtt);
    const p = param(c, composeMsg, AMOUNT);
    const rRev = SANC ? null : await revoke();
    keyRevoked = !SANC;
    if (!SANC) res.legs.push({ leg: 'key-revocation-at-arrival', chain: 'arbitrum-sepolia', tx: rRev.hash, status: 'ok', note: 'the node key is revoked at the arrival seal AFTER signing the attestation, before delivery : the residual case (key-revocation propagation window)' });
    const fees = await c.adapter.connect(c.walletPayer).quoteSend.staticCall(p, false, { gasLimit: 30_000_000n });
    await sendTx(c.walletPayer, 'sepolia', { to: c.wSrc.target, data: c.wSrc.interface.encodeFunctionData('approve', [c.adapter.target, AMOUNT]) }, { label: 'adapter approve' });
    await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('stageContext', [srcAtt]), gasLimit: 9_000_000n }, { label: 'deposit of the source attestation', gasLimit: 9_000_000n });
    const rSend = await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('send', [p, [fees.nativeFee, 0n], c.payer]), value: fees.nativeFee, gasLimit: SEND_GAS }, { label: 'send', gasLimit: SEND_GAS });
    const guid = rSend.logs.map((l) => { try { return c.adapter.interface.parseLog(l); } catch { return null; } }).find((x) => x && x.name === 'OFTSent').args.guid;
    res.legs.push({ leg: 'lock', chain: 'sepolia', tx: rSend.hash, status: 'ok', lock_after: fmt(await c.eurxSep.balanceOf(c.adapter.target)) });
    if (kyc) {
      res.vlei = vleiSummary(c, kyc, {
        client_precheck: { kyc_cp: kyc.precheck }, return_receiver_conduit: c.s.RETURN_RECEIVER,
        reliance: { source: relianceVlei(rSend, c.s.VleiAttestationPolicy, 'sepolia', kyc.payer.report), arrival: [] },
        note: 'arrival refused by a policy placed before the vLEI policy: no reliance at arrival; the return credit goes through the receiver, a conduit, without vLEI proof',
      });
    }
    const fromBlock = (await c.arb.getBlockNumber()) - 200;
    const arrival = await waitFor(() => arrivalIssue(c, guid, fromBlock), `arrival of the guid ${guid}`);
    if (arrival.issue !== 'refused') throw new Error('the arrival did not refuse: the residual case is not reproduced');
    res.legs.push({ leg: 'refused', chain: 'arbitrum-sepolia', tx: arrival.log.transactionHash, status: 'refused', reason: reason(await c.composer.lastRefusal()), wEURX_in_transit_at_the_composer: fmt(await c.wEurArb.balanceOf(c.composer.target)) });
    res.guid = guid;
    const rRest = SANC ? null : await restore(); // rotation: the return is also gated by the same seal
    keyRevoked = false;
    if (!SANC) res.legs.push({ leg: 'key-restoration', chain: 'arbitrum-sepolia', tx: rRest.hash, status: 'ok' });
    // return of the funds: attestation of the debit (composer to arrival adapter, on the arrival wEURX) and of the credit (receiver to payer)
    const tsR = Math.floor(Date.now() / 1000) - 5;
    const debit = await attReturnDebit(c, uetr, tsR);
    let zkCredit = [];
    if (withSanctions(c)) {
      // leg of the return to the source: from = receiver (conduit), to = payer: the payer is the screened party
      const pC = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.s.RETURN_RECEIVER, to: c.payer, id: c.payer, party: 'to', amount: AMOUNT });
      if (pC.code === 3) throw new Error('sanctions: the payer is on the list');
      zkCredit = [pC.item];
    }
    const credit = await attReturnCredit(c, uetr, tsR, zkCredit);
    const { newOptions } = { newOptions: null };
    void newOptions;
    const options = returnOptions();
    const args = { debitAttestation: debit, creditAttestation: credit, extraOptions: options };
    const feesR = await c.composer.quoteReturn(guid, args);
    // callable by the original payer or the composer's operator (opArb above); the payer has no ETH on Arbitrum
    const cP = c.composer.connect(opArb);
    const rRet = await sendTx(opArb, 'arbitrum', { to: cP.target, data: cP.interface.encodeFunctionData('returnToSource', [guid, args]), value: feesR, gasLimit: 3_000_000n }, { label: 'returnToSource', gasLimit: 3_000_000n });
    res.legs.push({ leg: 'return-start', chain: 'arbitrum-sepolia', tx: rRet.hash, status: 'ok', layerzero_fees: fmt(feesR) });
    // The payer must get back EXACTLY its pre-send balance (`before`, taken after the preliminary wrap). An "at least
    // AMOUNT" condition would be true from the start when the payer already holds other wEURX: defect seen on 2026-10-18.
    const target = before.payer_wEURX;
    const returned = await waitFor(async () => { const b = await c.wSrc.balanceOf(c.payer); return b === target ? b : null; }, 'return of the wEURX to the payer');
    const head = await c.sep.getBlockNumber();
    const evR = await c.wSrc.queryFilter(c.wSrc.filters.Transfer(c.s.RETURN_RECEIVER, c.payer), head - 300, head);
    const last = evR[evR.length - 1];
    res.legs.push({ leg: 'return-delivered', chain: 'sepolia', tx: last && last.transactionHash, block: last && last.blockNumber, status: 'ok', payer_wEURX_after: fmt(returned), lock_after: fmt(await c.eurxSep.balanceOf(c.adapter.target)) });
  } finally {
    if (keyRevoked) { const rOk = await restore(); res.legs.push({ leg: 'key-restoration', chain: 'arbitrum-sepolia', tx: rOk.hash, status: 'ok' }); }
  }
  res.balances_after = readable(await readBalances(c)); res.measured_at = new Date().toISOString();
  writeFileSync(join(here, SANC ? 'live-result-return-sanctions-beneficiary.json' : 'live-result-return.json'), JSON.stringify(res, null, 2) + '\n');
  log(`written ${SANC ? 'live-result-return-sanctions-beneficiary.json' : 'live-result-return.json'}`);
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────
async function modeRefusalSanctions(c) {
  if (!withSanctions(c)) throw new Error('wrapper sanctions policy absent from the tracker');
  const LIST = '0x7e57000000000000000000000000000000005a11'; // demonstration list identifier (address)
  const other = '0x00000000000000000000000000000000000b0b0b'; // clean address: valid proof, but for ANOTHER identifier
  const uetr = newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
  const res = track({ schema: 3, pass: 'refusal-sanctions', amount_eur: fmt(AMOUNT), legs: [], list: 'SAN01 demo-sanctions-v1 (public demonstration list)' });
  const base = { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, party: 'from', amount: AMOUNT };
  // (1) a listed party obtains NO proof: refusal before any transaction (code 3, no file)
  const inside = proveParty(c, { ...base, id: LIST });
  res.listed_party = { id: LIST, prover_exit_code: inside.code, proof_produced: inside.code === 0, message: inside.message || null };
  log(`listed party: prover code ${inside.code} ; ${inside.message || ''}`);
  // (2) a VALID proof made for an identifier other than the payer is refused by the source wrapper (binding to the `from`)
  const { route, output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  const falseProof = proveParty(c, { ...base, id: other });
  if (falseProof.code !== 0) throw new Error('the proof for the clean identifier should exist');
  const srcAtt = await attSourceControlled(c, uetr, AMOUNT, ts, [falseProof.item]);
  const dstAtt = await attArrivalControlled(c, uetr, c.benef, minOut, maxOut, ts);
  const composeMsg = route === 0 ? await c.composer.composePayloadFor(c.benef, minOut, maxOut, dstAtt) : await c.composer.composePayloadForRoute(c.benef, minOut, 1, maxOut, dstAtt);
  const p = param(c, composeMsg, AMOUNT);
  await requireEurxForWrap(c, AMOUNT);
  if (EXECUTE) { const rw = await ensureWrap(c, AMOUNT); if (rw) log(`prior wrap ${rw.hash}`); }
  const before = await readBalances(c);
  const pre = await zkPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: srcAtt });
  log(`client precheck (runFor, source): ${pre.ok ? 'Continue (unexpected)' : pre.reason}`);
  if (!EXECUTE) return log('--dry : nothing is written');
  res.balances_before = readable(before); res.client_precheck = pre;
  await sendTx(c.walletPayer, 'sepolia', { to: c.wSrc.target, data: c.wSrc.interface.encodeFunctionData('approve', [c.adapter.target, AMOUNT]) }, { label: 'adapter approve' });
  await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('stageContext', [srcAtt]), gasLimit: 9_000_000n }, { label: 'deposit of the source attestation', gasLimit: 9_000_000n });
  const feesForce = 20_000_000_000_000_000n;
  let tx, status = 'unknown';
  try {
    await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('send', [p, [feesForce, 0n], c.payer]), value: feesForce, gasLimit: 12_000_000n }, { label: 'send with a sanctions proof bound to another identifier', gasLimit: 12_000_000n });
    status = 'PASSES (unexpected)';
  } catch (e) { const m = String(e.message).match(/transaction (0x[0-9a-fA-F]{64}) REVERTED/); tx = m && m[1]; status = m ? 'reverted' : `error: ${e.message.slice(0, 160)}`; }
  res.legs.push({ leg: 'send-refuse', chain: 'sepolia', tx, status: status, note: 'non-membership proof made for an identifier other than the payer\'s : refused by the source Policy Wrapper at the gated transfer, before any lock' });
  await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('stageContext', ['0x']), gasLimit: 9_000_000n }, { label: 'removal of the deposited context', gasLimit: 9_000_000n });
  const after = await readBalances(c);
  const same = ['payer_wEURX', 'adapter_lock_EURX', 'supply_wEURX_source', 'arrival_reserve_EURX', 'pool_EURX', 'pool_SGDX', 'composer_wEURX'].every((k) => before[k] === after[k]);
  res.balances_after = readable(after); res.no_funds_moved = same; res.measured_at = new Date().toISOString();
  writeFileSync(join(here, 'live-result-sanctions-refusal.json'), JSON.stringify(res, null, 2) + '\n');
  log(`no funds moved: ${same} ; written live-result-sanctions-refusal.json`);
  if (!same) process.exit(1);
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A FORCED send (explicit gas) that must come back as an error: returns the hash, the gas consumed and the status. The balances before and after are
 *  compared by the caller. The deposited context is then removed. */
async function forceSend(c, { srcAtt, p, label }) {
  await sendTx(c.walletPayer, 'sepolia', { to: c.wSrc.target, data: c.wSrc.interface.encodeFunctionData('approve', [c.adapter.target, AMOUNT]) }, { label: 'adapter approve' });
  await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('stageContext', [srcAtt]), gasLimit: 9_000_000n }, { label: 'deposit of the source attestation', gasLimit: 9_000_000n });
  const feesForce = 20_000_000_000_000_000n;
  let tx, status = 'unknown', gas = null;
  try {
    await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('send', [p, [feesForce, 0n], c.payer]), value: feesForce, gasLimit: 12_000_000n }, { label, gasLimit: 12_000_000n });
    status = 'PASSES (unexpected)';
  } catch (e) {
    const m = String(e.message).match(/transaction (0x[0-9a-fA-F]{64}) REVERTED/);
    tx = m && m[1]; status = m ? 'reverted' : `error: ${e.message.slice(0, 160)}`;
    if (tx) { const r = await c.sep.getTransactionReceipt(tx); gas = r ? r.gasUsed.toString() : null; }
  }
  await sendTx(c.walletPayer, 'sepolia', { to: c.adapter.target, data: c.adapter.interface.encodeFunctionData('stageContext', ['0x']), gasLimit: 9_000_000n }, { label: 'removal of the deposited context', gasLimit: 9_000_000n });
  return { tx, status: status, gas_used: gas };
}
const KEY_BALANCES = ['payer_wEURX', 'adapter_lock_EURX', 'supply_wEURX_source', 'arrival_reserve_EURX', 'pool_EURX', 'pool_SGDX', 'composer_wEURX'];

/** FALSIFIED BY ONE BIT proof: one word of the payer's proof (the item's r word) is altered, the send is real. */
async function modeRefusalBit(c) {
  if (!withSanctions(c)) throw new Error('wrapper sanctions policy absent from the tracker');
  const { route, output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  const uetr = newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
  const good = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, id: c.payer, party: 'from', amount: AMOUNT });
  if (good.code !== 0) throw new Error('the payer should have a proof');
  const forged = good.item.slice();
  const beforeWord = forged[3];
  forged[3] = toBeHex(BigInt(beforeWord) ^ 1n, 32); // one bit of the r word
  const srcAtt = await attSourceControlled(c, uetr, AMOUNT, ts, [forged]);
  const dstAtt = await attArrivalControlled(c, uetr, c.benef, minOut, maxOut, ts);
  const composeMsg = route === 0 ? await c.composer.composePayloadFor(c.benef, minOut, maxOut, dstAtt) : await c.composer.composePayloadForRoute(c.benef, minOut, 1, maxOut, dstAtt);
  const p = param(c, composeMsg, AMOUNT);
  await requireEurxForWrap(c, AMOUNT);
  if (EXECUTE) { const rw = await ensureWrap(c, AMOUNT); if (rw) log(`prior wrap ${rw.hash}`); }
  const before = await readBalances(c);
  const pre = await zkPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: srcAtt });
  log(`client precheck (runFor): ${pre.ok ? 'Continue (unexpected)' : pre.reason}`);
  if (!EXECUTE) return log('--dry : nothing is written');
  const res = { schema: 3, pass: 'refusal-proof-forged-by-one-bit', amount_eur: fmt(AMOUNT), uetr,
    tampering: { word: 'r of the payer\'s proof item', before: beforeWord, after: forged[3], flipped_bit: 'the least significant bit' }, client_precheck: pre, balances_before: readable(before), legs: [] };
  const env = await forceSend(c, { srcAtt, p, label: 'send with a proof forged by one bit' });
  res.legs.push({ leg: 'send-refuse', chain: 'sepolia', ...env, note: 'payer\'s proof altered by one bit : refused at the source wrapper\'s gated transfer, before any lock' });
  const after = await readBalances(c);
  const same = KEY_BALANCES.every((k) => before[k] === after[k]);
  res.balances_after = readable(after); res.no_funds_moved = same; res.measured_at = new Date().toISOString();
  writeFileSync(join(here, 'live-result-refusal-proof-forged.json'), JSON.stringify(res, null, 2) + '\n');
  log(`gas used by the refusal: ${env.gas_used}; no funds moved: ${same}; written live-result-refusal-proof-forged.json`);
  if (!same) process.exit(1);
}

/** REPLAY: same uetr, same parties, same amount as the compliant pass (live-result.json), attestations and proofs regenerated for this binding. */
async function modeReplay(c) {
  const compliant = JSON.parse(readFileSync(join(here, 'live-result.json'), 'utf8'));
  const uetr = compliant.uetr;
  if (!uetr || compliant.issue !== 'delivered') throw new Error('live-result.json does not carry a compliant delivered pass with its uetr');
  if (fmt(AMOUNT) !== compliant.amount_eur) throw new Error(`the amount (${fmt(AMOUNT)}) differs from the compliant pass (${compliant.amount_eur})`);
  const { route, output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  const ts = Math.floor(Date.now() / 1000) - 5;
  const pS = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, id: c.payer, party: 'from', amount: AMOUNT });
  if (pS.code !== 0) throw new Error('the payer should have a proof');
  const srcAtt = await attSourceControlled(c, uetr, AMOUNT, ts, [pS.item]);
  const dstAtt = await attArrivalControlled(c, uetr, c.benef, minOut, maxOut, ts);
  const composeMsg = route === 0 ? await c.composer.composePayloadFor(c.benef, minOut, maxOut, dstAtt) : await c.composer.composePayloadForRoute(c.benef, minOut, 1, maxOut, dstAtt);
  const p = param(c, composeMsg, AMOUNT);
  await requireEurxForWrap(c, AMOUNT);
  if (EXECUTE) { const rw = await ensureWrap(c, AMOUNT); if (rw) log(`prior wrap ${rw.hash}`); }
  const before = await readBalances(c);
  const pre = await zkPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: srcAtt });
  log(`client precheck (runFor of the ZK policy): ${pre.ok ? 'Continue' : pre.reason}`);
  if (!EXECUTE) return log('--dry : nothing is written');
  const res = { schema: 3, pass: 'replay-of-the-compliant-pass', amount_eur: fmt(AMOUNT), uetr, replayed_pass: { measured_at: compliant.measured_at, guid: compliant.guid, transfer_source: (compliant.legs.find((j) => j.leg === 'transfer-source') || {}).tx },
    client_zk_policy_precheck: pre, balances_before: readable(before), legs: [] };
  const env = await forceSend(c, { srcAtt, p, label: 'replayed send (same uetr)' });
  res.legs.push({ leg: 'send-refuse', chain: 'sepolia', ...env, note: 'same uetr, same parties, same amount : see refuse_par for the policy that refuses, read in the trace' });
  const after = await readBalances(c);
  const same = KEY_BALANCES.every((k) => before[k] === after[k]);
  res.balances_after = readable(after); res.no_funds_moved = same; res.measured_at = new Date().toISOString();
  writeFileSync(join(here, 'live-result-replay.json'), JSON.stringify(res, null, 2) + '\n');
  log(`gas used by the refusal: ${env.gas_used}; no funds moved: ${same}; written live-result-replay.json`);
  if (!same) process.exit(1);
}

/** KEY REVOKED AT THE SOURCE (2026-10-20): the node's attestation is signed and valid, then its key is revoked at the SOURCE seal before
 *  the send. The source wrapper's gated transfer must refuse, before any lock. The key is ALWAYS restored (finally), because the source
 *  seal also serves the following passes. */
async function modeRefusalKeySource(c) {
  if (!withSanctions(c)) throw new Error('wrapper sanctions policy absent from the tracker');
  const sealSrcAdm = new Contract(c.s.TestSeal, ['function revokeKey(bytes32,address)', 'function registerKey(bytes32,address)', 'function isKeyActive(bytes32,address) view returns (bool)'], c.sep);
  const nodeKey = c.node.address;
  if (!(await sealSrcAdm.isKeyActive(ORG, nodeKey))) throw new Error('the node key is already inactive at the source seal: nothing to prove, abnormal starting state');
  const { route, output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  const uetr = newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
  const pS = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, id: c.payer, party: 'from', amount: AMOUNT });
  if (pS.code !== 0) throw new Error('the payer should have a proof');
  const srcAtt = await attSourceControlled(c, uetr, AMOUNT, ts, [pS.item]);
  const dstAtt = await attArrivalControlled(c, uetr, c.benef, minOut, maxOut, ts);
  const composeMsg = route === 0 ? await c.composer.composePayloadFor(c.benef, minOut, maxOut, dstAtt) : await c.composer.composePayloadForRoute(c.benef, minOut, 1, maxOut, dstAtt);
  const p = param(c, composeMsg, AMOUNT);
  await requireEurxForWrap(c, AMOUNT);
  if (EXECUTE) { const rw = await ensureWrap(c, AMOUNT); if (rw) log(`prior wrap ${rw.hash}`); }
  const before = await readBalances(c);
  const preBefore = await zkPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: srcAtt });
  log(`precheck BEFORE revocation (control: must pass): ${preBefore.ok ? 'Continue' : preBefore.reason}`);
  if (!EXECUTE) return log('--dry : nothing is written');
  const res = { schema: 3, pass: 'refusal-key-revoked-at-source', amount_eur: fmt(AMOUNT), uetr, precheck_before_revocation: preBefore, balances_before: readable(before), legs: [] };
  let restored = false;
  try {
    const rRev = await sendTx(c.deployerSep, 'sepolia', { to: sealSrcAdm.target, data: sealSrcAdm.interface.encodeFunctionData('revokeKey', [ORG, nodeKey]) }, { label: 'revocation of the node key at the SOURCE seal' });
    res.legs.push({ leg: 'key-revocation-at-source', chain: 'sepolia', tx: rRev.hash, block: rRev.blockNumber, status: 'ok', note: 'the node key is revoked at the source seal AFTER signing the attestation, before the send' });
    const preAfter = await zkPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: srcAtt });
    res.precheck_after_revocation = preAfter;
    log(`precheck AFTER revocation: ${preAfter.ok ? 'Continue (unexpected)' : preAfter.reason}`);
    const env = await forceSend(c, { srcAtt, p, label: 'send with a node key revoked at the source' });
    res.legs.push({ leg: 'send-refuse', chain: 'sepolia', ...env, note: 'attestation signed by a key revoked at the source seal : refused at the source wrapper\'s gated transfer, before any lock' });
  } finally {
    const rRest = await sendTx(c.deployerSep, 'sepolia', { to: sealSrcAdm.target, data: sealSrcAdm.interface.encodeFunctionData('registerKey', [ORG, nodeKey]) }, { label: 'restoration of the node key at the SOURCE seal' });
    restored = await sealSrcAdm.isKeyActive(ORG, nodeKey);
    res.legs.push({ leg: 'key-restoration-at-source', chain: 'sepolia', tx: rRest.hash, block: rRest.blockNumber, status: restored ? 'ok' : 'key still inactive' });
  }
  const after = await readBalances(c);
  const same = KEY_BALANCES.every((k) => before[k] === after[k]);
  res.balances_after = readable(after); res.no_funds_moved = same; res.key_restored = restored; res.measured_at = new Date().toISOString();
  writeFileSync(join(here, 'live-result-refusal-key-source.json'), JSON.stringify(res, null, 2) + '\n');
  log(`no funds moved: ${same} ; key restored: ${restored} ; written live-result-refusal-key-source.json`);
  if (!same || !restored) process.exit(1);
}

/** INVALID SIGNATURE AT THE SOURCE (2026-10-20): one bit of the r word of the node's signature is flipped on the first attestation item
 *  of the source leg. The key stays active: only the signature is wrong. The source wrapper must refuse before any lock. */
async function modeRefusalSignatureSource(c) {
  if (!withSanctions(c)) throw new Error('wrapper sanctions policy absent from the tracker');
  const { route, output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  const uetr = newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
  const pS = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, id: c.payer, party: 'from', amount: AMOUNT });
  if (pS.code !== 0) throw new Error('the payer should have a proof');
  const items = [];
  for (const code of CODES) {
    const cdh = await c.bindSrc.commitment(uetr, c.payer, c.adapter.target, AMOUNT, c.wSrc.target, code);
    items.push(await item(c.sealSrc, c.node, { uetr, code, cdh, ref: '0x' + '00'.repeat(32), ts }));
  }
  const beforeWord = items[0][3];
  items[0][3] = toBeHex(BigInt(beforeWord) ^ 1n, 32); // one bit of the r word of the signature
  const pv = await payerProofIfVlei(c, uetr); // vLEI active: the payer's proof, so that only the signature defect causes the refusal
  const srcAtt = pv ? encVlei([...items, pS.item], pv) : enc([...items, pS.item]);
  const dstAtt = await attArrivalControlled(c, uetr, c.benef, minOut, maxOut, ts);
  const composeMsg = route === 0 ? await c.composer.composePayloadFor(c.benef, minOut, maxOut, dstAtt) : await c.composer.composePayloadForRoute(c.benef, minOut, 1, maxOut, dstAtt);
  const p = param(c, composeMsg, AMOUNT);
  await requireEurxForWrap(c, AMOUNT);
  if (EXECUTE) { const rw = await ensureWrap(c, AMOUNT); if (rw) log(`prior wrap ${rw.hash}`); }
  const before = await readBalances(c);
  if (!EXECUTE) return log('--dry : nothing is written');
  const res = { schema: 3, pass: 'refusal-invalid-signature-at-source', amount_eur: fmt(AMOUNT), uetr,
    tampering: { word: 'r of the first source attestation item\'s signature', before: beforeWord, after: items[0][3], flipped_bit: 'the least significant bit' }, balances_before: readable(before), legs: [] };
  const env = await forceSend(c, { srcAtt, p, label: 'send with an invalid node signature' });
  res.legs.push({ leg: 'send-refuse', chain: 'sepolia', ...env, note: 'node signature altered by one bit (key active) : refused at the source wrapper\'s gated transfer, before any lock' });
  const after = await readBalances(c);
  const same = KEY_BALANCES.every((k) => before[k] === after[k]);
  res.balances_after = readable(after); res.no_funds_moved = same; res.measured_at = new Date().toISOString();
  writeFileSync(join(here, 'live-result-refusal-signature-source.json'), JSON.stringify(res, null, 2) + '\n');
  log(`gas used by the refusal: ${env.gas_used}; no funds moved: ${same}; written live-result-refusal-signature-source.json`);
  if (!same) process.exit(1);
}

/** STALE SANCTIONS ROOT (2026-10-20): beneficiary attestation and payer proof VALID, but the registry's SAN01 root is older than the policy's window. The source
 *  wrapper must refuse ("sanctions root is stale") before any lock. GUARD: if the root is not stale, we STOP without sending anything
 *  (the send would succeed and move funds: it would no longer be a refusal). Nothing is republished: the pass waits for the expiry. */
async function modeRefusalRootStale(c) {
  if (!withSanctions(c)) throw new Error('wrapper sanctions policy absent from the tracker');
  const zk = JSON.parse(readFileSync(join(toolkit, 'deployments', '11155111-sanctions-nonmembership.json'), 'utf8'));
  const listId = idOf('demo-sanctions-v1');
  const reg = new Contract(zk.SanctionsRootRegistry, ['function current(bytes32 listId) view returns (tuple(bytes32 root, uint64 publishedAt, uint64 listVersion))'], c.sep);
  // The window is the SAN01 list's maxRootAge in the SOURCE WRAPPER'S POLICY: the contract is the source of truth.
  const pol = new Contract(c.s.AtelierZkSanctionsWrapperPolicy, ['function listsOf(address subject) view returns (tuple(address roots, bytes32 listId, uint32 maxRootAge, string label)[])'], c.sep);
  const [r, lists, head] = await Promise.all([reg.current(listId), pol.listsOf(c.wSrc.target), c.sep.getBlock('latest')]);
  const window = Number(lists.find((l) => l.listId === listId)?.maxRootAge ?? 0);
  if (!window) throw new Error('SAN01 list absent from the source wrapper policy: unknown window');
  const end = Number(r.publishedAt) + window, now = head.timestamp;
  log(`SAN01 root published at ${new Date(Number(r.publishedAt) * 1000).toISOString()}, expires at ${new Date(end * 1000).toISOString()}, head block at ${new Date(now * 1000).toISOString()}`);
  if (now <= end) { console.error(`root still valid (${end - now} s left): nothing is sent, the send would succeed`); process.exit(2); }
  const { route, output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  const uetr = newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
  const pS = proveParty(c, { wrapper: c.wSrc.target, chainid: c.tr.source.chainId, uetr, from: c.payer, to: c.adapter.target, id: c.payer, party: 'from', amount: AMOUNT });
  if (pS.code !== 0) throw new Error('the payer should have a proof');
  const srcAtt = await attSourceControlled(c, uetr, AMOUNT, ts, [pS.item]);
  const dstAtt = await attArrivalControlled(c, uetr, c.benef, minOut, maxOut, ts);
  const composeMsg = route === 0 ? await c.composer.composePayloadFor(c.benef, minOut, maxOut, dstAtt) : await c.composer.composePayloadForRoute(c.benef, minOut, 1, maxOut, dstAtt);
  const p = param(c, composeMsg, AMOUNT);
  await requireEurxForWrap(c, AMOUNT);
  if (EXECUTE) { const rw = await ensureWrap(c, AMOUNT); if (rw) log(`prior wrap ${rw.hash}`); }
  const before = await readBalances(c);
  const pre = await zkPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: srcAtt });
  log(`client precheck (runFor, source): ${pre.ok ? 'Continue (unexpected)' : pre.reason}`);
  if (!EXECUTE) return log('--dry : nothing is written');
  const res = { schema: 3, pass: 'refusal-stale-sanctions-root', amount_eur: fmt(AMOUNT), uetr,
    root: { published_at: Number(r.publishedAt), expires_at: end, head_at: now, list_version: String(r.listVersion) }, client_precheck: pre, balances_before: readable(before), legs: [] };
  const env = await forceSend(c, { srcAtt, p, label: 'send with a stale sanctions root' });
  res.legs.push({ leg: 'send-refuse', chain: 'sepolia', ...env, note: 'attestation and proof valid, SAN01 root stale (more than 24 h) : refused by the source wrapper at the gated transfer, before any lock' });
  const after = await readBalances(c);
  const same = KEY_BALANCES.every((k) => before[k] === after[k]);
  res.balances_after = readable(after); res.no_funds_moved = same; res.measured_at = new Date().toISOString();
  writeFileSync(join(here, 'live-result-refusal-root-stale.json'), JSON.stringify(res, null, 2) + '\n');
  log(`gas used by the refusal: ${env.gas_used}; no funds moved: ${same}; written live-result-refusal-root-stale.json`);
  if (!same) process.exit(1);
}

// ── vLEI modes (2026-10-22): each refusal happens BEFORE any send; these modes broadcast NOTHING ─────────────────
function requireVlei(c) {
  if (!c.vleiActive) throw new Error('vLEI policy absent from the tracker (source.contracts.VleiAttestationPolicy et destination.contracts.VleiAttestationPolicy)');
}
/** Writes the result of a refusal mode (with --execute; in --dry it is printed) and exits with an error if the refusal is not the expected one. */
function writeResult(file, res, expected) {
  res.expected_result = expected;
  res.measured_at = new Date().toISOString();
  if (EXECUTE) { writeFileSync(join(here, file), JSON.stringify(res, null, 2) + '\n'); log(`written ${file}`); }
  else { log(JSON.stringify(res, null, 2)); log(`--dry : ${file} not written (this mode broadcasts nothing; --execute only writes the file)`); }
  if (!expected) { console.error(`${file}: UNEXPECTED result (see above)`); process.exit(1); }
}
const sameBalances = (before, after) => KEY_BALANCES.every((k) => before[k] === after[k]);
const contains = (x, pattern) => !x.ok && String(x.reason).includes(pattern);

/** REVOKED OOR: the former holder (Former Head of Operations, FI FR) presents its OOR, revoked at the QVI's TEL. The verifier
 *  sees it at the moment of the control (revocation seal re-read at the witnesses): no attestation, so nothing is sent. In read mode, a
 *  context WITHOUT a vLEI proof is refused by the source wrapper's policy; witness: the current holder, same uetr, passes. */
async function modeRefusalVlei(c) {
  requireVlei(c);
  const before = await readBalances(c);
  const uetr = newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
  const r = await vleiPayer(c, uetr, { party: 'fi-fr-ancien-revoque' });
  log(`attester, revoked OOR: ${r.signed ? 'SIGNED (unexpected)' : r.report.reasons.join(' ; ')}`);
  const withoutProof = await attSource(c, uetr, c.payer, c.adapter.target, AMOUNT, ts);
  const pre = await vleiPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: withoutProof });
  log(`source runFor, context without vLEI proof: ${preState(pre)}`);
  const t = await vleiPayer(c, uetr, { party: 'fi-fr-payeur' });
  const witness = t.signed
    ? await vleiPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: await attSource(c, uetr, c.payer, c.adapter.target, AMOUNT, ts, [], t.proof) })
    : { ok: false, reason: `attester: ${t.report.reasons.join(' ; ')}` };
  log(`control, holder in office (fi-fr-payeur), same uetr: ${preState(witness)}`);
  const after = await readBalances(c);
  const res = {
    schema: 3, pass: 'refusal-vlei-revoked-oor', amount_eur: fmt(AMOUNT), uetr, submitted_transaction: false,
    vlei: {
      warning: 'pinned TEST root (not GLEIF), fictional LEIs prefixed DEMO', source_policy: c.s.VleiAttestationPolicy,
      attester: new Wallet(key('VLEI_ATTESTER_PRIVATE_KEY')).address, payer_revoked_oor: r.report,
      kyc_cp: { by_fi_sg1_on_fi_fr: kycEntry(r, CTL_SG1_ON_FR) },
      precheck_without_proof: { source: preState(pre) },
      holder_in_office_control: { party: t.report.party, signed: t.signed, telStatus: t.report.telStatus, runFor_source: preState(witness) },
    },
    balances_before: readable(before), balances_after: readable(after), no_funds_moved: sameBalances(before, after),
  };
  writeResult('live-result-refusal-vlei.json', res, !r.signed && r.report.telStatus === 'revoked'
    && contains(pre, 'VleiAttestationPolicy: no vLEI attestation supplied') && witness.ok && res.no_funds_moved);
}

/** AGENT OUT OF MANDATE: FI FR's agent requests a transfer beyond its mandate ceiling (250,000 EURX). The intent
 *  check refuses: no attestation, nothing is sent. Second trial, in read mode: an attestation obtained WITHIN the mandate
 *  (1000 EURX) then presented for the out-of-mandate amount is refused by the chain itself (ceiling signed in the attestation). */
async function modeAgentOutOfMandate(c) {
  requireVlei(c);
  const party = 'fi-fr-agent-mandate';
  const before = await readBalances(c);
  const uetr = newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
  const r = await vleiPayer(c, uetr, { party: party, amount: AMOUNT });
  log(`attester, agent for ${fmt(AMOUNT)} EURX : ${r.signed ? 'SIGNED (unexpected)' : r.report.reasons.join(' ; ')}`);
  const within = parseUnits('1000', 18);
  const a = await vleiPayer(c, uetr, { party: party, amount: within });
  let preOut = { ok: false, reason: `attestation within the mandate refused: ${a.report.reasons.join(' ; ')}` }, preWithin = preOut;
  if (a.signed) {
    [preOut, preWithin] = await Promise.all([
      vleiPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: await attSource(c, uetr, c.payer, c.adapter.target, AMOUNT, ts, [], a.proof) }),
      vleiPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: within, context: await attSource(c, uetr, c.payer, c.adapter.target, within, ts, [], a.proof) }),
    ]);
  }
  log(`source runFor, attestation within the mandate presented for ${fmt(AMOUNT)}: ${preState(preOut)}; control for ${fmt(within)}: ${preState(preWithin)}`);
  const after = await readBalances(c);
  const res = {
    schema: 3, pass: 'refusal-agent-out-of-mandate', amount_eur: fmt(AMOUNT), uetr, submitted_transaction: false,
    vlei: {
      warning: 'pinned TEST root (not GLEIF), fictional LEIs prefixed DEMO', source_policy: c.s.VleiAttestationPolicy,
      attester: new Wallet(key('VLEI_ATTESTER_PRIVATE_KEY')).address, agent_out_of_mandate: r.report,
      kyc_cp: { by_fi_sg1_on_fi_fr: kycEntry(r, CTL_SG1_ON_FR) },
      test_2_cap_enforced_by_the_chain: {
        attestation_obtained_for_eur: fmt(within), signed: a.signed, maxAmount: a.signed ? fmt(BigInt(a.report.maxAmount)) : null,
        runFor_amount_out_of_mandate: preState(preOut), control_runFor_amount_within_mandate: preState(preWithin),
      },
    },
    balances_before: readable(before), balances_after: readable(after), no_funds_moved: sameBalances(before, after),
  };
  writeResult('live-result-agent-out-of-mandate.json', res, !r.signed && /greater than maxAmount/.test(r.report.reasons.join(' '))
    && contains(preOut, 'VleiAttestationPolicy: amount above the mandate') && preWithin.ok && res.no_funds_moved);
}

/** ATTESTATION THEFT: FI SG2 (BANK_SG2, no vLEI) tries to pay with FI FR's VALID attestation. The attester does not link
 *  FI FR's OOR to FI SG2's wallet; and FI FR's attestation, presented for FI SG2's wallet, is refused by runFor
 *  ("attestation is for another wallet"). Witness: the same attestation, for FI FR's wallet, passes. Nothing is sent. */
async function modeTheft(c) {
  requireVlei(c);
  const sg2 = new Wallet(key('BANK_SG2_PRIVATE_KEY')).address;
  const before = await readBalances(c);
  const sg2Before = await c.wSrc.balanceOf(sg2);
  const uetr = newUetr(), ts = Math.floor(Date.now() / 1000) - 5;
  const direct = await vleiPayer(c, uetr, { wallet: sg2 });
  log(`attester, FI FR's OOR for FI SG2's wallet: ${direct.signed ? 'SIGNED (unexpected)' : direct.report.reasons.join(' ; ')}`);
  const fr = await vleiPayer(c, uetr);
  if (!fr.signed) throw new Error(`FI FR's attestation should exist: ${fr.report.reasons.join(' ; ')}`);
  const [theft, witness] = await Promise.all([
    vleiPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: sg2, to: c.adapter.target, amount: AMOUNT, context: await attSource(c, uetr, sg2, c.adapter.target, AMOUNT, ts, [], fr.proof) }),
    vleiPrecheck(c, 'sepolia', { subject: c.wSrc.target, from: c.payer, to: c.adapter.target, amount: AMOUNT, context: await attSource(c, uetr, c.payer, c.adapter.target, AMOUNT, ts, [], fr.proof) }),
  ]);
  log(`source runFor, FI SG2 presents FI FR's attestation: ${preState(theft)} ; control FI FR: ${preState(witness)}`);
  const after = await readBalances(c);
  const sg2After = await c.wSrc.balanceOf(sg2);
  const res = {
    schema: 3, pass: 'refusal-attestation-theft', amount_eur: fmt(AMOUNT), uetr, thief: { fi: 'FI SG2', wallet: sg2, vlei: 'none' }, submitted_transaction: false,
    vlei: {
      warning: 'pinned TEST root (not GLEIF), fictional LEIs prefixed DEMO', source_policy: c.s.VleiAttestationPolicy, attester: fr.report.attester,
      test_1_attester_for_the_wallet_of_fi_sg2: { signed: direct.signed, reasons: direct.report.reasons },
      test_2_attestation_of_fi_fr_presented_by_fi_sg2: { attestation_for: fr.report.wallet, lei: fr.report.lei, runFor_source: preState(theft) },
      control_same_attestation_for_fi_fr: { runFor_source: preState(witness) },
    },
    balances_before: { ...readable(before), fi_sg2_wEURX: fmt(sg2Before) }, balances_after: { ...readable(after), fi_sg2_wEURX: fmt(sg2After) },
    no_funds_moved: sameBalances(before, after) && sg2Before === sg2After,
  };
  writeResult('live-result-theft.json', res, !direct.signed && contains(theft, 'VleiAttestationPolicy: attestation is for another wallet') && witness.ok && res.no_funds_moved);
}

/** UNEXPECTED COUNTERPARTY: FI FR's payment instruction names a LEI DIFFERENT from the one the beneficiary presents (a
 *  fictional but well-formed LEI, valid mod 97 check digit). FI FR's KYC_CP on the counterparty refuses before any send: nothing moves. */
const UNEXPECTED_LEI = leiKey('DEMO00FISG2XXXXXXX');
async function modeUnexpectedCounterparty(c) {
  requireVlei(c);
  const realLei = partyVlei(c.vleiBeneficiaryParty).lei;
  c.expectedLeis = { ...c.expectedLeis, beneficiary: UNEXPECTED_LEI };
  const { output: output } = await chooseRoute(c, AMOUNT);
  const minOut = output - output / 100n, maxOut = output;
  const before = await readBalances(c);
  const uetr = newUetr();
  const kyc = await kycCp(c, { uetr, minOut, maxOut });
  showKyc(kyc);
  const after = await readBalances(c);
  const kFr = kyc.kyc_cp.by_fi_fr_on_fi_sg1;
  const res = {
    schema: 3, pass: 'refusal-unexpected-counterparty', amount_eur: fmt(AMOUNT), uetr, submitted_transaction: false,
    instruction: { lei_expected_by_fi_fr: UNEXPECTED_LEI, presented_beneficiary_lei: realLei, beneficiary: c.benef },
    vlei: vleiSummary(c, kyc, { client_precheck: kyc.precheck, refusal: kyc.reason || null }),
    balances_before: readable(before), balances_after: readable(after), no_funds_moved: sameBalances(before, after),
  };
  writeResult('live-result-counterparty-unexpected.json', res, !kyc.ok && !!kFr && kFr.verdict === false
    && kFr.reasons.includes(`KYC_CP: presented LEI ${realLei} differs from the expected LEI ${UNEXPECTED_LEI}`)
    && kyc.kyc_cp.by_fi_sg1_on_fi_fr.verdict === true && res.no_funds_moved);
}

/** The AGENT UNDER MANDATE pays: the full compliant pass, the payer presenting the agent's mandate (and the granter's OOR). */
async function modeAgent(c) {
  requireVlei(c);
  return modeCompliant(c, { payerParty: 'fi-fr-agent-mandate', file: 'live-result-agent.json', pass: 'compliant-agent-under-mandate' });
}

function returnOptions() {
  // type 3: lzReceive 1,500,000 (at least 1,380,000), lzCompose index 0 at 9,000,000 (at least 7,000,000)
  const u128 = (n) => toBeHex(n, 16).slice(2);
  const recv = '01' + '0011' + '01' + u128(1_500_000n);
  const comp = '01' + '0013' + '03' + '0000' + u128(9_000_000n);
  return '0x0003' + recv + comp;
}
async function attReturnDebit(c, uetr, ts) {
  const items = [];
  const bindDst = c.bindDst;
  for (const code of CODES) {
    const cdh = await bindDst.commitment(uetr, c.composer.target, c.d.RECV_ADAPTER_EUR, AMOUNT, c.wEurArb.target, code);
    items.push(await item(c.sealDst, c.node, { uetr, code, cdh, ref: '0x' + '00'.repeat(32), ts }));
  }
  return enc(items);
}
async function attReturnCredit(c, uetr, ts, extra = []) {
  const rr = c.s.RETURN_RECEIVER;
  const items = [];
  for (const code of CODES) {
    const cdh = await c.bindSrc.commitment(uetr, rr, c.payer, AMOUNT, c.wSrc.target, code);
    items.push(await item(c.sealSrc, c.node, { uetr, code, cdh, ref: '0x' + '00'.repeat(32), ts }));
  }
  return enc([...items, ...extra]);
}

if (process.argv[1] && process.argv[1].endsWith('live-pass.mjs')) {
  const modes = {
    funds: modeFunds, compliant: (c) => modeCompliant(c), refusal: modeRefusal, return: modeReturn, 'refusal-sanctions': modeRefusalSanctions, 'refusal-bit': modeRefusalBit,
    'refusal-key-source': modeRefusalKeySource, 'refusal-signature-source': modeRefusalSignatureSource, 'refusal-root-stale': modeRefusalRootStale, replay: modeReplay,
    // vLEI (KYC_CP): require the vLEI policy in the tracer
    agent: modeAgent, 'refusal-vlei': modeRefusalVlei, 'agent-out-of-mandate': modeAgentOutOfMandate, theft: modeTheft, 'unexpected-counterparty': modeUnexpectedCounterparty,
  };
  if (!modes[MODE]) { console.error('usage : funds|compliant|refusal|return|refusal-sanctions|refusal-bit|refusal-key-source|refusal-signature-source|refusal-root-stale|replay|agent|refusal-vlei|agent-out-of-mandate|theft|unexpected-counterparty [--amount N] [--execute]'); process.exit(2); }
  (async () => { const c = ctx(); void FEES; log(`mode ${MODE}, amount ${fmt(AMOUNT)} EURX, ${EXECUTE ? 'EXECUTE' : 'dry'}${c.vleiActive ? ', vLEI active (KYC_CP)' : ''}, ${new Date().toISOString()}`); await modes[MODE](c); })()
    .catch((e) => { console.error(`live-pass : ${e.message}`); process.exit(1); });
}
