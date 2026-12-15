// SPDX-License-Identifier: AGPL-3.0
// Witness of the service's key reads (unit D, fix/dev-key-reads), written before the code. Each site that builds a
// signing wallet from a raw value reads it through the server's keyFrom (server/src/private-key.ts, the contract of
// examples/corridor-fx/private-key.mjs): ethers echoes a malformed value in its own error text, and the routes'
// catch-all returns that text in the HTTP body. The sites:
//   POST /api/transfer/:uetr/settle, dev-keys branch: PC_DEV_KEY_<originator>;
//   POST /api/repo/:id/settle and POST /api/stablecoin/:uetr/settle: the party key under the name cleDe picks
//     (PC_REPO_KEY_<code>, else PC_KEY_<code>, else PC_DEV_KEY_<code>);
//   oracle() of repo.ts: the key file oracle.key under PC_DATA_DIR, born on the service.
// The routes run on a local express app, the records they act on are put in their own collections under a temporary
// PC_DATA_DIR, and PC_RPC points at a stub JSON-RPC server on 127.0.0.1 that answers the chain id and refuses every other
// call: it counts what a route sends, and nothing leaves the machine. Keys are canaries made at run time
// (Wallet.createRandom), never a literal; a leak is any run of 12 hex digits of a canary in a body, an error, a log line
// or an event. The expected refusal is the message of the corridor's reader for the same input (loaded at run time).
// Unit O (fix/oracle-key-range), written before the code: an oracle.key of the right shape once trimmed (0x and 64 hex
// digits) that is not a secp256k1 private key (0, the order n, n + 1, 2^256 - 1, the all-zero key amid whitespace, n in
// upper-case hex digits, a random value above n) is refused by oracle() itself with exactly the error of a malformed
// oracle.key (the same class and existing message, no cause, no other own property), the file left as it is: through
// oracle(), GET /api/signer (policy-manager.ts, its priceSigner) and POST /api/repo/:id/price (the repo price signing),
// each body equal to the body of a malformed oracle.key. The boundaries 1 and n - 1 stay accepted and give the address
// of their public point, and a missing oracle.key is still born 0600. Today such a value reaches ethers' Wallet, whose
// bundled curve library refuses it with its own error, without quoting it only by chance (key-range-pins.test.ts pins
// that refusal). For the reviewer, what these tests cannot see: the range decision must not rely on ethers' or any
// curve library's error or message; the fix decides with node:crypto (createECDH('secp256k1').setPrivateKey, refused by
// its error code, as isP256PrivateKey does for P-256 in regles.ts) before ethers reads the value. The order n is read at
// run time from OpenSSL's explicit curve parameters, never written as a literal (key-range-pins.test.ts checks that
// reading against the curve), and the expected addresses come from the public point node:crypto computes, hashed with
// keccak-256, never from ethers' Wallet. The values tried are public constants or drawn at run time, never a key.
// Unit W (fix/oracle-key-wx), written before the code: oracle() creates a missing oracle.key after an existsSync check,
// and existsSync and writeFileSync both follow symbolic links, so a dangling link at oracle.key reads as absent and the
// new private key is written to the link's target, wherever the service account can write. The fix creates the file
// with flag 'wx' (O_CREAT|O_EXCL refuses any existing path, a link included), as chargerSignataire does in regles.ts.
// Pinned through oracle() and GET /api/signer: a dangling link at oracle.key (its target missing in a separate temporary
// folder, or that folder missing too) is refused by an Error naming oracle.key under PC_DATA_DIR, with no absolute path,
// no name of the target and no run of 12 hex digits; the target is never created, the link is left as it was, and
// GET /api/signer is a 500 whose error is that message, its body naming no path. A file that appears between the check
// and the creation is driven by a hook on node:fs (racing, below): a regular well-formed key file is read back and its
// address returned, a dangling link is refused as above. Not pinned, the brief being silent: a link at oracle.key whose
// target exists.
// Unit L2 (fix/signer-key-link), written before the code: when another writer's entry appears at oracle.key in the
// creation window and is gone before oracle() looks at it again, the re-check (an lstat that throws on a missing entry)
// lets Node's ENOENT out, its message and properties carrying the absolute path. Pinned through oracle(), with the racing
// hook and its `gone` step: the refusal is the one of a link found at oracle.key (the same class and message, no own
// property beyond its message and stack, no cause), naming no path and no run of 12 hex digits, and nothing is left at the
// path. The service signer's key file is pinned the same way in signer-key.test.ts and dev-signer-key.test.ts.
// Run: cd server && node --import tsx --test src/key-reads.test.ts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createECDH, generateKeyPairSync, randomBytes } from 'node:crypto';
import fs, { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync, lstatSync, readdirSync, readlinkSync, realpathSync, symlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { Wallet, getAddress, keccak256 } from 'ethers';

const root = mkdtempSync(join(tmpdir(), 'pc-key-reads-'));
const DATA = join(root, 'data');
const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
const CHAIN = 31337;
const KEY_VARIABLE = /^PC_(?:DEV_|REPO_)?KEY_/;

// the environment the modules read when they load: a dev chain (so the transfer route takes the dev-keys branch), the
// data under the temporary folder, the parties' addresses, and no key of the calling shell
for (const k of Object.keys(process.env)) if (KEY_VARIABLE.test(k)) delete process.env[k];
Object.assign(process.env, {
  PC_DATA_DIR: DATA, PC_DEPLOYMENTS_DIR: join(root, 'deployments'), PC_CHAIN_ID: String(CHAIN), PC_DEV_KEYS: '1',
  PC_FRENCH_BANK_ADDRESS: A(1), PC_SINGAPORE_BANK_ADDRESS: A(2), PC_FX_DEALER_ADDRESS: A(3),
  PC_REPO_LQFI_ADDRESS: A(4), PC_REPO_FRBK_ADDRESS: A(11), PC_REPO_SGBK_ADDRESS: A(12),
});
delete process.env.PC_NODE_URL;

type Reader = { keyFrom: (name: unknown, env: unknown) => unknown };
const reference = (await import(new URL('../../examples/corridor-fx/private-key.mjs', import.meta.url).href)) as Reader;
/** The message the corridor's reader throws for this variable holding this value. */
const refusal = (name: string, value: string): string => {
  try { reference.keyFrom(name, { [name]: value }); } catch (e) { return (e as Error).message; }
  throw new Error(`the corridor reader accepts the ${name} fixture: the fixture is not malformed`);
};

const fresh = () => Wallet.createRandom().privateKey;
const runsOf = (s: string) => { const h = s.replace(/^0x/i, '').toLowerCase(); return Array.from({ length: Math.max(0, h.length - 11) }, (_, i) => h.slice(i, i + 12)).filter((r) => /^[0-9a-f]{12}$/.test(r)); };
const leakedRuns = (secrets: string[], ...texts: string[]) => { const hay = texts.join('\n').toLowerCase(); return secrets.flatMap(runsOf).filter((r) => hay.includes(r)).length; };
const shown = (e: unknown) => e instanceof Error
  ? [e.message, String(e.stack), ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 });
