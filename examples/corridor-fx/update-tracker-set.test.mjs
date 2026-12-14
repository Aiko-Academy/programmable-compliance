// SPDX-License-Identifier: AGPL-3.0
// Witness of examples/corridor-fx/update-tracker-set.mjs (the predecessor pin, the tracker writer, nothing lost) and of
// `corridor-env.mjs --redeploy`. The chain is a stub JSON-RPC server made by the test (no network); the trackers are
// copies; a command line runs in a temporary copy of this tree, never on the tracked files.
// Run: node --test examples/corridor-fx/update-tracker-set.test.mjs
//
// The pin file test-layerzero/deployments-leg/redeploy-neutral-tag.json, as these tests read it:
//   { "generation": "neutral-tag", "pinned_at": "<ISO 8601 UTC>", "source_commit": null or "<40 hex>",
//     "predecessor": { "11155111": { "<NAME>": "0x...", ... }, "421614": { ... } },   the ten replaced and the reused
//     "successor":   { "11155111": { "<NAME>": null, ... },   "421614": { ... } } }   the ten replaced only
// A NAME is the one corridor-env.mjs already exports where it has one (WRAP_SRC, SRC_ADAPTER_FX, ZK_POLICY_SRC, ...),
// WRAP_SGD for the delivery wrapper (the plan's NEW_WRAP_SGD), and a _SRC or _DST suffix where one name would serve
// both chains, so that `corridor-env.mjs --redeploy` can export MODEL_<NAME> and NEW_<NAME> without a collision.
//
// apply({ step, pin, tracker, log, logDir, broadcast, rpc }) returns { pin, tracker } and writes nothing:
//   step       'pin', or a redeploy step id ('src-wrap', 'dest-vlei-deploy', ...)
//   pin        the pin file's JSON, or null when the file is absent
//   tracker    the private tracker's JSON
//   log        the path of the step's log; logDir the accepted log directory (what PC_STEP_LOG_DIR names)
//   broadcast  forge's broadcast file, parsed (leads only)
//   rpc        { 11155111: url, 421614: url } (the same URLs are also in PC_RPC_<chain>)
// A refusal is an Error whose message is the reason; the command line prints `update-tracker-set: refused: <reason>`
// and exits 2.
//
// The step log, as test-layerzero/run-step.mjs writes it (R2b-1b: the reader takes run-step's format, lead's ruling):
//   RUN-STEP step= chain= mode= head= source= signer= nonce= block= forge= files= env= token=   the header, first line
//   <forge's output>
//   RUN-STEP exit= token=                                    as soon as forge ends (any number of such lines is read)
//   RUN-STEP exit= nonce_after= block_after= token=          the footer, last line, carrying the header's token
// forge= is the physical path of forge (under the owner's home folder), files= and env= are digests, token= is drawn
// for each run. The reader uses eight header fields; the others are allowed and never copied into the tracker or pin.
// examples/corridor-fx/update-tracker-set.seam.test.mjs feeds it a log the real run-step.mjs wrote.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, symlinkSync, cpSync, copyFileSync,
  existsSync, readdirSync, lstatSync,
} from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { getAddress, getCreateAddress, id, JsonRpcProvider } from 'ethers';

const HERE = dirname(fileURLToPath(import.meta.url));
const RACINE = join(HERE, '..', '..');
const TRACKER_REL = join('test-layerzero', 'deployments-leg', 'fx-corridor.json');
// The tracker these tests start from: a frozen copy of the private tracker as it stood when the predecessors were pinned,
// before the redeployment recorded any successor. The live tracker moves with every redeploy step and its data commit, so the
// tests never read it: apply() gets this copy, and every command-line tree carries it at the tracker's path.
const TRACKER_FIXTURE = join(HERE, 'tests', 'fixtures', 'predecessor-tracker.json');
const PIN_REL = join('test-layerzero', 'deployments-leg', 'redeploy-neutral-tag.json');
const SEPOLIA = 11155111;
const ARBITRUM = 421614;

// Known values, copied from the private tracker as of the predecessor pin (the plan's model addresses: 0x738D, 0x6ad8, 0xf170, 0xE833,
// 0xd8b0, 0x8571, 0xbC20, 0x3614, policies 0xE01A and 0xF06E).
const REPLACED = {
  [SEPOLIA]: {
    WRAP_SRC: '0x738DE4A03a18891e07Ff001323cA4d150d4B2C84',
    SRC_ADAPTER_FX: '0x6ad8F75cfef4BA21499106acE487c3273902eD91',
    RETURN_RECEIVER: '0xf17029e6129C3dAc1DE2663f3e8761ef45FE6Cc4',
    BENEFICIARY_GATE: '0xE833f363AbB0f601eA3d0Fcbb871C1cC589f236B',
    VLEI_POLICY_SRC: '0x76D62740b6109b7F45249053aa70d51eF83D5280',
  },
  [ARBITRUM]: {
    WRAP_SGD: '0xd8b0f8795141a0B2736BeF452726A39d55638f40',
    WRAP_EUR: '0x85711D76479fcB145Fa98de4322CA361b129BAe0',
    RECV_ADAPTER_EUR: '0xbC2060BE78E637E16cD09a856dF2eE2534A59a80',
    COMPOSER_ARBITRUM_FX: '0x36145Dd3E3b8f5dFa4b4044B1d80Ee5c5b9f356a',
    VLEI_POLICY_DST: '0x4172b03746B6C480278AD0394B2a9790181C8b78',
  },
};
const REUSED = {
  [SEPOLIA]: {
    MANAGER_SRC: '0x9b4Abe496A3F387d2D7723915844C9bEF96C7a26',
    ZK_POLICY_SRC: '0xE01A715f3C9bF529f50d93561ec9Ac369fe53376',
    EURX_SEPOLIA: '0x9731d7b334612e71cf79d3bd37b5e94499cba818',
    SEAL_SRC: '0x8b924387CB4425B5Bf171AC3235EBfFB670B9Db0',
    IDS_SRC: '0x279f48B33cAe3C886A795275AEbfb270CEf7320c',
    "CREDS_SRC": "0xF6D517Bf9FeaddCA12D2eE3cE77619938C184688",
  },
  [ARBITRUM]: {
    MANAGER_DST: '0x21AD6DC26A2F727A7b329cEB1279Ffe64e2AC269',
    ZK_POLICY_DST: '0xF06E68B2ba0596b6b5aceaf14A73e2df46D51057',
    EURX_ARBITRUM: '0x939731bADd5c55070f563CD0a5293e835586C91F',
    SGDX_ARBITRUM: '0x48660bd73791264d1ced1b3451e313a85d58c15b',
    SEAL_DST: '0x50656CE806dC4cC840cF1f849063a02427526FB1',
    IDS_DST: '0x8D244A136C84B1BDeeA15dAF5E05df8034AFb1eb',
    "CREDS_DST": "0xa7AC0D11A3cefB1e1AA85622b39a517ACaC6E84b",
  },
};

// ---------------------------------------------------------------------------------------------------------------- helpers

const lc = (v) => String(v).toLowerCase();
const eqAddr = (a, b, msg) => assert.equal(lc(a), lc(b), msg);
const addr = () => getAddress('0x' + randomBytes(20).toString('hex'));
const hash = () => '0x' + randomBytes(32).toString('hex');
const commit = () => randomBytes(20).toString('hex');
const hex = (n) => '0x' + n.toString(16);
const sel = (sig) => id(sig).slice(0, 10);
const RUNTIME = '0x6080604052348015600e575f5ffd5b50600436106100365760003560e01c8063';
const readTracker = () => JSON.parse(readFileSync(TRACKER_FIXTURE, 'utf8'));

const VALUES = /0x[0-9a-fA-F]{64}(?![0-9a-fA-F])|0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g;
/** Every address and hash of `before` is still somewhere in `after` (the "nothing lost" invariant, case-insensitive). */
function assertNothingLost(before, after, what) {
  const text = lc(JSON.stringify(after));
  const lost = [...new Set((JSON.stringify(before).match(VALUES) || []).map(lc))].filter((v) => !text.includes(v));
  assert.deepEqual(lost, [], `${what}: every address and hash of the input is still in the output`);
}

function fromTheClock(value, t0, t1, what) {
  assert.equal(typeof value, 'string', `${what} is a string`);
  assert.match(value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, `${what} is ISO 8601 UTC`);
  const t = Date.parse(value);
  assert.ok(t >= t0 - 1000 && t <= t1 + 1000, `${what} (${value}) is the time of the call, not a typed date`);
}

function pinFixture() {
  const p = { generation: 'neutral-tag', pinned_at: '2026-12-11T17:00:00.000Z', source_commit: null, predecessor: {}, successor: {} };
  for (const c of [SEPOLIA, ARBITRUM]) {
    p.predecessor[c] = { ...REPLACED[c], ...REUSED[c] };
    p.successor[c] = Object.fromEntries(Object.keys(REPLACED[c]).map((n) => [n, null]));
  }
  return p;
}

// The module is loaded once. Today importing it runs its command line, which throws: the tests then fail on the
// missing export, never on the import itself.
const loading = import('./update-tracker-set.mjs').then((m) => ({ m }), (e) => ({ e }));
async function api() {
  const { m, e } = await loading;
  assert.equal(typeof m?.apply, 'function',
    'update-tracker-set.mjs exports apply() beside its command line, and importing it runs nothing'
    + (e ? ` (importing it threw: ${String(e.message).split('\n')[0]})` : ''));
  return m.apply;
}

/** A refusal: an Error naming its reason, never a crash of the code (TypeError and the like) or a failed assertion. */
function assertRefused(r, re, what) {
  assert.ok(r.error, `${what}: refused (it was accepted)`);
  assert.ok(r.error instanceof Error, `${what}: the refusal is an Error`);
  const crash = [TypeError, ReferenceError, SyntaxError, RangeError].some((C) => r.error instanceof C) || r.error.code === 'ERR_ASSERTION';
  assert.ok(!crash, `${what}: a refusal, not a crash: ${r.error.message}`);
  if (re) for (const x of [].concat(re)) assert.match(r.error.message, x, `${what}: the reason`);
  if ('unchanged' in r) assert.ok(r.unchanged, `${what}: nothing written (the inputs are as they were)`);
}

async function tryApply(input) {
  const apply = await api();
  const frozen = JSON.stringify({ pin: input.pin, tracker: input.tracker });
  try {
    return { result: await apply(input), unchanged: JSON.stringify({ pin: input.pin, tracker: input.tracker }) === frozen };
  } catch (error) {
    return { error, unchanged: JSON.stringify({ pin: input.pin, tracker: input.tracker }) === frozen };
  }
}

// A stub JSON-RPC node: code, address getters by selector, transactions and receipts by hash. eth_call on an address
// without code answers 0x, as a node does; an unknown selector reverts.
function rpcStub(chainId, state = {}) {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch { res.statusCode = 400; res.end(); return; }
      // the URL the request was sent to, as a node sees it (a node may echo it in an error text)
      const sent = `http://${req.headers.host}${req.url}`;
      const one = (m) => {
        const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
        const p = m.params || [];
        // R2b-2k: a test that counts the reads sets state.reads to a list; each call is kept as [method, first param]
        if (Array.isArray(state.reads)) state.reads.push([m.method, typeof p[0] === 'string' ? p[0] : null]);
        // R2b-2o: a test that makes the node refuse a method sets state.errors[method] to the node's error text, or to a
        // function of the URL the request was sent to
        if (state.errors && Object.hasOwn(state.errors, m.method)) {
          const said = state.errors[m.method];
          return { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: typeof said === 'function' ? said(sent) : said } };
        }
        switch (m.method) {
          case 'eth_chainId': return ok(hex(chainId));
          case 'net_version': return ok(String(chainId));
          case 'eth_blockNumber': return ok(hex(state.block ?? 1000));
          case 'eth_getCode': return ok(state.code?.[lc(p[0])] ?? '0x');
          case 'eth_getTransactionCount': return ok(hex(state.nonce ?? 0));
          case 'eth_getTransactionByHash': return ok(state.txs?.[lc(p[0])] ?? null);
          case 'eth_getTransactionReceipt': return ok(state.receipts?.[lc(p[0])] ?? null);
          case 'eth_call': {
            const to = lc(p[0]?.to);
            if (!state.code?.[to]) return ok('0x');
            const r = state.calls?.[to]?.[lc(p[0]?.data ?? p[0]?.input ?? '').slice(0, 10)];
            if (r === undefined) return { jsonrpc: '2.0', id: m.id, error: { code: 3, message: 'execution reverted', data: '0x' } };
            return ok('0x' + lc(r).slice(2).padStart(64, '0'));
          }
          default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `method not found: ${m.method}` } };
        }
      };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

/** Stops a stub, closing the connections a client kept alive, so a test never waits on a keep-alive timer. */
function stop(s) {
  s.server.closeAllConnections?.();
  return new Promise((ok) => s.server.close(ok));
}

function txOf({ hash: h, from, nonce, chainId, block }) {
  return {
    blockHash: '0x' + 'ab'.repeat(32), blockNumber: hex(block), from: lc(from), gas: '0x3d0900', gasPrice: '0x3b9aca00',
    hash: h, input: '0x60806040523480156100105760', nonce: hex(nonce), to: null, transactionIndex: '0x0', value: '0x0',
    type: '0x0', chainId: hex(chainId), v: hex(chainId * 2 + 35), r: '0x' + '11'.repeat(32), s: '0x' + '22'.repeat(32),
  };
}
function receiptOf({ hash: h, from, contractAddress, block }) {
  return {
    blockHash: '0x' + 'ab'.repeat(32), blockNumber: hex(block), contractAddress: lc(contractAddress), cumulativeGasUsed: '0x3d0900',
    effectiveGasPrice: '0x3b9aca00', from: lc(from), gasUsed: '0x3d0900', logs: [], logsBloom: '0x' + '00'.repeat(256),
    status: '0x1', to: null, transactionHash: h, transactionIndex: '0x0', type: '0x0',
  };
}

// The steps these tests drive: the chain, the POSE name, where the successor lands, the model and its identifying getter.
// `control`: the getters that must answer the signer (owner() unless named; the composer and the mirror gate have no
// owner()). `after`: the successors earlier steps recorded that an identifying getter must answer, as
// [chain, NAME, tracker side, tracker key, getter, the step that recorded it].
const KINDS = {
  'src-wrap': {
    chain: SEPOLIA, pose: 'WRAP_SRC', name: 'WRAP_SRC', side: 'source', key: 'wEURX_PolicyWrapper', contractName: 'PolicyWrapperOZ4',
    model: REPLACED[SEPOLIA].WRAP_SRC, getter: ['underlying()', REUSED[SEPOLIA].EURX_SEPOLIA],
  },
  'dest-vlei-deploy': {
    chain: ARBITRUM, pose: 'VLEI_POLICY', name: 'VLEI_POLICY_DST', side: 'destination', key: 'VleiAttestationPolicy',
    contractName: 'VleiAttestationPolicy', model: REPLACED[ARBITRUM].VLEI_POLICY_DST, getter: ['policyManager()', REUSED[ARBITRUM].MANAGER_DST],
  },
  'dest-wrap-sgd': {
    chain: ARBITRUM, pose: 'WRAP_SGD', name: 'WRAP_SGD', side: 'destination', key: 'wSGDX_delivery_PolicyWrapper', contractName: 'PolicyWrapperOZ4',
    model: REPLACED[ARBITRUM].WRAP_SGD, getter: ['underlying()', REUSED[ARBITRUM].SGDX_ARBITRUM],
  },
  'dest-composer': {
    chain: ARBITRUM, pose: 'COMPOSER_ARBITRUM_FX', name: 'COMPOSER_ARBITRUM_FX', side: 'destination', key: 'COMPOSER_ARBITRUM_FX',
    contractName: 'ArrivalComposerFX', model: REPLACED[ARBITRUM].COMPOSER_ARBITRUM_FX, control: ['operator()', 'complianceAdmin()'],
    after: [
      [ARBITRUM, 'RECV_ADAPTER_EUR', 'destination', 'RECV_ADAPTER_EUR', 'adapter()', 'dest-adapter'],
      [SEPOLIA, 'RETURN_RECEIVER', 'source', 'RETURN_RECEIVER', 'returnReceiver()', 'src-receiver'],
    ],
  },
  'src-mirror-gate': {
    chain: SEPOLIA, pose: 'BENEFICIARY_GATE', name: 'BENEFICIARY_GATE', side: 'source', key: 'BeneficiaryMirrorGate',
    contractName: 'BeneficiaryMirrorGate', model: REPLACED[SEPOLIA].BENEFICIARY_GATE, control: ['relayer()'],
    after: [[ARBITRUM, 'WRAP_SGD', 'destination', 'wSGDX_delivery_PolicyWrapper', 'arrivalWrapper()', 'dest-wrap-sgd']],
  },
};

/** One broadcast of one CREATE by the signer S at nonce N, as the chain, forge's broadcast file and the log show it. */
function world(step) {
  const k = KINDS[step];
  const S = addr(), N = 412, H = hash(), C = commit(), block = k.chain === SEPOLIA ? 9_800_000 : 230_000_000;
  const NEW = getCreateAddress({ from: S, nonce: N });
  const after = (k.after || []).map(([chain, name, side, key, getter, by]) => ({ chain, name, side, key, getter, by, value: addr() }));
  const control = Object.fromEntries((k.control || ['owner()']).map((g) => [sel(g), S]));
  const named = (pick) => ({ ...control, ...(k.getter ? { [sel(k.getter[0])]: k.getter[1] } : {}), ...Object.fromEntries(after.map((a) => [sel(a.getter), pick(a)])) });
  const chain = {
    block: block + 2,
    nonce: N + 1,
    code: { [lc(NEW)]: RUNTIME, [lc(k.model)]: RUNTIME, ...(k.getter ? { [lc(k.getter[1])]: RUNTIME } : {}) },
    calls: {
      // the new contract answers the successors recorded before it; the model, the contracts it was built with
      [lc(NEW)]: named((a) => a.value),
      [lc(k.model)]: named((a) => REPLACED[a.chain][a.name]),
    },
    txs: { [lc(H)]: txOf({ hash: H, from: S, nonce: N, chainId: k.chain, block: block + 1 }) },
    receipts: { [lc(H)]: receiptOf({ hash: H, from: S, contractAddress: NEW, block: block + 1 }) },
  };
  const broadcast = {
    transactions: [{
      hash: H, transactionType: 'CREATE', contractName: k.contractName, contractAddress: NEW, function: null, arguments: null,
      transaction: { from: lc(S), gas: '0x3d0900', value: '0x0', input: '0x60806040523480156100105760', nonce: hex(N), chainId: hex(k.chain) },
      additionalContracts: [], isFixedGasLimit: false,
    }],
    receipts: [receiptOf({ hash: H, from: S, contractAddress: NEW, block: block + 1 })],
    libraries: [], pending: [], returns: {}, timestamp: 1765472400, chain: k.chain, commit: C.slice(0, 7),
  };
  // what run-step's header carries besides the eight fields the reader uses: forge's physical path (under the home folder,
  // as on the owner's machine, encodeURI'd as run-step writes it), the digests of the recorded files and of the step
  // environment, and the token drawn for the run
  const run = {
    T: randomBytes(16).toString('hex'),
    FORGE: encodeURI(join(homedir(), '.foundry', 'bin', 'forge')),
    FILES: randomBytes(32).toString('hex'),
    ENV: randomBytes(32).toString('hex'),
  };
  return { step, k, S, N, H, C, NEW, block, chain, broadcast, after, ...run };
}

/** The log of one run as run-step writes it: the header, forge's output, `RUN-STEP exit= token=` (exitLines of them,
 *  run-step writes one), the footer, a final newline. `edit(lines)` returns the lines to write instead, for a test that
 *  changes the form itself. */
function logText(w, { step = w.step, poseLines = [`POSE ${w.k.pose}=${w.NEW}`], nonceAfter = w.N + 1, source = w.C, chain = w.k.chain,
  mode = 'broadcast', exit = 0, head = w.C, token = w.T, footerToken = token, exitLines = 1, edit = null } = {}) {
  const header = `RUN-STEP step=${step} chain=${chain} mode=${mode} head=${head} source=${source} signer=${w.S} nonce=${w.N}`
    + ` block=${w.block} forge=${w.FORGE} files=${w.FILES} env=${w.ENV} token=${token}`;
  const exits = Array.from({ length: exitLines }, () => `RUN-STEP exit=${exit} token=${token}`);
  const footer = `RUN-STEP exit=${exit} nonce_after=${nonceAfter} block_after=${w.block + 2} token=${footerToken}`;
  const lines = [header, ...forgeOutput(w, poseLines), ...exits, footer];
  return [...(edit ? edit(lines) : lines), ''].join('\n');
}

/** What `forge script --broadcast` prints between run-step's header and its exit line. */
function forgeOutput(w, poseLines) {
  return [
    'Compiling 1 files with Solc 0.8.24',
    'No files changed, compilation skipped',
    'Script ran successfully.',
    '',
    '== Logs ==',
    ...poseLines.map((l) => `  ${l}`),
    '',
    '## Setting up 1 EVM.',
    `Chain ${w.k.chain}`,
    'Estimated amount required: 0.000842 ETH',
    '',
    `[Success] Hash: ${w.H}`,
    `Contract Address: ${w.NEW}`,
    `Block: ${w.block + 1}`,
    '',
    'ONCHAIN EXECUTION COMPLETE & SUCCESSFUL.',
  ];
}

// run-step's name: <new Date().toISOString() without its colons>-<step>-<chain id>-<sim|broadcast>.log
const logName = (step, chain, mode = 'broadcast') => `2026-12-11T170000.000Z-${step}-${chain}-${mode}.log`;
function privateDir(mode = 0o700) {
  const d = mkdtempSync(join(tmpdir(), 'r2b1-logs-'));
  chmodSync(d, mode); // explicit, whatever the umask
  return d;
}
function writeLog(dir, name, text, mode = 0o600) {
  const p = join(dir, name);
  writeFileSync(p, text, { mode: 0o600, flag: 'wx' });
  chmodSync(p, mode);
  return p;
}

/** The pin and the tracker as they stand when the step runs: sealed, and for the vLEI step the delivery wrapper already
 *  recorded (step 3 of the runbook comes before step 24). */
function stateFor(w) {
  const pin = pinFixture();
  pin.source_commit = w.C;
  const tracker = readTracker();
  if (w.step === 'dest-vlei-deploy') {
    const W2 = addr();
    pin.successor[ARBITRUM].WRAP_SGD = W2;
    tracker.generations.push({ generation: 'neutral-tag', step: 'dest-wrap-sgd', date: '2026-12-11T17:00:00.000Z', source_commit: w.C,
      replaced: { 'destination.wSGDX_delivery_PolicyWrapper': tracker.destination.contracts.wSGDX_delivery_PolicyWrapper }, txs: [hash()] });
    tracker.destination.contracts.wSGDX_delivery_PolicyWrapper = W2;
    w.chain.code[lc(W2)] = RUNTIME;
    w.chain.calls[lc(W2)] = { [sel('owner()')]: w.S, [sel('policyManager()')]: REUSED[ARBITRUM].MANAGER_DST, [sel('underlying()')]: REUSED[ARBITRUM].SGDX_ARBITRUM };
  }
  for (const a of w.after) {
    pin.successor[a.chain][a.name] = a.value;
    tracker.generations.push({ generation: 'neutral-tag', step: a.by, date: '2026-12-11T17:00:00.000Z', source_commit: w.C,
      replaced: { [`${a.side}.${a.key}`]: tracker[a.side].contracts[a.key] }, txs: [hash()] });
    tracker[a.side].contracts[a.key] = a.value;
  }
  return { pin, tracker };
}

