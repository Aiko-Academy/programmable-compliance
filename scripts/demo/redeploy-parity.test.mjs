// SPDX-License-Identifier: AGPL-3.0
// Witness of scripts/demo/redeploy-parity.mjs (unit R2b-2 of the plan, "parity reader and discovery", read only) for
// the neutral-tag corridor generation. The two chains are stub JSON-RPC servers made by the test (no network, no local
// chain). They answer the getters of the corridor sources (test-layerzero/, abi/), the LayerZero endpoint and message
// libraries, storage words and event logs, from a state the test sets; an unknown function reverts, as a contract
// without a fallback does. The old generation carries the addresses the trackers record; the new one is synthetic.
// Run: node --test scripts/demo/redeploy-parity.test.mjs
//
// Readings of the contract (PLAN.md section 3, R2b-2), stated so a reviewer can contest them:
// - Name: the plan's name is replaced by redeploy-parity under the repository's English-names rule (naming N23), and the
//   output prefix follows the script name like every neighbour (NAME below, one line to change).
// - Fixture seam: the script reads the tree named by PC_ROOT (the house convention of live-pass-launcher.mjs), else its
//   own tree: <root>/test-layerzero/deployments-leg/redeploy-neutral-tag.json (the pin), <root>/test-layerzero/
//   deployments-leg/fx-corridor.json (private tracker), <root>/deployments/fx-corridor.json (public tracker) and
//   <root>/vlei/sorties/config-verificateur.json (the AID of the new root, as R2b-9 reads it).
// - Pin shape, as R2b-1 writes it (built here by pinFile()): { generation, pinned_at, source_commit, predecessor:
//   { "11155111": { NAME: address }, "421614": {...} }, successor: { "11155111": { NAME: address | null }, ... } };
//   successor keys are the ten replaced contracts, reused ones appear under predecessor only.
// - Output: the last stdout line is "<NAME>: 0 difference" or "<NAME>: N difference(s)"; a named difference is another
//   output line that names the getter or the contract. Exit 0, 1 on a difference, 2 on an RPC or reference error (a
//   silent RPC is not a pass).
// - "Every getter" means configuration: runtime state (lastRefusal, lastFailure, supply, counters) differs between an
//   old contract in service and a fresh one and is not a difference; nor is a value bound to the contract's own address
//   (domainSeparator).
// - --discover and --snapshot run in phase 0 of the runbook, before any successor exists: they exit 0 with every
//   successor null. --partial runs after every step: a check that needs a successor still null, or a policy not yet in
//   the new list (a prefix of the model's), is pending, not a difference.
// - The discovery file is judged without a fixed layout: each discovered fact must link, in one record or one path,
//   the contract it was read on (its address; a policy may instead be named by its role, a chain by its id) to its
//   values, and only the final replayed state is listed (a key, verifier or composer switched off is absent).
// Readings added by unit R2b-2b (four ways to print 0 difference while the chains differ), also open to contest:
// - eth_getCode: a result that is not a hex string (null, a number, "0xzz") is an RPC error, exit 2, wherever it is read,
//   the endpoint named by its host and the call by its method. In the creation-block bisection, a "no code" at the block
//   before the creation found is trusted only when a contract older than the corridor (the LayerZero endpoint or the
//   reused manager) has code at that block; otherwise the endpoint prunes state: exit 2, pointing to an archive endpoint.
// - A log returned for a queried topic and address that does not decode is an error, exit 2, naming the contract (its
//   address or its pin name) and the topic (the event name or its topic hash); it is never dropped.
// - --after <chain id>:<block>, at most once per chain, in the modes that compare (final, --partial, --against); with
//   --discover or --snapshot it is a usage error. The reader keeps its read block behind the head and refuses,
//   exit 2, naming the chain and the given block, while that read block is below the given block; at or above it the run
//   is unchanged. The operator takes the block from the step log's footer (block_after). Any other form is a usage error.
// Readings added by unit R2b-2c (the last ways to read a broken answer as a fact), also open to contest:
// - An RPC error, here as in R2b-2b, is exit 2 with the endpoint named by its host only; for eth_call the message also
//   names the method and the contract called (its address, or its pin name where it has one).
// - eth_call: a result that is not a hex string (null, a number, an object, "0xzz") is an RPC error wherever it is read,
//   a probe of a policy's kind included; it is never a revert. "0x" is a revert (no such getter) only when the address
//   called has code at the block read; "0x" from an address without code there (a wrong address, pruned state) is an RPC
//   error. A contract whose fallback answers "0x" to a function it does not have still reads as "no such getter".
// - eth_getStorageAt: a result that is not "0x" and 64 hex digits (null, a number, "0x", a shorter or longer string) is
//   an RPC error, naming the method.
// - The read block is the head minus 8: --after <chain>:<head - 8> passes and --after <chain>:<head - 7> is refused.
// - The three witness probes of a creation block (the address at hi - 1 and at hi, the LayerZero endpoint at hi - 1) go
//   out in one JSON-RPC batch request, so that one backend answers all three. The batch answer is matched by id, in any
//   order (JSON-RPC 2.0, section 6); an id without its answer, an answer with an error member, or an answer that is not a
//   list is an RPC error.
// Readings added by unit R2b-2d (the kind probes, the receive ULN exception of owner batch 19), also open to contest:
// - A kind probe answered with hex data that does not decode to the probed function's return type (one byte, a dynamic
//   answer cut short, another function's answer, an address word above 160 bits) is an RPC error, exit 2, naming the
//   chain (its id), the policy (its address) and the function probed, even where a later probe would name the kind.
//   "other" stays the kind of a policy whose every probe reverted cleanly (an execution revert) and, as R2b-2c reads it,
//   of a contract with code whose fallback answers "0x"; a probe answered with data that decodes names its kind whatever
//   the value.
// - The receive ULN exception: the tracker's live wiring block for a chain is the public tracker's wiring.source or
//   wiring.destination whose chainId is that chain; R2b-10 writes the field there as the number 0 beside a dated note
//   (deployments/fx-corridor.json, wiring.destination). The line that names the exception carries the chain id, both
//   adapters' addresses and the words "0 inherited, 255 explicit, by the tracker's dated note". The field in another
//   block or on the other chain's block, or a value other than the number 0, gives no exception; a value other than 0 or
//   255 is never a pass (exit 1 or 2). Whether the field on the Sepolia block would except a Sepolia pair at 0 against
//   255 is left open (R2b-10 round 2 carried "limited to the receive count on the destination side"): no test asks it.
// - The probe cache (a probe failed on an RPC error is not kept) has no effect the command line can show: every RPC error
//   ends the run with exit 2. No test here; a question for the lead.
// Readings added by unit R2b-2e (the reviews of R2b-2d: the exception read the raw configs and the field alone), also
// open to contest:
// - Besides R2b-2d's conditions, the exception needs the OLD destination adapter's effective receive config, the one the
//   receive library merges with LayerZero's default (getUlnConfig(old adapter, the Sepolia eid 40161) on the receive
//   library the endpoint names for it, at the block read), at optional DVN count 0 with an empty optional list. A default
//   that gained an optional DVN at or before the block read is a difference, with no exception line; a default that
//   changes after the block read does not move the run (every state read of a chain is made at one block). The stub
//   answers that config by remote eid and block, through getUlnConfig and through the endpoint's getConfig alike.
// - wiring.destination.adapter must be the pin's predecessor RECV_ADAPTER_EUR; addresses compare without regard to case
//   (the trackers mix checksummed and lower-case forms). Another address, the successor, or no adapter: no exception.
// - wiring.destination.chainId must be 421614: the Sepolia chain id there, or none, gives no exception.
// Readings added by unit R2b-2j (the lead's rulings of 2026-12-12), also open to contest:
// - The success lines of --snapshot and --discover --out name the file written through shownPath() (its basename when
//   that is a plain .json name, a withheld text otherwise), never its folder; the last stdout line still starts with
//   "redeploy-parity: " and says "written".
// - The pending marker cannot come from the chain: a getter answering "pending:<NAME>" is compared as any other value.
//   In final mode nothing is pending: a fact that waits for a successor not recorded is a difference.
// - The lead's ruling on the tester's Q2: an eth_call result that is not hex data of whole bytes, and a log whose address
//   is not /^0x[0-9a-fA-F]{40}$/, are refused (exit 2), the log never dropped, the answer's text never printed. The
//   reader takes the endpoint from the adapters' endpoint() getter, never from the tracker's lzEndpointV2 (Q1: nothing
//   to pin here).
// Readings added by unit R2b-2l (the lead's ruling 9 of 2026-12-12), also open to contest:
// - short() reduces a URL to its host and keeps printable ASCII only, as record-generation's said() does: a server's
//   error text quoted in a refusal holds each character outside printable ASCII (a newline, ESC, DEL, C1 controls,
//   U+2028, U+202E) as "?", and the endpoint's URL it echoes as that URL's host, never its path. The texts here are
//   shorter than 90 characters: whether short() cuts at 90 as said() or at 200 as today is not pinned.
// - A log answered for a queried address whose topic0 is outside the queried set (another event's, or no topic at all)
//   is refused (exit 2), never dropped; so is a log whose removed field is present and not a boolean ("false", "true",
//   0, 1, null). A log answered with removed true is still dropped (a log of a reorganised block), and a log whose
//   topic0 is in the queried set but is another kind's event (ComposerSet at the gate) is still not that contract's
//   event: both are pinned as controls. A log without a removed field is kept and compared, as a log with removed
//   false is (nodes may omit the field; the lead's ruling on Q5).
// Readings added by R2b-2l round 2 (S3 of the security review of 239cb9e9, the lead's ruling of 2026-12-12):
// - short() is the one filter of the three readers: each PC_RPC value keeps its host; its whole URL, its path, each
//   path segment and each query value of 8 characters or more are withheld wherever they appear in a node's text, the
//   longest first (two endpoints on one host and port, one URL a prefix of the other, leak nothing); then printable
//   ASCII only, 200 characters at most. The refusal keeps the rest of the text ("invalid API key", "rejected key", the
//   host of an echoed URL). The two endpoints are served by one stub server that routes by path and query.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface, AbiCoder, keccak256, toUtf8Bytes, zeroPadValue, ZeroAddress, ZeroHash, toBeHex, id as hashOf } from 'ethers';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(RACINE, 'scripts', 'demo', 'redeploy-parity.mjs');
const NAME = 'redeploy-parity';
const ABI = AbiCoder.defaultAbiCoder();

const lc = (a) => String(a).toLowerCase();
const SEP = 11155111;
const ARB = 421614;
const EID = { [SEP]: 40161, [ARB]: 40231 };
const T = '0xa9059cbb'; // transfer(address,uint256)
const TF = '0x23b872dd'; // transferFrom(address,address,uint256)

// A keyed provider carries its key in the URL path: the stubs' URLs do too, and no output or written file may show it.
const SECRET = ['KEY', 'do', 'not', 'print', '0123456789', 'parity'].join('');

// ── the old generation and the reused contracts, as the trackers record them (case as there) ──────────────────────
const OLD = {
  W_S: '0x738DE4A03a18891e07Ff001323cA4d150d4B2C84', // wEURX_PolicyWrapper
  A_S: '0x6ad8F75cfef4BA21499106acE487c3273902eD91', // SRC_ADAPTER_FX
  RR: '0xf17029e6129C3dAc1DE2663f3e8761ef45FE6Cc4', // RETURN_RECEIVER
  G: '0xE833f363AbB0f601eA3d0Fcbb871C1cC589f236B', // BeneficiaryMirrorGate
  VS: '0x76D62740b6109b7F45249053aa70d51eF83D5280', // source VleiAttestationPolicy
  W_R: '0x85711D76479fcB145Fa98de4322CA361b129BAe0', // wEURX_reception_PolicyWrapper
  W_SGD: '0xd8b0f8795141a0B2736BeF452726A39d55638f40', // wSGDX_delivery_PolicyWrapper
  A_D: '0xbC2060BE78E637E16cD09a856dF2eE2534A59a80', // RECV_ADAPTER_EUR
  C: '0x36145Dd3E3b8f5dFa4b4044B1d80Ee5c5b9f356a', // COMPOSER_ARBITRUM_FX
  VD: '0x4172b03746B6C480278AD0394B2a9790181C8b78', // destination VleiAttestationPolicy
};
const R = {
  EURX_S: '0x9731d7b334612e71cf79d3bd37b5e94499cba818', // lower case in the private tracker, checksummed in the public one
  EURX_S_PUBLIC: '0x9731D7b334612e71cf79D3bD37b5e94499cBa818',
  SEAL_S: '0x8b924387CB4425B5Bf171AC3235EBfFB670B9Db0',
  IDS_S: '0x279f48B33cAe3C886A795275AEbfb270CEf7320c',
  "CREDS_S": "0xF6D517Bf9FeaddCA12D2eE3cE77619938C184688",
  EXT_S: '0x7828990979591e8A0fCBf5EBc62270Ca6dbc5F1C',
  MGR_S: '0x9b4Abe496A3F387d2D7723915844C9bEF96C7a26',
  RC_S: '0x650139Ae7041EB5f1ecaE9FfeA9fEDab6f4cCaeC',
  EB_S: '0xB00C6179b72B5D47FaB2B0839d16c122F08E3627',
  TV_S: '0x6fC68FcA0f9FcAe4fCd3D2C36b5D05323EeF85f4',
  SAN_S: '0xE01A715f3C9bF529f50d93561ec9Ac369fe53376',
  ROOTS_S: '0xf3E3218B2E7d17d84F02537C80F57578253CbfBC',
  SANV_S: '0xc96236393530cDF4F54F20C6BB02160Bec3Fa1ee',
  EURX_D: '0x939731bADd5c55070f563CD0a5293e835586C91F',
  SGDX: '0x48660bd73791264d1ced1b3451e313a85d58c15b',
  USDX: '0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0',
  SEAL_D: '0x50656CE806dC4cC840cF1f849063a02427526FB1',
  IDS_D: '0x8D244A136C84B1BDeeA15dAF5E05df8034AFb1eb',
  "CREDS_D": "0xa7AC0D11A3cefB1e1AA85622b39a517ACaC6E84b",
  EXT_D: '0x164d1B0bB4a878827b2Df525e0192EE01a5F2ad3',
  MGR_D: '0x21AD6DC26A2F727A7b329cEB1279Ffe64e2AC269',
  RC_D: '0x125EbDCF73B39a8fb28DC49024d34083FC9eC9f3',
  EB_D: '0x481f3a553F5481553A6a8dA1D5708A4c91f9aD78',
  TV_D: '0x73f7587bed5c0988dBA9513e61CACa2016edD98e',
  SAN_D: '0xF06E68B2ba0596b6b5aceaf14A73e2df46D51057',
  ROOTS_D: '0x68A4a9172e4858BA8cF2fb714EcEB7CEf1528C44',
  SANV_D: '0x7918B97EbDdA55b65Bfb0224BBc65a0Fab8f1519',
  ROUTER: '0x101F443B4d1b059569D643917553c771E1b9663E',
  EP: '0x6EDCE65403992e310A62460808c4b910D972f10f',
  SAFE: '0x1C3467fa81202766C949433b1131f2f3eA41B8B7',
  V1: '0x87aa85fc706B9DFe39482787edc4450dCd9C0CD6',
};
// The LayerZero pathway, as the public tracker's "wiring" block pins it.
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
// Two conduit candidates that live in one place only: inside a sentence of the private tracker, and in the public
// tracker's history. A scan of "every address of both trackers" finds them; a scan of contracts{} does not.
const RR_V3 = '0x4e6d56d8f40B06fE3dF48B271328Cbed1aeBF983';
const RR_GEN1 = '0xeCD17DCe61F0d62452a8add68241b093E1b243fb';

// ── synthetic values: the new generation, the signer, keys, retired entries ──────────────────────────────────────
const syn = (tag, i) => '0x' + tag + i.toString(16).padStart(40 - tag.length, '0');
const NEW = {
  W_S: syn('c0de', 1), A_S: syn('c0de', 2), RR: syn('c0de', 3), G: syn('c0de', 4), VS: syn('c0de', 5),
  W_R: syn('c0de', 6), W_SGD: syn('c0de', 7), A_D: syn('c0de', 8), C: syn('c0de', 9), VD: syn('c0de', 10),
};
const S = syn('5161', 1); // the one signer S: owner of every reused contract and of both generations
const QUOTE_SIGNER = syn('beef', 1);
const SINK = syn('beef', 2);
const PARTY = syn('beef', 3);
const K1 = syn('feed', 1);
const K2 = syn('feed', 2);
const K3 = syn('feed', 3); // mirrored, then switched off: never discovered
const V_OLD = syn('dead', 1); // a verifier set, then unset
const RETIRED_S = syn('dead', 2); // a composer registered, then removed, on the old source adapter
const RETIRED_D = syn('dead', 3); // same on the old destination adapter
const O1 = hashOf('fixture-org-one');
const O2 = hashOf('fixture-org-two');
const OLD_ROOT = '0x' + '0d'.repeat(32);
// The new root: an AID and its keccak256, both read from the public tracker (pinned_root_aid, pinned_root_keccak256),
// an independent witness of the convention keccak256(utf8(AID)).
const NEW_AID = 'EN1XCUaHSyD1jyL2KE_CaSw5teI2KHtQqE_8f-X8P-vQ';
const NEW_ROOT = '0x91e842c42d075f74474f4d818c6204664c073141712a384ecc9555ea9472b686';
const TERMS = '0xf0d0eeff51175590b4e985e4386fd5a8003f8cb597244e3e4206d4e717bfa71f';
const DISPUTE = '0x88ea7df5eceeafe877dbbe7de2753f280ae89396fb34e11a004ea1f459d6664d';
const LIST_ID = hashOf('demo-sanctions-v1');
const CODES = ['customer-due-diligence', 'sanctions-screening', 'transaction-threshold'];
const LEG = [hashOf('from'), hashOf('to'), hashOf('amount')];
const PARAMS = { rc: [], eb: LEG, tv: [], san: LEG, vlei: LEG };

const HEAD = { [SEP]: 12_200_000, [ARB]: 331_000_000 };
const COMPOSERS_FROM = { [SEP]: 11_935_064, [ARB]: 320_119_792 }; // the public tracker's composersFromBlock

// ── the contracts' read surface ──────────────────────────────────────────────────────────────────────────────────
const abiJson = (n) => {
  const j = JSON.parse(readFileSync(join(RACINE, 'abi', `${n}.json`), 'utf8'));
  return new Interface(Array.isArray(j) ? j : j.abi);
};
const ULN = 'tuple(uint64 confirmations, uint8 requiredDVNCount, uint8 optionalDVNCount, uint8 optionalDVNThreshold, address[] requiredDVNs, address[] optionalDVNs)';
const IFACE = {
  wrapper: abiJson('PolicyWrapperOZ4'),
  adapter: abiJson('ComplianceOFTAdapter'),
  rr: abiJson('ReturnReceiver'),
  composer: abiJson('ArrivalComposerFX'),
  vlei: abiJson('VleiAttestationPolicy'),
  // test-layerzero/AtelierPolicies.sol: AtelierPolicyManager
  manager: new Interface([
    'function owner() view returns (address)',
    'function getPolicies(address target, bytes4 selector) view returns (address[])',
    'function getPolicyParameterNames(address target, bytes4 selector, address policy) view returns (bytes32[])',
    'function getExtractor(bytes4 selector) view returns (address)',
    'function isAttached(address target) view returns (bool)',
    'function policyVersion(address target) pure returns (uint64)',
    'function policyVersionLabel(address) pure returns (string)',
    'function policyDescriptor(address, bytes4) pure returns (bytes32)',
    'function isActive(address, bytes4) pure returns (bool)',
    'function scopeOf(address) pure returns (bytes4[])',
    'function getTargetDefaultAllow(address) pure returns (bool, bool)',
  ]),
  // AtelierRequiredChecksPolicy
  rc: new Interface([
    'function owner() view returns (address)',
    'function policyEngine() view returns (address)',
    'function requiredChecks(address target) view returns (string[])',
    'function supportsInterface(bytes4) pure returns (bool)',
  ]),
  // AtelierEnvelopeBindingPolicy
  eb: new Interface([
    'function owner() view returns (address)',
    'function policyEngine() view returns (address)',
    'function binding(address target) view returns (tuple(bool enabled, uint32 ttl, uint32 skew, bool singleUse))',
    'function isRange(address target) view returns (bool)',
    'function isConsumed(bytes32 key) view returns (bool)',
    'function BINDING_DOMAIN() view returns (bytes32)',
    'function BINDING_RANGE_DOMAIN() view returns (bytes32)',
    'function supportsInterface(bytes4) pure returns (bool)',
  ]),
  // TestAttestationValidatorPolicy
  tv: new Interface([
    'function owner() view returns (address)',
    'function policyManager() view returns (address)',
    'function seal() view returns (address)',
    'function supportsInterface(bytes4) pure returns (bool)',
  ]),
  // AtelierZkSanctionsWrapperPolicy
  san: new Interface([
    'function owner() view returns (address)',
    'function policyManager() view returns (address)',
    'function verifier() view returns (address)',
    'function KIND_ZK() view returns (uint8)',
    'function MAX_LISTS() view returns (uint256)',
    'function ZK_CODE() view returns (bytes32)',
    'function isConduit(address subject, address account) view returns (bool)',
    'function consumed(bytes32) view returns (bool)',
    'function listsOf(address subject) view returns (tuple(address roots, bytes32 listId, uint32 maxRootAge, string label)[])',
    'function configOf(address subject) view returns (tuple(bool enabled, bool rangeMode))',
    'function supportsInterface(bytes4) pure returns (bool)',
  ]),
  // BeneficiaryMirrorGate
  gate: new Interface([
    'function relayer() view returns (address)',
    'function foreignChainId() view returns (uint256)',
    'function arrivalSeal() view returns (address)',
    'function arrivalWrapper() view returns (address)',
    'function ttl() view returns (uint32)',
    'function skew() view returns (uint32)',
    'function transitMargin() view returns (uint32)',
    'function quoteLen() view returns (uint16)',
    'function keyActive(bytes32 orgId, address key) view returns (bool)',
    'function thresholdOf(bytes32 orgId) view returns (uint256)',
    'function requireValid(address payer, uint256 amountLD, address to, bytes composeMsg, bytes proofs) view',
    'event KeyMirrored(bytes32 indexed orgId, address indexed key, bool active)',
    'event ThresholdMirrored(bytes32 indexed orgId, uint256 threshold)',
  ]),
  // LayerZero EndpointV2 (MessageLibManager and EndpointV2 public getters)
  endpoint: new Interface([
    'function eid() view returns (uint32)',
    'function delegates(address oapp) view returns (address)',
    'function getSendLibrary(address sender, uint32 dstEid) view returns (address)',
    'function isDefaultSendLibrary(address sender, uint32 dstEid) view returns (bool)',
    'function getReceiveLibrary(address receiver, uint32 srcEid) view returns (address lib, bool isDefault)',
    'function defaultSendLibrary(uint32 eid) view returns (address)',
    'function defaultReceiveLibrary(uint32 eid) view returns (address)',
    'function isSupportedEid(uint32 eid) view returns (bool)',
    'function receiveLibraryTimeout(address receiver, uint32 eid) view returns (address lib, uint256 expiry)',
    'function getConfig(address oapp, address lib, uint32 eid, uint32 configType) view returns (bytes)',
    'function isRegisteredLibrary(address lib) view returns (bool)',
    'function lzToken() view returns (address)',
    'function nativeToken() view returns (address)',
  ]),
  // SendUln302 (UlnBase, SendLibBase)
  sendlib: new Interface([
    `function getAppUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`,
    `function getUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`,
    'function executorConfigs(address oapp, uint32 eid) view returns (uint32 maxMessageSize, address executor)',
    'function getExecutorConfig(address oapp, uint32 remoteEid) view returns (tuple(uint32 maxMessageSize, address executor))',
    'function treasury() view returns (address)',
  ]),
  // ReceiveUln302 (UlnBase)
  recvlib: new Interface([
    `function getAppUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`,
    `function getUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`,
  ]),
  token: new Interface([
    'function name() view returns (string)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
    'function totalSupply() view returns (uint256)', 'function balanceOf(address) view returns (uint256)',
  ]),
  generic: new Interface(['function owner() view returns (address)']),
};