/** Any run of 8 hex digits masked: what a route said can be shown in the test output without showing a key. */
const mask = (s: string) => s.replace(/[0-9a-fA-F]{8,}/g, '<hex>').replace(/\r/g, '<CR>').replace(/\n/g, '<LF>');

const SHAPES: [string, (k: string) => string][] = [
  ['leading space', (k) => ` ${k}`],
  ['trailing space', (k) => `${k} `],
  ['trailing carriage return', (k) => `${k}\r`],
  ['no 0x prefix', (k) => k.slice(2)],
  ['63 hex digits', (k) => k.slice(0, -1)],
  ['65 hex digits', (k) => `${k}f`],
  ['a non-hex character', (k) => `${k.slice(0, 40)}g${k.slice(41)}`],
];

// the stub chain: the chain id for the network detection, an error for every other call; each call counted
let rpcCalls = 0;
const rpc: Server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let msg: unknown = null;
    try { msg = JSON.parse(body); } catch { /* answered as an unknown call */ }
    const one = (m: { id?: unknown; method?: string } | null) => {
      rpcCalls++;
      if (m?.method === 'eth_chainId') return { jsonrpc: '2.0', id: m.id, result: `0x${CHAIN.toString(16)}` };
      if (m?.method === 'net_version') return { jsonrpc: '2.0', id: m.id, result: String(CHAIN) };
      return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32601, message: 'stub: no chain behind this RPC' } };
    };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(Array.isArray(msg) ? msg.map(one) : one(msg as { id?: unknown; method?: string } | null)));
  });
});

let base = '';
let app: Server;
let mods: {
  transferts: typeof import('./transfert.js').transferts;
  repos: typeof import('./repo.js').repos;
  stablecoins: typeof import('./stablecoin.js').transferts2;
  oracle: typeof import('./repo.js').oracle;
  abonner: typeof import('./evenements.js').abonner;
};

before(async () => {
  await new Promise<void>((ok) => { rpc.listen(0, '127.0.0.1', () => ok()); });
  process.env.PC_RPC = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
  const transfert = await import('./transfert.js');
  const repo = await import('./repo.js');
  const stablecoin = await import('./stablecoin.js');
  const policyManager = await import('./policy-manager.js');
  const { abonner } = await import('./evenements.js');
  mods = { transferts: transfert.transferts, repos: repo.repos, stablecoins: stablecoin.transferts2, oracle: repo.oracle, abonner };
  const e = express();
  e.use(express.json());
  e.use('/', transfert.routeur); e.use('/', repo.routeur); e.use('/', stablecoin.routeur); e.use('/', policyManager.routeur);
  await new Promise<void>((ok) => { app = e.listen(0, '127.0.0.1', () => ok()); });
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

after(async () => {
  for (const s of [app, rpc]) { s?.closeAllConnections?.(); await new Promise<void>((ok) => (s ? s.close(() => ok()) : ok())); }
  rmSync(root, { recursive: true, force: true });
});

/** Sets exactly these key variables (every other PC_*KEY_* removed). */
const keys = (set: Record<string, string>) => {
  for (const k of Object.keys(process.env)) if (KEY_VARIABLE.test(k)) delete process.env[k];
  Object.assign(process.env, set);
};

/** Runs `f` and keeps what it printed (console), what it broadcast (events) and how many calls reached the stub chain. */
async function watched<T>(f: () => Promise<T> | T): Promise<{ value?: T; error?: unknown; logs: string; events: string; rpc: number }> {
  const c = console as unknown as Record<string, (...a: unknown[]) => void>;
  const saved = Object.fromEntries(['log', 'error', 'warn', 'info', 'debug'].map((k) => [k, c[k]]));
  const logs: string[] = [];
  for (const k of Object.keys(saved)) c[k] = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === 'string' ? x : inspect(x, { depth: 8 }))).join(' ')); };
  const events: string[] = [];
  // a call still in flight from the previous route must not count for this one: wait until the stub has been quiet 50 ms
  for (let n = -1; n !== rpcCalls;) { n = rpcCalls; await new Promise((ok) => setTimeout(ok, 50)); }
  const off = mods.abonner((ev) => events.push(JSON.stringify(ev)));
  rpcCalls = 0;
  try {
    const value = await f();
    return { value, logs: logs.join('\n'), events: events.join('\n'), rpc: rpcCalls };
  } catch (error) {
    return { error, logs: logs.join('\n'), events: events.join('\n'), rpc: rpcCalls };
  } finally { Object.assign(c, saved); off(); }
}
const post = async (path: string) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return { status: r.status, text: await r.text() }; };
const get = async (path: string) => { const r = await fetch(base + path); return { status: r.status, text: await r.text() }; };
const errorOf = (text: string): string => { try { return String((JSON.parse(text) as { error?: unknown }).error ?? ''); } catch { return ''; } };

// ---- the records the routes act on, in the shapes the service writes ----
const PASS = (id: string) => ({ id, outcome: 'PASS', context: '0x', results: [], items: [], policyVersion: { number: 1, label: 'v1', descriptor: '0x' }, trustDependencies: [], evaluatedAt: 0, envelopeHash: '0x', uetr: '0x', hash: '0x', labels: {} });
const TRANSFER = `0x${'d1'.repeat(16)}`;
const putTransfer = () => mods.transferts.put({
  id: TRANSFER, createdAt: new Date().toISOString(), status: 'evaluated', wrapper: A(24), symbol: 'wCBDC-EUR', decimals: 6, amount: '1.0', amountUnits: '1000000',
  originator: 'FRBK', beneficiary: 'SGBK', envelopeHash: '0x', evidence: [], legs: [],
  envelope: { uetr: TRANSFER, asset: A(24), amount: 1_000_000n, mediationPattern: 'Entity-to-Entity', parties: [{ role: 'originator', wallet: A(1), jurisdiction: 'FR' }, { role: 'beneficiary', wallet: A(2), jurisdiction: 'SG' }] },
  attestation: PASS('CA-UNIT-D-TRANSFER'),
} as unknown as Parameters<typeof mods.transferts.put>[0]);