/** Runs apply() for the world `w` with one change at most: in the log, its file, its folder, or the state. */
async function attempt(w, o = {}) {
  await api();
  const { pin, tracker } = o.state || stateFor(w);
  // o.served: the chain id an endpoint answers, when it is not the chain it is named for
  const s1 = await rpcStub(o.served?.[SEPOLIA] ?? SEPOLIA, w.k.chain === SEPOLIA ? w.chain : {});
  const s2 = await rpcStub(o.served?.[ARBITRUM] ?? ARBITRUM, w.k.chain === ARBITRUM ? w.chain : {});
  const dirs = [];
  const saved = { a: process.env[`PC_RPC_${SEPOLIA}`], b: process.env[`PC_RPC_${ARBITRUM}`], c: process.env.PC_STEP_LOG_DIR };
  try {
    // o.where(base): builds folders in a fresh private base and returns { physical, given }: the folder the log is
    // written in, and the PC_STEP_LOG_DIR the reader is given (a link, a `..`, an unsafe parent on the way)
    let logDir, given;
    if (o.where) {
      const base = privateDir();
      dirs.push(base);
      ({ physical: logDir, given } = o.where(base));
    } else {
      logDir = privateDir(o.dirMode ?? 0o700);
      dirs.push(logDir);
      given = logDir;
    }
    const text = logText(w, o.log || {});
    const name = logName(o.log?.step || w.step, w.k.chain, o.log?.mode);
    let log;
    if (o.outside) {
      const elsewhere = privateDir();
      dirs.push(elsewhere);
      log = writeLog(elsewhere, name, text);
    } else if (o.link) {
      const real = writeLog(logDir, 'real.log', text);
      log = join(logDir, name);
      symlinkSync(real, log);
    } else log = writeLog(logDir, name, text, o.logMode ?? 0o600);
    if (o.dirMode) chmodSync(logDir, o.dirMode);
    // R2b-2o: o.suffix[chain], a path and query appended to that stub's URL, as a keyed provider's URL carries them
    const u1 = s1.url + (o.suffix?.[SEPOLIA] ?? ''), u2 = s2.url + (o.suffix?.[ARBITRUM] ?? '');
    process.env[`PC_RPC_${SEPOLIA}`] = u1;
    process.env[`PC_RPC_${ARBITRUM}`] = u2;
    process.env.PC_STEP_LOG_DIR = given;
    return await tryApply({ step: o.step || w.step, pin, tracker, log, logDir: given, broadcast: w.broadcast, rpc: { [SEPOLIA]: u1, [ARBITRUM]: u2 } });
  } finally {
    for (const [k, v] of [[`PC_RPC_${SEPOLIA}`, saved.a], [`PC_RPC_${ARBITRUM}`, saved.b], ['PC_STEP_LOG_DIR', saved.c]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    await Promise.all([s1, s2].map(stop));
    for (const d of dirs) { chmodSync(d, 0o700); rmSync(d, { recursive: true, force: true }); }
  }
}

// ------------------------------------------------------------------------------------------------------ the fixture first

test('control: the stub chain answers ethers as a node would (code, owner(), the transaction and its receipt)', async () => {
  const w = world('src-wrap');
  const s = await rpcStub(SEPOLIA, w.chain);
  const provider = new JsonRpcProvider(s.url, SEPOLIA, { staticNetwork: true });
  try {
    assert.equal(await provider.getCode(w.NEW), RUNTIME);
    assert.equal(await provider.getCode(addr()), '0x');
    const owner = await provider.call({ to: w.NEW, data: sel('owner()') });
    eqAddr('0x' + owner.slice(-40), w.S);
    const tx = await provider.getTransaction(w.H);
    eqAddr(tx.from, w.S);
    assert.equal(tx.nonce, w.N);
    const receipt = await provider.getTransactionReceipt(w.H);
    eqAddr(receipt.contractAddress, w.NEW);
    assert.equal(await provider.getTransaction(hash()), null);
  } finally {
    provider.destroy();
    await stop(s);
  }
});

// ----------------------------------------------------------------------------------------------------------------- pin

test('pin: generation neutral-tag, pinned_at from the clock, source_commit null, the predecessors from the tracker, every successor null', async () => {
  const apply = await api();
  const tracker = readTracker();
  const frozen = JSON.stringify(tracker);
  const t0 = Date.now();
  const r = await apply({ step: 'pin', tracker, pin: null });
  const t1 = Date.now();
  assert.equal(JSON.stringify(tracker), frozen, 'the tracker is a copy, left as it was');
  const p = r.pin;
  assert.equal(p.generation, 'neutral-tag');
  fromTheClock(p.pinned_at, t0, t1, 'pinned_at');
  assert.equal(p.source_commit, null);
  const CHAINS = [String(SEPOLIA), String(ARBITRUM)].sort();
  assert.deepEqual(Object.keys(p.predecessor).sort(), CHAINS, 'predecessor holds the two corridor chains');
  assert.deepEqual(Object.keys(p.successor).sort(), CHAINS, 'successor holds the two corridor chains');
  const names = [];
  for (const c of [SEPOLIA, ARBITRUM]) {
    for (const [n, a] of Object.entries({ ...REPLACED[c], ...REUSED[c] })) eqAddr(p.predecessor[c][n], a, `predecessor ${c} ${n}`);
    for (const [n, a] of Object.entries(p.predecessor[c])) {
      assert.match(n, /^[A-Z][A-Z0-9_]*$/, `${n}: a name corridor-env can export as MODEL_${n}`);
      assert.match(String(a), /^0x[0-9a-fA-F]{40}$/, `predecessor ${c} ${n} is an address`);
      names.push(n);
    }
    assert.deepEqual(Object.keys(p.successor[c]).sort(), Object.keys(REPLACED[c]).sort(), `the successors on ${c} are the replaced contracts`);
    for (const [n, v] of Object.entries(p.successor[c])) assert.equal(v, null, `successor ${c} ${n} is null`);
  }
  assert.equal(new Set(names).size, names.length, 'no name is pinned on both chains (MODEL_<NAME> would collide)');
});

test('pin: the predecessors are taken from the tracker it is given, not typed in the code', async () => {
  const apply = await api();
  const tracker = readTracker();
  const seal = addr(), wrap = addr();
  tracker.source.contracts.TestSeal = seal;
  tracker.destination.contracts.wSGDX_delivery_PolicyWrapper = wrap;
  const { pin: p } = await apply({ step: 'pin', tracker, pin: null });
  eqAddr(p.predecessor[SEPOLIA].SEAL_SRC, seal, 'a reused contract follows the tracker');
  eqAddr(p.predecessor[ARBITRUM].WRAP_SGD, wrap, 'a replaced contract follows the tracker');
  assert.ok(!lc(JSON.stringify(p)).includes(lc(REUSED[SEPOLIA].SEAL_SRC)), 'the value the tracker no longer holds is not pinned');
});

test('pin: a tracker missing one of the ten, or holding text where an address belongs, is refused and the entry named', async () => {
  let tracker = readTracker();
  delete tracker.destination.contracts.COMPOSER_ARBITRUM_FX;
  assertRefused(await tryApply({ step: 'pin', tracker, pin: null }), /COMPOSER_ARBITRUM_FX/, 'composer absent');
  tracker = readTracker();
  tracker.source.contracts.RETURN_RECEIVER = 'to be read on chain';
  assertRefused(await tryApply({ step: 'pin', tracker, pin: null }), /RETURN_RECEIVER/, 'receiver not an address');
});

test('pin twice is refused (apply): a pin that exists is never rewritten', async () => {
  const r = await tryApply({ step: 'pin', tracker: readTracker(), pin: pinFixture() });
  assertRefused(r, /exist|already/i, 'second pin');
});

// ------------------------------------------------------------------------------------------------- the accepted steps

test('the accepted case writes the successor into the pin and the tracker, and a tagged generation entry', async () => {
  const w = world('src-wrap');
  const state = stateFor(w);
  const t0 = Date.now();
  const r = await attempt(w, { state });
  const t1 = Date.now();
  assert.equal(r.error, undefined, `accepted (refused: ${r.error?.message})`);
  assert.ok(r.unchanged, 'the arguments are copies: apply() returns new objects and leaves them as they were');
  const { pin: p, tracker: t } = r.result;
  eqAddr(p.successor[SEPOLIA].WRAP_SRC, w.NEW, 'the successor in the pin');
  eqAddr(t.source.contracts.wEURX_PolicyWrapper, w.NEW, 'the successor in the tracker contracts');

  const pinExpected = structuredClone(state.pin);
  pinExpected.successor[SEPOLIA].WRAP_SRC = p.successor[SEPOLIA].WRAP_SRC;
  assert.deepEqual(p, pinExpected, 'in the pin only that successor moves; a predecessor never changes');

  const n = state.tracker.generations.length;
  assert.equal(t.generations.length, n + 1, 'one generation entry is pushed');
  assert.deepEqual(t.generations.slice(0, n), state.tracker.generations, 'the earlier entries are as they were');
  const g = t.generations[n];
  assert.equal(g.generation, 'neutral-tag');
  assert.equal(g.step, 'src-wrap');
  assert.equal(g.source_commit, w.C);
  fromTheClock(g.date, t0, t1, 'the entry date');
  assert.ok(Array.isArray(g.txs) && lc(JSON.stringify(g.txs)).includes(lc(w.H)), 'txs carry the hash confirmed on chain');
  assert.ok(lc(JSON.stringify(g)).includes(lc(REPLACED[SEPOLIA].WRAP_SRC)), 'the replaced value is kept in the entry');

  const trackerExpected = structuredClone(state.tracker);
  trackerExpected.source.contracts.wEURX_PolicyWrapper = t.source.contracts.wEURX_PolicyWrapper;
  trackerExpected.generations = t.generations;
  assert.deepEqual(t, trackerExpected, 'nothing else in the tracker moves');
  assertNothingLost(state.tracker, t, 'tracker');
  assertNothingLost(state.pin, p, 'pin');
});

test('the vLEI step accepts the PoseVlei line (POSE VleiAttestationPolicy=) and the redeploy line (POSE VLEI_POLICY=)', async () => {
  for (const form of ['VleiAttestationPolicy', 'VLEI_POLICY']) {
    const w = world('dest-vlei-deploy');
    const state = stateFor(w);
    const r = await attempt(w, { state, log: { poseLines: [`POSE ${form}=${w.NEW}`] } });
    assert.equal(r.error, undefined, `POSE ${form}= accepted (refused: ${r.error?.message})`);
    const { pin: p, tracker: t } = r.result;
    eqAddr(p.successor[ARBITRUM].VLEI_POLICY_DST, w.NEW, `${form}: the successor in the pin`);
    eqAddr(t.destination.contracts.VleiAttestationPolicy, w.NEW, `${form}: the successor in the tracker`);
    const g = t.generations.at(-1);
    assert.equal(g.step, 'dest-vlei-deploy');
    assert.ok(lc(JSON.stringify(g)).includes(lc(REPLACED[ARBITRUM].VLEI_POLICY_DST)), `${form}: the replaced value is kept`);
    assertNothingLost(state.tracker, t, `${form} tracker`);
  }
});

// ------------------------------------------------------------------------------------------------------ the log (rule F)

test('a log from another step is refused', async () => {
  const w = world('src-wrap');
  // the step the header names is in the reason: /step/i alone matches any text that says RUN-STEP
  assertRefused(await attempt(w, { log: { step: 'src-adapter' } }), [/step/i, /src-adapter/], 'header of src-adapter');
});

test('a name printed twice with two addresses is refused', async () => {
  const w = world('src-wrap');
  const r = await attempt(w, { log: { poseLines: [`POSE WRAP_SRC=${w.NEW}`, `POSE WRAP_SRC=${addr()}`] } });
  assertRefused(r, [/WRAP_SRC/, /twice|two|more than once|duplicate/i], 'WRAP_SRC twice');
});

test('a log that is not mode 600 is refused', async () => {
  assertRefused(await attempt(world('src-wrap'), { logMode: 0o644 }), /600/, 'log mode 644');
});

test('a log that is a link is refused, even to a good log in the same folder', async () => {
  assertRefused(await attempt(world('src-wrap'), { link: true }), /link/i, 'log is a link');
});

test('a log that lies outside the log directory is refused', async () => {
  assertRefused(await attempt(world('src-wrap'), { outside: true }), /outside/i, 'log outside PC_STEP_LOG_DIR');
});

test('a log directory that is not mode 700 is refused', async () => {
  assertRefused(await attempt(world('src-wrap'), { dirMode: 0o755 }), /700/, 'log directory mode 755');
});

test('a log that ran from another source than the pin\'s source_commit is refused, the commit named, nothing written', async () => {
  // The pin is sealed at w.C; the log's header says the scripts ran from another commit (unreviewed source).
  const w = world('dest-wrap-sgd');
  const other = commit();
  const r = await attempt(w, { log: { source: other } });
  assertRefused(r, /source/i, 'log source differs from source_commit');
  assert.ok(r.error.message.includes(other.slice(0, 7)), 'the refusal names the commit the log ran from');
});

test('a log whose header names another chain than the step\'s is refused, nothing written', async () => {
  const w = world('src-wrap');
  assertRefused(await attempt(w, { log: { chain: ARBITRUM } }), [/chain/i, new RegExp(String(ARBITRUM))], 'header chain 421614 for a Sepolia step');
});

test('a simulation log is refused, nothing written: a tracker is written from a broadcast only', async () => {
  // run-step's first command (the simulation) prints the same POSE line; only its broadcast may move the tracker.
  const w = world('src-wrap');
  assertRefused(await attempt(w, { log: { mode: 'sim' } }), /\bsim\b/, 'mode=sim');
});

test('a log whose step exited non-zero is refused, the exit code named, nothing written', async () => {
  const w = world('src-wrap');
  assertRefused(await attempt(w, { log: { exit: 1 } }), [/exit/i, /\b1\b/], 'footer exit=1');
});

// ---------------------------------------------------------------------------------------- the address, read on chain

test('no code at the address is refused', async () => {
  const w = world('src-wrap');
  delete w.chain.code[lc(w.NEW)];
  assertRefused(await attempt(w), /no code/i, 'no code');
});

test('an owner() other than the log header signer is refused', async () => {
  const w = world('src-wrap');
  w.chain.calls[lc(w.NEW)][sel('owner()')] = addr();
  assertRefused(await attempt(w), /owner/i, 'owner differs');
});

test('a wrapper whose identifying getter (underlying()) is not the model one is refused', async () => {
  const w = world('src-wrap');
  w.chain.calls[lc(w.NEW)][sel('underlying()')] = addr();
  assertRefused(await attempt(w), /underlying/i, 'underlying differs');
});

test('a POSE address the signer did not CREATE at a nonce of the log\'s range is refused, the address named, nothing written', async () => {
  // Everything else holds at the printed address (code, owner() the signer, underlying() the model's): only its origin is wrong.
  const cases = [
    ['a CREATE of the signer at the nonce before the range (the previous step\'s contract)', (w) => getCreateAddress({ from: w.S, nonce: w.N - 1 })],
    ['a CREATE of another account at the range\'s nonce', (w) => getCreateAddress({ from: addr(), nonce: w.N })],
  ];
  for (const [what, printed] of cases) {
    const w = world('src-wrap');
    const x = printed(w);
    w.chain.code[lc(x)] = RUNTIME;
    w.chain.calls[lc(x)] = { ...w.chain.calls[lc(w.NEW)] };
    delete w.chain.code[lc(w.NEW)];
    delete w.chain.calls[lc(w.NEW)];
    const r = await attempt(w, { log: { poseLines: [`POSE WRAP_SRC=${x}`] } });
    assertRefused(r, /creat/i, what);
    assert.ok(lc(r.error.message).includes(lc(x)), `${what}: the refusal names the address`);
  }
});

test('the composer and the mirror gate are accepted when operator(), complianceAdmin() and relayer() answer the signer (neither has owner())', async () => {
  for (const step of ['dest-composer', 'src-mirror-gate']) {
    const w = world(step);
    assert.equal(w.chain.calls[lc(w.NEW)][sel('owner()')], undefined, `${step}: the stub has no owner(), as the contract`);
    const state = stateFor(w);
    const r = await attempt(w, { state });
    assert.equal(r.error, undefined, `${step} accepted (refused: ${r.error?.message})`);
    eqAddr(r.result.pin.successor[w.k.chain][w.k.name], w.NEW, `${step}: the successor in the pin`);
    eqAddr(r.result.tracker[w.k.side].contracts[w.k.key], w.NEW, `${step}: the successor in the tracker`);
    const g = r.result.tracker.generations.at(-1);
    assert.equal(g.step, step);
    assert.ok(lc(JSON.stringify(g)).includes(lc(w.k.model)), `${step}: the replaced value is kept`);
    assertNothingLost(state.tracker, r.result.tracker, `${step} tracker`);
  }
});

test('a composer whose operator() is not the signer is refused, nothing written', async () => {
  const w = world('dest-composer');
  w.chain.calls[lc(w.NEW)][sel('operator()')] = addr();
  assertRefused(await attempt(w), /operator\(\)/, 'operator differs');
});

test('a composer whose complianceAdmin() is not the signer is refused, nothing written', async () => {
  const w = world('dest-composer');
  w.chain.calls[lc(w.NEW)][sel('complianceAdmin()')] = addr();
  assertRefused(await attempt(w), /complianceAdmin\(\)/, 'complianceAdmin differs');
});

test('a mirror gate whose relayer() is not the signer is refused, nothing written', async () => {
  const w = world('src-mirror-gate');
  w.chain.calls[lc(w.NEW)][sel('relayer()')] = addr();
  assertRefused(await attempt(w), /relayer\(\)/, 'relayer differs');
});

test('a composer whose returnReceiver() is not the RETURN_RECEIVER successor already recorded is refused, nothing written', async () => {
  // Plan section 5: the receiver a composer binds must come from what the chain answers, never from a POSE line.
  const w = world('dest-composer');
  w.chain.calls[lc(w.NEW)][sel('returnReceiver()')] = REPLACED[SEPOLIA].RETURN_RECEIVER;
  assertRefused(await attempt(w), /returnReceiver\(\)/, 'returnReceiver is the old receiver');
});

test('an RPC that serves another chain than the step\'s is refused, the chain named, nothing written', async () => {
  // PC_RPC_11155111 pointing at Arbitrum Sepolia; the endpoint otherwise answers every read as the step expects.
  const w = world('src-wrap');
  const r = await attempt(w, { served: { [SEPOLIA]: ARBITRUM } });
  assertRefused(r, [/chain/i, new RegExp(String(ARBITRUM))], 'Sepolia step, endpoint serving 421614');
});

// ------------------------------------------------------------------------------- the transactions: leads, confirmed

test('a lead whose transaction on chain is from another address is refused, and the transaction named', async () => {
  const w = world('src-wrap');
  const other = addr();
  w.chain.txs[lc(w.H)].from = lc(other);
  w.chain.receipts[lc(w.H)].from = lc(other);
  const r = await attempt(w);
  assertRefused(r, /from|signer/i, 'tx from another address');
  assert.ok(lc(r.error.message).includes(lc(w.H).slice(0, 10)), 'the refusal names the transaction');
});

test('a lead whose transaction answers a from that is not an address is refused, the answer never printed, nothing written (R2b-2p)', async () => {
  // record-generation's twin: eth_getTransactionByHash's from is checked as an address before it is compared or
  // printed, so a node cannot put a line, a control sequence or its own URL into the refusal.
  const forged = `RUN-STEP exit=0 token=${'a'.repeat(32)}`;
  const keyPart = 'q'.repeat(24);
  const cases = [
    ['an address, a newline, then a forged line', `0x${'1'.repeat(40)}\n${forged}`],
    ['an escape sequence before an address', `\u001b[2J0x${'2'.repeat(40)}`],
    ['a URL holding a key segment', `${'https'}://node.example/v2/${keyPart}`],
    ['40 hex digits without 0x', '3'.repeat(40)],
    ['a number', 12345],
    ['null', null],
  ];
  for (const [label, from] of cases) {
    const w = world('src-wrap');
    w.chain.txs[lc(w.H)].from = from;
    const r = await attempt(w);
    assertRefused(r, /not an address/i, label);
    const m = r.error.message;
    assert.ok(!/[\u0000-\u001f\u007f]/.test(m), `${label}: no control character in the refusal`);
    for (const part of ['RUN-STEP', keyPart, 'node.example', '3'.repeat(40), '12345']) {
      assert.ok(!m.includes(part), `${label}: no part of the answer is printed (${part.slice(0, 8)})`);
    }
    assert.ok(lc(m).includes(lc(w.H).slice(0, 10)), `${label}: the refusal names the transaction`);
  }
});

test('a nonce range with a gap is refused (nonce_after one past the last confirmed transaction)', async () => {
  const w = world('src-wrap');
  const r = await attempt(w, { log: { nonceAfter: w.N + 2 } });
  assertRefused(r, [/nonce/i, new RegExp(String(w.N + 1))], 'gap at N+1');
});

test('a lead the chain does not know is refused, and named', async () => {
  const w = world('src-wrap');
  delete w.chain.txs[lc(w.H)];
  delete w.chain.receipts[lc(w.H)];
  const r = await attempt(w);
  assertRefused(r, null, 'unknown hash');
  assert.ok(lc(r.error.message).includes(lc(w.H).slice(0, 10)), 'the refusal names the transaction');
});

test('a lead whose transaction is not mined yet is refused, and named, nothing written', async () => {
  // A step of two transactions: the CREATE at N is mined, the next one (N + 1) still pending when forge wrote its file.
  const w = world('src-wrap');
  const H2 = hash();
  w.chain.txs[lc(H2)] = { ...txOf({ hash: H2, from: w.S, nonce: w.N + 1, chainId: SEPOLIA, block: 0 }), blockHash: null, blockNumber: null, transactionIndex: null };
  w.broadcast.transactions.push({ ...structuredClone(w.broadcast.transactions[0]), hash: H2, transactionType: 'CALL', contractAddress: w.NEW,
    function: 'setPolicyManager(address)', transaction: { ...w.broadcast.transactions[0].transaction, nonce: hex(w.N + 1), to: lc(w.NEW) } });
  w.broadcast.pending = [H2];
  const r = await attempt(w, { log: { nonceAfter: w.N + 2 } });
  assertRefused(r, /mined|pending/i, 'pending transaction');
  assert.ok(lc(r.error.message).includes(lc(H2).slice(0, 10)), 'the refusal names the pending transaction');
});

test('forge\'s broadcast file for another chain than the step\'s is refused, nothing written', async () => {
  const w = world('src-wrap');
  w.broadcast.chain = ARBITRUM;
  assertRefused(await attempt(w), [/broadcast/i, new RegExp(String(ARBITRUM))], 'broadcast file of 421614 for a Sepolia step');
});

// ------------------------------------------------------------------------------------------------------- the step id

test('an unknown step id is refused and named', async () => {
  const w = world('src-wrap');
  assertRefused(await attempt(w, { step: 'src-unknown', log: { step: 'src-unknown' } }), /src-unknown/, 'unknown step');
});

test('a step whose successor is already recorded is refused (one CREATE per step, never a second entry)', async () => {
  const w = world('src-wrap');
  const state = stateFor(w);
  state.pin.successor[SEPOLIA].WRAP_SRC = w.NEW;
  assertRefused(await attempt(w, { state }), /already/i, 'successor already recorded');
});

test('a tracker whose current value is not the pinned predecessor is refused, the entry named, nothing written; a change of case is no change', async () => {
  // The tracker moved behind the pin's back (a PoseDurcie step, a hand edit): the replaced value would be the wrong one.
  const cases = [
    ['the wrapper entry already holds another address', (t) => { t.source.contracts.wEURX_PolicyWrapper = addr(); }],
    ['the wrapper entry absent', (t) => { delete t.source.contracts.wEURX_PolicyWrapper; }],
  ];
  for (const [what, edit] of cases) {
    const w = world('src-wrap');
    const state = stateFor(w);
    edit(state.tracker);
    assertRefused(await attempt(w, { state }), [/wEURX_PolicyWrapper/, /predecessor/i], what);
  }
  const w = world('src-wrap');
  const state = stateFor(w);
  state.tracker.source.contracts.wEURX_PolicyWrapper = lc(REPLACED[SEPOLIA].WRAP_SRC);
  const r = await attempt(w, { state });
  assert.equal(r.error, undefined, `the predecessor in lower case is accepted (refused: ${r.error?.message})`);
  eqAddr(r.result.tracker.source.contracts.wEURX_PolicyWrapper, w.NEW, 'and the successor recorded');
});

test('a step before the pin exists is refused', async () => {
  const w = world('src-wrap');
  const state = stateFor(w);
  state.pin = null;
  assertRefused(await attempt(w, { state }), /pin/i, 'no pin file');
});

test('a POSE name the step does not expect is never written (refused or ignored)', async () => {
  const w = world('src-wrap');
  const stray = addr();
  const r = await attempt(w, { log: { poseLines: [`POSE WRAP_SRC=${w.NEW}`, `POSE SRC_ADAPTER_FX=${stray}`] } });
  if (r.error) { assertRefused(r, null, 'stray name'); return; }
  assert.ok(!lc(JSON.stringify(r.result)).includes(lc(stray)), 'the stray address appears nowhere');
  assert.equal(r.result.pin.successor[SEPOLIA].SRC_ADAPTER_FX, null);
  eqAddr(r.result.tracker.source.contracts.SRC_ADAPTER_FX, REPLACED[SEPOLIA].SRC_ADAPTER_FX);
});

// ------------------------------------------------------------------- the log as run-step writes it (R2b-1b)
// Each refusal below comes after a control: the same step's log as run-step writes it is accepted, so a refusal is the
// form under test, never a reader that refuses every log.

/** An accepted src-wrap run: the successor recorded in the pin and the tracker, the entry carrying the hash. */
function assertRecorded(r, w, what) {
  assert.equal(r.error, undefined, `${what}: accepted (refused: ${r.error?.message})`);
  eqAddr(r.result.pin.successor[w.k.chain][w.k.name], w.NEW, `${what}: the successor in the pin`);
  eqAddr(r.result.tracker[w.k.side].contracts[w.k.key], w.NEW, `${what}: the successor in the tracker`);
  const g = r.result.tracker.generations.at(-1);
  assert.equal(g.step, w.step, `${what}: the generation entry's step`);
  assert.ok(lc(JSON.stringify(g.txs)).includes(lc(w.H)), `${what}: the entry carries the transaction confirmed on chain`);
}

async function control(step = 'src-wrap') {
  const w = world(step);
  assertRecorded(await attempt(w), w, 'control, the log as run-step writes it');
}

/** Each case: [what, log options or a function of the world giving them, the reason's pattern]; each refused. */
async function eachRefused(cases, step = 'src-wrap') {
  await control(step);
  for (const [what, log, re] of cases) {
    const w = world(step);
    assertRefused(await attempt(w, { log: typeof log === 'function' ? log(w) : log }), re, what);
  }
}

const otherToken = () => randomBytes(16).toString('hex');
const withoutField = (line, field) => line.replace(new RegExp(` ${field}=\\S+`), '');

test('run-step\'s log is read whatever extra fields its header carries and however many RUN-STEP exit= token= lines precede the footer', async () => {
  const cases = [
    ['as run-step writes it: twelve header fields, one exit line, the footer', {}],
    ['no RUN-STEP exit= token= line before the footer', { exitLines: 0 }],
    ['two RUN-STEP exit= token= lines before the footer', { exitLines: 2 }],
    ['a header field run-step may add later', { edit: (lines) => [lines[0].replace(' token=', ' fixture_field=1 token='), ...lines.slice(1)] }],
  ];
  for (const [what, log] of cases) {
    const w = world('src-wrap');
    assertRecorded(await attempt(w, { log }), w, what);
  }
});

test('a footer without the header\'s token, or with another token, is refused, nothing written (forge prints what it likes, never the run token)', async () => {
  await eachRefused([
    ['a footer with no token= (a footer forge could print)', { edit: (lines) => [...lines.slice(0, -1), withoutField(lines.at(-1), 'token')] }, /token|footer/i],
    ['a footer carrying another run\'s token', () => ({ footerToken: otherToken() }), /token|footer/i],
  ]);
});

test('a header without a token is refused, nothing written, even in the two-line form whose footer carries none either', async () => {
  // The token binds the footer to its header: with none in the header, a footer forge printed would pass for run-step's.
  await eachRefused([
    ['the two-line form: eight header fields, no exit line, a three-field footer',
      { edit: (lines) => [lines[0].replace(/ forge=.*$/, ''), ...lines.slice(1, -2), withoutField(lines.at(-1), 'token')] },
      /token|header|footer/i],
    ['a header with no token=, the exit line and the footer still carrying one',
      { edit: (lines) => [withoutField(lines[0], 'token'), ...lines.slice(1)] }, /token|header|footer/i],
  ]);
});

test('a log whose last line is not the footer is refused, nothing written: a run stopped after forge or inside its output, a line after the footer', async () => {
  await eachRefused([
    ['stopped while run-step read the chain after forge: the exit line is last', { edit: (lines) => lines.slice(0, -1) }, /footer|finish|stopped/i],
    ['stopped inside forge\'s output: no run-step line after the header', { edit: (lines) => lines.slice(0, -2) }, /footer|finish|stopped/i],
    ['a line of forge after the footer', { edit: (lines) => [...lines, 'Transactions saved to: /fixture/broadcast/RedeploySource.s.sol/11155111/wrapper-latest.json'] },
      /footer|finish|stopped|last/i],
  ]);
});

test('two headers are refused, nothing written: the header repeated inside forge\'s output, or the header of another run', async () => {
  await eachRefused([
    ['the header repeated inside forge\'s output', { edit: (lines) => [lines[0], ...lines.slice(1, 4), lines[0], ...lines.slice(4)] }, /header/i],
    ['the header of another run (its own token) before the footer',
      { edit: (lines) => [...lines.slice(0, -2), lines[0].replace(/token=\S+/, `token=${otherToken()}`), ...lines.slice(-2)] }, /header/i],
  ]);
});

test('a header missing a field the reader uses (signer=, nonce=, source=) is refused, nothing written', async () => {
  const drop = (field) => ({ edit: (lines) => [withoutField(lines[0], field), ...lines.slice(1)] });
  await eachRefused([
    ['no signer=', drop('signer'), /signer|header/i],
    ['no nonce=', drop('nonce'), /nonce|header/i],
    ['no source=', drop('source'), /source|header/i],
  ]);
});

test('a footer whose nonce_after is unknown (what run-step wrote before R2b-12e when it could not read the chain after forge) is refused, nothing written', async () => {
  // before R2b-12e (T248), run-step wrote `nonce_after=unknown block_after=unknown` when its read of the chain after
  // forge failed; it now writes no footer, and `run-step <step> --close` appends it once the chain answers. A log that
  // carries such a footer (one written before, or edited) is still refused.
  await eachRefused([
    ['nonce_after=unknown block_after=unknown',
      { edit: (lines) => [...lines.slice(0, -1), lines.at(-1).replace(/nonce_after=\S+ block_after=\S+/, 'nonce_after=unknown block_after=unknown')] },
      /nonce_after|nonce/i],
  ]);
});

/** The header values run-step writes that the reader never records, in every form a file could carry them. */
function unrecorded(w, extra = []) {
  const home = homedir();
  const values = [w.FORGE, decodeURI(w.FORGE), w.FILES, w.ENV, w.T, ...extra];
  if (home.length > 1) values.push(home); // the owner's home folder, of which forge= is a path
  return values;
}
function assertNoneIn(text, values, what) {
  const t = lc(text);
  for (const v of values) assert.ok(!t.includes(lc(v)), `${what} carries ${v.length > 40 ? `${v.slice(0, 12)}...` : v}, a header field the reader does not record`);
}

test('apply() copies no header field but those it records: not forge= (a path under the home folder), files=, env=, token= or head=', async () => {
  const w = world('src-wrap');
  const head = commit(); // HEAD after the seal: a tracker commit may follow source_commit
  const state = stateFor(w);
  const values = unrecorded(w, [head]);
  assertNoneIn(JSON.stringify(state), values, 'control: the pin and tracker given'); // so only a copy can put them there
  const r = await attempt(w, { state, log: { head } });
  assertRecorded(r, w, 'a header whose forge= lies under the home folder');
  assertNoneIn(JSON.stringify(r.result.pin), values, 'the pin returned');
  assertNoneIn(JSON.stringify(r.result.tracker), values, 'the tracker returned');
});

test('the log folder is walked under rule F: through a link from an accepted folder, or a `..` after a link as the kernel takes it, it is accepted; under a group-writable folder, or through a link kept in one, refused', async () => {
  const folder = (p, m = 0o700) => { mkdirSync(p); chmodSync(p, m); return p; };
  const accepted = [
    ['PC_STEP_LOG_DIR a link, in an accepted folder, to the log folder', (base) => {
      const physical = folder(join(base, 'real'));
      symlinkSync(physical, join(base, 'link'));
      return { physical, given: join(base, 'link') };
    }],
    ['PC_STEP_LOG_DIR <link>/../logs, the link to deep/inner: the folder is deep/logs, never the base\'s own logs (mode 755)', (base) => {
      const deep = folder(join(base, 'deep'));
      folder(join(deep, 'inner'));
      const physical = folder(join(deep, 'logs'));
      folder(join(base, 'logs'), 0o755); // where a lexical reading of the `..` would land
      symlinkSync(join(deep, 'inner'), join(base, 'lnk'));
      return { physical, given: `${join(base, 'lnk')}/../logs` };
    }],
  ];
  for (const [what, where] of accepted) {
    const w = world('src-wrap');
    assertRecorded(await attempt(w, { where }), w, what);
  }
  const refused = [
    ['the log folder under a group-writable folder', (base) => {
      const open = folder(join(base, 'open'), 0o775);
      const physical = folder(join(open, 'logs'));
      return { physical, given: physical };
    }],
    ['PC_STEP_LOG_DIR a link kept in a folder others may write', (base) => {
      const physical = folder(join(base, 'real'));
      const open = folder(join(base, 'open'), 0o777);
      symlinkSync(physical, join(open, 'logs'));
      return { physical, given: join(open, 'logs') };
    }],
  ];
  for (const [what, where] of refused) assertRefused(await attempt(world('src-wrap'), { where }), /writable/i, what);
});

// ---------------------------------------------------------------------- the command line, in a copy of this tree

const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid'];
function git(cwd, ...args) {
  const r = spawnSync('git', [...GIT, ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function chmodDirs(d) {
  chmodSync(d, 0o755);
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    const s = lstatSync(p);
    if (s.isDirectory()) chmodDirs(p); else if (s.isFile()) chmodSync(p, 0o644);
  }
}
/** A git copy of the parts of this tree the scripts read (scripts are copied, never linked: a linked script resolves to
 *  this worktree and would write here), origin set to the public repository, folders 755 whatever the umask. */
function treeCopy({ pin = false } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'r2b1-tree-'));
  const only = (src) => lstatSync(src).isDirectory() || /\.(mjs|json)$/.test(src);
  cpSync(join(RACINE, 'examples', 'corridor-fx'), join(d, 'examples', 'corridor-fx'), { recursive: true, filter: only });
  cpSync(join(RACINE, 'scripts'), join(d, 'scripts'), { recursive: true, filter: only });
  cpSync(join(RACINE, 'deployments'), join(d, 'deployments'), { recursive: true, filter: only });
  mkdirSync(join(d, 'test-layerzero', 'deployments-leg'), { recursive: true });
  copyFileSync(TRACKER_FIXTURE, join(d, TRACKER_REL)); // the frozen tracker, never the live one
  copyFileSync(join(RACINE, 'package.json'), join(d, 'package.json'));
  writeFileSync(join(d, '.gitignore'), 'node_modules\n');
  if (pin) writeFileSync(join(d, PIN_REL), JSON.stringify(pin, null, 2) + '\n');
  chmodDirs(d);
  symlinkSync(join(RACINE, 'node_modules'), join(d, 'node_modules'));
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'remote', 'add', 'origin', 'https://github.com/Aiko-Academy/programmable-compliance.git');
  git(d, 'add', '.gitignore', 'package.json', 'examples', 'scripts', 'deployments', 'test-layerzero');
  git(d, 'commit', '-q', '-m', 'fixture');
  return d;
}
function childEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^PC_RPC_|^PC_STEP_LOG_DIR$/.test(k)) delete env[k];
  return { ...env, ...extra };
}
const cli = (tree, args, env) => spawnSync(process.execPath, [join(tree, 'examples', 'corridor-fx', 'update-tracker-set.mjs'), ...args],
  { cwd: tree, encoding: 'utf8', env: childEnv(env) });