class RpcError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data; }
}
const reverted = () => new RpcError(3, 'execution reverted', '0x');
const DOMAIN_TYPEHASH = hashOf('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)');
const domainOf = (name, version, chainId, addr) => keccak256(ABI.encode(['bytes32', 'bytes32', 'bytes32', 'uint256', 'address'],
  [DOMAIN_TYPEHASH, hashOf(name), hashOf(version), chainId, addr]));
const ERC165 = '0x01ffc9a7';
const ZERO_ULN = [0, 0, 0, 0, [], []];
const rawUln = (id) => [2, 2, 255, 0, WIRE[id].dvns.map(lc), []]; // as set by the application (optional: none, explicit)
const effUln = (id) => [2, 2, 0, 0, WIRE[id].dvns.map(lc), []]; // as merged by the library

// The last event of a contract, up to the block read.
const lastEvent = (k, name, pred) => k.ch.events.filter((e) => e.address === k.addr && e.name === name && e.block <= k.block && pred(e))
  .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex).pop();

const KIND = {
  wrapper: {
    name: (s) => [s.name], symbol: (s) => [s.symbol], decimals: (s) => [s.decimals], totalSupply: (s) => [s.totalSupply],
    balanceOf: () => [0n], allowance: () => [0n], owner: (s) => [s.owner], policyManager: (s) => [s.manager],
    paused: (s) => [s.paused], underlying: (s) => [s.underlying],
    isRestricted: (s, [a], k) => [lastEvent(k, 'AddressRestricted', (e) => lc(e.args[0]) === lc(a))?.args[1] ?? false],
    frozenOf: (s, [a], k) => [lastEvent(k, 'BalanceFrozen', (e) => lc(e.args[0]) === lc(a))?.args[1] ?? 0n],
  },
  manager: {
    owner: (s) => [s.owner],
    getPolicies: (s, [t, sel]) => [s.lists[lc(t)]?.[lc(sel)] ?? []],
    getPolicyParameterNames: (s, [t, sel, p]) => [s.params[lc(t)]?.[lc(sel)]?.[lc(p)] ?? []],
    getExtractor: (s) => [s.extractor],
    isAttached: (s, [t]) => [!!s.attached[lc(t)]],
    policyVersion: () => [1n], policyVersionLabel: () => ['atelier'], policyDescriptor: () => [ZeroHash],
    isActive: () => [true], scopeOf: () => [[]], getTargetDefaultAllow: () => [false, false],
  },
  rc: {
    owner: (s) => [s.owner], policyEngine: (s) => [s.engine],
    requiredChecks: (s, [t]) => [s.codes[lc(t)] ?? []],
    supportsInterface: (s, [i]) => [lc(i) === ERC165],
  },
  eb: {
    owner: (s) => [s.owner], policyEngine: (s) => [s.engine],
    binding: (s, [t]) => [s.cfg[lc(t)] ?? [false, 0, 0, false]],
    isRange: (s, [t]) => [!!s.range[lc(t)]],
    isConsumed: () => [false],
    BINDING_DOMAIN: () => [hashOf('LegBinding/v2')], BINDING_RANGE_DOMAIN: () => [hashOf('LegBinding/range/v1')],
    supportsInterface: (s, [i]) => [lc(i) === ERC165],
  },
  tv: {
    owner: (s) => [s.owner], policyManager: (s) => [s.manager], seal: (s) => [s.seal],
    supportsInterface: (s, [i]) => [lc(i) === ERC165],
  },
  san: {
    owner: (s) => [s.owner], policyManager: (s) => [s.manager], verifier: (s) => [s.verifier],
    KIND_ZK: () => [2], MAX_LISTS: () => [4n], ZK_CODE: () => [hashOf('sanctions-zkp-public')],
    isConduit: (s, [sub, a]) => [!!s.conduits[lc(sub)]?.has(lc(a))],
    consumed: () => [false],
    listsOf: (s, [sub]) => [s.lists[lc(sub)] ?? []],
    configOf: (s, [sub]) => [s.cfg[lc(sub)] ?? [false, false]],
    supportsInterface: (s, [i]) => [lc(i) === ERC165],
  },
  vlei: {
    owner: (s) => [s.owner], policyManager: (s) => [s.manager],
    configOf: (s, [sub]) => [s.cfg[lc(sub)] ?? [false, 0, 0, 0, ZeroHash, ZeroHash, 0, ZeroHash]],
    isVerifier: (s, [v], k) => [lastEvent(k, 'VerifierSet', (e) => lc(e.args[0]) === lc(v))?.args[1] ?? false],
    isConduit: (s, [sub, a]) => [!!s.conduits[lc(sub)]?.has(lc(a))],
    consumed: () => [false],
    ROLE_OOR: () => [1], ROLE_ECR: () => [2], ROLE_AGENT: () => [3], SIDE_FROM: () => [0], SIDE_TO: () => [1],
    VLEI_ATTESTATION_TYPEHASH: () => [hashOf('VleiAttestation(fixture)')],
    domainSeparator: (s, a, k) => [domainOf('VleiAttestationPolicy', '2', k.ch.id, k.addr)],
    supportsInterface: (s, [i]) => [lc(i) === ERC165],
  },
  adapter: {
    owner: (s) => [s.owner], endpoint: (s) => [s.endpoint], token: (s) => [s.wrapper], policyWrapper: (s) => [s.wrapper],
    underlyingToken: (s) => [s.underlying], beneficiaryGate: (s) => [s.gate],
    composers: (s, [x], k) => [lastEvent(k, 'ComposerSet', (e) => lc(e.args[0]) === lc(x))?.args[1] ?? false],
    peers: (s, [eid]) => [s.peers[Number(eid)] ? zeroPadValue(s.peers[Number(eid)], 32) : ZeroHash],
    isPeer: (s, [eid, p]) => [lc(s.peers[Number(eid)] ? zeroPadValue(s.peers[Number(eid)], 32) : ZeroHash) === lc(p)],
    enforcedOptions: (s, [eid, type]) => [s.options[Number(eid)]?.[Number(type)] ?? '0x'],
    approvalRequired: () => [true], sharedDecimals: () => [6], decimalConversionRate: () => [10n ** 12n],
    msgInspector: () => [ZeroAddress], preCrime: () => [ZeroAddress], oftVersion: () => ['0x02e49c2c', 1n], oAppVersion: () => [1n, 2n],
    SEND: () => [1], SEND_AND_CALL: () => [2], nextNonce: () => [0n], oApp: (s, a, k) => [k.addr], stagedContextOf: () => ['0x'],
    inboundComposer: () => [ZeroAddress], inboundAmount: () => [0n],
    allowInitializePath: (s, [o]) => [lc(s.peers[Number(o[0])] ? zeroPadValue(s.peers[Number(o[0])], 32) : ZeroHash) === lc(o[1])],
  },
  rr: {
    endpoint: (s) => [s.endpoint], adapter: (s) => [s.adapter], wrapper: (s) => [s.wrapper], owner: (s) => [s.owner],
    trustedComposer: (s) => [s.trustedComposer], lastFailure: (s) => [s.lastFailure], pending: () => [ZeroAddress, 0n],
  },
  composer: {
    ...Object.fromEntries(['endpoint', 'adapter', 'wrapperEur', 'wrapperSgd', 'eurToken', 'sgdToken', 'router', 'poolFee', 'usdToken',
      'feeEurUsd', 'feeUsdSgd', 'quoteSigner', 'maxDeviationBps', 'complianceAdmin', 'rescueDelay', 'minReturnReceiveGas',
      'minReturnComposeGas', 'returnReceiver', 'operator', 'surplusSink', 'lastRefusal', 'rescueCount'].map((n) => [n, (s) => [s[n]]])),
    quoteUsed: () => [false], refusals: () => [ZeroAddress, 0, 0, 0n], rescues: () => [ZeroAddress, ZeroAddress, 0n, ZeroHash, 0n, false],
    surplus: () => [0n], ROUTE_DIRECT: () => [0], ROUTE_USD_PIVOT: () => [1], STATE_NONE: () => [0], STATE_REFUSED: () => [1], STATE_RETURNED: () => [2],
    domainSeparator: (s, a, k) => [domainOf('FXQuote', '1', k.ch.id, k.addr)],
  },
  gate: {
    ...Object.fromEntries(['relayer', 'foreignChainId', 'arrivalSeal', 'arrivalWrapper', 'ttl', 'skew', 'transitMargin', 'quoteLen']
      .map((n) => [n, (s) => [s[n]]])),
    keyActive: (s, [org, key], k) => [lastEvent(k, 'KeyMirrored', (e) => lc(e.args[0]) === lc(org) && lc(e.args[1]) === lc(key))?.args[2] ?? false],
    thresholdOf: (s, [org], k) => [lastEvent(k, 'ThresholdMirrored', (e) => lc(e.args[0]) === lc(org))?.args[1] ?? 0n],
  },
  endpoint: {
    eid: (s) => [s.eid],
    delegates: (s, [o]) => [s.delegates[lc(o)] ?? ZeroAddress],
    getSendLibrary: (s, [o, eid]) => [sendOf(s, o, eid).lib],
    isDefaultSendLibrary: (s, [o, eid]) => [sendOf(s, o, eid).isDefault],
    getReceiveLibrary: (s, [o, eid]) => { const r = recvOf(s, o, eid); return [r.lib, r.isDefault]; },
    defaultSendLibrary: (s, [eid]) => [Number(eid) === s.remoteEid ? s.defaultSend : ZeroAddress],
    defaultReceiveLibrary: (s, [eid]) => [Number(eid) === s.remoteEid ? s.defaultRecv : ZeroAddress],
    isSupportedEid: (s, [eid]) => [Number(eid) === s.remoteEid],
    receiveLibraryTimeout: () => [ZeroAddress, 0n],
    getConfig: (s, [o, lib, eid, type], k) => [configBytes(k.ch, o, lib, eid, type, k.block)],
    isRegisteredLibrary: () => [true], lzToken: () => [ZeroAddress], nativeToken: () => [ZeroAddress],
  },
  sendlib: {
    getAppUlnConfig: (s, [o]) => [s.raw[lc(o)] ?? ZERO_ULN],
    getUlnConfig: (s, [o]) => [s.eff[lc(o)] ?? s.defEff],
    executorConfigs: (s, [o]) => s.exec[lc(o)] ?? [0, ZeroAddress],
    getExecutorConfig: (s, [o]) => [s.exec[lc(o)] ?? s.defExec],
    treasury: () => [ZeroAddress],
  },
  recvlib: {
    getAppUlnConfig: (s, [o]) => [s.raw[lc(o)] ?? ZERO_ULN],
    getUlnConfig: (s, [o, eid], k) => [effOf(s, o, eid, k.block)],
  },
  token: {
    name: (s) => [s.name], symbol: (s) => [s.symbol], decimals: (s) => [s.decimals], totalSupply: (s) => [s.totalSupply], balanceOf: () => [0n],
  },
  generic: { owner: (s) => [s.owner] },
};

function sendOf(s, o, eid) {
  if (Number(eid) !== s.remoteEid) throw reverted();
  return s.send[lc(o)] ?? { lib: s.defaultSend, isDefault: true };
}
function recvOf(s, o, eid) {
  if (Number(eid) !== s.remoteEid) throw reverted();
  return s.recv[lc(o)] ?? { lib: s.defaultRecv, isDefault: true };
}
function configBytes(ch, o, lib, eid, type, block) {
  const c = ch.contracts.get(lc(lib));
  if (!c || !['sendlib', 'recvlib'].includes(c.kind)) throw reverted();
  if (Number(type) === 1 && c.kind === 'sendlib') return ABI.encode(['tuple(uint32,address)'], [c.s.exec[lc(o)] ?? c.s.defExec]);
  if (Number(type) === 2) return ABI.encode([ULN], [c.kind === 'recvlib' ? effOf(c.s, o, eid, block) : c.s.eff[lc(o)] ?? c.s.defEff]);
  throw reverted();
}
// The effective (default-merged) receive ULN config of an application, as ReceiveUln302.getUlnConfig answers it.
// s.effHook(oapp, remote eid, block), set by a test, stands for LayerZero's default changing on one pathway from one
// block on (R2b-2e); without it the answer is the one the fixture laid, as before.
function effOf(s, o, eid, block) {
  return s.effHook?.(lc(o), Number(eid), block) ?? s.eff[lc(o)] ?? s.defEff;
}

// Solidity's layout of a short string in storage: the bytes left-aligned, the length times two in the last byte.
function shortWord(text) {
  const b = Buffer.from(toUtf8Bytes(text));
  if (b.length > 31) throw new Error('fixture: long strings are not modelled');
  return '0x' + b.toString('hex').padEnd(62, '0') + (b.length * 2).toString(16).padStart(2, '0');
}
const CODES_BASE = BigInt(keccak256(ABI.encode(['uint256'], [2])));

// ── the stub chains ──────────────────────────────────────────────────────────────────────────────────────────────
const toQ = (n) => '0x' + BigInt(n).toString(16);
const FAKE_CODE = '0x6080604052348015600f57600080fd5b50';
const TAGS = new Set(['latest', 'pending', 'safe', 'finalized']);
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
      const h = (x) => keccak256(toUtf8Bytes(`block-${ch.id}-${x}`));
      return {
        number: toQ(n), hash: h(n), parentHash: h(n - 1), timestamp: toQ(1_760_000_000 + n), nonce: '0x0000000000000000',
        difficulty: '0x0', totalDifficulty: '0x0', gasLimit: '0x1c9c380', gasUsed: '0x0', miner: ZeroAddress, extraData: '0x',
        baseFeePerGas: '0x1', logsBloom: '0x' + '00'.repeat(256), sha3Uncles: ZeroHash, stateRoot: ZeroHash,
        transactionsRoot: ZeroHash, receiptsRoot: ZeroHash, mixHash: ZeroHash, size: '0x0', transactions: [], uncles: [],
      };
    }
    case 'eth_getCode': {
      // opts.getCode(address, block, truth) stands for an endpoint that answers otherwise (pruned state, two nodes)
      const c = ch.contracts.get(lc(params[0]));
      const block = at(params[1]);
      const truth = c && c.created <= block ? FAKE_CODE : '0x';
      return ch.opts.getCode ? ch.opts.getCode(lc(params[0]), block, truth) : truth;
    }
    case 'eth_getBalance': case 'eth_getTransactionCount': return '0x0';
    case 'eth_call': {
      // opts.call({ to, selector, block }, truth) stands for an endpoint that answers otherwise (a broken gateway, pruned
      // state); truth() is the contract's own answer, or throws its revert
      const tx = params[0] ?? {};
      const to = lc(tx.to ?? '');
      const n = at(params[1]);
      if (ch.opts.failCallTo && to === lc(ch.opts.failCallTo)) throw new RpcError(-32603, 'internal error');
      const data = tx.data ?? tx.input ?? '0x';
      const truth = () => {
        const c = ch.contracts.get(to);
        if (!c || c.created > n) return '0x';
        const iface = IFACE[c.kind];
        let parsed = null;
        try { parsed = iface.parseTransaction({ data }); } catch { parsed = null; }
        const fn = parsed && KIND[c.kind][parsed.name];
        if (!fn) throw reverted();
        return iface.encodeFunctionResult(parsed.fragment, fn(c.s, [...parsed.args], { ch, addr: to, block: n }));
      };
      return ch.opts.call ? ch.opts.call({ to, selector: lc(String(data).slice(0, 10)), block: n }, truth) : truth();
    }
    case 'eth_getStorageAt': {
      // opts.storage(address, slot, truth) stands for an endpoint that answers otherwise
      const c = ch.contracts.get(lc(params[0]));
      const slot = BigInt(params[1]);
      const truth = (() => {
        if (!c || c.created > at(params[2]) || c.kind !== 'gate') return ZeroHash;
        const codes = c.s.codes;
        if (slot === 2n) return toBeHex(codes.length, 32);
        if (slot >= CODES_BASE && slot < CODES_BASE + BigInt(codes.length)) return shortWord(codes[Number(slot - CODES_BASE)]);
        return ZeroHash;
      })();
      return ch.opts.storage ? ch.opts.storage(lc(params[0]), slot, truth) : truth;
    }
    case 'eth_getLogs': {
      const f = params[0] ?? {};
      const from = blockOf(f.fromBlock ?? 'latest', ch.head);
      const to = blockOf(f.toBlock ?? 'latest', ch.head);
      if (ch.opts.pruned) throw new RpcError(-32000, 'history has been pruned for the requested range; use an archive node');
      if (ch.opts.cap !== undefined && to - from + 1 > ch.opts.cap) throw new RpcError(-32005, `query exceeds the maximum block range of ${ch.opts.cap}`);
      const addrs = f.address === undefined || f.address === null ? null : (Array.isArray(f.address) ? f.address : [f.address]).map(lc);
      const topics = f.topics ?? [];
      const okTopic = (e) => topics.every((t, i) => t === null || t === undefined
        || (Array.isArray(t) ? t.map(lc).includes(e.topics[i]) : lc(t) === e.topics[i]));
      return ch.events.filter((e) => e.block >= from && e.block <= to && (!addrs || addrs.includes(e.address)) && okTopic(e))
        .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex)
        .map((e) => {
          const log = {
            address: e.address, topics: e.topics, data: e.data, blockNumber: toQ(e.block),
            blockHash: keccak256(toUtf8Bytes(`block-${ch.id}-${e.block}`)),
            transactionHash: keccak256(toUtf8Bytes(`tx-${ch.id}-${e.block}-${e.logIndex}`)), transactionIndex: '0x0',
            logIndex: toQ(e.logIndex), removed: false,
          };
          // R2b-2j: opts.logEdit(log) gives the log the endpoint answers in its place
          return ch.opts.logEdit ? ch.opts.logEdit(log) : log;
        });
    }
    default: throw new RpcError(-32601, `the method ${method} does not exist/is not available`);
  }
}

// Besides the answers: ch.arrivals (per HTTP request, in arrival order: its time, its methods, its messages and whether
// it was a JSON-RPC batch) and ch.maxInFlight (the most requests held at once). opts.rateLimit(n), for the n-th request,
// answers 'http' (HTTP 429) or 'json' (a JSON-RPC rate-limit error) or nothing; opts.delayMs holds each answer that long;
// opts.batchAnswer(answers, body) replaces what a batch request is answered (a gateway that answers a batch otherwise).
function serve(ch) {
  ch.arrivals = [];
  ch.inFlight = 0;
  ch.maxInFlight = 0;
  const server = createServer((req, res) => {
    ch.inFlight++;
    ch.maxInFlight = Math.max(ch.maxInFlight, ch.inFlight);
    res.on('close', () => { ch.inFlight--; });
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => (ch.opts.delayMs ? setTimeout(answer, ch.opts.delayMs) : answer()));
    function answer() {
      if (ch.opts.httpStatus) { res.statusCode = ch.opts.httpStatus; res.end('service unavailable'); return; }
      let body;
      try { body = JSON.parse(raw); } catch { res.statusCode = 400; res.end('{}'); return; }
      const list = Array.isArray(body) ? body : [body];
      const n = ch.arrivals.push({ t: performance.now(), methods: list.map((m) => m?.method), batch: Array.isArray(body),
        messages: list.map((m) => ({ id: m?.id, method: m?.method, params: m?.params ?? [] })) });
      const limited = ch.opts.rateLimit?.(n);
      if (limited === 'http') { res.statusCode = 429; res.end('too many requests'); return; }
      const one = (m) => {
        if (limited === 'json') return { jsonrpc: '2.0', id: m.id, error: { code: -32005, message: 'rate limit exceeded, retry later' } };
        ch.calls.push({ method: m.method, params: m.params ?? [] });
        try { return { jsonrpc: '2.0', id: m.id, result: rpcAnswer(ch, m.method, m.params ?? []) }; } catch (e) {
          if (e instanceof RpcError) return { jsonrpc: '2.0', id: m.id, error: { code: e.code, message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) } };
          return { jsonrpc: '2.0', id: m.id, error: { code: -32603, message: `fixture fault: ${e.message}` } };
        }
      };
      res.setHeader('content-type', 'application/json');
      if (!Array.isArray(body)) { res.end(JSON.stringify(one(body))); return; }
      const answers = body.map(one);
      res.end(JSON.stringify(ch.opts.batchAnswer ? ch.opts.batchAnswer(answers, body) : answers));
    }
  });
  // R2b-2l: ch.url keeps the URL the reader is given, so that an answer can echo it
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => {
    ch.url = `http://127.0.0.1:${server.address().port}/v2/${SECRET}`;
    ok({ server, url: ch.url });
  }));
}

async function startChains(world) {
  const out = {};
  for (const id of [SEP, ARB]) { world.chains[id].calls = []; out[id] = await serve(world.chains[id]); }
  return {
    urls: { [SEP]: out[SEP].url, [ARB]: out[ARB].url },
    close: () => Promise.all([SEP, ARB].map((id) => new Promise((ok) => { out[id].server.closeAllConnections?.(); out[id].server.close(() => ok()); }))),
  };
}

// ── the world: both generations, built so that the new one is the exact image of the old under M ─────────────────
function emit(world, id, addr, kind, name, values, block) {
  const ch = world.chains[id];
  const { data, topics } = IFACE[kind].encodeEventLog(IFACE[kind].getEvent(name), values);
  const logIndex = ch.events.filter((e) => e.block === block).length;
  ch.events.push({ address: lc(addr), name, args: values, block, logIndex, data: lc(data), topics: topics.map(lc) });
}
function dropEvents(world, id, addr, name, pred = () => true) {
  const ch = world.chains[id];
  ch.events = ch.events.filter((e) => !(e.address === lc(addr) && e.name === name && pred(e)));
}
const st = (world, id, addr) => world.chains[id].contracts.get(lc(addr)).s;

// The ten replaced contracts: chain, name in the pin file, key in OLD and NEW.
const REPLACED = [
  [SEP, 'WRAP_SRC', 'W_S'], [SEP, 'SRC_ADAPTER_FX', 'A_S'], [SEP, 'RETURN_RECEIVER', 'RR'],
  [SEP, 'BENEFICIARY_GATE', 'G'], [SEP, 'VLEI_POLICY_SRC', 'VS'],
  [ARB, 'WRAP_EUR', 'W_R'], [ARB, 'WRAP_SGD', 'W_SGD'], [ARB, 'RECV_ADAPTER_EUR', 'A_D'],
  [ARB, 'COMPOSER_ARBITRUM_FX', 'C'], [ARB, 'VLEI_POLICY_DST', 'VD'],
];

