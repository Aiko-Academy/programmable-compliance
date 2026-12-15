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
// Unit L2 (fix/signer-key-link), written before the code: chargerSignataire creates a missing signer.key after an
// existsSync check, which follows symbolic links, so a dangling link at signer.key reads as absent and the 'wx' creation
// then fails with Node's EEXIST error, whose message and properties carry the absolute path, and GET /api/signer returns
// it in its 500 body; a regular file another writer creates between the check and the creation makes the loader throw
// EEXIST instead of reading it. Pinned through chargerSignataire and GET /api/signer: a dangling link at signer.key (its
// target missing in a separate temporary folder, or that folder missing too) is refused by an Error naming signer.key
// under PC_DATA_DIR, with no absolute path, no name of the target, no run of 12 hex digits, no own property beyond its
// message and stack and no cause; the target is never created, the link is left as it was, and once the link is removed
// the file is born 0600 as today. A file that appears between the check and the creation is driven by a hook on node:fs
// (racing, below, the hook of key-reads.test.ts): a regular well-formed key file is read back and its signer returned; a
// malformed, out-of-range or still empty one is refused with the error of a malformed file found there; a dangling link
// is refused as a link found there. Beyond the brief's items for the loader, by analogy with the oracle (key-reads.test.ts,
// unit L2): an entry that appears in the window and is gone before the loader looks again is refused as a link found
// there, never with Node's ENOENT. Not pinned, the brief being silent: a link at signer.key whose target exists.
// Run: cd server && node --import tsx --test src/signer-key.test.ts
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

// ---- unit L2: a missing signer.key is created without following a link at its path ----
/** The base name of the key file this mode reads: the only name its refusals give. */
const NAME = basename(FILE);
const LINK_TARGET_NAME = 'link-target.key';
/** Where the dangling link at the key file points, in a separate temporary folder `dir`: the target only is missing, or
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
const escaped = (s: string) => s.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
/** True when `text` names `name` as a whole word: dev-signer.key does not name signer.key. */
const names = (text: string, name: string) => new RegExp(`(?:^|[^\\w-])${escaped(name)}(?![\\w-])`).test(text);
/** The facts of a refusal of a link at the key file, as booleans and names: no message, path or key is shown by an assertion. */
const refusalFacts = (error: unknown, paths: string[], target: string) => {
  const message = error instanceof Error ? error.message : '';
  return {
    refused: error !== undefined,
    class: error instanceof Error ? error.constructor.name : `not an Error: ${typeof error}`,
    namesTheFileUnderDataDir: names(message, `${NAME} under PC_DATA_DIR`),
    namesNotTheOtherFile: !names(message, basename(OTHER_FILE)),
    namesNoAbsolutePath: error !== undefined && !ABSOLUTE_PATH.test(message) && !paths.some((p) => toldBy(error).includes(p)),
    namesNotTheTarget: error !== undefined && !toldBy(error).includes(basename(target)),
    noHexRun: error !== undefined && !hexRunOutside(toldBy(error), paths),
    extras: extrasOf(error),
    hasCause: error instanceof Error && 'cause' in error,
  };
};
/** The refusal the spec asks for: an Error naming the key file under PC_DATA_DIR, nothing else, no Node error property. */
const REFUSED = () => ({ refused: true, class: 'Error', namesTheFileUnderDataDir: true, namesNotTheOtherFile: true, namesNoAbsolutePath: true, namesNotTheTarget: true, noHexRun: true, extras: [], hasCause: false });
/** The link and its target after a call: the target not created, its folder as it was, the link kept. */
const linkFacts = (target: string, dir: string) => ({
  targetAbsent: !existsSync(target),
  targetFolderEmpty: readdirSync(dir).length === 0,
  linkUnchanged: lstatSync(FILE, { throwIfNoEntry: false })?.isSymbolicLink() === true && readlinkSync(FILE) === target,
});
const LINK_KEPT = { targetAbsent: true, targetFolderEmpty: true, linkUnchanged: true };
/** Runs `f` with a dangling symbolic link at the key file whose target `at` names in a separate temporary folder; the link
 *  and the folder are removed afterwards, whatever happens. */
