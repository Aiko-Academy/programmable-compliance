// SPDX-License-Identifier: AGPL-3.0
// Witness of scripts/demo/record-generation.mjs (unit R2b-11 of the plan, "public record of the new generation,
// expand") and of `scripts/demo/wiring-check.mjs --generation <key>`. The two chains are stub JSON-RPC servers made by
// the test (no network, no local chain). They answer the getters of the corridor sources (abi/), the LayerZero
// endpoint and message libraries, transactions by hash and event logs, from a state the test sets; an unknown function
// reverts, as a contract without a fallback does. The old generation carries the addresses the trackers record; the
// new one is synthetic, each address the CREATE address of the signer S at the nonce its step used.
// Run: node --test scripts/demo/record-generation.test.mjs
//
// Readings of the contract (PLAN.md section 3, R2b-11, and the lead's notes), stated so a reviewer can contest them:
// - Command: `node scripts/demo/record-generation.mjs [--execute]`. Files: the tree of PC_ROOT (the convention of
//   redeploy-parity.mjs), else its own tree. RPCs: PC_RPC_11155111 and PC_RPC_421614. The tests run a COPY of the
//   script inside a temporary git tree and set PC_ROOT to that tree, so either reading writes there, never here.
// - It reads the pin (every successor filled, source_commit set by seal-source), the private tracker (its generations[]
//   entries of generation "neutral-tag", as update-tracker-set writes them, carry each CREATE transaction it
//   confirmed), the public tracker, deployments/corridor-reference.json, and vlei/sorties/config-verificateur.json
//   (the new root's AID, as redeploy-parity reads it).
// - Before writing, each successor is confirmed on chain: code present, the control getter equal to S (owner();
//   relayer() for the mirror gate; operator() and complianceAdmin() for the composer) and the identity getters of
//   update-tracker-set's step table. S is the signer the private tracker records and the owner of the reused contracts:
//   one address in this world. Lead's ruling on Q2: the record runs in phase 9, after the handover of runbook steps
//   28-29, so for the two new ADAPTERS only, owner() and the endpoint's delegate may equal either S or the OLD
//   adapter's owner and delegate read on chain (the test Safe), and the record states which (the Safe's address
//   appears in generations.neutral_tag when it holds them, and not otherwise); any other owner or delegate is refused,
//   and every other contract answers S. The new vLEI policies hold keccak256 of the AID in
//   vlei/sorties/config-verificateur.json for their wrapper (configOf(wrapper).rootAid); another root is refused.
// - A second --execute, when generations.neutral_tag already exists, is refused (exit 2, the message names
//   generations.neutral_tag) and writes nothing.
// - Without --execute it prints the record and writes nothing. With --execute it writes two files only: the target
//   addresses of corridor-reference.json, and generations.neutral_tag in the public tracker. The pin and the private
//   tracker are never written. The public tracker's top level stays on the live generation (the contract step is U2.9).
// - generations.neutral_tag holds: date (YYYY-MM-DD, or an ISO 8601 time that starts so); source_commit (the pin's);
//   the new root's keccak256 (any key: the value is looked for in the block); contracts, the ten successors under
//   contracts.<side>.<key> or <side>.contracts.<key> (an address, or an object with an address field), where <side> is
//   source or destination and <key> the public tracker's top-level name (source.contracts.wEURX_PolicyWrapper,
//   source.contracts.BeneficiaryGate, ...; lead's ruling: the public names, so the gate is BeneficiaryGate, never the
//   private tracker's BeneficiaryMirrorGate); a replaced predecessor may be cited beside its successor, a reused contract never; every CREATE transaction of the
//   private tracker's entries (anywhere in the block); wiring.source and wiring.destination.
// - The wiring block is the current top-level block with adapter, remoteAdapter and composers mapped through M, and
//   composersFromBlock set to the new adapter's creation block; every other field is the current block's. It is never
//   re-read from the chain: in a world where the chain drifted from the tracker, the record still carries the
//   tracker's value, and wiring-check --generation then reports the drift. composersRetired (the old adapters'
//   history) is not judged.
// - A record names only the successors and their transactions, never a reused contract. check-traceur's rule-8 tests
//   (scripts/ci/check-traceur.test.mjs) copy the live public tracker, remove its TestSeal once and prove the address is
//   then absent from the file; a record that listed the reused TestSeal again would turn them red once committed.
// - Output: the last stdout line starts with "record-generation:". A refusal prints "record-generation: refused:
//   <reason>", exits 2 and writes nothing. An endpoint is named by its host only.
// - wiring-check --generation <key> reads tracker.generations[<key>].wiring in place of tracker.wiring (the endpoint
//   stays the top-level lzEndpointV2). An absent key, a generation without a wiring block, or the flag without a value
//   exits 2 before any RPC call and names what is missing.
//
// Round 2 (the review of round 1, findings confirmed by the lead):
// - A label is a dotted path the record writes in place of an address: control.<side>.adapter, vlei.<side>.policy,
//   vlei.<side>.enabled_on[], the keys of replaces, txs[].creates, and any other string of the block whose first segment
//   is a top-level key of the tracker. scripts/demo/corridor-fx-e2e.mjs resolves such a path with its at() helper (not
//   exported, so its rule is restated below, with a guard on its text): from the ROOT of the public tracker. Every label
//   must resolve there to the successor it names, never to a live contract of the top level. A label relative to the
//   generation's block would resolve, under that rule, to the live contract: it is not accepted.
// - The fail-closed checks round 1 left untested (transaction confirmation, S as owner of the reused policy managers,
//   one creating transaction per successor, the top level still live, the private tracker's consistency) each refuse
//   with exit 2, write nothing, and name what they refuse (the step, the contract or the address); beside them, the same
//   world and tree with the fault undone are accepted. These checks exist in round 1's code: their tests pass on it, and
//   the tester proved each case can fail on a copy of the script (outside the tree) with its check removed, or both
//   checks where a second one refuses the same case (a pending transaction; an entry with no transaction).
// - The wiring copy takes only the fields scripts/demo/wiring-check.mjs reads from a wiring.<side> block (the list
//   below, with a guard on the reader's text); a field it does not read (a dated note about the live pair, for example)
//   stays with the live block.
// - The record's confirmation note does not claim that everything in the block was confirmed on chain: it says that the
//   contracts, their control and the transactions were, and points to wiring-check --generation for the wiring.
//
// Readings of unit R2b-2j (the lead's rulings of 2026-12-12), open to contest:
// - A cited transaction's receipt is executed only when its status is exactly the string "0x1", as update-tracker-set
//   reads it. "0x0" is refused as reverted (the word "reverted" stays); any other form ("0x01", "0x0001", 64 digits
//   ending in 1, the number 1, "1", true, "0X1", padded with a space, null, absent) is refused, the step and the
//   transaction named, and the status itself never printed.
// - An RPC error text the node answers (the JSON-RPC error message) is printed with each character outside printable
//   ASCII (0x20 to 0x7e) as "?", 90 characters of it at most: the refusal is one line, and a newline in the text cannot
//   forge a line that reads as the record's own.
// - The lead's rulings on the tester's questions: the public tracker's lzEndpointV2 has the shape of an address, else
//   refused naming lzEndpointV2 (Q1); an address of a node's answer that the script prints or compares, a
//   transaction's from, is /^0x[0-9a-fA-F]{40}$/, else refused on one line, its text never printed (Q2).
// Readings of unit R2b-2l round 2 (the security review of 239cb9e9 and the folded R2b-2n items; the lead's rulings of
// 2026-12-12), open to contest:
// - S1: a successor's eth_getCode answer /^0xef0100[0-9a-fA-F]{40}$/ (an EIP-7702 delegation designator) is no code:
//   refused (exit 2), the successor named, nothing written. R2b-2m, ruling 9 (at the end of this file): the designator
//   is matched letter case aside, and any other answer starting with 0xef is a failed read, never code.
// - R2b-2n 4: a successor's eth_getCode answer is hex data of whole bytes: "0x600" (an odd number of digits) is a failed
//   read, refused (exit 2), the successor named, nothing written; never read as code.
// - S3: said() is the one filter of the three readers: each PC_RPC value keeps its host; its whole URL, its path, each
//   path segment and each query value of 8 characters or more are withheld wherever they appear in a node's text, the
//   longest first (two endpoints on one host and port, one URL a prefix of the other, leak nothing); then printable
//   ASCII only, 90 characters at most. The refusal keeps the rest of the text ("invalid API key", "rejected key", the
//   host of an echoed URL). The two endpoints are served by one stub server that routes by path and query.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync, copyFileSync, symlinkSync, readdirSync, lstatSync,
  chmodSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface, keccak256, toUtf8Bytes, zeroPadValue, ZeroAddress, ZeroHash, getCreateAddress, id as hashOf } from 'ethers';
// The house table of the ten CREATE steps (R2b-1): its control and identity getters drive the fixture's witness below.
import { STEPS as HOUSE_STEPS } from '../../examples/corridor-fx/update-tracker-set.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const NAME = 'record-generation';
const SCRIPT_REL = join('scripts', 'demo', `${NAME}.mjs`);
const WIRING = join(ROOT, 'scripts', 'demo', 'wiring-check.mjs');
const GUARD = join(ROOT, 'scripts', 'ci', 'check-traceur.mjs');
const PUBLIC = 'deployments/fx-corridor.json';
const REFERENCE = 'deployments/corridor-reference.json';
const PRIVATE = 'test-layerzero/deployments-leg/fx-corridor.json';
const PIN = 'test-layerzero/deployments-leg/redeploy-neutral-tag.json';
const VLEI_CONFIG = 'vlei/sorties/config-verificateur.json';
// The private tracker before the redeployment, frozen by R2b-1 (identical to the live one at the pin's commit).
const PRIVATE_FROZEN = join(ROOT, 'examples', 'corridor-fx', 'tests', 'fixtures', 'predecessor-tracker.json');

const lc = (a) => String(a).toLowerCase();
const SEP = 11155111;
const ARB = 421614;
const EID = { [SEP]: 40161, [ARB]: 40231 };
const SIDE = { [SEP]: 'source', [ARB]: 'destination' };

// A keyed provider carries its key in the URL path: the stubs' URLs do too, and no output or written file may show it.
const SECRET = ['KEY', 'do', 'not', 'print', '0123456789', 'record'].join('');

// ── the old generation and the reused contracts, as the trackers record them ─────────────────────────────────────
const OLD = {
  W_S: '0x738DE4A03a18891e07Ff001323cA4d150d4B2C84', // wEURX_PolicyWrapper
  A_S: '0x6ad8F75cfef4BA21499106acE487c3273902eD91', // SRC_ADAPTER_FX
  RR: '0xf17029e6129C3dAc1DE2663f3e8761ef45FE6Cc4', // RETURN_RECEIVER
  G: '0xE833f363AbB0f601eA3d0Fcbb871C1cC589f236B', // BeneficiaryMirrorGate
  VS: '0x76D62740b6109b7F45249053aa70d51eF83D5280', // source VleiAttestationPolicy
  W_SGD: '0xd8b0f8795141a0B2736BeF452726A39d55638f40', // wSGDX_delivery_PolicyWrapper
  W_R: '0x85711D76479fcB145Fa98de4322CA361b129BAe0', // wEURX_reception_PolicyWrapper
  A_D: '0xbC2060BE78E637E16cD09a856dF2eE2534A59a80', // RECV_ADAPTER_EUR
  C: '0x36145Dd3E3b8f5dFa4b4044B1d80Ee5c5b9f356a', // COMPOSER_ARBITRUM_FX
  VD: '0x4172b03746B6C480278AD0394B2a9790181C8b78', // destination VleiAttestationPolicy
};
const R = {
  EURX_S: '0x9731D7b334612e71cf79D3bD37b5e94499cBa818',
  EURX_D: '0x939731bADd5c55070f563CD0a5293e835586C91F',
  SGDX: '0x48660bD73791264D1cED1b3451e313a85d58c15b',
  USDX: '0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0',
  SEAL_S: '0x8b924387CB4425B5Bf171AC3235EBfFB670B9Db0',
  SEAL_D: '0x50656CE806dC4cC840cF1f849063a02427526FB1',
  MGR_S: '0x9b4Abe496A3F387d2D7723915844C9bEF96C7a26',
  MGR_D: '0x21AD6DC26A2F727A7b329cEB1279Ffe64e2AC269',
  SAN_S: '0xE01A715f3C9bF529f50d93561ec9Ac369fe53376',
  SAN_D: '0xF06E68B2ba0596b6b5aceaf14A73e2df46D51057',
  ROUTER: '0x101F443B4d1b059569D643917553c771E1b9663E',
  EP: '0x6EDCE65403992e310A62460808c4b910D972f10f',
  SAFE: '0x1C3467fa81202766C949433b1131f2f3eA41B8B7',
};
// The LayerZero pathway, as the public tracker's top-level "wiring" block pins it (read on 2026-10-20).
const WIRE = {
  [SEP]: {
    send: '0xcc1ae8Cf5D3904Cef3360A9532B477529b177cCE', recv: '0xdAf00F5eE2158dD58E0d3857851c432E34A3A851',
    executor: '0x718B92b5CB0a5552039B593faF724D182A881eDA',
    dvns: ['0x843139c725c2FB9814dE6A12fB890D8dBf3e1698', '0x8eebf8b423B73bFCa51a1Db4B7354AA0bFCA9193'],
    options: { 1: '0x0003010011010000000000000000000000000007a120', 2: '0x0003010011010000000000000000000000000007a1200100130300000000000000000000000000000044aa20' },
  },
  [ARB]: {
    send: '0x4f7cd4DA19ABB31b0eC98b9066B9e857B1bf9C0E', recv: '0x75Db67CDab2824970131D5aa9CECfC9F69c69636',
    executor: '0x5Df3a1cEbBD9c8BA7F8dF51Fd632A9aef8308897',
    dvns: ['0x53f488E93b4f1b60E8E83aa374dBe1780A1EE8a8', '0xc6cec4e6b8F3DC87E676D06A24864081311EDa15'],
    options: { 1: '0x0003010011010000000000000000000000000007a120', 2: '0x' },
  },
};

// The new test root: its AID and keccak256(utf8(AID)), computed with `cast keccak` (foundry 1.8.5), an independent
// tool. The same tool gives the public tracker's pinned_root_keccak256 for its pinned_root_aid (OLD_ROOT below), which
// witnesses the convention.
const NEW_AID = 'EE5Cp9A0qLhGiRnD8E1xwkudKZKMLzhyzwnHmp7Zgkpu';
const NEW_ROOT = '0x3d0238ef27d11a67ff6840af41ffd281c905dda57e6f9509292092887a1b09b9';
const OLD_ROOT = '0x91e842c42d075f74474f4d818c6204664c073141712a384ecc9555ea9472b686';

// ── the new generation: one CREATE per step, each by S at its nonce, in its block ────────────────────────────────
const S = '0x5161000000000000000000000000000000000001'; // the one signer S
const STRANGER = '0x5161000000000000000000000000000000000bad';
const SAFE_ALT = '0x5afe000000000000000000000000000000000002'; // another multisig, for "read on chain, never a literal"
const SOURCE_COMMIT = '0123456789abcdef0123456789abcdef01234567'; // what seal-source recorded
// step id (update-tracker-set's table), chain, pin name, key in the private tracker and in corridor-reference, key in
// the public tracker where it differs (pubKey: the mirror gate is source.contracts.BeneficiaryGate there), key of the
// predecessor in OLD, the signer's nonce and the block of the CREATE.
const STEPS = [
  { step: 'src-wrap', chain: SEP, name: 'WRAP_SRC', key: 'wEURX_PolicyWrapper', old: 'W_S', nonce: 200, block: 12_100_010 },
  { step: 'src-adapter', chain: SEP, name: 'SRC_ADAPTER_FX', key: 'SRC_ADAPTER_FX', old: 'A_S', nonce: 202, block: 12_100_020 },
  { step: 'src-receiver', chain: SEP, name: 'RETURN_RECEIVER', key: 'RETURN_RECEIVER', old: 'RR', nonce: 203, block: 12_100_030 },
  { step: 'src-mirror-gate', chain: SEP, name: 'BENEFICIARY_GATE', key: 'BeneficiaryMirrorGate', pubKey: 'BeneficiaryGate', old: 'G', nonce: 205, block: 12_100_040 },
  { step: 'src-vlei-deploy', chain: SEP, name: 'VLEI_POLICY_SRC', key: 'VleiAttestationPolicy', old: 'VS', nonce: 212, block: 12_100_050 },
  { step: 'dest-wrap-sgd', chain: ARB, name: 'WRAP_SGD', key: 'wSGDX_delivery_PolicyWrapper', old: 'W_SGD', nonce: 300, block: 330_000_010 },
  { step: 'dest-wrap-eur', chain: ARB, name: 'WRAP_EUR', key: 'wEURX_reception_PolicyWrapper', old: 'W_R', nonce: 301, block: 330_000_015 },
  { step: 'dest-adapter', chain: ARB, name: 'RECV_ADAPTER_EUR', key: 'RECV_ADAPTER_EUR', old: 'A_D', nonce: 304, block: 330_000_030 },
  { step: 'dest-composer', chain: ARB, name: 'COMPOSER_ARBITRUM_FX', key: 'COMPOSER_ARBITRUM_FX', old: 'C', nonce: 307, block: 330_000_040 },
  { step: 'dest-vlei-deploy', chain: ARB, name: 'VLEI_POLICY_DST', key: 'VleiAttestationPolicy', old: 'VD', nonce: 311, block: 330_000_050 },
];
for (const s of STEPS) s.pubKey ??= s.key;
const NEW = Object.fromEntries(STEPS.map((s) => [s.name, getCreateAddress({ from: S, nonce: s.nonce })]));
const TX = (step) => keccak256(toUtf8Bytes(`fixture-create-${step}`));
// The creation blocks of the two new adapters (the CREATE blocks above), what composersFromBlock must say.
const ADAPTER_CREATED = { source: 12_100_020, destination: 330_000_030 };
const HEAD = { [SEP]: 12_200_000, [ARB]: 331_000_000 };

// ── the contracts' read surface ──────────────────────────────────────────────────────────────────────────────────
const abiJson = (n) => {
  const j = JSON.parse(readFileSync(join(ROOT, 'abi', `${n}.json`), 'utf8'));
  return new Interface(Array.isArray(j) ? j : j.abi);
};
const ULN = 'tuple(uint64 confirmations, uint8 requiredDVNCount, uint8 optionalDVNCount, uint8 optionalDVNThreshold, address[] requiredDVNs, address[] optionalDVNs)';
const IFACE = {
  wrapper: abiJson('PolicyWrapperOZ4'),
  adapter: abiJson('ComplianceOFTAdapter'),
  rr: abiJson('ReturnReceiver'),
  composer: abiJson('ArrivalComposerFX'),
  vlei: abiJson('VleiAttestationPolicy'),
  gate: new Interface([ // test-layerzero/BeneficiaryMirrorGate.sol
    'function relayer() view returns (address)', 'function foreignChainId() view returns (uint256)',
    'function arrivalSeal() view returns (address)', 'function arrivalWrapper() view returns (address)',
    'function ttl() view returns (uint32)', 'function skew() view returns (uint32)',
    'function transitMargin() view returns (uint32)', 'function quoteLen() view returns (uint16)',
  ]),
  manager: new Interface([ // test-layerzero/AtelierPolicies.sol: AtelierPolicyManager
    'function owner() view returns (address)', 'function isAttached(address target) view returns (bool)',
    'function getPolicies(address target, bytes4 selector) view returns (address[])',
  ]),
  token: new Interface([
    'function name() view returns (string)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
    'function totalSupply() view returns (uint256)', 'function balanceOf(address) view returns (uint256)',
  ]),
  generic: new Interface(['function owner() view returns (address)']),
  safe: new Interface(['function getThreshold() view returns (uint256)', 'function getOwners() view returns (address[])']),
  endpoint: new Interface([ // LayerZero EndpointV2 and MessageLibManager
    'function eid() view returns (uint32)',
    'function delegates(address oapp) view returns (address)',
    'function getSendLibrary(address sender, uint32 dstEid) view returns (address)',
    'function isDefaultSendLibrary(address sender, uint32 dstEid) view returns (bool)',
    'function getReceiveLibrary(address receiver, uint32 srcEid) view returns (address lib, bool isDefault)',
  ]),
  sendlib: new Interface([ // SendUln302: the raw values set by the application
    `function getAppUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`,
    'function executorConfigs(address oapp, uint32 eid) view returns (uint32 maxMessageSize, address executor)',
  ]),
  recvlib: new Interface([`function getAppUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`]),
};

class RpcError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data; }
}
const reverted = () => new RpcError(3, 'execution reverted', '0x');
const ZERO_ULN = [0, 0, 0, 0, [], []];
const rawUln = (id) => [2, 2, 255, 0, WIRE[id].dvns.map(lc), []]; // as set by the application: no optional DVN, explicit

// The last event of a contract, up to the block read.
const lastEvent = (k, name, pred) => k.ch.events.filter((e) => e.address === k.addr && e.name === name && e.block <= k.block && pred(e))
  .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex).pop();
const peerWord = (s, eid) => (s.peers[Number(eid)] ? zeroPadValue(s.peers[Number(eid)], 32) : ZeroHash);

const COMPOSER_GETTERS = ['endpoint', 'adapter', 'wrapperEur', 'wrapperSgd', 'eurToken', 'sgdToken', 'router', 'poolFee', 'usdToken',
  'feeEurUsd', 'feeUsdSgd', 'quoteSigner', 'maxDeviationBps', 'complianceAdmin', 'rescueDelay', 'minReturnReceiveGas',
  'minReturnComposeGas', 'returnReceiver', 'operator', 'surplusSink', 'lastRefusal', 'rescueCount'];