function makeWorld(stage = 'final') {
  const world = { stage, chains: {}, successors: {} };
  for (const id of [SEP, ARB]) world.chains[id] = { id, head: HEAD[id], contracts: new Map(), events: [], opts: {}, calls: [] };
  const put = (id, addr, kind, created, s = {}) => { world.chains[id].contracts.set(lc(addr), { kind, created, s }); return s; };
  const side = (id) => (id === SEP ? 'S' : 'D');
  const other = (id) => (id === SEP ? ARB : SEP);

  // infrastructure: endpoint and message libraries; tokens; reused registries
  for (const id of [SEP, ARB]) {
    const w = WIRE[id];
    put(id, R.EP, 'endpoint', 1_000_000, { eid: EID[id], remoteEid: EID[other(id)], delegates: {}, send: {}, recv: {}, defaultSend: lc(w.send), defaultRecv: lc(w.recv) });
    put(id, w.send, 'sendlib', 1_000_000, { raw: {}, eff: {}, exec: {}, defEff: effUln(id), defExec: [10000, lc(w.executor)] });
    put(id, w.recv, 'recvlib', 1_000_000, { raw: {}, eff: {}, defEff: effUln(id) });
  }
  const base = { [SEP]: 11_900_000, [ARB]: 320_000_000 };
  put(SEP, R.EURX_S, 'token', base[SEP], { name: 'EURX', symbol: 'EURX', decimals: 18, totalSupply: 10n ** 24n });
  put(ARB, R.EURX_D, 'token', base[ARB], { name: 'EURX', symbol: 'EURX', decimals: 18, totalSupply: 10n ** 24n });
  put(ARB, R.SGDX, 'token', base[ARB], { name: 'SGDX', symbol: 'SGDX', decimals: 18, totalSupply: 10n ** 24n });
  put(ARB, R.USDX, 'token', base[ARB], { name: 'USDX', symbol: 'USDX', decimals: 18, totalSupply: 10n ** 24n });
  for (const a of [R.SEAL_S, R.IDS_S, R.CREDS_S, R.EXT_S, R.ROOTS_S, R.SANV_S]) put(SEP, a, 'generic', base[SEP], { owner: S });
  for (const a of [R.SEAL_D, R.IDS_D, R.CREDS_D, R.EXT_D, R.ROOTS_D, R.SANV_D, R.ROUTER]) put(ARB, a, 'generic', base[ARB], { owner: S });
  for (const id of [SEP, ARB]) {
    const x = side(id);
    put(id, R[`MGR_${x}`], 'manager', base[id], { owner: S, lists: {}, params: {}, attached: {}, extractor: lc(R[`EXT_${x}`]) });
    put(id, R[`RC_${x}`], 'rc', base[id], { owner: S, engine: lc(R[`MGR_${x}`]), codes: {} });
    put(id, R[`EB_${x}`], 'eb', base[id], { owner: S, engine: lc(R[`MGR_${x}`]), cfg: {}, range: {} });
    put(id, R[`TV_${x}`], 'tv', base[id], { owner: S, manager: lc(R[`MGR_${x}`]), seal: lc(R[`SEAL_${x}`]) });
    put(id, R[`SAN_${x}`], 'san', base[id], { owner: S, manager: lc(R[`MGR_${x}`]), verifier: lc(R[`SANV_${x}`]), cfg: {}, lists: {}, conduits: {} });
  }

  // helpers that lay one contract of either generation
  const wrapper = (id, addr, created, { underlying, name, symbol, supply }) =>
    put(id, addr, 'wrapper', created, { name, symbol, decimals: 18, totalSupply: supply, owner: S, manager: lc(R[`MGR_${side(id)}`]), paused: false, underlying: lc(underlying) });
  const gateWrapper = (id, wrap, roles, range) => {
    const x = side(id);
    const addrOf = { rc: R[`RC_${x}`], eb: R[`EB_${x}`], tv: R[`TV_${x}`], san: R[`SAN_${x}`] };
    const mgr = st(world, id, R[`MGR_${x}`]);
    mgr.attached[lc(wrap)] = true;
    mgr.lists[lc(wrap)] = {};
    mgr.params[lc(wrap)] = {};
    for (const sel of [T, TF]) {
      mgr.lists[lc(wrap)][sel] = roles.map(([role, a]) => lc(a ?? addrOf[role]));
      mgr.params[lc(wrap)][sel] = Object.fromEntries(roles.map(([role, a]) => [lc(a ?? addrOf[role]), [...PARAMS[role]]]));
    }
    st(world, id, R[`RC_${x}`]).codes[lc(wrap)] = [...CODES];
    st(world, id, R[`EB_${x}`]).cfg[lc(wrap)] = [true, 3600, 300, true];
    st(world, id, R[`EB_${x}`]).range[lc(wrap)] = range;
  };
  const sanctions = (id, subject, range, conduits) => {
    const x = side(id);
    const san = st(world, id, R[`SAN_${x}`]);
    san.cfg[lc(subject)] = [true, range];
    san.lists[lc(subject)] = [[lc(R[`ROOTS_${x}`]), LIST_ID, 604800, 'SAN01']];
    san.conduits[lc(subject)] = new Set(conduits.map(lc));
  };
  const vlei = (id, addr, created, subject, sideOf, mask, root, conduits) =>
    put(id, addr, 'vlei', created, { owner: S, manager: lc(R[`MGR_${side(id)}`]),
      cfg: { [lc(subject)]: [true, sideOf, 3600, mask, root, TERMS, 1, DISPUTE] }, conduits: { [lc(subject)]: new Set(conduits.map(lc)) } });
  const adapter = (id, addr, created, { wrap, underlying, gate, peer }) => {
    const remote = EID[other(id)];
    put(id, addr, 'adapter', created, { owner: lc(R.SAFE), endpoint: lc(R.EP), wrapper: lc(wrap), underlying: lc(underlying), gate: lc(gate),
      peers: { [remote]: lc(peer) }, options: { [remote]: { ...WIRE[id].options } } });
    const ep = st(world, id, R.EP);
    ep.delegates[lc(addr)] = lc(R.SAFE);
    ep.send[lc(addr)] = { lib: lc(WIRE[id].send), isDefault: false };
    ep.recv[lc(addr)] = { lib: lc(WIRE[id].recv), isDefault: false };
    const sl = st(world, id, WIRE[id].send);
    sl.raw[lc(addr)] = rawUln(id); sl.eff[lc(addr)] = effUln(id); sl.exec[lc(addr)] = [10000, lc(WIRE[id].executor)];
    const rl = st(world, id, WIRE[id].recv);
    rl.raw[lc(addr)] = rawUln(id); rl.eff[lc(addr)] = effUln(id);
  };
  const receiver = (addr, created, { adapterAddr, wrap, trusted, lastFailure }) =>
    put(SEP, addr, 'rr', created, { endpoint: lc(R.EP), adapter: lc(adapterAddr), wrapper: lc(wrap), owner: S, trustedComposer: lc(trusted), lastFailure });
  const composer = (addr, created, { adapterAddr, wEur, wSgd, rr, lastRefusal }) =>
    put(ARB, addr, 'composer', created, {
      endpoint: lc(R.EP), adapter: lc(adapterAddr), wrapperEur: lc(wEur), wrapperSgd: lc(wSgd), eurToken: lc(R.EURX_D), sgdToken: lc(R.SGDX),
      router: lc(R.ROUTER), poolFee: 100, usdToken: lc(R.USDX), feeEurUsd: 100, feeUsdSgd: 100, quoteSigner: QUOTE_SIGNER,
      maxDeviationBps: 50, complianceAdmin: S, rescueDelay: 86400, minReturnReceiveGas: 200000, minReturnComposeGas: 300000,
      returnReceiver: lc(rr), operator: S, surplusSink: SINK, lastRefusal, rescueCount: 0n,
    });
  const mirrorGate = (addr, created, arrivalWrapper) =>
    put(SEP, addr, 'gate', created, { relayer: S, foreignChainId: 421614n, arrivalSeal: lc(R.SEAL_D), arrivalWrapper: lc(arrivalWrapper),
      ttl: 3600, skew: 300, transitMargin: 300, quoteLen: 0, codes: [...CODES] });

  // the old generation (in service since 2026-10-18 and 2026-10-23)
  wrapper(SEP, OLD.W_S, 11_935_000, { underlying: R.EURX_S, name: 'Policy-wrapped EURX', symbol: 'wEURX', supply: 3000n * 10n ** 18n });
  wrapper(ARB, OLD.W_R, 320_119_700, { underlying: R.EURX_D, name: 'Policy-wrapped EURX (reception)', symbol: 'wEURX', supply: 2000n * 10n ** 18n });
  wrapper(ARB, OLD.W_SGD, 320_119_710, { underlying: R.SGDX, name: 'Policy-wrapped SGDX', symbol: 'wSGDX', supply: 1n * 10n ** 18n });
  gateWrapper(SEP, OLD.W_S, [['rc'], ['eb'], ['tv'], ['san'], ['vlei', OLD.VS]], false);
  gateWrapper(ARB, OLD.W_R, [['rc'], ['eb'], ['tv']], false);
  gateWrapper(ARB, OLD.W_SGD, [['rc'], ['eb'], ['tv'], ['san'], ['vlei', OLD.VD]], true);
  sanctions(SEP, OLD.W_S, false, [OLD.A_S, OLD.RR]);
  sanctions(ARB, OLD.W_SGD, true, [OLD.C]);
  vlei(SEP, OLD.VS, 11_975_961, OLD.W_S, 0, 10, OLD_ROOT, [OLD.RR, RR_V3, RR_GEN1]);
  vlei(ARB, OLD.VD, 322_017_949, OLD.W_SGD, 1, 6, OLD_ROOT, []);
  adapter(SEP, OLD.A_S, COMPOSERS_FROM[SEP], { wrap: OLD.W_S, underlying: R.EURX_S, gate: OLD.G, peer: OLD.A_D });
  adapter(ARB, OLD.A_D, COMPOSERS_FROM[ARB], { wrap: OLD.W_R, underlying: R.EURX_D, gate: ZeroAddress, peer: OLD.A_S });
  receiver(OLD.RR, 11_935_070, { adapterAddr: OLD.A_S, wrap: OLD.W_S, trusted: OLD.C, lastFailure: '0xdeadbeef' });
  composer(OLD.C, 320_119_850, { adapterAddr: OLD.A_D, wEur: OLD.W_R, wSgd: OLD.W_SGD, rr: OLD.RR, lastRefusal: '0x08c379a0cafe' });
  mirrorGate(OLD.G, 11_936_000, OLD.W_SGD);
  emit(world, SEP, OLD.A_S, 'adapter', 'ComposerSet', [RETIRED_S, true], 11_935_080);
  emit(world, SEP, OLD.A_S, 'adapter', 'ComposerSet', [lc(OLD.RR), true], 11_935_090);
  emit(world, SEP, OLD.A_S, 'adapter', 'ComposerSet', [RETIRED_S, false], 11_940_000);
  emit(world, ARB, OLD.A_D, 'adapter', 'ComposerSet', [RETIRED_D, true], 320_119_800);
  emit(world, ARB, OLD.A_D, 'adapter', 'ComposerSet', [lc(OLD.C), true], 320_119_900);
  emit(world, ARB, OLD.A_D, 'adapter', 'ComposerSet', [RETIRED_D, false], 320_120_000);
  emit(world, SEP, OLD.G, 'gate', 'KeyMirrored', [O1, K1, true], 11_936_010);
  emit(world, SEP, OLD.G, 'gate', 'KeyMirrored', [O1, K3, true], 11_936_020);
  emit(world, SEP, OLD.G, 'gate', 'KeyMirrored', [O2, K2, true], 11_936_030);
  emit(world, SEP, OLD.G, 'gate', 'ThresholdMirrored', [O1, 2n], 11_936_040);
  emit(world, SEP, OLD.G, 'gate', 'ThresholdMirrored', [O2, 4n], 11_936_050);
  emit(world, SEP, OLD.G, 'gate', 'KeyMirrored', [O2, K1, true], 11_950_000);
  // late events, more than a hundred thousand blocks after the first ones: a capped log query must page to see them
  emit(world, SEP, OLD.G, 'gate', 'KeyMirrored', [O1, K3, false], 12_150_000);
  emit(world, SEP, OLD.G, 'gate', 'KeyMirrored', [O2, K1, false], 12_150_001);
  emit(world, SEP, OLD.G, 'gate', 'ThresholdMirrored', [O1, 3n], 12_150_002);
  emit(world, SEP, OLD.VS, 'vlei', 'VerifierSet', [lc(R.V1), true], 11_975_962);
  emit(world, SEP, OLD.VS, 'vlei', 'VerifierSet', [V_OLD, true], 11_975_963);
  emit(world, SEP, OLD.VS, 'vlei', 'VerifierSet', [V_OLD, false], 12_150_010);
  emit(world, ARB, OLD.VD, 'vlei', 'VerifierSet', [lc(R.V1), true], 322_017_959);

  // the new generation
  const nb = { [SEP]: 12_100_000, [ARB]: 330_000_000 };
  const succeed = (key) => { world.successors[key] = NEW[key]; };
  if (stage === 'final') {
    for (const [, , key] of REPLACED) succeed(key);
    wrapper(SEP, NEW.W_S, nb[SEP] + 10, { underlying: R.EURX_S, name: 'Policy-wrapped EURX', symbol: 'wEURX', supply: 0n });
    wrapper(ARB, NEW.W_R, nb[ARB] + 10, { underlying: R.EURX_D, name: 'Policy-wrapped EURX (reception)', symbol: 'wEURX', supply: 0n });
    wrapper(ARB, NEW.W_SGD, nb[ARB] + 20, { underlying: R.SGDX, name: 'Policy-wrapped SGDX', symbol: 'wSGDX', supply: 0n });
    gateWrapper(SEP, NEW.W_S, [['rc'], ['eb'], ['tv'], ['san'], ['vlei', NEW.VS]], false);
    gateWrapper(ARB, NEW.W_R, [['rc'], ['eb'], ['tv']], false);
    gateWrapper(ARB, NEW.W_SGD, [['rc'], ['eb'], ['tv'], ['san'], ['vlei', NEW.VD]], true);
    sanctions(SEP, NEW.W_S, false, [NEW.A_S, NEW.RR]);
    sanctions(ARB, NEW.W_SGD, true, [NEW.C]);
    vlei(SEP, NEW.VS, nb[SEP] + 50, NEW.W_S, 0, 10, NEW_ROOT, [NEW.RR, RR_V3, RR_GEN1]);
    vlei(ARB, NEW.VD, nb[ARB] + 50, NEW.W_SGD, 1, 6, NEW_ROOT, []);
    adapter(SEP, NEW.A_S, nb[SEP] + 20, { wrap: NEW.W_S, underlying: R.EURX_S, gate: NEW.G, peer: NEW.A_D });
    adapter(ARB, NEW.A_D, nb[ARB] + 30, { wrap: NEW.W_R, underlying: R.EURX_D, gate: ZeroAddress, peer: NEW.A_S });
    receiver(NEW.RR, nb[SEP] + 30, { adapterAddr: NEW.A_S, wrap: NEW.W_S, trusted: NEW.C, lastFailure: '0x' });
    composer(NEW.C, nb[ARB] + 40, { adapterAddr: NEW.A_D, wEur: NEW.W_R, wSgd: NEW.W_SGD, rr: NEW.RR, lastRefusal: '0x' });
    mirrorGate(NEW.G, nb[SEP] + 40, NEW.W_SGD);
    emit(world, SEP, NEW.A_S, 'adapter', 'ComposerSet', [NEW.RR, true], nb[SEP] + 500);
    emit(world, ARB, NEW.A_D, 'adapter', 'ComposerSet', [NEW.C, true], nb[ARB] + 500);
    emit(world, SEP, NEW.G, 'gate', 'KeyMirrored', [O1, K1, true], nb[SEP] + 600);
    emit(world, SEP, NEW.G, 'gate', 'KeyMirrored', [O2, K2, true], nb[SEP] + 601);
    emit(world, SEP, NEW.G, 'gate', 'ThresholdMirrored', [O1, 3n], nb[SEP] + 602);
    emit(world, SEP, NEW.G, 'gate', 'ThresholdMirrored', [O2, 4n], nb[SEP] + 603);
    emit(world, SEP, NEW.VS, 'vlei', 'VerifierSet', [lc(R.V1), true], nb[SEP] + 700);
    emit(world, ARB, NEW.VD, 'vlei', 'VerifierSet', [lc(R.V1), true], nb[ARB] + 700);
  } else if (stage === 'destGated') {
    // runbook steps 3 to 6 done: both destination wrappers deployed and gated with the model's first three policies
    succeed('W_R');
    succeed('W_SGD');
    wrapper(ARB, NEW.W_R, nb[ARB] + 10, { underlying: R.EURX_D, name: 'Policy-wrapped EURX (reception)', symbol: 'wEURX', supply: 0n });
    wrapper(ARB, NEW.W_SGD, nb[ARB] + 20, { underlying: R.SGDX, name: 'Policy-wrapped SGDX', symbol: 'wSGDX', supply: 0n });
    gateWrapper(ARB, NEW.W_R, [['rc'], ['eb'], ['tv']], false);
    gateWrapper(ARB, NEW.W_SGD, [['rc'], ['eb'], ['tv']], true);
  } else if (stage !== 'none') throw new Error(`fixture: unknown stage ${stage}`);

  world.pin = pinFile(world.successors);
  world.privateTracker = privateTracker();
  world.publicTracker = publicTracker();
  world.vleiConfig = { _note: 'fixture', rootAid: NEW_AID, allowedSchemas: [], witnesses: [] };
  return world;
}

// The pin file in the shape R2b-1 writes (lead's note of 2026-12-11): chain ids as keys, successor keys exactly the ten
// replaced contracts, reused contracts under predecessor only (an extra reused name, USDX, is allowed).
function pinFile(successors) {
  const succ = (id) => Object.fromEntries(REPLACED.filter(([c]) => c === id).map(([, name, key]) => [name, successors[key] ?? null]));
  return {
    generation: 'neutral-tag',
    pinned_at: '2026-12-11T17:30:00.000Z',
    source_commit: null,
    predecessor: {
      [SEP]: {
        WRAP_SRC: OLD.W_S, SRC_ADAPTER_FX: OLD.A_S, RETURN_RECEIVER: OLD.RR, BENEFICIARY_GATE: OLD.G, VLEI_POLICY_SRC: OLD.VS,
        MANAGER_SRC: R.MGR_S, ZK_POLICY_SRC: R.SAN_S, EURX_SEPOLIA: R.EURX_S, SEAL_SRC: R.SEAL_S, IDS_SRC: R.IDS_S, CREDS_SRC: R.CREDS_S,
      },
      [ARB]: {
        WRAP_SGD: OLD.W_SGD, WRAP_EUR: OLD.W_R, RECV_ADAPTER_EUR: OLD.A_D, COMPOSER_ARBITRUM_FX: OLD.C, VLEI_POLICY_DST: OLD.VD,
        MANAGER_DST: R.MGR_D, ZK_POLICY_DST: R.SAN_D, EURX_ARBITRUM: R.EURX_D, SGDX_ARBITRUM: R.SGDX, USDX_ARBITRUM: R.USDX,
        SEAL_DST: R.SEAL_D, IDS_DST: R.IDS_D, CREDS_DST: R.CREDS_D,
      },
    },
    successor: { [SEP]: succ(SEP), [ARB]: succ(ARB) },
  };
}

// Shaped like test-layerzero/deployments-leg/fx-corridor.json: mixed case, an address inside a sentence, nested arrays.
function privateTracker() {
  return {
    corridor: 'FX cross-chain EURX -> SGDX (test fixture)',
    source: {
      chainId: SEP, eid: EID[SEP],
      contracts: {
        EURX_TokenRep: R.EURX_S, wEURX_PolicyWrapper: OLD.W_S, SRC_ADAPTER_FX: OLD.A_S, RETURN_RECEIVER: OLD.RR, TestSeal: R.SEAL_S,
        RETURN_RECEIVER_v3_superseded: `${RR_V3} (bound to the v3 composer; unregistered from the source adapter on 2026-10-17)`,
        AtelierIds: R.IDS_S, AtelierCreds: R.CREDS_S, ERC20TransferExtractor: R.EXT_S, AtelierPolicyManager: R.MGR_S,
        AtelierRequiredChecksPolicy: R.RC_S, AtelierEnvelopeBindingPolicy: R.EB_S, TestAttestationValidatorPolicy: R.TV_S,
        BeneficiaryMirrorGate: OLD.G, AtelierZkSanctionsWrapperPolicy: R.SAN_S, VleiAttestationPolicy: OLD.VS,
      },
    },
    destination: {
      chainId: ARB, eid: EID[ARB],
      contracts: {
        EURX_reception_TokenRep: R.EURX_D, wEURX_reception_PolicyWrapper: OLD.W_R, RECV_ADAPTER_EUR: OLD.A_D, SGDX_delivery_TokenRep: R.SGDX,
        wSGDX_delivery_PolicyWrapper: OLD.W_SGD, COMPOSER_ARBITRUM_FX: OLD.C, TestSeal: R.SEAL_D, USDX_pivot_TokenRep: R.USDX,
        USDX_pivot_deploy_tx: '0x6f98d85bb5cb84fb7e0eb738903d7e28283a2ce5a7639322b50dec4b592055bc',
        AtelierIds: R.IDS_D, AtelierCreds: R.CREDS_D, ERC20TransferExtractor: R.EXT_D, AtelierPolicyManager: R.MGR_D,
        AtelierRequiredChecksPolicy: R.RC_D, AtelierEnvelopeBindingPolicy: R.EB_D, TestAttestationValidatorPolicy: R.TV_D,
        AtelierZkSanctionsWrapperPolicy: R.SAN_D, VleiAttestationPolicy: OLD.VD,
      },
    },
    lzEndpointV2: lc(R.EP),
    composersRetired: {
      destination_RECV_ADAPTER_EUR: ['0xB017626c462D8e81e6512Ead7F2b30C3A1A2Fb92', '0x0d3857608634A15a6c92b4947A9BE6e3e858fe9E'],
      date: '2026-10-17',
    },
    generations: [
      { date: '2026-10-18T02:14:48.313Z', etape: 'dest', remplace: { wSGDX_delivery_PolicyWrapper: '0x50ac4aa1a067dfb22f56f61e04ac048d6ea1f2de' } },
      { nom: 'vlei-v2', date: '2026-10-23', sepolia: [{ quoi: 'creation VleiAttestationPolicy v2', tx: '0xde40872fe207b617ec83e118db102e9dfa73c72dcad57af5197a6412fd47897c', nonce: 297, bloc: 11975961, statut: 1 }] },
    ],
    zk_sanctions: {
      source: { chainId: SEP, SanctionsRootRegistry: R.ROOTS_S, GnarkSanctionsAdapter: R.SANV_S },
      destination: { chainId: ARB, SanctionsRootRegistry: R.ROOTS_D, GnarkSanctionsAdapter: R.SANV_D },
      politique_wrapper: { source: R.SAN_S, destination: R.SAN_D },
    },
  };
}

// Shaped like deployments/fx-corridor.json: the wiring block, a history block, checksummed addresses.
function publicTracker() {
  const wire = (id, adapterAddr, remoteAdapter, composers) => ({
    chainId: id, eid: EID[id], adapter: adapterAddr, remoteEid: EID[id === SEP ? ARB : SEP], remoteAdapter,
    sendLibrary: WIRE[id].send, receiveLibrary: WIRE[id].recv, executor: WIRE[id].executor, maxMessageSize: 10000, confirmations: 2,
    requiredDVNs: WIRE[id].dvns, optionalDVNs: [], enforcedOptions: { SEND: WIRE[id].options[1], SEND_AND_CALL: WIRE[id].options[2] },
    composers, composersFromBlock: COMPOSERS_FROM[id],
  });
  return {
    corridor: 'FX cross-chain EURX -> SGDX (test fixture)',
    generation: { date: '2026-10-18', vlei: { verifier: R.V1, pinned_root_keccak256: OLD_ROOT, max_age_seconds: 3600, source: { block: 11975961 }, destination: { block: 322017949 } } },
    source: {
      chainId: SEP, eid: EID[SEP],
      contracts: {
        EURX_TokenRep: R.EURX_S_PUBLIC, wEURX_PolicyWrapper: OLD.W_S, SRC_ADAPTER_FX: OLD.A_S, RETURN_RECEIVER: OLD.RR, TestSeal: R.SEAL_S,
        ERC20TransferExtractor: R.EXT_S, AtelierPolicyManager: R.MGR_S, AtelierRequiredChecksPolicy: R.RC_S, AtelierEnvelopeBindingPolicy: R.EB_S,
        TestAttestationValidatorPolicy: R.TV_S, BeneficiaryGate: OLD.G, AtelierZkSanctionsWrapperPolicy: R.SAN_S, VleiAttestationPolicy: OLD.VS,
      },
    },
    destination: {
      chainId: ARB, eid: EID[ARB],
      contracts: {
        EURX_reception_TokenRep: R.EURX_D, wEURX_reception_PolicyWrapper: OLD.W_R, RECV_ADAPTER_EUR: OLD.A_D, SGDX_delivery_TokenRep: R.SGDX,
        wSGDX_delivery_PolicyWrapper: OLD.W_SGD, COMPOSER_ARBITRUM_FX: OLD.C, TestSeal: R.SEAL_D, USDX_pivot_TokenRep: R.USDX,
        ERC20TransferExtractor: R.EXT_D, AtelierPolicyManager: R.MGR_D, AtelierRequiredChecksPolicy: R.RC_D, AtelierEnvelopeBindingPolicy: R.EB_D,
        TestAttestationValidatorPolicy: R.TV_D, AtelierZkSanctionsWrapperPolicy: R.SAN_D, VleiAttestationPolicy: OLD.VD,
      },
    },
    lzEndpointV2: R.EP,
    wiring: { read_on: '2026-10-20', source: wire(SEP, OLD.A_S, OLD.A_D, [OLD.RR]), destination: wire(ARB, OLD.A_D, OLD.A_S, [OLD.C]) },
    history: { note: 'previous generation, kept as history', source_contracts: { RETURN_RECEIVER: RR_GEN1 } },
  };
}