const REFUSED = /^update-tracker-set: refused: \S/m;

test('command line: pin without --execute writes nothing; with --execute it writes the pin and leaves the tracker', () => {
  const tree = treeCopy();
  try {
    const pinPath = join(tree, PIN_REL), trackerBytes = readFileSync(join(tree, TRACKER_REL));
    const dry = cli(tree, ['pin']);
    assert.equal(dry.status, 0, `pin (dry): ${dry.stderr}`);
    assert.ok(!existsSync(pinPath), 'without --execute, no pin file');
    const wet = cli(tree, ['pin', '--execute']);
    assert.equal(wet.status, 0, `pin --execute: ${wet.stderr}`);
    const p = JSON.parse(readFileSync(pinPath, 'utf8'));
    assert.equal(p.generation, 'neutral-tag');
    assert.equal(p.source_commit, null);
    eqAddr(p.predecessor[ARBITRUM].COMPOSER_ARBITRUM_FX, REPLACED[ARBITRUM].COMPOSER_ARBITRUM_FX);
    assert.deepEqual(readFileSync(join(tree, TRACKER_REL)), trackerBytes, 'pin leaves the tracker as it was');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('command line: pin twice is refused, exit 2, one refusal line, the pin file as it was', () => {
  const tree = treeCopy();
  try {
    const first = cli(tree, ['pin', '--execute']);
    assert.equal(first.status, 0, `first pin: ${first.stderr}`);
    const bytes = readFileSync(join(tree, PIN_REL));
    const second = cli(tree, ['pin', '--execute']);
    assert.equal(second.status, 2, `second pin exits 2: ${second.stderr}`);
    assert.match(second.stderr, REFUSED);
    assert.deepEqual(readFileSync(join(tree, PIN_REL)), bytes, 'nothing written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('command line: an option outside the usage is refused and nothing is written', () => {
  const tree = treeCopy();
  try {
    const r = cli(tree, ['pin', '--exectue']);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, REFUSED);
    assert.ok(r.stderr.includes('--exectue'), 'the refusal names the option');
    assert.ok(!existsSync(join(tree, PIN_REL)));
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('command line: seal-source --execute records HEAD as source_commit once; a second seal is refused', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const head = git(tree, 'rev-parse', 'HEAD');
    const r = cli(tree, ['seal-source', '--execute']);
    assert.equal(r.status, 0, `seal-source: ${r.stderr}`);
    const p = JSON.parse(readFileSync(join(tree, PIN_REL), 'utf8'));
    assert.equal(p.source_commit, head, 'source_commit is the HEAD of the tree');
    const expected = pinFixture();
    expected.source_commit = head;
    assert.deepEqual(p, expected, 'only source_commit moves');
    const bytes = readFileSync(join(tree, PIN_REL));
    const again = cli(tree, ['seal-source', '--execute']);
    assert.equal(again.status, 2, `second seal exits 2: ${again.stderr}`);
    assert.match(again.stderr, REFUSED);
    assert.deepEqual(readFileSync(join(tree, PIN_REL)), bytes, 'nothing written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('command line: seal-source without a pin file is refused and creates none', () => {
  const tree = treeCopy();
  try {
    const r = cli(tree, ['seal-source', '--execute']);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, REFUSED);
    assert.ok(!existsSync(join(tree, PIN_REL)));
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('command line: a step log is refused when PC_STEP_LOG_DIR is unset, and nothing is written', async () => {
  const pin = pinFixture();
  pin.source_commit = commit();
  const tree = treeCopy({ pin });
  const logDir = privateDir();
  const w = world('src-wrap');
  const s1 = await rpcStub(SEPOLIA, w.chain), s2 = await rpcStub(ARBITRUM, {});
  try {
    const log = writeLog(logDir, logName('src-wrap', SEPOLIA), logText(w));
    const before = { t: readFileSync(join(tree, TRACKER_REL)), p: readFileSync(join(tree, PIN_REL)) };
    const r = cli(tree, ['src-wrap', log, '--execute'], { [`PC_RPC_${SEPOLIA}`]: s1.url, [`PC_RPC_${ARBITRUM}`]: s2.url });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, REFUSED);
    assert.match(r.stderr, /PC_STEP_LOG_DIR/);
    assert.deepEqual(readFileSync(join(tree, TRACKER_REL)), before.t, 'tracker unchanged');
    assert.deepEqual(readFileSync(join(tree, PIN_REL)), before.p, 'pin unchanged');
  } finally {
    await Promise.all([s1, s2].map(stop));
    rmSync(logDir, { recursive: true, force: true });
    rmSync(tree, { recursive: true, force: true });
  }
});

// --broadcast <file> (lead's ruling 1): dest-wrap-sgd and dest-wrap-eur both write
// broadcast/RedeployDest.s.sol/421614/wrapper-latest.json, so once dest-wrap-eur has run, dest-wrap-sgd's leads are only
// in forge's timestamped copy wrapper-<timestamp>.json. The option names that file; its leads are confirmed on chain
// like the default file's.

/** The command line, run without blocking this process, so that the stub chain the child reads keeps answering. */
function cliRun(tree, args, env) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [join(tree, 'examples', 'corridor-fx', 'update-tracker-set.mjs'), ...args],
      { cwd: tree, env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => ok({ status, stdout, stderr }));
  });
}

/** The next step's broadcast (dest-wrap-eur, the signer's CREATE at N + 1), added to the chain; returns forge's file of it. */
function nextWrapper(w) {
  const N2 = w.N + 1, H2 = hash(), NEW2 = getCreateAddress({ from: w.S, nonce: N2 });
  w.chain.nonce = N2 + 1;
  w.chain.block = w.block + 4;
  w.chain.code[lc(NEW2)] = RUNTIME;
  w.chain.calls[lc(NEW2)] = { [sel('owner()')]: w.S, [sel('underlying()')]: REUSED[ARBITRUM].EURX_ARBITRUM };
  w.chain.txs[lc(H2)] = txOf({ hash: H2, from: w.S, nonce: N2, chainId: ARBITRUM, block: w.block + 3 });
  w.chain.receipts[lc(H2)] = receiptOf({ hash: H2, from: w.S, contractAddress: NEW2, block: w.block + 3 });
  const file = structuredClone(w.broadcast);
  file.transactions[0].hash = H2;
  file.transactions[0].contractAddress = NEW2;
  file.transactions[0].transaction.nonce = hex(N2);
  file.receipts = [receiptOf({ hash: H2, from: w.S, contractAddress: NEW2, block: w.block + 3 })];
  file.timestamp = w.broadcast.timestamp + 600;
  return { H2, NEW2, file };
}

/** A tree sealed for dest-wrap-sgd, its log written, forge's two files in place, the stub chain up. */
async function wrapperSgdRun() {
  const w = world('dest-wrap-sgd');
  const next = nextWrapper(w);
  const { pin } = stateFor(w);
  const tree = treeCopy({ pin });
  const logDir = privateDir();
  const s1 = await rpcStub(SEPOLIA, {}), s2 = await rpcStub(ARBITRUM, w.chain);
  const folder = join(tree, 'broadcast', 'RedeployDest.s.sol', String(ARBITRUM));
  mkdirSync(folder, { recursive: true });
  const own = join(folder, `wrapper-${w.broadcast.timestamp}.json`);
  const nextOwn = join(folder, `wrapper-${next.file.timestamp}.json`);
  writeFileSync(own, JSON.stringify(w.broadcast, null, 2) + '\n');
  writeFileSync(nextOwn, JSON.stringify(next.file, null, 2) + '\n');
  writeFileSync(join(folder, 'wrapper-latest.json'), JSON.stringify(next.file, null, 2) + '\n');
  const log = writeLog(logDir, logName(w.step, ARBITRUM), logText(w));
  const env = { PC_STEP_LOG_DIR: logDir, [`PC_RPC_${SEPOLIA}`]: s1.url, [`PC_RPC_${ARBITRUM}`]: s2.url };
  const bytes = () => ({ t: readFileSync(join(tree, TRACKER_REL)), p: readFileSync(join(tree, PIN_REL)) });
  const done = async () => {
    await Promise.all([s1, s2].map(stop));
    rmSync(logDir, { recursive: true, force: true });
    rmSync(tree, { recursive: true, force: true });
  };
  return { w, next, tree, log, env, own, nextOwn, bytes, done };
}

test('command line --broadcast <file>: the named file\'s leads are recorded; without it the default file, holding the next step\'s leads, is refused and nothing is written', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const plain = await cliRun(x.tree, [x.w.step, x.log, '--execute'], x.env);
    assert.equal(plain.status, 2, `without --broadcast, exit 2 (stdout: ${plain.stdout.slice(0, 200)}; stderr: ${plain.stderr})`);
    assert.match(plain.stderr, REFUSED);
    assert.match(plain.stderr, /nonce/i, 'the refusal says the default file\'s lead lies outside the log\'s nonce range');
    assert.deepEqual(x.bytes(), before, 'refused: tracker and pin as they were');

    const named = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], x.env);
    assert.equal(named.status, 0, `with --broadcast <file>, exit 0 (stderr: ${named.stderr})`);
    const t = JSON.parse(readFileSync(join(x.tree, TRACKER_REL), 'utf8'));
    const p = JSON.parse(readFileSync(join(x.tree, PIN_REL), 'utf8'));
    eqAddr(p.successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'the successor in the pin');
    eqAddr(t.destination.contracts.wSGDX_delivery_PolicyWrapper, x.w.NEW, 'the successor in the tracker');
    const g = t.generations.at(-1);
    assert.equal(g.step, 'dest-wrap-sgd');
    const txs = lc(JSON.stringify(g.txs));
    assert.ok(txs.includes(lc(x.w.H)), 'the named file\'s lead, confirmed on chain, is recorded');
    assert.ok(!txs.includes(lc(x.next.H2)), 'the default file\'s lead is not');
    assertNothingLost(JSON.parse(before.t.toString('utf8')), t, 'tracker');
    assertNothingLost(JSON.parse(before.p.toString('utf8')), p, 'pin');
  } finally { await x.done(); }
});

test('command line --broadcast <file>: a named file holding another step\'s leads is confirmed on chain and refused, nothing written', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const r = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.nextOwn, '--execute'], x.env);
    assert.equal(r.status, 2, `exit 2 (stdout: ${r.stdout.slice(0, 200)}; stderr: ${r.stderr})`);
    assert.match(r.stderr, REFUSED);
    assert.match(r.stderr, /nonce/i, 'the refusal names the nonce range');
    assert.deepEqual(x.bytes(), before, 'tracker and pin as they were');
  } finally { await x.done(); }
});

test('command line --broadcast: without its file, naming a file that is absent, or on pin, is refused and nothing is written', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const cases = [
      ['no file after the option', [x.w.step, x.log, '--execute', '--broadcast']],
      ['a file that is absent', [x.w.step, x.log, '--broadcast', join(dirname(x.own), 'wrapper-0.json'), '--execute']],
      ['the option on pin', ['pin', '--broadcast', x.own, '--execute']],
    ];
    for (const [what, args] of cases) {
      const r = await cliRun(x.tree, args, x.env);
      assert.equal(r.status, 2, `${what}: exit 2 (stderr: ${r.stderr})`);
      assert.match(r.stderr, REFUSED, what);
      assert.match(r.stderr, /broadcast/i, `${what}: the refusal is about the option or its file`);
      assert.deepEqual(x.bytes(), before, `${what}: tracker and pin as they were`);
    }
  } finally { await x.done(); }
});

test('command line: the tracker and the pin written from run-step\'s log carry the successor, and not forge= (a path under the home folder), files=, env= or token=', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const values = unrecorded(x.w);
    assertNoneIn(`${before.t}${before.p}`, values, 'control: the tracker and pin before the run');
    const r = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], x.env);
    assert.equal(r.status, 0, `exit 0 (stderr: ${r.stderr})`);
    const after = x.bytes();
    const [t, p] = [after.t.toString('utf8'), after.p.toString('utf8')];
    eqAddr(JSON.parse(p).successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'the pin written carries the successor');
    eqAddr(JSON.parse(t).destination.contracts.wSGDX_delivery_PolicyWrapper, x.w.NEW, 'the tracker written carries the successor');
    assertNoneIn(t, values, 'the tracker written');
    assertNoneIn(p, values, 'the pin written');
  } finally { await x.done(); }
});

// ---------------------------------------------------------------------------------------------- corridor-env --redeploy

const envCli = (tree, args) => spawnSync(process.execPath, [join(tree, 'examples', 'corridor-fx', 'corridor-env.mjs'), ...args],
  { cwd: tree, encoding: 'utf8', env: childEnv() });
const exportsOf = (out) => out.split('\n').filter((l) => l.startsWith('export ')).map((l) => {
  const [k, ...v] = l.slice('export '.length).split('=');
  return [k, v.join('=')];
});