const GATE_GETTERS = ['relayer', 'foreignChainId', 'arrivalSeal', 'arrivalWrapper', 'ttl', 'skew', 'transitMargin', 'quoteLen'];
const KIND = {
  wrapper: {
    name: (s) => [s.name], symbol: (s) => [s.symbol], decimals: (s) => [s.decimals], totalSupply: () => [0n],
    balanceOf: () => [0n], allowance: () => [0n], owner: (s) => [s.owner], policyManager: (s) => [s.manager],
    paused: (s) => [s.paused], underlying: (s) => [s.underlying], isRestricted: () => [false], frozenOf: () => [0n],
  },
  adapter: {
    owner: (s) => [s.owner], endpoint: () => [lc(R.EP)], token: (s) => [s.wrapper], policyWrapper: (s) => [s.wrapper],
    underlyingToken: (s) => [s.underlying], beneficiaryGate: (s) => [s.gate],
    composers: (s, [x], k) => [lastEvent(k, 'ComposerSet', (e) => lc(e.args[0]) === lc(x))?.args[1] ?? false],
    peers: (s, [eid]) => [peerWord(s, eid)],
    isPeer: (s, [eid, p]) => [lc(peerWord(s, eid)) === lc(p)],
    enforcedOptions: (s, [eid, type]) => [s.options[Number(eid)]?.[Number(type)] ?? '0x'],
    approvalRequired: () => [true], sharedDecimals: () => [6], decimalConversionRate: () => [10n ** 12n],
    msgInspector: () => [ZeroAddress], preCrime: () => [ZeroAddress], oftVersion: () => ['0x02e49c2c', 1n], oAppVersion: () => [1n, 2n],
    SEND: () => [1], SEND_AND_CALL: () => [2], oApp: (s, a, k) => [k.addr],
  },
  rr: {
    endpoint: () => [lc(R.EP)], adapter: (s) => [s.adapter], wrapper: (s) => [s.wrapper], owner: (s) => [s.owner],
    trustedComposer: (s) => [s.trustedComposer], lastFailure: () => ['0x'],
  },
  composer: Object.fromEntries(COMPOSER_GETTERS.map((n) => [n, (s) => [s[n]]])),
  vlei: {
    owner: (s) => [s.owner], policyManager: (s) => [s.manager],
    configOf: (s, [sub]) => [s.cfg[lc(sub)] ?? [false, 0, 0, 0, ZeroHash, ZeroHash, 0, ZeroHash]],
    isVerifier: () => [false], isConduit: () => [false], consumed: () => [false],
    ROLE_OOR: () => [1], ROLE_ECR: () => [2], ROLE_AGENT: () => [3], SIDE_FROM: () => [0], SIDE_TO: () => [1],
  },
  gate: Object.fromEntries(GATE_GETTERS.map((n) => [n, (s) => [s[n]]])),
  manager: { owner: (s) => [s.owner], isAttached: () => [true], getPolicies: () => [[]] },
  token: { name: (s) => [s.name], symbol: (s) => [s.symbol], decimals: () => [18], totalSupply: () => [10n ** 24n], balanceOf: () => [0n] },
  generic: { owner: (s) => [s.owner] },
  safe: { getThreshold: () => [2n], getOwners: (s) => [s.owners] },
  endpoint: {
    eid: (s) => [s.eid],
    delegates: (s, [o]) => [s.delegates[lc(o)] ?? ZeroAddress],
    getSendLibrary: (s, [o, eid]) => [libOf(s, s.send, o, eid).lib],
    isDefaultSendLibrary: (s, [o, eid]) => [libOf(s, s.send, o, eid).isDefault],
    getReceiveLibrary: (s, [o, eid]) => { const r = libOf(s, s.recv, o, eid); return [r.lib, r.isDefault]; },
  },
  sendlib: {
    getAppUlnConfig: (s, [o]) => [s.raw[lc(o)] ?? ZERO_ULN],
    executorConfigs: (s, [o]) => s.exec[lc(o)] ?? [0, ZeroAddress],
  },
  recvlib: { getAppUlnConfig: (s, [o]) => [s.raw[lc(o)] ?? ZERO_ULN] },
};
function libOf(s, table, o, eid) {
  if (Number(eid) !== s.remoteEid) throw reverted();
  return table[lc(o)] ?? { lib: s.defaultLib, isDefault: true };
}

// ── the stub chains ──────────────────────────────────────────────────────────────────────────────────────────────
const toQ = (n) => '0x' + BigInt(n).toString(16);
const FAKE_CODE = '0x6080604052348015600f57600080fd5b50';
const TAGS = new Set(['latest', 'pending', 'safe', 'finalized']);
const blockHash = (id, n) => keccak256(toUtf8Bytes(`block-${id}-${n}`));
function blockOf(tag, head) {
  if (tag === undefined || tag === null || TAGS.has(tag)) return head;
  if (tag === 'earliest') return 0;
  if (typeof tag === 'object') return tag.blockNumber !== undefined ? Number(BigInt(tag.blockNumber)) : head;
  return Number(BigInt(tag));
}

function rpcAnswer(ch, method, params) {
  const at = (tag) => {
    const n = blockOf(tag, ch.head);
    if (n > ch.head) throw new RpcError(-32000, 'header not found');
    return n;
  };
  switch (method) {
    case 'eth_chainId': return toQ(ch.opts.chainId ?? ch.id);
    case 'net_version': return String(ch.opts.chainId ?? ch.id);
    case 'eth_blockNumber': return toQ(ch.head);
    case 'eth_getBlockByNumber': {
      const n = at(params[0]);
      return {
        number: toQ(n), hash: blockHash(ch.id, n), parentHash: blockHash(ch.id, n - 1), timestamp: toQ(1_760_000_000 + n),
        nonce: '0x0000000000000000', difficulty: '0x0', totalDifficulty: '0x0', gasLimit: '0x1c9c380', gasUsed: '0x0',
        miner: ZeroAddress, extraData: '0x', baseFeePerGas: '0x1', logsBloom: '0x' + '00'.repeat(256), sha3Uncles: ZeroHash,
        stateRoot: ZeroHash, transactionsRoot: ZeroHash, receiptsRoot: ZeroHash, mixHash: ZeroHash, size: '0x0',
        transactions: [], uncles: [],
      };
    }
    case 'eth_getCode': {
      const c = ch.contracts.get(lc(params[0]));
      const truth = c && c.created <= at(params[1]) ? FAKE_CODE : '0x';
      // R2b-2l: ch.opts.getCode(address, truth) gives the code the node answers in its place
      return ch.opts.getCode ? ch.opts.getCode(lc(params[0]), truth) : truth;
    }
    case 'eth_getBalance': return '0x0';
    case 'eth_getTransactionCount': {
      if (lc(params[0]) !== lc(S)) return '0x0';
      return toQ(Math.max(0, ...[...ch.txs.values()].map((t) => t.nonce + 1)));
    }
    case 'eth_getStorageAt': return ZeroHash;
    case 'eth_getTransactionByHash': {
      const t = ch.txs.get(lc(params[0]));
      if (!t) return null;
      // a pending transaction (t.pending): known to the node, in no block yet
      return {
        hash: lc(params[0]), from: lc(t.from), to: null, nonce: toQ(t.nonce),
        blockNumber: t.pending ? null : toQ(t.block), blockHash: t.pending ? null : blockHash(ch.id, t.block),
        transactionIndex: t.pending ? null : '0x0', input: '0x60806040', value: '0x0', gas: '0x2dc6c0', gasPrice: '0x1', type: '0x0', chainId: toQ(ch.id),
        v: '0x1b', r: '0x' + '11'.repeat(32), s: '0x' + '22'.repeat(32),
      };
    }
    case 'eth_getTransactionReceipt': {
      const t = ch.txs.get(lc(params[0]));
      if (!t || t.pending) return null;
      const receipt = {
        transactionHash: lc(params[0]), from: lc(t.from), to: null, contractAddress: t.contractAddress ? lc(t.contractAddress) : null, status: t.status ?? '0x1',
        blockNumber: toQ(t.block), blockHash: blockHash(ch.id, t.block), transactionIndex: '0x0', logs: [],
        logsBloom: '0x' + '00'.repeat(256), gasUsed: '0x1', cumulativeGasUsed: '0x1', effectiveGasPrice: '0x1', type: '0x0',
      };
      // R2b-2j: t.receiptEdit(receipt) gives the receipt the node answers (a status null or absent)
      return t.receiptEdit ? t.receiptEdit(receipt) : receipt;
    }
    case 'eth_call': {
      const tx = params[0] ?? {};
      const to = lc(tx.to ?? '');
      const n = at(params[1]);
      const c = ch.contracts.get(to);
      if (!c || c.created > n) return '0x';
      const iface = IFACE[c.kind];
      let parsed = null;
      try { parsed = iface.parseTransaction({ data: tx.data ?? tx.input ?? '0x' }); } catch { parsed = null; }
      const fn = parsed && KIND[c.kind][parsed.name];
      if (!fn) throw reverted();
      return iface.encodeFunctionResult(parsed.fragment, fn(c.s, [...parsed.args], { ch, addr: to, block: n }));
    }
    case 'eth_getLogs': {
      const f = params[0] ?? {};
      const from = blockOf(f.fromBlock ?? 'latest', ch.head);
      const to = blockOf(f.toBlock ?? 'latest', ch.head);
      const addrs = f.address === undefined || f.address === null ? null : (Array.isArray(f.address) ? f.address : [f.address]).map(lc);
      const topics = f.topics ?? [];
      const okTopic = (e) => topics.every((t, i) => t === null || t === undefined
        || (Array.isArray(t) ? t.map(lc).includes(e.topics[i]) : lc(t) === e.topics[i]));
      return ch.events.filter((e) => e.block >= from && e.block <= to && (!addrs || addrs.includes(e.address)) && okTopic(e))
        .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex)
        .map((e) => ({
          address: e.address, topics: e.topics, data: e.data, blockNumber: toQ(e.block), blockHash: blockHash(ch.id, e.block),
          transactionHash: keccak256(toUtf8Bytes(`log-tx-${ch.id}-${e.block}-${e.logIndex}`)), transactionIndex: '0x0',
          logIndex: toQ(e.logIndex), removed: false,
        }));
    }
    default: throw new RpcError(-32601, `the method ${method} does not exist/is not available`);
  }
}

function serve(ch) {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch { res.statusCode = 400; res.end('{}'); return; }
      const one = (m) => {
        ch.calls.push({ method: m.method, params: m.params ?? [] });
        // R2b-2j: ch.opts.errorFor(method, params) returns the error text the node answers, or undefined
        const failed = ch.opts.errorFor?.(m.method, m.params ?? []);
        if (failed !== undefined) return { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: failed } };
        try { return { jsonrpc: '2.0', id: m.id, result: rpcAnswer(ch, m.method, m.params ?? []) }; } catch (e) {
          if (e instanceof RpcError) return { jsonrpc: '2.0', id: m.id, error: { code: e.code, message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) } };
          return { jsonrpc: '2.0', id: m.id, error: { code: -32603, message: `fixture fault: ${e.message}` } };
        }
      };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}/v2/${SECRET}` })));
}

async function startChains(world) {
  const out = {};
  for (const id of [SEP, ARB]) { world.chains[id].calls = []; out[id] = await serve(world.chains[id]); }
  return {
    urls: { [SEP]: out[SEP].url, [ARB]: out[ARB].url },
    close: () => Promise.all([SEP, ARB].map((id) => new Promise((ok) => { out[id].server.closeAllConnections?.(); out[id].server.close(() => ok()); }))),
  };
}

// ── the world: the old generation in service, the new one deployed, wired and confirmed ──────────────────────────
const st = (world, id, addr) => world.chains[id].contracts.get(lc(addr)).s;
function emit(world, id, addr, kind, name, values, block) {
  const ch = world.chains[id];
  const { data, topics } = IFACE[kind].encodeEventLog(IFACE[kind].getEvent(name), values);
  const logIndex = ch.events.filter((e) => e.block === block).length;
  ch.events.push({ address: lc(addr), name, args: values, block, logIndex, data: lc(data), topics: topics.map(lc) });
}

/** drift: the chain's executor config of the new source adapter says 9999 bytes where the tracker's block says 10000. */
function makeWorld({ drift = false } = {}) {
  const world = { chains: {} };
  for (const id of [SEP, ARB]) world.chains[id] = { id, head: HEAD[id], contracts: new Map(), events: [], txs: new Map(), opts: {}, calls: [] };
  const put = (id, addr, kind, created, s = {}) => { world.chains[id].contracts.set(lc(addr), { kind, created, s }); return s; };
  const other = (id) => (id === SEP ? ARB : SEP);
  const mgr = (id) => lc(id === SEP ? R.MGR_S : R.MGR_D);
  const base = { [SEP]: 11_900_000, [ARB]: 320_000_000 };

  // LayerZero: the endpoint and the two message libraries of each chain; the defaults are the same libraries
  for (const id of [SEP, ARB]) {
    put(id, R.EP, 'endpoint', 1_000_000, { eid: EID[id], remoteEid: EID[other(id)], delegates: {}, send: {}, recv: {}, defaultLib: lc(WIRE[id].send) });
    put(id, WIRE[id].send, 'sendlib', 1_000_000, { raw: {}, exec: {} });
    put(id, WIRE[id].recv, 'recvlib', 1_000_000, { raw: {} });
  }
  // the reused contracts, owned by S
  put(SEP, R.EURX_S, 'token', base[SEP], { name: 'EURX', symbol: 'EURX' });
  put(ARB, R.EURX_D, 'token', base[ARB], { name: 'EURX', symbol: 'EURX' });
  put(ARB, R.SGDX, 'token', base[ARB], { name: 'SGDX', symbol: 'SGDX' });
  put(ARB, R.USDX, 'token', base[ARB], { name: 'USDX', symbol: 'USDX' });
  put(SEP, R.MGR_S, 'manager', base[SEP], { owner: S });
  put(ARB, R.MGR_D, 'manager', base[ARB], { owner: S });
  for (const a of [R.SEAL_S, R.SAN_S]) put(SEP, a, 'generic', base[SEP], { owner: S });
  for (const a of [R.SEAL_D, R.SAN_D, R.ROUTER]) put(ARB, a, 'generic', base[ARB], { owner: S });
  // the test Safe that holds the old adapters (a contract), and a second one the tests may give them instead
  for (const id of [SEP, ARB]) for (const a of [R.SAFE, SAFE_ALT]) put(id, a, 'safe', base[id], { owners: [S] });

  const wrapper = (id, addr, created, underlying, name, symbol) =>
    put(id, addr, 'wrapper', created, { name, symbol, decimals: 18, owner: S, manager: mgr(id), paused: false, underlying: lc(underlying) });
  const adapter = (id, addr, created, { owner, wrap, underlying, gate, peer, wired }) => {
    const remote = EID[other(id)];
    put(id, addr, 'adapter', created, { owner: lc(owner), wrapper: lc(wrap), underlying: lc(underlying), gate: lc(gate),
      peers: { [remote]: lc(peer) }, options: { [remote]: { ...WIRE[id].options } } });
    const ep = st(world, id, R.EP);
    ep.delegates[lc(addr)] = lc(owner);
    if (!wired) return; // in this world only the new pathway is wired; the old adapters read as defaults
    ep.send[lc(addr)] = { lib: lc(WIRE[id].send), isDefault: false };
    ep.recv[lc(addr)] = { lib: lc(WIRE[id].recv), isDefault: false };
    const sl = st(world, id, WIRE[id].send);
    sl.raw[lc(addr)] = rawUln(id);
    sl.exec[lc(addr)] = [10000, lc(WIRE[id].executor)];
    st(world, id, WIRE[id].recv).raw[lc(addr)] = rawUln(id);
  };
  const receiver = (addr, created, { adapterAddr, wrap, trusted }) =>
    put(SEP, addr, 'rr', created, { adapter: lc(adapterAddr), wrapper: lc(wrap), owner: S, trustedComposer: lc(trusted) });
  const composer = (addr, created, { adapterAddr, wEur, wSgd, rr }) =>
    put(ARB, addr, 'composer', created, {
      endpoint: lc(R.EP), adapter: lc(adapterAddr), wrapperEur: lc(wEur), wrapperSgd: lc(wSgd), eurToken: lc(R.EURX_D), sgdToken: lc(R.SGDX),
      router: lc(R.ROUTER), poolFee: 100, usdToken: lc(R.USDX), feeEurUsd: 100, feeUsdSgd: 100, quoteSigner: '0xbeef000000000000000000000000000000000001',
      maxDeviationBps: 50, complianceAdmin: S, rescueDelay: 86400, minReturnReceiveGas: 200000, minReturnComposeGas: 300000,
      returnReceiver: lc(rr), operator: S, surplusSink: '0xbeef000000000000000000000000000000000002', lastRefusal: '0x', rescueCount: 0n,
    });
  const mirrorGate = (addr, created, arrivalWrapper) =>
    put(SEP, addr, 'gate', created, { relayer: S, foreignChainId: 421614n, arrivalSeal: lc(R.SEAL_D), arrivalWrapper: lc(arrivalWrapper),
      ttl: 3600, skew: 300, transitMargin: 300, quoteLen: 0 });
  const vlei = (id, addr, created, subject, side, mask, root) =>
    put(id, addr, 'vlei', created, { owner: S, manager: mgr(id),
      cfg: { [lc(subject)]: [true, side, 3600, mask, root, keccak256(toUtf8Bytes('fixture-terms')), 1, keccak256(toUtf8Bytes('fixture-dispute'))] } });

  // the old generation, in service: its adapters are held by the test Safe
  wrapper(SEP, OLD.W_S, 11_935_000, R.EURX_S, 'Policy-wrapped EURX', 'wEURX');
  wrapper(ARB, OLD.W_R, 320_119_700, R.EURX_D, 'Policy-wrapped EURX (reception)', 'wEURX');
  wrapper(ARB, OLD.W_SGD, 320_119_710, R.SGDX, 'Policy-wrapped SGDX', 'wSGDX');
  adapter(SEP, OLD.A_S, 11_935_064, { owner: R.SAFE, wrap: OLD.W_S, underlying: R.EURX_S, gate: OLD.G, peer: OLD.A_D, wired: false });
  adapter(ARB, OLD.A_D, 320_119_792, { owner: R.SAFE, wrap: OLD.W_R, underlying: R.EURX_D, gate: ZeroAddress, peer: OLD.A_S, wired: false });
  receiver(OLD.RR, 11_935_070, { adapterAddr: OLD.A_S, wrap: OLD.W_S, trusted: OLD.C });
  composer(OLD.C, 320_119_850, { adapterAddr: OLD.A_D, wEur: OLD.W_R, wSgd: OLD.W_SGD, rr: OLD.RR });
  mirrorGate(OLD.G, 11_936_000, OLD.W_SGD);
  vlei(SEP, OLD.VS, 11_975_961, OLD.W_S, 0, 10, OLD_ROOT);
  vlei(ARB, OLD.VD, 322_017_949, OLD.W_SGD, 1, 6, OLD_ROOT);
  emit(world, SEP, OLD.A_S, 'adapter', 'ComposerSet', [lc(OLD.RR), true], 11_935_090);
  emit(world, ARB, OLD.A_D, 'adapter', 'ComposerSet', [lc(OLD.C), true], 320_119_900);

  // the new generation, each contract created in its step's block
  const at = (name) => STEPS.find((s) => s.name === name).block;
  wrapper(SEP, NEW.WRAP_SRC, at('WRAP_SRC'), R.EURX_S, 'Policy-wrapped EURX', 'wEURX');
  wrapper(ARB, NEW.WRAP_SGD, at('WRAP_SGD'), R.SGDX, 'Policy-wrapped SGDX', 'wSGDX');
  wrapper(ARB, NEW.WRAP_EUR, at('WRAP_EUR'), R.EURX_D, 'Policy-wrapped EURX (reception)', 'wEURX');
  adapter(SEP, NEW.SRC_ADAPTER_FX, at('SRC_ADAPTER_FX'), { owner: S, wrap: NEW.WRAP_SRC, underlying: R.EURX_S, gate: NEW.BENEFICIARY_GATE, peer: NEW.RECV_ADAPTER_EUR, wired: true });
  adapter(ARB, NEW.RECV_ADAPTER_EUR, at('RECV_ADAPTER_EUR'), { owner: S, wrap: NEW.WRAP_EUR, underlying: R.EURX_D, gate: ZeroAddress, peer: NEW.SRC_ADAPTER_FX, wired: true });
  receiver(NEW.RETURN_RECEIVER, at('RETURN_RECEIVER'), { adapterAddr: NEW.SRC_ADAPTER_FX, wrap: NEW.WRAP_SRC, trusted: NEW.COMPOSER_ARBITRUM_FX });
  composer(NEW.COMPOSER_ARBITRUM_FX, at('COMPOSER_ARBITRUM_FX'), { adapterAddr: NEW.RECV_ADAPTER_EUR, wEur: NEW.WRAP_EUR, wSgd: NEW.WRAP_SGD, rr: NEW.RETURN_RECEIVER });
  mirrorGate(NEW.BENEFICIARY_GATE, at('BENEFICIARY_GATE'), NEW.WRAP_SGD);
  vlei(SEP, NEW.VLEI_POLICY_SRC, at('VLEI_POLICY_SRC'), NEW.WRAP_SRC, 0, 10, NEW_ROOT);
  vlei(ARB, NEW.VLEI_POLICY_DST, at('VLEI_POLICY_DST'), NEW.WRAP_SGD, 1, 6, NEW_ROOT);
  // each new adapter registers the new receiver or composer after its own creation (runbook steps 12 and 20)
  emit(world, SEP, NEW.SRC_ADAPTER_FX, 'adapter', 'ComposerSet', [lc(NEW.RETURN_RECEIVER), true], 12_100_035);
  emit(world, ARB, NEW.RECV_ADAPTER_EUR, 'adapter', 'ComposerSet', [lc(NEW.COMPOSER_ARBITRUM_FX), true], 330_000_045);
  // the CREATE transactions, as the chain answers them by hash
  for (const s of STEPS) world.chains[s.chain].txs.set(lc(TX(s.step)), { from: S, nonce: s.nonce, block: s.block, contractAddress: NEW[s.name] });
  if (drift) st(world, SEP, WIRE[SEP].send).exec[lc(NEW.SRC_ADAPTER_FX)] = [9999, lc(WIRE[SEP].executor)];
  return world;
}

/** Runbook steps 28-29, or their faults: per new adapter, owner() and the endpoint's delegate become what is given. */
function handOver(world, { source, destination }) {
  for (const [id, addr, to] of [[SEP, NEW.SRC_ADAPTER_FX, source], [ARB, NEW.RECV_ADAPTER_EUR, destination]]) {
    if (!to) continue;
    if (to.owner) st(world, id, addr).owner = lc(to.owner);
    if (to.delegate) st(world, id, R.EP).delegates[lc(addr)] = lc(to.delegate);
  }
}
/** The old adapters held by `holder` (owner and delegate), in place of the test Safe. */
function oldAdaptersHeldBy(world, holder) {
  for (const [id, addr] of [[SEP, OLD.A_S], [ARB, OLD.A_D]]) {
    st(world, id, addr).owner = lc(holder);
    st(world, id, R.EP).delegates[lc(addr)] = lc(holder);
  }
}

// ── the tree: a git copy of the scripts and the data, the data as they stand when R2-c ends, before the record ───
const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid'];
function git(cwd, ...args) {
  const r = spawnSync('git', [...GIT, ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}
const readJson = (d, f) => JSON.parse(readFileSync(join(d, f), 'utf8'));
function writeJson(d, f, v) {
  mkdirSync(dirname(join(d, f)), { recursive: true });
  writeFileSync(join(d, f), JSON.stringify(v, null, 2) + '\n');
}
function chmodTree(d) {
  chmodSync(d, 0o755);
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    const s = lstatSync(p);
    if (s.isDirectory()) chmodTree(p); else if (s.isFile()) chmodSync(p, 0o644);
  }
}
const isAddr = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);

/** The public tracker before the record: the live file, without a generations block (one a later commit may hold). */
function publicBefore() {
  const pub = readJson(ROOT, PUBLIC);
  delete pub.generations;
  // fixture guard: the top level is still the live generation (until U2.9, the contract step)
  for (const s of STEPS) assert.equal(lc(pub[SIDE[s.chain]].contracts[s.pubKey]), lc(OLD[s.old]), `fixture: ${PUBLIC} ${SIDE[s.chain]}.contracts.${s.pubKey} is the predecessor`);
  assert.equal(lc(pub.wiring.source.adapter), lc(OLD.A_S), 'fixture: the top-level wiring is the live pathway');
  assert.equal(lc(pub.wiring.destination.adapter), lc(OLD.A_D), 'fixture: the top-level wiring is the live pathway');
  assert.deepEqual(pub.wiring.source.composers.map(lc), [lc(OLD.RR)], 'fixture: the live source composer is the return receiver');
  assert.deepEqual(pub.wiring.destination.composers.map(lc), [lc(OLD.C)], 'fixture: the live destination composer');
  assert.equal(lc(pub.lzEndpointV2), lc(R.EP), 'fixture: the endpoint');
  for (const id of [SEP, ARB]) {
    const p = pub.wiring[SIDE[id]];
    assert.equal(lc(p.sendLibrary), lc(WIRE[id].send), 'fixture: the send library');
    assert.equal(lc(p.receiveLibrary), lc(WIRE[id].recv), 'fixture: the receive library');
    assert.equal(lc(p.executor), lc(WIRE[id].executor), 'fixture: the executor');
    assert.deepEqual(p.requiredDVNs.map(lc), WIRE[id].dvns.map(lc), 'fixture: the DVNs');
    assert.equal(p.maxMessageSize, 10000, 'fixture: the message size');
  }
  return pub;
}

function makeTree(opts = {}) {
  const d = mkdtempSync(join(tmpdir(), 'r2b11-tree-'));
  try { return fillTree(d, opts); } catch (e) { rmSync(d, { recursive: true, force: true }); throw e; }
}
function fillTree(d, { pin: mutatePin } = {}) {
  const only = (src) => lstatSync(src).isDirectory() || /\.(mjs|json)$/.test(src);
  cpSync(join(ROOT, 'scripts'), join(d, 'scripts'), { recursive: true, filter: only });
  cpSync(join(ROOT, 'examples', 'corridor-fx'), join(d, 'examples', 'corridor-fx'), { recursive: true, filter: only });
  cpSync(join(ROOT, 'abi'), join(d, 'abi'), { recursive: true, filter: only });
  copyFileSync(join(ROOT, 'package.json'), join(d, 'package.json'));

  cpSync(join(ROOT, 'deployments'), join(d, 'deployments'), { recursive: true, filter: only });
  writeJson(d, PUBLIC, publicBefore());
  const ref = readJson(ROOT, REFERENCE);
  for (const e of ref.entries) if (e.kind === 'target') e.address = null;
  assert.equal(ref.entries.filter((e) => e.kind === 'target').length, 10, 'fixture: ten target entries');
  writeJson(d, REFERENCE, ref);

  // the private tracker after R2-c: update-tracker-set wrote each successor into contracts{} and one generations[]
  // entry per CREATE step, with its confirmed transaction
  const priv = JSON.parse(readFileSync(PRIVATE_FROZEN, 'utf8'));
  for (const s of STEPS) {
    const side = SIDE[s.chain];
    assert.equal(lc(priv[side].contracts[s.key]), lc(OLD[s.old]), `fixture: the frozen private tracker's ${side}.${s.key}`);
    priv[side].contracts[s.key] = NEW[s.name];
    priv.generations.push({
      generation: 'neutral-tag', step: s.step, chainId: s.chain, date: '2026-12-20T10:00:00.000Z', source_commit: SOURCE_COMMIT,
      signer: S, replaced: { [`${side}.${s.key}`]: OLD[s.old] }, successor: { [`${side}.${s.key}`]: NEW[s.name] },
      txs: [{ tx: lc(TX(s.step)), nonce: s.nonce, block: s.block }],
    });
  }
  writeJson(d, PRIVATE, priv);

  // the pin: the committed predecessors, every successor filled, the source sealed
  const live = readJson(ROOT, PIN);
  for (const s of STEPS) assert.equal(lc(live.predecessor[s.chain][s.name]), lc(OLD[s.old]), `fixture: the pin's predecessor ${s.name}`);
  const pin = {
    generation: 'neutral-tag', pinned_at: live.pinned_at, source_commit: SOURCE_COMMIT, predecessor: live.predecessor,
    successor: Object.fromEntries([SEP, ARB].map((id) => [id, Object.fromEntries(STEPS.filter((s) => s.chain === id).map((s) => [s.name, NEW[s.name]]))])),
  };
  mutatePin?.(pin);
  writeJson(d, PIN, pin);

  const v = readJson(ROOT, VLEI_CONFIG);
  v.rootAid = NEW_AID;
  writeJson(d, VLEI_CONFIG, v);

  writeFileSync(join(d, '.gitignore'), 'node_modules\n');
  chmodTree(d);
  symlinkSync(join(ROOT, 'node_modules'), join(d, 'node_modules'));
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'add', '.gitignore', 'package.json', 'scripts', 'examples', 'abi', 'deployments', 'test-layerzero', 'vlei');
  git(d, 'commit', '-q', '-m', 'fixture: the data when R2-c ends');
  return d;
}