function writeTree(world) {
  const root = mkdtempSync(join(tmpdir(), 'redeploy-parity-root-'));
  const leg = join(root, 'test-layerzero', 'deployments-leg');
  mkdirSync(leg, { recursive: true });
  mkdirSync(join(root, 'deployments'), { recursive: true });
  mkdirSync(join(root, 'vlei', 'sorties'), { recursive: true });
  if (world.pin) writeFileSync(join(leg, 'redeploy-neutral-tag.json'), JSON.stringify(world.pin, null, 2) + '\n');
  writeFileSync(join(leg, 'fx-corridor.json'), JSON.stringify(world.privateTracker, null, 2) + '\n');
  writeFileSync(join(root, 'deployments', 'fx-corridor.json'), JSON.stringify(world.publicTracker, null, 2) + '\n');
  if (world.vleiConfig) writeFileSync(join(root, 'vlei', 'sorties', 'config-verificateur.json'), JSON.stringify(world.vleiConfig, null, 2) + '\n');
  return root;
}

// ── running the script ───────────────────────────────────────────────────────────────────────────────────────────
// A run against the stubs takes seconds; a script that hangs on a silent RPC is killed and fails its test.
function run(args, env, timeoutMs = 60_000) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], { cwd: RACINE, env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('close', (status, signal) => { clearTimeout(timer); ok({ status, signal, out, err }); });
  });
}

const readDir = (d) => Object.fromEntries(existsSync(d) ? readdirSync(d).map((n) => [n, readFileSync(join(d, n), 'utf8')]) : []);

/** Runs the script against the world. `{out}` in an argument is the output folder; `outDir` keeps one across runs. */
async function play(world, args, { env = {}, outDir, timeoutMs } = {}) {
  const root = writeTree(world);
  const out = outDir ?? mkdtempSync(join(tmpdir(), 'redeploy-parity-out-'));
  const chains = await startChains(world);
  try {
    const r = await run(args.map((a) => a.replaceAll('{out}', out)), {
      PC_ROOT: root, PC_RPC_11155111: chains.urls[SEP], PC_RPC_421614: chains.urls[ARB], ...env,
    }, timeoutMs);
    r.files = readDir(out);
    r.calls = { [SEP]: world.chains[SEP].calls, [ARB]: world.chains[ARB].calls };
    return r;
  } finally {
    await chains.close();
    rmSync(root, { recursive: true, force: true });
    if (!outDir) rmSync(out, { recursive: true, force: true });
  }
}

const ZERO_LINE = `${NAME}: 0 difference`;
const DIFF_LINE = new RegExp(`^${NAME}: ([1-9]\\d*) difference\\(s\\)$`);
const ZERO_PARTIAL = new RegExp(`^${NAME}: 0 difference(?!\\(s\\))`);
const lastLine = (r) => r.out.trimEnd().split('\n').pop().trim();
const tail = (s) => s.trimEnd().split('\n').slice(-25).join('\n');
const show = (r) => `exit ${r.status}${r.signal ? ` (killed: ${r.signal})` : ''}\n--- stdout\n${tail(r.out)}\n--- stderr\n${tail(r.err)}`;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A regex that matches any of the given names or addresses, case-insensitive. */
const anyOf = (...xs) => new RegExp(xs.map((x) => escape(lc(x))).join('|'), 'i');
const linesOf = (r) => (r.out + '\n' + r.err).split('\n').filter((l) => l.trim() && l.trim() !== lastLine(r));
const named = (r, needles) => linesOf(r).some((l) => needles.every((n) => (n instanceof RegExp ? n.test(l) : lc(l).includes(lc(n)))));

function assertZero(r) {
  assert.equal(r.status, 0, show(r));
  assert.equal(lastLine(r), ZERO_LINE, show(r));
}
function assertDifference(r, needles) {
  assert.equal(r.status, 1, show(r));
  assert.match(lastLine(r), DIFF_LINE, show(r));
  assert.ok(named(r, needles), `no output line names the difference (${needles.map(String).join(' and ')})\n${show(r)}`);
}
function assertNoSecret(r) {
  const all = r.out + r.err + Object.values(r.files ?? {}).join('\n');
  assert.ok(!all.includes(SECRET), 'an RPC URL (its keyed path) was printed or written: hosts are named, never URLs');
}
function assertRefused(r, needles = []) {
  assert.equal(r.status, 2, show(r));
  assert.ok(!lastLine(r).startsWith(`${NAME}: 0`), `a refusal must not read as a pass\n${show(r)}`);
  for (const n of needles) assert.match(r.err, n, show(r));
  assertNoSecret(r);
}

// ── the script's own file ────────────────────────────────────────────────────────────────────────────────────────
test('the script exists, carries the AGPL header, and names no local chain', () => {
  assert.ok(existsSync(SCRIPT), 'scripts/demo/redeploy-parity.mjs is absent');
  const src = readFileSync(SCRIPT, 'utf8');
  assert.match(src.split('\n').slice(0, 3).join('\n'), /SPDX-License-Identifier: AGPL-3\.0/);
  assert.ok(!/\b31337\b|\banvil\b/i.test(src), 'a local chain is named outside a test file');
  assert.ok(!src.includes(String.fromCharCode(0x2014)), 'an em dash is in the script');
});

// ── final mode: identical state ──────────────────────────────────────────────────────────────────────────────────
test('identical state gives 0 difference and exit 0; the hosts are named, never the URLs', async () => {
  // The old composer and receiver carry runtime state (a last refusal, a last failure, a supply): not a difference.
  const r = await play(makeWorld('final'), []);
  assertZero(r);
  assert.match(r.out + r.err, /127\.0\.0\.1/, 'the RPC host is not named');
  assertNoSecret(r);
});

test('each chain id is checked first, state is read at one block per chain, and nothing is sent', async () => {
  const r = await play(makeWorld('final'), []);
  assertZero(r);
  for (const id of [SEP, ARB]) {
    const calls = r.calls[id];
    const firstChainId = calls.findIndex((c) => c.method === 'eth_chainId');
    const firstCall = calls.findIndex((c) => c.method === 'eth_call');
    assert.ok(firstChainId >= 0, `chain ${id}: eth_chainId never asked`);
    assert.ok(firstCall > firstChainId, `chain ${id}: a state read came before the chain id was checked`);
    const blocks = new Set(calls.filter((c) => c.method === 'eth_call').map((c) => JSON.stringify(c.params[1] ?? 'latest'))
      .concat(calls.filter((c) => c.method === 'eth_getStorageAt').map((c) => JSON.stringify(c.params[2] ?? 'latest'))));
    assert.equal(blocks.size, 1, `chain ${id}: state read at several blocks: ${[...blocks].join(', ')}`);
    const tag = JSON.parse([...blocks][0]);
    assert.match(String(tag), /^0x[0-9a-f]+$/i, `chain ${id}: state read at "${tag}", not at a fixed block number`);
    const block = Number(BigInt(tag));
    assert.ok(block <= HEAD[id], `chain ${id}: block ${block} beyond the head`);
    for (const g of calls.filter((c) => c.method === 'eth_getLogs')) {
      const to = g.params[0]?.toBlock;
      assert.ok(to !== undefined && /^0x[0-9a-f]+$/i.test(to) && Number(BigInt(to)) <= block,
        `chain ${id}: a log query reads to ${to}, past the block of the state reads (${block})`);
    }
    const writes = calls.filter((c) => /^(eth_send|eth_sign|personal_|eth_accounts)/.test(c.method));
    assert.deepEqual(writes, [], `chain ${id}: the reader sent or signed`);
  }
});

// ── final mode: each difference is named ─────────────────────────────────────────────────────────────────────────
const WSGDX = [NEW.W_SGD, OLD.W_SGD, 'wSGDX', 'WRAP_SGD'];
const CASES = [
  ['two policies swapped in the new wSGDX transferFrom list', (w) => {
    const l = st(w, ARB, R.MGR_D).lists[lc(NEW.W_SGD)][TF];
    [l[1], l[2]] = [l[2], l[1]];
  }, [/transferFrom|0x23b872dd/i, anyOf(...WSGDX)]],
  ['an unmapped address: the new composer returns to the old return receiver', (w) => {
    st(w, ARB, NEW.C).returnReceiver = lc(OLD.RR);
  }, [/returnReceiver/i]],
  ['an unmapped address: the new wSGDX lists keep the old vLEI policy', (w) => {
    const m = st(w, ARB, R.MGR_D);
    for (const sel of [T, TF]) {
      m.lists[lc(NEW.W_SGD)][sel][4] = lc(OLD.VD);
      m.params[lc(NEW.W_SGD)][sel][lc(OLD.VD)] = [...LEG];
    }
  }, [/polic/i, anyOf(...WSGDX)]],
  ['an unmapped address: the new source adapter peers the old destination adapter', (w) => {
    st(w, SEP, NEW.A_S).peers[EID[ARB]] = lc(OLD.A_D);
  }, [/peer/i]],
  ['an unmapped address: the new gate guards the old delivery wrapper', (w) => {
    st(w, SEP, NEW.G).arrivalWrapper = lc(OLD.W_SGD);
  }, [/arrivalWrapper/i]],
  ['an unmapped address: the new sanctions conduit is the old source adapter', (w) => {
    st(w, SEP, R.SAN_S).conduits[lc(NEW.W_S)] = new Set([lc(OLD.A_S), lc(NEW.RR)]);
  }, [/conduit/i]],
  ['a quoteSigner of zero', (w) => {
    st(w, ARB, NEW.C).quoteSigner = ZeroAddress;
  }, [/quoteSigner/i]],
  ['the new vLEI policy pinned to the old root (rootAid copied from the model)', (w) => {
    st(w, ARB, NEW.VD).cfg[lc(NEW.W_SGD)][4] = OLD_ROOT;
  }, [/root/i]],
  ['a new vLEI policy without the model verifier', (w) => {
    dropEvents(w, SEP, NEW.VS, 'VerifierSet');
  }, [/verifier/i]],
  ['a mirror key missing on the new gate', (w) => {
    dropEvents(w, SEP, NEW.G, 'KeyMirrored', (e) => lc(e.args[1]) === lc(K2));
  }, [/key/i]],
  ['another threshold on the new gate', (w) => {
    dropEvents(w, SEP, NEW.G, 'ThresholdMirrored', (e) => lc(e.args[0]) === lc(O1));
    emit(w, SEP, NEW.G, 'gate', 'ThresholdMirrored', [O1, 2n], 12_100_650);
  }, [/threshold/i]],
  ['another code in the new gate storage', (w) => {
    st(w, SEP, NEW.G).codes[1] = 'sanctions-screening-v2';
  }, [/code|storage|slot/i]],
  ['a new adapter on the default send library (the raw setting, not the effective one)', (w) => {
    st(w, SEP, R.EP).send[lc(NEW.A_S)] = { lib: lc(WIRE[SEP].send), isDefault: true };
  }, [/send.?lib|default/i]],
  ['a new adapter whose raw ULN config is unset while the effective one matches', (w) => {
    st(w, SEP, WIRE[SEP].send).raw[lc(NEW.A_S)] = ZERO_ULN;
  }, [/uln|dvn|confirmation/i]],
  ['another executor config on a new adapter', (w) => {
    st(w, ARB, WIRE[ARB].send).exec[lc(NEW.A_D)] = [20000, lc(WIRE[ARB].executor)];
  }, [/executor|message/i]],
  ['other enforced options of one type on a new adapter', (w) => {
    st(w, ARB, NEW.A_D).options[EID[SEP]][1] = '0x0003010011010000000000000000000000000003d090';
  }, [/enforced|option/i]],
  ['a new adapter delegate that is not the model delegate', (w) => {
    st(w, ARB, R.EP).delegates[lc(NEW.A_D)] = S;
  }, [/delegate/i]],
  ['a paused new wrapper', (w) => {
    st(w, ARB, NEW.W_R).paused = true;
  }, [/paused/i]],
  ['the required checks in another order', (w) => {
    st(w, SEP, R.RC_S).codes[lc(NEW.W_S)] = [...CODES].reverse();
  }, [/required/i]],
  ['a delivery binding that is no longer a range', (w) => {
    st(w, ARB, R.EB_D).range[lc(NEW.W_SGD)] = false;
  }, [/range|binding/i]],
  ['a sanctions list with another maximum root age', (w) => {
    st(w, ARB, R.SAN_D).lists[lc(NEW.W_SGD)][0][2] = 86400;
  }, [/list|age/i]],
  ['a composer registered on a new adapter that no old composer maps to', (w) => {
    emit(w, SEP, NEW.A_S, 'adapter', 'ComposerSet', [syn('beef', 7), true], 12_100_800);
  }, [/composer/i]],
  ['the new return receiver not bound to the new composer', (w) => {
    st(w, SEP, NEW.RR).trustedComposer = ZeroAddress;
  }, [/trustedComposer/i]],
  ['another parameter name for one policy', (w) => {
    st(w, SEP, R.MGR_S).params[lc(NEW.W_S)][T][lc(R.RC_S)] = [hashOf('from')];
  }, [/param/i]],
];
for (const [what, mutate, needles] of CASES) {
  test(`final mode: ${what} is a named difference (exit 1)`, async () => {
    const world = makeWorld('final');
    mutate(world);
    assertDifference(await play(world, []), needles);
  });
}

// ── refusals: exit 2, never a pass ───────────────────────────────────────────────────────────────────────────────
test('an RPC error exits 2, the endpoint named by its host only', async () => {
  const world = makeWorld('final');
  world.chains[ARB].opts.failCallTo = NEW.C;
  assertRefused(await play(world, []), [/127\.0\.0\.1/]);
});

test('an RPC that answers HTTP 503 exits 2', async () => {
  const world = makeWorld('final');
  world.chains[ARB].opts.httpStatus = 503;
  assertRefused(await play(world, []), [/127\.0\.0\.1/]);
});

test('an RPC that cannot be reached exits 2', async () => {
  const closed = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  assertRefused(await play(makeWorld('final'), [], { env: { PC_RPC_11155111: `http://127.0.0.1:${closed}/v2/${SECRET}` } }), [/127\.0\.0\.1/]);
});

test('a wrong chain id exits 2, and that chain is not read', async () => {
  const world = makeWorld('final');
  world.chains[ARB].opts.chainId = 1;
  const r = await play(world, []);
  assertRefused(r, [/421614/, /127\.0\.0\.1/]);
  assert.equal(r.calls[ARB].filter((c) => c.method === 'eth_call').length, 0, 'a chain that answered another chain id was read');
});

test('a missing pin file exits 2', async () => {
  const world = makeWorld('final');
  world.pin = null;
  assertRefused(await play(world, []), [/pin|redeploy-neutral-tag/i]);
});

test('a pin file with a malformed address exits 2', async () => {
  const world = makeWorld('final');
  world.pin.predecessor[ARB].COMPOSER_ARBITRUM_FX = '0x3614';
  assertRefused(await play(world, []));
});

test('a missing verifier configuration (the new root) exits 2 in final mode', async () => {
  const world = makeWorld('final');
  world.vleiConfig = null;
  assertRefused(await play(world, []), [/config-verificateur|rootAid|root/i]);
});

test('flags outside the usage exit 2', async () => {
  for (const args of [['--bogus'], ['--discover'], ['--out', '{out}/d.json'], ['--snapshot', '{out}/a.json', '--against', '{out}/b.json'], ['--against'], ['--snapshot']]) {
    const r = await play(makeWorld('final'), args);
    assert.equal(r.status, 2, `${args.join(' ')}\n${show(r)}`);
  }
});

// ── partial mode ─────────────────────────────────────────────────────────────────────────────────────────────────
test('today, every successor null: final exits 1 with each missing successor counted, --partial reports 0 difference', async () => {
  const world = makeWorld('none');
  const final = await play(world, []);
  assert.equal(final.status, 1, show(final));
  const m = DIFF_LINE.exec(lastLine(final));
  assert.ok(m, show(final));
  assert.ok(Number(m[1]) >= 10, `ten successors are missing, ${m[1]} difference(s) reported\n${show(final)}`);
  const partial = await play(world, ['--partial']);
  assert.equal(partial.status, 0, show(partial));
  assert.match(lastLine(partial), ZERO_PARTIAL, show(partial));
});

test('after the destination wrappers are gated (runbook step 6), --partial accepts the prefix and final refuses it', async () => {
  const world = makeWorld('destGated');
  const partial = await play(world, ['--partial']);
  assert.equal(partial.status, 0, show(partial));
  assert.match(lastLine(partial), ZERO_PARTIAL, show(partial));
  assertDifference(await play(world, []), [anyOf(...WSGDX)]);
});

test('--partial still refuses a list that is not a prefix of the model list', async () => {
  const world = makeWorld('destGated');
  const m = st(world, ARB, R.MGR_D);
  for (const sel of [T, TF]) m.lists[lc(NEW.W_SGD)][sel] = [lc(R.RC_D), lc(R.TV_D), lc(R.EB_D)];
  assertDifference(await play(world, ['--partial']), [anyOf(...WSGDX)]);
});

test('--partial still reports a real difference on a successor that exists', async () => {
  const world = makeWorld('destGated');
  st(world, ARB, NEW.W_R).symbol = 'wEURX2';
  assertDifference(await play(world, ['--partial']), [/symbol/i]);
});

// ── discovery ────────────────────────────────────────────────────────────────────────────────────────────────────
// Every leaf of the discovery file, with the tokens of its context: the object keys on its path, the primitive values
// of the objects that hold it, and its own value (hex fragments of a string such as "org:key" count on their own).
function contexts(json) {
  const out = [];
  const tokensOf = (v) => {
    if (v === null || v === undefined) return [];
    const s = lc(String(v));
    return [s, ...(s.match(/0x[0-9a-f]+/g) ?? [])];
  };
  const walk = (node, keys, inherited) => {
    if (node === null || typeof node !== 'object') { out.push({ keys, value: node, tokens: new Set([...inherited, ...tokensOf(node)]) }); return; }
    const isArr = Array.isArray(node);
    const own = isArr ? [] : Object.values(node).filter((v) => v === null || typeof v !== 'object').flatMap(tokensOf);
    for (const [k, v] of Object.entries(node)) walk(v, isArr ? keys : [...keys, lc(k)], [...inherited, ...own, ...(isArr ? [] : tokensOf(k))]);
  };
  walk(json, [], []);
  return out;
}
// A term is a value, or a list of alternatives (values or regexes) of which one token must match.
const hit = (tokens, term) => (Array.isArray(term) ? term : [term]).some((t) => (t instanceof RegExp ? [...tokens].some((x) => t.test(x)) : tokens.has(lc(String(t)))));
const coOccur = (ctx, terms) => ctx.some((c) => terms.every((t) => hit(c.tokens, t)));
const countOf = (ctx, terms, n) => ctx.some((c) => c.keys.some((k) => /count/.test(k)) && String(c.value) === String(n) && terms.every((t) => hit(c.tokens, t)));

let discovery;
/** One discovery run on the world of phase 0 (every successor null), shared by the tests that read its file. */
function discoverOnce() {
  discovery ??= play(makeWorld('none'), ['--discover', '--out', '{out}/discovery.json']);
  return discovery;
}
function discoveredFile(r) {
  assert.equal(r.status, 0, show(r));
  assert.ok(r.files['discovery.json'], `no discovery file written\n${show(r)}`);
  return { text: lc(r.files['discovery.json']), ctx: contexts(JSON.parse(r.files['discovery.json'])) };
}

