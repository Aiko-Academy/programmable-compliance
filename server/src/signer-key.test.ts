// SPDX-License-Identifier: AGPL-3.0
// Witness of the service signer's key file outside dev-keys mode (unit S, fix/signer-key-file), written before the code.
// chargerSignataire (regles.ts) reads the P-256 key of the service's Compliance Rules Engine from a file under
// PC_DATA_DIR: signer.key when dev keys are off, as here on the served chain Hoodi with PC_DEV_KEYS unset
// (dev-signer.key in dev-keys mode, witnessed by dev-signer-key.test.ts). The signer's org is the serviceSignerOrg of the
// trust tracker (deployments/<chainId>-trust.json). The SDK's InstitutionSigner hands the content to ethers' getBytes,
// which quotes a malformed input in its error, and the callers answer a failure with its message in an HTTP 500 body:
// GET /api/signer, and the evaluate routes through the ExampleRulesEngine constructor (POST /api/repo/:id/evaluate here:
// the repo legs are signed by the service's engine in both modes, right after one wrapper read). A content still
// malformed once trimmed is refused before the SDK reads it, no part of it shown, the file left as it is; surrounding
// whitespace stays accepted, and a missing file is still born here. Keys are canaries made at run time by node:crypto
// (ECDH on prime256v1), never a literal, and the expected public point is node:crypto's (OpenSSL), not the SDK's. A leak
// is any run of 12 hex digits of a canary in an error, a body, a log line or an event. PC_RPC points at a stub JSON-RPC
// server on 127.0.0.1 that answers the chain id and the wrapper reads of lireWrapper (chaine.ts) and refuses every other
// call: nothing leaves the machine.
// Unit N (fix/p256-range), written before the code: a content of the right shape that is not a P-256 private key (0, the
// order n, above it, 2^256 - 1) is refused by the loader itself with the message of a malformed file, before the SDK reads
// it (the SDK's curve library refuses it today without quoting it, a later 1.x could), the file left as it is; the
// boundaries 1 and n - 1 stay accepted. The order n is read at run time from OpenSSL's explicit curve parameters, never
// written as a literal (key-range-pins.test.ts checks that reading against the curve).
// Run: cd server && node --import tsx --test src/signer-key.test.ts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createECDH, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { AbiCoder, id } from 'ethers';

const root = mkdtempSync(join(tmpdir(), 'pc-signer-key-'));
const DATA = join(root, 'data');
const DEPLOYMENTS = join(root, 'deployments');
const CHAIN = 560048;
/** The file this mode reads, and the one it must never touch. */
const FILE = join(DATA, 'signer.key');
const OTHER_FILE = join(DATA, 'dev-signer.key');
const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
const KEY_VARIABLE = /^PC_(?:DEV_|REPO_)?KEY_/;
/** The service signer's org in the trust tracker: made at run time from a label. */
const ORG = id('unit S: the service signer org');

// the environment the modules read when they load: the served chain, dev keys off, the data and the pack deployment under
// the temporary folder, no key of the calling shell, no settlement node
for (const k of Object.keys(process.env)) if (KEY_VARIABLE.test(k)) delete process.env[k];
delete process.env.PC_DEV_KEYS;
Object.assign(process.env, { PC_DATA_DIR: DATA, PC_DEPLOYMENTS_DIR: DEPLOYMENTS, PC_CHAIN_ID: String(CHAIN) });
delete process.env.PC_NODE_URL;
// the pack deployment of the chain and its trust tracker: its Policy Manager is not the one the stub's wrapper names, so
// the wrapper reads as not attached and the engine runs on its default checks
mkdirSync(DEPLOYMENTS, { recursive: true });
writeFileSync(join(DEPLOYMENTS, `${CHAIN}.json`), JSON.stringify({ chainId: CHAIN, block: 1, owner: A(40), PolicyManager: A(50), InstitutionSignatureVerifier: A(51) }));
writeFileSync(join(DEPLOYMENTS, `${CHAIN}-trust.json`), JSON.stringify({ attestationDomain: A(51), serviceSignerOrg: ORG, block: 1 }));