const REPO = 'GMRA-UNIT-D-0009/0001';
/** A case 2B repo evaluated and waiting for its opening: its first leg is delivered by the wallet `from`. */
const putRepo = (from: string, wallets?: 'repo') => mods.repos.put({
  id: REPO, uetr: `0x${'d2'.repeat(16)}`, createdAt: new Date().toISOString(), variant: 'B', status: 'evaluated', borrower: 'SGBK', lender: 'FRBK',
  cash: { wrapper: A(24), symbol: 'wCBDC-EUR', decimals: 6, amount: '1.0', units: '1000000' },
  collateral: { wrapper: A(26), symbol: 'wFUND', decimals: 6, quantity: '1.0', units: '1000000' },
  rateBps: 0, lltvBps: 9000, initialLtvBps: 5000, maturity: '2027-01-15',
  price: { value: '1.0000', currency: 'EUR', price36: '1', scale: '1', signer: A(9), signedAt: 0, signature: '0x', hash: '0x' },
  envelope: { uetr: `0x${'d2'.repeat(16)}`, asset: A(26), amount: 1_000_000n, parties: [{ role: 'borrower', wallet: from, jurisdiction: 'SG' }, { role: 'lender', wallet: A(1), jurisdiction: 'FR' }] },
  envelopeHash: '0x', evidence: [], legs: [],
  attestations: [{ leg: 'collateral', attestation: PASS('CA-UNIT-D-REPO-collateral'), wrapper: A(26), symbol: 'wFUND', from, to: A(1), amount: '1.0', chainId: CHAIN }],
  ...(wallets ? { wallets } : {}),
} as unknown as Parameters<typeof mods.repos.put>[0]);

const STABLE = `0x${'d3'.repeat(16)}`;
const putStablecoin = () => mods.stablecoins.put({
  id: STABLE, createdAt: new Date().toISOString(), status: 'evaluated', wrapperEurx: A(28), symbolEurx: 'wEURX', wrapperSgdx: A(29), symbolSgdx: 'wSGDX', decimals: 6,
  amount: '1.0', amountUnits: '1000000', symbol: 'EURX', delivered: '1.47', deliveredUnits: '1470000', rate: 1.47, originator: 'FRBK', intermediary: 'FXD', beneficiary: 'SGBK',
  envelope: { uetr: STABLE, asset: A(28), amount: 1_000_000n, parties: [{ role: 'originator', wallet: A(1), jurisdiction: 'FR' }, { role: 'intermediary', wallet: A(3), jurisdiction: 'FR' }, { role: 'beneficiary', wallet: A(2), jurisdiction: 'SG' }] },
  envelopeHash: '0x', evidence: [], legs: [],
  attestations: [{ leg: 'leg1', attestation: PASS('CA-UNIT-D-STABLE-leg1'), wrapper: A(28), symbol: 'wEURX', from: A(1), to: A(3), amount: '1.0' }],
} as unknown as Parameters<typeof mods.stablecoins.put>[0]);

/** One call of a settle route with these key variables: what the caller and the operator see, as booleans and counts. */
async function settle(path: string, seed: () => unknown, set: Record<string, string>, expectedName: string | null, diag: (s: string) => void) {
  keys(set);
  seed();
  const w = await watched(() => post(path));
  const body = w.value?.text ?? shown(w.error);
  diag(mask(`${path} said: ${(errorOf(body) || body).slice(0, 240)}`));
  const secrets = Object.values(set);
  return {
    status: w.value?.status,
    keyFromRefusal: expectedName ? errorOf(body).includes(refusal(expectedName, set[expectedName])) : null,
    leakedRuns: leakedRuns(secrets, body, w.logs, w.events),
    rpcCalls: w.rpc,
  };
}

test('POST /api/transfer/:uetr/settle, dev keys: a malformed PC_DEV_KEY_<originator> is a 500 naming the variable, no run of the value, nothing sent', async (t) => {
  const seen = [];
  for (const [shape, f] of SHAPES) {
    const r = await settle(`/api/transfer/${TRANSFER}/settle`, putTransfer, { PC_DEV_KEY_FRBK: f(fresh()) }, 'PC_DEV_KEY_FRBK', (s) => t.diagnostic(`${shape}: ${s}`));
    const view = await get(`/api/transfer/${TRANSFER}`);
    const v = JSON.parse(view.text) as { status?: string; legs?: unknown[] };
    seen.push({ shape, ...r, storedStatus: v.status, legs: v.legs?.length });
  }
  assert.deepEqual(seen, SHAPES.map(([shape]) => ({ shape, status: 500, keyFromRefusal: true, leakedRuns: 0, rpcCalls: 0, storedStatus: 'evaluated', legs: 0 })));
});

test('POST /api/transfer/:uetr/settle, dev keys: a missing or empty PC_DEV_KEY_<originator> keeps a 500 naming the variable, nothing sent', async () => {
  for (const [label, set] of [['missing', {}], ['empty', { PC_DEV_KEY_FRBK: '' }]] as [string, Record<string, string>][]) {
    keys(set);
    putTransfer();
    const w = await watched(() => post(`/api/transfer/${TRANSFER}/settle`));
    assert.equal(w.value?.status, 500, `${label}: a 500`);
    assert.ok(errorOf(w.value!.text).includes('PC_DEV_KEY_FRBK'), `${label}: the body names the variable`);
    assert.equal(w.rpc, 0, `${label}: nothing reaches the chain`);
  }
});

test('POST /api/transfer/:uetr/settle, dev keys: a well-formed key passes the read and the route goes on to the chain, the key never shown', async () => {
  const k = fresh();
  keys({ PC_DEV_KEY_FRBK: k });
  putTransfer();
  const w = await watched(() => post(`/api/transfer/${TRANSFER}/settle`));
  assert.ok(w.rpc > 0, 'the route reached the (stub) chain: the key was accepted');
  assert.ok(!errorOf(w.value?.text ?? '').includes('PC_DEV_KEY_FRBK'), 'no refusal of the key');
  assert.equal(leakedRuns([k], w.value?.text ?? '', w.logs, w.events), 0, 'no run of the key in the body, the logs or the events');
});