test('--discover (phase 0, every successor null) writes a JSON file of addresses: no URL, no key', async () => {
  const r = await discoverOnce();
  const { text } = discoveredFile(r);
  assert.ok(!/https?:\/\//.test(text), 'the discovery file carries a URL');
  assertNoSecret(r);
});

test('--discover replays the mirror keys and thresholds of the old gate to their final state', async () => {
  const { text, ctx } = discoveredFile(await discoverOnce());
  assert.ok(coOccur(ctx, [O1, K1]), 'key K1 of org O1 not discovered');
  assert.ok(coOccur(ctx, [O2, K2]), 'key K2 of org O2 not discovered');
  assert.ok(!coOccur(ctx, [O2, K1]), 'key K1 of org O2 was switched off and is listed');
  assert.ok(!text.includes(lc(K3)), 'key K3 was switched off and is listed');
  assert.ok(coOccur(ctx, [O1, 3]), 'threshold of O1 is not its last value, 3');
  assert.ok(coOccur(ctx, [O2, 4]), 'threshold of O2 (4) not discovered');
});

test('--discover replays the vLEI verifiers and the adapter composers, active only', async () => {
  const { text, ctx } = discoveredFile(await discoverOnce());
  assert.ok(coOccur(ctx, [[OLD.VS, String(SEP)], R.V1]), 'the source vLEI verifier is not discovered');
  assert.ok(coOccur(ctx, [[OLD.VD, String(ARB)], R.V1]), 'the destination vLEI verifier is not discovered');
  assert.ok(!text.includes(lc(V_OLD)), 'a verifier set then unset is listed');
  assert.ok(coOccur(ctx, [[OLD.A_S, String(SEP)], OLD.RR]), 'the source adapter composer (the return receiver) is not discovered');
  assert.ok(coOccur(ctx, [[OLD.A_D, String(ARB)], OLD.C]), 'the destination adapter composer is not discovered');
  assert.ok(!text.includes(lc(RETIRED_S)) && !text.includes(lc(RETIRED_D)), 'a composer registered then removed is listed');
});

test('--discover probes every address of both trackers and the pin file for conduits, with their count', async () => {
  const { ctx } = discoveredFile(await discoverOnce());
  const san = (x) => [x, /sanction/];
  const vl = (x) => [x, /vlei/];
  assert.ok(coOccur(ctx, [san(R.SAN_S), OLD.W_S, OLD.A_S]), 'source sanctions conduit: the adapter');
  assert.ok(coOccur(ctx, [san(R.SAN_S), OLD.W_S, OLD.RR]), 'source sanctions conduit: the return receiver');
  assert.ok(coOccur(ctx, [vl(OLD.VS), OLD.W_S, OLD.RR]), 'source vLEI conduit: the return receiver');
  assert.ok(coOccur(ctx, [vl(OLD.VS), OLD.W_S, RR_V3]), 'a conduit named only inside a sentence of the private tracker is missed');
  assert.ok(coOccur(ctx, [vl(OLD.VS), OLD.W_S, RR_GEN1]), 'a conduit named only in the public tracker history is missed');
  assert.ok(coOccur(ctx, [san(R.SAN_D), OLD.W_SGD, OLD.C]), 'destination sanctions conduit: the composer');
  assert.ok(countOf(ctx, [san(R.SAN_S)], 2), 'the source sanctions policy conduit count (2) is not recorded');
  assert.ok(countOf(ctx, [vl(OLD.VS)], 3), 'the source vLEI policy conduit count (3) is not recorded');
  assert.ok(countOf(ctx, [san(R.SAN_D)], 1), 'the destination sanctions policy conduit count (1) is not recorded');
});

test('--discover pages its log queries when the RPC caps the block range (wiring-check paging)', async () => {
  const world = makeWorld('none');
  world.chains[SEP].opts.cap = 100_000;
  const { text, ctx } = discoveredFile(await play(world, ['--discover', '--out', '{out}/discovery.json']));
  assert.ok(coOccur(ctx, [O1, K1]) && coOccur(ctx, [O2, K2]), 'keys lost under paging');
  assert.ok(!text.includes(lc(K3)) && !coOccur(ctx, [O2, K1]), 'a late switch-off was lost under paging');
  assert.ok(coOccur(ctx, [O1, 3]), 'a late threshold was lost under paging');
  assert.ok(!text.includes(lc(V_OLD)), 'a late verifier unset was lost under paging');
});

test('--discover: a log range error that never ends is an error (exit 2), not an empty set', async () => {
  const world = makeWorld('none');
  world.chains[SEP].opts.cap = 0;
  assertRefused(await play(world, ['--discover', '--out', '{out}/discovery.json']));
});

test('--discover: pruned history is an error (exit 2)', async () => {
  const world = makeWorld('none');
  world.chains[ARB].opts.pruned = true;
  assertRefused(await play(world, ['--discover', '--out', '{out}/discovery.json']), [/histor|prun|archive/i]);
});

test('--discover stops on a restriction found on an old wrapper (exit 1)', async () => {
  const world = makeWorld('none');
  emit(world, SEP, OLD.W_S, 'wrapper', 'AddressRestricted', [PARTY, true, 'fixture restriction'], 11_990_000);
  const r = await play(world, ['--discover', '--out', '{out}/discovery.json']);
  assert.equal(r.status, 1, show(r));
  assert.match(r.out + r.err, /stop: the copy needs the owner/, show(r));
});

test('--discover stops on a frozen balance found on an old wrapper (exit 1)', async () => {
  const world = makeWorld('none');
  emit(world, ARB, OLD.W_SGD, 'wrapper', 'BalanceFrozen', [PARTY, 5n * 10n ** 18n, 'fixture freeze'], 323_000_000);
  const r = await play(world, ['--discover', '--out', '{out}/discovery.json']);
  assert.equal(r.status, 1, show(r));
  assert.match(r.out + r.err, /stop: the copy needs the owner/, show(r));
});

// ── snapshot of the old generation ───────────────────────────────────────────────────────────────────────────────
async function snapshotThen(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'redeploy-parity-snap-'));
  try {
    const world = makeWorld('none');
    const snap = await play(world, ['--snapshot', '{out}/old-before.json'], { outDir: dir });
    assert.equal(snap.status, 0, show(snap));
    assert.ok(snap.files['old-before.json'], `no snapshot written\n${show(snap)}`);
    assert.ok(lc(snap.files['old-before.json']).includes(lc(OLD.W_SGD)), 'the snapshot does not name the old wrappers');
    assertNoSecret(snap);
    mutate(world);
    return await play(world, ['--against', '{out}/old-before.json'], { outDir: dir });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('--snapshot records the old generation (every successor null) and --against the same state gives 0 difference', async () => {
  assertZero(await snapshotThen(() => {}));
});

test('--against: a policy removed from an old wrapper list is a difference', async () => {
  const r = await snapshotThen((w) => {
    const m = st(w, ARB, R.MGR_D);
    m.lists[lc(OLD.W_SGD)][T] = m.lists[lc(OLD.W_SGD)][T].filter((p) => p !== lc(R.SAN_D));
  });
  assertDifference(r, [anyOf(...WSGDX)]);
});

test('--against: a composer registered on an old adapter is a difference', async () => {
  const r = await snapshotThen((w) => emit(w, SEP, OLD.A_S, 'adapter', 'ComposerSet', [syn('beef', 8), true], 12_150_500));
  assertDifference(r, [/composer/i]);
});

test('--against a snapshot that does not exist exits 2', async () => {
  assertRefused(await play(makeWorld('none'), ['--against', '{out}/missing.json']));
});

// ── R2b-2b: four ways the reader could print 0 difference while the chains differ ────────────────────────────────
// The fixture difference most of these tests hide behind a defect: the new gate lacks the mirror key K1 of org O1. With
// whole history it is a named difference; each defect below would drop the old gate's KeyMirrored(O1, K1) of block
// 11,936,010 from the model as well, and both sides would agree.
const PRUNE_BELOW = 11_936_015; // after the old gate's creation (11,936,000) and its KeyMirrored(O1, K1)
const withoutKeyK1 = (w) => dropEvents(w, SEP, NEW.G, 'KeyMirrored', (e) => lc(e.args[0]) === lc(O1) && lc(e.args[1]) === lc(K1));
const prunedBelow = (n) => (address, block, truth) => (block < n ? '0x' : truth);

test('control: the new gate without the mirror key (O1, K1) is a named difference when the endpoint keeps all state', async () => {
  const world = makeWorld('final');
  withoutKeyK1(world);
  assertDifference(await play(world, []), [/key/i]);
});

// 1. eth_getCode in the creation-block bisection
test('bisection: eth_getCode answering "0x" where state is pruned is refused (exit 2), never read as "no code"', async () => {
  // A full node keeps the logs and recent state; below its horizon it answers "0x" for every address. The bisection then
  // takes the horizon for the old gate's creation, the replay starts there, and the key the new gate lacks leaves the
  // model too. The endpoint (block 1,000,000) and the reused manager (11,900,000) have code at any block a corridor
  // contract was created: their "no code" at the block before the creation found is the witness of pruned state.
  const world = makeWorld('final');
  withoutKeyK1(world);
  world.chains[SEP].opts.getCode = prunedBelow(PRUNE_BELOW);
  assertRefused(await play(world, []), [/127\.0\.0\.1/, /archive|histor|prun/i]);
});

test('--discover: eth_getCode answering "0x" where state is pruned is refused (exit 2), and no discovery file is written', async () => {
  const world = makeWorld('none');
  world.chains[SEP].opts.getCode = prunedBelow(PRUNE_BELOW);
  const r = await play(world, ['--discover', '--out', '{out}/discovery.json']);
  assertRefused(r, [/archive|histor|prun/i]);
  assert.deepEqual(Object.keys(r.files), [], 'a discovery file was written from pruned state');
});

for (const [what, value] of [['null', null], ['a number', 0], ['a string that is not hex', '0xzz']]) {
  test(`bisection: eth_getCode answering ${what} is an RPC error (exit 2), read neither as "no code" nor as code`, async () => {
    // Only the old gate's answers are wrong here: the endpoint and the manager answer truly, so the witness of pruned
    // state cannot catch it; the type of the answer must.
    const world = makeWorld('final');
    withoutKeyK1(world);
    world.chains[SEP].opts.getCode = (address, block, truth) => (address === lc(OLD.G) && block < PRUNE_BELOW ? value : truth);
    assertRefused(await play(world, []), [/127\.0\.0\.1/, /eth_getCode/]);
  });
}

test('eth_getCode answering null at the block read is an RPC error (exit 2), not "no code at the successor"', async () => {
  const world = makeWorld('final');
  world.chains[ARB].opts.getCode = (address, block, truth) => (address === lc(NEW.C) ? null : truth);
  assertRefused(await play(world, []), [/127\.0\.0\.1/, /eth_getCode/]);
});

// 2. a log of a queried topic and address that does not decode
/** Appends a raw log to the chain, as the endpoint would return it (topics and data as given, never encoded). */
function rawLog(world, id, address, topics, data, block) {
  const ch = world.chains[id];
  const logIndex = ch.events.filter((e) => e.block === block).length;
  ch.events.push({ address: lc(address), name: 'undecodable', args: [], block, logIndex, data, topics: topics.map(lc) });
}
const topicOf = (kind, name) => IFACE[kind].getEvent(name).topicHash;
const BOOL_TRUE = ABI.encode(['bool'], [true]);
const UNDECODABLE = [
  // what, stage, args, chain, contract, its pin name, kind, event, topics after topic0, data, block
  ['ThresholdMirrored on the old gate, without its data', 'final', [], SEP, OLD.G, 'BENEFICIARY_GATE', 'gate', 'ThresholdMirrored', [O1], '0x', 11_960_000],
  ['ComposerSet on the old source adapter, without its indexed composer', 'final', [], SEP, OLD.A_S, 'SRC_ADAPTER_FX', 'adapter', 'ComposerSet', [], BOOL_TRUE, 11_960_000],
  ['VerifierSet on the new destination vLEI policy, without its data', 'final', [], ARB, NEW.VD, 'VLEI_POLICY_DST', 'vlei', 'VerifierSet', [zeroPadValue(R.V1, 32)], '0x', 330_000_800],
  ['KeyMirrored on the old gate, without its key topic, in --discover', 'none', ['--discover', '--out', '{out}/discovery.json'], SEP, OLD.G, 'BENEFICIARY_GATE', 'gate', 'KeyMirrored', [O1], BOOL_TRUE, 11_960_000],
];
for (const [what, stage, args, id, address, pinName, kind, event, rest, data, block] of UNDECODABLE) {
  test(`a log that does not decode is an error (exit 2) naming the contract and the topic: ${what}`, async () => {
    const world = makeWorld(stage);
    rawLog(world, id, address, [topicOf(kind, event), ...rest], data, block);
    const r = await play(world, args);
    assertRefused(r, [anyOf(address, pinName), anyOf(event, topicOf(kind, event))]);
    assert.deepEqual(Object.keys(r.files), [], 'a file was written past a log that does not decode');
  });
}

// 3. --after <chain id>:<block>: the read block must not lie before the step's block
const afterArg = (id, block) => ['--after', `${id}:${block}`];
/** A block number as printed, with or without thousands separators. */
const numberIn = (n) => new RegExp(`(?<![0-9])${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '[,_ ]?')}(?![0-9])`);

test('--after: a read block below the step block on one chain is refused (exit 2), the chain and the block named', async () => {
  // The step was mined two blocks before the head; the read, behind the head, still sees the state before it.
  const step = HEAD[ARB] - 2;
  const r = await play(makeWorld('final'), [...afterArg(SEP, HEAD[SEP] - 1000), ...afterArg(ARB, step)]);
  assertRefused(r, [/421614/, numberIn(step)]);
  assert.ok(r.calls[ARB].some((c) => c.method === 'eth_blockNumber'), `the head of chain ${ARB} was never read\n${show(r)}`);
});

test('--after with --partial (the run after each step): a step block beyond the endpoint head is refused (exit 2)', async () => {
  const step = HEAD[SEP] + 3;
  const r = await play(makeWorld('destGated'), ['--partial', ...afterArg(SEP, step)]);
  assertRefused(r, [/11155111/, numberIn(step)]);
});

test('--after with --against: a read block below the step block is refused (exit 2)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'redeploy-parity-after-'));
  try {
    const world = makeWorld('none');
    const snap = await play(world, ['--snapshot', '{out}/old-before.json'], { outDir: dir });
    assert.equal(snap.status, 0, show(snap));
    const step = HEAD[ARB] - 1;
    const r = await play(world, ['--against', '{out}/old-before.json', ...afterArg(SEP, HEAD[SEP] - 1000), ...afterArg(ARB, step)], { outDir: dir });
    assertRefused(r, [/421614/, numberIn(step)]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--after at or below the read block changes nothing: final, --partial and --against pass as without it', async () => {
  const both = [...afterArg(SEP, HEAD[SEP] - 50), ...afterArg(ARB, HEAD[ARB] - 50)];
  assertZero(await play(makeWorld('final'), both));
  const partial = await play(makeWorld('destGated'), ['--partial', ...afterArg(ARB, HEAD[ARB] - 50)]);
  assert.equal(partial.status, 0, show(partial));
  assert.match(lastLine(partial), ZERO_PARTIAL, show(partial));
  const dir = mkdtempSync(join(tmpdir(), 'redeploy-parity-after-'));
  try {
    const world = makeWorld('none');
    const snap = await play(world, ['--snapshot', '{out}/old-before.json'], { outDir: dir });
    assert.equal(snap.status, 0, show(snap));
    assertZero(await play(world, ['--against', '{out}/old-before.json', ...both], { outDir: dir }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--after in any other form than <chain id>:<block>, or twice for one chain, is a usage error (exit 2)', async () => {
  const forms = [['--after'], ['--after', String(HEAD[ARB])], ['--after', `1:${HEAD[ARB]}`], ['--after', `${ARB}:soon`],
    ['--after', `${ARB}:-5`], [...afterArg(ARB, 100), ...afterArg(ARB, 200)]];
  for (const args of forms) {
    const r = await play(makeWorld('final'), args);
    assert.equal(r.status, 2, `${args.join(' ')}\n${show(r)}`);
    assert.ok(!lastLine(r).startsWith(`${NAME}: 0`), `${args.join(' ')}: a usage error read as a pass\n${show(r)}`);
  }
});

// 4. behaviour that had no test
test('bisection: two nodes that disagree about the creation block are refused (exit 2), the contract and the host named', async () => {
  // Behind one endpoint, the node that answers a block for the second time has the old gate one block later (a load
  // balancer's second node); the first answer for each block is the truth. The bisection's last probes are second answers.
  const world = makeWorld('final');
  const created = world.chains[SEP].contracts.get(lc(OLD.G)).created;
  const asked = new Set();
  world.chains[SEP].opts.getCode = (address, block, truth) => {
    if (address !== lc(OLD.G)) return truth;
    if (!asked.has(block)) { asked.add(block); return truth; }
    return block > created ? FAKE_CODE : '0x';
  };
  assertRefused(await play(world, []), [/127\.0\.0\.1/, anyOf(OLD.G, 'BENEFICIARY_GATE')]);
});

// The slow witness of the rate limit runs in the background from the first rate-limit test on (it waits about a
// minute by design: seven attempts, the pause doubling from 0.8 s); the last test of this file reads it.
let exhausted;
function exhaustion() {
  exhausted ??= (async () => {
    const world = makeWorld('final');
    world.chains[ARB].opts.rateLimit = () => 'http';
    const r = await play(world, [], { timeoutMs: 150_000 });
    return { r, arrivals: world.chains[ARB].arrivals };
  })();
  return exhausted;
}

test('rate limit: HTTP 429 and a JSON-RPC "rate limit" are retried after a pause that grows, and the result is unchanged', async () => {
  exhaustion();
  const world = makeWorld('final');
  world.chains[ARB].opts.rateLimit = (n) => (n <= 2 ? 'http' : undefined);
  world.chains[SEP].opts.rateLimit = (n) => (n === 1 ? 'json' : undefined);
  assertZero(await play(world, []));
  const t = world.chains[ARB].arrivals.slice(0, 3).map((a) => a.t);
  assert.ok(t[1] - t[0] >= 500, `chain ${ARB}: the request after a 429 came ${Math.round(t[1] - t[0])} ms later, with no pause`);
  assert.ok(t[2] - t[1] >= 1000, `chain ${ARB}: the pause after a second 429 (${Math.round(t[2] - t[1])} ms) did not grow`);
});

test('rate limit: at most eight requests are in flight at one endpoint', async () => {
  const world = makeWorld('final');
  for (const id of [SEP, ARB]) world.chains[id].opts.delayMs = 10;
  assertZero(await play(world, []));
  for (const id of [SEP, ARB]) {
    assert.ok(world.chains[id].maxInFlight <= 8, `chain ${id}: ${world.chains[id].maxInFlight} requests in flight at once`);
  }
});

const PIN_REFUSALS = [
  ['a successor equal to its own predecessor', (p) => { p.successor[ARB].WRAP_SGD = OLD.W_SGD; }, [/WRAP_SGD/]],
  ['a successor equal to a reused contract, in another case', (p) => { p.successor[ARB].WRAP_SGD = lc(R.MGR_D); }, [/WRAP_SGD/]],
  ['two successors at one address on one chain', (p) => { p.successor[ARB].WRAP_EUR = p.successor[ARB].WRAP_SGD; }, [/WRAP_EUR/, /WRAP_SGD/]],
  // R2b-2f, the lead's ruling of 2026-12-12 (an address is per chain): the two cross-chain cases that stood here
  // (a successor equal to a predecessor of the other chain; two successors at one address on two chains) are no longer
  // refusals of the pin; see "one address on the two chains" below.
];
for (const [what, edit, needles] of PIN_REFUSALS) {
  test(`the pin file is refused (exit 2), the entries named: ${what}`, async () => {
    const world = makeWorld('final');
    edit(world.pin);
    assertRefused(await play(world, []), needles);
  });
}

test('a record is never overwritten: --snapshot and --discover --out on a file that exists exit 2 and leave it as it was', async () => {
  for (const args of [['--snapshot', '{out}/record.json'], ['--discover', '--out', '{out}/record.json']]) {
    const dir = mkdtempSync(join(tmpdir(), 'redeploy-parity-record-'));
    try {
      const before = '{ "record": "written earlier, kept as it is" }\n';
      writeFileSync(join(dir, 'record.json'), before);
      const r = await play(makeWorld('none'), args, { outDir: dir });
      assertRefused(r, [/record\.json/]);
      assert.equal(r.files['record.json'], before, `${args[0]}: the record that existed was changed`);
      assert.deepEqual(Object.keys(r.files), ['record.json'], `${args[0]}: another file was written beside it`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('--against refuses a snapshot that records other contracts than the pin names (exit 2), the contract named', async () => {
  const cases = [
    ['another address for WRAP_SGD', (s) => { s.contracts.WRAP_SGD.address = syn('ab', 1); }, /WRAP_SGD/],
    ['no COMPOSER_ARBITRUM_FX', (s) => { delete s.contracts.COMPOSER_ARBITRUM_FX; }, /COMPOSER_ARBITRUM_FX/],
  ];
  for (const [what, edit, needle] of cases) {
    const dir = mkdtempSync(join(tmpdir(), 'redeploy-parity-against-'));
    try {
      const world = makeWorld('none');
      const snap = await play(world, ['--snapshot', '{out}/old-before.json'], { outDir: dir });
      assert.equal(snap.status, 0, show(snap));
      const file = join(dir, 'old-before.json');
      const recorded = JSON.parse(readFileSync(file, 'utf8'));
      edit(recorded);
      writeFileSync(file, JSON.stringify(recorded, null, 2) + '\n');
      const r = await play(world, ['--against', '{out}/old-before.json'], { outDir: dir });
      assert.equal(r.status, 2, `${what}\n${show(r)}`);
      assertRefused(r, [needle]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

// ── R2b-2c: the last ways to read a broken answer as a fact ───────────────────────────────────────────────────────
// R2-c runs --partial --after after every broadcast step: a broken answer read as a fact there lets a wrong configuration
// pass into the new generation. Each refusal below has its accepted control beside it.
const HOST = /127\.0\.0\.1/;
const selectorOf = (kind, fn) => lc(IFACE[kind].getFunction(fn).selector);

// 1. eth_call answering a value that is not a hex string
const NOT_HEX = [['null', null], ['a number', 1], ['an object', {}], ['a string that is not hex', '0xzz']];
for (const [what, value] of NOT_HEX) {
  test(`eth_call answering ${what} to a getter of a successor is an RPC error (exit 2) naming the host, the method and the contract`, async () => {
    // Read as a revert, the new composer's quoteSigner() would be "reverted": a difference (exit 1) blamed on the chain.
    const world = makeWorld('final');
    const sel = selectorOf('composer', 'quoteSigner');
    let asked = 0;
    world.chains[ARB].opts.call = ({ to, selector }, truth) => {
      if (to === lc(NEW.C) && selector === sel) { asked++; return value; }
      return truth();
    };
    const r = await play(world, []);
    assert.ok(asked > 0, `fixture: the new composer's quoteSigner() was never asked\n${show(r)}`);
    assertRefused(r, [HOST, /eth_call/, anyOf(NEW.C, 'COMPOSER_ARBITRUM_FX')]);
  });
}

test('eth_call answering null to a getter of a predecessor is an RPC error naming the host and the method, not a pin that names another contract', async () => {
  const world = makeWorld('final');
  const sel = selectorOf('composer', 'quoteSigner');
  world.chains[ARB].opts.call = ({ to, selector }, truth) => (to === lc(OLD.C) && selector === sel ? null : truth());
  const r = await play(world, []);
  assertRefused(r, [HOST, /eth_call/, anyOf(OLD.C, 'COMPOSER_ARBITRUM_FX')]);
  assert.doesNotMatch(r.err, /pin names another contract/, `a broken answer is blamed on the pin file\n${show(r)}`);
});

test('a required-checks policy that answers null once, on the probe of its kind, is an RPC error (exit 2), never a policy of another kind', async () => {
  // Read as a revert, the probe moves on and the policy is taken for "other" on both wrappers: its requiredChecks is
  // never compared, and the new source wrapper's checks in another order pass as 0 difference.
  const world = makeWorld('final');
  st(world, SEP, R.RC_S).codes[lc(NEW.W_S)] = [...CODES].reverse();
  const sel = selectorOf('rc', 'requiredChecks');
  let broken = 0;
  world.chains[SEP].opts.call = ({ to, selector }, truth) => {
    if (to === lc(R.RC_S) && selector === sel && broken === 0) { broken++; return null; }
    return truth();
  };
  const r = await play(world, []);
  assert.equal(broken, 1, `fixture: the required-checks policy was never probed\n${show(r)}`);
  assertRefused(r, [HOST, /eth_call/, anyOf(R.RC_S)]);
});

test('control: the same checks in another order, every answer whole, are a named difference on the required checks (exit 1)', async () => {
  const world = makeWorld('final');
  st(world, SEP, R.RC_S).codes[lc(NEW.W_S)] = [...CODES].reverse();
  assertDifference(await play(world, []), [/required/i]);
});

// 2. eth_call answering "0x": no such getter only where the address has code at the block read
const otherListAge = (w) => { st(w, ARB, R.SAN_D).lists[lc(NEW.W_SGD)][0][2] = 86400; };

test('eth_call answering "0x" from an address without a contract (a wrong address in a policy list) is an RPC error (exit 2)', async () => {
  // Both wSGDX lists name the reused sanctions policy, and no contract lives at its address. Read as "no such getter",
  // every probe fails, the policy is "other" on both sides, and the run passes.
  const world = makeWorld('final');
  world.chains[ARB].contracts.delete(lc(R.SAN_D));
  assertRefused(await play(world, []), [HOST, anyOf(R.SAN_D)]);
});

test('eth_call answering "0x" where the endpoint no longer serves the state (no code at the block read) is an RPC error (exit 2), and hides no difference', async () => {
  // The new wSGDX's sanctions list carries another maximum root age; the endpoint answers "0x" for the policy's calls and
  // its code, as a node answers below its state horizon.
  const world = makeWorld('final');
  otherListAge(world);
  let empty = 0;
  world.chains[ARB].opts.call = ({ to }, truth) => (to === lc(R.SAN_D) ? (empty++, '0x') : truth());
  world.chains[ARB].opts.getCode = (address, block, truth) => (address === lc(R.SAN_D) ? '0x' : truth);
  const r = await play(world, []);
  assert.ok(empty > 0, `fixture: the sanctions policy was never called\n${show(r)}`);
  assertRefused(r, [HOST, anyOf(R.SAN_D)]);
});

/** A contract whose fallback answers nothing: a function it does not have returns "0x" instead of reverting. */
function emptyFallback(world) {
  const seen = { empty: 0 };
  for (const id of [SEP, ARB]) {
    world.chains[id].opts.call = (q, truth) => {
      try { return truth(); } catch (e) {
        if (e instanceof RpcError && e.code === 3) { seen.empty++; return '0x'; }
        throw e;
      }
    };
  }
  return seen;
}

test('control: "0x" from a contract with code (a fallback that answers nothing) still reads as "no such getter": 0 difference', async () => {
  const world = makeWorld('final');
  const seen = emptyFallback(world);
  assertZero(await play(world, []));
  assert.ok(seen.empty > 0, 'fixture: no call reached a function the contract does not have');
});

test('control: behind the same fallback, a sanctions list with another maximum root age is a named difference (exit 1)', async () => {
  const world = makeWorld('final');
  otherListAge(world);
  emptyFallback(world);
  assertDifference(await play(world, []), [/list|age/i]);
});

// 3. eth_getStorageAt answering anything but a word of 64 hex digits
const BAD_WORDS = [
  ['null for the length (slot 2)', 2n, () => null],
  ['"0x" for the length', 2n, () => '0x'],
  ['a number for the length', 2n, () => 3],
  ['a quantity without its leading zeros ("0x3") for the length', 2n, () => '0x3'],
  ['a word one byte too long for the length', 2n, (truth) => truth + '00'],
  ['null for the second code', CODES_BASE + 1n, () => null],
  ['a word one hex digit short for the second code', CODES_BASE + 1n, (truth) => truth.slice(0, -1)],
];
for (const [what, slotAsked, answer] of BAD_WORDS) {
  test(`eth_getStorageAt answering ${what} of the new gate is an RPC error (exit 2) naming the host and the method`, async () => {
    const world = makeWorld('final');
    let asked = 0;
    world.chains[SEP].opts.storage = (address, slot, truth) => {
      if (address === lc(NEW.G) && slot === slotAsked) { asked++; return answer(truth); }
      return truth;
    };
    const r = await play(world, []);
    assert.ok(asked > 0, `fixture: that word of the new gate was never read\n${show(r)}`);
    assertRefused(r, [HOST, /eth_getStorageAt/]);
  });
}

test('eth_getStorageAt answering quantities (leading zeros dropped) for both gates is an RPC error (exit 2), never a pass', async () => {
  // Both sides are read through the same broken answers and agree: the comparison alone cannot see it.
  const world = makeWorld('final');
  world.chains[SEP].opts.storage = (address, slot, truth) => '0x' + BigInt(truth).toString(16);
  assertRefused(await play(world, []), [HOST, /eth_getStorageAt/]);
});

test('control: storage words as a node answers them are read and compared: identical gates give 0 difference', async () => {
  const r = await play(makeWorld('final'), []);
  assertZero(r);
  for (const g of [OLD.G, NEW.G]) {
    assert.ok(r.calls[SEP].some((c) => c.method === 'eth_getStorageAt' && lc(c.params[0]) === lc(g)), `the storage of the gate ${g} was not read`);
  }
});

// 4. --after at the boundary, and outside the modes that compare
test('--after at the boundary: the read is at the head minus 8, and --after <chain>:<head - 8> on both chains passes', async () => {
  const r = await play(makeWorld('final'), [...afterArg(SEP, HEAD[SEP] - 8), ...afterArg(ARB, HEAD[ARB] - 8)]);
  assertZero(r);
  for (const id of [SEP, ARB]) {
    const read = [...new Set(r.calls[id].filter((c) => c.method === 'eth_call').map((c) => Number(BigInt(c.params[1]))))];
    assert.deepEqual(read, [HEAD[id] - 8], `chain ${id}: state read at ${read.join(', ')}, not at the head ${HEAD[id]} minus 8`);
  }
});

for (const id of [SEP, ARB]) {
  test(`--after at the boundary: --after ${id}:<head - 7> is refused (exit 2), the chain and the block named`, async () => {
    const other = id === SEP ? ARB : SEP;
    const r = await play(makeWorld('final'), [...afterArg(other, HEAD[other] - 8), ...afterArg(id, HEAD[id] - 7)]);
    assertRefused(r, [new RegExp(String(id)), numberIn(HEAD[id] - 7)]);
  });
}

for (const [mode, args] of [['--discover', ['--discover', '--out', '{out}/discovery.json']], ['--snapshot', ['--snapshot', '{out}/old-before.json']]]) {
  test(`--after with ${mode} is a usage error (exit 2): the usage is printed and no file is written`, async () => {
    const r = await play(makeWorld('none'), [...args, ...afterArg(SEP, HEAD[SEP] - 50)]);
    assertRefused(r, [/usage:/]);
    assert.deepEqual(Object.keys(r.files), [], `${mode} with --after wrote a file`);
  });
}

// 5. the witness probes of a creation block in one JSON-RPC batch
const atBlock = (tag, n) => typeof tag === 'string' && /^0x[0-9a-f]+$/i.test(tag) && Number(BigInt(tag)) === n;
const asksCode = (arrival, address, block) => arrival.messages.some((m) => m.method === 'eth_getCode' && lc(m.params[0]) === lc(address) && atBlock(m.params[1], block));
// contracts whose creation block no tracker records, so the reader bisects it: old and new, on both chains
const BISECTED = [[SEP, OLD.G], [SEP, NEW.W_S], [ARB, OLD.W_SGD], [ARB, NEW.VD]];

test('bisection: the three witness probes of a creation block go out in one JSON-RPC batch request', async () => {
  // The address at the block before its creation and at its creation, and the LayerZero endpoint at the block before:
  // one backend of a load-balanced gateway must answer all three.
  const world = makeWorld('final');
  const r = await play(world, []);
  assertZero(r);
  for (const [id, address] of BISECTED) {
    const created = world.chains[id].contracts.get(lc(address)).created;
    const probes = [[address, created - 1], [address, created], [R.EP, created - 1]];
    const together = world.chains[id].arrivals.filter((a) => a.batch && probes.every(([x, b]) => asksCode(a, x, b)));
    const holding = world.chains[id].arrivals.filter((a) => probes.some(([x, b]) => asksCode(a, x, b)));
    assert.ok(together.length >= 1, `chain ${id}: the witness probes of ${address} (created at ${created}) did not go out in one batch;`
      + ` ${holding.length} request(s) hold them: ${holding.map((a) => (a.batch ? `batch of ${a.messages.length}` : 'single')).join(', ')}`);
  }
});

const BROKEN_BATCHES = [
  ['an id without its answer', (answers) => answers.slice(1)],
  ['an answer without its id', (answers) => answers.map((a, i) => (i === 0 ? { jsonrpc: a.jsonrpc, result: a.result } : a))],
  ['an answer that is an error member', (answers) => answers.map((a, i) => (i === answers.length - 1 ? { jsonrpc: '2.0', id: a.id, error: { code: -32603, message: 'internal error' } } : a))],
  ['an answer that carries a result and an error member', (answers) => answers.map((a, i) => (i === 0 ? { ...a, error: { code: -32603, message: 'internal error' } } : a))],
  ['one error object instead of a list (a gateway that takes no batch)', () => ({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'batch requests are not supported' } })],
];
for (const [what, answer] of BROKEN_BATCHES) {
  test(`bisection: a batch answered with ${what} is an RPC error (exit 2), the host named`, async () => {
    const world = makeWorld('final');
    world.chains[SEP].opts.batchAnswer = answer;
    const r = await play(world, []);
    assert.ok(world.chains[SEP].arrivals.some((a) => a.batch), `no batch request reached chain ${SEP}: the witness probes went out one by one\n${show(r)}`);
    assertRefused(r, [HOST]);
  });
}

test('control: a batch answered in another order is matched by id (JSON-RPC 2.0): identical state still gives 0 difference', async () => {
  const world = makeWorld('final');
  let reversed = 0;
  for (const id of [SEP, ARB]) world.chains[id].opts.batchAnswer = (answers) => { reversed++; return [...answers].reverse(); };
  assertZero(await play(world, []));
  assert.ok(reversed > 0, 'no batch request reached the stubs: the witness probes went out one by one');
});

// ── R2b-2d: the kind probes and the receive ULN exception of owner batch 19 ──────────────────────────────────────────
// R2-c runs --partial --after after every step and ends on "0 difference": a policy taken for "other" has its own facts
// never compared, and a receive ULN config that differs by batch 19's decision alone would stop the run for good.
const wordOf = (n) => BigInt(n).toString(16).padStart(64, '0');

// 1. A kind probe answered with hex data that does not decode to the probed function's return type
const UNDECODED_CHECKS = [
  ['one byte', '0x00'],
  ['a dynamic answer cut after its first word (an offset to nothing)', '0x' + wordOf(32)],
  ['the answer of another function (an address word where a string[] is due)', '0x' + wordOf(R.SEAL_S)],
  ['a length beyond the data (five checks announced, none sent)', '0x' + wordOf(32) + wordOf(5)],
];
for (const [what, answer] of UNDECODED_CHECKS) {
  test(`kind probe: requiredChecks() answered with ${what} is an RPC error (exit 2) naming the chain, the policy and the function, never "other"`, async () => {
    // Read as a revert, the probe moves on and the policy is kept as "other" for both source wrappers: its required checks
    // are never compared, and the new wrapper's checks in another order pass as 0 difference.
    const world = makeWorld('final');
    st(world, SEP, R.RC_S).codes[lc(NEW.W_S)] = [...CODES].reverse();
    const sel = selectorOf('rc', 'requiredChecks');
    let probed = 0;
    world.chains[SEP].opts.call = ({ to, selector }, truth) => {
      if (to === lc(R.RC_S) && selector === sel && probed === 0) { probed++; return answer; }
      return truth();
    };
    const r = await play(world, []);
    assert.equal(probed, 1, `fixture: the required-checks policy was never probed\n${show(r)}`);
    assertRefused(r, [/11155111/, anyOf(R.RC_S), /requiredChecks/]);
  });
}

test('kind probe: binding() answered with two words of its four is an RPC error (exit 2) naming the chain, the policy and the function', async () => {
  // Read as a revert, the envelope-binding policy is "other" for the four destination wrappers: binding and isRange are
  // never compared, and the new delivery binding that is no longer a range passes.
  const world = makeWorld('final');
  st(world, ARB, R.EB_D).range[lc(NEW.W_SGD)] = false;
  const sel = selectorOf('eb', 'binding');
  let probed = 0;
  world.chains[ARB].opts.call = ({ to, selector }, truth) => {
    if (to === lc(R.EB_D) && selector === sel && probed === 0) { probed++; return '0x' + wordOf(1) + wordOf(3600); }
    return truth();
  };
  const r = await play(world, []);
  assert.equal(probed, 1, `fixture: the envelope-binding policy was never probed\n${show(r)}`);
  assertRefused(r, [/421614/, anyOf(R.EB_D), /binding/]);
});

test('kind probe: a sanctions policy answering binding() (a getter it lacks) with one word is an RPC error (exit 2), though a later probe would name its kind', async () => {
  const world = makeWorld('final');
  const sel = selectorOf('eb', 'binding');
  let asked = 0;
  world.chains[ARB].opts.call = ({ to, selector }, truth) => {
    if (to === lc(R.SAN_D) && selector === sel) { asked++; return '0x' + wordOf(1); }
    return truth();
  };
  const r = await play(world, []);
  assert.ok(asked > 0, `fixture: the sanctions policy was never probed with binding()\n${show(r)}`);
  assertRefused(r, [/421614/, anyOf(R.SAN_D), /binding/]);
});

test('kind probe: isVerifier() answered with one byte is an RPC error (exit 2) naming the chain, the policy and the function', async () => {
  // Read as a revert, both source vLEI policies are "other": their configOf is never compared, and the new one pinned to
  // the old root passes.
  const world = makeWorld('final');
  st(world, SEP, NEW.VS).cfg[lc(NEW.W_S)][4] = OLD_ROOT;
  const sel = selectorOf('vlei', 'isVerifier');
  let asked = 0;
  world.chains[SEP].opts.call = ({ to, selector }, truth) => {
    if ((to === lc(OLD.VS) || to === lc(NEW.VS)) && selector === sel) { asked++; return '0x01'; }
    return truth();
  };
  const r = await play(world, []);
  assert.ok(asked > 0, `fixture: no vLEI policy was probed with isVerifier()\n${show(r)}`);
  assertRefused(r, [/11155111/, anyOf(OLD.VS, NEW.VS), /isVerifier/]);
});

const UNDECODED_SEAL = [
  ['twenty bytes (an address not padded to its word)', '0x' + lc(R.SEAL_S).slice(2)],
  ['a word above 160 bits', '0x' + 'ff'.repeat(32)],
];
for (const [what, answer] of UNDECODED_SEAL) {
  test(`kind probe: seal() answered with ${what} is an RPC error (exit 2) naming the chain, the policy and the function`, async () => {
    const world = makeWorld('final');
    const sel = selectorOf('tv', 'seal');
    let asked = 0;
    world.chains[SEP].opts.call = ({ to, selector }, truth) => {
      if (to === lc(R.TV_S) && selector === sel) { asked++; return answer; }
      return truth();
    };
    const r = await play(world, []);
    assert.ok(asked > 0, `fixture: the validator policy was never probed with seal()\n${show(r)}`);
    assertRefused(r, [/11155111/, anyOf(R.TV_S), /seal/]);
  });
}

// A policy of no known kind: a contract with code and none of the probed getters, in both reception wrappers' lists.
const NO_KIND = syn('0ca1', 1);
function noKindPolicy(world) {
  world.chains[ARB].contracts.set(lc(NO_KIND), { kind: 'generic', created: 320_000_000, s: { owner: S } });
  const m = st(world, ARB, R.MGR_D);
  for (const w of [OLD.W_R, NEW.W_R]) {
    for (const sel of [T, TF]) {
      m.lists[lc(w)][sel].push(lc(NO_KIND));
      m.params[lc(w)][sel][lc(NO_KIND)] = [hashOf('amount')];
    }
  }
  const seen = { reverts: 0 };
  world.chains[ARB].opts.call = (q, truth) => {
    try { return truth(); } catch (e) {
      if (q.to === lc(NO_KIND) && e instanceof RpcError && e.code === 3) seen.reverts++;
      throw e;
    }
  };
  return seen;
}

test('control: a policy whose every probe reverts cleanly still reads "other": 0 difference', async () => {
  const world = makeWorld('final');
  const seen = noKindPolicy(world);
  assertZero(await play(world, []));
  assert.ok(seen.reverts > 0, 'fixture: the policy of no known kind was never probed');
});

test('control: another parameter name on that policy is a named difference on a policy "other" (exit 1)', async () => {
  const world = makeWorld('final');
  noKindPolicy(world);
  st(world, ARB, R.MGR_D).params[lc(NEW.W_R)][T][lc(NO_KIND)] = [hashOf('from')];
  assertDifference(await play(world, []), [/\bother\b/, /param/i]);
});

test('control: a kind probe answered with data that decodes (an empty list of checks) names its kind: the checks in another order are a named difference', async () => {
  const world = makeWorld('final');
  st(world, SEP, R.RC_S).codes[lc(NEW.W_S)] = [...CODES].reverse();
  const sel = selectorOf('rc', 'requiredChecks');
  let probed = 0;
  world.chains[SEP].opts.call = ({ to, selector }, truth) => {
    if (to === lc(R.RC_S) && selector === sel && probed === 0) { probed++; return '0x' + wordOf(32) + wordOf(0); }
    return truth();
  };
  const r = await play(world, []);
  assert.equal(probed, 1, `fixture: the required-checks policy was never probed\n${show(r)}`);
  assertDifference(r, [/required/i]);
});

// 2. The receive ULN exception of owner batch 19 (2026-12-12). The new pair sets optional DVN count 255 (explicitly
// none) on both sides; the live Arbitrum adapter's receive side inherits LayerZero's default (optional DVN count 0, read
// at Arbitrum Sepolia block 337077884), and unit R2b-10 records it in the public tracker's live wiring block, with the
// dated note it writes beside it there.
const EXCEPTION = "0 inherited, 255 explicit, by the tracker's dated note";
const BATCH_19_NOTE = "Read on 2026-12-12 at Arbitrum Sepolia block 337077884: the receive side's raw ULN config holds an optional DVN count of 0, so it inherits LayerZero's default for optional DVNs. The send side holds 255, explicitly none. receiveOptionalDVNCount records the receive side's count; absent, it means 255.";
/** A raw ULN config as getAppUlnConfig answers it, from the wiring of the fixture (2 confirmations, the 2 DVNs). */
const ulnOf = (id, { confirmations = 2, optional = 255, threshold = 0, required = WIRE[id].dvns.map(lc), optionalDVNs = [] } = {}) =>
  [confirmations, required.length, optional, threshold, required, optionalDVNs];
const setRecv = (world, id, adapter, uln) => { st(world, id, WIRE[id].recv).raw[lc(adapter)] = uln; };
const setSend = (world, id, adapter, uln) => { st(world, id, WIRE[id].send).raw[lc(adapter)] = uln; };
/** The live pair as measured: the old Arbitrum adapter's receive side at optional DVN count 0, the new one at 255. */
const liveReceiveInherits = (world) => setRecv(world, ARB, OLD.A_D, ulnOf(ARB, { optional: 0 }));
/** The tracker's live wiring block for the chain carries receiveOptionalDVNCount and R2b-10's dated note. */
function trackerRecords(world, value = 0, block = 'destination') {
  const b = world.publicTracker.wiring[block];
  b.receiveOptionalDVNCount = value;
  b.note = BATCH_19_NOTE;
}
const exceptionLines = (r) => (r.out + '\n' + r.err).split('\n').filter((l) => l.includes(EXCEPTION));
const RECV_ULN_D = [/receiv/i, /uln|dvn/i, anyOf(OLD.A_D, NEW.A_D, 'RECV_ADAPTER_EUR')];
function assertOneException(r) {
  const lines = exceptionLines(r);
  assert.equal(lines.length, 1, `one line names the exception ("${EXCEPTION}"), ${lines.length} found\n${show(r)}`);
  for (const n of [String(ARB), lc(OLD.A_D), lc(NEW.A_D)]) assert.ok(lc(lines[0]).includes(n), `the exception line names ${n}: ${lines[0]}`);
}
const assertNoException = (r) => assert.deepEqual(exceptionLines(r), [], `no exception applies here\n${show(r)}`);

test('batch 19: the old destination adapter at optional DVN count 0 on its receive side, the new one at 255, the tracker\'s field 0: 0 difference, one line names the exception', async () => {
  const world = makeWorld('final');
  liveReceiveInherits(world);
  trackerRecords(world, 0);
  const r = await play(world, []);
  assertZero(r);
  assertOneException(r);
});

test('batch 19: the same under --partial --after, as R2-c runs it after a step: 0 difference, one line names the exception', async () => {
  const world = makeWorld('final');
  liveReceiveInherits(world);
  trackerRecords(world, 0);
  const r = await play(world, ['--partial', '--after', `${ARB}:${HEAD[ARB] - 8}`]);
  assert.equal(r.status, 0, show(r));
  assert.match(lastLine(r), ZERO_PARTIAL, show(r));
  assertOneException(r);
});

test('batch 19: the send side never gets the exception: old send 0 against new 255 beside the excepted receive side is one difference, on the send side', async () => {
  const world = makeWorld('final');
  liveReceiveInherits(world);
  trackerRecords(world, 0);
  setSend(world, ARB, OLD.A_D, ulnOf(ARB, { optional: 0 }));
  const r = await play(world, []);
  assertDifference(r, [/send/i, /uln|dvn/i]);
  assert.equal(DIFF_LINE.exec(lastLine(r))?.[1], '1', `one difference (the send side) expected\n${show(r)}`);
  assertOneException(r);
});

// Every other combination stays a difference (or stays equal where it was), and names no exception.
const NOT_EXCEPTED = [
  ['no tracker field', (w) => { liveReceiveInherits(w); }, RECV_ULN_D],
  ['the tracker\'s field at 255 (explicit, as when absent)', (w) => { liveReceiveInherits(w); trackerRecords(w, 255); }, RECV_ULN_D],
  ['the field 0 on the Sepolia block only', (w) => { liveReceiveInherits(w); trackerRecords(w, 0, 'source'); }, RECV_ULN_D],
  ['the field 0 outside the live wiring block (a history block of the same chain)', (w) => {
    liveReceiveInherits(w);
    w.publicTracker.history.wiring = { destination: { chainId: ARB, adapter: OLD.A_D, receiveOptionalDVNCount: 0, note: BATCH_19_NOTE } };
  }, RECV_ULN_D],
  ['old 255 against new 0, the field 0', (w) => { trackerRecords(w, 0); setRecv(w, ARB, NEW.A_D, ulnOf(ARB, { optional: 0 })); }, RECV_ULN_D],
  ['a required DVN differing beside the count', (w) => {
    liveReceiveInherits(w);
    trackerRecords(w, 0);
    setRecv(w, ARB, NEW.A_D, ulnOf(ARB, { required: [lc(WIRE[ARB].dvns[0]), syn('d0e5', 1)] }));
  }, RECV_ULN_D],
  ['confirmations differing beside the count', (w) => {
    liveReceiveInherits(w);
    trackerRecords(w, 0);
    setRecv(w, ARB, NEW.A_D, ulnOf(ARB, { confirmations: 3 }));
  }, RECV_ULN_D],
  ['an optional DVN threshold on the new side', (w) => {
    liveReceiveInherits(w);
    trackerRecords(w, 0);
    setRecv(w, ARB, NEW.A_D, ulnOf(ARB, { threshold: 1 }));
  }, RECV_ULN_D],
  ['an optional DVN listed on the old side', (w) => {
    setRecv(w, ARB, OLD.A_D, ulnOf(ARB, { optional: 0, optionalDVNs: [syn('d0e5', 2)] }));
    trackerRecords(w, 0);
  }, RECV_ULN_D],
  ['the field 0 for Arbitrum, the Sepolia pair\'s receive side at 0 against 255', (w) => {
    setRecv(w, SEP, OLD.A_S, ulnOf(SEP, { optional: 0 }));
    trackerRecords(w, 0);
  }, [/receiv/i, /uln|dvn/i, anyOf(OLD.A_S, NEW.A_S, 'SRC_ADAPTER_FX')]],
  ['the send side alone at 0 against 255, the field 0', (w) => {
    trackerRecords(w, 0);
    setSend(w, ARB, OLD.A_D, ulnOf(ARB, { optional: 0 }));
  }, [/send/i, /uln|dvn/i, anyOf(OLD.A_D, NEW.A_D, 'RECV_ADAPTER_EUR')]],
];
for (const [what, edit, needles] of NOT_EXCEPTED) {
  test(`batch 19, no exception: ${what} is a named difference (exit 1)`, async () => {
    const world = makeWorld('final');
    edit(world);
    const r = await play(world, []);
    assertDifference(r, needles);
    assertNoException(r);
  });
}

test('batch 19, no exception: old 0 against new 0 with the field 0 is equal as before (0 difference), and no line names an exception', async () => {
  const world = makeWorld('final');
  liveReceiveInherits(world);
  setRecv(world, ARB, NEW.A_D, ulnOf(ARB, { optional: 0 }));
  trackerRecords(world, 0);
  const r = await play(world, []);
  assertZero(r);
  assertNoException(r);
});

test('batch 19, no exception: a tracker field that is not the number 0 ("0", null, true) is never a pass', async () => {
  for (const value of ['0', null, true]) {
    const world = makeWorld('final');
    liveReceiveInherits(world);
    trackerRecords(world, value);
    const r = await play(world, []);
    assert.ok(r.status === 1 || r.status === 2, `${JSON.stringify(value)}: exit 1 or 2\n${show(r)}`);
    assert.ok(!lastLine(r).startsWith(`${NAME}: 0`), `${JSON.stringify(value)}: read as a pass\n${show(r)}`);
    assertNoException(r);
  }
});

// ── R2b-2e: the exception reads the old adapter's effective receive config and the adapter the tracker names ───────
// The old destination adapter's receive side at optional DVN count 0 inherits LayerZero's default. If that default gains
// an optional DVN before phase 9, the old adapter effectively waits for that DVN and the new one (255, explicitly none)
// does not: the raw configs and the tracker's field are unchanged, yet the chains differ. And the tracker's field is the
// word of its live wiring block only while that block describes the predecessor adapter on Arbitrum Sepolia.
const OPT_DVN = syn('d0e5', 3); // the optional DVN a default gains
/** LayerZero's default receive config for the Sepolia pathway (remote eid 40161) on Arbitrum's receive library gains an
 *  optional DVN list from block `from` on. Every adapter whose raw receive config inherits (optional count 0) then reads
 *  it merged, as ReceiveUln302.getUlnConfig merges it: its own confirmations and required DVNs, the default's optional
 *  part. An adapter at 255 (explicitly none) is not touched, nor is any other pathway. `count` and `threshold` default to
 *  a well-formed list; a test passes others to stand for an answer that does not hold together. */
function defaultGains(world, { from = HEAD[ARB] - 1000, optionalDVNs = [lc(OPT_DVN)], count = optionalDVNs.length, threshold = count ? 1 : 0 } = {}) {
  const rl = st(world, ARB, WIRE[ARB].recv);
  rl.effHook = (o, eid, block) => {
    const raw = rl.raw[o];
    if (eid !== EID[SEP] || block < from || !raw || Number(raw[2]) !== 0) return undefined;
    return [raw[0], raw[1], count, threshold, raw[4], optionalDVNs];
  };
}
/** The batch-19 world as R2-c will read it in phase 9, the exception granted today: the old receive side at 0, the new
 *  at 255, the tracker's field 0 beside its note, wiring.destination naming the predecessor adapter on chain 421614. */
function batch19World() {
  const world = makeWorld('final');
  liveReceiveInherits(world);
  trackerRecords(world, 0);
  return world;
}
const READ_PARTIAL = ['--partial', '--after', `${ARB}:${HEAD[ARB] - 8}`];

for (const [mode, args] of [['final mode', []], ['--partial --after', READ_PARTIAL]]) {
  test(`batch 19, effective config (${mode}): LayerZero's default gained an optional DVN before the block read, so the old adapter effectively holds one (count 1, one optional DVN): a named difference (exit 1), no exception line`, async () => {
    const world = batch19World();
    defaultGains(world);
    const r = await play(world, args);
    assertDifference(r, RECV_ULN_D);
    assertNoException(r);
  });
}

// Answers that do not hold together (a count without its list, a list without its count) are not "no optional DVN".
const EFFECTIVE_NOT_NONE = [
  ['an optional DVN count of 1 with an empty optional list', { count: 1, threshold: 1, optionalDVNs: [] }],
  ['an optional DVN count of 0 with one optional DVN listed', { count: 0, threshold: 0, optionalDVNs: [lc(OPT_DVN)] }],
  ['two optional DVNs, threshold 1', { optionalDVNs: [lc(OPT_DVN), syn('d0e5', 4)], count: 2, threshold: 1 }],
];
for (const [what, eff] of EFFECTIVE_NOT_NONE) {
  test(`batch 19, effective config: the old adapter's effective receive config with ${what} is a named difference (exit 1), no exception line`, async () => {
    const world = batch19World();
    defaultGains(world, eff);
    const r = await play(world, []);
    assertDifference(r, RECV_ULN_D);
    assertNoException(r);
  });
}

test('control: the default gains its optional DVN only after the block read (head minus 7): the run reads one block, the exception holds, 0 difference', async () => {
  const world = batch19World();
  defaultGains(world, { from: HEAD[ARB] - 7 });
  const r = await play(world, []);
  assertZero(r);
  assertOneException(r);
});

// wiring.destination must describe the predecessor adapter: the field is the tracker's word about that adapter only.
const ADAPTER_NOT_PREDECESSOR = [
  ['another address', (b) => { b.adapter = syn('ad0b', 1); }],
  ['the successor adapter (a wiring block already moved to the new pair)', (b) => { b.adapter = NEW.A_D; }],
  ['no adapter', (b) => { delete b.adapter; }],
];
for (const [what, edit] of ADAPTER_NOT_PREDECESSOR) {
  test(`batch 19, adapter: wiring.destination.adapter is ${what}, not the pin's predecessor RECV_ADAPTER_EUR: a named difference (exit 1), no exception line`, async () => {
    const world = batch19World();
    edit(world.publicTracker.wiring.destination);
    const r = await play(world, []);
    assertDifference(r, RECV_ULN_D);
    assertNoException(r);
  });
}

test('control: wiring.destination.adapter written in lower case is still the predecessor (the pin holds it checksummed): the exception holds, 0 difference', async () => {
  const world = batch19World();
  assert.notEqual(world.pin.predecessor[ARB].RECV_ADAPTER_EUR, lc(OLD.A_D), 'fixture: the pin carries upper-case letters');
  world.publicTracker.wiring.destination.adapter = lc(OLD.A_D);
  const r = await play(world, []);
  assertZero(r);
  assertOneException(r);
});

// The chain id of the live wiring block: untested by R2b-2d (a reader without the check kept every test green).
const NOT_ARBITRUM = [
  ['the Sepolia chain id', (b) => { b.chainId = SEP; }],
  ['absent', (b) => { delete b.chainId; }],
];
for (const [what, edit] of NOT_ARBITRUM) {
  test(`batch 19, chain: wiring.destination.chainId ${what}, not 421614: a named difference (exit 1), no exception line`, async () => {
    const world = batch19World();
    edit(world.publicTracker.wiring.destination);
    const r = await play(world, []);
    assertDifference(r, RECV_ULN_D);
    assertNoException(r);
  });
}

// ── R2b-2f: the findings carried from the review of R2b-2e ──────────────────────────────────────────────────────
// Readings (unit R2b-2f), open to contest:
// - A getUlnConfig that reverts grants no exception (the lead's ruling on R2b-2e). ReceiveUln302 reverts when the merged
//   config holds no DVN at all; here the old destination adapter's effective receive config reverts while its raw
//   configs and the tracker's field are those of the granted case: the receive side stays a named difference (exit 1)
//   and no line names the exception. The stub reverts that config however it is asked (getUlnConfig on the receive
//   library, or the endpoint's getConfig), for the old adapter on the Sepolia pathway only.
// - A refusal of the command line never repeats the value it refuses: an argument typed by mistake may be a key the
//   shell expanded. A malformed --after value and an unexpected argument, each holding a 64-hex marker, are refused
//   (exit 2) with neither the marker nor any run of 16 of its digits on stdout or stderr. The --after refusal names
//   --after; the refusal of an unexpected argument names its position, counted from 1 among the arguments after the
//   script's path ("argument 2", "position 2", "2nd argument" or "second argument"), never its value.

test('batch 19, effective config: a getUlnConfig that reverts on the old adapter grants no exception: a named difference (exit 1), no exception line; the same world without the revert is excepted', async () => {
  // the accepted control: the batch-19 world as R2-c reads it in phase 9 grants the exception
  const control = await play(batch19World(), []);
  assertZero(control);
  assertOneException(control);
  const world = batch19World();
  const rl = st(world, ARB, WIRE[ARB].recv);
  let reverts = 0;
  rl.effHook = (o, eid) => {
    if (o === lc(OLD.A_D) && eid === EID[SEP]) { reverts++; throw reverted(); }
    return undefined;
  };
  // witness of the stub: the old adapter's effective config reverts, the new adapter's still answers
  const at = { block: HEAD[ARB] - 8 };
  assert.throws(() => KIND.recvlib.getUlnConfig(rl, [OLD.A_D, EID[SEP]], at), /execution reverted/, 'fixture: getUlnConfig(old adapter) reverts');
  assert.doesNotThrow(() => KIND.recvlib.getUlnConfig(rl, [NEW.A_D, EID[SEP]], at), 'fixture: getUlnConfig(new adapter) answers');
  reverts = 0;
  const r = await play(world, []);
  assert.ok(reverts > 0, `fixture: the run read the old adapter's effective receive config and met the revert\n${show(r)}`);
  assertDifference(r, RECV_ULN_D);
  assertNoException(r);
});

const marker64 = () => randomBytes(32).toString('hex');
/** Neither the marker nor any run of 16 of its hex digits is printed, in either case of letters. */
function assertNotEchoed(r, marker, label) {
  const all = lc(`${r.out}\n${r.err}`);
  assert.ok(!all.includes(lc(marker)), `${label}: the refused value is printed\n${show(r)}`);
  for (let i = 0; i + 16 <= marker.length; i++) {
    assert.ok(!all.includes(lc(marker.slice(i, i + 16))), `${label}: 16 hex digits of the refused value are printed\n${show(r)}`);
  }
}
const ORDINAL = { 1: ['1st', 'first'], 2: ['2nd', 'second'], 3: ['3rd', 'third'] };
/** The text names the position n: "argument n", "argument #n", "position n", or "nth argument". */
const namesPosition = (text, n) => new RegExp(
  `\\b(?:argument|position)\\s*(?:#|no\\.\\s*|number\\s*)?${n}(?![\\w])|\\b(?:${ORDINAL[n].join('|')})\\s+argument\\b`, 'i').test(text);

test('fixture: the position pattern names a position and not a value', () => {
  for (const s of ['unexpected argument 2', 'the argument #2 is unexpected', 'position 2: unexpected', 'the 2nd argument is unexpected', 'the second argument'])
    assert.ok(namesPosition(s, 2), `fixture: "${s}" names the position 2`);
  for (const s of ['unexpected argument 2a8f', 'unexpected argument 12', 'unexpected argument 3', 'argument 20'])
    assert.ok(!namesPosition(s, 2), `fixture: "${s}" does not name the position 2`);
});

test('control: a well-formed --after <chain id>:<block> at the read block is accepted (0 difference)', async () => {
  assertZero(await play(makeWorld('final'), ['--after', `${ARB}:${HEAD[ARB] - 8}`]));
});

// [arguments, what the refusal must name, the position of the marker's argument when it is unexpected]
const MARKED_ARGS = [
  ['a malformed --after value that is the marker', (m) => ['--after', m], '--after'],
  ['a malformed --after value <chain id>:<marker>', (m) => ['--after', `${ARB}:${m}`], '--after'],
  ['a malformed --after value 0x<marker>, after --partial', (m) => ['--partial', '--after', `0x${m}`], '--after'],
  ['an unexpected argument that is the marker', (m) => [m], 1],
  ['an unexpected argument 0x<marker> after --partial', (m) => ['--partial', `0x${m}`], 2],
  ['an unexpected --key=<marker>', (m) => [`--key=${m}`], 1],
  ['an unexpected argument after a well-formed --after', (m) => ['--after', `${ARB}:${HEAD[ARB] - 8}`, m], 3],
];
for (const [what, argsOf, names] of MARKED_ARGS) {
  test(`no value echoed: ${what} is refused (exit 2), the marker absent from stdout and stderr, the refusal naming ${typeof names === 'number' ? `the position ${names}` : names}`, async () => {
    const m = marker64();
    const r = await play(makeWorld('final'), argsOf(m));
    assertRefused(r);
    assert.match(r.err, new RegExp(`^${NAME}: refused: `, 'm'), `the refusal line\n${show(r)}`);
    assertNotEchoed(r, m, what);
    if (typeof names === 'number') assert.ok(namesPosition(r.err, names), `${what}: the refusal names the position ${names}\n${show(r)}`);
    else assert.ok(r.err.includes(names), `${what}: the refusal names ${names}\n${show(r)}`);
  });
}

// The lead's ruling of 2026-12-12 on the pin check (redeploy-parity.mjs, the successor and address checks of loadPin):
// an address is per chain. A successor equal to a predecessor of its own chain, and two successors at one address on
// one chain, stay refused (PIN_REFUSALS above). A successor equal to a predecessor of the other chain only, or two
// successors at one address on the two chains, are accepted: when each chain holds its own contract at that address
// and the new generation is the image of the old one, the run gives 0 difference. The signer deploys on both chains, so
// its CREATE at nonce k has the same address on either chain.

/** Deep copy of a stub state with the address `a` replaced by `b` wherever it appears: a value, a key, a set member. */
function swapAddress(v, a, b) {
  if (typeof v === 'string') return lc(v) === a ? b : v;
  if (Array.isArray(v)) return v.map((x) => swapAddress(x, a, b));
  if (v instanceof Set) return new Set([...v].map((x) => swapAddress(x, a, b)));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [lc(k) === a ? b : k, swapAddress(x, a, b)]));
  return v;
}
/** Moves the contract at `from` on chain `id` to the address `to`, with every reference to it on both chains (states,
 *  event arguments and topics), so that the world stays consistent; the pin's successor `name` follows it. */
function relocate(world, id, name, from, to) {
  const [a, b] = [lc(from), lc(to)];
  const ch = world.chains[id];
  assert.ok(ch.contracts.has(a), `fixture: a contract at ${from} on chain ${id}`);
  assert.ok(!ch.contracts.has(b), `fixture: no contract at ${to} on chain ${id} yet`);
  const c = ch.contracts.get(a);
  ch.contracts.delete(a);
  ch.contracts.set(b, c);
  for (const x of [SEP, ARB]) {
    for (const k of world.chains[x].contracts.values()) k.s = swapAddress(k.s, a, b);
    for (const e of world.chains[x].events) {
      if (x === id && e.address === a) e.address = b;
      e.args = swapAddress(e.args, a, b);
      e.topics = e.topics.map((t) => t.replace(a.slice(2), b.slice(2)));
      e.data = e.data.replace(a.slice(2), b.slice(2));
    }
  }
  assert.equal(lc(world.pin.successor[id][name]), a, `fixture: the pin's successor ${id}.${name} is ${from}`);
  world.pin.successor[id][name] = to;
}

test('one address on the two chains: an Arbitrum successor (WRAP_SGD) at the address of a Sepolia successor (WRAP_SRC), each chain holding its own wrapper there, is accepted: 0 difference', async () => {
  const world = makeWorld('final');
  relocate(world, ARB, 'WRAP_SGD', NEW.W_SGD, NEW.W_S);
  // witness: one address, two wrappers, each the image of its own predecessor
  assert.equal(st(world, SEP, NEW.W_S).underlying, lc(R.EURX_S), 'fixture: on Sepolia, the new EUR wrapper');
  assert.equal(st(world, ARB, NEW.W_S).underlying, lc(R.SGDX), 'fixture: on Arbitrum, the new SGD wrapper');
  assert.equal(st(world, SEP, NEW.G).arrivalWrapper, lc(NEW.W_S), 'fixture: the new gate guards the relocated SGD wrapper');
  assert.equal(st(world, ARB, NEW.C).wrapperSgd, lc(NEW.W_S), 'fixture: the new composer delivers through it');
  assertZero(await play(world, []));
});

test('one address on the two chains: a Sepolia successor (WRAP_SRC) at the address of an Arbitrum predecessor (IDS_DST, kept by the live generation), each chain holding its own contract there, is accepted: 0 difference', async () => {
  const world = makeWorld('final');
  assert.equal(lc(world.pin.predecessor[ARB].IDS_DST), lc(R.IDS_D), 'fixture: the pin\'s Arbitrum predecessor IDS_DST');
  relocate(world, SEP, 'WRAP_SRC', NEW.W_S, R.IDS_D);
  assert.equal(st(world, SEP, R.IDS_D).underlying, lc(R.EURX_S), 'fixture: on Sepolia, the new EUR wrapper');
  assert.equal(world.chains[ARB].contracts.get(lc(R.IDS_D)).kind, 'generic', 'fixture: on Arbitrum, the reused IDS_DST');
  assert.equal(st(world, SEP, NEW.A_S).wrapper, lc(R.IDS_D), 'fixture: the new source adapter wraps the relocated wrapper');
  assertZero(await play(world, []));
});

// The near misses: the pin alone names such an address while Sepolia holds no successor there. Today the pin check
// refuses them (exit 2); under the ruling they reach the chain, where the missing successor is a difference (exit 1).
// Either way never a pass, and WRAP_SRC is named.
const PIN_ALONE = [
  ['a Sepolia successor at the address of an Arbitrum predecessor', (p) => { p.successor[SEP].WRAP_SRC = OLD.W_SGD; }],
  ['a Sepolia successor at the address of an Arbitrum successor, in upper case', (p) => { p.successor[SEP].WRAP_SRC = p.successor[ARB].WRAP_SGD.toUpperCase().replace('0X', '0x'); }],
];
for (const [what, edit] of PIN_ALONE) {
  test(`one address on the two chains, the pin alone: ${what}, with no successor there on Sepolia, is never a pass (exit 1 or 2), WRAP_SRC named`, async () => {
    const world = makeWorld('final');
    edit(world.pin);
    const r = await play(world, []);
    assert.ok(r.status === 1 || r.status === 2, `exit 1 or 2\n${show(r)}`);
    assert.ok(!lastLine(r).startsWith(`${NAME}: 0`), `read as a pass\n${show(r)}`);
    assert.match(`${r.out}\n${r.err}`, /WRAP_SRC/, `WRAP_SRC is named\n${show(r)}`);
    assertNoSecret(r);
  });
}

// ── R2b-2i, ruling 1: the --against value and the --snapshot and --out paths are never printed whole ──────────────
// The lead's ruling of 2026-12-12: a refusal names the --against value and the --snapshot and --out paths through
// examples/corridor-fx/shown.mjs (shown or shownPath), never whole: a key typed in their place, or a folder named by
// one, must not reach a log. Below, a 64-hex marker and a base64url marker are the value itself or a folder of the path;
// the run is refused (exit 2), neither the marker nor any run of 16 of its characters is printed, and nothing is written.

/** A base64url marker (43 characters) that starts with a letter, so that no reader takes it for an option. */
function markerB64() {
  for (;;) {
    const m = randomBytes(32).toString('base64url');
    if (/^[A-Za-z]/.test(m)) return m;
  }
}
/** Every file and folder under `d`, with the files' contents. */
function treeOf(d) {
  const out = {};
  const walk = (p, at) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const rel = at ? `${at}/${e.name}` : e.name;
      if (e.isDirectory()) { out[`${rel}/`] = ''; walk(join(p, e.name), rel); } else out[rel] = readFileSync(join(p, e.name), 'utf8');
    }
  };
  walk(d, '');
  return out;
}
const KEPT = '{ "record": "written earlier, kept as it is" }\n';
// [what, the arguments (m the marker, base a folder of the test), what to lay in that folder first]
const PATH_CASES = [
  ['--against <marker>, the value itself (a file of the working folder that does not exist)', (m) => ['--against', m], () => {}],
  ['--against <folder>/<marker>/old-before.json, which does not exist', (m, base) => ['--against', join(base, m, 'old-before.json')], () => {}],
  ['--against <folder>/<marker>/old-before.json, which is not JSON', (m, base) => ['--against', join(base, m, 'old-before.json')],
    (m, base) => { mkdirSync(join(base, m)); writeFileSync(join(base, m, 'old-before.json'), '{ "record": '); }],
  ['--snapshot <folder>/<marker>/old-before.json, whose folder does not exist', (m, base) => ['--snapshot', join(base, m, 'old-before.json')], () => {}],
  ['--snapshot <folder>/<marker>, a file that exists', (m, base) => ['--snapshot', join(base, m)], (m, base) => writeFileSync(join(base, m), KEPT)],
  ['--discover --out <folder>/<marker>/discovery.json, whose folder does not exist', (m, base) => ['--discover', '--out', join(base, m, 'discovery.json')], () => {}],
  ['--discover --out <folder>/<marker>, a file that exists', (m, base) => ['--discover', '--out', join(base, m)], (m, base) => writeFileSync(join(base, m), KEPT)],
];
for (const [kind, make] of [['a 64-hex marker', marker64], ['a base64url marker', markerB64]]) {
  for (const [what, argsOf, lay] of PATH_CASES) {
    test(`R2b-2i no value echoed: ${what}, the marker ${kind}, is refused (exit 2) without printing it, and nothing is written`, async () => {
      const m = make();
      const base = mkdtempSync(join(tmpdir(), 'redeploy-parity-r2b2i-'));
      try {
        assert.ok(!existsSync(join(RACINE, m)), 'fixture: the working folder holds no file named by the marker');
        lay(m, base);
        const before = treeOf(base);
        const r = await play(makeWorld('none'), argsOf(m, base));
        assertRefused(r);
        assert.match(r.err, new RegExp(`^${NAME}: refused: \\S`, 'm'), `the refusal line\n${show(r)}`);
        assertNotEchoed(r, m, `${what} (${kind})`);
        assert.deepEqual(treeOf(base), before, `${what}: nothing is written or changed in the folder`);
        assert.ok(!existsSync(join(RACINE, m)), `${what}: nothing is written in the working folder`);
      } finally { rmSync(base, { recursive: true, force: true }); }
    });
  }
}

// R2b-2i (the review of R2b-2f, its minor 2): parity's map M, from each predecessor to its successor, is one map over
// the two chains, keyed by address (the Sepolia gate names an Arbitrum wrapper, the Arbitrum composer a Sepolia
// receiver). The one key a Sepolia successor can share is the address of an Arbitrum REPLACED predecessor. In a
// consistent world where it does, every expected value is still the one-step image of the old value: an old Sepolia
// value equal to the Sepolia predecessor maps to the Sepolia successor, though that address is itself a key of M; an
// old value equal to the Arbitrum predecessor maps to the Arbitrum successor. The run gives 0 difference.
const AT_ARB_PREDECESSOR = [
  // [the Sepolia successor, its key, the Arbitrum replaced predecessor at whose address it sits, its key, witnesses]
  ['WRAP_SRC', 'W_S', 'WRAP_SGD', 'W_SGD', (w, X) => {
    assert.equal(st(w, SEP, X).underlying, lc(R.EURX_S), 'fixture: on Sepolia, X is the new EUR wrapper');
    assert.equal(st(w, ARB, X).underlying, lc(R.SGDX), 'fixture: on Arbitrum, X is the old SGD wrapper');
    assert.equal(st(w, SEP, NEW.A_S).wrapper, lc(X), 'fixture: the new source adapter wraps X on Sepolia');
    assert.equal(st(w, SEP, OLD.G).arrivalWrapper, lc(X), 'fixture: the old gate guards X on Arbitrum');
    assert.equal(st(w, SEP, NEW.G).arrivalWrapper, lc(NEW.W_SGD), 'fixture: the new gate guards the new Arbitrum SGD wrapper');
  }],
  ['RETURN_RECEIVER', 'RR', 'COMPOSER_ARBITRUM_FX', 'C', (w, X) => {
    assert.equal(w.chains[SEP].contracts.get(lc(X)).kind, 'rr', 'fixture: on Sepolia, X is the new return receiver');
    assert.equal(w.chains[ARB].contracts.get(lc(X)).kind, 'composer', 'fixture: on Arbitrum, X is the old composer');
    assert.equal(st(w, SEP, OLD.RR).trustedComposer, lc(X), 'fixture: the old receiver trusts X on Arbitrum');
    assert.equal(st(w, SEP, X).trustedComposer, lc(NEW.C), 'fixture: the new receiver trusts the new Arbitrum composer');
    assert.equal(st(w, ARB, NEW.C).returnReceiver, lc(X), 'fixture: the new composer returns to X on Sepolia');
    assert.equal(st(w, ARB, X).returnReceiver, lc(OLD.RR), 'fixture: the old composer returns to the old receiver');
  }],
];
for (const [name, key, arbName, arbKey, witness] of AT_ARB_PREDECESSOR) {
  test(`one address on the two chains: a Sepolia successor (${name}) at the address of an Arbitrum replaced predecessor (${arbName}, a key of M), each chain holding its own contract there, keeps the expected values right: 0 difference`, async () => {
    const world = makeWorld('final');
    const X = OLD[arbKey];
    assert.equal(lc(world.pin.predecessor[ARB][arbName]), lc(X), `fixture: X is the pin's Arbitrum predecessor ${arbName}`);
    assert.equal(lc(world.pin.successor[ARB][arbName]), lc(NEW[arbKey]), `fixture: ${arbName} is replaced, so X is a key of M`);
    relocate(world, SEP, name, NEW[key], X);
    assert.equal(lc(world.pin.successor[SEP][name]), lc(X), `fixture: the pin's Sepolia successor ${name} is X`);
    witness(world, X);
    assertZero(await play(world, []));
  });
}

// ── R2b-2j, ruling 9: the success lines name the --snapshot and --out files as the refusals do ────────────────────
// The lead's ruling of 2026-12-12: the line that says a record was written names its file through shownPath() of
// examples/corridor-fx/shown.mjs, as a refusal names it: its basename when that is a plain .json name (old-before.json,
// discovery.json), a withheld text otherwise; never the folder. A folder named by a marker, or a file named by a 64-hex
// marker, is absent from stdout and stderr (and so is any run of 16 of its characters); the file is written.

// [what, the arguments (m the marker, base a folder of the test, laid first), the file written, the name printed or null]
const SUCCESS_PATHS = [
  ['--snapshot <folder>/<marker>/old-before.json', (m, base) => { mkdirSync(join(base, m)); return ['--snapshot', join(base, m, 'old-before.json')]; },
    (m, base) => join(base, m, 'old-before.json'), 'old-before.json'],
  ['--discover --out <folder>/<marker>/discovery.json', (m, base) => { mkdirSync(join(base, m)); return ['--discover', '--out', join(base, m, 'discovery.json')]; },
    (m, base) => join(base, m, 'discovery.json'), 'discovery.json'],
];
for (const [kind, make] of [['a 64-hex marker', marker64], ['a base64url marker', markerB64]]) {
  for (const [what, argsOf, fileOf, printed] of SUCCESS_PATHS) {
    test(`R2b-2j: ${what}, the marker ${kind}: the file is written and the success line names ${printed}, never the folder (exit 0)`, async () => {
      const m = make();
      const base = mkdtempSync(join(tmpdir(), 'redeploy-parity-r2b2j-'));
      try {
        const r = await play(makeWorld('none'), argsOf(m, base));
        assert.equal(r.status, 0, show(r));
        assert.ok(existsSync(fileOf(m, base)), `${what}: the file is written\n${show(r)}`);
        assert.ok(lastLine(r).startsWith(`${NAME}: `) && lastLine(r).includes('written') && lastLine(r).includes(printed), `${what}: the success line names ${printed}\n${show(r)}`);
        assertNotEchoed(r, m, `${what} (${kind})`);
        assert.ok(!`${r.out}\n${r.err}`.includes(base), `${what}: the folder is printed\n${show(r)}`);
        assertNoSecret(r);
      } finally { rmSync(base, { recursive: true, force: true }); }
    });
  }
}

const WITHHELD_PATHS = [
  ['--snapshot <folder>/<64-hex marker>.json', (m, base) => ['--snapshot', join(base, `${m}.json`)]],
  ['--discover --out <folder>/<64-hex marker>.json', (m, base) => ['--discover', '--out', join(base, `${m}.json`)]],
];
for (const [what, argsOf] of WITHHELD_PATHS) {
  test(`R2b-2j: ${what}: the file is written and the success line withholds its name, the marker never printed (exit 0)`, async () => {
    const m = marker64();
    const base = mkdtempSync(join(tmpdir(), 'redeploy-parity-r2b2j-'));
    try {
      const r = await play(makeWorld('none'), argsOf(m, base));
      assert.equal(r.status, 0, show(r));
      assert.ok(existsSync(join(base, `${m}.json`)), `${what}: the file is written\n${show(r)}`);
      assert.ok(lastLine(r).startsWith(`${NAME}: `) && lastLine(r).includes('written') && /withheld/.test(lastLine(r)), `${what}: the success line withholds the name\n${show(r)}`);
      assertNotEchoed(r, m, what);
      assert.ok(!`${r.out}\n${r.err}`.includes(base), `${what}: the folder is printed\n${show(r)}`);
    } finally { rmSync(base, { recursive: true, force: true }); }
  });
}

// ── R2b-2j, ruling 10: a value read on chain never makes a fact pending; final mode has nothing pending ────────────
// The lead's ruling of 2026-12-12: the pending marker is the reader's own, never a string a getter returns. A getter
// that returns "pending:SOME_NAME" is compared as any other value: a DIFF when the old and the new values differ, in
// final mode and under --partial, and equal values are no difference. In final mode a fact that waits for a successor
// not yet recorded is a DIFF, never "pending": no line reads "pending <name>: ...", no "<n> pending" count, exit 1.
const PENDING_LINE = /^\s*pending\s/m;
const PENDING_COUNT = /^\d+ pending\s*$/m;

for (const value of ['pending:SOME_NAME', 'pending:WRAP_SRC']) {
  for (const [mode, args] of [['final mode', []], ['--partial', ['--partial']]]) {
    test(`R2b-2j (${mode}): the old reception wrapper's name() answering "${value}", the new one its own name, is a named difference on WRAP_EUR's name (exit 1), never pending`, async () => {
      const world = makeWorld('final');
      st(world, ARB, OLD.W_R).name = value;
      assert.notEqual(st(world, ARB, NEW.W_R).name, value, 'fixture: the new wrapper answers another name');
      const r = await play(world, args);
      assertDifference(r, [/\bDIFF\b/, 'WRAP_EUR', /: name:/]);
      assert.doesNotMatch(r.out, PENDING_LINE, `a value read on chain made a fact pending\n${show(r)}`);
      assert.doesNotMatch(r.out, PENDING_COUNT, `a value read on chain made a fact pending\n${show(r)}`);
    });
  }
}

test('R2b-2j: the old and the new reception wrapper whose name() both answer "pending:WRAP_EUR" are equal: 0 difference and nothing pending, in final mode and under --partial', async () => {
  const world = makeWorld('final');
  st(world, ARB, OLD.W_R).name = 'pending:WRAP_EUR';
  st(world, ARB, NEW.W_R).name = 'pending:WRAP_EUR';
  for (const args of [[], ['--partial']]) {
    const r = await play(world, args);
    assertZero(r);
    assert.doesNotMatch(r.out, PENDING_LINE, `${args.join(' ') || 'final mode'}: a value read on chain made a fact pending\n${show(r)}`);
  }
});

test('R2b-2j: final mode, the composer\'s successor not recorded in the pin: each fact that waits for it is a named difference, never pending (exit 1); --partial still counts them pending', async () => {
  const world = makeWorld('final');
  world.pin.successor[ARB].COMPOSER_ARBITRUM_FX = null;
  // the fixture's witness: under --partial the old return receiver's trusted composer waits for the composer's successor
  const partial = await play(world, ['--partial']);
  assert.equal(partial.status, 0, `fixture: under --partial the waiting facts are pending\n${show(partial)}`);
  assert.ok(named(partial, [/^\s*pending\s/, 'RETURN_RECEIVER', 'trustedComposer']), `fixture: the trusted composer waits under --partial\n${show(partial)}`);
  const r = await play(world, []);
  assert.equal(r.status, 1, show(r));
  assert.match(lastLine(r), DIFF_LINE, show(r));
  assert.doesNotMatch(r.out, PENDING_LINE, `a fact is pending in final mode\n${show(r)}`);
  assert.doesNotMatch(r.out, PENDING_COUNT, `a pending count in final mode\n${show(r)}`);
  assert.ok(named(r, [/\bDIFF\b/, 'RETURN_RECEIVER', 'trustedComposer']), `the fact that waits is a named difference\n${show(r)}`);
  assert.ok(named(r, [/\bDIFF\b/, 'COMPOSER_ARBITRUM_FX']), `the missing successor is a difference\n${show(r)}`);
});

// ── R2b-2j (Q2): a malformed answer is refused, its text never printed ───────────────────────────────────────────
// The lead's ruling of 2026-12-12 on the tester's question: every eth_call result is hex data of whole bytes
// (/^0x(?:[0-9a-fA-F]{2})*$/, "0x" read as today) and every address of an answer the reader prints or compares (a log's
// address, which picks the contract a log belongs to) is /^0x[0-9a-fA-F]{40}$/. A malformed answer is refused (exit 2),
// never read as a fact and never dropped, and its text is never printed.
const FORGED_CALLS = [
  ['text holding the marker, a newline and ESC', (m) => `FORGED\n${m}\u001b[2K`],
  ['0x and an odd number of hex digits (the marker and one digit)', (m) => `0x${m}0`],
  ['0x, the marker, then a character that is not hex', (m) => `0x${m}zz`],
];
for (const [what, answerOf] of FORGED_CALLS) {
  test(`R2b-2j (Q2): eth_call answering ${what} to a getter of a successor is refused (exit 2), the answer never printed`, async () => {
    const world = makeWorld('final');
    const sel = selectorOf('composer', 'quoteSigner');
    const m = marker64();
    let asked = 0;
    world.chains[ARB].opts.call = ({ to, selector }, truth) => {
      if (to === lc(NEW.C) && selector === sel) { asked++; return answerOf(m); }
      return truth();
    };
    const r = await play(world, []);
    assert.ok(asked > 0, `fixture: the new composer's quoteSigner() was asked\n${show(r)}`);
    assertRefused(r);
    assertNotEchoed(r, m, what);
    assert.doesNotMatch(`${r.out}\n${r.err}`, /[^\x20-\x7e\n]/, `a character outside printable ASCII is printed\n${show(r)}`);
  });
}

// [what, the address answered in place of the old gate's (from its address a and the marker m), whether it holds m]
const LOG_ADDRESS_FORMS = [
  ['its 40 hex digits without 0x', (a) => a.slice(2), false],
  ['text holding the marker', (a, m) => `FORGED${m}`, true],
  ['0x and 42 hex digits', (a) => `${a}ab`, false],
];
for (const [what, formOf, marked] of LOG_ADDRESS_FORMS) {
  test(`R2b-2j (Q2): an eth_getLogs answer whose log address is ${what} (the old gate's events) is refused (exit 2), the log never dropped${marked ? ', the address never printed' : ''}`, async () => {
    const world = makeWorld('final');
    const m = marker64();
    let edited = 0;
    world.chains[SEP].opts.logEdit = (log) => {
      if (log.address !== lc(OLD.G)) return log;
      edited++;
      return { ...log, address: formOf(lc(OLD.G), m) };
    };
    const r = await play(world, []);
    assert.ok(edited > 0, `fixture: the old gate's events were asked and answered\n${show(r)}`);
    assertRefused(r);
    if (marked) assertNotEchoed(r, m, what);
  });
}

test('R2b-2j (Q2) control: the old gate\'s logs answered with its address checksummed (upper and lower case hex digits) are read: 0 difference', async () => {
  const world = makeWorld('final');
  assert.notEqual(OLD.G, lc(OLD.G), 'fixture: the checksummed address holds upper-case digits');
  let edited = 0;
  world.chains[SEP].opts.logEdit = (log) => {
    if (log.address !== lc(OLD.G)) return log;
    edited++;
    return { ...log, address: OLD.G };
  };
  const r = await play(world, []);
  assert.ok(edited > 0, `fixture: the old gate's events were answered\n${show(r)}`);
  assertZero(r);
});

// ── R2b-2l, ruling 9: short() keeps printable ASCII only; a log outside the query, or whose removed field is not a
//    boolean, is refused ─────────────────────────────────────────────────────────────────────────────────────────────

// A server's error text, and the same as said() prints it (each character outside 0x20 to 0x7e as "?"), written by hand.
const PARITY_FORGING = 'srv\u0085\u2028\u202e\t\u001b[1m\r\n  ok    forged-line \u007f!';
const PARITY_FORGING_SHOWN = 'srv?????[1m??  ok    forged-line ?!';
/** A refusal that quotes the server's text as said() prints it: printable ASCII only, no line forged. */
function assertQuotedPrintable(r, label) {
  assertRefused(r, [/127\.0\.0\.1/]);
  assert.ok(r.err.includes(PARITY_FORGING_SHOWN), `${label}: the refusal quotes the server's text with "?" in place of each character outside printable ASCII\n${JSON.stringify(r.err)}`);
  assert.doesNotMatch(`${r.out}\n${r.err}`, /[^\x20-\x7e\n]/, `${label}: a character outside printable ASCII is printed\n${JSON.stringify(r.err)}`);
  assert.ok(!`${r.out}\n${r.err}`.split('\n').some((l) => /^\s*ok\s+forged-line/.test(l)), `${label}: the server forged an "ok" line\n${show(r)}`);
}
/** The new composer's quoteSigner() is answered with the error text textOf(world); asked.n counts the asks. */
function quoteSignerFails(world, textOf, asked) {
  const sel = selectorOf('composer', 'quoteSigner');
  world.chains[ARB].opts.call = ({ to, selector }, truth) => {
    if (to !== lc(NEW.C) || selector !== sel) return truth();
    asked.n++;
    throw new RpcError(-32000, textOf(world));
  };
}

test('R2b-2l: eth_call answered with an error text holding a newline, ESC, DEL, C1 controls, U+2028 and U+202E is refused (exit 2), the text quoted with "?" in place of each, no line forged', async () => {
  assert.equal(PARITY_FORGING.length, PARITY_FORGING_SHOWN.length, 'fixture: one "?" per character');
  const world = makeWorld('final');
  const asked = { n: 0 };
  quoteSignerFails(world, () => PARITY_FORGING, asked);
  const r = await play(world, []);
  assert.ok(asked.n > 0, `fixture: the new composer's quoteSigner() was asked\n${show(r)}`);
  assertQuotedPrintable(r, 'eth_call');
});

test('R2b-2l: eth_getCode answered with that error text is refused (exit 2), the text quoted with "?" in place of each character outside printable ASCII', async () => {
  const world = makeWorld('final');
  let asked = 0;
  world.chains[SEP].opts.getCode = () => { asked++; throw new RpcError(-32000, PARITY_FORGING); };
  const r = await play(world, []);
  assert.ok(asked > 0, `fixture: eth_getCode was asked on Sepolia\n${show(r)}`);
  assertQuotedPrintable(r, 'eth_getCode');
});

test('R2b-2l: an error text that echoes the endpoint\'s URL is quoted with that URL\'s host in its place, never its path (exit 2)', async () => {
  const world = makeWorld('final');
  const asked = { n: 0 };
  quoteSignerFails(world, (w) => `upstream ${w.chains[ARB].url} refused this call`, asked);
  // a port holding "429" reads as a rate limit and is retried: the fixture takes another port
  let r;
  for (let i = 0; i < 3; i++) {
    r = await play(world, []);
    if (!/429/.test(world.chains[ARB].url)) break;
  }
  assert.ok(asked.n > 0, `fixture: the new composer's quoteSigner() was asked\n${show(r)}`);
  assert.ok(world.chains[ARB].url.includes(SECRET), 'fixture: the URL echoed holds the key-shaped path');
  const host = new URL(world.chains[ARB].url).host;
  assertRefused(r, [new RegExp(`${escape(host)} refused this call`)]);
  assert.ok(!r.err.includes('/v2/'), `the URL's path is printed\n${show(r)}`);
});

// [what, the log the endpoint answers in place of the old gate's KeyMirrored(O1, K1) of block 11,936,010]
const OUTSIDE_TOPICS = [
  ['another event\'s topic0 (Transfer)', (log) => ({ ...log, topics: [hashOf('Transfer(address,address,uint256)'), ...log.topics.slice(1)] })],
  ['a topic0 no contract emits (a random word)', (log) => ({ ...log, topics: [`0x${randomBytes(32).toString('hex')}`, ...log.topics.slice(1)] })],
  ['no topic at all', (log) => ({ ...log, topics: [] })],
];
const REMOVED_FORMS = [['the string "false"', 'false'], ['the string "true"', 'true'], ['the number 0', 0], ['the number 1', 1], ['null', null]];
/** The old gate's KeyMirrored(O1, K1) of block 11,936,010 is answered as edit(log) says; edited.n counts it. */
function oldGateLogIs(world, edit, edited, block = 11_936_010) {
  world.chains[SEP].opts.logEdit = (log) => {
    if (log.address !== lc(OLD.G) || log.blockNumber !== toQ(block)) return log;
    edited.n++;
    return edit(log);
  };
}
for (const [what, edit] of OUTSIDE_TOPICS) {
  test(`R2b-2l: a log of the old gate answered with ${what}, outside the queried set, is refused (exit 2), never dropped`, async () => {
    const world = makeWorld('final');
    const edited = { n: 0 };
    oldGateLogIs(world, edit, edited);
    const r = await play(world, []);
    assert.ok(edited.n > 0, `fixture: the old gate's KeyMirrored(O1, K1) was asked and answered\n${show(r)}`);
    assertRefused(r);
  });
}
for (const [what, removed] of REMOVED_FORMS) {
  test(`R2b-2l: a log of the old gate answered with removed ${what}, not a boolean, is refused (exit 2), neither kept nor dropped`, async () => {
    const world = makeWorld('final');
    const edited = { n: 0 };
    oldGateLogIs(world, (log) => ({ ...log, removed }), edited);
    const r = await play(world, []);
    assert.ok(edited.n > 0, `fixture: the old gate's KeyMirrored(O1, K1) was asked and answered\n${show(r)}`);
    assertRefused(r);
  });
}

test('R2b-2l control: a log answered with removed true (a reorganised block) is still dropped: an extra key on the old gate so answered is no difference; answered with removed false it is one', async () => {
  const K9 = syn('feed', 9);
  const run = async (removed) => {
    const world = makeWorld('final');
    emit(world, SEP, OLD.G, 'gate', 'KeyMirrored', [O1, K9, true], 11_960_500);
    const edited = { n: 0 };
    oldGateLogIs(world, (log) => ({ ...log, removed }), edited, 11_960_500);
    const r = await play(world, []);
    assert.ok(edited.n > 0, `fixture: the extra KeyMirrored(O1, K9) was asked and answered\n${show(r)}`);
    return r;
  };
  assertDifference(await run(false), [/key/i]);
  assertZero(await run(true));
});

test('R2b-2l (Q5) control: a log answered without a removed field is kept and compared: the old gate\'s logs so answered give 0 difference; an extra key on the old gate so answered is a difference', async () => {
  const withoutRemoved = ({ removed, ...log }) => log;
  const world = makeWorld('final');
  let edited = 0;
  world.chains[SEP].opts.logEdit = (log) => {
    if (log.address !== lc(OLD.G)) return log;
    edited++;
    return withoutRemoved(log);
  };
  const same = await play(world, []);
  assert.ok(edited > 0, `fixture: the old gate's logs were asked and answered\n${show(same)}`);
  assertZero(same);
  const K9 = syn('feed', 9);
  const extra = makeWorld('final');
  emit(extra, SEP, OLD.G, 'gate', 'KeyMirrored', [O1, K9, true], 11_960_500);
  const edits = { n: 0 };
  oldGateLogIs(extra, withoutRemoved, edits, 11_960_500);
  const r = await play(extra, []);
  assert.ok(edits.n > 0, `fixture: the extra KeyMirrored(O1, K9) was asked and answered\n${show(r)}`);
  assertDifference(r, [/key/i]);
});

test('R2b-2l control: a log at the old gate whose topic0 is in the queried set but another kind\'s event (ComposerSet) is still not the gate\'s event: 0 difference', async () => {
  const world = makeWorld('final');
  const composerSet = topicOf('adapter', 'ComposerSet');
  rawLog(world, SEP, OLD.G, [composerSet, zeroPadValue(K1, 32)], BOOL_TRUE, 11_960_500);
  let seen = 0;
  world.chains[SEP].opts.logEdit = (log) => {
    if (log.address === lc(OLD.G) && lc(log.topics[0]) === lc(composerSet)) seen++;
    return log;
  };
  const r = await play(world, []);
  assert.ok(seen > 0, `fixture: the endpoint answered the ComposerSet log at the old gate (the query names both)\n${show(r)}`);
  assertZero(r);
});

// ══ R2b-2l round 2, S3: one filter for a node's text (the lead's ruling of 2026-12-12) ═══════════════════════════

/** A marker without a text the reader takes for a rate limit (it retries such an error, then refuses on the limit). */
const quietMarker = (make) => { for (;;) { const m = make(); if (!/429|rate limit|too many/i.test(m)) return m; } };
/** One stub server, on one host and port, for both chains of the world: a request goes to the chain whose path and
 *  query it asks (paths[chain id]). A port holding "429" (read as a rate limit) is not taken. */
async function oneHost(world, paths) {
  for (;;) {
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
    const close = () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); });
    const port = server.address().port;
    if (/429/.test(String(port))) { await close(); continue; }
    const host = `127.0.0.1:${port}`;
    return { host, url: { [SEP]: `http://${host}${paths[SEP]}`, [ARB]: `http://${host}${paths[ARB]}` }, close };
  }
}
/** A final run with PC_RPC_11155111 and PC_RPC_421614 on the hub; the new composer's quoteSigner() answers fail(hub). */
async function onOneHost(paths, fail) {
  const world = makeWorld('final');
  const hub = await oneHost(world, paths);
  const asked = { n: 0 };
  if (fail) quoteSignerFails(world, () => fail(hub), asked);
  try {
    const r = await play(world, [], { env: { PC_RPC_11155111: hub.url[SEP], PC_RPC_421614: hub.url[ARB] } });
    return { hub, r, asked, world };
  } finally { await hub.close(); }
}
const keyMarkers = () => ({ a: quietMarker(marker64), b: quietMarker(marker64), q1: quietMarker(markerB64), q2: quietMarker(markerB64) });

test('R2b-2l S3 fixture: one stub server on one host serves both chains by their paths: identical state reads 0 difference', async () => {
  const m = keyMarkers();
  const { hub, r, world } = await onOneHost({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.a}${m.b}` });
  assert.equal(new URL(hub.url[SEP]).host, new URL(hub.url[ARB]).host, 'fixture: one host and port');
  assert.ok(hub.url[ARB].startsWith(hub.url[SEP]), 'fixture: one URL is a prefix of the other');
  assert.ok(world.chains[SEP].calls.length > 0 && world.chains[ARB].calls.length > 0, `fixture: both chains were read through the hub\n${show(r)}`);
  assertZero(r);
});

// [what, the two paths, the text the new composer's quoteSigner() answers, the markers it must not print, a text kept]
const ECHOED_PARTS = [
  ['a bare key segment of the Arbitrum endpoint', (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.b}` }), (m) => `invalid API key: ${m.b}`, (m) => [m.b], 'invalid API key'],
  ['a bare query value of the Arbitrum endpoint', (m) => ({ [SEP]: `/v2/rpc?apikey=${m.q1}`, [ARB]: `/v2/rpc?apikey=${m.q2}` }), (m) => `rejected key ${m.q2}`, (m) => [m.q2], 'rejected key'],
  ['the whole URL of the longer of two endpoints on one host, the other its prefix', (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.a}${m.b}` }), (m, hub) => hub.url[ARB], (m) => [m.a, m.b], null],
  ['the key segment of the longer of two endpoints on one host, the other its prefix', (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.a}${m.b}` }), (m) => `${m.a}${m.b}`, (m) => [m.a, m.b], null],
];
for (const [what, pathsOf, textOf, secretsOf, kept] of ECHOED_PARTS) {
  test(`R2b-2l S3: a node's error text that echoes ${what} is refused (exit 2) printing no 16 characters of it, the rest of the text kept`, async () => {
    const m = keyMarkers();
    const { hub, r, asked } = await onOneHost(pathsOf(m), (h) => textOf(m, h));
    assert.ok(asked.n > 0, `fixture: the new composer's quoteSigner() was asked\n${show(r)}`);
    assertRefused(r);
    for (const s of secretsOf(m)) assertNotEchoed(r, s, what);
    if (kept) assert.ok(r.err.includes(kept), `the refusal keeps "${kept}"\n${show(r)}`);
    if (textOf(m, hub).startsWith('http')) assert.ok(r.err.includes(hub.host), `the URL keeps its host\n${show(r)}`);
  });
}

// Last: the slow witness started in the background above.
test('rate limit: an endpoint that keeps answering 429 fails the run (exit 2) after seven refusals of one request, backing off', async () => {
  const { r, arrivals } = await exhaustion();
  assertRefused(r, [/rate limit/i, /127\.0\.0\.1/]);
  assert.equal(arrivals.length, 7, `chain ${ARB}: ${arrivals.length} request(s) before the run gave up, seven expected`);
  assert.ok(arrivals.at(-1).t - arrivals[0].t >= 30_000, `chain ${ARB}: seven refusals in ${Math.round(arrivals.at(-1).t - arrivals[0].t)} ms, with no backoff`);
});