// ── running the commands ─────────────────────────────────────────────────────────────────────────────────────────
function childEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^PC_|^ETH_RPC_URL$|^FOUNDRY_/.test(k)) delete env[k];
  return { ...env, ...extra };
}
function runNode(script, args, { cwd, env }) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [script, ...args], { cwd, env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.stdout.on('data', (b) => { stdout += b; });
    child.stderr.on('data', (b) => { stderr += b; });
    child.on('close', (status, signal) => { clearTimeout(timer); ok({ status, signal, stdout, stderr, out: `${stdout}${stderr}` }); });
  });
}
const record = (tree, urls, args = []) => runNode(join(tree, SCRIPT_REL), args,
  { cwd: tree, env: { PC_ROOT: tree, [`PC_RPC_${SEP}`]: urls[SEP], [`PC_RPC_${ARB}`]: urls[ARB] } });
const wiringCheck = (tracker, urls, args = []) => runNode(WIRING,
  ['--tracker', tracker, '--rpc-sepolia', urls[SEP], '--rpc-arbitrum', urls[ARB], ...args], { cwd: ROOT, env: {} });
const lastLine = (text) => text.trim().split('\n').filter((l) => l.trim() !== '').pop() ?? '';
const REFUSED = new RegExp(`^${NAME}: refused: \\S`, 'm');

const DATA = [PUBLIC, REFERENCE, PRIVATE, PIN];
const snapshot = (tree) => Object.fromEntries(DATA.map((f) => [f, readFileSync(join(tree, f), 'utf8')]));
function assertNothingWritten(before, tree, what) {
  for (const f of DATA) assert.equal(readFileSync(join(tree, f), 'utf8'), before[f], `${what}: ${f} is unchanged`);
}

// ── the fixture's witness: the stub answers what a correct record reads ───────────────────────────────────────────
async function rpcCall(url, method, params) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(`fixture: ${method}: ${j.error.message}`);
  return j.result;
}
const readWord = async (url, to, getter) => lc('0x' + (await rpcCall(url, 'eth_call', [{ to, data: hashOf(getter).slice(0, 10) }, 'latest'])).slice(26));

/** owner() of an adapter and its delegate on the endpoint, read through the stub. */
async function holdersOf(url, adapter) {
  const d = await rpcCall(url, 'eth_call', [{ to: R.EP, data: IFACE.endpoint.encodeFunctionData('delegates', [adapter]) }, 'latest']);
  return { owner: await readWord(url, adapter, 'owner()'), delegate: lc('0x' + d.slice(26)) };
}
async function witnessHolders(urls, want) {
  for (const [id, side, oldA, newA] of [[SEP, 'source', OLD.A_S, NEW.SRC_ADAPTER_FX], [ARB, 'destination', OLD.A_D, NEW.RECV_ADAPTER_EUR]]) {
    assert.deepEqual(await holdersOf(urls[id], oldA), { owner: lc(want.old), delegate: lc(want.old) }, `fixture: the old ${side} adapter's holders`);
    const w = want[side];
    assert.deepEqual(await holdersOf(urls[id], newA), { owner: lc(w.owner), delegate: lc(w.delegate) }, `fixture: the new ${side} adapter's holders`);
  }
}

/** Read through the stub as update-tracker-set's step table reads it: each successor has code, its control getters
 *  answer S, its identity getters answer what the table expects, its CREATE transaction is S's at its nonce and its
 *  receipt names it; the new vLEI policies hold the new root. A correct record therefore finds this world consistent,
 *  and a red test is the record's, never the fixture's. */
async function witnessWorld(urls, pin) {
  assert.deepEqual(Object.keys(HOUSE_STEPS).sort(), STEPS.map((s) => s.step).sort(), 'fixture: the ten steps are the house table\'s');
  for (const [step, h] of Object.entries(HOUSE_STEPS)) {
    const s = STEPS.find((x) => x.step === step);
    assert.equal(h.chain, s.chain, `fixture: ${step} chain`);
    assert.equal(h.name, s.name, `fixture: ${step} name`);
    const url = urls[s.chain], a = NEW[s.name];
    assert.notEqual(await rpcCall(url, 'eth_getCode', [a, 'latest']), '0x', `fixture: code at ${s.name}`);
    for (const g of h.control) assert.equal(await readWord(url, a, g), lc(S), `fixture: ${s.name}.${g} is S`);
    for (const [g, ...sources] of h.identity) {
      const v = await readWord(url, a, g);
      for (const src of sources) {
        const want = src.model ? await readWord(url, OLD[s.old], src.model)
          : src.pinned ? lc(pin.predecessor[s.chain][src.pinned]) : lc(NEW[src.successor[1]]);
        assert.equal(v, want, `fixture: ${s.name}.${g} answers what the house table expects`);
      }
    }
    const tx = await rpcCall(url, 'eth_getTransactionByHash', [TX(s.step)]);
    assert.equal(lc(tx.from), lc(S), `fixture: ${s.step} is S's`);
    assert.equal(Number(BigInt(tx.nonce)), s.nonce, `fixture: ${s.step} nonce`);
    assert.equal(Number(BigInt(tx.blockNumber)), s.block, `fixture: ${s.step} block`);
    const rc = await rpcCall(url, 'eth_getTransactionReceipt', [TX(s.step)]);
    assert.equal(lc(rc.contractAddress), lc(NEW[s.name]), `fixture: ${s.step} created ${s.name}`);
    assert.equal(await rpcCall(url, 'eth_getCode', [a, '0x' + (s.block - 1).toString(16)]), '0x', `fixture: no code at ${s.name} before its block`);
  }
  for (const [id, policy, subject] of [[SEP, NEW.VLEI_POLICY_SRC, NEW.WRAP_SRC], [ARB, NEW.VLEI_POLICY_DST, NEW.WRAP_SGD]]) {
    const out = await rpcCall(urls[id], 'eth_call', [{ to: policy, data: IFACE.vlei.encodeFunctionData('configOf', [subject]) }, 'latest']);
    assert.equal(lc(IFACE.vlei.decodeFunctionResult('configOf', out)[0].rootAid), NEW_ROOT, 'fixture: the new vLEI policies hold the new root');
  }
}

async function withWorld(opts, fn) {
  const world = makeWorld(opts);
  if (opts.mutateWorld) opts.mutateWorld(world);
  const chains = await startChains(world);
  let tree;
  try {
    tree = makeTree(opts);
    if (opts.witness) await opts.witness(chains.urls);
    else if (!opts.mutateWorld && !opts.pin) await witnessWorld(chains.urls, readJson(tree, PIN));
    for (const id of [SEP, ARB]) world.chains[id].calls.length = 0;
    await fn({ world, urls: chains.urls, tree });
  } finally {
    await chains.close();
    if (tree) rmSync(tree, { recursive: true, force: true });
  }
}

/** The successor recorded for a step: contracts.<side>.<key> or <side>.contracts.<key>, an address or { address }; the
 *  key is the public tracker's (source.contracts.BeneficiaryGate for the mirror gate), as the lead ruled. */
function recordedAt(gen, s) {
  const side = SIDE[s.chain];
  const v = gen?.contracts?.[side]?.[s.pubKey] ?? gen?.[side]?.contracts?.[s.pubKey];
  return typeof v === 'string' ? v : v?.address;
}
const contractsOf = (gen) => ({ a: gen?.contracts, b: gen?.source?.contracts, c: gen?.destination?.contracts });
const ADDRESS_IN_TEXT = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g;
const VALUE_IN_TEXT = /0x(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{40})(?![0-9a-fA-F])/g;
const valuesOf = (text) => new Set((text.match(VALUE_IN_TEXT) ?? []).map(lc));
// Addresses compared case-insensitively, everything else as is.
const norm = (v) => JSON.parse(JSON.stringify(v ?? null), (k, x) => (isAddr(x) ? lc(x) : x));
// The fields of a wiring.<side> block that scripts/demo/wiring-check.mjs reads (each `p.<field>` of its loop) and that
// the new generation's block copies, listed by reading it; the guard assertWiringReader() below says when the reader
// changes.
const WIRING_READ = ['chainId', 'eid', 'adapter', 'remoteEid', 'remoteAdapter', 'sendLibrary', 'receiveLibrary', 'confirmations',
  'requiredDVNs', 'requiredDVNNames', 'optionalDVNs', 'maxMessageSize', 'executor', 'composers', 'composersFromBlock', 'enforcedOptions'];
// The fields wiring-check reads that are never copied into the new generation (explicit exceptions). Owner batch 19
// (2026-12-12): receiveOptionalDVNCount is the receive side's optional DVN count of a LIVE block whose receive side
// inherits LayerZero's default (0); absent, it means 255. The new pair writes 255 on both sides, so its block never
// carries it.
const WIRING_READ_NOT_COPIED = ['receiveOptionalDVNCount'];
/** The wiring block of the new generation, as the contract defines it from the current block (input) and M: the
 *  copied fields only (a field about the live pair, such as a dated note or receiveOptionalDVNCount, stays there). */
function expectedWiring(pub) {
  const mapped = {
    source: { adapter: NEW.SRC_ADAPTER_FX, remoteAdapter: NEW.RECV_ADAPTER_EUR, composers: [NEW.RETURN_RECEIVER], composersFromBlock: ADAPTER_CREATED.source },
    destination: { adapter: NEW.RECV_ADAPTER_EUR, remoteAdapter: NEW.SRC_ADAPTER_FX, composers: [NEW.COMPOSER_ARBITRUM_FX], composersFromBlock: ADAPTER_CREATED.destination },
  };
  const out = {};
  for (const side of ['source', 'destination']) {
    const copied = Object.fromEntries(Object.entries(pub.wiring[side]).filter(([k]) => WIRING_READ.includes(k)));
    out[side] = { ...copied, ...mapped[side] };
  }
  return out;
}

// ══ record-generation ═══════════════════════════════════════════════════════════════════════════════════════════

test('record-generation: without --execute it prints the ten successors and writes nothing', async () => {
  await withWorld({}, async ({ urls, tree }) => {
    const before = snapshot(tree);
    const r = await record(tree, urls);
    assert.equal(r.status, 0, `exit 0 on a dry run: ${r.out}`);
    assert.match(lastLine(r.stdout), new RegExp(`^${NAME}:`), `the last line is the verdict: ${r.out}`);
    for (const s of STEPS) assert.ok(lc(r.out).includes(lc(NEW[s.name])), `the dry run names the successor ${s.name} ${NEW[s.name]}: ${r.out}`);
    assertNothingWritten(before, tree, 'without --execute');
    assert.ok(!r.out.includes(SECRET), 'an endpoint is named by its host only');
  });
});

test('record-generation --execute: the ten target addresses of corridor-reference are the successors; nothing else moves', async () => {
  await withWorld({}, async ({ urls, tree }) => {
    const before = snapshot(tree);
    const refBefore = JSON.parse(before[REFERENCE]);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    assert.match(lastLine(r.stdout), new RegExp(`^${NAME}:`), `the last line is the verdict: ${r.out}`);
    const ref = readJson(tree, REFERENCE);
    assert.equal(ref.entries.length, refBefore.entries.length, 'no entry added or removed');
    ref.entries.forEach((e, i) => {
      const b = refBefore.entries[i];
      if (b.kind !== 'target') { assert.deepEqual(e, b, `entry ${i} (${b.kind} ${b.chain} ${b.name}) is unchanged`); return; }
      const s = STEPS.find((x) => x.chain === b.chain && x.key === b.name);
      assert.ok(s, `fixture: the target ${b.chain} ${b.name} is one of the ten`);
      assert.ok(isAddr(e.address), `target ${b.chain} ${b.name}: an address, not ${e.address}`);
      assert.equal(lc(e.address), lc(NEW[s.name]), `target ${b.chain} ${b.name} is the successor ${s.name}`);
      const { address: a1, ...restAfter } = e;
      const { address: a0, ...restBefore } = b;
      assert.deepEqual(restAfter, restBefore, `target ${b.chain} ${b.name}: only the address is filled`);
    });
    assert.equal(readFileSync(join(tree, PIN), 'utf8'), before[PIN], 'the pin is never written');
    assert.equal(readFileSync(join(tree, PRIVATE), 'utf8'), before[PRIVATE], 'the private tracker is never written');
    for (const f of [REFERENCE, PUBLIC]) assert.ok(!readFileSync(join(tree, f), 'utf8').includes(SECRET), `${f} carries no endpoint URL`);
  });
});

test('record-generation --execute: the top level stays on the live generation; generations.neutral_tag carries date, source_commit, the new root, the ten successors and their transactions', async () => {
  await withWorld({}, async ({ urls, tree }) => {
    const before = readJson(tree, PUBLIC);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    const { generations, ...top } = readJson(tree, PUBLIC);
    assert.deepEqual(top, before, 'every top-level key is unchanged: the contract step is U2.9');
    assert.deepEqual(Object.keys(generations ?? {}), ['neutral_tag'], 'one generation recorded, under neutral_tag');
    const gen = generations.neutral_tag;
    assert.match(String(gen.date), /^\d{4}-\d{2}-\d{2}/, `a date: ${gen.date}`);
    assert.equal(gen.source_commit, SOURCE_COMMIT, 'the source commit is the pin\'s');
    const text = lc(JSON.stringify(gen));
    assert.ok(text.includes(NEW_ROOT), `the new root's keccak256 ${NEW_ROOT} is recorded`);
    for (const s of STEPS) {
      assert.equal(lc(recordedAt(gen, s)), lc(NEW[s.name]), `contracts ${SIDE[s.chain]}.${s.pubKey} is the successor ${s.name}`);
      assert.ok(text.includes(lc(TX(s.step))), `the CREATE transaction of ${s.step} is recorded`);
    }
    assert.ok(!text.includes(lc(R.SAFE)), 'in this world S holds the new adapters: the record does not say the Safe does');
  });
});

test('record-generation --execute: the wiring block is the current one mapped through M, composersFromBlock the new adapters\' creation, never re-read from the chain', async () => {
  // the chain drifted: its executor config of the new source adapter says 9999 bytes; the record carries the tracker's
  await withWorld({ drift: true }, async ({ urls, tree }) => {
    const pub = readJson(tree, PUBLIC);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    const wiring = readJson(tree, PUBLIC).generations?.neutral_tag?.wiring;
    assert.ok(wiring && wiring.source && wiring.destination, 'generations.neutral_tag.wiring has a source and a destination');
    const want = expectedWiring(pub);
    for (const side of ['source', 'destination']) {
      for (const k of Object.keys(want[side])) assert.deepEqual(norm(wiring[side][k]), norm(want[side][k]), `wiring.${side}.${k}`);
    }
    assert.equal(wiring.source.maxMessageSize, 10000, 'the tracker\'s value, not the drifted chain\'s 9999');
    assert.equal(wiring.source.composersFromBlock, 12_100_020, 'the new source adapter\'s creation block');
    assert.equal(wiring.destination.composersFromBlock, 330_000_030, 'the new destination adapter\'s creation block');
  });
});

test('record-generation --execute: nothing lost; every address and hash of both data files stays, and check-traceur rule 8 passes on the recorded tree', async () => {
  await withWorld({}, async ({ urls, tree }) => {
    const before = snapshot(tree);
    const g0 = spawnSync(process.execPath, [GUARD, tree], { cwd: tree, encoding: 'utf8' });
    assert.equal(g0.status, 0, `fixture: check-traceur passes on the tree before the record: ${g0.stdout}${g0.stderr}`);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    for (const f of [PUBLIC, REFERENCE]) {
      const after = valuesOf(readFileSync(join(tree, f), 'utf8'));
      const lost = [...valuesOf(before[f])].filter((v) => !after.has(v));
      assert.deepEqual(lost, [], `${f}: values of the file before the record are lost`);
    }
    const g = spawnSync(process.execPath, [GUARD, tree], { cwd: tree, encoding: 'utf8' });
    const out = `${g.stdout}${g.stderr}`;
    assert.equal(g.status, 0, `check-traceur on the recorded tree: ${out}`);
    assert.match(out, /3 of 3 files compared/, `rule 8 compared the two trackers and the pin: ${out}`);
    // witness: the guard says no in this tree (an address the public tracker holds once, removed)
    const j = readJson(tree, PUBLIC);
    const gone = j.destination.contracts.ERC20TransferExtractor;
    delete j.destination.contracts.ERC20TransferExtractor;
    writeJson(tree, PUBLIC, j);
    assert.ok(!lc(readFileSync(join(tree, PUBLIC), 'utf8')).includes(lc(gone)), 'fixture: the witness address appeared once');
    assert.equal(spawnSync(process.execPath, [GUARD, tree], { cwd: tree, encoding: 'utf8' }).status, 1, 'witness: a removed address is refused');
  });
});