test('POST /api/repo/:id/settle: a malformed party key is refused by keyFrom\'s message naming PC_KEY_<code>, never the value, nothing sent', async (t) => {
  const seen = [];
  for (const [shape, f] of SHAPES) seen.push({ shape, ...(await settle(`/api/repo/${encodeURIComponent(REPO)}/settle`, () => putRepo(A(2)), { PC_KEY_SGBK: f(fresh()) }, 'PC_KEY_SGBK', (s) => t.diagnostic(`${shape}: ${s}`))) });
  assert.deepEqual(seen, SHAPES.map(([shape]) => ({ shape, status: 500, keyFromRefusal: true, leakedRuns: 0, rpcCalls: 0 })));
});

test('POST /api/repo/:id/settle: the refusal names the variable cleDe picked, in each wallet set', async (t) => {
  const bad = () => `${fresh()}\r`;
  const path = `/api/repo/${encodeURIComponent(REPO)}/settle`;
  const cases: [string, () => unknown, Record<string, string>, string][] = [
    ['common set, the dev key only', () => putRepo(A(2)), { PC_DEV_KEY_SGBK: bad() }, 'PC_DEV_KEY_SGBK'],
    ['common set, PC_KEY before a well-formed dev key', () => putRepo(A(2)), { PC_KEY_SGBK: bad(), PC_DEV_KEY_SGBK: fresh() }, 'PC_KEY_SGBK'],
    ['repo set, PC_REPO_KEY before a well-formed PC_KEY', () => putRepo(A(12), 'repo'), { PC_REPO_KEY_SGBK: bad(), PC_KEY_SGBK: fresh() }, 'PC_REPO_KEY_SGBK'],
    ['common set, the authorised FI reads its repo key', () => putRepo(A(4)), { PC_REPO_KEY_LQFI: bad() }, 'PC_REPO_KEY_LQFI'],
  ];
  const seen = [];
  for (const [label, seed, set, name] of cases) seen.push({ label, name, ...(await settle(path, seed, set, name, (s) => t.diagnostic(`${label}: ${s}`))) });
  assert.deepEqual(seen, cases.map(([label, , , name]) => ({ label, name, status: 500, keyFromRefusal: true, leakedRuns: 0, rpcCalls: 0 })));
});

test('POST /api/repo/:id/settle: the common set never reads PC_REPO_KEY of a bank; a missing key keeps its message', async () => {
  const path = `/api/repo/${encodeURIComponent(REPO)}/settle`;
  // a malformed repo key beside a well-formed common one: the common one is read, so the route goes on to the chain
  const good = fresh(), bad = `${fresh()}\r`;
  keys({ PC_REPO_KEY_SGBK: bad, PC_KEY_SGBK: good });
  putRepo(A(2));
  const w = await watched(() => post(path));
  assert.ok(w.rpc > 0, 'the well-formed PC_KEY_SGBK was read and the route reached the (stub) chain');
  assert.ok(!errorOf(w.value?.text ?? '').includes('PC_REPO_KEY_SGBK'), 'the repo key of the common set is not read');
  assert.equal(leakedRuns([good, bad], w.value?.text ?? '', w.logs, w.events), 0, 'no run of either key shown');
  for (const [code, from] of [['SGBK', A(2)], ['LQFI', A(4)]]) {
    keys({});
    putRepo(from);
    const m = await watched(() => post(path));
    assert.equal(m.value?.status, 500, `${code} without a key: a 500`);
    assert.equal(errorOf(m.value!.text), `no settlement key for ${code} on this service (PC_KEY_${code})`, `${code} without a key: the message it has today`);
    assert.equal(m.rpc, 0, `${code} without a key: nothing sent`);
  }
});

test('POST /api/stablecoin/:uetr/settle: a malformed party key is refused by keyFrom\'s message naming the variable, never the value, nothing sent', async (t) => {
  const path = `/api/stablecoin/${STABLE}/settle`;
  const seen = [];
  for (const [shape, f] of SHAPES) seen.push({ shape, ...(await settle(path, putStablecoin, { PC_KEY_FRBK: f(fresh()) }, 'PC_KEY_FRBK', (s) => t.diagnostic(`${shape}: ${s}`))) });
  seen.push({ shape: 'the dev key only, trailing carriage return', ...(await settle(path, putStablecoin, { PC_DEV_KEY_FRBK: `${fresh()}\r` }, 'PC_DEV_KEY_FRBK', (s) => t.diagnostic(`dev key: ${s}`))) });
  const expected = [...SHAPES.map(([shape]) => shape), 'the dev key only, trailing carriage return'].map((shape) => ({ shape, status: 500, keyFromRefusal: true, leakedRuns: 0, rpcCalls: 0 }));
  assert.deepEqual(seen, expected);
});

test('POST /api/stablecoin/:uetr/settle: a missing key keeps its message; a well-formed one passes the read', async () => {
  const path = `/api/stablecoin/${STABLE}/settle`;
  keys({});
  putStablecoin();
  const m = await watched(() => post(path));
  assert.equal(m.value?.status, 500);
  assert.equal(errorOf(m.value!.text), 'no settlement key for FRBK on this service (PC_KEY_FRBK)', 'the message it has today');
  assert.equal(m.rpc, 0, 'nothing sent');
  const k = fresh();
  keys({ PC_KEY_FRBK: k });
  putStablecoin();
  const w = await watched(() => post(path));
  assert.ok(w.rpc > 0, 'the route reached the (stub) chain: the key was accepted');
  assert.ok(!errorOf(w.value?.text ?? '').includes('PC_KEY_FRBK'), 'no refusal of the key');
  assert.equal(leakedRuns([k], w.value?.text ?? '', w.logs, w.events), 0, 'no run of the key shown');
});

// ---- oracle(): the key file the service generates under PC_DATA_DIR ----
const ORACLE_FILE = join(DATA, 'oracle.key');
/** The shapes a key file can hold that stay malformed once the file's surrounding whitespace is trimmed. */
const FILE_SHAPES = SHAPES.filter(([shape]) => ['no 0x prefix', '63 hex digits', '65 hex digits', 'a non-hex character'].includes(shape));