async function withLink<T>(at: (dir: string) => string, f: (target: string, dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'pc-signer-link-target-'));
  try {
    mkdirSync(DATA, { recursive: true });
    rmSync(FILE, { force: true });
    const target = at(dir);
    symlinkSync(target, FILE);
    return await f(target, dir);
  } finally {
    rmSync(FILE, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
/** Runs `f` beside a concurrent writer: just before the first call of node:fs that would create the key file
 *  (writeFileSync, or openSync with a creating flag), `plant` puts the writer's own entry at that path, then the call goes
 *  on as it was asked; `gone`, when given, removes the writer's entry right after that call, whatever the call did. The
 *  hook stands for another process on the same folder, not for a part of the loader: it fires on any creating call to the
 *  path whatever its flag, the ESM exports of node:fs are synchronised so the modules' named imports see it, and node:fs
 *  is restored whatever happens. `planted` says the window was reached. While `plant` and `gone` run, the hook passes
 *  every call through. */
function racing<T>(plant: () => void, f: () => T, gone?: () => void): { value?: T; error?: unknown; planted: boolean } {
  const fsObject = fs as unknown as Record<'writeFileSync' | 'openSync', (...a: unknown[]) => unknown>;
  const real = { writeFileSync: fsObject.writeFileSync, openSync: fsObject.openSync };
  const at = resolve(FILE);
  let planted = false;
  /** True when this call is the one the writer races: the first call that would create the key file. */
  const raced = (path: unknown, flag: unknown, otherwise: string) => {
    if (planted) return false;
    const p = typeof path === 'string' ? path : path instanceof URL ? fileURLToPath(path) : undefined;
    const v = flag ?? otherwise;
    const creates = typeof v === 'number' ? (v & fs.constants.O_CREAT) !== 0 : /[wa]/.test(String(v));
    if (p === undefined || resolve(p) !== at || !creates) return false;
    planted = true;
    plant();
    return true;
  };
  const around = (isRaced: boolean, call: () => unknown) => { try { return call(); } finally { if (isRaced) gone?.(); } };
  fsObject.writeFileSync = function (this: unknown, ...a: unknown[]) {
    const o = a[2];
    const isRaced = raced(a[0], typeof o === 'object' && o !== null ? (o as { flag?: unknown }).flag : undefined, 'w');
    return around(isRaced, () => real.writeFileSync.apply(this, a));
  };
  fsObject.openSync = function (this: unknown, ...a: unknown[]) { const isRaced = raced(a[0], a[1], 'r'); return around(isRaced, () => real.openSync.apply(this, a)); };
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
const saidBy = (error: unknown) => (error !== undefined ? `threw: ${mask(messageOf(error)).slice(0, 240)}` : 'returned a signer');
const errorOf = (text: string): string => { try { return String((JSON.parse(text) as { error?: unknown }).error ?? ''); } catch { return ''; } };
/** True when `s` carries the public point node:crypto derives from `key`: compared, never shown. */
const isSignerOf = (s: { qx?: unknown; qy?: unknown } | undefined, key: string) => { const p = pointOf(key); return s?.qx === p.qx && s?.qy === p.qy; };

test('chargerSignataire: a dangling symbolic link at signer.key is refused by an Error naming signer.key under PC_DATA_DIR and no path, no extra property, its target never created, the link left as it was', async (t) => {
  const seen = [];
  for (const [label, at] of LINK_CASES) {
    seen.push(await withLink(at, async (target, dir) => {
      const paths = pathsOf(root, DATA, FILE, dir, target, tmpdir());
      const w = await watched(() => mods.chargerSignataire());
      t.diagnostic(`${label}: chargerSignataire() ${saidBy(w.error)}`);
      const refusal = { ...refusalFacts(w.error, paths, target), ...linkFacts(target, dir) };
      // once the link is removed, the file is born where it was: regular, 0600, its key read back on the next call
      rmSync(FILE, { force: true });
      const first = mods.chargerSignataire();
      const st = lstatSync(FILE);
      const born = readFileSync(FILE, 'utf8').trim();
      const keyShape = /^0x[0-9a-f]{64}$/.test(born);
      const bornOnceRemoved = { regular: st.isFile(), mode: (st.mode & 0o777).toString(8), keyShape, signerOfItsKey: keyShape && isSignerOf(first, born), sameOnNextCall: keyShape && isSignerOf(mods.chargerSignataire(), born), targetAbsent: !existsSync(target) };
      return { label, refusal, bornOnceRemoved };
    }));
  }
  assert.deepEqual(seen, LINK_CASES.map(([label]) => ({
    label,
    refusal: { ...REFUSED(), ...LINK_KEPT },
    bornOnceRemoved: { regular: true, mode: '600', keyShape: true, signerOfItsKey: true, sameOnNextCall: true, targetAbsent: true },
  })));
});

test('GET /api/signer: a dangling symbolic link at signer.key is a 500 whose error is the message of chargerSignataire, its body naming no path, the target never created', async (t) => {
  const seen = [];
  for (const [label, at] of LINK_CASES) {
    seen.push(await withLink(at, async (target, dir) => {
      const paths = pathsOf(root, DATA, FILE, dir, target, tmpdir());
      const r = await get('/api/signer');
      const said = errorOf(r.text);
      t.diagnostic(mask(`${label}: GET /api/signer ${r.status} ${said.slice(0, 240)}`));
      const after = linkFacts(target, dir);
      // the reference: what the loader itself says for the same link, read after the route (a refusal changes nothing)
      const w = await watched(() => mods.chargerSignataire());
      const message = w.error instanceof Error ? w.error.message : undefined;
      return {
        label, status: r.status,
        errorIsTheMessageOfTheLoader: message !== undefined && said === message,
        bodyNamesNoAbsolutePath: !ABSOLUTE_PATH.test(said) && !paths.some((p) => r.text.includes(p)),
        bodyNamesNotTheTarget: !r.text.includes(basename(target)),
        noHexRunInBody: !hexRunOutside(r.text, paths),
        ...after,
      };
    }));
  }
  assert.deepEqual(seen, LINK_CASES.map(([label]) => ({
    label, status: 500, errorIsTheMessageOfTheLoader: true, bodyNamesNoAbsolutePath: true, bodyNamesNotTheTarget: true, noHexRunInBody: true, ...LINK_KEPT,
  })));
});

test('chargerSignataire: a regular key file created by another writer between the existence check and the creation is read back, its signer returned, the file kept', (t) => {
  mkdirSync(DATA, { recursive: true });
  rmSync(FILE, { force: true });
  const writers = fresh();
  const content = `${writers}\n`;
  try {
    const r = racing(() => writeFileSync(FILE, content, { mode: 0o600, flag: 'wx' }), () => mods.chargerSignataire());
    t.diagnostic(`chargerSignataire() ${saidBy(r.error)}`);
    const st = lstatSync(FILE);
    assert.deepEqual({
      creationReached: r.planted,
      threw: r.error !== undefined,
      returnsTheWritersSigner: isSignerOf(r.value, writers),
      fileKeepsTheWritersContent: readFileSync(FILE, 'utf8') === content,
      regular: st.isFile(),
      nextCallSame: isSignerOf(mods.chargerSignataire(), writers),
    }, { creationReached: true, threw: false, returnsTheWritersSigner: true, fileKeepsTheWritersContent: true, regular: true, nextCallSame: true });
  } finally { rmSync(FILE, { force: true }); }
});

/** Contents another writer can leave at the key file in the creation window that the existing checks refuse: malformed,
 *  out of the P-256 range, or still empty (created, not yet written). */
const RACING_REFUSED: [string, () => string][] = [
  ['63 hex digits', malformedContent],
  ['n, the order of the curve', () => `${hex64(N)}\n`],
  ['an empty file (created, not yet written)', () => ''],
];

test('chargerSignataire: a key file another writer leaves in the creation window goes through the existing checks: malformed, out of range or empty, it is refused with the error of a malformed file found there, no part of it shown, the file left as it was', async (t) => {
  writeKeyFile(malformedContent());
  const reference = await watched(() => mods.chargerSignataire());
  assert.ok(reference.error instanceof Error, 'a malformed signer.key found there is refused (the reference refusal)');
  const refusal = { message: mask(messageOf(reference.error)), extras: extrasOf(reference.error) };
  const seen = [];
  for (const [shape, f] of RACING_REFUSED) {
    const content = f();
    rmSync(FILE, { force: true });
    try {
      const r = racing(() => writeFileSync(FILE, content, { mode: 0o600, flag: 'wx' }), () => mods.chargerSignataire());
      t.diagnostic(`${shape}: chargerSignataire() ${saidBy(r.error)}`);
      seen.push({ shape, creationReached: r.planted, refused: r.error instanceof Error, message: r.error === undefined ? undefined : mask(messageOf(r.error)), extras: extrasOf(r.error), leakedRuns: leakedRuns([content.trim()], r.error !== undefined ? shown(r.error) : ''), fileUnchanged: readFileSync(FILE, 'utf8') === content });
    } finally { rmSync(FILE, { force: true }); }
  }
  assert.deepEqual(seen, RACING_REFUSED.map(([shape]) => ({ shape, creationReached: true, refused: true, ...refusal, leakedRuns: 0, fileUnchanged: true })));
});

test('chargerSignataire: a dangling link put at signer.key between the existence check and the creation is refused like a link found there, its target never created', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-signer-link-target-'));
  const target = join(dir, LINK_TARGET_NAME);
  try {
    mkdirSync(DATA, { recursive: true });
    rmSync(FILE, { force: true });
    const paths = pathsOf(root, DATA, FILE, dir, target, tmpdir());
    const r = racing(() => symlinkSync(target, FILE), () => mods.chargerSignataire());
    t.diagnostic(`chargerSignataire() ${saidBy(r.error)}`);
    const facts = { creationReached: r.planted, ...refusalFacts(r.error, paths, target), ...linkFacts(target, dir) };
    // the reference: the refusal of the same link found at the path (it is still there)
    const found = await watched(() => mods.chargerSignataire());
    const sameAsALinkFoundThere = r.error instanceof Error && found.error instanceof Error && r.error.message === found.error.message;
    assert.deepEqual({ ...facts, sameAsALinkFoundThere }, { creationReached: true, ...REFUSED(), ...LINK_KEPT, sameAsALinkFoundThere: true });
  } finally {
    rmSync(FILE, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('chargerSignataire: an entry put at signer.key in the creation window and gone before the loader looks again is refused like a link found there, never with Node\'s error, nothing created', async (t) => {
  const reference = await withLink(LINK_CASES[0][1], () => watched(() => mods.chargerSignataire()));
  assert.ok(reference.error instanceof Error, 'a dangling link at signer.key is refused (the reference refusal)');
  mkdirSync(DATA, { recursive: true });
  rmSync(FILE, { force: true });
  const writers = fresh();
  const paths = pathsOf(root, DATA, FILE, tmpdir());
  try {
    const r = racing(() => writeFileSync(FILE, `${writers}\n`, { mode: 0o600, flag: 'wx' }), () => mods.chargerSignataire(), () => rmSync(FILE, { force: true }));
    t.diagnostic(`chargerSignataire() ${saidBy(r.error)}`);
    const message = r.error instanceof Error ? r.error.message : '';
    assert.deepEqual({
      creationReached: r.planted,
      refused: r.error !== undefined,
      class: r.error instanceof Error ? r.error.constructor.name : `not an Error: ${typeof r.error}`,
      sameAsALinkFoundThere: r.error instanceof Error && message === (reference.error as Error).message,
      namesNoAbsolutePath: r.error !== undefined && !ABSOLUTE_PATH.test(message) && !paths.some((p) => toldBy(r.error).includes(p)),
      noHexRun: r.error !== undefined && !hexRunOutside(toldBy(r.error), paths),
      extras: extrasOf(r.error),
      hasCause: r.error instanceof Error && 'cause' in r.error,
      leakedRuns: leakedRuns([writers], r.error !== undefined ? shown(r.error) : ''),
      nothingAtThePath: lstatSync(FILE, { throwIfNoEntry: false }) === undefined,
    }, {
      creationReached: true, refused: true, class: 'Error', sameAsALinkFoundThere: true, namesNoAbsolutePath: true, noHexRun: true, extras: [], hasCause: false, leakedRuns: 0, nothingAtThePath: true,
    });
  } finally { rmSync(FILE, { force: true }); }
});