test('record-generation --execute: the record names only the successors, never a reused contract; check-traceur\'s TestSeal fixture still finds each TestSeal once', async () => {
  await withWorld({}, async ({ urls, tree }) => {
    const before = readJson(tree, PUBLIC);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    const after = readJson(tree, PUBLIC);
    const gen = after.generations?.neutral_tag;
    assert.ok(gen, 'generations.neutral_tag is written');
    // the contracts it lists are the ten successors (a replaced predecessor may be cited beside its successor)
    const replaced = new Set(STEPS.map((s) => lc(OLD[s.old])));
    const listed = new Set((JSON.stringify(contractsOf(gen)).match(ADDRESS_IN_TEXT) ?? []).map(lc).filter((a) => !replaced.has(a)));
    assert.deepEqual([...listed].sort(), STEPS.map((s) => lc(NEW[s.name])).sort(), 'the contracts of the generation are the ten successors, and only them');
    // no reused contract anywhere in the generation's block
    const reused = [before.source.contracts, before.destination.contracts, before.zk.source, before.zk.destination]
      .flatMap((o) => Object.values(o)).filter(isAddr).map(lc).filter((a) => !replaced.has(a));
    assert.ok(reused.includes(lc(R.SEAL_D)) && reused.includes(lc(R.SEAL_S)), 'fixture: the two TestSeals are reused contracts');
    const text = lc(JSON.stringify(gen));
    for (const a of reused) assert.ok(!text.includes(a), `generations.neutral_tag names the reused contract ${a}`);
    // check-traceur's rule-8 fixture: remove each TestSeal once from the public tracker; it is then absent from the file
    for (const side of ['source', 'destination']) {
      const j = structuredClone(after);
      const seal = j[side].contracts.TestSeal;
      assert.ok(isAddr(seal), `fixture: ${side}.contracts.TestSeal`);
      delete j[side].contracts.TestSeal;
      assert.ok(!lc(JSON.stringify(j)).includes(lc(seal)), `the reused ${side} TestSeal ${seal} appears once in ${PUBLIC} after the record`);
    }
  });
});

// ── refusals: exit 2, "record-generation: refused: <reason>", nothing written ───────────────────────────────────

async function refused(opts, label, named) {
  await withWorld(opts, async ({ urls, tree }) => {
    const before = snapshot(tree);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 2, `${label}: exit 2: ${r.out}`);
    assert.match(r.out, REFUSED, `${label}: "${NAME}: refused: <reason>": ${r.out}`);
    if (named) assert.ok(named.some((n) => lc(r.out).includes(lc(n))), `${label}: the refusal names ${named.join(' or ')}: ${r.out}`);
    assert.ok(!r.out.includes(SECRET), `${label}: an endpoint is named by its host only`);
    assertNothingWritten(before, tree, label);
  });
}

test('record-generation refuses a pin with a successor still null (the generation is not complete)', async () => {
  await refused({ pin: (p) => { p.successor[ARB].VLEI_POLICY_DST = null; } }, 'a null successor', ['VLEI_POLICY_DST']);
});

test('record-generation refuses a pin whose source_commit is null (seal-source never ran)', async () => {
  await refused({ pin: (p) => { p.source_commit = null; } }, 'no source_commit', ['source_commit']);
});

test('record-generation refuses a successor with no code on chain, and names it', async () => {
  await refused({
    mutateWorld: (w) => { w.chains[SEP].contracts.delete(lc(NEW.RETURN_RECEIVER)); },
    witness: async (urls) => assert.equal(await rpcCall(urls[SEP], 'eth_getCode', [NEW.RETURN_RECEIVER, 'latest']), '0x', 'fixture: no code'),
  }, 'no code', ['RETURN_RECEIVER', NEW.RETURN_RECEIVER]);
});

test('record-generation refuses a successor whose control getter is not the signer S, and names it', async () => {
  await refused({
    mutateWorld: (w) => { st(w, ARB, NEW.WRAP_SGD).owner = STRANGER; },
    witness: async (urls) => assert.equal(await readWord(urls[ARB], NEW.WRAP_SGD, 'owner()'), lc(STRANGER), 'fixture: a stranger owns it'),
  }, 'owner() is a stranger', ['WRAP_SGD', 'wSGDX_delivery_PolicyWrapper', NEW.WRAP_SGD]);
});

test('record-generation refuses a successor whose identity getter is wrong (the new adapter wraps the old wrapper), and names it', async () => {
  await refused({
    mutateWorld: (w) => { st(w, SEP, NEW.SRC_ADAPTER_FX).wrapper = lc(OLD.W_S); },
    witness: async (urls) => assert.equal(await readWord(urls[SEP], NEW.SRC_ADAPTER_FX, 'policyWrapper()'), lc(OLD.W_S), 'fixture: the old wrapper'),
  }, 'policyWrapper() is the predecessor', ['SRC_ADAPTER_FX', NEW.SRC_ADAPTER_FX]);
});

test('record-generation refuses an RPC that serves another chain, and names its host only', async () => {
  await refused({
    mutateWorld: (w) => { w.chains[ARB].opts.chainId = 1; },
    witness: async (urls) => assert.equal(await rpcCall(urls[ARB], 'eth_chainId', []), '0x1', 'fixture: chain 1'),
  }, 'chain id 1 behind PC_RPC_421614', ['421614']);
});

// ── the lead's rulings on Q2 (the handover), the second run and the vLEI root ──────────────────────────────────────

test('record-generation --execute accepts the two new adapters handed to the holder of the old ones, read on chain, and states it', async () => {
  // the test Safe of the trackers, then another multisig: the holder is read from the old adapters, never a literal
  for (const holder of [R.SAFE, SAFE_ALT]) {
    const both = { owner: holder, delegate: holder };
    await withWorld({
      mutateWorld: (w) => { oldAdaptersHeldBy(w, holder); handOver(w, { source: both, destination: both }); },
      witness: (urls) => witnessHolders(urls, { old: holder, source: both, destination: both }),
    }, async ({ urls, tree }) => {
      const r = await record(tree, urls, ['--execute']);
      assert.equal(r.status, 0, `adapters held by ${holder}: exit 0: ${r.out}`);
      const gen = readJson(tree, PUBLIC).generations?.neutral_tag;
      assert.ok(gen, 'generations.neutral_tag is written');
      for (const s of STEPS) assert.equal(lc(recordedAt(gen, s)), lc(NEW[s.name]), `contracts ${SIDE[s.chain]}.${s.pubKey}`);
      const text = lc(JSON.stringify(gen));
      assert.ok(text.includes(lc(holder)), `the record states that ${holder} holds the new adapters`);
      for (const other of [R.SAFE, SAFE_ALT].filter((x) => x !== holder)) assert.ok(!text.includes(lc(other)), `the record does not name ${other}, which holds nothing`);
      assert.equal(lc(readJson(tree, REFERENCE).entries.find((e) => e.kind === 'target' && e.chain === SEP && e.name === 'SRC_ADAPTER_FX').address),
        lc(NEW.SRC_ADAPTER_FX), 'the reference target is filled');
    });
  }
});

test('record-generation refuses a new adapter owned and delegated to a stranger, and names it', async () => {
  const stranger = { owner: STRANGER, delegate: STRANGER };
  await refused({
    mutateWorld: (w) => handOver(w, { destination: stranger }),
    witness: (urls) => witnessHolders(urls, { old: R.SAFE, source: { owner: S, delegate: S }, destination: stranger }),
  }, 'a stranger holds the new destination adapter', ['RECV_ADAPTER_EUR', NEW.RECV_ADAPTER_EUR]);
});

test('record-generation refuses a new adapter owned by the Safe whose endpoint delegate is a stranger, and names it', async () => {
  const split = { owner: R.SAFE, delegate: STRANGER };
  await refused({
    mutateWorld: (w) => handOver(w, { source: split }),
    witness: (urls) => witnessHolders(urls, { old: R.SAFE, source: split, destination: { owner: S, delegate: S } }),
  }, 'the delegate of the new source adapter is a stranger', ['SRC_ADAPTER_FX', NEW.SRC_ADAPTER_FX]);
});

test('record-generation refuses the Safe as owner of a contract that is not an adapter (the return receiver), and names it', async () => {
  await refused({
    mutateWorld: (w) => { st(w, SEP, NEW.RETURN_RECEIVER).owner = lc(R.SAFE); },
    witness: async (urls) => assert.equal(await readWord(urls[SEP], NEW.RETURN_RECEIVER, 'owner()'), lc(R.SAFE), 'fixture: the Safe owns it'),
  }, 'the Safe owns the new return receiver', ['RETURN_RECEIVER', NEW.RETURN_RECEIVER]);
});

test('record-generation refuses a second --execute once generations.neutral_tag exists, and writes nothing', async () => {
  await withWorld({}, async ({ urls, tree }) => {
    const first = await record(tree, urls, ['--execute']);
    assert.equal(first.status, 0, `the first record: ${first.out}`);
    assert.ok(readJson(tree, PUBLIC).generations?.neutral_tag, 'fixture: the first record wrote generations.neutral_tag');
    const before = snapshot(tree);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 2, `the second --execute: exit 2: ${r.out}`);
    assert.match(r.out, REFUSED, `"${NAME}: refused: <reason>": ${r.out}`);
    assert.ok(r.out.includes('generations.neutral_tag'), `the refusal names generations.neutral_tag: ${r.out}`);
    assertNothingWritten(before, tree, 'the second --execute');
  });
});

test('record-generation refuses a new vLEI policy whose on-chain root is not keccak256 of the configured AID, and names it', async () => {
  await refused({
    mutateWorld: (w) => { st(w, ARB, NEW.VLEI_POLICY_DST).cfg[lc(NEW.WRAP_SGD)][4] = OLD_ROOT; },
    witness: async (urls) => {
      const out = await rpcCall(urls[ARB], 'eth_call', [{ to: NEW.VLEI_POLICY_DST, data: IFACE.vlei.encodeFunctionData('configOf', [NEW.WRAP_SGD]) }, 'latest']);
      assert.equal(lc(IFACE.vlei.decodeFunctionResult('configOf', out)[0].rootAid), OLD_ROOT, 'fixture: the destination policy holds the old root');
    },
  }, 'the new destination vLEI policy holds the old root', ['VLEI_POLICY_DST', NEW.VLEI_POLICY_DST]);
});

// ══ round 2: the labels resolve to the new generation ═══════════════════════════════════════════════════════════