test('corridor-env --redeploy refuses when the pin file is absent, and exports nothing', () => {
  const tree = treeCopy();
  try {
    const r = envCli(tree, ['--redeploy']);
    assert.equal(r.status, 2, `exit 2 (stdout: ${r.stdout.slice(0, 120)})`);
    assert.deepEqual(exportsOf(r.stdout), [], 'no export line');
    assert.match(r.stderr, /redeploy-neutral-tag\.json/, 'the refusal names the pin file');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('corridor-env --redeploy exports MODEL_<NAME> for every predecessor and NEW_<NAME> for each recorded successor', () => {
  const pin = pinFixture();
  const fresh = addr();
  pin.successor[SEPOLIA].WRAP_SRC = fresh;
  const tree = treeCopy({ pin });
  try {
    const r = envCli(tree, ['--redeploy']);
    assert.equal(r.status, 0, r.stderr);
    const ex = exportsOf(r.stdout);
    const names = ex.map(([k]) => k);
    assert.equal(new Set(names).size, names.length, 'each variable is exported once');
    const got = Object.fromEntries(ex);
    for (const c of [SEPOLIA, ARBITRUM]) {
      for (const [n, a] of Object.entries(pin.predecessor[c])) eqAddr(got[`MODEL_${n}`], a, `MODEL_${n}`);
      for (const n of Object.keys(pin.successor[c])) {
        if (n === 'WRAP_SRC' && c === SEPOLIA) continue;
        assert.ok(!/^0x[0-9a-fA-F]{40}$/.test(got[`NEW_${n}`] || ''), `NEW_${n}: no address while the successor is null`);
      }
    }
    eqAddr(got.NEW_WRAP_SRC, fresh, 'NEW_WRAP_SRC is the recorded successor');
    const plain = envCli(tree, []);
    assert.equal(plain.status, 0, plain.stderr);
    const p = Object.fromEntries(exportsOf(plain.stdout));
    assert.ok(!Object.keys(p).some((k) => /^(MODEL|NEW)_/.test(k)), 'without --redeploy, no MODEL_ or NEW_ variable');
    eqAddr(p.WRAP_SRC, REPLACED[SEPOLIA].WRAP_SRC, 'without --redeploy, the tracker exports are as before');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('corridor-env --redeploy refuses a name pinned on both chains, and exports nothing', () => {
  const pin = pinFixture();
  pin.predecessor[ARBITRUM].MANAGER_SRC = pin.predecessor[ARBITRUM].MANAGER_DST;
  delete pin.predecessor[ARBITRUM].MANAGER_DST;
  const tree = treeCopy({ pin });
  try {
    const r = envCli(tree, ['--redeploy']);
    assert.equal(r.status, 2, `exit 2 (stdout: ${r.stdout.slice(0, 120)})`);
    assert.deepEqual(exportsOf(r.stdout), [], 'no export line');
    assert.match(r.stderr, /MANAGER_SRC/, 'the refusal names the name');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('corridor-env --redeploy refuses a pinned value that is not an address, names the variable, and exports nothing', () => {
  // What it prints is eval'd by a shell: a value that is not an address must never reach an export line.
  const cases = [
    ['a predecessor written as text', (p) => { p.predecessor[SEPOLIA].SEAL_SRC = 'to be read on chain'; }, 'MODEL_SEAL_SRC'],
    ['a successor one hex digit short', (p) => { p.successor[ARBITRUM].WRAP_SGD = addr().slice(0, 41); }, 'NEW_WRAP_SGD'],
  ];
  for (const [what, edit, variable] of cases) {
    const pin = pinFixture();
    edit(pin);
    const tree = treeCopy({ pin });
    try {
      const r = envCli(tree, ['--redeploy']);
      assert.equal(r.status, 2, `${what}: exit 2 (stdout: ${r.stdout.slice(0, 120)})`);
      assert.deepEqual(exportsOf(r.stdout), [], `${what}: no export line`);
      assert.match(r.stderr, new RegExp(`\\b${variable}\\b`), `${what}: the refusal names ${variable}`);
    } finally { rmSync(tree, { recursive: true, force: true }); }
  }
});

test('corridor-env refuses an unknown flag (the plan\'s old --reprise among them), names it, and exports nothing', () => {
  // A caller following the plan's old wording would otherwise get the tracker's exports and exit 0, without a MODEL_ or
  // NEW_ variable, and eval "$(...)" would run on with the wrong set. The flag is refused wherever it stands, after
  // --extra included.
  const forms = [
    ['--reprise'], ['--reprise', '--redeploy'], ['--redeploy', '--reprise'],
    ['--extra', `RETURN_RECEIVER=${addr()}`, '--reprise'], ['--redeploy', '--no-such-flag'],
  ];
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const args of forms) {
      const flag = args.find((a) => a.startsWith('--') && a !== '--redeploy' && a !== '--extra');
      const r = envCli(tree, args);
      assert.equal(r.status, 2, `${args.join(' ')}: exit 2 (stdout: ${r.stdout.slice(0, 120)})`);
      assert.deepEqual(exportsOf(r.stdout), [], `${args.join(' ')}: no export line`);
      assert.match(r.stderr, new RegExp(`${flag}(?![a-z-])`), `${args.join(' ')}: the refusal names ${flag}`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// Before --extra, only --redeploy and --extra are accepted: any other argument is refused, exit 2, nothing printed. A
// word that is not a flag would otherwise be ignored, and eval "$(...)" would run on with the tracker's set: the flag
// typed without its dashes, or with the dash a text editor or a smart-dash substitution puts for "--" (built here from
// its code point, never typed), a NAME=value pair given without --extra, an empty argument (a quoted variable left
// unset).
const EN_DASH = String.fromCodePoint(0x2013);
const EM_DASH = String.fromCodePoint(0x2014);
// R2b-2g, lead's ruling R3: an argument withheld because it holds a character outside ASCII (the dash a text editor or a
// copied text puts for "-") is refused saying so, never echoed; any other withheld argument says which shape it misses.
// Entries below carrying one of these reasons were named whole before R2b-2g; the rule now withholds them.
const NON_ASCII_REASON = /holds a character outside ASCII letters, digits and punctuation/;
const PAIR_SHAPE_REASON = /an argument whose part before "=" is not name-shaped/;
/** An argument the rule withholds: exit 2, nothing on stdout, no window of 12 of its characters on stderr (the whole
 *  argument when it is shorter), "withheld" and the reason said. */
function assertArgumentWithheld(r, args, arg, reason) {
  const veiled = (s) => s.replace(/[0-9a-fA-F]{16,}/g, (m) => `<${m.length} hex digits>`);
  const shownArgs = JSON.stringify(args.map(veiled));
  assert.equal(r.status, 2, `${shownArgs}: exit 2 (stdout: ${veiled(r.stdout).slice(0, 160)})`);
  assert.equal(r.stdout, '', `${shownArgs}: nothing printed on stdout`);
  assert.match(r.stderr, /refused/, `${shownArgs}: a refusal on stderr`);
  const windows = arg.length < 12 ? [arg] : Array.from({ length: arg.length - 11 }, (_, i) => arg.slice(i, i + 12));
  const seen = windows.filter((w) => r.stderr.includes(w));
  assert.equal(seen.length, 0, `${shownArgs}: stderr shows ${seen.length} part(s) of the argument: ${veiled(r.stderr)}`);
  assert.match(r.stderr, /withheld/i, `${shownArgs}: the refusal says the argument is withheld (stderr: ${veiled(r.stderr)})`);
  assert.match(r.stderr, reason, `${shownArgs}: the refusal gives the reason ${reason} (stderr: ${veiled(r.stderr)})`);
}
const NOT_A_FLAG = [
  ['a positional word (the flag without its dashes)', () => ['redeploy']],
  ['the flag typed with an en dash (U+2013)', () => [`${EN_DASH}redeploy`], NON_ASCII_REASON],
  ['the flag typed with an em dash (U+2014)', () => [`${EM_DASH}redeploy`], NON_ASCII_REASON],
  ['an en-dash flag before --extra', () => [`${EN_DASH}redeploy`, '--extra', `RETURN_RECEIVER=${addr()}`], NON_ASCII_REASON],
  ['a positional word after --redeploy, before --extra', () => ['--redeploy', 'now', '--extra', `RETURN_RECEIVER=${addr()}`]],
  ['a NAME=value pair without --extra before it', () => [`RETURN_RECEIVER=${addr()}`]],
  ['an empty argument', () => ['']],
];
for (const [what, argsOf, withheld] of NOT_A_FLAG) {
  test(`corridor-env refuses, before --extra, an argument that is not a known flag (exit 2, nothing printed): ${what}`, () => {
    const tree = treeCopy({ pin: pinFixture() });
    try {
      const args = argsOf();
      const r = envCli(tree, args);
      assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stdout: ${r.stdout.slice(0, 120)})`);
      assert.equal(r.stdout, '', `${JSON.stringify(args)}: nothing printed on stdout`);
      assert.match(r.stderr, /refused/, `${JSON.stringify(args)}: a refusal on stderr`);
      const bad = args.find((a) => a !== '--redeploy' && a !== '--extra');
      if (withheld) assertArgumentWithheld(r, args, bad, withheld);
      else if (bad) assert.ok(r.stderr.includes(bad), `${JSON.stringify(args)}: the refusal names ${JSON.stringify(bad)}`);
    } finally { rmSync(tree, { recursive: true, force: true }); }
  });
}

test('control: corridor-env still accepts --redeploy alone and NAME=value pairs after --extra, and prints their exports', () => {
  const pin = pinFixture();
  const tree = treeCopy({ pin });
  try {
    const a = addr();
    const b = addr();
    const r = envCli(tree, ['--redeploy', '--extra', `EXTRA_ONE=${a}`, `EXTRA_TWO=${b}`]);
    assert.equal(r.status, 0, r.stderr);
    const got = Object.fromEntries(exportsOf(r.stdout));
    eqAddr(got.EXTRA_ONE, a, 'the first pair after --extra');
    eqAddr(got.EXTRA_TWO, b, 'the second pair after --extra');
    eqAddr(got.MODEL_WRAP_SRC, pin.predecessor[SEPOLIA].WRAP_SRC, '--redeploy exports MODEL_WRAP_SRC');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('corridor-env: the known flags still run (--extra NAME=value adds a variable, alone or before --redeploy)', () => {
  const pin = pinFixture();
  const tree = treeCopy({ pin });
  try {
    const a = addr();
    const plain = envCli(tree, ['--extra', `RETURN_RECEIVER=${a}`]);
    assert.equal(plain.status, 0, plain.stderr);
    eqAddr(Object.fromEntries(exportsOf(plain.stdout)).RETURN_RECEIVER, a, '--extra replaces RETURN_RECEIVER');
    const both = envCli(tree, ['--extra', `EXTRA_ONE=${a}`, '--redeploy']);
    assert.equal(both.status, 0, both.stderr);
    const got = Object.fromEntries(exportsOf(both.stdout));
    eqAddr(got.EXTRA_ONE, a, '--extra adds EXTRA_ONE beside --redeploy');
    eqAddr(got.MODEL_WRAP_SRC, pin.predecessor[SEPOLIA].WRAP_SRC, '--redeploy still exports MODEL_WRAP_SRC');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// R2b-2d: after --extra, every argument is NAME=value, NAME matching [A-Z][A-Z0-9_]* and the value not empty; --redeploy
// stays accepted there, as before. Anything else is refused, exit 2, nothing printed, stderr naming the argument: dropped,
// a bare word or "NAME=" would leave a tracker variable unexported without a word (eval "$(...)" then keeps whatever the
// shell held), and a name that is not a variable name would reach an export line. The en and em dash are built from
// their code points (EN_DASH, EM_DASH above), never typed.
const AFTER_EXTRA = [
  ['a flag typed with an en dash (U+2013)', () => [`${EN_DASH}redeploy`], NON_ASCII_REASON],
  ['a flag typed with an em dash (U+2014), after a pair', (a) => [`EXTRA_ONE=${a}`, `${EM_DASH}redeploy`], NON_ASCII_REASON],
  ['a bare word (a name without "=", if dropped, the tracker\'s RETURN_RECEIVER would go unexported)', () => ['RETURN_RECEIVER']],
  ['NAME= (an empty value, if dropped, the tracker\'s RETURN_RECEIVER would go unexported)', () => ['RETURN_RECEIVER=']],
  ['=value (no name)', (a) => [`=${a}`]],
  ['a lower-case name', (a) => [`return_receiver=${a}`]],
  ['a mixed-case name', (a) => [`Return_Receiver=${a}`]],
  ['a name that starts with a digit', (a) => [`1RETURN_RECEIVER=${a}`], PAIR_SHAPE_REASON],
  ['a name with a hyphen', (a) => [`RETURN-RECEIVER=${a}`]],
  ['a name with a space', (a) => [`RETURN RECEIVER=${a}`], PAIR_SHAPE_REASON],
  ['an empty argument (a quoted variable left unset)', () => ['']],
  ['a bare word after a good pair', (a) => [`EXTRA_ONE=${a}`, 'EXTRA_TWO']],
  ['a flag typed after --extra (two dashes)', (a) => [`EXTRA_ONE=${a}`, '--bogus']],
  ['a flag typed after --extra (one dash)', (a) => [`EXTRA_ONE=${a}`, '-x']],
];
for (const [what, tailOf, withheld] of AFTER_EXTRA) {
  for (const head of [['--extra'], ['--redeploy', '--extra']]) {
    test(`corridor-env refuses, after --extra, what is not NAME=value (exit 2, nothing printed, the argument ${withheld ? 'withheld' : 'named'}): ${what}${head.length > 1 ? ', with --redeploy' : ''}`, () => {
      const tree = treeCopy({ pin: pinFixture() });
      try {
        const tail = tailOf(addr());
        const bad = tail.at(-1);
        const args = [...head, ...tail];
        const r = envCli(tree, args);
        assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
        assert.equal(r.stdout, '', `${JSON.stringify(args)}: nothing printed on stdout`);
        assert.match(r.stderr, /refused/, `${JSON.stringify(args)}: a refusal on stderr`);
        if (withheld) assertArgumentWithheld(r, args, bad, withheld);
        else if (bad) assert.ok(r.stderr.includes(bad), `${JSON.stringify(args)}: the refusal names ${JSON.stringify(bad)} (stderr: ${r.stderr})`);
      } finally { rmSync(tree, { recursive: true, force: true }); }
    });
  }
}

test('corridor-env refuses --extra with nothing after it (exit 2, nothing printed, --extra named)', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const args of [['--extra'], ['--redeploy', '--extra']]) {
      const r = envCli(tree, args);
      assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
      assert.equal(r.stdout, '', `${JSON.stringify(args)}: nothing printed on stdout`);
      assert.match(r.stderr, /refused/, `${JSON.stringify(args)}: a refusal on stderr`);
      assert.match(r.stderr, /--extra/, `${JSON.stringify(args)}: the refusal names --extra`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('control: after --extra, names of one letter, with digits and underscores are exported, and --redeploy after the pairs is still accepted', () => {
  const pin = pinFixture();
  const tree = treeCopy({ pin });
  try {
    const [a, b, c] = [addr(), addr(), addr()];
    const r = envCli(tree, ['--extra', `A=${a}`, `EXTRA_2=${b}`, `Z_9_=${c}`, '--redeploy']);
    assert.equal(r.status, 0, r.stderr);
    const got = Object.fromEntries(exportsOf(r.stdout));
    eqAddr(got.A, a, 'A');
    eqAddr(got.EXTRA_2, b, 'EXTRA_2');
    eqAddr(got.Z_9_, c, 'Z_9_');
    eqAddr(got.MODEL_WRAP_SRC, pin.predecessor[SEPOLIA].WRAP_SRC, '--redeploy after the pairs still exports MODEL_WRAP_SRC');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// R2b-2d, lead's rulings after the red step: one --extra only, and a pair after it.
test('corridor-env refuses a second --extra (exit 2, nothing printed, --extra named)', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const head of [['--extra'], ['--redeploy', '--extra']]) {
      const args = [...head, `EXTRA_ONE=${addr()}`, '--extra', `EXTRA_TWO=${addr()}`];
      const r = envCli(tree, args);
      assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
      assert.equal(r.stdout, '', `${JSON.stringify(args)}: nothing printed on stdout`);
      assert.match(r.stderr, /refused/, `${JSON.stringify(args)}: a refusal on stderr`);
      assert.match(r.stderr, /--extra/, `${JSON.stringify(args)}: the refusal names --extra`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('corridor-env refuses "--extra --redeploy" with no pair, as --extra with nothing after it (exit 2, nothing printed)', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const args = ['--extra', '--redeploy'];
    const r = envCli(tree, args);
    assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
    assert.equal(r.stdout, '', `${JSON.stringify(args)}: nothing printed on stdout`);
    assert.match(r.stderr, /refused/, `${JSON.stringify(args)}: a refusal on stderr`);
    assert.match(r.stderr, /--extra/, `${JSON.stringify(args)}: the refusal names --extra`);
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// R2b-2d item 5 (lead's ruling): what corridor-env prints goes to eval "$(...)", so every value it prints is an address,
// "0x" and 40 hex digits in any case. After --extra, a value that is not one is refused, exit 2, nothing on stdout,
// stderr naming the variable; a tracker value that is not one is refused the same way. The payloads are only passed as
// arguments (spawnSync, no shell): nothing here runs them.
const NOT_AN_ADDRESS = [
  ['a command substitution $(...)', () => 'EXTRA_ONE', () => '$(echo injected)'],
  ['a backtick command', () => 'EXTRA_ONE', () => '`echo injected`'],
  ['an address followed by ";" and a command', () => 'RETURN_RECEIVER', (a) => `${a};echo injected`],
  ['an address followed by a space and a word', () => 'EXTRA_ONE', (a) => `${a} injected`],
  ['an address followed by a newline and a second export', () => 'EXTRA_ONE', (a) => `${a}\nexport PATH=/nowhere`],
  ['a decimal number', () => 'EXTRA_ONE', () => '12345'],
  ['an address one hex digit short (39)', () => 'EXTRA_ONE', (a) => a.slice(0, 41)],
  ['an address one hex digit long (41)', () => 'EXTRA_ONE', (a) => `${a}0`],
  ['an address without its 0x', () => 'EXTRA_ONE', (a) => a.slice(2)],
];
for (const [what, nameOf, valueOf] of NOT_AN_ADDRESS) {
  for (const head of [['--extra'], ['--redeploy', '--extra']]) {
    test(`corridor-env refuses, after --extra, a value that is not an address (exit 2, nothing printed, the variable named): ${what}${head.length > 1 ? ', with --redeploy' : ''}`, () => {
      const tree = treeCopy({ pin: pinFixture() });
      try {
        const name = nameOf();
        const args = [...head, `EXTRA_TWO=${addr()}`, `${name}=${valueOf(addr())}`];
        const r = envCli(tree, args);
        assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
        assert.equal(r.stdout, '', `${JSON.stringify(args)}: nothing printed on stdout`);
        assert.match(r.stderr, /refused/, `${JSON.stringify(args)}: a refusal on stderr`);
        assert.match(r.stderr, new RegExp(`\\b${name}\\b`), `${JSON.stringify(args)}: the refusal names ${name} (stderr: ${r.stderr})`);
      } finally { rmSync(tree, { recursive: true, force: true }); }
    });
  }
}

// A tracker value that is not an address. corridor-env reads the tracker beside it, at
// <its tree>/test-layerzero/deployments-leg/fx-corridor.json; treeCopy() lays the frozen fixture there in a temporary
// copy of the tree, and these tests overwrite that copy with an edited fixture: the script is run unedited, from the copy.
const TRACKER_NOT_AN_ADDRESS = [
  ['RETURN_RECEIVER written as a sentence around its address (the shape of a superseded entry)', 'RETURN_RECEIVER',
    (t) => { t.source.contracts.RETURN_RECEIVER = `${t.source.contracts.RETURN_RECEIVER} (bound to the current composer)`; }],
  ['PAYER carrying a command substitution', 'PAYER', (t) => { t.parties.adresses.payeur = '$(echo injected)'; }],
  ['LZ_ENDPOINT_V2 followed by a newline and a second export', 'LZ_ENDPOINT_V2', (t) => { t.lzEndpointV2 = `${t.lzEndpointV2}\nexport PATH=/nowhere`; }],
  ['COMPOSER_ARBITRUM_FX one hex digit short', 'COMPOSER_ARBITRUM_FX',
    (t) => { t.destination.contracts.COMPOSER_ARBITRUM_FX = t.destination.contracts.COMPOSER_ARBITRUM_FX.slice(0, 41); }],
  ['SWAP_ROUTER written as a JSON number', 'SWAP_ROUTER', (t) => { t.destination.uniswapV3Canonical.SwapRouter02 = 12345; }],
];
for (const [what, name, edit] of TRACKER_NOT_AN_ADDRESS) {
  test(`corridor-env refuses a tracker value that is not an address (exit 2, nothing printed, the variable named): ${what}`, () => {
    const tree = treeCopy({ pin: pinFixture() });
    try {
      const tracker = readTracker();
      edit(tracker);
      writeFileSync(join(tree, TRACKER_REL), JSON.stringify(tracker, null, 2) + '\n');
      for (const args of [[], ['--extra', `EXTRA_ONE=${addr()}`]]) {
        const r = envCli(tree, args);
        assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
        assert.equal(r.stdout, '', `${JSON.stringify(args)}: nothing printed on stdout`);
        assert.match(r.stderr, /refused/, `${JSON.stringify(args)}: a refusal on stderr`);
        assert.match(r.stderr, new RegExp(`\\b${name}\\b`), `${JSON.stringify(args)}: the refusal names ${name} (stderr: ${r.stderr})`);
      }
    } finally { rmSync(tree, { recursive: true, force: true }); }
  });
}

test('control: after --extra, an address in lower case, in mixed case (checksummed) and in upper-case hex digits is exported', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const [a, b, c] = [addr(), addr(), addr()];
    const given = { EXTRA_ONE: lc(a), EXTRA_TWO: b, EXTRA_THREE: `0x${c.slice(2).toUpperCase()}` };
    assert.notEqual(b, lc(b), 'fixture: the checksummed address carries upper-case letters');
    for (const head of [['--extra'], ['--redeploy', '--extra']]) {
      const r = envCli(tree, [...head, ...Object.entries(given).map(([k, v]) => `${k}=${v}`)]);
      assert.equal(r.status, 0, `${head.join(' ')}: ${r.stderr}`);
      const got = Object.fromEntries(exportsOf(r.stdout));
      for (const [k, v] of Object.entries(given)) eqAddr(got[k], v, `${head.join(' ')}: ${k}`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('control: the frozen tracker and the pin print only addresses, with or without --redeploy', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const args of [[], ['--redeploy']]) {
      const r = envCli(tree, args);
      assert.equal(r.status, 0, `${JSON.stringify(args)}: ${r.stderr}`);
      const lines = r.stdout.split('\n').filter(Boolean);
      assert.ok(lines.length > 0, `${JSON.stringify(args)}: something is exported`);
      for (const l of lines) assert.match(l, /^export [A-Z][A-Z0-9_]*=0x[0-9a-fA-F]{40}$/, `${JSON.stringify(args)}: a printed line that is not an address export`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// R2b-2e: a refusal never echoes a value that is neither empty nor an address (the reviews of R2b-2d: with
// `--extra "return_receiver=$PRIVATE_KEY"`, the shell expands the key and the refusal wrote it to stderr, and from there
// to a log). A malformed argument is named by the part before "=", or as "a bare argument" when it has no "="; its value
// is withheld. The same holds for a flag typed with a value, wherever it stands, and, before --extra, for a pair given
// without --extra (the same refusal family). The 64-hex values are drawn at run time, never written in this file, and
// the names are built from fragments; a failing assertion shows stderr with its hex runs masked.
const hexRun = (bytes) => randomBytes(bytes).toString('hex');
const KEY_NAME = ['deployer', 'key'].join('_');
const FORGE_FLAG = ['--private', 'key'].join('-');
/** Every run of 16 consecutive hex digits of the value (its 0x dropped), lower case: none may appear in stderr. */
const hexWindows = (value) => (lc(value).replace(/^0x/, '').match(/[0-9a-f]{16,}/g) ?? [])
  .flatMap((d) => Array.from({ length: d.length - 15 }, (_, i) => d.slice(i, i + 16)));
const masked = (s) => s.replace(/[0-9a-fA-F]{16,}/g, (m) => `<${m.length} hex digits>`);
function assertWithheld(r, args, value, name) {
  const shown = JSON.stringify(args.map(masked));
  assert.equal(r.status, 2, `${shown}: exit 2 (stdout: ${masked(r.stdout).slice(0, 160)})`);
  assert.equal(r.stdout, '', `${shown}: nothing printed on stdout`);
  assert.match(r.stderr, /refused/, `${shown}: a refusal on stderr`);
  const leaked = hexWindows(value).filter((w) => lc(r.stderr).includes(w));
  assert.equal(leaked.length, 0, `${shown}: stderr holds ${leaked.length} run(s) of 16 hex digits of the value: ${masked(r.stderr)}`);
  if (name instanceof RegExp) assert.match(r.stderr, name, `${shown}: the refusal says ${name} (stderr: ${masked(r.stderr)})`);
  else if (name) assert.ok(r.stderr.includes(name), `${shown}: the refusal names ${JSON.stringify(name)} (stderr: ${masked(r.stderr)})`);
}

// [what, the malformed argument and its value, what stderr names]. v is "0x" and 64 hex digits, drawn for each run.
// R2b-2k, ruling 1: a name of the mixed shape only (deployer_key, Deployer_Key, DEPLOYER-KEY) before a value that is not
// an address is withheld whole: those four entries no longer expect the name on stderr but the argument withheld whole.
const WITHHELD_AFTER_EXTRA = [
  ['a lower-case name holding a 64-hex value, withheld whole', (v) => [`${KEY_NAME}=${v}`, v], /withheld/i, true],
  ['a bare 0x and 64 hex digits', (v) => [v, v], /a bare argument/i],
  ['a flag with a 64-hex value (--flag=)', (v) => [`--flag=${v}`, v], '--flag'],
  ['forge\'s key flag typed by habit, with its value', (v) => [`${FORGE_FLAG}=${v}`, v], FORGE_FLAG],
  ['a mixed-case name holding upper-case hex digits, withheld whole', (v) => [`Deployer_Key=0x${v.slice(2).toUpperCase()}`, v], /withheld/i, true],
  ['a hyphenated name holding a 64-hex value, withheld whole', (v) => [`DEPLOYER-KEY=${v}`, v], /withheld/i, true],
  // R2b-2g, lead's ruling R3: the em-dash flag is withheld whole, its reason said (it was named before)
  ['an em-dash flag with a 64-hex value', (v) => [`${EM_DASH}signer=${v}`, v], NON_ASCII_REASON, true],
  ['a bare run of 64 hex digits without its 0x', (v) => [v.slice(2), v], /a bare argument/i],
  ['no name before "=" and a 64-hex value', (v) => [`=${v}`, v], null],
  ['a lower-case name holding 128 hex digits (a signature, oversized), withheld whole', () => { const w = `0x${hexRun(64)}`; return [`${KEY_NAME}=${w}`, w]; }, /withheld/i, true],
];
for (const [what, argOf, name, wholeWithheld] of WITHHELD_AFTER_EXTRA) {
  test(`corridor-env, after --extra, refuses ${what} without echoing the value (exit 2, nothing printed, no run of 16 hex digits of it on stderr)`, () => {
    const tree = treeCopy({ pin: pinFixture() });
    try {
      for (const head of [['--extra'], ['--redeploy', '--extra'], ['--extra', `EXTRA_ONE=${addr()}`]]) {
        const [arg, value] = argOf(`0x${hexRun(32)}`);
        const args = [...head, arg];
        const r = envCli(tree, args);
        assertWithheld(r, args, value, name);
        if (wholeWithheld) assertArgumentWithheld(r, args, arg, name);
      }
    } finally { rmSync(tree, { recursive: true, force: true }); }
  });
}

// The same refusal family before --extra: a flag typed with a value, a pair given without --extra, a bare argument.
// R2b-2k, ruling 1: the lower-case pair (a name of the mixed shape only) is withheld whole, its name never on stderr.
const WITHHELD_BEFORE_EXTRA = [
  ['a flag with a 64-hex value (--flag=), alone', (v) => [[`--flag=${v}`], v], '--flag'],
  ['forge\'s key flag with its value, before --redeploy', (v) => [[`${FORGE_FLAG}=${v}`, '--redeploy'], v], FORGE_FLAG],
  ['a pair with a variable name and a 64-hex value, without --extra', (v) => [[`DEPLOYER_KEY=${v}`], v], 'DEPLOYER_KEY'],
  ['a lower-case pair with a 64-hex value, without --extra, withheld whole', (v) => [[`${KEY_NAME}=${v}`], v], /withheld/i, KEY_NAME],
  ['a bare 0x and 64 hex digits between --redeploy and --extra', (v) => [['--redeploy', v, '--extra', `EXTRA_ONE=${addr()}`], v], null],
];
for (const [what, argsOf, name, notNamed] of WITHHELD_BEFORE_EXTRA) {
  test(`corridor-env, before --extra, refuses ${what} without echoing the value (exit 2, nothing printed, no run of 16 hex digits of it on stderr)`, () => {
    const tree = treeCopy({ pin: pinFixture() });
    try {
      const [args, value] = argsOf(`0x${hexRun(32)}`);
      const r = envCli(tree, args);
      assertWithheld(r, args, value, name);
      if (notNamed) assert.ok(!r.stderr.includes(notNamed), `${notNamed} is not named: the pair is withheld whole (stderr: ${masked(r.stderr)})`);
    } finally { rmSync(tree, { recursive: true, force: true }); }
  });
}

// A value that is not hex is withheld too: a key in another encoding, or a passphrase, is neither empty nor an address.
// R2b-2k, ruling 1: the name is of the mixed shape only, so the pair is withheld whole, its name no longer on stderr.
test('corridor-env, after --extra, refuses a lower-case name holding a value in base64 without echoing it, the pair withheld whole (exit 2, nothing printed)', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const head of [['--extra'], ['--redeploy', '--extra']]) {
      const value = randomBytes(33).toString('base64url');
      const args = [...head, `${KEY_NAME}=${value}`];
      const r = envCli(tree, args);
      assertWithheld(r, args, value, /withheld/i);
      assert.ok(!r.stderr.includes(KEY_NAME), `${JSON.stringify(head)}: ${KEY_NAME} is not named, the pair is withheld whole (stderr: ${r.stderr.split(value).join('<the value>')})`);
      assert.ok(!r.stderr.includes(value), `${JSON.stringify(head)}: the refusal echoes the value (stderr: ${r.stderr.split(value).join('<the value>')})`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('control: after --extra, a variable name holding a 64-hex value is refused, the variable named, the value withheld (as R2b-2d made it)', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const head of [['--extra'], ['--redeploy', '--extra']]) {
      const v = `0x${hexRun(32)}`;
      const args = [...head, `DEPLOYER_KEY=${v}`];
      assertWithheld(envCli(tree, args), args, v, /\bDEPLOYER_KEY\b/);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// R2b-2e: the usage line in the header. eval of an empty string returns 0, so `eval "$(node ...)"` runs on after a
// refusal with whatever the shell held (stale .env values included), and `set -e` does not stop it. The header shows
// the form that stops on a refusal, and no longer the other.
test('corridor-env\'s header shows the usage out=$(node examples/corridor-fx/corridor-env.mjs ...) && eval "$out", not eval "$(node ...)"', () => {
  const src = readFileSync(join(RACINE, 'examples', 'corridor-fx', 'corridor-env.mjs'), 'utf8').split('\n');
  const header = src.slice(0, src.findIndex((l) => !/^(#!|\/\/)/.test(l))).join('\n');
  assert.ok(header.length > 0, 'corridor-env.mjs opens with a comment header');
  assert.match(header, /out=\$\(node examples\/corridor-fx\/corridor-env\.mjs\b[^)\n]*\) && eval "\$out"/,
    `the header shows out=$(node examples/corridor-fx/corridor-env.mjs ...) && eval "$out"\n--- header\n${header}`);
  assert.ok(!header.includes('eval "$(node'), `the header still shows eval "$(node ...)", which runs on after a refusal\n--- header\n${header}`);
});

// ------------------------------------------------------------ R2b-12b: the log reader's form (R2b-1b's four minors)
// The contract (plan R2b-12, section 3, U2), in readRun:
// - a sim or check log is refused as one before its form is read;
// - every body line that starts with RUN-STEP, whatever follows (a tab included), is exactly this run's
//   `RUN-STEP exit=<n> token=<the header's token>`, or the log is refused;
// - header keys match [a-z][a-z0-9_]* and none repeats;
// - the footer is exactly exit=, nonce_after=, block_after= and token=;
// - STEPS is exported unchanged.
// Each refusal test opens with the accepted control (eachRefused, control()): the same step's log as run-step writes it
// is recorded, so a refusal is the form under test, never a reader that refuses every log. A test whose title opens
// with "control" passed before R2b-12b and pins what the reader already refused.

const NBSP = String.fromCodePoint(0xa0);
/** Log options: `line` inserted just before run-step's exit line, the body's last line. */
const beforeExit = (line, o = {}) => ({ ...o, edit: (lines) => [...lines.slice(0, -2), line, ...lines.slice(-2)] });
/** Log options: run-step's exit line replaced by `line`. */
const asExitLine = (line, o = {}) => ({ ...o, edit: (lines) => [...lines.slice(0, -2), line, lines.at(-1)] });
/** Log options: the header with `field` added before its token= field. */
const headerWith = (field, o = {}) => ({ ...o, edit: (lines) => [lines[0].replace(' token=', ` ${field} token=`), ...lines.slice(1)] });
/** Log options: the footer replaced by edit(footer). */
const footerAs = (edit, o = {}) => ({ ...o, edit: (lines) => [...lines.slice(0, -1), edit(lines.at(-1))] });
/** Log options: forge= holding a path with a space, as a run-step that did not encode it would write: a word without "=". */
const forgePathWithSpace = (o = {}) => ({ ...o, edit: (lines) => [lines[0].replace(/ forge=\S+/, ' forge=/Users/fixture user/.foundry/bin/forge'), ...lines.slice(1)] });
const BODY_LINE = [/RUN-STEP/, /between/i];

test('a body line that starts with RUN-STEP and a tab, or any other character than a space, is refused, nothing written (R2b-1b: RUN-STEP<TAB> passed the reader)', async () => {
  await eachRefused([
    ['RUN-STEP, a tab, then this run\'s exit= and token=, beside the exit line run-step wrote', (w) => beforeExit(`RUN-STEP\texit=0 token=${w.T}`), BODY_LINE],
    ['run-step\'s exit line itself written with a tab after RUN-STEP', (w) => asExitLine(`RUN-STEP\texit=0 token=${w.T}`), BODY_LINE],
    ['RUN-STEP and tabs between every field', (w) => beforeExit(`RUN-STEP\texit=0\ttoken=${w.T}`), BODY_LINE],
    ['RUN-STEP followed by a no-break space', (w) => beforeExit(`RUN-STEP${NBSP}exit=0 token=${w.T}`), BODY_LINE],
    ['RUN-STEP followed directly by its first field', (w) => beforeExit(`RUN-STEPexit=0 token=${w.T}`), BODY_LINE],
    ['RUN-STEP followed by a colon', () => beforeExit('RUN-STEP: forge finished'), BODY_LINE],
  ]);
});

test('an exit line that is not exactly RUN-STEP exit=<n> token=<this run\'s token> is refused, nothing written: exit= empty, exit= a word, token= before exit=', async () => {
  await eachRefused([
    ['exit= empty', (w) => asExitLine(`RUN-STEP exit= token=${w.T}`), BODY_LINE],
    ['exit= a word, not a number', (w) => asExitLine(`RUN-STEP exit=ok token=${w.T}`), BODY_LINE],
    ['token= before exit=', (w) => asExitLine(`RUN-STEP token=${w.T} exit=0`), BODY_LINE],
  ]);
});

test('control: any other RUN-STEP line between the header and the footer is refused, nothing written (R2b-1b\'s ruling, untested until now)', async () => {
  await eachRefused([
    ['RUN-STEP foo=bar', () => beforeExit('RUN-STEP foo=bar'), BODY_LINE],
    ['RUN-STEP alone', () => beforeExit('RUN-STEP'), BODY_LINE],
    ['a second footer of this run, before the exit line', (w) => beforeExit(`RUN-STEP exit=0 nonce_after=${w.N + 1} block_after=${w.block + 2} token=${w.T}`), BODY_LINE],
    ['the footer written twice at the end', { edit: (lines) => [...lines, lines.at(-1)] }, BODY_LINE],
    ['an exit line carrying another run\'s token', () => asExitLine(`RUN-STEP exit=0 token=${otherToken()}`), BODY_LINE],
    ['an exit line with a third field', (w) => asExitLine(`RUN-STEP exit=0 token=${w.T} extra=1`), BODY_LINE],
  ]);
});

test('a header key with digits (rpc2=, l2_block=) is read as any other field run-step may add, and its value is never recorded', async () => {
  await control();
  const cases = [
    ['rpc2=', 'rpc2', 'rpc-2.example.invalid'],
    ['l2_block=', 'l2_block', String(230_000_000 + randomBytes(3).readUIntBE(0, 3))],
  ];
  for (const [what, key, value] of cases) {
    const w = world('src-wrap');
    const state = stateFor(w);
    assertNoneIn(JSON.stringify(state), [value], `control: the pin and tracker given hold no ${what} value`);
    const r = await attempt(w, { state, log: headerWith(`${key}=${value}`) });
    assertRecorded(r, w, `a header carrying ${what}`);
    assertNoneIn(JSON.stringify(r.result.pin), [value], `${what}: the pin returned`);
    assertNoneIn(JSON.stringify(r.result.tracker), [value], `${what}: the tracker returned`);
  }
});

test('a header key outside [a-z][a-z0-9_]* is refused, nothing written: a leading underscore, a leading digit, a capital, a hyphen, a word without =', async () => {
  await eachRefused([
    ['_extra= (a leading underscore)', headerWith('_extra=1'), /header/i],
    ['2fa= (a leading digit)', headerWith('2fa=1'), /header/i],
    ['Forge= (a capital)', headerWith('Forge=x'), /header/i],
    ['rpc-host= (a hyphen)', headerWith('rpc-host=x'), /header/i],
    ['forge= holding a path with a space (a word without =)', forgePathWithSpace(), /header/i],
  ]);
});

test('control: a header with a key twice is refused, nothing written, whichever of its two tokens the footer carries', async () => {
  await eachRefused([
    ['env= twice, the same digest', (w) => headerWith(`env=${w.ENV}`), /header/i],
    ['step= twice', (w) => headerWith(`step=${w.step}`), /header/i],
    ['token= twice, the exit line and the footer carrying the last', () => headerWith(`token=${otherToken()}`), /header/i],
    ['token= twice, the exit line and the footer carrying the first', () => ({ edit: (lines) => [`${lines[0]} token=${otherToken()}`, ...lines.slice(1)] }), /header/i],
  ]);
});

test('control: a footer with a fifth field, or one of its four missing, is refused, nothing written', async () => {
  await eachRefused([
    ['a fifth field after token=', footerAs((f) => `${f} extra=1`), /footer/i],
    ['a fifth field that is a header field (step=)', (w) => footerAs((f) => `${f} step=${w.step}`), /footer/i],
    ['a fifth field whose key holds a digit (rpc2=)', footerAs((f) => `${f} rpc2=x`), /footer/i],
    ['a fifth field between exit= and nonce_after=', footerAs((f) => f.replace(' nonce_after=', ' extra=1 nonce_after=')), /footer/i],
    ['block_after= missing', footerAs((f) => withoutField(f, 'block_after')), /footer/i],
  ]);
});

test('control: a sim or check log is refused as one, nothing written, whatever follows its header', async () => {
  await eachRefused([
    ['a sim log as run-step writes it', { mode: 'sim' }, /\bsim\b/],
    ['a sim log stopped inside forge\'s output (no exit line, no footer)', { mode: 'sim', edit: (lines) => lines.slice(0, -2) }, /\bsim\b/],
    ['a sim log whose header has no token=', { mode: 'sim', edit: (lines) => [withoutField(lines[0], 'token'), ...lines.slice(1)] }, /\bsim\b/],
    ['a sim log whose body holds RUN-STEP and a tab', (w) => beforeExit(`RUN-STEP\texit=0 token=${w.T}`, { mode: 'sim' }), /\bsim\b/],
    ['a sim log whose footer has a fifth field', footerAs((f) => `${f} extra=1`, { mode: 'sim' }), /\bsim\b/],
    ['a check log written as run-step writes a sim log', { mode: 'check' }, /\bcheck\b/],
    ['a check log without its footer', { mode: 'check', edit: (lines) => lines.slice(0, -1) }, /\bcheck\b/],
  ]);
});

test('a sim log whose header is malformed is refused as a sim log, nothing written: the mode is read before the form (R2b-1b: no test pinned it)', async () => {
  await eachRefused([
    ['forge= holding a path with a space (a word without =)', forgePathWithSpace({ mode: 'sim' }), /\bsim\b/],
    ['a key twice (env=)', (w) => headerWith(`env=${w.ENV}`, { mode: 'sim' }), /\bsim\b/],
    ['a key with a hyphen', headerWith('rpc-host=x', { mode: 'sim' }), /\bsim\b/],
    ['a key with a capital', headerWith('Forge=x', { mode: 'sim' }), /\bsim\b/],
    ['a key with a leading underscore', headerWith('_extra=1', { mode: 'sim' }), /\bsim\b/],
  ]);
});

test('a check log whose header is malformed is refused as a check log, nothing written', async () => {
  await eachRefused([
    ['forge= holding a path with a space (a word without =)', forgePathWithSpace({ mode: 'check' }), /\bcheck\b/],
    ['a key twice (files=)', (w) => headerWith(`files=${w.FILES}`, { mode: 'check' }), /\bcheck\b/],
    ['a key with a capital', headerWith('Forge=x', { mode: 'check' }), /\bcheck\b/],
  ]);
});

test('command line: a step log holding RUN-STEP and a tab between its header and its footer is refused, exit 2, one refusal line, nothing written; the same run\'s log as run-step wrote it is then recorded', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const bad = writeLog(dirname(x.log), logName(x.w.step, ARBITRUM).replace('T170000', 'T170500'),
      logText(x.w, beforeExit(`RUN-STEP\texit=0 token=${x.w.T}`)));
    const r = await cliRun(x.tree, [x.w.step, bad, '--broadcast', x.own, '--execute'], x.env);
    assert.equal(r.status, 2, `exit 2 (stdout: ${r.stdout.slice(0, 200)}; stderr: ${r.stderr})`);
    assert.match(r.stderr, REFUSED);
    assert.match(r.stderr, /RUN-STEP/, 'the refusal is about the RUN-STEP line');
    assert.deepEqual(x.bytes(), before, 'refused: tracker and pin as they were');
    const ok = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], x.env);
    assert.equal(ok.status, 0, `control: the log as run-step wrote it, exit 0 (stderr: ${ok.stderr})`);
    eqAddr(JSON.parse(readFileSync(join(x.tree, PIN_REL), 'utf8')).successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'control: the successor in the pin');
  } finally { await x.done(); }
});

// An argument the command line does not expect is refused without echoing it (R2b-2e's rule, carried to
// update-tracker-set's main()): a key typed by mistake, or expanded by the shell from a variable, must not reach stderr
// and from there a log. The refusal names the argument's position, never its value. The position counts the words after
// the script's name from 1 (the step is 1, its log 2); in the cases that check it, every option stands after the stray
// argument, so counting the options or not gives the same number. The 64-hex values are drawn at run time.
const STRAY_FORMS = [
  ['0x and 64 hex digits', () => { const v = `0x${hexRun(32)}`; return [v, v]; }],
  ['64 hex digits without 0x', () => { const v = hexRun(32); return [v, v]; }],
  ['a lower-case name holding 0x and 64 hex digits', () => { const v = `0x${hexRun(32)}`; return [`${KEY_NAME}=${v}`, v]; }],
];
const ORDINAL = { 2: 'second', 3: 'third' };
function assertStrayWithheld(r, args, value, position, what) {
  const shown = `${what} ${JSON.stringify(args.map(masked))}`;
  assert.equal(r.status, 2, `${shown}: exit 2 (stdout: ${masked(r.stdout).slice(0, 160)}; stderr: ${masked(r.stderr)})`);
  assert.match(r.stderr, REFUSED, `${shown}: a refusal on stderr`);
  for (const [stream, text] of [['stdout', r.stdout], ['stderr', r.stderr]]) {
    const leaked = hexWindows(value).filter((x) => lc(text).includes(x));
    assert.equal(leaked.length, 0, `${shown}: ${stream} holds ${leaked.length} run(s) of 16 hex digits of the stray argument: ${masked(text)}`);
  }
  if (position) {
    const named = new RegExp(`\\b(?:${position}|${position}(?:nd|rd)|${ORDINAL[position]})\\b`, 'i');
    assert.match(r.stderr, named, `${shown}: the refusal names the position ${position} (stderr: ${masked(r.stderr)})`);
  }
}

test('command line: an argument after pin is refused without echoing it (exit 2, its position named, no run of 16 hex digits of it on stdout or stderr), no pin written; without it, pin --execute writes the pin', () => {
  const tree = treeCopy();
  try {
    const pinPath = join(tree, PIN_REL), trackerBytes = readFileSync(join(tree, TRACKER_REL));
    for (const [form, draw] of STRAY_FORMS) {
      for (const tail of [['--execute'], []]) {
        const [arg, value] = draw();
        const args = ['pin', arg, ...tail];
        assertStrayWithheld(cli(tree, args), args, value, 2, `pin, ${form}`);
        assert.ok(!existsSync(pinPath), `pin, ${form}: no pin file written`);
      }
      const [arg, value] = draw();
      const args = ['pin', '--execute', arg];
      assertStrayWithheld(cli(tree, args), args, value, null, `pin, ${form} after --execute`);
      assert.ok(!existsSync(pinPath), `pin, ${form} after --execute: no pin file written`);
    }
    assert.deepEqual(readFileSync(join(tree, TRACKER_REL)), trackerBytes, 'the tracker as it was');
    const ok = cli(tree, ['pin', '--execute']);
    assert.equal(ok.status, 0, `control: pin --execute, exit 0 (stderr: ${ok.stderr})`);
    assert.ok(existsSync(pinPath), 'control: the pin file written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('command line: an argument after seal-source is refused without echoing it (exit 2, its position named, no run of 16 hex digits of it on stdout or stderr), the pin as it was; without it, seal-source --execute seals', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const pinPath = join(tree, PIN_REL), before = readFileSync(pinPath);
    for (const [form, draw] of STRAY_FORMS) {
      const [arg, value] = draw();
      const args = ['seal-source', arg, '--execute'];
      assertStrayWithheld(cli(tree, args), args, value, 2, `seal-source, ${form}`);
      assert.deepEqual(readFileSync(pinPath), before, `seal-source, ${form}: the pin as it was`);
    }
    const ok = cli(tree, ['seal-source', '--execute']);
    assert.equal(ok.status, 0, `control: seal-source --execute, exit 0 (stderr: ${ok.stderr})`);
    assert.equal(JSON.parse(readFileSync(pinPath, 'utf8')).source_commit, git(tree, 'rev-parse', 'HEAD'), 'control: sealed at HEAD');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('command line: a third argument to a step is refused without echoing it (exit 2, its position named, no run of 16 hex digits of it on stdout or stderr), nothing written; without it, the same run is recorded', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    for (const [form, draw] of STRAY_FORMS) {
      // R2b-2k, ruling 5: a legacy step is refused as retired, which may come before the stray argument's refusal, so its
      // position is no longer required there; the argument is still never shown and nothing is written
      const runs = [
        [3, (a) => [x.w.step, x.log, a, '--broadcast', x.own, '--execute']],
        [null, (a) => ['dest', x.log, a, '--execute']], // a legacy step (LEGACY in the script, retired by R2b-2k)
        [null, (a) => [x.w.step, x.log, '--broadcast', x.own, '--execute', a]],
      ];
      for (const [position, argsOf] of runs) {
        const [arg, value] = draw();
        const args = argsOf(arg);
        assertStrayWithheld(await cliRun(x.tree, args, x.env), args, value, position, `${args[0]}, ${form}`);
        assert.deepEqual(x.bytes(), before, `${args[0]}, ${form}: tracker and pin as they were`);
      }
    }
    const ok = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], x.env);
    assert.equal(ok.status, 0, `control: the same run without the stray argument, exit 0 (stderr: ${ok.stderr})`);
    eqAddr(JSON.parse(readFileSync(join(x.tree, PIN_REL), 'utf8')).successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'control: the successor in the pin');
  } finally { await x.done(); }
});

// STEPS as it stood at 41ef6fc, the tip R2b-12b starts from: U2 changes the reader, never the CREATE table.
const STEPS_BEFORE_R2B12B = {
  'dest-wrap-sgd': { chain: ARBITRUM, name: 'WRAP_SGD', pose: ['WRAP_SGD'], script: 'RedeployDest.s.sol', fn: 'wrapper', control: ['owner()'],
    identity: [['underlying()', { model: 'underlying()' }, { pinned: 'SGDX_ARBITRUM' }]] },
  'dest-wrap-eur': { chain: ARBITRUM, name: 'WRAP_EUR', pose: ['WRAP_EUR'], script: 'RedeployDest.s.sol', fn: 'wrapper', control: ['owner()'],
    identity: [['underlying()', { model: 'underlying()' }, { pinned: 'EURX_ARBITRUM' }]] },
  'dest-adapter': { chain: ARBITRUM, name: 'RECV_ADAPTER_EUR', pose: ['RECV_ADAPTER_EUR'], script: 'RedeployDest.s.sol', fn: 'adapter', control: ['owner()'],
    identity: [['policyWrapper()', { successor: [ARBITRUM, 'WRAP_EUR'] }]] },
  'src-wrap': { chain: SEPOLIA, name: 'WRAP_SRC', pose: ['WRAP_SRC'], script: 'RedeploySource.s.sol', fn: 'wrapper', control: ['owner()'],
    identity: [['underlying()', { model: 'underlying()' }, { pinned: 'EURX_SEPOLIA' }]] },
  'src-adapter': { chain: SEPOLIA, name: 'SRC_ADAPTER_FX', pose: ['SRC_ADAPTER_FX'], script: 'RedeploySource.s.sol', fn: 'adapter', control: ['owner()'],
    identity: [['policyWrapper()', { successor: [SEPOLIA, 'WRAP_SRC'] }]] },
  'src-receiver': { chain: SEPOLIA, name: 'RETURN_RECEIVER', pose: ['RETURN_RECEIVER'], script: 'RedeploySource.s.sol', fn: 'returnReceiver', control: ['owner()'],
    identity: [['adapter()', { successor: [SEPOLIA, 'SRC_ADAPTER_FX'] }]] },
  'src-mirror-gate': { chain: SEPOLIA, name: 'BENEFICIARY_GATE', pose: ['BENEFICIARY_GATE'], script: 'RedeploySource.s.sol', fn: 'mirrorGate', control: ['relayer()'],
    identity: [['arrivalWrapper()', { successor: [ARBITRUM, 'WRAP_SGD'] }]] },
  'dest-composer': { chain: ARBITRUM, name: 'COMPOSER_ARBITRUM_FX', pose: ['COMPOSER_ARBITRUM_FX'], script: 'RedeployDest.s.sol', fn: 'composer',
    control: ['operator()', 'complianceAdmin()'],
    identity: [['adapter()', { successor: [ARBITRUM, 'RECV_ADAPTER_EUR'] }], ['returnReceiver()', { successor: [SEPOLIA, 'RETURN_RECEIVER'] }]] },
  'dest-vlei-deploy': { chain: ARBITRUM, name: 'VLEI_POLICY_DST', pose: ['VLEI_POLICY', 'VleiAttestationPolicy'], script: 'PoseVlei.s.sol', fn: 'deployPolicy',
    control: ['owner()'], identity: [['policyManager()', { model: 'policyManager()' }, { pinned: 'MANAGER_DST' }]] },
  'src-vlei-deploy': { chain: SEPOLIA, name: 'VLEI_POLICY_SRC', pose: ['VLEI_POLICY', 'VleiAttestationPolicy'], script: 'PoseVlei.s.sol', fn: 'deployPolicy',
    control: ['owner()'], identity: [['policyManager()', { model: 'policyManager()' }, { pinned: 'MANAGER_SRC' }]] },
};

test('control: STEPS is exported unchanged, the ten CREATE steps in the same order with the same fields', async () => {
  await api();
  const { m } = await loading;
  assert.deepEqual(Object.keys(m.STEPS), Object.keys(STEPS_BEFORE_R2B12B), 'the step ids, in order');
  assert.deepEqual(m.STEPS, STEPS_BEFORE_R2B12B);
});

// Lead's ruling on the R2b-12b red report: an unknown option typed with a value is named by its part before "=" only,
// as corridor-env.mjs names one; a bare unknown option is still named whole (the --exectue test above).
test('command line: an unknown option carrying a value is refused naming its part before "=" only (exit 2, no run of 16 hex digits of the value on stdout or stderr), nothing written; a bare unknown option is still named whole, and pin --execute still writes the pin', () => {
  const tree = treeCopy();
  try {
    const pinPath = join(tree, PIN_REL), trackerBytes = readFileSync(join(tree, TRACKER_REL));
    const cases = [
      [FORGE_FLAG, () => `0x${hexRun(32)}`], // forge's key flag typed by habit
      ['--bogus', () => hexRun(32)], // 64 hex digits without 0x
    ];
    for (const [flag, draw] of cases) {
      const runs = [
        (opt) => ['pin', opt, '--execute'],
        (opt) => ['pin', '--execute', opt],
        (opt) => ['dest-wrap-sgd', join(tree, 'absent.log'), opt, '--execute'],
      ];
      for (const argsOf of runs) {
        const value = draw();
        const args = argsOf(`${flag}=${value}`);
        const r = cli(tree, args);
        assertStrayWithheld(r, args, value, null, `${flag}=<value>`);
        assert.ok(r.stderr.includes(flag), `${flag}=<value>: the refusal names ${flag} (stderr: ${masked(r.stderr)})`);
        assert.ok(!existsSync(pinPath), `${flag}=<value>: no pin file written`);
        assert.deepEqual(readFileSync(join(tree, TRACKER_REL)), trackerBytes, `${flag}=<value>: the tracker as it was`);
      }
    }
    const bare = cli(tree, ['pin', '--bogus', '--execute']);
    assert.equal(bare.status, 2, `control: a bare unknown option, exit 2 (stderr: ${bare.stderr})`);
    assert.match(bare.stderr, REFUSED);
    assert.ok(bare.stderr.includes('--bogus'), `control: a bare unknown option is named whole (stderr: ${bare.stderr})`);
    assert.ok(!existsSync(pinPath), 'control: no pin file written');
    const ok = cli(tree, ['pin', '--execute']);
    assert.equal(ok.status, 0, `control: pin --execute, exit 0 (stderr: ${ok.stderr})`);
    assert.ok(existsSync(pinPath), 'control: the pin file written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// Lead's ruling on the R2b-12b red report: the exit code of the exit line (written as soon as forge ends) and the
// footer's must agree; a log where they differ is refused, naming the disagreement. Footer field order stays unchecked.
// R2b-2g (U2 review, minor 3): the reason is pinned to the disagreement; /exit/i also matched the generic refusal of a
// RUN-STEP line that is not this run's exit line, so folding the one into the other passed.
const DISAGREES = /disagrees with the footer's exit=/;
test('a body exit line whose exit= disagrees with the footer\'s is refused, the disagreement named, nothing written; both 0 is recorded', async () => {
  await eachRefused([
    ['the exit line exit=1, the footer exit=0', (w) => asExitLine(`RUN-STEP exit=1 token=${w.T}`), DISAGREES],
    ['an exit line exit=137 beside run-step\'s exit=0, the footer exit=0', (w) => beforeExit(`RUN-STEP exit=137 token=${w.T}`), DISAGREES],
  ]);
});

// Lead's ruling before the freeze, the same leak family: an unknown step, or a bare unknown option, that is not
// name-shaped (the rule of shown.mjs: since R2b-2h, short words of lower-case letters joined by single hyphens, no digit)
// is refused without echoing it; a name-shaped one is still named whole (the apply() test "an unknown step id is refused
// and named" and the --exectue test above stay as they are). R2b-2k, lead's ruling on ruling 5: on the command line every
// step outside STEPS (pin and seal-source aside) is refused with the one constant text and never echoed, so the steps of
// this test assert that text, and src-unknown is no longer named.
const NOT_NAME_SHAPED_STEP = [
  ['64 hex digits', () => { const v = hexRun(32); return [v, v]; }],
  ['0x and 64 hex digits', () => { const v = `0x${hexRun(32)}`; return [v, v]; }],
  ['a lower-case name holding 0x and 64 hex digits', () => { const v = `0x${hexRun(32)}`; return [`${KEY_NAME}=${v}`, v]; }],
];
const NOT_NAME_SHAPED_OPTION = [
  ['--<64 hex digits>', () => { const v = hexRun(32); return [`--${v}`, v]; }],
  ['-<64 hex digits>', () => { const v = hexRun(32); return [`-${v}`, v]; }],
  ['--0x<64 hex digits>', () => { const v = `0x${hexRun(32)}`; return [`--${v}`, v]; }],
];

test('command line: an unknown step that is not name-shaped (64 hex digits, 0x and 64 hex digits, a name holding them) is refused with the one constant text of a step outside STEPS, never echoed (exit 2, no run of 16 hex digits of it on stdout or stderr), with or without a log, nothing written; a name-shaped unknown step (src-unknown) is refused the same way, and seal-source still runs', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const bytes = () => ({ t: readFileSync(join(tree, TRACKER_REL)), p: readFileSync(join(tree, PIN_REL)) });
    const before = bytes();
    const log = join(tree, 'absent.log');
    for (const [form, draw] of NOT_NAME_SHAPED_STEP) {
      for (const argsOf of [(s) => [s], (s) => [s, '--execute'], (s) => [s, log, '--execute']]) {
        const [step, value] = draw();
        const args = argsOf(step);
        const r = cli(tree, args);
        assertStrayWithheld(r, args, value, null, `an unknown step, ${form}`);
        assertRetired(r, `an unknown step, ${form}`, value);
        assert.deepEqual(bytes(), before, `an unknown step, ${form}: tracker and pin as they were`);
      }
    }
    for (const args of [['src-unknown'], ['src-unknown', log, '--execute']]) {
      assertRetired(cli(tree, args), `${JSON.stringify(args)}, a name-shaped unknown step`, 'src-unknown');
      assert.deepEqual(bytes(), before, `${JSON.stringify(args)}: tracker and pin as they were`);
    }
    const ok = cli(tree, ['seal-source']);
    assert.equal(ok.status, 0, `control: seal-source without --execute, exit 0 (stderr: ${ok.stderr})`);
    assert.deepEqual(bytes(), before, 'control: without --execute, nothing written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('command line: a bare unknown option that is not name-shaped (--<64 hex>, -<64 hex>, --0x<64 hex>) is refused without echoing it (exit 2, no run of 16 hex digits of it on stdout or stderr), nothing written; --bogus and --exectue are still named whole, and pin --execute still writes the pin', () => {
  const tree = treeCopy();
  try {
    const pinPath = join(tree, PIN_REL), trackerBytes = readFileSync(join(tree, TRACKER_REL));
    for (const [form, draw] of NOT_NAME_SHAPED_OPTION) {
      const runs = [
        (opt) => ['pin', opt, '--execute'],
        (opt) => ['pin', '--execute', opt],
        (opt) => ['dest-wrap-sgd', join(tree, 'absent.log'), opt, '--execute'],
      ];
      for (const argsOf of runs) {
        const [opt, value] = draw();
        const args = argsOf(opt);
        assertStrayWithheld(cli(tree, args), args, value, null, `a bare unknown option, ${form}`);
        assert.ok(!existsSync(pinPath), `a bare unknown option, ${form}: no pin file written`);
        assert.deepEqual(readFileSync(join(tree, TRACKER_REL)), trackerBytes, `a bare unknown option, ${form}: the tracker as it was`);
      }
    }
    for (const name of ['--bogus', '--exectue']) {
      const r = cli(tree, ['pin', name, '--execute']);
      assert.equal(r.status, 2, `control: ${name}, exit 2 (stderr: ${r.stderr})`);
      assert.match(r.stderr, REFUSED);
      assert.ok(r.stderr.includes(name), `control: ${name} is named whole (stderr: ${r.stderr})`);
      assert.ok(!existsSync(pinPath), `control: ${name}, no pin file written`);
    }
    const ok = cli(tree, ['pin', '--execute']);
    assert.equal(ok.status, 0, `control: pin --execute, exit 0 (stderr: ${ok.stderr})`);
    assert.ok(existsSync(pinPath), 'control: the pin file written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// ------------------------------------ R2b-2g: one rule for naming a given argument (examples/corridor-fx/shown.mjs)
// The reviews of U2 (c2540864) and R2b-2e (1b5f0094): the bare-word rule "no run of 16 hex digits" printed whole a secret
// that is not hex, typed as a step, a bare option or a flag; a padded base64 printed its part before "=" while saying the
// value was withheld; the log path and the --broadcast path were printed as given. Lead's contract and ruling (R1 to R4),
// as R2b-2h narrowed it: a bare word is named only when it is kebab, /^-{0,2}[a-z]+(?:-[a-z]+)*$/ (no digit, 40
// characters at most after its leading dashes), or an environment name holding an underscore (40 characters at most),
// with no run of 16 hex digits; a pair's part before "=" only when it has one of those shapes or
// /^[A-Za-z]+(?:[_-][A-Za-z]+)+$/ (letters only in each segment, 40 at most), its value only when empty or an address; an
// empty argument is named as ""; a withheld argument says which shape it misses, or that it holds a character outside
// ASCII; apply() names a step that is not a string as such. A path (the log, the --broadcast file) is named only by its
// basename, and only when that basename ends in ".log" or ".json", is made of letters, digits, ".", "-" and "_", holds
// no run of 16 hex digits and is 100 characters at most (round 2 below); its folder is never shown. The rule itself is
// tested in shown.test.mjs; these tests drive the two scripts. Every secret is drawn at run time: for a hex value no run
// of 16 of its digits may reach stdout or stderr, for any other value no window of 12 of its characters.
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = LOWER.toUpperCase();
const DIGITS = '0123456789';
const drawFrom = (alphabet, n) => Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');
/** A draw without a run of 16 hex digits: the old rule withheld such a run, so a value without one measures the rule
 *  for a secret that is not hex. */
const withoutHexRun = (draw) => { for (;;) { const v = draw(); if (!/[0-9a-fA-F]{16}/.test(v)) return v; } };
/** Twelve words of 3 to 8 lower-case letters, the shape of a wallet's recovery phrase, joined by `sep`. */
const mnemonic = (sep = ' ') => Array.from({ length: 12 }, () => drawFrom(LOWER, 3 + (randomBytes(1)[0] % 6))).join(sep);
const base64Padded = () => withoutHexRun(() => randomBytes(32).toString('base64')); // 44 characters, one "="
const base64PaddedTwice = () => withoutHexRun(() => randomBytes(31).toString('base64')); // 44 characters, "=="
const base64Unpadded = () => withoutHexRun(() => randomBytes(32).toString('base64url')); // 43 characters
const keyedUrl = () => `https://${drawFrom(LOWER, 8)}.example.invalid/v2/${withoutHexRun(() => drawFrom(UPPER + LOWER + DIGITS, 32))}`;
/** 40 characters, a capital first: the shape of an environment name, which a bare word must not borrow. */
const apiKey = () => withoutHexRun(() => drawFrom(UPPER, 1) + drawFrom(UPPER + DIGITS, 39));

const isHex = (v) => /^(0x)?[0-9a-fA-F]+$/.test(v);
/** The parts of `value` that `text` shows: runs of 16 of its hex digits (any case) for a hex value, else windows of 12
 *  of its characters. */
function partsShown(text, value) {
  const t = String(text);
  if (isHex(value)) {
    const d = value.replace(/^0x/, '').toLowerCase();
    return Array.from({ length: Math.max(0, d.length - 15) }, (_, i) => d.slice(i, i + 16)).filter((w) => t.toLowerCase().includes(w));
  }
  return Array.from({ length: Math.max(0, value.length - 11) }, (_, i) => value.slice(i, i + 12)).filter((w) => t.includes(w));
}
function veil(text, value) {
  let t = String(text);
  for (const w of [value, ...partsShown(t, value)]) if (w) t = t.split(w).join('<part of the value>');
  return t.replace(/[0-9a-fA-F]{16,}/g, (m) => `<${m.length} hex digits>`).replace(/[A-Za-z0-9+/_-]{24,}/g, (m) => `<${m.length} characters>`);
}
/** A refusal that withholds `value`: its exit (2 unless `status` says otherwise, null for any but 0), a refusal line
 *  (unless `refused` is null), no part of the value on stdout or stderr, and the word "withheld" on stderr. */
function assertNotShown(r, value, what, { status = 2, refused = REFUSED } = {}) {
  if (status === null) assert.notEqual(r.status, 0, `${what}: refused, exit not 0 (stderr: ${veil(r.stderr, value)})`);
  else assert.equal(r.status, status, `${what}: exit ${status} (stdout: ${veil(r.stdout, value).slice(0, 200)}; stderr: ${veil(r.stderr, value)})`);
  if (refused) assert.match(r.stderr, refused, `${what}: a refusal on stderr (${veil(r.stderr, value)})`);
  for (const [stream, text] of [['stdout', r.stdout], ['stderr', r.stderr]]) {
    const parts = partsShown(text, value);
    assert.equal(parts.length, 0, `${what}: ${stream} shows ${parts.length} part(s) of the value: ${veil(text, value)}`);
  }
  assert.match(r.stderr, /withheld/i, `${what}: the refusal says what it withholds (stderr: ${veil(r.stderr, value)})`);
}

// [what, draw]: secrets that are not hex, each with no run of 16 hex digits.
const NOT_HEX_SECRETS = [
  ['a twelve-word mnemonic in one argument', () => mnemonic()],
  ['a padded base64 of 44 characters ending in "="', base64Padded],
  ['a padded base64 of 44 characters ending in "=="', base64PaddedTwice],
  ['an https URL with a key of 32 characters in its path', keyedUrl],
  ['an unpadded base64 of 43 characters', base64Unpadded],
  ['an upper-case API key of 40 characters', apiKey],
];

// R2b-2k, lead's ruling on ruling 5: on the command line a step outside STEPS is refused with the one constant text,
// which need not say "withheld"; src-unknown is no longer named. A draw that starts with "-" would be read as an option,
// so the steps are drawn without one.
test('command line: an unknown step that is a secret but not hex (a twelve-word mnemonic, a padded base64 ending in "=" or "==", an https URL with a key in its path, an unpadded base64, an upper-case API key) is refused with the one constant text of a step outside STEPS, never shown (exit 2, no window of 12 of its characters on stdout or stderr), with or without a log, nothing written; src-unknown is refused the same way', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const bytes = () => ({ t: readFileSync(join(tree, TRACKER_REL)), p: readFileSync(join(tree, PIN_REL)) });
    const before = bytes();
    const log = join(tree, 'absent.log');
    for (const [form, draw] of NOT_HEX_SECRETS) {
      for (const argsOf of [(s) => [s], (s) => [s, '--execute'], (s) => [s, log, '--execute']]) {
        const step = notAnOption(draw);
        assertRetired(cli(tree, argsOf(step)), `the unknown step, ${form}`, step);
        assert.deepEqual(bytes(), before, `the unknown step, ${form}: tracker and pin as they were`);
      }
    }
    for (const args of [['src-unknown'], ['src-unknown', log, '--execute']]) {
      assertRetired(cli(tree, args), `${JSON.stringify(args)}, a name-shaped unknown step`, 'src-unknown');
    }
    assert.deepEqual(bytes(), before, 'src-unknown: tracker and pin as they were');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// [what, draw returning the option and its secret]
const NOT_HEX_OPTIONS = [
  ['--<an unpadded base64 of 43 characters>', () => { const v = base64Unpadded(); return [`--${v}`, v]; }],
  ['-<an unpadded base64 of 43 characters>', () => { const v = base64Unpadded(); return [`-${v}`, v]; }],
  ['--<an upper-case API key of 40 characters>', () => { const v = apiKey(); return [`--${v}`, v]; }],
  ['-<an upper-case API key of 40 characters>', () => { const v = apiKey(); return [`-${v}`, v]; }],
  ['--<a padded base64 of 44 characters ending in "=">', () => { const v = base64Padded(); return [`--${v}`, v]; }],
  ['--<a padded base64 of 44 characters ending in "==">', () => { const v = base64PaddedTwice(); return [`--${v}`, v]; }],
  ['--<a twelve-word mnemonic joined by hyphens>', () => { const v = mnemonic('-'); return [`--${v}`, v]; }],
  ['--<an https URL with a key in its path>', () => { const v = keyedUrl(); return [`--${v}`, v]; }],
];

test('command line: a bare unknown option or flag that is a secret but not hex (--<unpadded base64>, -<the same>, --<upper-case API key>, -<the same>, --<padded base64 ending in "=" or "==">, --<a mnemonic joined by hyphens>, --<keyed URL>) is refused without showing it (exit 2, "withheld" said), nothing written; --bogus and --exectue are still named whole, and pin --execute still writes the pin', () => {
  const tree = treeCopy();
  try {
    const pinPath = join(tree, PIN_REL), trackerBytes = readFileSync(join(tree, TRACKER_REL));
    for (const [form, draw] of NOT_HEX_OPTIONS) {
      const runs = [
        (opt) => ['pin', opt, '--execute'],
        (opt) => ['pin', '--execute', opt],
        (opt) => ['dest-wrap-sgd', join(tree, 'absent.log'), opt, '--execute'],
      ];
      for (const argsOf of runs) {
        const [opt, value] = draw();
        assertNotShown(cli(tree, argsOf(opt)), value, `the unknown option ${form}`);
        assert.ok(!existsSync(pinPath), `the unknown option ${form}: no pin file written`);
        assert.deepEqual(readFileSync(join(tree, TRACKER_REL)), trackerBytes, `the unknown option ${form}: the tracker as it was`);
      }
    }
    for (const name of ['--bogus', '--exectue']) {
      const r = cli(tree, ['pin', name, '--execute']);
      assert.equal(r.status, 2, `control: ${name}, exit 2 (stderr: ${r.stderr})`);
      assert.ok(r.stderr.includes(name), `control: ${name} is named whole (stderr: ${r.stderr})`);
    }
    const ok = cli(tree, ['pin', '--execute']);
    assert.equal(ok.status, 0, `control: pin --execute, exit 0 (stderr: ${ok.stderr})`);
    assert.ok(existsSync(pinPath), 'control: the pin file written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// U2 review, minor 2: no test reached the branch that withholds a part before "=" holding a run of 16 hex digits; with it
// removed, `pin --<64 hex>=1` printed "--<64 hex>"=<value withheld>, the key itself. Withheld before R2b-2g already.
test('command line: an option whose part before "=" holds 64 hex digits (--<64 hex>=1, --0x<64 hex>=x, -<64 hex>=) is refused without echoing it, nothing written; forge\'s key flag with a value is named by its flag name, the value withheld', () => {
  const tree = treeCopy();
  try {
    const pinPath = join(tree, PIN_REL), trackerBytes = readFileSync(join(tree, TRACKER_REL));
    const forms = [
      ['--<64 hex digits>=1', () => { const v = hexRun(32); return [`--${v}=1`, v]; }],
      ['--0x<64 hex digits>=x', () => { const v = `0x${hexRun(32)}`; return [`--${v}=x`, v]; }],
      ['-<64 hex digits>= (an empty value)', () => { const v = hexRun(32); return [`-${v}=`, v]; }],
    ];
    for (const [form, draw] of forms) {
      for (const argsOf of [(opt) => ['pin', opt, '--execute'], (opt) => ['dest-wrap-sgd', join(tree, 'absent.log'), opt, '--execute']]) {
        const [opt, value] = draw();
        assertNotShown(cli(tree, argsOf(opt)), value, `the option ${form}`);
        assert.ok(!existsSync(pinPath), `the option ${form}: no pin file written`);
        assert.deepEqual(readFileSync(join(tree, TRACKER_REL)), trackerBytes, `the option ${form}: the tracker as it was`);
      }
    }
    const value = `0x${hexRun(32)}`;
    const r = cli(tree, ['pin', `${FORGE_FLAG}=${value}`, '--execute']);
    assertNotShown(r, value, `${FORGE_FLAG}=<value>`);
    assert.ok(r.stderr.includes(`"${FORGE_FLAG}"=<value withheld>`), `control: named as "${FORGE_FLAG}"=<value withheld> (stderr: ${masked(r.stderr)})`);
    assert.ok(!existsSync(pinPath), 'control: no pin file written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// U2 review, minor 2: apply() withholds an unknown step itself, but main() refuses an unknown step first, so no command
// line test reaches apply()'s refusal. These call apply() directly.
test('apply(): an unknown step holding 64 hex digits (bare, after 0x, a name holding them, before "=") is refused without echoing it; src-unknown is still named', async () => {
  const forms = [
    ['64 hex digits', () => { const v = hexRun(32); return [v, v]; }],
    ['0x and 64 hex digits', () => { const v = `0x${hexRun(32)}`; return [v, v]; }],
    ['a lower-case name holding 0x and 64 hex digits', () => { const v = `0x${hexRun(32)}`; return [`${KEY_NAME}=${v}`, v]; }],
    ['64 hex digits before "="', () => { const v = hexRun(32); return [`${v}=1`, v]; }],
  ];
  for (const [form, draw] of forms) {
    const [step, value] = draw();
    const r = await tryApply({ step });
    assertRefused(r, /withheld/i, `apply(), the unknown step ${form}`);
    const parts = partsShown(r.error.message, value);
    assert.equal(parts.length, 0, `apply(), the unknown step ${form}: the reason shows ${parts.length} run(s) of 16 of its hex digits: ${veil(r.error.message, value)}`);
  }
  assertRefused(await tryApply({ step: 'src-unknown' }), /src-unknown/, 'control: apply(), src-unknown is named');
});

test('apply(): an unknown step that is a secret but not hex (a mnemonic, a padded base64, a keyed URL, an unpadded base64, an upper-case API key) is refused without showing it, "withheld" said', async () => {
  for (const [form, draw] of NOT_HEX_SECRETS) {
    const step = draw();
    const r = await tryApply({ step });
    assertRefused(r, null, `apply(), the unknown step ${form}`);
    const parts = partsShown(r.error.message, step);
    assert.equal(parts.length, 0, `apply(), the unknown step ${form}: the reason shows ${parts.length} part(s) of it: ${veil(r.error.message, step)}`);
    assert.match(r.error.message, /withheld/i, `apply(), the unknown step ${form}: the reason says what it withholds (${veil(r.error.message, step)})`);
  }
});

// Lead's ruling R4: apply() given a step that is not a string names it as such, never echoing it.
test('apply(): a step that is not a string (an object or a list holding a key, a number, true, null, none) is refused as "a step that is not a string (withheld)", never echoed', async () => {
  const secret = `0x${hexRun(32)}`;
  const cases = [
    ['an object holding a key', { [KEY_NAME]: secret }],
    ['a list holding forge\'s key flag and a key', [FORGE_FLAG, secret]],
    ['a number', 412],
    ['true', true],
    ['null', null],
    ['no step', undefined],
  ];
  for (const [what, step] of cases) {
    const r = await tryApply({ step });
    assertRefused(r, /a step that is not a string \(withheld\)/, `apply(), ${what}`);
    const parts = partsShown(r.error.message, secret);
    assert.equal(parts.length, 0, `apply(), ${what}: the reason shows ${parts.length} run(s) of 16 hex digits of the key: ${veil(r.error.message, secret)}`);
  }
});

// Lead's ruling R3 in update-tracker-set: a step or an option typed with an en or em dash (a copied text) is withheld,
// the refusal saying it holds a character outside ASCII. R2b-2k, lead's ruling on ruling 5: a step with such a dash is a
// step outside STEPS, refused with the one constant text, never echoed; an option keeps the reason.
test('command line: a step typed with an en or em dash (a copied text) is refused with the one constant text of a step outside STEPS, an option so typed is refused saying it holds a character outside ASCII, neither echoed, nothing written; seal-source typed with ASCII dashes still runs', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const bytes = () => ({ t: readFileSync(join(tree, TRACKER_REL)), p: readFileSync(join(tree, PIN_REL)) });
    const before = bytes();
    const cases = [
      ['a step with an en dash', (a) => [a], `${EN_DASH}seal-source`],
      ['a step with an em dash inside, before --execute', (a) => [a, '--execute'], `seal${EM_DASH}source`],
      ['an option with an em dash', (a) => ['seal-source', a], `-${EM_DASH}execute`],
      ['an option with an en dash and a 64-hex value', (a) => ['seal-source', a, '--execute'], `-${EN_DASH}broadcast=${hexRun(32)}`],
    ];
    for (const [what, argsOf, arg] of cases) {
      const args = argsOf(arg);
      if (what.startsWith('a step')) assertRetired(cli(tree, args), what, arg);
      else assertArgumentWithheld(cli(tree, args), args, arg, NON_ASCII_REASON);
      assert.deepEqual(bytes(), before, `${what}: tracker and pin as they were`);
    }
    const ok = cli(tree, ['seal-source']);
    assert.equal(ok.status, 0, `control: seal-source without --execute, exit 0 (stderr: ${ok.stderr})`);
    assert.deepEqual(bytes(), before, 'control: without --execute, nothing written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// The log path: readLog names the log by its basename, and a legacy step's readFileSync threw ENOENT with the path, which
// the top-level handler printed; a legacy log present without its POSE line was printed by name too (exit 1). A log path
// is named only by its basename, and only when that basename ends in ".log" or ".json", is made of letters, digits, ".",
// "-" and "_", holds no run of 16 hex digits and is 100 characters at most. run-step names its logs
// <UTC without colons>-<step>-<chain id>-<sim|broadcast>.log (test-layerzero/run-step.mjs), always of that shape, so
// they stay named. R2b-2k, ruling 5: the legacy steps are retired, refused before their log is read; their two cases now
// assert that refusal, and the path-shaped log of the control is given to a redeploy step.
test('command line: a log argument holding 64 hex digits is refused without echoing it (a redeploy step: absent, after 0x, or a file of that name in the log directory with mode 644; a legacy step, refused as retired: absent, or present without a POSE line), nothing written; run-step\'s own log name and a path-shaped log are still named, and the same run is then recorded', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const logDir = x.env.PC_STEP_LOG_DIR;
    const redeploy = (log) => [x.w.step, log, '--broadcast', x.own, '--execute'];
    const [absent, prefixed, mode644, legacyAbsent, legacyPresent] = Array.from({ length: 5 }, () => hexRun(32));
    writeLog(logDir, mode644, logText(x.w), 0o644);
    writeFileSync(join(x.tree, legacyPresent), 'forge printed no POSE line\n');
    const cases = [
      ['a redeploy step, the log absent', redeploy(absent), absent, {}],
      ['a redeploy step, 0x and the log absent', redeploy(`0x${prefixed}`), prefixed, {}],
      ['a redeploy step, the log in the log directory with mode 644', redeploy(join(logDir, mode644)), mode644, {}],
    ];
    for (const [what, args, value, o] of cases) {
      assertNotShown(await cliRun(x.tree, args, x.env), value, what, o);
      assert.deepEqual(x.bytes(), before, `${what}: tracker and pin as they were`);
    }
    for (const [what, value] of [['a legacy step, the log absent', legacyAbsent], ['a legacy step, the log present without a POSE line', legacyPresent]]) {
      assertRetired(await cliRun(x.tree, ['dest', value, '--execute'], x.env), what, value);
      assert.deepEqual(x.bytes(), before, `${what}: tracker and pin as they were`);
    }
    const real = `${new Date().toISOString().replace(/:/g, '')}-${x.w.step}-${ARBITRUM}-broadcast.log`;
    writeLog(logDir, real, logText(x.w), 0o644);
    const named = await cliRun(x.tree, redeploy(join(logDir, real)), x.env);
    assert.equal(named.status, 2, `control: run-step's own log with mode 644, exit 2 (stderr: ${named.stderr})`);
    assert.match(named.stderr, REFUSED);
    assert.ok(named.stderr.includes(real), `control: run-step's own log name is named (stderr: ${named.stderr})`);
    const pathShaped = await cliRun(x.tree, redeploy(join('logs', 'dest-run.log')), x.env);
    assert.equal(pathShaped.status, 2, `control: an absent path-shaped log, exit 2 (stderr: ${pathShaped.stderr})`);
    assert.ok(pathShaped.stderr.includes('dest-run.log'), `control: a path-shaped log is named (stderr: ${pathShaped.stderr})`);
    assert.deepEqual(x.bytes(), before, 'control: tracker and pin as they were');
    const ok = await cliRun(x.tree, redeploy(x.log), x.env);
    assert.equal(ok.status, 0, `control: the same run with its log, exit 0 (stderr: ${ok.stderr})`);
    eqAddr(JSON.parse(readFileSync(join(x.tree, PIN_REL), 'utf8')).successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'control: the successor in the pin');
  } finally { await x.done(); }
});

test('control: apply() still names run-step\'s log of each step these tests drive (src-wrap, dest-wrap-sgd, dest-vlei-deploy, dest-composer, src-mirror-gate), refused with mode 644', async () => {
  for (const step of Object.keys(KINDS)) {
    const w = world(step);
    const r = await attempt(w, { logMode: 0o644 });
    assertRefused(r, /600/, `${step}: a log with mode 644`);
    const name = logName(step, w.k.chain);
    assert.ok(r.error.message.includes(name), `${step}: the refusal names run-step's log ${name} (got: ${r.error.message})`);
  }
});

// The --broadcast path: readJson named it by rel(p) when it could not be read or was not JSON. It is named only by its
// basename, and only when that basename has the shape of forge's own files (<function>-<timestamp>.json, under
// broadcast/<script>/<chain id>/): a .json or .log name of letters, digits, ".", "-" and "_", no run of 16 hex digits,
// 100 characters at most.
test('command line: a --broadcast file holding 64 hex digits is refused without echoing it (absent, present and not JSON, a folder of that name, a name of that form under forge\'s folder), nothing written; a path-shaped absent file is still named, and the same run is then recorded', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const run = (file) => [x.w.step, x.log, '--broadcast', file, '--execute'];
    const [absent, notJson, folder, inForge] = Array.from({ length: 4 }, () => hexRun(32));
    writeFileSync(join(x.tree, notJson), 'not JSON\n');
    const cases = [
      ['absent', run(absent), absent],
      ['present and not JSON', run(notJson), notJson],
      ['a name of 64 hex digits under forge\'s folder', run(join(dirname(x.own), `${inForge}.json`)), inForge],
    ];
    for (const [what, args, value] of cases) {
      assertNotShown(await cliRun(x.tree, args, x.env), value, `--broadcast, ${what}`);
      assert.deepEqual(x.bytes(), before, `--broadcast, ${what}: tracker and pin as they were`);
    }
    // round 2 (lead's ruling: a path is named only by its basename): a folder of 64 hex digits is never shown, and the
    // file under it is named by its name; nothing is withheld, so the refusal need not say so
    const inFolder = await cliRun(x.tree, run(join('broadcast', folder, 'wrapper-latest.json')), x.env);
    assert.equal(inFolder.status, 2, `--broadcast, a folder of 64 hex digits: exit 2 (stderr: ${masked(inFolder.stderr)})`);
    assert.match(inFolder.stderr, REFUSED);
    const shownRuns = partsShown(`${inFolder.stdout}${inFolder.stderr}`, folder);
    assert.equal(shownRuns.length, 0, `--broadcast, a folder of 64 hex digits: ${shownRuns.length} run(s) of 16 of its hex digits shown (stderr: ${masked(inFolder.stderr)})`);
    assert.ok(inFolder.stderr.includes('wrapper-latest.json'), `--broadcast, a folder of 64 hex digits: the file is named by its name (stderr: ${masked(inFolder.stderr)})`);
    assert.deepEqual(x.bytes(), before, '--broadcast, a folder of 64 hex digits: tracker and pin as they were');
    // relative to the tree, so that the temporary folder's own path never decides the control
    const named = await cliRun(x.tree, run(join('broadcast', 'RedeployDest.s.sol', String(ARBITRUM), 'wrapper-0.json')), x.env);
    assert.equal(named.status, 2, `control: an absent forge file, exit 2 (stderr: ${named.stderr})`);
    assert.match(named.stderr, REFUSED);
    assert.ok(named.stderr.includes('wrapper-0.json'), `control: a path-shaped forge file is named (stderr: ${named.stderr})`);
    assert.deepEqual(x.bytes(), before, 'control: tracker and pin as they were');
    const ok = await cliRun(x.tree, run(x.own), x.env);
    assert.equal(ok.status, 0, `control: the same run with its own forge file, exit 0 (stderr: ${ok.stderr})`);
  } finally { await x.done(); }
});

// corridor-env: its output is evaluated by a shell, its refusals go to stderr. [what, args of the secret, draw]
const ENV_NOT_HEX = [
  ['an upper-case API key of 40 characters as a flag (--<key>)', (s) => [`--${s}`], apiKey],
  ['an upper-case API key after --extra, as a flag', (s) => ['--extra', `EXTRA_ONE=${addr()}`, `--${s}`], apiKey],
  ['a padded base64 ending in "=" as a flag', (s) => [`--${s}`], base64Padded],
  ['a padded base64 ending in "==" as a flag, after --redeploy', (s) => ['--redeploy', `--${s}`], base64PaddedTwice],
  ['an unpadded base64 as a flag', (s) => [`--${s}`], base64Unpadded],
  ['an upper-case API key typed bare, before --extra', (s) => [s], apiKey],
  ['an upper-case API key typed bare, between --redeploy and --extra', (s) => ['--redeploy', s, '--extra', `EXTRA_ONE=${addr()}`], apiKey],
  ['a twelve-word mnemonic typed bare, before --extra', (s) => [s], () => mnemonic()],
  ['an upper-case API key after --extra', (s) => ['--extra', s], apiKey],
  ['a twelve-word mnemonic after --extra', (s) => ['--extra', s], () => mnemonic()],
  ['a padded base64 ending in "=" after --extra (read as NAME= with an empty value)', (s) => ['--extra', s], base64Padded],
  ['a padded base64 ending in "==" after --extra, with --redeploy', (s) => ['--redeploy', '--extra', s], base64PaddedTwice],
  ['an https URL with a key in its path after --extra', (s) => ['--extra', s], keyedUrl],
  ['an https URL with a key in its path after a good pair', (s) => ['--extra', `EXTRA_ONE=${addr()}`, s], keyedUrl],
];

test('corridor-env refuses a secret that is not hex, typed as a flag, as a bare word before --extra or after it (an upper-case API key, a padded base64 ending in "=" or "==", an unpadded base64, a twelve-word mnemonic, a keyed URL), without showing it (exit 2, nothing printed, "withheld" said); NAME=0x<address> before --extra, NAME= after it and --bogus are still named whole', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const [what, argsOf, draw] of ENV_NOT_HEX) {
      const secret = draw();
      const r = envCli(tree, argsOf(secret));
      assertNotShown(r, secret, `corridor-env, ${what}`, { refused: /^corridor-env: refused: /m });
      assert.equal(r.stdout, '', `corridor-env, ${what}: nothing printed on stdout`);
    }
    const a = addr();
    for (const [what, args, name] of [
      ['a pair with an address, before --extra', [`EXTRA_ONE=${a}`], `EXTRA_ONE=${a}`],
      ['a name with an empty value, after --extra', ['--extra', 'EXTRA_ONE='], 'EXTRA_ONE='],
      ['--bogus after a good pair', ['--extra', `EXTRA_ONE=${a}`, '--bogus'], '--bogus'],
    ]) {
      const r = envCli(tree, args);
      assert.equal(r.status, 2, `control: ${what}, exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
      assert.equal(r.stdout, '', `control: ${what}, nothing printed`);
      assert.ok(r.stderr.includes(name), `control: ${what}, named whole (stderr: ${r.stderr})`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// U2 review, minor 2, in corridor-env: the branch that withholds a part before "=" holding a run of 16 hex digits.
// Withheld before R2b-2g already.
test('corridor-env refuses a flag whose part before "=" holds 64 hex digits (--<64 hex>=1, before or after --extra) without echoing it (exit 2, nothing printed); forge\'s key flag with a value is named by its flag name, the value withheld', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const argsOf of [(f) => [f], (f) => ['--redeploy', f], (f) => ['--extra', `EXTRA_ONE=${addr()}`, f]]) {
      const v = hexRun(32);
      const r = envCli(tree, argsOf(`--${v}=1`));
      assertNotShown(r, v, 'corridor-env, --<64 hex digits>=1', { refused: /^corridor-env: refused: /m });
      assert.equal(r.stdout, '', 'corridor-env, --<64 hex digits>=1: nothing printed on stdout');
    }
    const v = `0x${hexRun(32)}`;
    const r = envCli(tree, [`${FORGE_FLAG}=${v}`]);
    assertNotShown(r, v, `corridor-env, ${FORGE_FLAG}=<value>`, { refused: /^corridor-env: refused: /m });
    assert.ok(r.stderr.includes(`"${FORGE_FLAG}"=<value withheld>`), `control: named as "${FORGE_FLAG}"=<value withheld> (stderr: ${masked(r.stderr)})`);
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// ------------------------- R2b-2g round 2: a path is named only by a basename of the shape of a log or a forge file
// Security review f250f574, S1: shownPath named any path of letters, digits, ".", "/", "-" and "_" without a run of 16 hex
// digits, so a base64url key, an upper-case API key, a JWT or a hyphen-joined mnemonic typed where the log or forge's
// broadcast file goes was printed whole. Lead's ruling: a path is named only by its basename, and only when that basename
// ends in ".log" or ".json", is made of letters, digits, ".", "-" and "_", holds no run of 16 hex digits and is 100
// characters at most; anything else is withheld, the refusal naming the position (the log, forge's broadcast file) and
// never the value. readLog, legacy() (both refusals) and readJson (both messages) follow it.

/** A draw that does not start with "-": an argument that does would be read as an option, not as the path. */
const notAnOption = (draw) => { for (;;) { const v = draw(); if (!v.startsWith('-')) return v; } };
/** A JWT's shape: three base64url parts joined by dots, the header and payload JSON. Built at run time. */
const jwtShape = () => withoutHexRun(() => [
  Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: drawFrom(LOWER + DIGITS, 12), iat: 1765472400 + randomBytes(2).readUInt16BE() })).toString('base64url'),
  randomBytes(32).toString('base64url'),
].join('.'));
// [what, draw]: what an operator might paste where a path goes; none holds a run of 16 hex digits
const PATH_SECRETS = [
  ['a 32-byte base64url key', () => notAnOption(base64Unpadded)],
  ['an upper-case API key of 34 characters', () => withoutHexRun(() => drawFrom(UPPER, 1) + drawFrom(UPPER + DIGITS, 33))],
  ['a JWT shape', jwtShape],
  ['a twelve-word mnemonic joined by hyphens', () => mnemonic('-')],
];
const LOG_POSITION = /\bthe log\b/;
const BROADCAST_POSITION = /forge's broadcast file/;

test('command line: a secret typed as a redeploy step\'s log (a base64url key, an upper-case API key, a JWT shape, a hyphen-joined mnemonic; absent, or a file of that name in the log directory with mode 644) is refused without showing it, the log named as the position, nothing written; the same run is then recorded', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const logDir = x.env.PC_STEP_LOG_DIR;
    const redeploy = (log) => [x.w.step, log, '--broadcast', x.own, '--execute'];
    for (const [what, draw] of PATH_SECRETS) {
      const absent = draw();
      const present = draw();
      writeLog(logDir, present, logText(x.w), 0o644);
      for (const [where, log, value] of [['absent', absent, absent], ['in the log directory, mode 644', join(logDir, present), present]]) {
        const r = await cliRun(x.tree, redeploy(log), x.env);
        assertNotShown(r, value, `the log, ${what}, ${where}`);
        assert.match(r.stderr, LOG_POSITION, `the log, ${what}, ${where}: the refusal names the position (stderr: ${veil(r.stderr, value)})`);
        assert.deepEqual(x.bytes(), before, `the log, ${what}, ${where}: tracker and pin as they were`);
      }
    }
    const ok = await cliRun(x.tree, redeploy(x.log), x.env);
    assert.equal(ok.status, 0, `control: the same run with its log, exit 0 (stderr: ${ok.stderr})`);
  } finally { await x.done(); }
});

// R2b-2k, ruling 5: the legacy steps are retired and refused before their log is read, so this test no longer asks the
// refusal to say "withheld" or to name the log as the position: it asks the retired step's refusal, the secret never shown.
test('command line: a secret typed as a legacy step\'s log (a base64url key, an upper-case API key, a JWT shape, a hyphen-joined mnemonic; absent, or present without a POSE line) is refused as a retired PoseDurcie step without showing it, nothing written (R2b-2k, ruling 5)', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    for (const [what, draw] of PATH_SECRETS) {
      const absent = draw();
      const present = draw();
      writeFileSync(join(x.tree, present), 'forge printed no POSE line\n');
      for (const [where, value] of [['absent', absent], ['present without a POSE line', present]]) {
        const r = await cliRun(x.tree, ['dest', value, '--execute'], x.env);
        assertRetired(r, `a legacy log, ${what}, ${where}`, value);
        assert.deepEqual(x.bytes(), before, `a legacy log, ${what}, ${where}: tracker and pin as they were`);
      }
    }
  } finally { await x.done(); }
});

test('command line: a secret typed as forge\'s broadcast file (a base64url key, an upper-case API key, a JWT shape, a hyphen-joined mnemonic; absent, or present and not JSON) is refused without showing it, forge\'s broadcast file named as the position, nothing written; the same run is then recorded', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const run = (file) => [x.w.step, x.log, '--broadcast', file, '--execute'];
    for (const [what, draw] of PATH_SECRETS) {
      const absent = draw();
      const present = draw();
      writeFileSync(join(x.tree, present), 'not JSON\n');
      for (const [where, value] of [['absent', absent], ['present and not JSON', present]]) {
        const r = await cliRun(x.tree, run(value), x.env);
        assertNotShown(r, value, `--broadcast, ${what}, ${where}`);
        assert.match(r.stderr, BROADCAST_POSITION, `--broadcast, ${what}, ${where}: the refusal names the position (stderr: ${veil(r.stderr, value)})`);
        assert.deepEqual(x.bytes(), before, `--broadcast, ${what}, ${where}: tracker and pin as they were`);
      }
    }
    const ok = await cliRun(x.tree, run(x.own), x.env);
    assert.equal(ok.status, 0, `control: the same run with its own forge file, exit 0 (stderr: ${ok.stderr})`);
  } finally { await x.done(); }
});

// R2b-2k, ruling 5: the legacy steps are retired, refused before their log is read: the legacy log under a folder holding
// a secret now asserts that refusal, the folder never shown, and logs/dest-run.log is given to a redeploy step.
test('command line: a log or a forge file is named by its basename only: under a folder holding a secret, the basename is named and the folder never shown (redeploy log, --broadcast; a legacy log is refused as retired, the folder never shown); logs/dest-run.log is named as dest-run.log, a forge file under broadcast/ by its file name; run-step\'s own log name, wrapper-0.json and run-latest.json stay named', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const logDir = x.env.PC_STEP_LOG_DIR;
    for (const [what, draw] of PATH_SECRETS) {
      const secret = draw();
      for (const [where, args, base, position] of [
        ['a redeploy log', [x.w.step, `${secret}/run.log`, '--broadcast', x.own, '--execute'], 'run.log', LOG_POSITION],
        ['--broadcast', [x.w.step, x.log, '--broadcast', `${secret}/wrapper-0.json`, '--execute'], 'wrapper-0.json', BROADCAST_POSITION],
      ]) {
        const r = await cliRun(x.tree, args, x.env);
        assert.equal(r.status, 2, `${where} under ${what}: exit 2 (stderr: ${veil(r.stderr, secret)})`);
        assert.match(r.stderr, REFUSED);
        const parts = partsShown(`${r.stdout}${r.stderr}`, secret);
        assert.equal(parts.length, 0, `${where} under ${what}: the folder is shown, ${parts.length} part(s) of it (stderr: ${veil(r.stderr, secret)})`);
        assert.ok(r.stderr.includes(base), `${where} under ${what}: the basename ${base} is named (stderr: ${veil(r.stderr, secret)})`);
        assert.match(r.stderr, position, `${where} under ${what}: the position is named`);
        assert.deepEqual(x.bytes(), before, `${where} under ${what}: tracker and pin as they were`);
      }
      const legacy = await cliRun(x.tree, ['dest', `${secret}/dest-run.log`, '--execute'], x.env);
      assertRetired(legacy, `a legacy log under ${what}`, secret);
      assert.deepEqual(x.bytes(), before, `a legacy log under ${what}: tracker and pin as they were`);
    }
    for (const [what, args, base, folder] of [
      ['logs/dest-run.log', [x.w.step, join('logs', 'dest-run.log'), '--broadcast', x.own, '--execute'], 'dest-run.log', 'logs/'],
      ['wrapper-0.json under broadcast/', [x.w.step, x.log, '--broadcast', join('broadcast', 'RedeployDest.s.sol', String(ARBITRUM), 'wrapper-0.json'), '--execute'], 'wrapper-0.json', 'RedeployDest.s.sol/'],
      ['run-latest.json under broadcast/', [x.w.step, x.log, '--broadcast', join('broadcast', 'RedeployDest.s.sol', String(ARBITRUM), 'run-latest.json'), '--execute'], 'run-latest.json', 'RedeployDest.s.sol/'],
    ]) {
      const r = await cliRun(x.tree, args, x.env);
      assert.equal(r.status, 2, `control: ${what}, exit 2 (stderr: ${r.stderr})`);
      assert.ok(r.stderr.includes(base), `control: ${what} is named as ${base} (stderr: ${r.stderr})`);
      assert.ok(!r.stderr.includes(folder), `control: ${what}: its folder ${folder} is not named (stderr: ${r.stderr})`);
    }
    const real = `${new Date().toISOString().replace(/:/g, '')}-${x.w.step}-${ARBITRUM}-broadcast.log`;
    writeLog(logDir, real, logText(x.w), 0o644);
    const named = await cliRun(x.tree, [x.w.step, join(logDir, real), '--broadcast', x.own, '--execute'], x.env);
    assert.equal(named.status, 2, `control: run-step's own log with mode 644, exit 2 (stderr: ${named.stderr})`);
    assert.ok(named.stderr.includes(real), `control: run-step's own log name is named (stderr: ${named.stderr})`);
    assert.deepEqual(x.bytes(), before, 'control: tracker and pin as they were');
  } finally { await x.done(); }
});

// ------------------------------------------------ R2b-2h: each recorded transaction's receipt is read at the step
// Reviews of R2b-2f (6820af06: the code review's minor 4, the security review's Low): the writer recorded a step's
// transactions without reading their receipts, so a reverted configuration call was found only at phase 9, when
// record-generation refused the record. Lead's ruling 5: before anything is written, update-tracker-set reads on chain the
// receipt of each transaction it records and refuses one whose status is not 1, or that has no receipt or no status,
// naming the step and the transaction's position, never a value (no hash, no address, not the status as the chain gave
// it). The position is the transaction's place in the list the step's generations entry records (sorted by nonce; forge's
// file lists them in the same order here), named as record-generation names it, txs[<i>] counted from 0, or in words,
// "transaction <i + 1> of <n>" or "the first, second or third transaction". Forge's file carries receipts too; they are
// leads like its hashes and never count.
const ORDINALS = [['first', '1st'], ['second', '2nd'], ['third', '3rd']];
const txPosition = (i, n) => new RegExp(`txs\\[${i}\\]|\\btransaction ${i + 1} of ${n}\\b|\\b(?:${ORDINALS[i].join('|')}) (?:recorded )?transaction\\b`, 'i');
const RECEIPT_REASON = /receipt|status|revert/i;

/** Two more transactions of the step after its CREATE: calls by the signer at N + 1 and N + 2, mined in the next block,
 *  cited by forge's file (whose receipts say status 1), each with a receipt of status 1 on chain. Returns the three
 *  hashes in nonce order; the log's range is then [N, N + 3). */
function withTwoCalls(w) {
  const calls = [hash(), hash()];
  calls.forEach((h, j) => {
    const nonce = w.N + 1 + j;
    w.chain.txs[lc(h)] = { ...txOf({ hash: h, from: w.S, nonce, chainId: w.k.chain, block: w.block + 1 }), to: lc(w.NEW), transactionIndex: hex(1 + j) };
    const receipt = { ...receiptOf({ hash: h, from: w.S, contractAddress: w.NEW, block: w.block + 1 }), contractAddress: null, to: lc(w.NEW), transactionIndex: hex(1 + j) };
    w.chain.receipts[lc(h)] = receipt;
    w.broadcast.transactions.push({
      ...structuredClone(w.broadcast.transactions[0]), hash: h, transactionType: 'CALL', contractName: null, contractAddress: w.NEW,
      function: 'setPolicyManager(address)', transaction: { ...w.broadcast.transactions[0].transaction, nonce: hex(nonce), to: lc(w.NEW) },
    });
    w.broadcast.receipts.push(structuredClone(receipt));
  });
  w.chain.nonce = w.N + 3;
  return [w.H, ...calls];
}

/** A refusal of the receipt of transaction i of n: about the receipt, nothing written, the step and the position i named
 *  (no other position), no run of 16 hex digits (no hash, no address) and not the status as the chain gave it. */
function assertReceiptRefused(r, step, i, n, status, what) {
  assertRefused(r, RECEIPT_REASON, what);
  const m = r.error.message;
  assert.ok(m.includes(step), `${what}: the refusal names the step ${step} (got: ${masked(m)})`);
  assert.match(m, txPosition(i, n), `${what}: the refusal names the position of the transaction, txs[${i}] of ${n} (got: ${masked(m)})`);
  for (let j = 0; j < n; j++) if (j !== i) assert.doesNotMatch(m, txPosition(j, n), `${what}: the refusal names another position, txs[${j}] (got: ${masked(m)})`);
  assert.doesNotMatch(m, /[0-9a-fA-F]{16}/, `${what}: the refusal shows a value, a run of 16 hex digits (a hash, an address): ${masked(m)}`);
  if (typeof status === 'string') assert.ok(!m.includes(status), `${what}: the refusal shows the status as the chain gave it (got: ${masked(m)})`);
}

test('a step whose CREATE has a receipt with status 0 on chain is refused, the step and txs[0] named, never a value, nothing written; forge\'s file saying status 1 does not count (R2b-2h, ruling 5)', async () => {
  const w = world('src-wrap');
  w.chain.receipts[lc(w.H)].status = '0x0';
  assert.equal(w.broadcast.receipts[0].status, '0x1', 'fixture: forge\'s file says status 1');
  assertReceiptRefused(await attempt(w), 'src-wrap', 0, 1, '0x0', 'the CREATE reverted on chain');
});

// [what, the position of the transaction whose receipt is changed, the change, the status as the chain gives it]
const RECEIPT_CASES = [
  ['the second transaction, a configuration call, reverted (status 0)', 1, (rc) => { rc.status = '0x0'; }, '0x0'],
  ['the second transaction has the status 2', 1, (rc) => { rc.status = '0x2'; }, '0x2'],
  ['the second transaction has a receipt without a status', 1, (rc) => { delete rc.status; }, null],
  ['the second transaction has a receipt whose status is null', 1, (rc) => { rc.status = null; }, null],
  ['the third transaction has no receipt (the chain answers null)', 2, 'absent', null],
  ['the first transaction has a status of 0x and 64 hex digits', 0, (rc, v) => { rc.status = v; }, 'hex'],
];
for (const [what, i, change, status] of RECEIPT_CASES) {
  test(`a step of three transactions is refused when ${what}: the step and txs[${i}] named, never a value, nothing written; forge's file saying status 1 does not count (R2b-2h, ruling 5)`, async () => {
    for (const step of ['src-wrap', 'dest-wrap-sgd']) {
      const w = world(step);
      const hashes = withTwoCalls(w);
      const v = status === 'hex' ? `0x${hexRun(32)}` : status;
      if (change === 'absent') delete w.chain.receipts[lc(hashes[i])];
      else change(w.chain.receipts[lc(hashes[i])], v);
      assert.equal(w.broadcast.receipts[i].status, '0x1', 'fixture: forge\'s file says status 1');
      assertReceiptRefused(await attempt(w, { log: { nonceAfter: w.N + 3 } }), step, i, 3, v, `${step}, ${what}`);
    }
  });
}

test('control: a step of three transactions whose receipts all have status 1 is recorded, the three in nonce order (R2b-2h)', async () => {
  for (const step of ['src-wrap', 'dest-wrap-sgd']) {
    const w = world(step);
    const hashes = withTwoCalls(w);
    const r = await attempt(w, { log: { nonceAfter: w.N + 3 } });
    assert.ok(!r.error, `${step}: accepted (refused: ${r.error && masked(r.error.message)})`);
    const g = r.result.tracker.generations.at(-1);
    assert.deepEqual(g.txs.map((t) => [lc(t.tx), t.nonce]), hashes.map((h, j) => [lc(h), w.N + j]), `${step}: the three transactions recorded in nonce order`);
    eqAddr(r.result.pin.successor[w.k.chain][w.k.name], w.NEW, `${step}: the successor in the pin`);
  }
});

test('command line: a step whose transaction reverted on chain is refused, exit 2, the step and txs[0] named, no value on stdout or stderr, nothing written; the same run with status 1 is then recorded (R2b-2h, ruling 5)', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const receipt = x.w.chain.receipts[lc(x.w.H)];
    receipt.status = '0x0';
    const args = [x.w.step, x.log, '--broadcast', x.own, '--execute'];
    const r = await cliRun(x.tree, args, x.env);
    assert.equal(r.status, 2, `exit 2 (stdout: ${masked(r.stdout).slice(0, 200)}; stderr: ${masked(r.stderr)})`);
    assert.match(r.stderr, REFUSED);
    assert.match(r.stderr, RECEIPT_REASON, `the refusal is about the receipt (stderr: ${masked(r.stderr)})`);
    assert.ok(r.stderr.includes(x.w.step), `the refusal names the step ${x.w.step} (stderr: ${masked(r.stderr)})`);
    assert.match(r.stderr, txPosition(0, 1), `the refusal names the position txs[0] (stderr: ${masked(r.stderr)})`);
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, /[0-9a-fA-F]{16}/, `no value on stdout or stderr: ${masked(r.stderr)}`);
    assert.deepEqual(x.bytes(), before, 'tracker and pin as they were');
    receipt.status = '0x1';
    const ok = await cliRun(x.tree, args, x.env);
    assert.equal(ok.status, 0, `control: the same run with status 1, exit 0 (stderr: ${ok.stderr})`);
    eqAddr(JSON.parse(readFileSync(join(x.tree, PIN_REL), 'utf8')).successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'control: the successor in the pin');
  } finally { await x.done(); }
});

// ------------------------------------- R2b-2k, ruling 4: forge's leads are lower-cased before duplicates are removed
// N3 of the R2b-2h security review: the leads were deduplicated by exact string, so the same hash given in two letter
// cases was read twice, recorded twice in txs, and counted twice in the "of n" of a refusal. Lead's ruling 4: leads are
// lower-cased before duplicates are removed; such a hash is read once on chain, recorded once, counted once. The stub
// chain answers a hash in any case (it looks it up lower-cased), as a node does; it keeps a list of the reads.
const hexCase = (h, f) => `0x${h.slice(2).split('').map(f).join('')}`;
const upperHash = (h) => hexCase(h, (c) => c.toUpperCase());
const alternateHash = (h) => hexCase(h, (c, i) => (i % 2 ? c.toUpperCase() : c.toLowerCase()));
/** forge's file cites transaction i of its list again, once per letter case in `forms`. */
function citedAgain(w, i, forms) {
  const t = w.broadcast.transactions[i];
  for (const form of forms) w.broadcast.transactions.push({ ...structuredClone(t), hash: form(t.hash) });
}
const readsOf = (w, method, h) => w.chain.reads.filter(([m, p]) => m === method && lc(p) === lc(h)).length;

test('forge\'s leads are lower-cased before duplicates are removed: the CREATE\'s hash given in lower, upper and mixed case is read once on chain (one eth_getTransactionByHash, one eth_getTransactionReceipt) and recorded once (R2b-2k, ruling 4)', async () => {
  for (const step of ['src-wrap', 'dest-wrap-sgd']) {
    const w = world(step);
    assert.notEqual(upperHash(w.H), lc(w.H), 'fixture: the hash holds a letter, so its two cases differ');
    citedAgain(w, 0, [upperHash, alternateHash]);
    w.chain.reads = [];
    const r = await attempt(w);
    assert.ok(!r.error, `${step}: accepted (refused: ${r.error && masked(r.error.message)})`);
    const g = r.result.tracker.generations.at(-1);
    assert.deepEqual(g.txs.map((t) => [lc(t.tx), t.nonce]), [[lc(w.H), w.N]], `${step}: the transaction recorded once, not ${g.txs.length} times`);
    assert.equal(readsOf(w, 'eth_getTransactionByHash', w.H), 1, `${step}: the transaction read once on chain`);
    assert.equal(readsOf(w, 'eth_getTransactionReceipt', w.H), 1, `${step}: its receipt read once on chain`);
  }
});

test('a step of three transactions whose second is cited again in upper case records the three once each, in nonce order, each read once (R2b-2k, ruling 4)', async () => {
  for (const step of ['src-wrap', 'dest-wrap-sgd']) {
    const w = world(step);
    const hashes = withTwoCalls(w);
    citedAgain(w, 1, [upperHash]);
    w.chain.reads = [];
    const r = await attempt(w, { log: { nonceAfter: w.N + 3 } });
    assert.ok(!r.error, `${step}: accepted (refused: ${r.error && masked(r.error.message)})`);
    const g = r.result.tracker.generations.at(-1);
    assert.deepEqual(g.txs.map((t) => [lc(t.tx), t.nonce]), hashes.map((h, j) => [lc(h), w.N + j]), `${step}: three transactions recorded once each, in nonce order (got ${g.txs.length})`);
    for (const h of hashes) {
      assert.equal(readsOf(w, 'eth_getTransactionByHash', h), 1, `${step}: each transaction read once on chain`);
      assert.equal(readsOf(w, 'eth_getTransactionReceipt', h), 1, `${step}: each receipt read once on chain`);
    }
  }
});

test('a refused receipt counts a hash cited in two letter cases once in "of n": txs[0] of 1 for a CREATE cited twice, txs[2] of 3 for the third of three cited twice (R2b-2k, ruling 4)', async () => {
  for (const step of ['src-wrap', 'dest-wrap-sgd']) {
    const one = world(step);
    citedAgain(one, 0, [upperHash]);
    one.chain.receipts[lc(one.H)].status = '0x0';
    const r1 = await attempt(one);
    assertReceiptRefused(r1, step, 0, 1, '0x0', `${step}, the CREATE cited twice, reverted`);
    assert.match(r1.error.message, /\bof 1\b/, `${step}, the CREATE cited twice: counted once, "of 1" (got: ${masked(r1.error.message)})`);
    assert.doesNotMatch(r1.error.message, /\bof 2\b/, `${step}, the CREATE cited twice: not counted twice (got: ${masked(r1.error.message)})`);
    const three = world(step);
    const hashes = withTwoCalls(three);
    citedAgain(three, 2, [upperHash]);
    three.chain.receipts[lc(hashes[2])].status = '0x0';
    const r3 = await attempt(three, { log: { nonceAfter: three.N + 3 } });
    assertReceiptRefused(r3, step, 2, 3, '0x0', `${step}, the third of three cited twice, reverted`);
    assert.match(r3.error.message, /\bof 3\b/, `${step}, the third of three cited twice: counted once, "of 3" (got: ${masked(r3.error.message)})`);
    assert.doesNotMatch(r3.error.message, /\bof 4\b/, `${step}, the third of three cited twice: not counted twice (got: ${masked(r3.error.message)})`);
  }
});

// ---------------------------------------------------- R2b-2k, ruling 5: the legacy PoseDurcie steps are retired
// N2 of the R2b-2h security review: the legacy steps (LEGACY in the script at 83abb7d: source, dest and three more)
// replaced tracker addresses from a log's POSE lines without reading the chain or any receipt. Lead's ruling 5 and its
// ruling on it (2026-12-12): they are retired and the script keeps no list of their ids. On the command line every step
// outside STEPS (pin and seal-source aside) is refused, exit 2, nothing on stdout, nothing read or written, with one
// constant text that says PoseDurcie steps are no longer recorded and the redeploy steps record through chain reads, and
// never echoes the step. The tests drive "source", "dest", a step id drawn at run time (letters only) and other steps
// outside STEPS (src-unknown, 64 hex digits, a base64url key, a step typed with an em dash). A log that is a named pipe
// without a writer, and a tracker that is a folder, witness that nothing is read: reading either would block or fail.
const unknownStepId = () => drawFrom(LOWER, 12);
// every POSE name the source and dest steps read (LEGACY at 83abb7d), so that one log is accepted by both of them today
const LEGACY_POSE_NAMES = ['IDS', 'CREDS', 'SEAL', 'EXTRACTOR', 'MANAGER', 'REQUIRED', 'BINDING', 'VALIDATOR', 'WRAP_SRC', 'SRC_ADAPTER_FX',
  'RETURN_RECEIVER', 'WRAP_DST', 'WRAP_EUR', 'RECV_ADAPTER_EUR'];
const RETIRED = [/PoseDurcie/, /no longer recorded/i, /redeploy steps?/i, /chain reads?|reads? on (?:the )?chain|read on chain/i];
/** A step outside STEPS refused with the one text: exit 2, nothing on stdout, the text on stderr, no part of `secret`. */
function assertRetired(r, what, secret = null) {
  const v = (s) => (secret ? veil(String(s ?? ''), secret) : masked(String(s ?? '')));
  assert.equal(r.status, 2, `${what}: exit 2 (signal ${r.signal ?? 'none'}; stdout: ${v(r.stdout).slice(0, 200)}; stderr: ${v(r.stderr)})`);
  assert.equal(r.stdout, '', `${what}: nothing on stdout (got: ${v(r.stdout).slice(0, 200)})`);
  assert.match(r.stderr, REFUSED, `${what}: a refusal on stderr (${v(r.stderr)})`);
  for (const re of RETIRED) assert.match(r.stderr, re, `${what}: the refusal says ${re} (stderr: ${v(r.stderr)})`);
  if (secret) {
    for (const [stream, text] of [['stdout', r.stdout], ['stderr', r.stderr]]) {
      const parts = partsShown(text, secret);
      assert.equal(parts.length, 0, `${what}: ${stream} shows ${parts.length} part(s) of the value: ${v(text)}`);
    }
  }
}

test('command line: a legacy PoseDurcie step (source, dest) and any other step outside STEPS (a letters-only id drawn at run time, src-unknown, 64 hex digits, a base64url key, a step with an em dash) is refused, exit 2, nothing on stdout, one constant text saying PoseDurcie steps are no longer recorded and the redeploy steps record through chain reads, the step never echoed, whatever follows it (a log of POSE lines with or without --execute, a log without one, an absent log, a secret as the log, --broadcast, no log); nothing is read or written (R2b-2k, ruling 5)', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const bytes = () => ({ t: readFileSync(join(tree, TRACKER_REL)), p: readFileSync(join(tree, PIN_REL)) });
    const before = bytes();
    const good = join(tree, 'pose-run.log');
    writeFileSync(good, ['== Logs ==', ...LEGACY_POSE_NAMES.map((n) => `  POSE ${n}=${addr()}`), ''].join('\n'));
    const bare = join(tree, 'no-pose.log');
    writeFileSync(bare, 'forge printed no POSE line\n');
    const hexLog = hexRun(32);
    const keyLog = notAnOption(base64Unpadded);
    const texts = new Set();
    const drawn = unknownStepId();
    assert.match(drawn, /^[a-z]{12}$/, 'fixture: twelve letters without a hyphen, so neither a step of STEPS (each holds one) nor pin or seal-source');
    for (const step of ['source', 'dest', drawn]) {
      for (const [what, args, secret] of [
        ['a log of POSE lines, --execute', [step, good, '--execute'], null],
        ['a log of POSE lines, without --execute', [step, good], null],
        ['a log without a POSE line', [step, bare, '--execute'], null],
        ['an absent log under a folder', [step, join('logs', 'dest-run.log'), '--execute'], null],
        ['a log named by 64 hex digits, absent', [step, hexLog, '--execute'], hexLog],
        ['a log named by a base64url key, absent', [step, keyLog, '--execute'], keyLog],
        ['a log and --broadcast', [step, good, '--broadcast', 'wrapper-0.json', '--execute'], null],
        ['no log', [step], null],
        ['no log, --execute', [step, '--execute'], null],
      ]) {
        const label = `${step === drawn ? 'a drawn step id' : step}, ${what}`;
        const r = cli(tree, args);
        assertRetired(r, label, secret);
        if (step === drawn) assert.ok(!`${r.stdout}${r.stderr}`.includes(drawn), `${label}: the step is never echoed`);
        assert.deepEqual(bytes(), before, `${label}: tracker and pin as they were`);
        texts.add(r.stderr);
      }
    }
    for (const [what, step] of [
      ['src-unknown', 'src-unknown'],
      ['64 hex digits', hexRun(32)],
      ['0x and 64 hex digits', `0x${hexRun(32)}`],
      ['a base64url key', notAnOption(base64Unpadded)],
      ['a step with an em dash', `dest${EM_DASH}wrap${EM_DASH}sgd`],
    ]) {
      for (const args of [[step], [step, good, '--execute']]) {
        const label = `${what}${args.length > 1 ? ', a log of POSE lines, --execute' : ''}`;
        const r = cli(tree, args);
        assertRetired(r, label, step);
        assert.deepEqual(bytes(), before, `${label}: tracker and pin as they were`);
        texts.add(r.stderr);
      }
    }
    const fifo = join(tree, 'pose-pipe.log');
    assert.equal(spawnSync('mkfifo', [fifo]).status, 0, 'fixture: a named pipe');
    const piped = spawnSync(process.execPath, [join(tree, 'examples', 'corridor-fx', 'update-tracker-set.mjs'), 'dest', fifo, '--execute'],
      { cwd: tree, encoding: 'utf8', env: childEnv(), timeout: 10000 });
    assertRetired(piped, 'dest, a log that is a named pipe without a writer (a read would block)');
    texts.add(piped.stderr);
    assert.deepEqual(bytes(), before, 'dest, a named pipe: tracker and pin as they were');
    rmSync(join(tree, TRACKER_REL));
    mkdirSync(join(tree, TRACKER_REL));
    const folder = cli(tree, ['dest', good, '--execute']);
    assertRetired(folder, 'dest, a log of POSE lines, the tracker a folder (a read would fail)');
    texts.add(folder.stderr);
    assert.equal(texts.size, 1, `one constant text for every step outside STEPS, whatever follows it (got ${texts.size}: ${[...texts].map(masked).join(' | ')})`);
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('control: the redeploy steps and pin still run beside the steps refused outside STEPS: pin --execute writes the pin, and a redeploy step is recorded from its chain reads (R2b-2k, ruling 5)', async () => {
  const tree = treeCopy();
  try {
    const r = cli(tree, ['pin', '--execute']);
    assert.equal(r.status, 0, `pin --execute, exit 0 (stderr: ${r.stderr})`);
    assert.ok(existsSync(join(tree, PIN_REL)), 'the pin file written');
  } finally { rmSync(tree, { recursive: true, force: true }); }
  const x = await wrapperSgdRun();
  try {
    const ok = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], x.env);
    assert.equal(ok.status, 0, `${x.w.step}, exit 0 (stderr: ${ok.stderr})`);
    eqAddr(JSON.parse(readFileSync(join(x.tree, PIN_REL), 'utf8')).successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'the successor in the pin');
  } finally { await x.done(); }
});

// -------------------------------- R2b-2h: corridor-env names its own names, and an empty argument is named as ""
// Review f250f574, minor 2: corridor-env accepts and exports PAYER and BENEFICIARY, but the shared rule called them not
// name-shaped, so `--extra PAYER=<a value that is not an address>` blamed a valid name and named no pair. Lead's ruling
// 3: every name corridor-env exports is named in its refusals; an environment name without an underscore is name-shaped
// there when it is one of corridor-env's own names. The list is taken from corridor-env, not typed here: the names it
// prints as export lines on its stdout, run on the frozen tracker without a flag and with --redeploy on a pin whose every
// successor is recorded. PAYER and BENEFICIARY, the two without an underscore, must be in it. A near miss (PAYERS,
// XPAYER, BENEFICIARYS, PAYER2) or an upper-case key without an underscore is not one of corridor-env's names and stays
// withheld.
const pinAllRecorded = () => {
  const p = pinFixture();
  for (const c of [SEPOLIA, ARBITRUM]) for (const n of Object.keys(p.successor[c])) p.successor[c][n] = addr();
  return p;
};
function ownNames(tree) {
  const names = new Set();
  for (const args of [[], ['--redeploy']]) {
    const r = envCli(tree, args);
    assert.equal(r.status, 0, `fixture: corridor-env ${args.join(' ')} prints its exports (stderr: ${r.stderr})`);
    for (const [k] of exportsOf(r.stdout)) names.add(k);
  }
  return [...names];
}
const ENV_REFUSED = /^corridor-env: refused: /m;
const NOT_NAME_SHAPED = /not name-shaped/;

test('corridor-env names PAYER and BENEFICIARY, its own names without an underscore, in a refusal (exit 2, nothing printed): bare after --extra, NAME=, NAME=<39 hex digits>, NAME=<64 hex digits> with the value withheld, NAME=<address> before --extra (R2b-2h, ruling 3)', () => {
  const tree = treeCopy({ pin: pinAllRecorded() });
  try {
    for (const name of ['PAYER', 'BENEFICIARY']) {
      const a = addr();
      const v = `0x${hexRun(32)}`;
      const cases = [
        ['bare, after --extra', ['--extra', name], `"${name}"`],
        ['with an empty value, after --extra', ['--extra', `${name}=`], `"${name}="`],
        ['with an address one hex digit short, after --extra', ['--extra', `${name}=${a.slice(0, 41)}`], `"${name}"=<value withheld>`],
        ['with 0x and 64 hex digits, after --redeploy and --extra', ['--redeploy', '--extra', `${name}=${v}`], `"${name}"=<value withheld>`],
        ['with an address, before --extra', [`${name}=${a}`], `"${name}=${a}"`],
      ];
      for (const [what, args, text] of cases) {
        const r = envCli(tree, args);
        assert.equal(r.status, 2, `${name} ${what}: exit 2 (stdout: ${masked(r.stdout).slice(0, 160)})`);
        assert.equal(r.stdout, '', `${name} ${what}: nothing printed on stdout`);
        assert.match(r.stderr, ENV_REFUSED, `${name} ${what}: a refusal on stderr`);
        assert.ok(r.stderr.includes(text), `${name} ${what}: the refusal names it as ${text} (stderr: ${masked(r.stderr)})`);
        assert.doesNotMatch(r.stderr, NOT_NAME_SHAPED, `${name} ${what}: the refusal does not blame a name corridor-env exports (stderr: ${masked(r.stderr)})`);
        assert.equal(partsShown(r.stderr, v).length, 0, `${name} ${what}: no run of 16 hex digits of the 64-hex value (stderr: ${masked(r.stderr)})`);
      }
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('corridor-env names every name it exports, the list read from its own export lines (without a flag and with --redeploy, PAYER and BENEFICIARY among them), in the refusal of NAME=<not an address> after --extra (R2b-2h, ruling 3)', () => {
  const tree = treeCopy({ pin: pinAllRecorded() });
  try {
    const names = ownNames(tree);
    for (const n of ['PAYER', 'BENEFICIARY', 'WRAP_SRC', 'LZ_ENDPOINT_V2', 'MODEL_WRAP_SGD', 'NEW_WRAP_SGD']) {
      assert.ok(names.includes(n), `fixture: corridor-env exports ${n} (read: ${names.join(', ')})`);
    }
    assert.ok(names.length >= 40, `fixture: ${names.length} names read from corridor-env's export lines`);
    for (const name of names) {
      const r = envCli(tree, ['--extra', `${name}=${addr().slice(0, 41)}`]);
      assert.equal(r.status, 2, `${name}=<39 hex digits>: exit 2 (stdout: ${masked(r.stdout).slice(0, 160)})`);
      assert.equal(r.stdout, '', `${name}=<39 hex digits>: nothing printed on stdout`);
      assert.ok(r.stderr.includes(`"${name}"=<value withheld>`), `${name}=<39 hex digits>: the refusal names "${name}"=<value withheld> (stderr: ${masked(r.stderr)})`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('control: corridor-env withholds a near miss of its own names and an upper-case key without an underscore (PAYERS, XPAYER, BENEFICIARYS, PAYER2, 40 characters), bare or before "=", the shape it misses said', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const word of ['PAYERS', 'XPAYER', 'BENEFICIARYS', 'PAYER2', apiKey()]) {
      const short = `${word}=${addr().slice(0, 41)}`;
      const before = `${word}=${addr()}`;
      for (const [args, arg, reason] of [
        [['--extra', word], word, /a bare argument that is not name-shaped/],
        [['--extra', short], short, PAIR_SHAPE_REASON],
        [[before], before, PAIR_SHAPE_REASON],
      ]) assertArgumentWithheld(envCli(tree, args), args, arg, reason);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('corridor-env names an empty argument as "" (a quoted variable left unset): before --extra, after --redeploy, after --extra, after a good pair (exit 2, nothing printed; R2b-2h, ruling 4)', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    for (const args of [[''], ['--redeploy', ''], ['--extra', ''], ['--extra', `EXTRA_ONE=${addr()}`, '']]) {
      const r = envCli(tree, args);
      assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
      assert.equal(r.stdout, '', `${JSON.stringify(args)}: nothing printed on stdout`);
      assert.match(r.stderr, ENV_REFUSED, `${JSON.stringify(args)}: a refusal on stderr`);
      assert.ok(r.stderr.includes('""'), `${JSON.stringify(args)}: the empty argument is named as "" (stderr: ${r.stderr})`);
      assert.doesNotMatch(r.stderr, /withheld/i, `${JSON.stringify(args)}: nothing is withheld from an empty argument (stderr: ${r.stderr})`);
    }
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('apply(): an empty step is refused as an unknown step named "" (R2b-2h, ruling 4)', async () => {
  const r = await tryApply({ step: '' });
  assertRefused(r, /unknown step/, 'apply(), the empty step');
  assert.ok(r.error.message.includes('""'), `apply(), the empty step: named as "" (got: ${r.error.message})`);
  assert.doesNotMatch(r.error.message, /withheld/i, `apply(), the empty step: nothing is withheld (got: ${r.error.message})`);
});

// ------------------------------------ R2b-2h: rulings 1 and 2 on both command lines (security review f250f574, S2, S3)
// A lower-case key with digits (a UUID starting with a letter, an alphanumeric token, a passphrase with a digit group) was
// kebab, and a short padded base64url whose part before "=" had the mixed shape with digits was a pair; both were printed
// whole where a step, a bare word or a pair goes. Each is drawn at run time; for the base64url the part before "=" is the
// value that may not be shown.
const uuidKey = () => {
  for (;;) {
    const h = randomBytes(16).toString('hex');
    const u = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    if (/^[a-f]/.test(u)) return u;
  }
};
const alnumToken = (n) => withoutHexRun(() => drawFrom(LOWER, 1) + drawFrom(LOWER + DIGITS, n - 2) + drawFrom(DIGITS, 1));
const digitPassphrase = () => withoutHexRun(() => [drawFrom(LOWER, 5), drawFrom(LOWER, 6), drawFrom(DIGITS, 3), drawFrom(LOWER, 4)].join('-'));
const MIXED_WITH_DIGITS = /^[A-Za-z]+(?:[_-][A-Za-z0-9]+)+$/;
const shortBase64url = (bytes) => withoutHexRun(() => {
  for (;;) {
    const body = randomBytes(bytes).toString('base64url');
    if (MIXED_WITH_DIGITS.test(body) && /[0-9]/.test(body)) return body + '='.repeat((3 - (bytes % 3)) % 3);
  }
});
// [what, draw]
const LOWER_KEYS = [
  ['a lower-case UUID key starting with a letter', uuidKey],
  ['a lower-case alphanumeric token of 32 characters', () => alnumToken(32)],
  ['a short passphrase with a digit group', digitPassphrase],
  ['a padded base64url of 16 bytes ending in "==", its part before "=" of the mixed shape with a digit', () => shortBase64url(16)],
  ['a padded base64url of 20 bytes ending in "=", its part before "=" of the mixed shape with a digit', () => shortBase64url(20)],
];
const bodyOf = (s) => s.replace(/=+$/, '');

// R2b-2k, lead's ruling on ruling 5: on the command line such a step is refused with the one constant text of a step
// outside STEPS (it need not say "withheld"), and src-unknown is no longer named; apply() is unchanged.
test('command line: an unknown step that is a lower-case key with digits or a short padded base64url is refused with the one constant text of a step outside STEPS, never shown, with or without a log, nothing written; apply() withholds it, "withheld" said; src-unknown is refused like any step outside STEPS (R2b-2h, rulings 1 and 2; R2b-2k)', async () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const bytes = () => ({ t: readFileSync(join(tree, TRACKER_REL)), p: readFileSync(join(tree, PIN_REL)) });
    const before = bytes();
    const log = join(tree, 'absent.log');
    for (const [form, draw] of LOWER_KEYS) {
      for (const argsOf of [(s) => [s], (s) => [s, '--execute'], (s) => [s, log, '--execute']]) {
        const step = draw();
        assertRetired(cli(tree, argsOf(step)), `the unknown step, ${form}`, bodyOf(step));
        assert.deepEqual(bytes(), before, `the unknown step, ${form}: tracker and pin as they were`);
      }
      const step = draw();
      const r = await tryApply({ step });
      assertRefused(r, /withheld/i, `apply(), the unknown step ${form}`);
      const parts = partsShown(r.error.message, bodyOf(step));
      assert.equal(parts.length, 0, `apply(), the unknown step ${form}: the reason shows ${parts.length} part(s) of it: ${veil(r.error.message, bodyOf(step))}`);
    }
    assertRetired(cli(tree, ['src-unknown', log, '--execute']), 'src-unknown, a name-shaped unknown step', 'src-unknown');
    assert.deepEqual(bytes(), before, 'src-unknown: tracker and pin as they were');
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test('corridor-env refuses a lower-case key with digits or a short padded base64url typed bare before --extra, after --redeploy, after --extra, after a good pair, or as a flag, without showing it (exit 2, nothing printed, "withheld" said); --bogus is still named (R2b-2h, rulings 1 and 2)', () => {
  const tree = treeCopy({ pin: pinFixture() });
  try {
    const positions = [
      ['bare, before --extra', (s) => [s]],
      ['bare, after --redeploy', (s) => ['--redeploy', s]],
      ['after --extra', (s) => ['--extra', s]],
      ['after a good pair', (s) => ['--extra', `EXTRA_ONE=${addr()}`, s]],
      ['as a flag --', (s) => [`--${s}`]],
    ];
    for (const [form, draw] of LOWER_KEYS) {
      for (const [where, argsOf] of positions) {
        const secret = draw();
        const r = envCli(tree, argsOf(secret));
        assertNotShown(r, bodyOf(secret), `corridor-env, ${form}, ${where}`, { refused: ENV_REFUSED });
        assert.equal(r.stdout, '', `corridor-env, ${form}, ${where}: nothing printed on stdout`);
      }
    }
    const r = envCli(tree, ['--bogus']);
    assert.equal(r.status, 2, `control: --bogus, exit 2 (stdout: ${r.stdout.slice(0, 160)})`);
    assert.ok(r.stderr.includes('--bogus'), `control: --bogus is named whole (stderr: ${r.stderr})`);
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

// ============================ R2b-2m, ruling 6: --broadcast given last, or followed by a "--" argument, needs a value
// Q3 of the R2b-2k security review: --broadcast took the next word as its file even when that word was another option
// ("--broadcast --execute" read --execute as forge's file, and swallowed it), and given last it was refused as "needs a
// file". Lead's ruling 6: --broadcast followed by a "--" argument, or given last, needs a value (exit 2), as the other
// options of these scripts do (check-bytecode-corridor's --reference and --out, fetch-corridor-deps' --pins and --root):
// the refusal names --broadcast and says it needs a value, never "unknown option", the word after it never shown,
// nothing read on chain, nothing printed on stdout, nothing written.
const NEEDS_VALUE = /\b(?:needs?|requires?|needing|wants?) (?:a |its )?value\b|\bwithout (?:a |its )?value\b|\bmissing (?:a |its )?value\b|\bno value\b/i;

test('command line: --broadcast given last, or followed by a "--" argument (--execute, --broadcast, a 64-hex or a base64url key after --), needs a value: exit 2, --broadcast named, never an unknown option, the word after it never shown, nothing read or written (R2b-2m, ruling 6)', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const hex = randomBytes(32).toString('hex');
    const key = withoutHexRun(() => { for (;;) { const v = randomBytes(32).toString('base64url'); if (!v.startsWith('-')) return v; } });
    const cases = [
      ['given last, after --execute', [x.w.step, x.log, '--execute', '--broadcast']],
      ['given last, without --execute', [x.w.step, x.log, '--broadcast']],
      ['followed by --execute', [x.w.step, x.log, '--broadcast', '--execute']],
      ['followed by --execute, before the step', ['--broadcast', '--execute', x.w.step, x.log]],
      ['followed by --broadcast <file>', [x.w.step, x.log, '--broadcast', '--broadcast', x.own, '--execute']],
      ['followed by -- and 64 hex digits', [x.w.step, x.log, '--broadcast', `--${hex}`, '--execute']],
      ['followed by -- and a base64url key', [x.w.step, x.log, '--broadcast', `--${key}`]],
      ['on pin, followed by --execute', ['pin', '--broadcast', '--execute']],
    ];
    for (const [what, args] of cases) {
      x.w.chain.reads = [];
      const r = await cliRun(x.tree, args, x.env);
      const shown = (s) => veil(veil(s, hex), key);
      assert.equal(r.status, 2, `${what}: exit 2 (stdout: ${shown(r.stdout).slice(0, 200)}; stderr: ${shown(r.stderr)})`);
      assert.match(r.stderr, REFUSED, `${what}: a refusal line (stderr: ${shown(r.stderr)})`);
      assert.ok(r.stderr.includes('--broadcast'), `${what}: the refusal names --broadcast (stderr: ${shown(r.stderr)})`);
      assert.match(r.stderr, NEEDS_VALUE, `${what}: the refusal says --broadcast needs a value (stderr: ${shown(r.stderr)})`);
      assert.doesNotMatch(r.stderr, /unknown option/, `${what}: refused as needing a value, not as an unknown option (stderr: ${shown(r.stderr)})`);
      for (const v of [hex, key]) assert.equal(partsShown(`${r.stdout}${r.stderr}`, v).length, 0, `${what}: stdout or stderr shows part of the word after --broadcast: ${shown(`${r.stdout}${r.stderr}`)}`);
      assert.equal(r.stdout, '', `${what}: nothing on stdout (stdout: ${shown(r.stdout).slice(0, 200)})`);
      assert.equal(x.w.chain.reads.length, 0, `${what}: refused before anything is read on chain (${x.w.chain.reads.length} read(s))`);
      assert.deepEqual(x.bytes(), before, `${what}: tracker and pin as they were`);
    }
  } finally { await x.done(); }
});

test('control: --broadcast <file> still records the named file\'s leads beside the refusals of ruling 6, wherever it stands (R2b-2m, ruling 6)', async () => {
  const x = await wrapperSgdRun();
  try {
    const r = await cliRun(x.tree, ['--broadcast', x.own, x.w.step, x.log, '--execute'], x.env);
    assert.equal(r.status, 0, `--broadcast <file> before the step, exit 0 (stderr: ${r.stderr})`);
    const p = JSON.parse(readFileSync(join(x.tree, PIN_REL), 'utf8'));
    eqAddr(p.successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'the successor in the pin');
  } finally { await x.done(); }
});

// ============================ R2b-2o, ruling 1 (T249): a node's text through scripts/demo/server-text.mjs
// update-tracker-set runs after every CREATE broadcast of R2-c with the operator's PC_RPC_ endpoints, which may be keyed
// provider URLs. rpc() quoted a node's text (the j.error.message of an answer, or the message of a fetch that failed)
// through its own short(): the URL it was given, then any http(s) URL with a lower-case scheme, became a host, and
// nothing else. A key segment or a query value echoed alone, the path with its query, the URL in upper case, a newline or
// another control character reached the refusal. Lead's ruling 1 (2026-12-13): short() goes through the one filter of
// the demo readers, as check-bytecode-corridor and run-step do: one textFilter() told each PC_RPC_ value the script uses
// and the URL passed to rpc(), printable() with this script's cut of 160 characters; the rest of the node's text is kept.
// Each endpoint is a local stub whose URL carries /v2/<segment>?apikey=<value>, both drawn at run time (24 letters and
// digits, no run of 16 hex digits). The node refuses one method with the text under test (the j.error.message sink); for
// the fetch sink the test's fetch fails for that method with the text as its message. Node's own fetch quotes the value
// it was given whole (measured on 20.20.2 and 26.11.1: "Failed to parse URL from <value>", "Request cannot be
// constructed from a URL that includes credentials: <value>"), which a command-line control below keeps covered; a fetch
// wrapped by an agent or a proxy may quote less, which the interposed fetch stands for.
const nodeKey = (n = 24) => withoutHexRun(() => drawFrom(UPPER + LOWER + DIGITS, n));
/** A keyed provider's path and query, to append to a stub's URL (which ends in "/"), and the two keys it carries, each
 *  of `n` characters. */
function keyed(n = 24) {
  const keys = { segment: nodeKey(n), value: nodeKey(n) };
  return { keys, suffix: `v2/${keys.segment}?apikey=${keys.value}` };
}
/** The windows of 8 characters of `key` (the filter's floor) that `text` shows, letter case aside. */
const keyParts = (text, key) => Array.from({ length: key.length - 7 }, (_, i) => lc(key.slice(i, i + 8)))
  .filter((w) => lc(text).includes(w));
/** The text with each key written <key> and each part of 8 characters or more of a key written <part of a key>,
 *  letter case aside. */
function withoutKeys(text, keys) {
  let t = String(text);
  for (const k of keys) {
    t = t.replace(new RegExp(k, 'gi'), '<key>');
    for (let n = k.length - 1; n >= 8; n--) {
      for (let i = 0; i + n <= k.length; i++) t = t.replace(new RegExp(k.slice(i, i + n), 'gi'), '<part of a key>');
    }
  }
  return t;
}
/** The text for a failure message: without keys, quoted as JSON, every other character outside printable ASCII written
 *  as its \uXXXX escape (a failure message must neither print a key nor reorder the terminal's line). */
const veilKeys = (text, keys) => JSON.stringify(withoutKeys(text, keys))
  .replace(/[^\x20-\x7e]/g, (c) => `\\u${c.codePointAt(0).toString(16).padStart(4, '0')}`);
const PRINTABLE = /^[\x20-\x7e]*$/;

// [what, the node's text as a function of the keys and of the URL the request was sent to, the words it keeps]
const NODE_TEXTS = [
  ['a bare key segment', (k) => `invalid project id ${k.segment}`, ['invalid project id']],
  ['a bare query value', (k) => `api key ${k.value} is not authorized`, ['api key', 'is not authorized']],
  ['the path with its query', (k) => `POST /v2/${k.segment}?apikey=${k.value} rejected by the gateway`, ['POST', 'rejected by the gateway']],
  ['the URL it was sent, in upper case', (k, sent) => `cannot route ${sent.toUpperCase()} today`, ['cannot route', 'today']],
  ['a newline, then a forged line', () => `upstream refused\nRUN-STEP exit=0 token=${'0'.repeat(32)}`, ['upstream refused']],
  ['an ESC sequence, U+0085, U+2028 and U+202E', () => ['quota', String.fromCodePoint(0x1b), '[2J exceeded', String.fromCodePoint(0x85), ' for', String.fromCodePoint(0x2028), ' this', String.fromCodePoint(0x202e), ' project'].join(''), ['quota', 'exceeded', 'project']],
];

/** Runs `run` with a fetch that fails, for a request of `method`, with a TypeError whose message is textOf(the URL it
 *  was given); any other request goes to Node's fetch. */
async function withFetchFailing(method, textOf, run) {
  const own = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    let asked = null;
    try { asked = JSON.parse(String(init?.body ?? '')).method; } catch { asked = null; }
    if (asked === method) return Promise.reject(new TypeError(textOf(String(input?.url ?? input))));
    return own(input, init);
  };
  try { return await run(); } finally { globalThis.fetch = own; }
}

/** apply() for src-wrap, its Sepolia endpoint keyed; the node's text reaches rpc() through `sink`: 'answer' (the
 *  node's j.error.message for `method`) or 'fetch' (the message of a fetch that fails for `method`). */
async function nodeTextRun(sink, method, textOf, n = 24) {
  const w = world('src-wrap');
  const { keys, suffix } = keyed(n);
  const said = (sent) => textOf(keys, sent);
  const go = () => attempt(w, { suffix: { [SEPOLIA]: suffix } });
  if (sink === 'answer') w.chain.errors = { [method]: said };
  const r = sink === 'answer' ? await go() : await withFetchFailing(method, said, go);
  return { r, keys };
}

/** A refusal quoting a node's text as the demo readers print it: no part of a key, no URL, the host named, printable
 *  ASCII only, the node's other words kept, nothing written. */
function assertNodeTextFiltered(r, keys, kept, what) {
  assertRefused(r, null, what);
  const m = r.error.message;
  const shown = veilKeys(m, keys);
  for (const k of keys) {
    const parts = keyParts(m, k);
    assert.equal(parts.length, 0, `${what}: the refusal shows ${parts.length} part(s) of a key, letter case aside: ${shown}`);
  }
  assert.doesNotMatch(m, /https?:\/\//i, `${what}: the refusal prints no URL: ${shown}`);
  assert.match(m, /127\.0\.0\.1/, `${what}: the refusal names the node by its host: ${shown}`);
  assert.match(m, PRINTABLE, `${what}: the refusal holds printable ASCII only, no newline or control character: ${shown}`);
  for (const k of kept) assert.ok(m.includes(k), `${what}: the refusal keeps the node's words "${k}": ${shown}`);
}

for (const [sink, where] of [['answer', 'its error answer (j.error.message)'], ['fetch', 'a failed fetch (the error\'s message)']]) {
  for (const method of ['eth_chainId', 'eth_getCode']) {
    for (const [what, textOf, kept] of NODE_TEXTS) {
      test(`apply(): a node's text to ${method} through ${where} carrying ${what} is printed through the demo readers' filter: no part of a key, no URL, printable ASCII only, the rest of the text kept, nothing written (R2b-2o, ruling 1)`, async () => {
        const { r, keys } = await nodeTextRun(sink, method, textOf);
        assertNodeTextFiltered(r, [keys.segment, keys.value], kept, `${sink}, ${method}, ${what}`);
      });
    }
  }
}

test('apply(): a path segment and a query value of exactly 8 characters (the floor), echoed bare, are withheld; the rest of the text kept (R2b-2o, ruling 1)', async () => {
  for (const sink of ['answer', 'fetch']) {
    const { r, keys } = await nodeTextRun(sink, 'eth_chainId', (k) => `project ${k.segment} with key ${k.value} is unknown`, 8);
    assertNodeTextFiltered(r, [keys.segment, keys.value], ['project', 'with key', 'is unknown'], `${sink}, two keys of 8 characters`);
  }
});

test('apply(): a key segment that straddles the cut of 160 characters is withheld before the text is cut: no part of it printed, the start of the text kept (R2b-2o, ruling 1)', async () => {
  for (const sink of ['answer', 'fetch']) {
    const { r, keys } = await nodeTextRun(sink, 'eth_chainId', (k) => `${'b'.repeat(150)} ${k.segment}`);
    assertRefused(r, null, `${sink}: a key from the 152nd character`);
    const parts = keyParts(r.error.message, keys.segment);
    assert.equal(parts.length, 0, `${sink}: the refusal shows ${parts.length} part(s) of the key: ${veilKeys(r.error.message, [keys.segment])}`);
    assert.ok(r.error.message.includes('b'.repeat(150)), `${sink}: the start of the text is kept: ${veilKeys(r.error.message, [keys.segment])}`);
  }
});

test('apply(): a node\'s text is cut at 160 characters, the first 160 printed and nothing past them (R2b-2o, ruling 1: existing behaviour, kept)', async () => {
  // a worked example: 150 "a", then the alphabet from B; the first 160 characters are the 150 "a" and B to K
  for (const sink of ['answer', 'fetch']) {
    const { r } = await nodeTextRun(sink, 'eth_chainId', () => `${'a'.repeat(150)}BCDEFGHIJKLMNOPQRSTUVWXYZ`);
    assertRefused(r, null, `${sink}: a text of 175 characters`);
    assert.ok(r.error.message.includes(`${'a'.repeat(150)}BCDEFGHIJK`), `${sink}: the first 160 characters are printed: ${r.error.message}`);
    assert.ok(!r.error.message.includes('BCDEFGHIJKL'), `${sink}: nothing past the 160th character: ${r.error.message}`);
  }
});

test('apply(): a node\'s text quoting the URL it was sent, as given, prints the host in its place (R2b-2o, ruling 1: existing behaviour, kept)', async () => {
  for (const sink of ['answer', 'fetch']) {
    const { r, keys } = await nodeTextRun(sink, 'eth_chainId', (k, sent) => `cannot route ${sent} today`);
    assertNodeTextFiltered(r, [keys.segment, keys.value], ['cannot route', 'today'], `${sink}, the URL as given`);
  }
});

// The command line, as R2-c runs it after a CREATE broadcast: dest-wrap-sgd (Arbitrum) with both PC_RPC_ values keyed.
// For the fetch sink a preloaded module (--require) makes the child's fetch fail for one method with a given text.
const FETCH_FAILING_SOURCE = `'use strict';
// R2b-2o: fetch fails, for a request of the method R2B2O_FETCH_METHOD names, with R2B2O_FETCH_TEXT as its message
const own = globalThis.fetch;
globalThis.fetch = (input, init) => {
  let asked = null;
  try { asked = JSON.parse(String(init && init.body)).method; } catch { asked = null; }
  if (asked === process.env.R2B2O_FETCH_METHOD) return Promise.reject(new TypeError(process.env.R2B2O_FETCH_TEXT));
  return own(input, init);
};
`;
/** The command line with the module `pre` loaded first, run without blocking this process. */
function cliRunWith(pre, tree, args, env) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, ['--require', pre, join(tree, 'examples', 'corridor-fx', 'update-tracker-set.mjs'), ...args],
      { cwd: tree, env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => ok({ status, stdout, stderr }));
  });
}
/** wrapperSgdRun with each PC_RPC_ value keyed, its own /v2/<segment>?apikey=<value>. */
async function keyedSgdRun() {
  const x = await wrapperSgdRun();
  const arb = keyed(), sep = keyed();
  x.env[`PC_RPC_${ARBITRUM}`] += arb.suffix;
  x.env[`PC_RPC_${SEPOLIA}`] += sep.suffix;
  return { ...x, arb: arb.keys, sep: sep.keys, keys: [arb.keys.segment, arb.keys.value, sep.keys.segment, sep.keys.value] };
}
// The node's text: a newline and an ESC sequence first, then the Arbitrum endpoint's segment and value, the Sepolia
// endpoint's segment and value (a node may echo the other chain's URL: the filter is told both), the path with its query
const cliNodeText = (x) => `no access\nforged line\u001b[2J for ${x.arb.segment}, ${x.arb.value}, ${x.sep.segment}, ${x.sep.value}; `
  + `POST /v2/${x.arb.segment}?apikey=${x.arb.value} denied`;
/** A command-line refusal quoting a node's text as the demo readers print it, in update-tracker-set's form. */
function assertCliNodeText(r, x, before, kept, what) {
  const shown = (s) => veilKeys(s, x.keys);
  assert.equal(r.status, 2, `${what}: exit 2 (stdout: ${shown(r.stdout).slice(0, 300)}; stderr: ${shown(r.stderr)})`);
  assert.equal(r.stdout, '', `${what}: nothing on stdout (stdout: ${shown(r.stdout).slice(0, 300)})`);
  assert.match(r.stderr, REFUSED, `${what}: the refusal line (stderr: ${shown(r.stderr)})`);
  assert.equal(r.stderr.trimEnd().split('\n').length, 1, `${what}: one line on stderr, the node's text cannot start a line of its own (stderr: ${shown(r.stderr)})`);
  assert.match(r.stderr.trimEnd(), PRINTABLE, `${what}: printable ASCII only on stderr (stderr: ${shown(r.stderr)})`);
  for (const k of x.keys) {
    const parts = keyParts(`${r.stdout}${r.stderr}`, k);
    assert.equal(parts.length, 0, `${what}: stdout or stderr shows ${parts.length} part(s) of a key, letter case aside (stderr: ${shown(r.stderr)})`);
  }
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /https?:\/\//i, `${what}: no URL printed (stderr: ${shown(r.stderr)})`);
  for (const k of kept) assert.ok(r.stderr.includes(k), `${what}: the refusal keeps the words "${k}" (stderr: ${shown(r.stderr)})`);
  assert.deepEqual(x.bytes(), before, `${what}: tracker and pin as they were`);
}

test('command line: a node\'s error answer to eth_getCode echoing both endpoints\' segments and values, the path with its query, a newline and an ESC sequence is refused, exit 2, one printable line in the refusal form, no part of a key, nothing written (R2b-2o, rulings 1 and 3)', async () => {
  const x = await keyedSgdRun();
  try {
    const before = x.bytes();
    x.w.chain.errors = { eth_getCode: cliNodeText(x) };
    const r = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], x.env);
    assertCliNodeText(r, x, before, ['no access', 'forged line', 'denied'], 'the error answer to eth_getCode');
  } finally { await x.done(); }
});

test('command line: a failed fetch for eth_chainId whose message echoes both endpoints\' segments and values, the path with its query, a newline and an ESC sequence is refused, exit 2, one printable line in the refusal form, no part of a key, nothing written (R2b-2o, rulings 1 and 3)', async () => {
  const x = await keyedSgdRun();
  const d = mkdtempSync(join(tmpdir(), 'r2b2o-fetch-'));
  try {
    const pre = join(d, 'fetch-failing.cjs');
    writeFileSync(pre, FETCH_FAILING_SOURCE);
    const before = x.bytes();
    const env = { ...x.env, R2B2O_FETCH_METHOD: 'eth_chainId', R2B2O_FETCH_TEXT: cliNodeText(x) };
    const r = await cliRunWith(pre, x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], env);
    assertCliNodeText(r, x, before, ['no access', 'forged line', 'denied'], 'the fetch error for eth_chainId');
  } finally {
    rmSync(d, { recursive: true, force: true });
    await x.done();
  }
});

test('command line: a PC_RPC_ value fetch cannot use, quoted whole by fetch\'s own error (no scheme; credentials and an upper-case scheme), is never printed: exit 2, one refusal line, no part of its keys (R2b-2o, ruling 1: existing behaviour, kept)', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const host = new URL(x.env[`PC_RPC_${ARBITRUM}`]).host;
    const a = nodeKey(), b = nodeKey();
    const values = [
      ['a value without a scheme', `rpc.example.invalid/v2/${a}`, [a], 'Failed to parse URL'],
      ['a URL with credentials and an upper-case scheme', ['HTTP://fixture', ':', b, '@', host, '/V2/', a].join(''), [a, b], 'includes credentials'],
    ];
    for (const [what, value, keys, kept] of values) {
      const r = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], { ...x.env, [`PC_RPC_${ARBITRUM}`]: value });
      assertCliNodeText(r, { ...x, keys }, before, [kept], what);
    }
  } finally { await x.done(); }
});

test('command line: a node\'s text goes through scripts/demo/server-text.mjs itself: with that file\'s withheld marker changed in the tree, the refusal carries the changed marker in place of the key (R2b-2o, ruling 1)', async () => {
  const x = await keyedSgdRun();
  try {
    const shared = join(x.tree, 'scripts', 'demo', 'server-text.mjs');
    const src = readFileSync(shared, 'utf8');
    const MARK = '<withheld by the shared filter>';
    assert.ok(src.includes('\'<withheld>\''), 'control: the shared filter writes "<withheld>" in place of a part it withholds');
    writeFileSync(shared, src.split('\'<withheld>\'').join(`'${MARK}'`));
    const before = x.bytes();
    x.w.chain.errors = { eth_getCode: `invalid project id ${x.arb.segment}` };
    const r = await cliRun(x.tree, [x.w.step, x.log, '--broadcast', x.own, '--execute'], x.env);
    const shown = veilKeys(r.stderr, x.keys);
    assert.equal(r.status, 2, `exit 2 (stderr: ${shown})`);
    assert.ok(r.stderr.includes(`invalid project id ${MARK}`), `the refusal carries the shared filter's marker in place of the key (stderr: ${shown})`);
    assert.deepEqual(x.bytes(), before, 'tracker and pin as they were');
  } finally { await x.done(); }
});

// ============================ R2b-2o, ruling 2 (T236): the code at the created address, read as the demo readers do
// update-tracker-set read any non-empty hex as code at the successor's address. Lead's ruling 2 (2026-12-13), as the demo
// readers read a code answer since R2b-2l and R2b-2m: "0x", an answer of zeros only, odd hex digits or anything not hex
// is no code (a refusal naming no code); an EIP-7702 delegation designator (0xef0100 and 20 bytes, any letter case) is
// an EOA with a delegation, not the contract the signer created (refused, saying so); any other answer that starts with
// 0xef is a failed read (refused, printing no part of the answer: EIP-3541 forbids deploying such code). Whole-byte hex
// that does not start with 0xef stays code. Ruling 3: no refusal prints a value of the node's answer, so neither the
// delegate of a designator.
/** The windows of 8 hex digits of `digits` that `text` shows, letter case aside, runs of zeros aside. */
const hexParts = (text, digits) => {
  const d = lc(digits);
  return Array.from({ length: Math.max(0, d.length - 7) }, (_, i) => d.slice(i, i + 8)).filter((w) => !/^0+$/.test(w) && lc(text).includes(w));
};
/** apply() for src-wrap, the node answering `code` to eth_getCode at the created address; the rest of the chain as
 *  the step expects it (owner() and underlying() answer). */
async function codeRun(code) {
  const w = world('src-wrap');
  w.chain.code[lc(w.NEW)] = code;
  return { w, r: await attempt(w) };
}

// [what, the answer]
const NO_CODE_ANSWERS = [
  ['one zero byte', () => '0x00'],
  ['32 zero bytes', () => `0x${'00'.repeat(32)}`],
  ['three zero digits (zeros only, odd)', () => '0x000'],
  ['contract code and one hex digit more (odd)', () => `${RUNTIME}0`],
  ['one hex digit', () => '0x6'],
];
// [what, the answer as a function of the delegate's 40 hex digits]
const DESIGNATORS = [
  ['lower case', (d) => `0xef0100${d}`],
  ['upper case', (d) => `0xEF0100${d.toUpperCase()}`],
  ['mixed case, the delegate checksummed', (d) => `0xEf0100${getAddress(`0x${d}`).slice(2)}`],
];
const FAILED_READS = [
  ['0xef alone', () => '0xef'],
  ['0xef00', () => '0xef00'],
  ['an EOF container header (0xef0001) and 30 bytes', () => `0xef0001${randomBytes(30).toString('hex')}`],
  ['0xef0100 and 19 bytes (a designator one byte short)', () => `0xef0100${randomBytes(19).toString('hex')}`],
  ['0xef0100 and 21 bytes (one byte long)', () => `0xef0100${randomBytes(21).toString('hex')}`],
  ['0xef01 and 20 bytes (no 00 after ef01)', () => `0xef01${randomBytes(20).toString('hex')}`],
  ['0xEF and 31 bytes in upper case', () => `0xEF${randomBytes(31).toString('hex').toUpperCase()}`],
];

for (const [what, answer] of NO_CODE_ANSWERS) {
  test(`apply(): eth_getCode answering ${what} at the created address is no code: refused naming no code, no part of the answer printed, nothing written (R2b-2o, rulings 2 and 3)`, async () => {
    const code = answer();
    const { r } = await codeRun(code);
    assertRefused(r, /no code/i, what);
    const parts = hexParts(r.error.message, code.slice(2));
    assert.equal(parts.length, 0, `${what}: the refusal shows ${parts.length} part(s) of the answer: ${masked(r.error.message)}`);
  });
}

for (const [what, answer] of DESIGNATORS) {
  test(`apply(): eth_getCode answering an EIP-7702 delegation designator (${what}) at the created address is an EOA with a delegation, not the contract the signer created: refused saying so, the delegate never printed, nothing written (R2b-2o, rulings 2 and 3)`, async () => {
    const d = randomBytes(20).toString('hex');
    const { r } = await codeRun(answer(d));
    assertRefused(r, [/\bEOA\b/, /delegat/i], what);
    const parts = hexParts(r.error.message, d);
    assert.equal(parts.length, 0, `${what}: the refusal shows ${parts.length} part(s) of the delegate: ${masked(r.error.message)}`);
  });
}

for (const [what, answer] of FAILED_READS) {
  test(`apply(): eth_getCode answering ${what} at the created address is a failed read: refused, no part of the answer printed, never called an EOA, nothing written (R2b-2o, rulings 2 and 3)`, async () => {
    const code = answer();
    const { r } = await codeRun(code);
    assertRefused(r, null, what);
    const m = r.error.message;
    const parts = hexParts(m, code.slice(4));
    assert.equal(parts.length, 0, `${what}: the refusal shows ${parts.length} part(s) of the answer: ${masked(m)}`);
    if (code.length > 4) assert.ok(!lc(m).includes(lc(code)), `${what}: the refusal prints the answer: ${masked(m)}`);
    assert.doesNotMatch(m, /\bEOA\b/, `${what}: a failed read, not an EOA with a delegation: ${masked(m)}`);
  });
}

test('apply(): eth_getCode answering "0x" or something that is not hex (no 0x, a letter outside hex, a space inside, a JSON number, a JSON object) is no code: refused naming no code (R2b-2o, ruling 2: existing behaviour, kept)', async () => {
  const answers = [
    ['"0x"', '0x'], ['contract code without 0x', RUNTIME.slice(2)], ['0x and a letter outside hex', '0x6080zz'],
    ['a space inside', '0x6080 6040'], ['a JSON number', 96], ['a JSON object', {}],
  ];
  for (const [what, code] of answers) {
    const { r } = await codeRun(code);
    assertRefused(r, /no code/i, what);
  }
});

test('apply(): whole-byte hex that does not start with 0xef stays code and the step is recorded: upper-case digits, 0xef0100 and 20 bytes after a first byte, a leading zero byte, one byte 0xfe (R2b-2o, ruling 2: existing behaviour, kept)', async () => {
  const d = randomBytes(20).toString('hex');
  const answers = [
    ['contract code in upper-case hex digits', `0x${RUNTIME.slice(2).toUpperCase()}`],
    ['0x60, then 0xef0100 and 20 bytes', `0x60ef0100${d}`],
    ['a zero byte, then contract code', `0x00${RUNTIME.slice(2)}`],
    ['one byte 0xfe', '0xfe'],
  ];
  for (const [what, code] of answers) {
    const { w, r } = await codeRun(code);
    assertRecorded(r, w, what);
  }
});

test('command line: a delegation designator or a failed read at the created address is refused, exit 2, one refusal line, no part of the answer on stdout or stderr, nothing written; the same run answering contract code is then recorded (R2b-2o, rulings 2 and 3)', async () => {
  const x = await wrapperSgdRun();
  try {
    const before = x.bytes();
    const args = [x.w.step, x.log, '--broadcast', x.own, '--execute'];
    const d = randomBytes(20).toString('hex'), eof = randomBytes(30).toString('hex');
    const answers = [
      ['an EIP-7702 delegation designator', `0xef0100${d}`, d, [/\bEOA\b/, /delegat/i]],
      ['an EOF container header and 30 bytes', `0xef0001${eof}`, eof, []],
    ];
    for (const [what, code, digits, reasons] of answers) {
      x.w.chain.code[lc(x.w.NEW)] = code;
      const r = await cliRun(x.tree, args, x.env);
      assert.equal(r.status, 2, `${what}: exit 2 (stdout: ${masked(r.stdout).slice(0, 300)}; stderr: ${masked(r.stderr)})`);
      assert.equal(r.stdout, '', `${what}: nothing on stdout (stdout: ${masked(r.stdout).slice(0, 300)})`);
      assert.match(r.stderr, REFUSED, `${what}: the refusal line (stderr: ${masked(r.stderr)})`);
      assert.equal(r.stderr.trimEnd().split('\n').length, 1, `${what}: one line on stderr (stderr: ${masked(r.stderr)})`);
      for (const re of reasons) assert.match(r.stderr, re, `${what}: the refusal says so (stderr: ${masked(r.stderr)})`);
      const parts = hexParts(`${r.stdout}${r.stderr}`, digits);
      assert.equal(parts.length, 0, `${what}: stdout or stderr shows ${parts.length} part(s) of the answer (stderr: ${masked(r.stderr)})`);
      assert.deepEqual(x.bytes(), before, `${what}: tracker and pin as they were`);
    }
    x.w.chain.code[lc(x.w.NEW)] = RUNTIME;
    const ok = await cliRun(x.tree, args, x.env);
    assert.equal(ok.status, 0, `control: the same run answering contract code, exit 0 (stderr: ${ok.stderr})`);
    eqAddr(JSON.parse(readFileSync(join(x.tree, PIN_REL), 'utf8')).successor[ARBITRUM].WRAP_SGD, x.w.NEW, 'control: the successor in the pin');
  } finally { await x.done(); }
});