test('oracle(): a malformed key file is refused, no part of its content shown, the file left as it was', async (t) => {
  const seen = [];
  for (const [shape, f] of FILE_SHAPES) {
    const k = fresh();
    const content = `${f(k)}\n`;
    writeFileSync(ORACLE_FILE, content, { mode: 0o600 });
    const w = await watched(() => mods.oracle().address);
    if (w.error) t.diagnostic(`${shape}: oracle() said: ${mask(w.error instanceof Error ? w.error.message : String(w.error)).slice(0, 240)}`);
    else t.diagnostic(`${shape}: oracle() returned an address`);
    seen.push({ shape, refused: w.error instanceof Error, leakedRuns: leakedRuns([k], w.error ? shown(w.error) : '', w.logs, w.events), fileUnchanged: readFileSync(ORACLE_FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, FILE_SHAPES.map(([shape]) => ({ shape, refused: true, leakedRuns: 0, fileUnchanged: true })));
});

test('oracle(): a well-formed key file gives its own address; a missing one is created, 0600, and kept', () => {
  const w = Wallet.createRandom();
  writeFileSync(ORACLE_FILE, `${w.privateKey}\n`, { mode: 0o600 });
  assert.equal(mods.oracle().address, w.address, 'the address of the key in the file, as written by the service (one trailing newline)');
  rmSync(ORACLE_FILE);
  const first = mods.oracle().address;
  assert.ok(existsSync(ORACLE_FILE), 'the key file is created');
  assert.equal(statSync(ORACLE_FILE).mode & 0o777, 0o600, 'readable by the service account only');
  assert.match(readFileSync(ORACLE_FILE, 'utf8').trim(), /^0x[0-9a-f]{64}$/, 'it holds a private key: 0x and 64 hex digits');
  assert.equal(mods.oracle().address, first, 'the next call reads the same key back, it does not make another');
});

// ---- unit O: an oracle.key of the right shape that is not a secp256k1 private key ----
/** One DER element at offset `o`: its tag and the bounds of its content (definite lengths, as OpenSSL writes them). */
const der = (b: Buffer, o: number) => {
  let len = b[o + 1], head = 2;
  if (len & 0x80) { const k = len & 0x7f; len = 0; for (let i = 0; i < k; i++) len = len * 256 + b[o + 2 + i]; head = 2 + k; }
  return { tag: b[o], start: o + head, end: o + head + len };
};
const children = (b: Buffer, node: { start: number; end: number }) => {
  const out: ReturnType<typeof der>[] = [];
  for (let o = node.start; o < node.end; o = out[out.length - 1].end) out.push(der(b, o));
  return out;
};
/** The order n of secp256k1 as OpenSSL states it: the fifth field of the ECParameters of an SPKI exported with explicit
 *  parameters (SEC 1, C.2: version, fieldID, curve, base, order, cofactor). The key pair is thrown away. */
const secp256k1Order = (): bigint => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1', paramEncoding: 'explicit' });
  const b = publicKey.export({ type: 'spki', format: 'der' });
  const [algorithm] = children(b, der(b, 0));
  const [, parameters] = children(b, algorithm);
  const order = children(b, parameters)[4];
  return BigInt(`0x${b.subarray(order.start, order.end).toString('hex')}`);
};
const N = secp256k1Order();
const MAX = (1n << 256n) - 1n;
/** A 256-bit integer as a key file holds it: 0x and 64 hex digits. */
const hex64 = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}`;
/** A value drawn at run time in [n + 1, 2^256 - 1]: a canary of the right shape that is not a secp256k1 private key. */
const aboveOrder = () => N + 1n + (BigInt(`0x${randomBytes(32).toString('hex')}`) % (MAX - N));
/** Contents of the right shape once trimmed (0x and 64 hex digits) that are not secp256k1 private keys: outside [1, n - 1]. */
const OUT_OF_RANGE: [string, () => string][] = [
  ['0', () => `${hex64(0n)}\n`],
  ['n, the order of secp256k1', () => `${hex64(N)}\n`],
  ['n + 1', () => `${hex64(N + 1n)}\n`],
  ['2^256 - 1', () => `${hex64(MAX)}\n`],
  ['the all-zero key, surrounded by spaces, a tab and a CRLF', () => `  \t0x${'0'.repeat(64)} \r\n`],
  ['n in upper-case hex digits', () => `0x${N.toString(16).padStart(64, '0').toUpperCase()}\n`],
  ['a random value above n', () => `${hex64(aboveOrder())}\n`],
];
/** The boundaries of the range, both secp256k1 private keys (public constants, never a key in use). */
const BOUNDARIES: [string, string][] = [['1', hex64(1n)], ['n - 1', hex64(N - 1n)]];
/** The address of a secp256k1 private key: the last 20 bytes of the keccak-256 of the public point node:crypto (OpenSSL)
 *  computes, with its checksum; never ethers' Wallet, the reader under test. */
const addressOf = (key: string) => {
  const e = createECDH('secp256k1');
  e.setPrivateKey(Buffer.from(key.slice(2), 'hex'));
  const xy = e.getPublicKey('hex').slice(2); // uncompressed: 04, x, y
  return getAddress(`0x${keccak256(`0x${xy}`).slice(-40)}`);
};
/** The existing refusal of a malformed oracle.key (repo.ts, since 66dd34d): every out-of-range content must give it. */
const ORACLE_REFUSAL = 'the oracle key file (oracle.key under PC_DATA_DIR) is not a private key (0x and 64 hex digits expected; its content is not shown)';
/** Puts exactly `content` in oracle.key, created 0600 as the service creates it. */
const writeOracle = (content: string) => { mkdirSync(DATA, { recursive: true }); rmSync(ORACLE_FILE, { force: true }); writeFileSync(ORACLE_FILE, content, { mode: 0o600 }); };
/** A content malformed for the existing check (63 hex digits): the reference refusal. */
const malformedOracle = () => `${fresh().slice(0, -1)}\n`;
/** What a thrown value is made of: its class, its message (masked), its own properties beyond message and stack, a cause. */
const errorShape = (e: unknown) => (e instanceof Error
  ? { class: e.constructor.name, message: mask(e.message), extras: Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message'), hasCause: 'cause' in e }
  : { class: `not an Error: ${typeof e}`, message: mask(String(e)), extras: [] as string[], hasCause: false });
const priceSignerOf = (text: string) => { try { return (JSON.parse(text) as { priceSigner?: string }).priceSigner; } catch { return undefined; } };
const PRICE = `/api/repo/${encodeURIComponent(REPO)}/price`;
const postPrice = async () => { const r = await fetch(base + PRICE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: '0.95' }) }); return { status: r.status, text: await r.text() }; };
const storedPriceOf = async () => { const r = await get(`/api/repo/${encodeURIComponent(REPO)}`); return { status: r.status, price: (JSON.parse(r.text) as { price?: unknown }).price }; };

test('oracle(): an oracle.key of the right shape that is not a secp256k1 private key is refused with the error of a malformed file, the file left as it was', async (t) => {
  writeOracle(malformedOracle());
  const reference = await watched(() => mods.oracle().address);
  assert.deepEqual(errorShape(reference.error), { class: 'Error', message: ORACLE_REFUSAL, extras: [], hasCause: false }, 'a malformed oracle.key is refused with its existing error (the reference refusal)');
  const seen = [];
  for (const [shape, f] of OUT_OF_RANGE) {
    const content = f();
    writeOracle(content);
    const w = await watched(() => mods.oracle().address);
    t.diagnostic(`${shape}: ${w.error !== undefined ? `refused: ${mask(w.error instanceof Error ? w.error.message : String(w.error)).slice(0, 240)}` : 'accepted'}`);
    seen.push({ shape, refused: w.error !== undefined, ...errorShape(w.error), leakedRuns: leakedRuns([content.trim()], w.error !== undefined ? shown(w.error) : '', w.logs, w.events), fileUnchanged: readFileSync(ORACLE_FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, OUT_OF_RANGE.map(([shape]) => ({ shape, refused: true, class: 'Error', message: ORACLE_REFUSAL, extras: [], hasCause: false, leakedRuns: 0, fileUnchanged: true })));
});

test('GET /api/signer: an oracle.key out of the secp256k1 range is a 500 with the body of a malformed oracle.key, the file left as it was', async (t) => {
  writeOracle(malformedOracle());
  const reference = await get('/api/signer');
  assert.deepEqual({ status: reference.status, error: errorOf(reference.text) }, { status: 500, error: ORACLE_REFUSAL }, 'a malformed oracle.key is a 500 with the oracle refusal (the reference body; the service signer key is well formed)');
  const seen = [];
  for (const [shape, f] of OUT_OF_RANGE) {
    const content = f();
    writeOracle(content);
    const w = await watched(() => get('/api/signer'));
    const body = w.value?.text ?? shown(w.error);
    t.diagnostic(mask(`${shape}: ${w.value?.status} ${body.slice(0, 240)}`));
    seen.push({ shape, status: w.value?.status, body: mask(body), leakedRuns: leakedRuns([content.trim()], body, w.logs, w.events), fileUnchanged: readFileSync(ORACLE_FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, OUT_OF_RANGE.map(([shape]) => ({ shape, status: 500, body: mask(reference.text), leakedRuns: 0, fileUnchanged: true })));
});

test('POST /api/repo/:id/price: an oracle.key out of the secp256k1 range is a 500 with the body of a malformed oracle.key, the stored price and the file left as they were', async (t) => {
  // the reference: the route signs the new price with oracle() before any chain read, so a malformed oracle.key is its 500
  putRepo(A(2));
  const before = await storedPriceOf();
  assert.equal(before.status, 200, 'the repo is readable through GET /api/repo/:id');
  writeOracle(malformedOracle());
  const reference = await postPrice();
  assert.deepEqual({ status: reference.status, error: errorOf(reference.text) }, { status: 500, error: ORACLE_REFUSAL }, 'the route answers a malformed oracle.key with the oracle refusal (the reference body)');
  const seen = [];
  for (const [shape, f] of OUT_OF_RANGE) {
    const content = f();
    putRepo(A(2));
    writeOracle(content);
    const w = await watched(() => postPrice());
    const body = w.value?.text ?? shown(w.error);
    t.diagnostic(mask(`${shape}: ${w.value?.status} ${body.slice(0, 240)}`));
    seen.push({ shape, status: w.value?.status, body: mask(body), leakedRuns: leakedRuns([content.trim()], body, w.logs, w.events), stored: await storedPriceOf(), fileUnchanged: readFileSync(ORACLE_FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, OUT_OF_RANGE.map(([shape]) => ({ shape, status: 500, body: mask(reference.text), leakedRuns: 0, stored: before, fileUnchanged: true })));
});

test('oracle(): the secp256k1 boundaries 1 and n - 1 are accepted, oracle() and GET /api/signer give the address of their public point', async () => {
  const seen = [], expected = [];
  for (const [shape, k] of BOUNDARIES) {
    const content = `${k}\n`;
    writeOracle(content);
    const w = await watched(() => mods.oracle().address);
    const r = await get('/api/signer');
    seen.push({ shape, oracle: w.error === undefined ? w.value : `threw: ${mask(w.error instanceof Error ? w.error.message : String(w.error))}`, status: r.status, priceSigner: priceSignerOf(r.text), fileUnchanged: readFileSync(ORACLE_FILE, 'utf8') === content });
    expected.push({ shape, oracle: addressOf(k), status: 200, priceSigner: addressOf(k), fileUnchanged: true });
  }
  assert.deepEqual(seen, expected);
});

test('GET /api/signer with no oracle.key: the file is created, 0600, holding 0x and 64 hex digits, priceSigner is its address and stays so', async () => {
  rmSync(ORACLE_FILE, { force: true });
  const r1 = await get('/api/signer'), r2 = await get('/api/signer');
  assert.equal(r1.status, 200);
  assert.ok(existsSync(ORACLE_FILE), 'the route created oracle.key');
  assert.equal(statSync(ORACLE_FILE).mode & 0o777, 0o600, 'readable by the service account only');
  const born = readFileSync(ORACLE_FILE, 'utf8').trim();
  assert.equal(/^0x[0-9a-f]{64}$/.test(born), true, 'it holds a private key: 0x and 64 hex digits (the content is not shown)');
  assert.equal(priceSignerOf(r1.text), addressOf(born), 'priceSigner is the address of the key the route wrote');
  assert.equal(priceSignerOf(r2.text), priceSignerOf(r1.text), 'the next call reads the same key back, it does not make another');
  assert.equal(leakedRuns([born], r1.text, r2.text), 0, 'the key never reaches a body');
});

// ---- unit W: a missing oracle.key is created with flag 'wx', so a link at its path is never followed ----
const LINK_TARGET_NAME = 'link-target.key';
/** Where the dangling link at oracle.key points, in a separate temporary folder `dir`: the target only is missing, or
 *  the folder that would hold it is missing too. */
const LINK_CASES: [string, (dir: string) => string][] = [
  ['the target missing in an existing separate folder', (dir) => join(dir, LINK_TARGET_NAME)],
  ['the target and its folder missing', (dir) => join(dir, 'not-yet', LINK_TARGET_NAME)],
];
/** A path as the file system resolves it, for a path that may not exist: its nearest existing parent resolved. */
const resolved = (p: string): string => { try { return realpathSync(p); } catch { return p === dirname(p) ? p : join(resolved(dirname(p)), basename(p)); } };
/** The absolute paths a refusal must not name: each as given and as resolved (on macOS /var is /private/var). */
const pathsOf = (...ps: string[]) => [...new Set(ps.flatMap((p) => [p, resolved(p)]))];
/** A token that starts an absolute path, or a file URL, after the start, a space, a quote, a bracket or a separator. */
const ABSOLUTE_PATH = /(?:^|[\s'"`([{=:,])\/+[^\s'"`/]/;
/** A run of 12 hex digits: a part of a key, whichever key it is. */
const HEX_RUN = /[0-9a-fA-F]{12}/;
/** True when `text` holds a run of 12 hex digits outside the paths it names: a temporary folder's name can hold 12 digits
 *  (a TMPDIR under a numbered session folder), and a path is the business of the absolute path check, not of this one. */
const hexRunOutside = (text: string, paths: string[]) => HEX_RUN.test([...paths].sort((a, b) => b.length - a.length).reduce((s, p) => s.split(p).join('<path>'), text));
/** What a thrown value tells besides its stack: the message, then each other own property (a path, a code, a cause). */
const toldBy = (e: unknown) => (e instanceof Error
  ? [e.message, ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 }));
/** The facts of a refusal of a link at oracle.key, as booleans: no message, path or key is shown by an assertion. */
const refusalFacts = (error: unknown, paths: string[], target: string) => {
  const message = error instanceof Error ? error.message : '';
  return {
    refused: error !== undefined,
    isError: error instanceof Error,
    namesOracleKeyUnderDataDir: message.includes('oracle.key') && message.includes('PC_DATA_DIR'),
    namesNoAbsolutePath: error !== undefined && !ABSOLUTE_PATH.test(message) && !paths.some((p) => toldBy(error).includes(p)),
    namesNotTheTarget: error !== undefined && !message.includes(basename(target)),
    noHexRun: error !== undefined && !hexRunOutside(message, paths),
  };
};
/** The link and its target after a call, as booleans: the target not created, its folder as it was, the link kept. */
const linkFacts = (target: string, dir: string) => ({
  targetAbsent: !existsSync(target),
  targetFolderEmpty: readdirSync(dir).length === 0,
  linkUnchanged: lstatSync(ORACLE_FILE, { throwIfNoEntry: false })?.isSymbolicLink() === true && readlinkSync(ORACLE_FILE) === target,
});
/** Runs `f` with a dangling symbolic link at oracle.key whose target `at` names in a separate temporary folder; the link
 *  and the folder are removed afterwards, whatever happens. */
async function withLink<T>(at: (dir: string) => string, f: (target: string, dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'pc-oracle-link-target-'));
  try {
    mkdirSync(DATA, { recursive: true });
    rmSync(ORACLE_FILE, { force: true });
    const target = at(dir);
    symlinkSync(target, ORACLE_FILE);
    return await f(target, dir);
  } finally {
    rmSync(ORACLE_FILE, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
/** Runs `f` beside a concurrent writer: just before the first call of node:fs that would create oracle.key (writeFileSync,
 *  or openSync with a creating flag), `plant` puts the writer's own entry at that path, then the call goes on as it was
 *  asked; `gone`, when given (unit L2), removes the writer's entry right after that call, whatever the call did. The hook
 *  stands for another process on the same folder, not for a part of oracle(): it fires on any creating call to the path
 *  whatever its flag, the ESM exports of node:fs are synchronised so the modules' named imports see it, and node:fs is
 *  restored whatever happens. `planted` says the window was reached. While `plant` and `gone` run, the hook passes every
 *  call through. */
function racing<T>(plant: () => void, f: () => T, gone?: () => void): { value?: T; error?: unknown; planted: boolean } {
  const fsObject = fs as unknown as Record<'writeFileSync' | 'openSync', (...a: unknown[]) => unknown>;
  const real = { writeFileSync: fsObject.writeFileSync, openSync: fsObject.openSync };
  const at = resolve(ORACLE_FILE);
  let planted = false;
  /** True when this call is the one the writer races: the first call that would create oracle.key. */
  const beforeCall = (path: unknown, flag: unknown, otherwise: string) => {
    if (planted) return false;
    const p = typeof path === 'string' ? path : path instanceof URL ? fileURLToPath(path) : undefined;
    const v = flag ?? otherwise;
    const creates = typeof v === 'number' ? (v & fs.constants.O_CREAT) !== 0 : /[wa]/.test(String(v));
    if (p === undefined || resolve(p) !== at || !creates) return false;
    planted = true;
    plant();
    return true;
  };
  const around = (raced: boolean, call: () => unknown) => { try { return call(); } finally { if (raced) gone?.(); } };
  fsObject.writeFileSync = function (this: unknown, ...a: unknown[]) {
    const o = a[2];
    const raced = beforeCall(a[0], typeof o === 'object' && o !== null ? (o as { flag?: unknown }).flag : undefined, 'w');
    return around(raced, () => real.writeFileSync.apply(this, a));
  };
  fsObject.openSync = function (this: unknown, ...a: unknown[]) { const raced = beforeCall(a[0], a[1], 'r'); return around(raced, () => real.openSync.apply(this, a)); };
  syncBuiltinESMExports();
  try {
    const value = f();
    return { value, planted };
  } catch (error) {
    return { error, planted };
  } finally {
    Object.assign(fsObject, real);
    syncBuiltinESMExports();
  }
}
const saidBy = (error: unknown) => (error !== undefined ? `threw: ${mask(error instanceof Error ? error.message : String(error)).slice(0, 240)}` : 'returned an address');

test('oracle(): a dangling symbolic link at oracle.key is refused naming oracle.key under PC_DATA_DIR and no path, its target never created, the link left as it was', async (t) => {
  const seen = [];
  for (const [label, at] of LINK_CASES) {
    seen.push(await withLink(at, async (target, dir) => {
      const paths = pathsOf(root, DATA, ORACLE_FILE, dir, target, tmpdir());
      const w = await watched(() => mods.oracle().address);
      t.diagnostic(`${label}: oracle() ${saidBy(w.error)}`);
      const refusal = { ...refusalFacts(w.error, paths, target), ...linkFacts(target, dir) };
      // once the link is removed, the file is born where it was: regular, 0600, a key read back on the next call
      rmSync(ORACLE_FILE, { force: true });
      const first = mods.oracle().address;
      const st = lstatSync(ORACLE_FILE);
      const born = readFileSync(ORACLE_FILE, 'utf8').trim();
      const keyShape = /^0x[0-9a-f]{64}$/.test(born);
      const bornOnceRemoved = { regular: st.isFile(), mode: (st.mode & 0o777).toString(8), keyShape, addressOfItsKey: keyShape && addressOf(born) === first, sameOnNextCall: mods.oracle().address === first, targetAbsent: !existsSync(target) };
      return { label, refusal, bornOnceRemoved };
    }));
  }
  assert.deepEqual(seen, LINK_CASES.map(([label]) => ({
    label,
    refusal: { refused: true, isError: true, namesOracleKeyUnderDataDir: true, namesNoAbsolutePath: true, namesNotTheTarget: true, noHexRun: true, targetAbsent: true, targetFolderEmpty: true, linkUnchanged: true },
    bornOnceRemoved: { regular: true, mode: '600', keyShape: true, addressOfItsKey: true, sameOnNextCall: true, targetAbsent: true },
  })));
});

test('GET /api/signer: a dangling symbolic link at oracle.key is a 500 whose error is the message of oracle(), its body naming no path, the target never created', async (t) => {
  const seen = [];
  for (const [label, at] of LINK_CASES) {
    seen.push(await withLink(at, async (target, dir) => {
      const paths = pathsOf(root, DATA, ORACLE_FILE, dir, target, tmpdir());
      const r = await get('/api/signer');
      const said = errorOf(r.text);
      t.diagnostic(mask(`${label}: GET /api/signer ${r.status} ${said.slice(0, 240)}`));
      const after = linkFacts(target, dir);
      // the reference: what oracle() itself says for the same link, read after the route (a refusal changes nothing)
      const w = await watched(() => mods.oracle().address);
      const message = w.error instanceof Error ? w.error.message : undefined;
      return {
        label, status: r.status,
        errorIsTheMessageOfOracle: message !== undefined && said === message,
        bodyNamesNoAbsolutePath: !ABSOLUTE_PATH.test(said) && !paths.some((p) => r.text.includes(p)),
        bodyNamesNotTheTarget: !r.text.includes(basename(target)),
        noHexRunInError: !hexRunOutside(said, paths),
        ...after,
      };
    }));
  }
  assert.deepEqual(seen, LINK_CASES.map(([label]) => ({
    label, status: 500, errorIsTheMessageOfOracle: true, bodyNamesNoAbsolutePath: true, bodyNamesNotTheTarget: true, noHexRunInError: true,
    targetAbsent: true, targetFolderEmpty: true, linkUnchanged: true,
  })));
});

test('oracle(): a regular key file created by another writer between the existence check and the creation is read back, its address returned, the file kept', (t) => {
  mkdirSync(DATA, { recursive: true });
  rmSync(ORACLE_FILE, { force: true });
  const writers = fresh();
  const content = `${writers}\n`;
  try {
    const r = racing(() => writeFileSync(ORACLE_FILE, content, { mode: 0o600, flag: 'wx' }), () => mods.oracle().address);
    t.diagnostic(`oracle() ${saidBy(r.error)}`);
    const st = lstatSync(ORACLE_FILE);
    assert.deepEqual({
      creationReached: r.planted,
      threw: r.error !== undefined,
      returnsTheWritersAddress: r.value === addressOf(writers),
      fileKeepsTheWritersContent: readFileSync(ORACLE_FILE, 'utf8') === content,
      regular: st.isFile(),
      nextCallSame: mods.oracle().address === addressOf(writers),
    }, { creationReached: true, threw: false, returnsTheWritersAddress: true, fileKeepsTheWritersContent: true, regular: true, nextCallSame: true });
  } finally { rmSync(ORACLE_FILE, { force: true }); }
});

test('oracle(): a dangling link put at oracle.key between the existence check and the creation is refused like a link found there, its target never created', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-oracle-link-target-'));
  const target = join(dir, LINK_TARGET_NAME);
  try {
    mkdirSync(DATA, { recursive: true });
    rmSync(ORACLE_FILE, { force: true });
    const paths = pathsOf(root, DATA, ORACLE_FILE, dir, target, tmpdir());
    const r = racing(() => symlinkSync(target, ORACLE_FILE), () => mods.oracle().address);
    t.diagnostic(`oracle() ${saidBy(r.error)}`);
    assert.deepEqual({ creationReached: r.planted, ...refusalFacts(r.error, paths, target), ...linkFacts(target, dir) }, {
      creationReached: true, refused: true, isError: true, namesOracleKeyUnderDataDir: true, namesNoAbsolutePath: true, namesNotTheTarget: true, noHexRun: true,
      targetAbsent: true, targetFolderEmpty: true, linkUnchanged: true,
    });
  } finally {
    rmSync(ORACLE_FILE, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- unit L2: an entry at oracle.key that is gone before oracle() looks at it again ----
test('oracle(): an entry put at oracle.key in the creation window and gone before the re-check is refused like a link found there, never with Node\'s ENOENT, no path, nothing created', async (t) => {
  // the reference: the refusal of a dangling link found at oracle.key (unit W)
  const reference = await withLink(LINK_CASES[0][1], () => watched(() => mods.oracle().address));
  assert.ok(reference.error instanceof Error, 'a dangling link at oracle.key is refused (the reference refusal)');
  mkdirSync(DATA, { recursive: true });
  rmSync(ORACLE_FILE, { force: true });
  const writers = fresh();
  const paths = pathsOf(root, DATA, ORACLE_FILE, tmpdir());
  try {
    const r = racing(() => writeFileSync(ORACLE_FILE, `${writers}\n`, { mode: 0o600, flag: 'wx' }), () => mods.oracle().address, () => rmSync(ORACLE_FILE, { force: true }));
    t.diagnostic(`oracle() ${saidBy(r.error)}`);
    const message = r.error instanceof Error ? r.error.message : '';
    assert.deepEqual({
      creationReached: r.planted,
      ...errorShape(r.error),
      namesNoAbsolutePath: r.error !== undefined && !ABSOLUTE_PATH.test(message) && !paths.some((p) => toldBy(r.error).includes(p)),
      noHexRun: r.error !== undefined && !hexRunOutside(toldBy(r.error), paths),
      leakedRuns: leakedRuns([writers], r.error !== undefined ? shown(r.error) : ''),
      nothingAtThePath: lstatSync(ORACLE_FILE, { throwIfNoEntry: false }) === undefined,
    }, {
      creationReached: true, class: 'Error', message: mask((reference.error as Error).message), extras: [], hasCause: false,
      namesNoAbsolutePath: true, noHexRun: true, leakedRuns: 0, nothingAtThePath: true,
    });
  } finally { rmSync(ORACLE_FILE, { force: true }); }
});