// corridor-fx-e2e.mjs resolves a label with its at() helper, which it does not export: a dotted path read from the ROOT
// of the public tracker. Its rule is restated here; the guard says when the e2e's rule changes (R3 migrates it).
const E2E = join(ROOT, 'scripts', 'demo', 'corridor-fx-e2e.mjs');
const E2E_AT = 'const at = (path) => path.split(\'.\').reduce((o, k) => (o == null ? o : o[k]), tracker);';
const resolveLabel = (tracker, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), tracker);
const addressIn = (v) => (typeof v === 'string' ? v : v?.address);
function assertE2eRule() {
  const squeeze = (s) => s.replace(/\s+/g, '');
  assert.ok(squeeze(readFileSync(E2E, 'utf8')).includes(squeeze(E2E_AT)),
    `fixture: scripts/demo/corridor-fx-e2e.mjs still resolves a label with ${E2E_AT}; if its rule changed, restate it here`);
}
/** The top level's addresses, by their path (source and destination first), to say which live contract a label reaches. */
function liveAddresses(tracker) {
  const out = new Map();
  const walk = (v, path) => {
    if (isAddr(v)) { if (!out.has(lc(v))) out.set(lc(v), path); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
  };
  const { generations, ...top } = tracker;
  walk(top.source, 'source');
  walk(top.destination, 'destination');
  walk(top, '');
  return out;
}

test('record-generation --execute: every label of the record, resolved from the tracker\'s root as corridor-fx-e2e.mjs resolves it, is the successor, never a live contract', async (t) => {
  assertE2eRule();
  await withWorld({}, async ({ urls, tree }) => {
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    const tracker = readJson(tree, PUBLIC);
    const gen = tracker.generations?.neutral_tag;
    assert.ok(gen, 'generations.neutral_tag is written');
    const live = liveAddresses(tracker);
    // what a label reaches: an address in lower case, followed by the live path when it is a live contract
    const reach = (label) => {
      const v = addressIn(resolveLabel(tracker, label));
      const a = isAddr(v) ? lc(v) : String(v);
      return live.has(a) ? `${a} (the LIVE ${live.get(a)})` : a;
    };
    const step = (name) => STEPS.find((s) => s.name === name);
    const isSuccessor = (label, s, what) => {
      assert.equal(typeof label, 'string', `${what}: a label (a dotted path), not ${JSON.stringify(label)}`);
      assert.equal(lc(addressIn(resolveLabel(tracker, label))), lc(NEW[s.name]),
        `${what} = "${label}" resolves to ${reach(label)}, not the successor ${s.name} ${NEW[s.name]}`);
    };

    await t.test('control.<side>.adapter resolves to the new adapter', () => {
      isSuccessor(gen.control?.source?.adapter, step('SRC_ADAPTER_FX'), 'control.source.adapter');
      isSuccessor(gen.control?.destination?.adapter, step('RECV_ADAPTER_EUR'), 'control.destination.adapter');
    });
    await t.test('vlei.<side>.policy resolves to the new vLEI policy', () => {
      isSuccessor(gen.vlei?.source?.policy, step('VLEI_POLICY_SRC'), 'vlei.source.policy');
      isSuccessor(gen.vlei?.destination?.policy, step('VLEI_POLICY_DST'), 'vlei.destination.policy');
    });
    await t.test('vlei.<side>.enabled_on resolves to the new wrapper the new policy is enabled on', () => {
      // in this world each new policy is enabled on one new wrapper only (makeWorld: vlei(...) of the new generation)
      for (const [side, name] of [['source', 'WRAP_SRC'], ['destination', 'WRAP_SGD']]) {
        const list = gen.vlei?.[side]?.enabled_on;
        assert.ok(Array.isArray(list) && list.length === 1, `vlei.${side}.enabled_on is a list of one label: ${JSON.stringify(list)}`);
        isSuccessor(list[0], step(name), `vlei.${side}.enabled_on[0]`);
      }
    });
    await t.test('each key of replaces resolves to the successor that replaces its value', () => {
      const got = Object.entries(gen.replaces ?? {}).map(([label, pred]) => `${reach(label)} replaces ${lc(pred)}`).sort();
      const want = STEPS.map((s) => `${lc(NEW[s.name])} replaces ${lc(OLD[s.old])}`).sort();
      assert.deepEqual(got, want, `the keys of replaces resolve to the successors: ${JSON.stringify(gen.replaces)}`);
    });
    await t.test('txs[].creates resolves to the successor the transaction created', () => {
      const got = Object.fromEntries((gen.txs ?? []).filter((x) => x?.creates !== undefined).map((x) => [lc(x.tx), reach(x.creates)]));
      const want = Object.fromEntries(STEPS.map((s) => [lc(TX(s.step)), lc(NEW[s.name])]));
      assert.deepEqual(got, want, 'each CREATE transaction\'s creates label resolves to its successor');
    });
    await t.test('any other label of the block resolves to one of the ten successors', () => {
      const roots = new Set(Object.keys(tracker));
      const labels = Object.keys(gen.replaces ?? {}).map((k) => ['a key of replaces', k]);
      const walk = (v, path) => {
        if (typeof v === 'string') { if (/^[A-Za-z_]\w*(\.\w+)+$/.test(v) && roots.has(v.split('.')[0])) labels.push([path, v]); return; }
        if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
      };
      walk(gen, 'generations.neutral_tag');
      const successors = new Set(STEPS.map((s) => lc(NEW[s.name])));
      const wrong = labels.filter(([, l]) => !successors.has(lc(addressIn(resolveLabel(tracker, l))))).map(([p, l]) => `${p} = "${l}" -> ${reach(l)}`);
      assert.deepEqual(wrong, [], 'every label resolves to a successor');
    });
  });
});

// ══ round 2: the fail-closed checks round 1 left untested ═══════════════════════════════════════════════════════

/** Changes a JSON file of the tree; returns the undo, which restores its exact text. */
function editJson(tree, f, fn) {
  const text = readFileSync(join(tree, f), 'utf8');
  const j = JSON.parse(text);
  fn(j);
  writeFileSync(join(tree, f), JSON.stringify(j, null, 2) + '\n');
  return () => writeFileSync(join(tree, f), text);
}
/** Sets fields of an object of the stub world; returns the undo. */
function setFields(obj, fields) {
  const had = Object.fromEntries(Object.keys(fields).map((k) => [k, Object.hasOwn(obj, k)]));
  const old = Object.fromEntries(Object.keys(fields).map((k) => [k, obj[k]]));
  Object.assign(obj, fields);
  return () => { for (const k of Object.keys(fields)) { if (had[k]) obj[k] = old[k]; else delete obj[k]; } };
}
const entryOf = (priv, step) => {
  const found = priv.generations.filter((g) => g.generation === 'neutral-tag' && g.step === step);
  assert.equal(found.length, 1, `fixture: one entry of step ${step} in the private tracker`);
  return found[0];
};
const txOn = (world, step) => {
  const s = STEPS.find((x) => x.step === step);
  return world.chains[s.chain].txs.get(lc(TX(step)));
};
const txByHash = (urls, step) => rpcCall(urls[STEPS.find((x) => x.step === step).chain], 'eth_getTransactionByHash', [TX(step)]);

/** In one world and one tree: each case changes the chain or a data file; --execute is then refused (exit 2, the
 *  refusal names one of c.named and, when given, every one of c.all) and writes nothing, and the case is undone. The accepted control beside them: the
 *  same world and tree with every case undone (and control.apply, a near miss, when given) are accepted and recorded. */
async function refusalsBesideAControl(cases, control = {}) {
  await withWorld({}, async ({ world, urls, tree }) => {
    const pristine = snapshot(tree);
    for (const c of cases) {
      const undo = c.apply({ world, tree });
      if (c.witness) await c.witness(urls);
      const before = snapshot(tree);
      const r = await record(tree, urls, ['--execute']);
      assert.equal(r.status, 2, `${c.label}: exit 2: ${r.out}`);
      assert.match(r.out, REFUSED, `${c.label}: "${NAME}: refused: <reason>": ${r.out}`);
      assert.ok(c.named.some((n) => lc(r.out).includes(lc(n))), `${c.label}: the refusal names ${c.named.join(' or ')}: ${r.out}`);
      for (const n of c.all ?? []) assert.ok(lc(r.out).includes(lc(n)), `${c.label}: the refusal names ${n}: ${r.out}`);
      // R2b-2j: c.absent, what the run must not print
      for (const n of c.absent ?? []) assert.ok(!lc(r.out).includes(lc(n)), `${c.label}: the run prints ${n}: ${r.out}`);
      assert.ok(!r.out.includes(SECRET), `${c.label}: an endpoint is named by its host only`);
      assertNothingWritten(before, tree, c.label);
      undo();
    }
    assert.deepEqual(snapshot(tree), pristine, 'fixture: every case is undone');
    const what = control.label ?? 'every case undone';
    if (control.apply) control.apply({ world, tree });
    if (control.witness) await control.witness(urls);
    const ok = await record(tree, urls, ['--execute']);
    assert.equal(ok.status, 0, `the accepted control (${what}): exit 0: ${ok.out}`);
    const gen = readJson(tree, PUBLIC).generations?.neutral_tag;
    assert.ok(gen, `the accepted control (${what}) writes generations.neutral_tag`);
    for (const s of STEPS) assert.equal(lc(recordedAt(gen, s)), lc(NEW[s.name]), `the accepted control (${what}) records ${s.name}`);
  });
}

test('record-generation refuses a successor\'s transaction the chain does not confirm (unknown, pending, another sender, nonce or block), writes nothing, and accepts the confirmed control', async () => {
  await refusalsBesideAControl([
    {
      label: 'the CREATE of dest-composer is unknown to the chain',
      apply: ({ world }) => { const ch = world.chains[ARB]; const k = lc(TX('dest-composer')); const t = ch.txs.get(k); ch.txs.delete(k); return () => ch.txs.set(k, t); },
      witness: async (urls) => assert.equal(await txByHash(urls, 'dest-composer'), null, 'fixture: unknown'),
      named: ['dest-composer', TX('dest-composer'), 'COMPOSER_ARBITRUM_FX'],
    },
    {
      label: 'the CREATE of dest-vlei-deploy is pending, in no block',
      apply: ({ world }) => setFields(txOn(world, 'dest-vlei-deploy'), { pending: true }),
      witness: async (urls) => assert.equal((await txByHash(urls, 'dest-vlei-deploy')).blockNumber, null, 'fixture: pending'),
      named: ['dest-vlei-deploy', TX('dest-vlei-deploy'), 'VLEI_POLICY_DST'],
    },
    {
      label: 'the CREATE of src-mirror-gate was sent by a stranger',
      apply: ({ world }) => setFields(txOn(world, 'src-mirror-gate'), { from: STRANGER }),
      witness: async (urls) => assert.equal(lc((await txByHash(urls, 'src-mirror-gate')).from), lc(STRANGER), 'fixture: a stranger'),
      named: ['src-mirror-gate', TX('src-mirror-gate'), 'BENEFICIARY_GATE', 'BeneficiaryGate'],
    },
    {
      label: 'the CREATE of src-receiver has another nonce on chain (204, the tracker says 203)',
      apply: ({ world }) => setFields(txOn(world, 'src-receiver'), { nonce: 204 }),
      witness: async (urls) => assert.equal((await txByHash(urls, 'src-receiver')).nonce, '0xcc', 'fixture: nonce 204'),
      named: ['src-receiver', TX('src-receiver'), 'RETURN_RECEIVER'],
    },
    {
      label: 'the CREATE of dest-wrap-sgd is in another block on chain (330000011, the tracker says 330000010)',
      apply: ({ world }) => setFields(txOn(world, 'dest-wrap-sgd'), { block: 330_000_011 }),
      witness: async (urls) => assert.equal(Number(BigInt((await txByHash(urls, 'dest-wrap-sgd')).blockNumber)), 330_000_011, 'fixture: another block'),
      named: ['dest-wrap-sgd', TX('dest-wrap-sgd'), 'WRAP_SGD'],
    },
  ]);
});

test('record-generation refuses when the signer S does not own a reused policy manager, writes nothing, and accepts the control where S owns both', async () => {
  await refusalsBesideAControl([
    {
      label: 'a stranger owns the destination policy manager',
      apply: ({ world }) => setFields(st(world, ARB, R.MGR_D), { owner: lc(STRANGER) }),
      witness: async (urls) => assert.equal(await readWord(urls[ARB], R.MGR_D, 'owner()'), lc(STRANGER), 'fixture: a stranger'),
      named: ['MANAGER_DST', R.MGR_D],
    },
    {
      label: 'the test Safe owns the source policy manager',
      apply: ({ world }) => setFields(st(world, SEP, R.MGR_S), { owner: lc(R.SAFE) }),
      witness: async (urls) => assert.equal(await readWord(urls[SEP], R.MGR_S, 'owner()'), lc(R.SAFE), 'fixture: the Safe'),
      named: ['MANAGER_SRC', R.MGR_S],
    },
  ]);
});

// A configuration call of step src-wrap at nonce 201, after its CREATE at 200: a step's range may hold several transactions.
const CONFIG_TX = keccak256(toUtf8Bytes('fixture-config-src-wrap'));

test('record-generation refuses a successor with more than one (or no) creating transaction in its entry, writes nothing, and accepts an entry with one CREATE and one configuration call', async () => {
  const src = STEPS.find((s) => s.step === 'src-wrap');
  const dst = STEPS.find((s) => s.step === 'dest-adapter');
  const second = keccak256(toUtf8Bytes('fixture-second-create-src-wrap'));
  // In each case the stub chain answers what the private tracker records, so the refusal comes from the entry itself.
  await refusalsBesideAControl([
    {
      label: 'two transactions of src-wrap at the CREATE nonce 200',
      apply: ({ world, tree }) => {
        world.chains[SEP].txs.set(lc(second), { from: S, nonce: src.nonce, block: src.block + 1 });
        const undo = editJson(tree, PRIVATE, (p) => { entryOf(p, 'src-wrap').txs.push({ tx: lc(second), nonce: src.nonce, block: src.block + 1 }); });
        return () => { undo(); world.chains[SEP].txs.delete(lc(second)); };
      },
      witness: async (urls) => assert.equal(Number(BigInt((await rpcCall(urls[SEP], 'eth_getTransactionByHash', [second])).nonce)), src.nonce, 'fixture: the chain answers the second one at nonce 200'),
      named: ['src-wrap', 'WRAP_SRC', NEW.WRAP_SRC],
    },
    {
      label: 'no transaction of dest-adapter at the nonce that creates the successor (305, the CREATE was 304)',
      apply: ({ world, tree }) => {
        const undoChain = setFields(txOn(world, 'dest-adapter'), { nonce: dst.nonce + 1 });
        const undo = editJson(tree, PRIVATE, (p) => { entryOf(p, 'dest-adapter').txs[0].nonce = dst.nonce + 1; });
        return () => { undo(); undoChain(); };
      },
      witness: async (urls) => {
        assert.equal(Number(BigInt((await txByHash(urls, 'dest-adapter')).nonce)), dst.nonce + 1, 'fixture: the chain answers nonce 305');
        assert.notEqual(lc(getCreateAddress({ from: S, nonce: dst.nonce + 1 })), lc(NEW.RECV_ADAPTER_EUR), 'fixture: nonce 305 does not create the successor');
      },
      named: ['dest-adapter', 'RECV_ADAPTER_EUR', NEW.RECV_ADAPTER_EUR],
    },
  ], {
    label: 'src-wrap holds its CREATE and a configuration call at nonce 201',
    apply: ({ world, tree }) => {
      world.chains[SEP].txs.set(lc(CONFIG_TX), { from: S, nonce: src.nonce + 1, block: src.block + 1 });
      editJson(tree, PRIVATE, (p) => { entryOf(p, 'src-wrap').txs.push({ tx: lc(CONFIG_TX), nonce: src.nonce + 1, block: src.block + 1 }); });
    },
    witness: async (urls) => {
      const tx = await rpcCall(urls[SEP], 'eth_getTransactionByHash', [CONFIG_TX]);
      assert.equal(lc(tx.from), lc(S), 'fixture: the configuration call is S\'s');
      assert.notEqual(lc(getCreateAddress({ from: S, nonce: src.nonce + 1 })), lc(NEW.WRAP_SRC), 'fixture: nonce 201 creates no successor');
    },
  });
});

test('record-generation refuses a public tracker whose top level is no longer the live generation, writes nothing, and accepts the live top level', async () => {
  const gate = STEPS.find((s) => s.name === 'BENEFICIARY_GATE');
  await refusalsBesideAControl([
    {
      label: 'the top-level destination composer is already the successor',
      apply: ({ tree }) => editJson(tree, PUBLIC, (p) => { p.destination.contracts.COMPOSER_ARBITRUM_FX = NEW.COMPOSER_ARBITRUM_FX; }),
      named: ['COMPOSER_ARBITRUM_FX'],
    },
    {
      label: 'the top-level mirror gate (public name BeneficiaryGate) is already the successor',
      apply: ({ tree }) => editJson(tree, PUBLIC, (p) => { p.source.contracts[gate.pubKey] = NEW.BENEFICIARY_GATE; }),
      named: ['BeneficiaryGate'],
    },
    {
      label: 'the top level switched to the new generation (the contract step of U2.9 ran)',
      apply: ({ tree }) => editJson(tree, PUBLIC, (p) => { for (const s of STEPS) p[SIDE[s.chain]].contracts[s.pubKey] = NEW[s.name]; }),
      named: STEPS.map((s) => s.pubKey),
    },
    {
      label: 'the top-level wiring.source.adapter already names the new source adapter',
      apply: ({ tree }) => editJson(tree, PUBLIC, (p) => { p.wiring.source.adapter = NEW.SRC_ADAPTER_FX; }),
      named: ['wiring'],
    },
  ], {
    label: 'the live top-level composer written in lower case',
    apply: ({ tree }) => editJson(tree, PUBLIC, (p) => { p.destination.contracts.COMPOSER_ARBITRUM_FX = lc(OLD.C); }),
  });
});

test('record-generation refuses each inconsistency of the private tracker, one case per refusal, writes nothing, and accepts the consistent control', async () => {
  const priv = (fn) => ({ tree }) => editJson(tree, PRIVATE, fn);
  await refusalsBesideAControl([
    { label: 'no generations list', apply: priv((p) => { delete p.generations; }), named: ['generations'] },
    {
      label: 'no entry of step dest-composer',
      apply: priv((p) => { p.generations = p.generations.filter((g) => !(g.generation === 'neutral-tag' && g.step === 'dest-composer')); }),
      named: ['dest-composer'],
    },
    {
      label: 'two entries of step src-receiver',
      apply: priv((p) => { p.generations.push(structuredClone(entryOf(p, 'src-receiver'))); }),
      named: ['src-receiver'],
    },
    { label: 'the entry of src-wrap is for the other chain', apply: priv((p) => { entryOf(p, 'src-wrap').chainId = ARB; }), named: ['src-wrap'] },
    {
      label: 'the entry of dest-wrap-eur records another successor (the SGD wrapper)',
      apply: priv((p) => { entryOf(p, 'dest-wrap-eur').successor = { 'destination.wEURX_reception_PolicyWrapper': NEW.WRAP_SGD }; }),
      named: ['dest-wrap-eur'],
    },
    {
      label: 'the entry of src-adapter replaced another predecessor (the destination adapter)',
      apply: priv((p) => { entryOf(p, 'src-adapter').replaced = { 'source.SRC_ADAPTER_FX': OLD.A_D }; }),
      named: ['src-adapter'],
    },
    {
      label: 'the entry of dest-vlei-deploy ran from another source commit',
      apply: priv((p) => { entryOf(p, 'dest-vlei-deploy').source_commit = 'fedcba9876543210fedcba9876543210fedcba98'; }),
      named: ['dest-vlei-deploy'],
    },
    {
      label: 'the private tracker\'s destination.COMPOSER_ARBITRUM_FX is still the predecessor',
      apply: priv((p) => { p.destination.contracts.COMPOSER_ARBITRUM_FX = OLD.C; }),
      named: ['COMPOSER_ARBITRUM_FX'],
    },
    { label: 'the entry of src-mirror-gate has no signer', apply: priv((p) => { delete entryOf(p, 'src-mirror-gate').signer; }), named: ['src-mirror-gate'] },
    { label: 'the entry of dest-wrap-sgd records no transaction', apply: priv((p) => { entryOf(p, 'dest-wrap-sgd').txs = []; }), named: ['dest-wrap-sgd'] },
    {
      label: 'a transaction of src-vlei-deploy has no nonce',
      apply: priv((p) => { delete entryOf(p, 'src-vlei-deploy').txs[0].nonce; }),
      named: ['src-vlei-deploy'],
    },
    {
      label: 'the entry of dest-adapter names another signer than the nine others',
      apply: priv((p) => { entryOf(p, 'dest-adapter').signer = STRANGER; }),
      named: ['signers', STRANGER],
    },
  ]);
});

// ══ round 2: the wiring copy and the note ═══════════════════════════════════════════════════════════════════════

// WIRING_READ (the copied fields) and WIRING_READ_NOT_COPIED (the exceptions) are declared beside expectedWiring().
// Owner batch 19 (2026-12-12): wiring-check reads receiveOptionalDVNCount, and that field is an explicit exception, never
// a field to copy. The guard reads wiring-check's `p.<field>` accesses, as it did in round 2.
function assertWiringReader() {
  const read = [...new Set([...readFileSync(WIRING, 'utf8').matchAll(/\bp\.(\w+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(read, [...WIRING_READ, ...WIRING_READ_NOT_COPIED].sort(),
    'wiring-check.mjs reads, of wiring.<side>, the copied fields and the exceptions (receiveOptionalDVNCount, owner batch 19); if it reads another field, list it here as copied or as an exception');
  for (const k of WIRING_READ_NOT_COPIED) assert.ok(!WIRING_READ.includes(k), `fixture: ${k} is an exception, not a field to copy`);
}

test('record-generation --execute: the wiring copy takes only the copied fields; receiveOptionalDVNCount and the dated note of the live block are not carried to the new pair, which wiring-check --generation then reads at 255', async () => {
  assertWiringReader();
  // owner batch 19 (2026-12-12): the LIVE pair's destination block records that its receive side inherits LayerZero's
  // default (receiveOptionalDVNCount 0) with a dated note; both are about the live adapters only. The note's field name
  // here is the test's: what matters is that it is not copied.
  const NOTE = 'Read on chain on 2026-12-12 at Arbitrum Sepolia block 337077884: the live receive side inherits the default optional DVN count 0.';
  await withWorld({}, async ({ urls, tree }) => {
    editJson(tree, PUBLIC, (p) => {
      p.wiring.destination.receiveOptionalDVNCount = 0;
      p.wiring.destination.note = NOTE;
      p.wiring.source.read_on = '2026-12-12';
    });
    const pub = readJson(tree, PUBLIC);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    const wiring = readJson(tree, PUBLIC).generations?.neutral_tag?.wiring;
    assert.ok(wiring?.source && wiring?.destination, 'generations.neutral_tag.wiring has a source and a destination');
    for (const side of ['source', 'destination']) {
      for (const k of WIRING_READ_NOT_COPIED) assert.ok(!Object.hasOwn(wiring[side], k), `generations.neutral_tag.wiring.${side} never carries ${k}: the new pair is 255 by batch 19`);
    }
    const extra = Object.fromEntries(['source', 'destination'].map((side) => [side, Object.keys(wiring[side]).filter((k) => !WIRING_READ.includes(k))]));
    assert.deepEqual(extra, { source: [], destination: [] }, 'the new generation\'s wiring.<side> carries only the copied fields');
    const text = JSON.stringify(wiring);
    assert.ok(!text.includes(NOTE) && !text.includes('337077884'), `the live pair's dated note is not copied into the new pair's wiring: ${text}`);
    // the copied fields are still there, mapped
    const want = expectedWiring(pub);
    for (const side of ['source', 'destination']) {
      for (const k of WIRING_READ) assert.deepEqual(norm(wiring[side][k]), norm(want[side][k]), `wiring.${side}.${k}`);
    }
    // the new pair is read at 255 on both sides: the stub's new adapters hold 255, and the check reports 0 difference
    const w = await wiringCheck(join(tree, PUBLIC), urls, ['--generation', 'neutral_tag']);
    assert.equal(w.status, 0, `wiring-check --generation neutral_tag after the record: ${w.out}`);
    assert.match(lastLine(w.stdout), /^wiring-check: 0 difference/, w.out);
  });
});

// ══ R2b-10, owner batch 19: the receive side's optional DVN count of a live block ════════════════════════════════
//
// Readings of the contract (lead's brief for R2b-10, item 2):
// - A wiring.<side> block may carry receiveOptionalDVNCount; wiring-check expects that optional DVN count on the RECEIVE
//   side's raw ULN config, and 255 when the field is absent. The SEND side is always expected at 255.
// - Measured on 2026-12-12 (cast 1.8.5, read only): the live Sepolia adapter's receive side holds 255 at block 12320970;
//   the live Arbitrum Sepolia adapter's receive side holds 0 at block 337077884 (it inherits LayerZero's default, whose
//   optional DVN count is 0); both send sides hold 255. So the repository's public tracker carries
//   wiring.destination.receiveOptionalDVNCount 0 with a dated note in that block, and nothing (or 255) in wiring.source.
// - The stub below wires the LIVE pair as the chains hold it, which the round-1 world leaves unwired.

/** The live pair wired in the stub: libraries pinned, executor, and each side's raw ULN with the optional counts given
 *  (by default as measured: receive 255 on Sepolia and 0 on Arbitrum Sepolia, send 255 on both). */
function wireLivePair(world, { receive = { [SEP]: 255, [ARB]: 0 }, send = { [SEP]: 255, [ARB]: 255 } } = {}) {
  for (const [id, addr] of [[SEP, OLD.A_S], [ARB, OLD.A_D]]) {
    const ep = st(world, id, R.EP);
    ep.send[lc(addr)] = { lib: lc(WIRE[id].send), isDefault: false };
    ep.recv[lc(addr)] = { lib: lc(WIRE[id].recv), isDefault: false };
    const sl = st(world, id, WIRE[id].send);
    sl.raw[lc(addr)] = [2, 2, send[id], 0, WIRE[id].dvns.map(lc), []];
    sl.exec[lc(addr)] = [10000, lc(WIRE[id].executor)];
    st(world, id, WIRE[id].recv).raw[lc(addr)] = [2, 2, receive[id], 0, WIRE[id].dvns.map(lc), []];
  }
}

/** The live public tracker with neither side carrying receiveOptionalDVNCount, then `edit` applied. */
function liveTracker(dir, name, edit = () => {}) {
  const pub = publicBefore();
  for (const side of ['source', 'destination']) delete pub.wiring[side].receiveOptionalDVNCount;
  edit(pub);
  const f = join(dir, name);
  writeFileSync(f, JSON.stringify(pub, null, 2) + '\n');
  return f;
}

/** The section of wiring-check's output for one chain (from its "== <chain name>" heading to the next). */
function sectionOf(out, chainName) {
  const parts = out.split(/\n(?===\s)/);
  return parts.find((p) => p.startsWith(`== ${chainName}`)) ?? '';
}

/** Runs wiring-check without --generation (the live block) on a stub where the live pair is wired as `counts` says.
 *  The result also carries `calls`, the number of RPC calls the two stub chains received. */
async function checkLive(counts, edit) {
  const world = makeWorld();
  wireLivePair(world, counts);
  const chains = await startChains(world);
  const dir = mkdtempSync(join(tmpdir(), 'r2b10-wiring-'));
  try {
    const r = await wiringCheck(liveTracker(dir, 'fx-corridor.json', edit), chains.urls);
    return { ...r, calls: world.chains[SEP].calls.length + world.chains[ARB].calls.length };
  } finally {
    await chains.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('R2b-10 fixture: the stub wires the live pair as the block pins it; at 255 on every side today\'s reading reports 0 difference', async () => {
  const r = await checkLive({ receive: { [SEP]: 255, [ARB]: 255 } });
  assert.equal(r.status, 0, `fixture: the live pair wired at 255 everywhere is conforming: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 0 difference/, r.out);
});

test('R2b-10 control: a live block without receiveOptionalDVNCount, on a chain whose Arbitrum receive side answers 0, is one difference, on that receive ULN line', async () => {
  const r = await checkLive({ receive: { [SEP]: 255, [ARB]: 0 } });
  assert.equal(r.status, 1, `absent means 255: the receive side's 0 is a difference: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, r.out);
  assert.match(sectionOf(r.stdout, 'Arbitrum Sepolia'), /DIFF\s+receive ULN/, `the difference is the Arbitrum receive ULN line: ${r.out}`);
});

test('R2b-10: wiring-check reads receiveOptionalDVNCount: a live block carrying 0, on a chain whose receive side answers 0, reports 0 difference (on either side)', async () => {
  const dest = await checkLive({ receive: { [SEP]: 255, [ARB]: 0 } }, (p) => { p.wiring.destination.receiveOptionalDVNCount = 0; });
  assert.equal(dest.status, 0, `wiring.destination.receiveOptionalDVNCount 0 and the Arbitrum receive side at 0: ${dest.out}`);
  assert.match(lastLine(dest.stdout), /^wiring-check: 0 difference/, dest.out);
  const src = await checkLive({ receive: { [SEP]: 0, [ARB]: 255 } }, (p) => { p.wiring.source.receiveOptionalDVNCount = 0; });
  assert.equal(src.status, 0, `wiring.source.receiveOptionalDVNCount 0 and the Sepolia receive side at 0: ${src.out}`);
  assert.match(lastLine(src.stdout), /^wiring-check: 0 difference/, src.out);
});

test('R2b-10: receiveOptionalDVNCount 0 is read as exactly 0: a receive side that answers 255 is then one difference, on the receive ULN line', async () => {
  const r = await checkLive({ receive: { [SEP]: 255, [ARB]: 255 } }, (p) => { p.wiring.destination.receiveOptionalDVNCount = 0; });
  assert.equal(r.status, 1, `the block says 0, the chain 255: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, r.out);
  assert.match(sectionOf(r.stdout, 'Arbitrum Sepolia'), /DIFF\s+receive ULN/, `on the Arbitrum receive ULN line: ${r.out}`);
});

test('R2b-10: the send side is always expected at 255: with receiveOptionalDVNCount 0, a send side answering 0 is the one difference', async () => {
  const r = await checkLive({ receive: { [SEP]: 255, [ARB]: 0 }, send: { [SEP]: 255, [ARB]: 0 } },
    (p) => { p.wiring.destination.receiveOptionalDVNCount = 0; });
  assert.equal(r.status, 1, `the send side answers 0: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, `one difference only: ${r.out}`);
  const arb = sectionOf(r.stdout, 'Arbitrum Sepolia');
  assert.match(arb, /DIFF\s+send ULN/, `on the send ULN line: ${r.out}`);
  assert.match(arb, /ok\s+receive ULN/, `the receive ULN line is ok: ${r.out}`);
});

test('R2b-10: the repository\'s public tracker records the measured receive sides (destination 0 with a dated note, source 255 or absent), and wiring-check on the live pair as measured reports 0 difference', async () => {
  const live = readJson(ROOT, PUBLIC);
  assert.equal(live.wiring.destination.receiveOptionalDVNCount, 0,
    `${PUBLIC}: wiring.destination.receiveOptionalDVNCount is 0 (the Arbitrum Sepolia receive side inherits the default, read on 2026-12-12 at block 337077884)`);
  const sourceCount = live.wiring.source.receiveOptionalDVNCount;
  assert.ok(sourceCount === undefined || sourceCount === 255, `${PUBLIC}: wiring.source carries no receiveOptionalDVNCount, or 255 (measured 255 at Sepolia block 12320970), not ${sourceCount}`);
  const notes = stringsOf(live.wiring.destination, 'wiring.destination').map(([, s]) => s);
  assert.ok(notes.some((s) => s.includes('2026-12-12') && s.includes('337077884')),
    `${PUBLIC}: wiring.destination carries a dated note that names the date 2026-12-12 and the block 337077884: ${JSON.stringify(notes)}`);
  // the record's values against the live pair as measured
  const world = makeWorld();
  wireLivePair(world);
  const chains = await startChains(world);
  const dir = mkdtempSync(join(tmpdir(), 'r2b10-wiring-'));
  try {
    const f = join(dir, 'fx-corridor.json');
    writeFileSync(f, JSON.stringify(publicBefore(), null, 2) + '\n');
    const r = await wiringCheck(f, chains.urls);
    assert.equal(r.status, 0, `wiring-check with the repository's tracker on the live pair as measured: ${r.out}`);
    assert.match(lastLine(r.stdout), /^wiring-check: 0 difference/, r.out);
  } finally {
    await chains.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ══ R2b-10 round 2: what the reader accepts in receiveOptionalDVNCount, and what the record's note states ════════
//
// Readings of the rulings on the two reviews of round 1, stated so a reviewer can contest them:
// - In a wiring.<side> block that wiring-check reads (the live block, or a generation's block with --generation),
//   receiveOptionalDVNCount is the number 0, the number 255, or absent (which means 255). Any other value (7, "0",
//   null, true, "255", 256 ...) is refused. Reading of "refused": exit 2, the reader's exit for a tracker it cannot
//   use (no wiring block, an absent generation), before any RPC call, with a message that names the field. Round 1
//   compared whatever it found: 7, "0" and true read as a difference (exit 1) on a line that does not name the field,
//   and null read as an absent field.
// - The note record-generation writes for generations.neutral_tag.wiring states the one further difference from the
//   live block: the live Arbitrum Sepolia receive side holds an optional DVN count of 0, the new pair 255. The wording
//   is the developer's; the facts are judged: one note of the block (a string outside wiring.source and
//   wiring.destination, which carry the copied fields only) that speaks of the optional DVN count and holds the
//   number 0, the number 255, the receive side, and the chain (Arbitrum) or the side (destination).
//   Not judged: what the note says when the live block records no receive side at 0.

// Values a tracker may carry by mistake where the count is expected: none is the number 0 or the number 255.
const NOT_A_RECEIVE_COUNT = [
  ['the number 7', 7], ['the string "0"', '0'], ['null', null], ['true', true],
  ['the string "255"', '255'], ['the number 256', 256], ['the number -1', -1], ['the number 0.5', 0.5],
  ['false', false], ['the empty string', ''], ['a list', [0]], ['an object', {}],
];
const FIELD = 'receiveOptionalDVNCount';
function assertReceiveCountRefused(r, label) {
  assert.equal(r.status, 2, `${label}: refused with exit 2, not compared with the chain: ${r.out}`);
  assert.ok(r.out.includes(FIELD), `${label}: the refusal names ${FIELD}: ${r.out}`);
  assert.equal(r.calls, 0, `${label}: no RPC call before the refusal`);
}

test('R2b-10 round 2: wiring-check refuses a receiveOptionalDVNCount that is neither the number 0 nor the number 255, naming the field, before any RPC call', async (t) => {
  // the live pair as measured (Arbitrum receive side at 0): a correct destination block carries the number 0
  const measured = { receive: { [SEP]: 255, [ARB]: 0 } };
  const control = await checkLive(measured, (p) => { p.wiring.destination[FIELD] = 0; });
  assert.equal(control.status, 0, `control: the number 0 on the destination is accepted and conforming: ${control.out}`);
  assert.ok(control.calls > 0, 'control: the accepted tracker is compared with the chain');
  for (const [label, value] of NOT_A_RECEIVE_COUNT) {
    await t.test(`wiring.destination.${FIELD} is ${label}`, async () => {
      assert.deepEqual(JSON.parse(JSON.stringify({ v: value })).v, value, 'fixture: the value is what the tracker file carries');
      const r = await checkLive(measured, (p) => { p.wiring.destination[FIELD] = value; });
      assertReceiveCountRefused(r, `wiring.destination.${FIELD} ${label}`);
    });
  }
  await t.test(`wiring.source.${FIELD} is the number 7 (the source side is judged too)`, async () => {
    const r = await checkLive(measured, (p) => { p.wiring.destination[FIELD] = 0; p.wiring.source[FIELD] = 7; });
    assertReceiveCountRefused(r, `wiring.source.${FIELD} 7`);
  });
  await t.test(`a null on a chain that answers 255 is refused too: null is not an absent field`, async () => {
    const r = await checkLive({ receive: { [SEP]: 255, [ARB]: 255 } }, (p) => { p.wiring.destination[FIELD] = null; });
    assertReceiveCountRefused(r, `wiring.destination.${FIELD} null, the chain at 255`);
  });
});

test('R2b-10 round 2: wiring-check --generation refuses a generation\'s block whose receiveOptionalDVNCount is the number 7, and accepts the same block without the field', async () => {
  const world = makeWorld();
  const chains = await startChains(world);
  const dir = mkdtempSync(join(tmpdir(), 'r2b10-wiring-'));
  const calls = () => world.chains[SEP].calls.length + world.chains[ARB].calls.length;
  try {
    const pub = publicBefore();
    const good = trackerWithGeneration(dir, { neutral_tag: { wiring: expectedWiring(pub) } });
    const ok = await wiringCheck(good.file, chains.urls, ['--generation', 'neutral_tag']);
    assert.equal(ok.status, 0, `control: the generation's block without the field is accepted and conforming: ${ok.out}`);
    assert.ok(calls() > 0, 'control: the accepted block is compared with the chain');
    for (const id of [SEP, ARB]) world.chains[id].calls.length = 0;
    const wiring = expectedWiring(pub);
    wiring.destination[FIELD] = 7;
    const bad = trackerWithGeneration(dir, { neutral_tag: { wiring } });
    const r = await wiringCheck(bad.file, chains.urls, ['--generation', 'neutral_tag']);
    assertReceiveCountRefused({ ...r, calls: calls() }, `generations.neutral_tag.wiring.destination.${FIELD} 7`);
  } finally {
    await chains.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R2b-10 round 2 control: the number 255, written, reads as an absent field; 0 and 255 together read each side as measured', async () => {
  const at255 = await checkLive({ receive: { [SEP]: 255, [ARB]: 255 } }, (p) => { p.wiring.destination[FIELD] = 255; });
  assert.equal(at255.status, 0, `the block says 255, the chain 255: ${at255.out}`);
  assert.match(lastLine(at255.stdout), /^wiring-check: 0 difference/, at255.out);
  const differs = await checkLive({ receive: { [SEP]: 255, [ARB]: 0 } }, (p) => { p.wiring.destination[FIELD] = 255; });
  assert.equal(differs.status, 1, `the block says 255, the chain 0: one difference, as for an absent field: ${differs.out}`);
  assert.match(lastLine(differs.stdout), /^wiring-check: 1 difference/, differs.out);
  assert.match(sectionOf(differs.stdout, 'Arbitrum Sepolia'), /DIFF\s+receive ULN/, `on the Arbitrum receive ULN line: ${differs.out}`);
  const both = await checkLive({ receive: { [SEP]: 255, [ARB]: 0 } }, (p) => { p.wiring.source[FIELD] = 255; p.wiring.destination[FIELD] = 0; });
  assert.equal(both.status, 0, `source 255 and destination 0, the live pair as measured: ${both.out}`);
  assert.match(lastLine(both.stdout), /^wiring-check: 0 difference/, both.out);
});

// A number standing alone in a sentence: not a part of a longer number, a date, a hex value or a decimal.
const standsAlone = (n) => new RegExp(`(?<![\\w.])${n}(?!\\w|\\.\\d)`);
const NOTE_FACTS = [
  ['the optional DVN count', /optional\s+DVN/i],
  ['the number 0 (the live receive side)', standsAlone(0)],
  ['the number 255 (the new pair)', standsAlone(255)],
  ['the receive side', /\breceive/i],
  ['Arbitrum, or the destination side', /\bArbitrum\b|\bdestination\b/i],
];

test('R2b-10 round 2: the note of generations.neutral_tag.wiring states the optional DVN count difference from the live block (the live Arbitrum receive side 0, the new pair 255)', async () => {
  // witness of the facts' patterns: on a sentence that states them, and on one that holds a date, a block number and a
  // hex value (a 0 or a 255 inside them is not the number standing alone)
  const stating = 'One further difference: the live Arbitrum Sepolia receive side holds an optional DVN count of 0; the new pair holds 255 on both sides.';
  for (const [fact, re] of NOTE_FACTS) assert.ok(re.test(stating), `fixture: a stating sentence holds ${fact}`);
  const silent = 'The live pathway (wiring, read on 2026-10-20) with its adapters mapped, and composersFromBlock set to the creation block 330000030 of 0x0000000000000000000000000000000000000255.';
  for (const [fact, re] of NOTE_FACTS.slice(0, 4)) assert.ok(!re.test(silent), `fixture: a sentence with a date, a block and a hex value does not hold ${fact}`);
  await withWorld({}, async ({ urls, tree }) => {
    // fixture: the facts are the live tracker's, and the stub's new pair holds 255 on both sides
    const live = readJson(tree, PUBLIC);
    assert.equal(live.wiring.destination.chainId, ARB, 'fixture: wiring.destination is the Arbitrum Sepolia side');
    assert.equal(live.wiring.destination[FIELD], 0, `fixture: the live tracker's wiring.destination.${FIELD} is 0`);
    assert.ok([undefined, 255].includes(live.wiring.source[FIELD]), `fixture: the live tracker's wiring.source.${FIELD} is absent or 255`);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    const wiring = readJson(tree, PUBLIC).generations?.neutral_tag?.wiring;
    assert.ok(wiring?.source && wiring?.destination, 'generations.neutral_tag.wiring has a source and a destination');
    for (const side of ['source', 'destination']) assert.ok(!Object.hasOwn(wiring[side], FIELD), `the new pair's wiring.${side} carries no ${FIELD}: it is 255`);
    const { source, destination, ...beside } = wiring;
    const notes = stringsOf(beside, 'generations.neutral_tag.wiring');
    assert.ok(notes.length > 0, 'generations.neutral_tag.wiring carries a note beside its two sides');
    const lacking = notes.map(([path, s]) => `${path} lacks ${NOTE_FACTS.filter(([, re]) => !re.test(s)).map(([fact]) => fact).join('; ')}`);
    assert.ok(notes.some(([, s]) => NOTE_FACTS.every(([, re]) => re.test(s))),
      `no note of generations.neutral_tag.wiring states the optional DVN count difference from the live block: ${lacking.join(' | ')}`);
  });
});

// A blanket claim: a sentence that says every address, value, entry or field of the block, or everything, was
// confirmed (or read) on chain, or that the wiring was. The wording is the developer's; these are the claims refused.
const BLANKET = [
  /\b(each|every|all)\s+(of the\s+)?(address(es)?|values?|entr(y|ies)|fields?|items?|things?)\b[^.]*\b(confirmed|read)\b/i,
  /\beverything\b[^.]*\b(confirmed|read)\b/i,
  /\bwiring\b[^.]*\b(was|were|has been|have been)\s+(read|confirmed)\s+on\s+(the\s+)?chain\b/i,
];
function stringsOf(v, path, out = []) {
  if (typeof v === 'string') out.push([path, v]);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) stringsOf(x, `${path}.${k}`, out);
  return out;
}

test('record-generation --execute: the record\'s note claims no blanket confirmation; it says contracts, control and transactions were confirmed and points to wiring-check --generation for the wiring', async (t) => {
  // witness of the regexes on round 1's sentence, which the review found too wide, and on a narrowed one
  assert.ok(BLANKET.some((re) => re.test('Each address and transaction here was confirmed on chain when it was recorded.')), 'fixture: the round-1 sentence is a blanket claim');
  assert.ok(!BLANKET.some((re) => re.test('The ten successors (code, control and identity getters) and the signer\'s transactions were confirmed on chain; the wiring is confirmed by scripts/demo/wiring-check.mjs --generation neutral_tag.')),
    'fixture: a narrowed sentence is not');
  await withWorld({}, async ({ urls, tree }) => {
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    const gen = readJson(tree, PUBLIC).generations?.neutral_tag;
    assert.ok(gen, 'generations.neutral_tag is written');
    const strings = stringsOf(gen, 'generations.neutral_tag');
    await t.test('no string of the record claims that everything in it, or the wiring, was confirmed on chain', () => {
      const blanket = strings.filter(([, s]) => BLANKET.some((re) => re.test(s))).map(([p, s]) => `${p}: ${s}`);
      assert.deepEqual(blanket, [], 'a blanket claim of confirmation');
    });
    await t.test('the confirmation note names the contracts, their control and the transactions, and points to wiring-check --generation', () => {
      const notes = strings.filter(([, s]) => /confirm/i.test(s));
      assert.ok(notes.some(([, s]) => /contract/i.test(s) && /control/i.test(s) && /transaction/i.test(s) && s.includes('wiring-check') && s.includes('--generation')),
        `no note that says "confirmed" also names contracts, control, transactions and wiring-check --generation: ${JSON.stringify(notes)}`);
    });
  });
});

// ══ wiring-check --generation ═══════════════════════════════════════════════════════════════════════════════════

/** A tracker whose generations.neutral_tag.wiring is written by hand (the contract's shape), not by the record. */
function trackerWithGeneration(dir, gens) {
  const pub = publicBefore();
  if (gens !== undefined) pub.generations = gens;
  const f = join(dir, 'fx-corridor.json');
  writeFileSync(f, JSON.stringify(pub, null, 2) + '\n');
  return { file: f, pub };
}

test('wiring-check --generation neutral_tag reads the new block, against a stub; without the flag it reads the live block', async () => {
  const world = makeWorld();
  const chains = await startChains(world);
  const dir = mkdtempSync(join(tmpdir(), 'r2b11-wiring-'));
  try {
    const pub = publicBefore();
    // witness of the stub: today's wiring-check, given the new block as its top level, reads the new pathway as pinned
    const top = join(dir, 'new-block-at-top.json');
    writeFileSync(top, JSON.stringify({ ...pub, wiring: { ...pub.wiring, ...expectedWiring(pub) } }, null, 2));
    const yes = await wiringCheck(top, chains.urls);
    assert.equal(yes.status, 0, `fixture: the stub wires the new pathway as the block says: ${yes.out}`);
    const { file } = trackerWithGeneration(dir, { neutral_tag: { wiring: expectedWiring(pub) } });
    const r = await wiringCheck(file, chains.urls, ['--generation', 'neutral_tag']);
    assert.equal(r.status, 0, `exit 0 on the new pathway: ${r.out}`);
    assert.match(lastLine(r.stdout), /^wiring-check: 0 difference/, `0 difference: ${r.out}`);
    for (const a of [NEW.SRC_ADAPTER_FX, NEW.RECV_ADAPTER_EUR]) assert.ok(lc(r.out).includes(`adapter ${lc(a)}`), `reads the new adapter ${a}: ${r.out}`);
    for (const a of [OLD.A_S, OLD.A_D]) assert.ok(!lc(r.out).includes(lc(a)), `never reads the old adapter ${a}: ${r.out}`);
    // witness: the same tracker and stub, without the flag, read the live block, which this stub does not wire
    const w = await wiringCheck(file, chains.urls);
    assert.equal(w.status, 1, `witness: the live block differs on this stub: ${w.out}`);
    assert.ok(lc(w.out).includes(`adapter ${lc(OLD.A_S)}`), `witness: without the flag the live adapter is read: ${w.out}`);
  } finally {
    await chains.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// R2b-2i, the lead's ruling of 2026-12-12 on an absent key: the --generation value is never named (a key typed by
// mistake, or expanded by the shell, must not reach a log; shown() of examples/corridor-fx/shown.mjs decides, and a
// snake lower-case key such as neutral_tag is withheld). The refusal says "generation" and lists the generation keys the
// tracker itself holds, read from the file, so that the operator still sees what exists; a tracker that holds none (no
// generations block, or an empty one) is said to hold none. The typed key, and every run of 16 characters of a marker
// typed as the key, are absent from stdout and stderr.
const SAYS_NONE = /\bnone\b|\bno generations?\b|\b0 generations?\b/i;
function markerB64() {
  for (;;) {
    const m = randomBytes(32).toString('base64url');
    if (/^[A-Za-z]/.test(m)) return m;
  }
}

test('wiring-check --generation: an absent key, a generation without wiring, or the flag without a value exits 2 before any RPC call', async () => {
  const world = makeWorld();
  const chains = await startChains(world);
  const dir = mkdtempSync(join(tmpdir(), 'r2b11-wiring-'));
  try {
    const pub = publicBefore();
    const cases = [
      ['a generation without a wiring block', { neutral_tag: { date: '2026-12-20' } }, ['--generation', 'neutral_tag'], 'wiring'],
      ['the flag without a value', { neutral_tag: { wiring: expectedWiring(pub) } }, ['--generation'], '--generation'],
    ];
    for (const [label, gens, args, named] of cases) {
      for (const id of [SEP, ARB]) world.chains[id].calls.length = 0;
      const { file } = trackerWithGeneration(dir, gens);
      const r = await wiringCheck(file, chains.urls, args);
      assert.equal(r.status, 2, `${label}: exit 2: ${r.out}`);
      assert.ok(r.out.includes(named), `${label}: the message names ${named}: ${r.out}`);
      assert.equal(world.chains[SEP].calls.length + world.chains[ARB].calls.length, 0, `${label}: no RPC call before the refusal`);
    }

    // an absent key: withheld, the tracker's own keys listed (R2b-2i)
    const TWO = { neutral_tag: { wiring: expectedWiring(pub) }, pilot_tag: { date: '2026-10-18' } };
    const absent = [
      ['no generations block (the live tracker today)', undefined, 'neutral_tag', 'none'],
      ['an empty generations block', {}, 'neutral_tag', 'none'],
      ['two other generations', TWO, 'other_tag', ['neutral_tag', 'pilot_tag']],
      ['two generations, the key a 64-hex marker', TWO, randomBytes(32).toString('hex'), ['neutral_tag', 'pilot_tag']],
      ['two generations, the key a base64url marker', TWO, markerB64(), ['neutral_tag', 'pilot_tag']],
    ];
    for (const [label, gens, key, held] of absent) {
      for (const id of [SEP, ARB]) world.chains[id].calls.length = 0;
      const { file } = trackerWithGeneration(dir, gens);
      const keys = Object.keys(JSON.parse(readFileSync(file, 'utf8')).generations ?? {});
      assert.deepEqual(keys, held === 'none' ? [] : held, `fixture: ${label}: the tracker holds ${held === 'none' ? 'no generation' : held.join(' and ')}`);
      assert.ok(!keys.some((k) => k.includes(key)), `fixture: ${label}: no key of the tracker holds the typed key`);
      const r = await wiringCheck(file, chains.urls, ['--generation', key]);
      assert.equal(r.status, 2, `${label}: exit 2: ${r.out}`);
      assert.equal(world.chains[SEP].calls.length + world.chains[ARB].calls.length, 0, `${label}: no RPC call before the refusal`);
      assert.match(r.out, /generation/, `${label}: the refusal names the generation: ${r.out}`);
      assert.ok(!r.out.includes(key), `${label}: the typed key is withheld, never named: ${r.out}`);
      for (let i = 0; i + 16 <= key.length; i++) {
        assert.ok(!lc(r.out).includes(lc(key.slice(i, i + 16))), `${label}: 16 characters of the typed key are printed: ${r.out}`);
      }
      if (held === 'none') assert.match(r.out, SAYS_NONE, `${label}: the refusal says the tracker holds no generation: ${r.out}`);
      else for (const k of held) assert.ok(r.out.includes(k), `${label}: the refusal lists the tracker's generation ${k}: ${r.out}`);
    }
  } finally {
    await chains.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ══ the two together, as phase 9 of the runbook runs them ═══════════════════════════════════════════════════════

test('after record-generation --execute, wiring-check --generation neutral_tag reports 0 difference on the new pathway', async () => {
  await withWorld({}, async ({ urls, tree }) => {
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `record: ${r.out}`);
    const w = await wiringCheck(join(tree, PUBLIC), urls, ['--generation', 'neutral_tag']);
    assert.equal(w.status, 0, `wiring-check --generation neutral_tag: ${w.out}`);
    assert.match(lastLine(w.stdout), /^wiring-check: 0 difference/, w.out);
  });
});

test('the record is not circular: a chain that drifted from the tracker is reported by wiring-check --generation', async () => {
  await withWorld({ drift: true }, async ({ urls, tree }) => {
    // witness of the stub: today's wiring-check, given the expected block as its top level, sees exactly this drift
    const pub = readJson(tree, PUBLIC);
    const aside = mkdtempSync(join(tmpdir(), 'r2b11-witness-'));
    const top = join(aside, 'new-block-at-top.json');
    writeFileSync(top, JSON.stringify({ ...pub, wiring: { ...pub.wiring, ...expectedWiring(pub) } }, null, 2));
    const seen = await wiringCheck(top, urls);
    rmSync(aside, { recursive: true, force: true });
    assert.equal(seen.status, 1, `fixture: the drift is visible: ${seen.out}`);
    assert.match(seen.out, /DIFF\s+executor /, `fixture: on the executor line: ${seen.out}`);
    assert.match(lastLine(seen.stdout), /^wiring-check: 1 difference/, `fixture: and only there: ${seen.out}`);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `record: ${r.out}`);
    const w = await wiringCheck(join(tree, PUBLIC), urls, ['--generation', 'neutral_tag']);
    assert.equal(w.status, 1, `the drift is a difference: ${w.out}`);
    assert.match(w.out, /DIFF\s+executor /, `the executor line differs: ${w.out}`);
    assert.match(lastLine(w.stdout), /^wiring-check: 1 difference/, `one difference, the drifted one: ${w.out}`);
  });
});

// ══ R2b-2f: the refusals the reviews of R2b-11 found untested, receipts, and no value echoed ═════════════════════
//
// Readings (unit R2b-2f), open to contest:
// - A reference target of deployments/corridor-reference.json that already holds an address other than its successor
//   (a hand-filled address, or the predecessor) is refused, naming the target and the address it holds, and --execute
//   never overwrites it: the file keeps what it held. A target that already holds its successor (letter case aside) is
//   accepted.
// - A new vLEI policy enabled on none of the new wrappers of its chain (disabled on its wrapper, or enabled on an old
//   wrapper only) is refused, naming the policy.
// - In the pin, a successor equal to a predecessor (its own, or a contract the live generation keeps) is refused, naming
//   the successor and saying it is a predecessor; two successors sharing one address are refused, naming both. Not
//   asked here: two successors on different chains at one address (the signer's CREATE addresses coincide when its
//   nonces do); today's check refuses that too, a question for the lead.
// - A pin of another generation, or of none, is refused, naming the generation. A public tracker without an lzEndpointV2
//   address (absent, null, or not an address) is refused, naming lzEndpointV2. A public tracker whose source or
//   destination chainId is not its chain's id as a number (another chain, the id as a string, absent) is refused,
//   naming the side and chainId; so is a wiring block's.
// - Receipts (carried from the round-2 tester of R2b-11): the record cites every transaction of the private tracker's
//   entries. A cited transaction whose receipt status is 0 (it reverted: a configuration call that did nothing, or a
//   receipt that contradicts its CREATE) is refused, naming the step whose entry cites it and the transaction (its hash,
//   or its index in that entry, txs[<i>]), and nothing is written. Measured on the code of 41ef6fc: no receipt is read.
// - An unexpected argument holding a 64-hex marker is refused (exit 2) with neither the marker nor any run of 16 of its
//   hex digits on stdout or stderr; the refusal names the argument's position, counted from 1 among the arguments after
//   the script's path ("argument 2", "position 2", "2nd argument" or "second argument"), and nothing is written.

const targetOf = (ref, chain, name) => {
  const found = ref.entries.filter((e) => e?.kind === 'target' && e.chain === chain && e.name === name);
  assert.equal(found.length, 1, `fixture: one reference target ${chain} ${name}`);
  return found[0];
};
const HAND_FILLED = '0x5161000000000000000000000000000000000c0d'; // an address typed into a target by hand

test('record-generation refuses a reference target that already holds another address and never overwrites it; a target that already holds its successor is accepted', async () => {
  await refusalsBesideAControl([
    {
      label: 'the reference target 421614 COMPOSER_ARBITRUM_FX holds a hand-filled address',
      apply: ({ tree }) => editJson(tree, REFERENCE, (r) => { targetOf(r, ARB, 'COMPOSER_ARBITRUM_FX').address = HAND_FILLED; }),
      named: ['COMPOSER_ARBITRUM_FX'],
      all: ['COMPOSER_ARBITRUM_FX', HAND_FILLED],
    },
    {
      label: 'the reference target 11155111 wEURX_PolicyWrapper holds the predecessor',
      apply: ({ tree }) => editJson(tree, REFERENCE, (r) => { targetOf(r, SEP, 'wEURX_PolicyWrapper').address = OLD.W_S; }),
      named: ['wEURX_PolicyWrapper'],
      all: ['wEURX_PolicyWrapper', OLD.W_S],
    },
  ], {
    label: 'the target 421614 RECV_ADAPTER_EUR already holds its successor, in lower case',
    apply: ({ tree }) => editJson(tree, REFERENCE, (r) => { targetOf(r, ARB, 'RECV_ADAPTER_EUR').address = lc(NEW.RECV_ADAPTER_EUR); }),
  });
});

test('record-generation refuses a new vLEI policy enabled on none of the new wrappers of its chain, naming it, and accepts the policy enabled on its new wrapper', async () => {
  const cfgOf = (world) => st(world, ARB, NEW.VLEI_POLICY_DST).cfg;
  const enabledOn = async (urls, subject) => {
    const out = await rpcCall(urls[ARB], 'eth_call', [{ to: NEW.VLEI_POLICY_DST, data: IFACE.vlei.encodeFunctionData('configOf', [subject]) }, 'latest']);
    return IFACE.vlei.decodeFunctionResult('configOf', out)[0].enabled;
  };
  const newWrappers = STEPS.filter((s) => s.chain === ARB && /^WRAP_/.test(s.name)).map((s) => NEW[s.name]);
  assert.equal(newWrappers.length, 2, 'fixture: two new wrappers on Arbitrum Sepolia');
  await refusalsBesideAControl([
    {
      label: 'the new destination policy is disabled on the new SGD wrapper',
      apply: ({ world }) => { const c = cfgOf(world)[lc(NEW.WRAP_SGD)]; c[0] = false; return () => { c[0] = true; }; },
      witness: async (urls) => { for (const w of newWrappers) assert.equal(await enabledOn(urls, w), false, `fixture: disabled on ${w}`); },
      named: ['VLEI_POLICY_DST', NEW.VLEI_POLICY_DST],
    },
    {
      label: 'the new destination policy is enabled on the old SGD wrapper only',
      apply: ({ world }) => {
        const cfg = cfgOf(world);
        const c = cfg[lc(NEW.WRAP_SGD)];
        delete cfg[lc(NEW.WRAP_SGD)];
        cfg[lc(OLD.W_SGD)] = c;
        return () => { delete cfg[lc(OLD.W_SGD)]; cfg[lc(NEW.WRAP_SGD)] = c; };
      },
      witness: async (urls) => {
        assert.equal(await enabledOn(urls, OLD.W_SGD), true, 'fixture: enabled on the old SGD wrapper');
        for (const w of newWrappers) assert.equal(await enabledOn(urls, w), false, `fixture: disabled on ${w}`);
      },
      named: ['VLEI_POLICY_DST', NEW.VLEI_POLICY_DST],
    },
  ]);
});

test('record-generation refuses a pin whose successor is a predecessor, or whose two successors share one address, naming them, and accepts distinct new successors', async () => {
  // fixture: IDS_DST is a contract the live generation keeps, which no getter of the house table and no other check reads
  assert.ok(isAddr(readJson(ROOT, PIN).predecessor[ARB].IDS_DST), 'fixture: the pin carries the predecessor IDS_DST');
  for (const h of Object.values(HOUSE_STEPS)) {
    for (const [, ...sources] of h.identity) for (const src of sources) assert.notEqual(src.pinned, 'IDS_DST', 'fixture: no identity getter reads IDS_DST');
  }
  const pin = (fn) => ({ tree }) => editJson(tree, PIN, fn);
  await refusalsBesideAControl([
    {
      label: 'the successor WRAP_EUR is its own predecessor (the old address copied)',
      apply: pin((p) => { p.successor[ARB].WRAP_EUR = OLD.W_R; }),
      named: ['WRAP_EUR'],
      all: ['WRAP_EUR', 'predecessor'],
    },
    {
      label: 'the successor WRAP_SGD is the pinned predecessor IDS_DST, a contract the live generation keeps',
      apply: pin((p) => { p.predecessor[ARB].IDS_DST = NEW.WRAP_SGD; }),
      named: ['WRAP_SGD'],
      all: ['WRAP_SGD', 'predecessor'],
    },
    {
      label: 'the successors WRAP_SGD and WRAP_EUR share one address',
      apply: pin((p) => { p.successor[ARB].WRAP_EUR = NEW.WRAP_SGD; }),
      named: ['WRAP_EUR'],
      all: ['WRAP_SGD', 'WRAP_EUR'],
    },
  ]);
});

// The lead's ruling on the question above (2026-12-12): an address is per chain. A successor equal to a predecessor of
// its OWN chain, and two successors at one address on ONE chain, stay refused (the test above); the same address on
// the two chains is accepted: a Sepolia successor equal to an Arbitrum successor, or to an Arbitrum predecessor. The
// signer S deploys on both chains, so its CREATE at nonce k has one address on either chain: in each world below the
// shared address is S's CREATE on both chains, and every other check of the run (the private tracker, the creating
// transaction, code, control, identity, the vLEI policies, the transactions) finds it consistent.
test('record-generation accepts one address on the two chains: a Sepolia successor equal to an Arbitrum successor, or to an Arbitrum predecessor', async (t) => {
  const sgd = STEPS.find((s) => s.step === 'dest-wrap-sgd');
  const src = STEPS.find((s) => s.step === 'src-wrap');
  const SHARED = NEW.WRAP_SRC; // S's CREATE at the nonce of src-wrap, on either chain
  assert.equal(lc(getCreateAddress({ from: S, nonce: src.nonce })), lc(SHARED), 'fixture: the Sepolia wrapper is S\'s CREATE at nonce 200');
  const codeAt = (urls, id, a) => rpcCall(urls[id], 'eth_getCode', [a, 'latest']);

  await t.test('the Arbitrum successor WRAP_SGD is S\'s CREATE at nonce 200 there, the address of the Sepolia successor WRAP_SRC', async () => {
    const SHARED_TX = keccak256(toUtf8Bytes('fixture-create-dest-wrap-sgd-at-nonce-200'));
    await withWorld({
      pin: (p) => { p.successor[ARB].WRAP_SGD = SHARED; },
      // the SGD wrapper is created on Arbitrum at nonce 200 (not 300): its contract, its transaction and every getter or
      // policy that names it move to that address
      mutateWorld: (w) => {
        const arb = w.chains[ARB];
        const wrapper = arb.contracts.get(lc(NEW.WRAP_SGD));
        arb.contracts.delete(lc(NEW.WRAP_SGD));
        arb.contracts.set(lc(SHARED), wrapper);
        arb.txs.delete(lc(TX(sgd.step)));
        arb.txs.set(lc(SHARED_TX), { from: S, nonce: src.nonce, block: sgd.block, contractAddress: SHARED });
        st(w, SEP, NEW.BENEFICIARY_GATE).arrivalWrapper = lc(SHARED);
        st(w, ARB, NEW.COMPOSER_ARBITRUM_FX).wrapperSgd = lc(SHARED);
        const cfg = st(w, ARB, NEW.VLEI_POLICY_DST).cfg;
        cfg[lc(SHARED)] = cfg[lc(NEW.WRAP_SGD)];
        delete cfg[lc(NEW.WRAP_SGD)];
      },
      witness: async (urls) => {
        for (const id of [SEP, ARB]) assert.notEqual(await codeAt(urls, id, SHARED), '0x', `fixture: code at ${SHARED} on chain ${id}`);
        assert.equal(await readWord(urls[ARB], SHARED, 'underlying()'), lc(R.SGDX), 'fixture: on Arbitrum it is the SGD wrapper');
        assert.equal(await readWord(urls[SEP], SHARED, 'underlying()'), lc(R.EURX_S), 'fixture: on Sepolia it is the EUR wrapper');
        const tx = await rpcCall(urls[ARB], 'eth_getTransactionByHash', [SHARED_TX]);
        assert.equal(lc(tx.from), lc(S), 'fixture: S created it on Arbitrum');
        assert.equal(Number(BigInt(tx.nonce)), src.nonce, 'fixture: at nonce 200');
        assert.equal(await readWord(urls[SEP], NEW.BENEFICIARY_GATE, 'arrivalWrapper()'), lc(SHARED), 'fixture: the new gate guards it');
      },
    }, async ({ urls, tree }) => {
      editJson(tree, PRIVATE, (p) => {
        const g = entryOf(p, sgd.step);
        g.successor = { 'destination.wSGDX_delivery_PolicyWrapper': SHARED };
        g.txs = [{ tx: lc(SHARED_TX), nonce: src.nonce, block: sgd.block }];
        p.destination.contracts.wSGDX_delivery_PolicyWrapper = SHARED;
      });
      const r = await record(tree, urls, ['--execute']);
      assert.equal(r.status, 0, `one address on the two chains is two contracts, accepted: ${r.out}`);
      const gen = readJson(tree, PUBLIC).generations?.neutral_tag;
      assert.ok(gen, 'generations.neutral_tag is written');
      assert.equal(lc(recordedAt(gen, sgd)), lc(SHARED), 'destination.contracts.wSGDX_delivery_PolicyWrapper is the shared address');
      assert.equal(lc(recordedAt(gen, src)), lc(SHARED), 'source.contracts.wEURX_PolicyWrapper is the shared address');
      const ref = readJson(tree, REFERENCE);
      assert.equal(lc(targetOf(ref, ARB, 'wSGDX_delivery_PolicyWrapper').address), lc(SHARED), 'the Arbitrum target is filled');
      assert.equal(lc(targetOf(ref, SEP, 'wEURX_PolicyWrapper').address), lc(SHARED), 'the Sepolia target is filled');
      assert.ok(lc(JSON.stringify(gen.txs ?? gen)).includes(lc(SHARED_TX)), 'the Arbitrum CREATE at nonce 200 is recorded');
    });
  });

  await t.test('the Sepolia successor WRAP_SRC is the address of the Arbitrum predecessor IDS_DST, which S created there at nonce 200 long ago', async () => {
    await withWorld({
      pin: (p) => { p.predecessor[ARB].IDS_DST = SHARED; },
      mutateWorld: (w) => { w.chains[ARB].contracts.set(lc(SHARED), { kind: 'generic', created: 320_000_000, s: { owner: S } }); },
      witness: async (urls) => {
        for (const id of [SEP, ARB]) assert.notEqual(await codeAt(urls, id, SHARED), '0x', `fixture: code at ${SHARED} on chain ${id}`);
        assert.equal(await readWord(urls[SEP], SHARED, 'underlying()'), lc(R.EURX_S), 'fixture: on Sepolia it is the new EUR wrapper');
        await witnessWorld(urls, { predecessor: { ...readJson(ROOT, PIN).predecessor, [ARB]: { ...readJson(ROOT, PIN).predecessor[ARB], IDS_DST: SHARED } } });
      },
    }, async ({ urls, tree }) => {
      const r = await record(tree, urls, ['--execute']);
      assert.equal(r.status, 0, `a Sepolia successor at the address of an Arbitrum predecessor is accepted: ${r.out}`);
      const gen = readJson(tree, PUBLIC).generations?.neutral_tag;
      assert.ok(gen, 'generations.neutral_tag is written');
      for (const s of STEPS) assert.equal(lc(recordedAt(gen, s)), lc(NEW[s.name]), `contracts ${SIDE[s.chain]}.${s.pubKey}`);
    });
  });
});

// The lead's second ruling (2026-12-12): a predecessor is replaced by its successor on its own chain only. In the
// wiring copy, the fields of wiring.<side> are addresses of that side's chain, except remoteAdapter, which is the
// remote chain's adapter and is replaced through the remote chain. A value of one side equal to a replaced predecessor
// of the other chain is another contract at the same address: it is copied as it is. (The reference targets are filled
// per chain and name; the cross-chain test above reads both.) Here the live block carries such values; record-generation
// never reads them on chain, so the rest of the run is the consistent world of the other tests.
test('record-generation --execute: the wiring copy replaces a predecessor on its own chain only; a value equal to a replaced predecessor of the other chain is copied as it is', async () => {
  const CROSS = {
    source: { executor: OLD.W_R, dvn: OLD.C }, // Arbitrum replaced predecessors (WRAP_EUR, COMPOSER_ARBITRUM_FX) as Sepolia addresses
    destination: { sendLibrary: OLD.W_S }, // a Sepolia replaced predecessor (WRAP_SRC) as an Arbitrum address
  };
  await withWorld({}, async ({ urls, tree }) => {
    editJson(tree, PUBLIC, (p) => {
      p.wiring.source.executor = CROSS.source.executor;
      p.wiring.source.requiredDVNs = [p.wiring.source.requiredDVNs[0], CROSS.source.dvn];
      p.wiring.destination.sendLibrary = CROSS.destination.sendLibrary;
    });
    const pub = readJson(tree, PUBLIC);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 0, `exit 0: ${r.out}`);
    const wiring = readJson(tree, PUBLIC).generations?.neutral_tag?.wiring;
    assert.ok(wiring?.source && wiring?.destination, 'generations.neutral_tag.wiring has a source and a destination');
    const got = {
      'source.executor': lc(wiring.source.executor),
      'source.requiredDVNs': (wiring.source.requiredDVNs ?? []).map(lc),
      'destination.sendLibrary': lc(wiring.destination.sendLibrary),
    };
    const want = {
      'source.executor': lc(CROSS.source.executor),
      'source.requiredDVNs': [lc(pub.wiring.source.requiredDVNs[0]), lc(CROSS.source.dvn)],
      'destination.sendLibrary': lc(CROSS.destination.sendLibrary),
    };
    assert.deepEqual(got, want, `the values equal to a replaced predecessor of the other chain are copied as they are, not replaced by that chain's successors (${lc(NEW.WRAP_EUR)}, ${lc(NEW.COMPOSER_ARBITRUM_FX)}, ${lc(NEW.WRAP_SRC)})`);
    // the accepted control, in the same record: each side's adapter and composers are replaced on their own chain, the
    // remote adapter on the remote chain
    const mapped = {
      'source.adapter': lc(wiring.source.adapter), 'source.remoteAdapter': lc(wiring.source.remoteAdapter), 'source.composers': (wiring.source.composers ?? []).map(lc),
      'destination.adapter': lc(wiring.destination.adapter), 'destination.remoteAdapter': lc(wiring.destination.remoteAdapter), 'destination.composers': (wiring.destination.composers ?? []).map(lc),
    };
    assert.deepEqual(mapped, {
      'source.adapter': lc(NEW.SRC_ADAPTER_FX), 'source.remoteAdapter': lc(NEW.RECV_ADAPTER_EUR), 'source.composers': [lc(NEW.RETURN_RECEIVER)],
      'destination.adapter': lc(NEW.RECV_ADAPTER_EUR), 'destination.remoteAdapter': lc(NEW.SRC_ADAPTER_FX), 'destination.composers': [lc(NEW.COMPOSER_ARBITRUM_FX)],
    }, 'the adapters and composers are still replaced by their successors');
  });
});

test('record-generation refuses a pin of another generation, or of none, naming the generation, and accepts the pin of neutral-tag', async () => {
  const pin = (fn) => ({ tree }) => editJson(tree, PIN, fn);
  await refusalsBesideAControl([
    { label: 'the pin is for generation other-tag', apply: pin((p) => { p.generation = 'other-tag'; }), named: ['generation'] },
    { label: 'the pin names no generation', apply: pin((p) => { delete p.generation; }), named: ['generation'] },
  ]);
});

test('record-generation refuses a public tracker without an lzEndpointV2 address, naming lzEndpointV2, and accepts the endpoint written in lower case', async () => {
  const pub = (fn) => ({ tree }) => editJson(tree, PUBLIC, fn);
  await refusalsBesideAControl([
    { label: 'lzEndpointV2 is absent', apply: pub((p) => { delete p.lzEndpointV2; }), named: ['lzEndpointV2'] },
    { label: 'lzEndpointV2 is null', apply: pub((p) => { p.lzEndpointV2 = null; }), named: ['lzEndpointV2'] },
    { label: 'lzEndpointV2 is cut short', apply: pub((p) => { p.lzEndpointV2 = R.EP.slice(0, 22); }), named: ['lzEndpointV2'] },
  ], { label: 'lzEndpointV2 in lower case', apply: pub((p) => { p.lzEndpointV2 = lc(R.EP); }) });
});

test('record-generation refuses a public tracker whose source, destination or wiring chainId is not its chain\'s id as a number, naming the side and chainId, and accepts the ids', async () => {
  const pub = (fn) => ({ tree }) => editJson(tree, PUBLIC, fn);
  await refusalsBesideAControl([
    { label: 'destination.chainId is the Sepolia chain id', apply: pub((p) => { p.destination.chainId = SEP; }), named: ['chainId'], all: ['destination', 'chainId'] },
    { label: 'source.chainId is the string "11155111"', apply: pub((p) => { p.source.chainId = String(SEP); }), named: ['chainId'], all: ['source', 'chainId'] },
    { label: 'destination.chainId is absent', apply: pub((p) => { delete p.destination.chainId; }), named: ['chainId'], all: ['destination', 'chainId'] },
    {
      label: 'wiring.destination.chainId is the Sepolia chain id',
      apply: pub((p) => { p.wiring.destination.chainId = SEP; }),
      named: ['chainId'],
      all: ['wiring', 'destination', 'chainId'],
    },
  ]);
});

test('record-generation refuses a cited transaction whose receipt status is 0, naming its step and the transaction, writes nothing, and accepts the same call with status 1', async () => {
  const src = STEPS.find((s) => s.step === 'src-wrap');
  // a configuration call of step src-wrap at nonce 201, after its CREATE at 200, cited by the step's entry
  const configCall = (status) => ({ world, tree }) => {
    world.chains[SEP].txs.set(lc(CONFIG_TX), { from: S, nonce: src.nonce + 1, block: src.block + 1, status });
    const undo = editJson(tree, PRIVATE, (p) => { entryOf(p, 'src-wrap').txs.push({ tx: lc(CONFIG_TX), nonce: src.nonce + 1, block: src.block + 1 }); });
    return () => { undo(); world.chains[SEP].txs.delete(lc(CONFIG_TX)); };
  };
  const receiptOf = (urls, chain, hash) => rpcCall(urls[chain], 'eth_getTransactionReceipt', [hash]);
  await refusalsBesideAControl([
    {
      label: 'the configuration call of src-wrap at nonce 201 reverted (receipt status 0)',
      apply: configCall('0x0'),
      witness: async (urls) => {
        const tx = await rpcCall(urls[SEP], 'eth_getTransactionByHash', [CONFIG_TX]);
        assert.equal(lc(tx.from), lc(S), 'fixture: the call is S\'s');
        assert.equal(Number(BigInt(tx.nonce)), src.nonce + 1, 'fixture: at nonce 201');
        assert.equal(Number(BigInt(tx.blockNumber)), src.block + 1, 'fixture: in its block');
        assert.equal((await receiptOf(urls, SEP, CONFIG_TX)).status, '0x0', 'fixture: its receipt says it reverted');
      },
      named: [CONFIG_TX, 'txs[1]'],
      all: ['src-wrap'],
    },
    {
      label: 'the CREATE of dest-composer has a receipt with status 0',
      apply: ({ world }) => setFields(txOn(world, 'dest-composer'), { status: '0x0' }),
      witness: async (urls) => assert.equal((await receiptOf(urls, ARB, TX('dest-composer'))).status, '0x0', 'fixture: its receipt says it reverted'),
      named: [TX('dest-composer'), 'txs[0]'],
      all: ['dest-composer'],
    },
  ], {
    label: 'the configuration call of src-wrap at nonce 201 with receipt status 1',
    apply: (ctx) => { configCall('0x1')(ctx); },
    witness: async (urls) => assert.equal((await receiptOf(urls, SEP, CONFIG_TX)).status, '0x1', 'fixture: its receipt says it succeeded'),
  });
});

const ORDINAL = { 1: ['1st', 'first'], 2: ['2nd', 'second'], 3: ['3rd', 'third'] };
/** The text names the position n: "argument n", "argument #n", "position n", or "nth argument". */
const namesPosition = (text, n) => new RegExp(
  `\\b(?:argument|position)\\s*(?:#|no\\.\\s*|number\\s*)?${n}(?![\\w])|\\b(?:${ORDINAL[n].join('|')})\\s+argument\\b`, 'i').test(text);

test('record-generation refuses an unexpected argument without echoing it (a 64-hex marker), naming its position, writes nothing, and accepts --execute', async () => {
  for (const s of ['unexpected argument 2', 'position 2: unexpected', 'the 2nd argument']) assert.ok(namesPosition(s, 2), `fixture: "${s}" names the position 2`);
  for (const s of ['unexpected argument 2a8f', 'unexpected argument 12']) assert.ok(!namesPosition(s, 2), `fixture: "${s}" does not name the position 2`);
  const cases = [
    ['the marker alone', (m) => [m], 1],
    ['the marker after --execute', (m) => ['--execute', m], 2],
    ['--key=<marker>', (m) => [`--key=${m}`], 1],
    ['0x<marker> after --execute', (m) => ['--execute', `0x${m}`], 2],
  ];
  await withWorld({}, async ({ urls, tree }) => {
    for (const [what, argsOf, position] of cases) {
      const m = randomBytes(32).toString('hex');
      const before = snapshot(tree);
      const r = await record(tree, urls, argsOf(m));
      assert.equal(r.status, 2, `${what}: exit 2: ${r.out}`);
      assert.match(r.out, REFUSED, `${what}: "${NAME}: refused: <reason>": ${r.out}`);
      const printed = lc(r.out);
      assert.ok(!printed.includes(m), `${what}: the refused value is printed: ${r.out}`);
      for (let i = 0; i + 16 <= m.length; i++) assert.ok(!printed.includes(m.slice(i, i + 16)), `${what}: 16 hex digits of the refused value are printed: ${r.out}`);
      assert.ok(namesPosition(r.out, position), `${what}: the refusal names the position ${position}: ${r.out}`);
      assertNothingWritten(before, tree, what);
    }
    const ok = await record(tree, urls, ['--execute']);
    assert.equal(ok.status, 0, `the accepted control (--execute alone): exit 0: ${ok.out}`);
    assert.ok(readJson(tree, PUBLIC).generations?.neutral_tag, 'the accepted control writes generations.neutral_tag');
  });
});

// R2b-2i (the review of R2b-2f, its minor 1, and the lead's ruling on the tester's question there): a composer of the
// public tracker's live wiring.<side> block is looked up among the replaced predecessors of that side's chain only. A
// composer that is a replaced predecessor of the OTHER chain only (an address copied from the other side's list) has no
// successor on its own chain: refused (exit 2), naming the composers list of its side and the address, writing nothing;
// beside it the live lists are accepted. A lookup in either chain's map would accept it and copy it into the record
// unmapped.
test('record-generation refuses a live wiring composer that is a replaced predecessor of the other chain only, naming the side\'s composers and the address, writes nothing, and accepts the live lists', async () => {
  const pinned = readJson(ROOT, PIN).predecessor;
  const onChain = (id, a) => Object.values(pinned[id]).some((x) => lc(x) === lc(a));
  assert.ok(onChain(ARB, OLD.C) && !onChain(SEP, OLD.C), 'fixture: the composer predecessor is pinned on Arbitrum only');
  assert.ok(onChain(SEP, OLD.RR) && !onChain(ARB, OLD.RR), 'fixture: the return receiver predecessor is pinned on Sepolia only');
  assert.ok(STEPS.some((s) => s.old === 'C' && s.chain === ARB) && STEPS.some((s) => s.old === 'RR' && s.chain === SEP), 'fixture: both are replaced, each on its chain');
  const pub = (fn) => ({ tree }) => editJson(tree, PUBLIC, fn);
  await refusalsBesideAControl([
    {
      label: 'wiring.source.composers holds the Arbitrum composer predecessor beside the live return receiver',
      apply: pub((p) => { p.wiring.source.composers = [OLD.RR, OLD.C]; }),
      named: [OLD.C],
      all: [OLD.C, 'composers', 'source'],
    },
    {
      label: 'wiring.destination.composers holds the Sepolia return receiver predecessor beside the live composer',
      apply: pub((p) => { p.wiring.destination.composers = [OLD.C, OLD.RR]; }),
      named: [OLD.RR],
      all: [OLD.RR, 'composers', 'destination'],
    },
  ]);
});

// ══ R2b-2j: the lead's rulings of 2026-12-12 ═══════════════════════════════════════════════════════════════════════

// ── ruling 11: a receipt's status is exactly the string "0x1" ──────────────────────────────────────────────────────

const DEST_COMPOSER = 'dest-composer';
/** The receipt of the CREATE of dest-composer carries `status` (absent when `status` is the receipt edit). */
function statusCase(label, status, extra = {}) {
  const edit = typeof status === 'function';
  return {
    label,
    apply: ({ world }) => setFields(txOn(world, DEST_COMPOSER), edit ? { receiptEdit: status } : { status }),
    witness: async (urls) => {
      const rc = await rpcCall(urls[ARB], 'eth_getTransactionReceipt', [TX(DEST_COMPOSER)]);
      if (edit) assert.ok(rc.status === null || !('status' in rc), `fixture: ${label}: the receipt's status is null or absent`);
      else assert.deepEqual(rc.status, status, `fixture: ${label}: the receipt's status is ${JSON.stringify(status)}`);
    },
    named: [TX(DEST_COMPOSER), 'txs[0]'],
    all: [DEST_COMPOSER],
    ...extra,
  };
}

test('R2b-2j: record-generation refuses a receipt whose status is a hex form of 1 other than "0x1" ("0x01", "0x0001", 64 digits), as update-tracker-set does, writes nothing, and accepts "0x1"', async () => {
  assert.equal(STEPS.find((s) => s.step === DEST_COMPOSER).chain, ARB, 'fixture: dest-composer is on Arbitrum');
  await refusalsBesideAControl([
    statusCase('status "0x01"', '0x01'),
    statusCase('status "0x0001"', '0x0001'),
    statusCase('status 0x and 64 digits, the last 1', '0x' + '0'.repeat(63) + '1'),
  ]);
});

test('R2b-2j: record-generation refuses a receipt whose status is 0x and 64 hex digits (not 1) without printing it, writes nothing', async () => {
  const m = randomBytes(32).toString('hex');
  const windows = Array.from({ length: m.length - 15 }, (_, i) => m.slice(i, i + 16));
  await refusalsBesideAControl([statusCase('status 0x<64-hex marker>', `0x${m}`, { absent: [m, ...windows] })]);
});

test('R2b-2j control: record-generation refuses every other status form (the number 1, "1", true, "0X1", " 0x1", "0x1 ", null, absent) and "0x0" as reverted, writes nothing, and accepts "0x1"', async () => {
  await refusalsBesideAControl([
    statusCase('status the number 1', 1),
    statusCase('status "1"', '1'),
    statusCase('status true', true),
    statusCase('status "0X1"', '0X1'),
    statusCase('status " 0x1"', ' 0x1'),
    statusCase('status "0x1 "', '0x1 '),
    statusCase('status null', (rc) => ({ ...rc, status: null })),
    statusCase('no status', (rc) => { const out = { ...rc }; delete out.status; return out; }),
    statusCase('status "0x0"', '0x0', { all: [DEST_COMPOSER, 'reverted'] }),
  ]);
});

// ── ruling 8: an RPC error text is printable ASCII, 90 characters at most ──────────────────────────────────────────

// A text the node answers, and the same with each character outside 0x20 to 0x7e as "?", written out by hand.
const FORGING_RG = 'srvé\t\u001b[1m\r\nrecord-generation: the ten successors are confirmed on chain  \u007f!';
const FORGING_RG_SHOWN = 'srv???[1m??record-generation: the ten successors are confirmed on chain ??!';
const LONG_RPC_TEXT = Array.from({ length: 40 }, (_, i) => `part${String(i).padStart(2, '0')}.`).join(''); // 280 characters

/** Every eth_call on Sepolia is answered with the error text `text`; the stub's witness says so. */
async function callsFail(world, urls, text) {
  world.chains[SEP].opts.errorFor = (method) => (method === 'eth_call' ? text : undefined);
  await assert.rejects(rpcCall(urls[SEP], 'eth_call', [{ to: R.MGR_S, data: hashOf('owner()').slice(0, 10) }, 'latest']),
    (e) => e.message === `fixture: eth_call: ${text}`, 'fixture: the node answers the error text');
}

test('R2b-2j: record-generation prints an RPC error text with each character outside printable ASCII as "?", on one refusal line: its newline forges no line; nothing written', async () => {
  assert.equal(FORGING_RG.length, FORGING_RG_SHOWN.length, 'fixture: one "?" per character');
  assert.ok(FORGING_RG.length <= 90, 'fixture: the whole text fits in 90 characters');
  await withWorld({}, async ({ world, urls, tree }) => {
    const before = snapshot(tree);
    await callsFail(world, urls, FORGING_RG);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 2, `exit 2: ${r.out}`);
    assert.match(r.out, REFUSED, r.out);
    assert.ok(r.out.includes(FORGING_RG_SHOWN), `the refusal carries the text with "?" in place of each character outside printable ASCII: ${JSON.stringify(r.out)}`);
    assert.doesNotMatch(r.out, /[^\x20-\x7e\n]/, `a character outside printable ASCII is printed: ${JSON.stringify(r.out)}`);
    assert.equal(r.stderr.split('\n').filter((l) => l.trim() !== '').length, 1, `the refusal is one line: ${JSON.stringify(r.stderr)}`);
    assert.ok(!r.out.split('\n').some((l) => l.startsWith(`${NAME}: the ten successors`)), `the node forged a line of the record: ${r.out}`);
    assertNothingWritten(before, tree, 'an RPC error text');
  });
});

test('R2b-2j: record-generation prints at most 90 characters of an RPC error text: its start, nothing past its 90th character; nothing written', async () => {
  assert.equal(LONG_RPC_TEXT.length, 280, 'fixture: 280 characters');
  assert.equal(LONG_RPC_TEXT.slice(84, 91), 'part12.', 'fixture: characters 85 to 91 are "part12."');
  await withWorld({}, async ({ world, urls, tree }) => {
    const before = snapshot(tree);
    await callsFail(world, urls, LONG_RPC_TEXT);
    const r = await record(tree, urls, ['--execute']);
    assert.equal(r.status, 2, `exit 2: ${r.out}`);
    assert.match(r.out, REFUSED, r.out);
    assert.ok(r.out.includes(LONG_RPC_TEXT.slice(0, 21)), `the start of the text is printed: ${r.out}`);
    assert.ok(!r.out.includes(LONG_RPC_TEXT.slice(0, 91)), `91 characters of the text are printed: ${r.out}`);
    assert.doesNotMatch(r.out, /part(1[3-9]|[23]\d)/, `the text past its 90th character is printed: ${r.out}`);
    assertNothingWritten(before, tree, 'a long RPC error text');
  });
});

// ══ R2b-2j: the lead's rulings of 2026-12-12 on the tester's questions (Q1, Q2) ═══════════════════════════════════

// ── Q1: the top-level lzEndpointV2 has the shape of an address (absent, null and cut short are pinned above) ────────

test('R2b-2j (Q1): record-generation refuses an lzEndpointV2 of 41 hex digits, without 0x, with a character that is not a hex digit, or a number, naming lzEndpointV2, writes nothing, and accepts the endpoint', async () => {
  const pub = (fn) => ({ tree }) => editJson(tree, PUBLIC, fn);
  await refusalsBesideAControl([
    { label: 'lzEndpointV2 of 41 hex digits', apply: pub((p) => { p.lzEndpointV2 = lc(R.EP) + 'a'; }), named: ['lzEndpointV2'] },
    { label: 'lzEndpointV2 without 0x', apply: pub((p) => { p.lzEndpointV2 = lc(R.EP).slice(2); }), named: ['lzEndpointV2'] },
    { label: 'lzEndpointV2 with a character that is not a hex digit', apply: pub((p) => { p.lzEndpointV2 = lc(R.EP).slice(0, 41) + 'g'; }), named: ['lzEndpointV2'] },
    { label: 'lzEndpointV2 a number', apply: pub((p) => { p.lzEndpointV2 = 1234; }), named: ['lzEndpointV2'] },
  ]);
});

// ── Q2: an address in a node's answer has the shape of an address: a transaction's from ────────────────────────────

const FORGED_FROM = '0xFORGEDfrom\nrecord-generation: the ten successors are confirmed on chain';

test('R2b-2j (Q2): record-generation refuses a transaction whose from is not an address (text holding a newline and a forged line, or 0x and 64 hex digits) without printing it, on one refusal line, writes nothing, and accepts the transactions as answered', async () => {
  const step = DEST_COMPOSER;
  const m = randomBytes(32).toString('hex');
  const windows = Array.from({ length: m.length - 15 }, (_, i) => m.slice(i, i + 16));
  const cases = [
    ['a from of text holding a newline and a forged line', FORGED_FROM, ['forgedfrom']],
    ['a from of 0x and 64 hex digits', `0x${m}`, [m, ...windows]],
  ];
  await withWorld({}, async ({ world, urls, tree }) => {
    const pristine = snapshot(tree);
    for (const [what, from, absent] of cases) {
      const undo = setFields(txOn(world, step), { from });
      assert.equal((await txByHash(urls, step)).from, lc(from), `fixture: ${what}: the node answers this from`);
      const r = await record(tree, urls, ['--execute']);
      assert.equal(r.status, 2, `${what}: exit 2: ${r.out}`);
      assert.match(r.out, REFUSED, `${what}: ${r.out}`);
      assert.ok([TX(step), step, 'eth_getTransactionByHash'].some((n) => lc(r.out).includes(lc(n))), `${what}: the refusal names the transaction, its step or the method: ${r.out}`);
      for (const n of absent) assert.ok(!lc(r.out).includes(lc(n)), `${what}: the answer's text is printed: ${JSON.stringify(r.out)}`);
      assert.doesNotMatch(r.out, /[^\x20-\x7e\n]/, `${what}: a character outside printable ASCII is printed: ${JSON.stringify(r.out)}`);
      assert.equal(r.stderr.split('\n').filter((l) => l.trim() !== '').length, 1, `${what}: the refusal is one line: ${JSON.stringify(r.stderr)}`);
      assert.ok(!r.out.split('\n').some((l) => l.startsWith(`${NAME}: the ten successors`)), `${what}: the node forged a line of the record: ${r.out}`);
      assertNothingWritten(pristine, tree, what);
      undo();
    }
    const ok = await record(tree, urls, ['--execute']);
    assert.equal(ok.status, 0, `the accepted control (every from the signer's): ${ok.out}`);
  });
});

// ══ R2b-2l round 2: S1, R2b-2n 4 and S3 (the lead's rulings of 2026-12-12) ═══════════════════════════════════════

// ── S1 and R2b-2n 4: a successor's eth_getCode answer, a delegation designator or not whole bytes ────────────────

// [what, the code the node answers for the return receiver (a successor on Sepolia)]
const SUCCESSOR_CODES = [
  ['an EIP-7702 delegation designator (0xef0100 and a delegate address)', `0xef0100${lc(STRANGER).slice(2)}`],
  ['a delegation designator, its address in upper-case hex digits', `0xef0100${STRANGER.slice(2).toUpperCase()}`],
  ['"0x600" (an odd number of hex digits)', '0x600'],
  ['"0x6080604" (an odd number of hex digits)', '0x6080604'],
];
for (const [what, code] of SUCCESSOR_CODES) {
  test(`R2b-2l: record-generation refuses a successor whose eth_getCode answer is ${what}: no code, or a failed read, never code; it names the successor and writes nothing`, async () => {
    await refused({
      mutateWorld: (w) => { w.chains[SEP].opts.getCode = (address, truth) => (address === lc(NEW.RETURN_RECEIVER) ? code : truth); },
      witness: async (urls) => assert.equal(await rpcCall(urls[SEP], 'eth_getCode', [NEW.RETURN_RECEIVER, 'latest']), code, `fixture: the node answers ${what}`),
    }, what, ['RETURN_RECEIVER', NEW.RETURN_RECEIVER]);
  });
}

// ── S3: one filter for a node's text ──────────────────────────────────────────────────────────────────────────────

/** A marker without a text the reader takes for a rate limit. */
const quietMarker = (make) => { for (;;) { const m = make(); if (!/429|rate limit|too many/i.test(m)) return m; } };
const hex64 = () => randomBytes(32).toString('hex');
const b64Marker = () => { for (;;) { const m = randomBytes(32).toString('base64url'); if (/^[A-Za-z]/.test(m)) return m; } };
/** One stub server, on one host and port, for both chains of the world: a request goes to the chain whose path and
 *  query it asks (paths[chain id]); ch.opts.errorFor applies as on the chain's own server. */
async function oneHost(world, paths) {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const id = [SEP, ARB].find((x) => paths[x] === req.url);
      const ch = id && world.chains[id];
      let body = null;
      try { body = JSON.parse(raw); } catch { body = null; }
      if (!ch || !body) { res.statusCode = 404; res.end('{}'); return; }
      const one = (m) => {
        ch.calls.push({ method: m.method, params: m.params ?? [] });
        const failed = ch.opts.errorFor?.(m.method, m.params ?? []);
        if (failed !== undefined) return { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: failed } };
        try { return { jsonrpc: '2.0', id: m.id, result: rpcAnswer(ch, m.method, m.params ?? []) }; } catch (e) {
          if (e instanceof RpcError) return { jsonrpc: '2.0', id: m.id, error: { code: e.code, message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) } };
          return { jsonrpc: '2.0', id: m.id, error: { code: -32603, message: `fixture fault: ${e.message}` } };
        }
      };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const host = `127.0.0.1:${server.address().port}`;
  return { host, url: { [SEP]: `http://${host}${paths[SEP]}`, [ARB]: `http://${host}${paths[ARB]}` },
    close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); }) };
}
const keyMarkers = () => ({ a: quietMarker(hex64), b: quietMarker(hex64), q1: quietMarker(b64Marker), q2: quietMarker(b64Marker) });
/** Neither the marker nor any run of 16 of its characters is printed, in either letter case. */
function assertNoRun(r, marker, label) {
  const all = lc(r.out);
  for (let i = 0; i + 16 <= marker.length; i++) {
    assert.ok(!all.includes(lc(marker.slice(i, i + 16))), `${label}: 16 characters of the value are printed: ${r.out}`);
  }
}

test('R2b-2l S3 fixture: one stub server on one host serves both chains by their paths: the record runs (exit 0 on a dry run)', async () => {
  const m = keyMarkers();
  await withWorld({}, async ({ world, tree }) => {
    const hub = await oneHost(world, { [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.a}${m.b}` });
    try {
      assert.ok(hub.url[ARB].startsWith(hub.url[SEP]), 'fixture: one URL is a prefix of the other');
      const r = await record(tree, hub.url);
      assert.equal(r.status, 0, `both chains are served through one host: ${r.out}`);
      assert.ok(world.chains[SEP].calls.length > 0 && world.chains[ARB].calls.length > 0, 'fixture: both chains were read through the hub');
    } finally { await hub.close(); }
  });
});

// [what, the two paths, the text every Sepolia eth_call answers, the markers it must not print, a text kept]
const ECHOED_PARTS = [
  ['a bare key segment of the Arbitrum endpoint', (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.b}` }), (m) => `invalid API key: ${m.b}`, (m) => [m.b], 'invalid API key'],
  ['a bare query value of the Arbitrum endpoint', (m) => ({ [SEP]: `/v2/rpc?apikey=${m.q1}`, [ARB]: `/v2/rpc?apikey=${m.q2}` }), (m) => `rejected key ${m.q2}`, (m) => [m.q2], 'rejected key'],
  ['the whole URL of the longer of two endpoints on one host, the other its prefix', (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.a}${m.b}` }), (m, hub) => hub.url[ARB], (m) => [m.a, m.b], null],
  ['the key segment of the longer of two endpoints on one host, the other its prefix', (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.a}${m.b}` }), (m) => `${m.a}${m.b}`, (m) => [m.a, m.b], null],
];
for (const [what, pathsOf, textOf, secretsOf, kept] of ECHOED_PARTS) {
  test(`R2b-2l S3: record-generation refuses a node's error text that echoes ${what} printing no 16 characters of it, the rest kept; nothing written`, async () => {
    const m = keyMarkers();
    await withWorld({}, async ({ world, tree }) => {
      const before = snapshot(tree);
      const hub = await oneHost(world, pathsOf(m));
      try {
        const text = textOf(m, hub);
        world.chains[SEP].opts.errorFor = (method) => (method === 'eth_call' ? text : undefined);
        const r = await record(tree, hub.url, ['--execute']);
        assert.equal(r.status, 2, `exit 2: ${r.out}`);
        assert.match(r.out, REFUSED, r.out);
        for (const s of secretsOf(m)) assertNoRun(r, s, what);
        if (kept) assert.ok(r.out.includes(kept), `the refusal keeps "${kept}": ${r.out}`);
        if (text.startsWith('http')) assert.ok(r.out.includes(hub.host), `the URL keeps its host: ${r.out}`);
        assertNothingWritten(before, tree, what);
      } finally { await hub.close(); }
    });
  });
}

// ══ R2b-2m, ruling 9: the EIP-7702 designator matched letter case aside; any other 0xef answer a failed read ════════
// Carried from R2b-2l round 2: record-generation matched /^0xef0100[0-9a-fA-F]{40}$/ in lower case only, so "0xEF0100"
// and a delegate address read as code, and so did any other answer starting with 0xef. Lead's ruling 9 (2026-12-12):
// the designator is matched case-insensitively ("0xEF0100" and 40 hex digits is an EOA with a delegation: no code, the
// refusal the lower-case designator gets), and any other eth_getCode answer starting with 0xef, letter case aside, is a
// failed read, never code (EIP-3541 forbids deploying code that starts with 0xef): refused (exit 2), the successor
// named, nothing written, the answer never printed. The node answers it for the return receiver, a successor on
// Sepolia; the tails are drawn at run time.
const efTail = (n) => randomBytes(n).toString('hex');
/** The record (--execute) of a world whose node answers `code` for the return receiver; whether its files are unchanged. */
async function recordWithCode(code) {
  let out = null;
  await withWorld({
    mutateWorld: (w) => { w.chains[SEP].opts.getCode = (address, truth) => (address === lc(NEW.RETURN_RECEIVER) ? code : truth); },
    witness: async (urls) => assert.equal(await rpcCall(urls[SEP], 'eth_getCode', [NEW.RETURN_RECEIVER, 'latest']), code, 'fixture: the node answers the code under test'),
  }, async ({ urls, tree }) => {
    const before = snapshot(tree);
    const r = await record(tree, urls, ['--execute']);
    let unchanged = true;
    try { assertNothingWritten(before, tree, 'written?'); } catch { unchanged = false; }
    out = { r, unchanged };
  });
  return out;
}
const refusalLine = (r) => r.out.split('\n').find((l) => REFUSED.test(l)) ?? null;

const DESIGNATORS_ANY_CASE = [
  ['"0xEF0100" and a delegate address in lower-case hex digits', `0xEF0100${lc(STRANGER).slice(2)}`],
  ['"0xEF0100" and a delegate address in upper-case hex digits', `0xEF0100${STRANGER.slice(2).toUpperCase()}`],
  ['"0xeF0100" (mixed case) and a delegate address', `0xeF0100${lc(STRANGER).slice(2)}`],
];
test('R2b-2m ruling 9: record-generation refuses a successor whose eth_getCode answer is an EIP-7702 designator in any letter case ("0xEF0100", "0xeF0100", the address in either case) with the refusal the lower-case designator gets: no code, the successor named, nothing written', async () => {
  const control = await recordWithCode(`0xef0100${lc(STRANGER).slice(2)}`);
  assert.equal(control.r.status, 2, `control: the lower-case designator is refused (exit 2): ${control.r.out}`);
  const expected = refusalLine(control.r);
  assert.ok(expected && /no code/.test(expected), `control: the lower-case designator's refusal says there is no code: ${control.r.out}`);
  assert.ok(control.unchanged, 'control: nothing written');
  for (const [what, code] of DESIGNATORS_ANY_CASE) {
    assert.match(code, /^0xef0100[0-9a-f]{40}$/i, `fixture: ${what} is a designator, letter case aside`);
    const { r, unchanged } = await recordWithCode(code);
    assert.equal(r.status, 2, `${what}: exit 2: ${r.out}`);
    assert.equal(refusalLine(r), expected, `${what}: the refusal the lower-case designator gets: ${r.out}`);
    assert.ok(unchanged, `${what}: nothing written`);
  }
});

// [what, draw returning [the answer, the part of it that must not be printed]]
const EF_ANSWERS = [
  ['0xef0100 then 21 bytes (longer than a delegation designator)', () => { const t = efTail(21); return [`0xef0100${t}`, t]; }],
  ['0xef0100 then 19 bytes (shorter than a delegation designator)', () => { const t = efTail(19); return [`0xef0100${t}`, t]; }],
  ['0xef0101 then 20 bytes (another prefix)', () => { const t = efTail(20); return [`0xef0101${t}`, t]; }],
  ['"0xEF0100" then 21 bytes in upper-case hex digits', () => { const t = efTail(21).toUpperCase(); return [`0xEF0100${t}`, t]; }],
  ['0xef00 then an EOF container\'s bytes (EIP-3540)', () => { const t = efTail(24); return [`0xef0001${t}`, t]; }],
  ['0xef then 32 bytes', () => { const t = efTail(32); return [`0xef${t}`, t]; }],
  ['"0xEF" alone', () => ['0xEF', null]],
];
for (const [what, drawCode] of EF_ANSWERS) {
  test(`R2b-2m ruling 9: record-generation refuses a successor whose eth_getCode answer is ${what}: a failed read, never code; it names the successor, prints no part of the answer and writes nothing`, async () => {
    const [code, secret] = drawCode();
    assert.match(code, /^0xef/i, 'fixture: an answer starting with 0xef');
    assert.doesNotMatch(code, /^0xef0100[0-9a-f]{40}$/i, 'fixture: not a delegation designator');
    const { r, unchanged } = await recordWithCode(code);
    assert.equal(r.status, 2, `${what}: exit 2, never read as code: ${r.out}`);
    assert.match(r.out, REFUSED, `${what}: "${NAME}: refused: <reason>": ${r.out}`);
    assert.ok([NEW.RETURN_RECEIVER, 'RETURN_RECEIVER'].some((n) => lc(r.out).includes(lc(n))), `${what}: the refusal names the successor: ${r.out}`);
    if (secret) {
      for (let i = 0; i + 16 <= secret.length; i++) assert.ok(!lc(r.out).includes(lc(secret.slice(i, i + 16))), `${what}: 16 hex digits of the answer are printed: ${r.out}`);
    }
    assert.ok(unchanged, `${what}: nothing written`);
  });
}