/** A P-256 private key made at run time by node:crypto: 0x and 64 hex digits. */
const fresh = (): string => { const e = createECDH('prime256v1'); e.generateKeys(); return `0x${e.getPrivateKey('hex').padStart(64, '0')}`; };
/** The public point of a key, computed by node:crypto, never by the SDK under test: 0x and 64 hex digits per coordinate. */
const pointOf = (key: string): { qx: string; qy: string } => {
  const e = createECDH('prime256v1');
  e.setPrivateKey(Buffer.from(key.slice(2), 'hex'));
  const h = e.getPublicKey('hex'); // uncompressed: 04, x, y
  return { qx: `0x${h.slice(2, 66)}`, qy: `0x${h.slice(66, 130)}` };
};
const runsOf = (s: string) => { const h = s.replace(/^0x/i, '').toLowerCase(); return Array.from({ length: Math.max(0, h.length - 11) }, (_, i) => h.slice(i, i + 12)).filter((r) => /^[0-9a-f]{12}$/.test(r)); };
const leakedRuns = (secrets: string[], ...texts: string[]) => { const hay = texts.join('\n').toLowerCase(); return [...new Set(secrets.flatMap(runsOf))].filter((r) => hay.includes(r)).length; };
/** What an error shows: its message, its stack and every own property. */
const shown = (e: unknown) => e instanceof Error
  ? [e.message, String(e.stack), ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 });
/** Any run of 8 hex digits masked: what the service said can be shown in the test output without showing a key. */
const mask = (s: string) => s.replace(/[0-9a-fA-F]{8,}/g, '<hex>').replace(/\r/g, '<CR>').replace(/\n/g, '<LF>');

/** Contents a key file can hold that stay malformed once trimmed: the four shapes of the spec, then empty, absurd and oversized ones. */
const MALFORMED: [string, (k: string, k2: string) => string][] = [
  ['no 0x prefix', (k) => `${k.slice(2)}\n`],
  ['63 hex digits', (k) => `${k.slice(0, -1)}\n`],
  ['65 hex digits', (k) => `${k}f\n`],
  ['a non-hex character', (k) => `${k.slice(0, 40)}g${k.slice(41)}\n`],
  ['an empty file', () => ''],
  ['two keys on two lines', (k, k2) => `${k}\n${k2}\n`],
  ['a JSON object holding the key', (k) => `${JSON.stringify({ privateKey: k })}\n`],
  ['oversized: 64 keys run together', (k) => `${k}${k.slice(2).repeat(63)}\n`],
];
/** Contents that read as the key once trimmed: accepted, as today. */
const WELL_FORMED: [string, (k: string) => string][] = [
  ['as the service writes it (one trailing newline)', (k) => `${k}\n`],
  ['no trailing newline', (k) => k],
  ['surrounded by spaces, a tab and a CRLF', (k) => `  \t${k} \r\n`],
  ['upper-case hex digits', (k) => `0x${k.slice(2).toUpperCase()}\n`],
];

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
/** The order n of P-256 as OpenSSL states it: the fifth field of the ECParameters of an SPKI exported with explicit
 *  parameters (SEC 1, C.2: version, fieldID, curve, base, order, cofactor). The key pair is thrown away. */
const p256Order = (): bigint => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1', paramEncoding: 'explicit' });
  const b = publicKey.export({ type: 'spki', format: 'der' });
  const [algorithm] = children(b, der(b, 0));
  const [, parameters] = children(b, algorithm);
  const order = children(b, parameters)[4];
  return BigInt(`0x${b.subarray(order.start, order.end).toString('hex')}`);
};
const N = p256Order();
/** A 256-bit integer as a key file holds it: 0x and 64 hex digits. */
const hex64 = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}`;
/** A value drawn at run time between n and 2^256 - 1: a canary of the right shape that is not a P-256 private key. */
const aboveOrder = () => N + (BigInt(`0x${randomBytes(32).toString('hex')}`) % ((1n << 256n) - N));
/** Contents of the right shape once trimmed (0x and 64 hex digits) that are not P-256 private keys: outside [1, n - 1]. */
const OUT_OF_RANGE: [string, () => string][] = [
  ['0', () => `${hex64(0n)}\n`],
  ['n, the order of the curve', () => `${hex64(N)}\n`],
  ['n + 1', () => `${hex64(N + 1n)}\n`],
  ['2^256 - 1', () => `${hex64((1n << 256n) - 1n)}\n`],
  ['the all-zero key, surrounded by spaces, a tab and a CRLF', () => `  \t0x${'0'.repeat(64)} \r\n`],
  ['n in upper-case hex digits', () => `0x${N.toString(16).padStart(64, '0').toUpperCase()}\n`],
  ['a random value between n and 2^256 - 1', () => `${hex64(aboveOrder())}\n`],
];
/** The boundaries of the range, both P-256 private keys. */
const BOUNDARIES: [string, string][] = [['1', hex64(1n)], ['n - 1', hex64(N - 1n)]];
/** A content malformed for the existing check (63 hex digits): the refusal every out-of-range content must give. */
const malformedContent = () => `${fresh().slice(0, -1)}\n`;

/** Puts exactly `content` in the key file, created 0600 as the service creates it. */
const writeKeyFile = (content: string) => { mkdirSync(DATA, { recursive: true }); rmSync(FILE, { force: true }); writeFileSync(FILE, content, { mode: 0o600 }); };

// the stub chain: the chain id, and the seven wrapper reads lireWrapper makes before the route builds the engine; an
// error for every other call (the Policy Manager reads that follow the engine fail there)
const coder = AbiCoder.defaultAbiCoder();
const selector = (signature: string) => id(signature).slice(0, 10);
const WRAPPER_READS: Record<string, string> = {
  [selector('symbol()')]: coder.encode(['string'], ['wFUND']),
  [selector('name()')]: coder.encode(['string'], ['Policy Wrapper FUND']),
  [selector('decimals()')]: coder.encode(['uint8'], [6]),
  [selector('totalSupply()')]: coder.encode(['uint256'], [0]),
  [selector('underlying()')]: coder.encode(['address'], [A(60)]),
  [selector('paused()')]: coder.encode(['bool'], [false]),
  [selector('policyManager()')]: coder.encode(['address'], [A(61)]),
};
type Call = { id?: unknown; method?: string; params?: { data?: string; input?: string }[] };
const rpc: Server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let msg: unknown = null;
    try { msg = JSON.parse(body); } catch { /* answered as an unknown call */ }
    const one = (m: Call | null) => {
      if (m?.method === 'eth_chainId') return { jsonrpc: '2.0', id: m.id, result: `0x${CHAIN.toString(16)}` };
      if (m?.method === 'net_version') return { jsonrpc: '2.0', id: m.id, result: String(CHAIN) };
      const answer = m?.method === 'eth_call' ? WRAPPER_READS[String(m.params?.[0]?.data ?? m.params?.[0]?.input ?? '').slice(0, 10).toLowerCase()] : undefined;
      if (answer) return { jsonrpc: '2.0', id: m!.id, result: answer };
      return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32601, message: 'stub: no chain behind this RPC' } };
    };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(Array.isArray(msg) ? msg.map(one) : one(msg as Call | null)));
  });
});

let base = '';
let app: Server;
let mods: {
  chargerSignataire: typeof import('./regles.js').chargerSignataire;
  repos: typeof import('./repo.js').repos;
  abonner: typeof import('./evenements.js').abonner;
};

before(async () => {
  await new Promise<void>((ok) => { rpc.listen(0, '127.0.0.1', () => ok()); });
  process.env.PC_RPC = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
  const regles = await import('./regles.js');
  const repo = await import('./repo.js');
  const policyManager = await import('./policy-manager.js');
  const { abonner } = await import('./evenements.js');
  mods = { chargerSignataire: regles.chargerSignataire, repos: repo.repos, abonner };
  const e = express();
  e.use(express.json());
  e.use('/', policyManager.routeur); e.use('/', repo.routeur);
  await new Promise<void>((ok) => { app = e.listen(0, '127.0.0.1', () => ok()); });
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

after(async () => {
  for (const s of [app, rpc]) { s?.closeAllConnections?.(); await new Promise<void>((ok) => (s ? s.close(() => ok()) : ok())); }
  rmSync(root, { recursive: true, force: true });
});

/** Runs `f` and keeps what it printed (console) and what it broadcast (events). */
async function watched<T>(f: () => Promise<T> | T): Promise<{ value?: T; error?: unknown; logs: string; events: string }> {
  const c = console as unknown as Record<string, (...a: unknown[]) => void>;
  const saved = Object.fromEntries(['log', 'error', 'warn', 'info', 'debug'].map((k) => [k, c[k]]));
  const logs: string[] = [];
  for (const k of Object.keys(saved)) c[k] = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === 'string' ? x : inspect(x, { depth: 8 }))).join(' ')); };
  const events: string[] = [];
  const off = mods.abonner((ev) => events.push(JSON.stringify(ev)));
  try {
    const value = await f();
    return { value, logs: logs.join('\n'), events: events.join('\n') };
  } catch (error) {
    return { error, logs: logs.join('\n'), events: events.join('\n') };
  } finally { Object.assign(c, saved); off(); }
}
const get = async (path: string) => { const r = await fetch(base + path); return { status: r.status, text: await r.text() }; };
const post = async (path: string) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return { status: r.status, text: await r.text() }; };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

// a case 2B repo waiting for its evaluation: its collateral leg is on the served chain, so the route reads that wrapper
// on the stub and then builds the example engine
const REPO = 'GMRA-UNIT-S-0002/0001';
const EVALUATE = `/api/repo/${encodeURIComponent(REPO)}/evaluate`;
const putRepo = () => mods.repos.put({
  id: REPO, uetr: `0x${'5b'.repeat(16)}`, createdAt: new Date().toISOString(), variant: 'B', status: 'constructed', borrower: 'SGBK', lender: 'FRBK',
  cash: { wrapper: A(24), symbol: 'wCBDC-EUR', decimals: 6, amount: '1.0', units: '1000000' },
  collateral: { wrapper: A(26), symbol: 'wFUND', decimals: 6, quantity: '1.0', units: '1000000' },
  rateBps: 0, lltvBps: 9000, initialLtvBps: 5000, maturity: '2027-01-15',
  price: { value: '1.0000', currency: 'EUR', price36: '1', scale: '1', signer: A(9), signedAt: 0, signature: '0x', hash: '0x' },
  envelope: { uetr: `0x${'5b'.repeat(16)}`, asset: A(26), amount: 1_000_000n, parties: [{ role: 'borrower', wallet: A(2), jurisdiction: 'SG' }, { role: 'lender', wallet: A(1), jurisdiction: 'FR' }] },
  envelopeHash: '0x', evidence: [], legs: [], attestations: [],
} as unknown as Parameters<typeof mods.repos.put>[0]);

test('chargerSignataire: a signer.key still malformed once trimmed is refused, no part of it shown, the file left as it was', async (t) => {
  const seen = [];
  for (const [shape, f] of MALFORMED) {
    const k = fresh(), k2 = fresh();
    const content = f(k, k2);
    writeKeyFile(content);
    const w = await watched(() => mods.chargerSignataire());
    t.diagnostic(`${shape}: ${w.error ? `refused: ${mask(messageOf(w.error)).slice(0, 240)}` : 'accepted'}`);
    seen.push({ shape, refused: w.error instanceof Error, leakedRuns: leakedRuns([k, k2], w.error ? shown(w.error) : '', w.logs, w.events), fileUnchanged: readFileSync(FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, MALFORMED.map(([shape]) => ({ shape, refused: true, leakedRuns: 0, fileUnchanged: true })));
});

test('GET /api/signer: a malformed signer.key is a 500 whose body holds no run of the file', async (t) => {
  const seen = [];
  for (const [shape, f] of MALFORMED) {
    const k = fresh(), k2 = fresh();
    const content = f(k, k2);
    writeKeyFile(content);
    const w = await watched(() => get('/api/signer'));
    const body = w.value?.text ?? shown(w.error);
    t.diagnostic(mask(`${shape}: ${w.value?.status} ${body.slice(0, 240)}`));
    seen.push({ shape, status: w.value?.status, leakedRuns: leakedRuns([k, k2], body, w.logs, w.events), fileUnchanged: readFileSync(FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, MALFORMED.map(([shape]) => ({ shape, status: 500, leakedRuns: 0, fileUnchanged: true })));
});

test('POST /api/repo/:id/evaluate: the route builds the example engine, and a malformed signer.key is a 500 whose body holds no run of the file', async (t) => {
  // the witness that the stub drives the route to the engine: with no key file, the engine's signer creates one
  rmSync(FILE, { force: true });
  putRepo();
  const reach = await watched(() => post(EVALUATE));
  t.diagnostic(mask(`no key file: ${reach.value?.status} ${(reach.value?.text ?? shown(reach.error)).slice(0, 240)}`));
  assert.ok(existsSync(FILE), 'the route reached chargerSignataire through the ExampleRulesEngine constructor (it created the key file)');
  const seen = [];
  for (const [shape, f] of MALFORMED) {
    const k = fresh(), k2 = fresh();
    const content = f(k, k2);
    writeKeyFile(content);
    putRepo();
    const w = await watched(() => post(EVALUATE));
    const body = w.value?.text ?? shown(w.error);
    t.diagnostic(mask(`${shape}: ${w.value?.status} ${body.slice(0, 240)}`));
    seen.push({ shape, status: w.value?.status, leakedRuns: leakedRuns([k, k2], body, w.logs, w.events), fileUnchanged: readFileSync(FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, MALFORMED.map(([shape]) => ({ shape, status: 500, leakedRuns: 0, fileUnchanged: true })));
});

test('a well-formed signer.key gives the public point of its key under the trust tracker\'s org, surrounding whitespace accepted as today, the key never shown', async () => {
  const seen = [], expected = [];
  for (const [shape, f] of WELL_FORMED) {
    const k = fresh();
    const content = f(k);
    writeKeyFile(content);
    const w = await watched(() => mods.chargerSignataire());
    const r = await get('/api/signer');
    const body = JSON.parse(r.text) as { orgId?: string; qx?: string; qy?: string };
    seen.push({ shape, signer: w.value ? { orgId: w.value.orgId, qx: w.value.qx, qy: w.value.qy } : `threw: ${mask(messageOf(w.error))}`, status: r.status, route: { orgId: body.orgId, qx: body.qx, qy: body.qy }, leakedRuns: leakedRuns([k], r.text), fileUnchanged: readFileSync(FILE, 'utf8') === content });
    expected.push({ shape, signer: { orgId: ORG, ...pointOf(k) }, status: 200, route: { orgId: ORG, ...pointOf(k) }, leakedRuns: 0, fileUnchanged: true });
  }
  assert.deepEqual(seen, expected);
});

test('a missing signer.key is created, 0600, holding 0x and 64 hex digits, and the next call reads the same signer back', async () => {
  rmSync(FILE, { force: true });
  const first = mods.chargerSignataire();
  assert.ok(existsSync(FILE), 'the key file is created');
  assert.equal(statSync(FILE).mode & 0o777, 0o600, 'readable by the service account only');
  const born = readFileSync(FILE, 'utf8').trim();
  assert.equal(/^0x[0-9a-f]{64}$/.test(born), true, 'it holds a private key: 0x and 64 hex digits (the content is not shown)');
  assert.deepEqual({ qx: first.qx, qy: first.qy }, pointOf(born), 'the signer returned is the key written');
  const again = mods.chargerSignataire();
  assert.deepEqual({ qx: again.qx, qy: again.qy }, { qx: first.qx, qy: first.qy }, 'the next call reads the same key back, it does not make another');

  // the same through the route
  rmSync(FILE, { force: true });
  const r1 = await get('/api/signer'), r2 = await get('/api/signer');
  assert.equal(r1.status, 200);
  assert.ok(existsSync(FILE), 'the route created the key file');
  assert.equal(statSync(FILE).mode & 0o777, 0o600, 'readable by the service account only');
  const bornByRoute = readFileSync(FILE, 'utf8').trim();
  assert.equal(/^0x[0-9a-f]{64}$/.test(bornByRoute), true, 'it holds a private key: 0x and 64 hex digits (the content is not shown)');
  const p1 = JSON.parse(r1.text) as { qx?: string; qy?: string }, p2 = JSON.parse(r2.text) as { qx?: string; qy?: string };
  assert.deepEqual({ qx: p1.qx, qy: p1.qy }, pointOf(bornByRoute), 'GET /api/signer returns the point of the key it wrote');
  assert.deepEqual({ qx: p2.qx, qy: p2.qy }, { qx: p1.qx, qy: p1.qy }, 'the next call returns the same point');
  assert.equal(leakedRuns([bornByRoute], r1.text, r2.text), 0, 'the key never reaches a body');
  assert.equal(existsSync(OTHER_FILE), false, 'outside dev keys the service never reads or creates dev-signer.key');
});

/** The own properties of an error beyond its message and stack (a cause, a code, a value...). */
const extrasOf = (e: unknown) => (e instanceof Error ? Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message') : undefined);

test('chargerSignataire: a signer.key of the right shape that is not a P-256 private key is refused with the error of a malformed file, the file left as it was', async (t) => {
  writeKeyFile(malformedContent());
  const reference = await watched(() => mods.chargerSignataire());
  assert.ok(reference.error instanceof Error, 'a malformed signer.key is refused (the reference refusal)');
  const refusal = { message: mask(messageOf(reference.error)), extras: extrasOf(reference.error) };
  const seen = [];
  for (const [shape, f] of OUT_OF_RANGE) {
    const content = f();
    writeKeyFile(content);
    const w = await watched(() => mods.chargerSignataire());
    t.diagnostic(`${shape}: ${w.error ? `refused: ${mask(messageOf(w.error)).slice(0, 240)}` : 'accepted'}`);
    seen.push({ shape, refused: w.error instanceof Error, message: w.error === undefined ? undefined : mask(messageOf(w.error)), extras: extrasOf(w.error), leakedRuns: leakedRuns([content.trim()], w.error ? shown(w.error) : '', w.logs, w.events), fileUnchanged: readFileSync(FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, OUT_OF_RANGE.map(([shape]) => ({ shape, refused: true, ...refusal, leakedRuns: 0, fileUnchanged: true })));
});

test('GET /api/signer: a signer.key out of the P-256 range is a 500 with the body of a malformed file', async (t) => {
  writeKeyFile(malformedContent());
  const reference = await get('/api/signer');
  assert.equal(reference.status, 500, 'a malformed signer.key is a 500 (the reference refusal)');
  const seen = [];
  for (const [shape, f] of OUT_OF_RANGE) {
    const content = f();
    writeKeyFile(content);
    const w = await watched(() => get('/api/signer'));
    const body = w.value?.text ?? shown(w.error);
    t.diagnostic(mask(`${shape}: ${w.value?.status} ${body.slice(0, 240)}`));
    seen.push({ shape, status: w.value?.status, body: mask(body), fileUnchanged: readFileSync(FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, OUT_OF_RANGE.map(([shape]) => ({ shape, status: 500, body: mask(reference.text), fileUnchanged: true })));
});

test('POST /api/repo/:id/evaluate: a signer.key out of the P-256 range is a 500 with the body of a malformed file', async (t) => {
  // the reference: the route answers a malformed signer.key with the loader's own refusal, so it reaches the loader
  writeKeyFile(malformedContent());
  const loaderRefusal = messageOf((await watched(() => mods.chargerSignataire())).error);
  putRepo();
  const reference = await post(EVALUATE);
  assert.deepEqual({ status: reference.status, error: (JSON.parse(reference.text) as { error?: string }).error }, { status: 500, error: loaderRefusal }, 'the route answers a malformed signer.key with the loader\'s refusal (the reference)');
  const seen = [];
  for (const [shape, f] of OUT_OF_RANGE) {
    const content = f();
    writeKeyFile(content);
    putRepo();
    const w = await watched(() => post(EVALUATE));
    const body = w.value?.text ?? shown(w.error);
    t.diagnostic(mask(`${shape}: ${w.value?.status} ${body.slice(0, 240)}`));
    seen.push({ shape, status: w.value?.status, body: mask(body), fileUnchanged: readFileSync(FILE, 'utf8') === content });
  }
  assert.deepEqual(seen, OUT_OF_RANGE.map(([shape]) => ({ shape, status: 500, body: mask(reference.text), fileUnchanged: true })));
});

test('the P-256 boundaries 1 and n - 1 in signer.key are accepted: the signer and GET /api/signer give the point node:crypto derives under the trust tracker\'s org', async () => {
  const seen = [], expected = [];
  for (const [shape, k] of BOUNDARIES) {
    const content = `${k}\n`;
    writeKeyFile(content);
    const w = await watched(() => mods.chargerSignataire());
    const r = await get('/api/signer');
    const body = JSON.parse(r.text) as { orgId?: string; qx?: string; qy?: string };
    seen.push({ shape, signer: w.value ? { orgId: w.value.orgId, qx: w.value.qx, qy: w.value.qy } : `threw: ${mask(messageOf(w.error))}`, status: r.status, route: { orgId: body.orgId, qx: body.qx, qy: body.qy }, fileUnchanged: readFileSync(FILE, 'utf8') === content });
    expected.push({ shape, signer: { orgId: ORG, ...pointOf(k) }, status: 200, route: { orgId: ORG, ...pointOf(k) }, fileUnchanged: true });
  }
  assert.deepEqual(seen, expected);
});
