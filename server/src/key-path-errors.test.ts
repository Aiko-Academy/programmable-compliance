// SPDX-License-Identifier: AGPL-3.0
// Witness of the file-system failures of the two service key loaders (unit K2, fix/key-path-errors), written before the
// code. chargerSignataire (regles.ts: signer.key, or dev-signer.key in dev-keys mode) and oracle() (repo.ts: oracle.key)
// read a key file under PC_DATA_DIR, and the routes answer a failure with its message in an HTTP 500 body: GET
// /api/signer (both loaders), POST /api/repo/:id/evaluate (the signer, through the ExampleRulesEngine constructor) and
// POST /api/repo/:id/price (the oracle). Today a failure of node:fs in a loader reaches those bodies as Node's own error,
// whose message names the absolute path of the key file and whose own properties (errno, code, syscall, path) follow it:
//   - the data folder cannot be made: a regular file at its path (EEXIST), a link to itself (ELOOP), a parent that cannot
//     be written (EACCES);
//   - F2, the first look at the key path fails for a reason other than absence: a data folder that cannot be searched
//     (EACCES), a data folder that becomes a link to itself just before that look (ELOOP);
//   - F3, the creation fails for a reason other than EEXIST: a data folder that cannot be written (EACCES), a data folder
//     gone when the file is created (ENOENT), a data folder on a read-only volume (EROFS);
//   - F1, a regular file another writer puts in the creation window is seen by the re-check, then removed or swapped for
//     a dangling link before the read (ENOENT);
//   - F4, a key file found at the first look is removed before the read (ENOENT);
// and an entry that is not a regular file reaches the read: a directory (EISDIR), and a FIFO, whose synchronous read
// blocks the event loop until a writer comes, then takes what it sends.
// Pinned for each loader (this file runs signer.key and oracle.key; dev-key-path-errors.test.ts runs it again on
// dev-signer.key): every failure of node:fs in the loader (folder creation, the looks at the path, the creation, the open
// and the read) is refused by a plain Error whose message names "<base name> under PC_DATA_DIR" and Node's error code,
// that code only, with no absolute path, no other key file's name, no run of 12 hex digits, no own property beyond its
// message and stack and no cause; each route answers 500 with that very message. The read goes through a descriptor
// opened read-only and non-blocking and checked with fstat before any byte is read: a directory or a FIFO at the path
// (present before the call, or reached through a link at the path, or put in place of a regular file just before the
// read, which only a check on the opened descriptor can see) is refused with the loader's existing not-a-regular-file
// message (the refusal of a dangling link found at the path, read at run time), promptly (under PROMPT_MS), the entry
// left as it was and nothing taken from a FIFO. What stays, pinned here: a link whose target is a regular key file is
// still read through it (the existing suites pin the rest: a missing file born 'wx' 0600, a dangling link refused, a
// regular file appearing in the creation window read, malformed and out-of-range files refused). F1 with a dangling
// link expects ENOENT: the open must follow links for that last rule to hold.
// How: races are driven by a hook on node:fs (inWorld, below; the racing hook of key-reads.test.ts with more moments) that
// stands for another process on the same folder; permissions by chmod on the temporary folders (skipped when running as
// root, whom file modes do not bind); ELOOP by a self-referencing folder link; EROFS by pointing the data folder at the
// root of the file system where that is a read-only volume (macOS's sealed system volume, probed at load; elsewhere no
// read-only folder is known without privileges, and EROFS is left unpinned, the skip saying so). A FIFO that blocks the
// loader is released by a last-resort writer on a worker thread, armed before the call and acting UNBLOCK_AFTER_MS after
// its start, so the suite never hangs (should a loader stay blocked anyway, the writer ends the test process with a
// message on stderr rather than let it hang); that the writer had to act is a fact the tests expect false. Keys are
// canaries made at run time by node:crypto, never a literal, and no assertion shows one; nothing leaves the machine
// (PC_RPC is a stub on 127.0.0.1).
// Run: cd server && node --import tsx --test src/key-path-errors.test.ts src/dev-key-path-errors.test.ts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createECDH } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs, {
  chmodSync, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, realpathSync,
  renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { Worker } from 'node:worker_threads';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { AbiCoder, getAddress, id, keccak256 } from 'ethers';

/** The signer mode of this run: signer.key (dev keys off, on the served chain Hoodi) when this file is run, dev-signer.key
 *  when dev-key-path-errors.test.ts names the dev-keys mode before importing it. */
const DEV = (globalThis as Record<symbol, unknown>)[Symbol.for('pc.key-path-errors.mode')] === 'dev-keys';

const root = mkdtempSync(join(tmpdir(), DEV ? 'pc-dev-key-path-' : 'pc-key-path-'));
const DATA = join(root, 'data');
/** Where a scenario moves the real data folder while something else stands at its path. */
const ASIDE = join(root, 'data-aside');
const DEPLOYMENTS = join(root, 'deployments');
const CHAIN = DEV ? 31337 : 560048;
const SIGNER_FILE = join(DATA, DEV ? 'dev-signer.key' : 'signer.key');
const ORACLE_FILE = join(DATA, 'oracle.key');
/** Every key file name the service reads under PC_DATA_DIR: a refusal names its own and none of the others. */
const KEY_FILE_NAMES = ['signer.key', 'dev-signer.key', 'oracle.key'];
const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
const KEY_VARIABLE = /^PC_(?:DEV_|REPO_)?KEY_/;
/** The service signer's org in the trust tracker (signer.key mode): made at run time from a label. */
const ORG = id('unit K2: the service signer org');
/** A refusal of an entry that is not a regular file must come within this bound; a FIFO's read blocks far longer. */
const PROMPT_MS = 1000;
/** The last-resort writer releases a loader blocked on a FIFO after this delay. */
const UNBLOCK_AFTER_MS = 2000;
const LINK_TARGET_NAME = 'link-target.key';

// the environment the modules read when they load: the data and the pack deployment under the temporary folder, no key
// of the calling shell, no settlement node; dev keys on a dev chain, or off on the served chain with its trust tracker
for (const k of Object.keys(process.env)) if (KEY_VARIABLE.test(k)) delete process.env[k];
if (DEV) Object.assign(process.env, { PC_DEV_KEYS: '1' });
else delete process.env.PC_DEV_KEYS;
Object.assign(process.env, { PC_DATA_DIR: DATA, PC_DEPLOYMENTS_DIR: DEPLOYMENTS, PC_CHAIN_ID: String(CHAIN) });
delete process.env.PC_NODE_URL;
// the pack deployment of the chain: its Policy Manager is not the one the stub's wrapper names, so the wrapper reads as
// not attached and the engine runs on its default checks
mkdirSync(DEPLOYMENTS, { recursive: true });
writeFileSync(join(DEPLOYMENTS, `${CHAIN}.json`), JSON.stringify({ chainId: CHAIN, block: 1, owner: A(40), PolicyManager: A(50), InstitutionSignatureVerifier: A(51) }));
if (!DEV) writeFileSync(join(DEPLOYMENTS, `${CHAIN}-trust.json`), JSON.stringify({ attestationDomain: A(51), serviceSignerOrg: ORG, block: 1 }));

// ---- keys: canaries made at run time by node:crypto, and what a loader gives for them, computed without the code under test ----
/** A private key made at run time by node:crypto on `curve`: 0x and 64 hex digits. */
const freshOn = (curve: 'prime256v1' | 'secp256k1'): string => { const e = createECDH(curve); e.generateKeys(); return `0x${e.getPrivateKey('hex').padStart(64, '0')}`; };
/** The P-256 public point of a key, by node:crypto: 0x and 64 hex digits per coordinate. */
const pointOf = (key: string): { qx: string; qy: string } => {
  const e = createECDH('prime256v1');
  e.setPrivateKey(Buffer.from(key.slice(2), 'hex'));
  const h = e.getPublicKey('hex'); // uncompressed: 04, x, y
  return { qx: `0x${h.slice(2, 66)}`, qy: `0x${h.slice(66, 130)}` };
};
/** The address of a secp256k1 key: the last 20 bytes of the keccak-256 of the public point node:crypto computes. */
const addressOf = (key: string): string => {
  const e = createECDH('secp256k1');
  e.setPrivateKey(Buffer.from(key.slice(2), 'hex'));
  return getAddress(`0x${keccak256(`0x${e.getPublicKey('hex').slice(2)}`).slice(-40)}`);
};

// ---- what a refusal or a body shows ----
const runsOf = (s: string) => { const h = s.replace(/^0x/i, '').toLowerCase(); return Array.from({ length: Math.max(0, h.length - 11) }, (_, i) => h.slice(i, i + 12)).filter((r) => /^[0-9a-f]{12}$/.test(r)); };
const leakedRuns = (secrets: string[], ...texts: string[]) => { const hay = texts.join('\n').toLowerCase(); return [...new Set(secrets.flatMap(runsOf))].filter((r) => hay.includes(r)).length; };
/** What an error shows: its message, its stack and every own property. */
const shown = (e: unknown) => e instanceof Error
  ? [e.message, String(e.stack), ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 });
/** What a thrown value tells besides its stack: the message, then each other own property (a path, a code, a cause). */
const toldBy = (e: unknown) => (e instanceof Error
  ? [e.message, ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 }));
/** Any run of 8 hex digits masked: what the service said can be shown in the test output without showing a key. */
const mask = (s: string) => s.replace(/[0-9a-fA-F]{8,}/g, '<hex>').replace(/\r/g, '<CR>').replace(/\n/g, '<LF>');
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The own properties of an error beyond its message and stack (a cause, a code, a path...). */
const extrasOf = (e: unknown) => (e instanceof Error ? Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message') : undefined);
const errorOf = (text: string): string => { try { return String((JSON.parse(text) as { error?: unknown }).error ?? ''); } catch { return ''; } };
/** A path as the file system resolves it, for a path that may not exist: its nearest existing parent resolved. */
const resolved = (p: string): string => { try { return realpathSync(p); } catch { return p === dirname(p) ? p : join(resolved(dirname(p)), basename(p)); } };
/** The absolute paths a refusal must not name: each as given and as resolved (on macOS /var is /private/var); the root
 *  of the file system alone is left to the absolute path check. */
const pathsOf = (...ps: string[]) => [...new Set(ps.flatMap((p) => [p, resolved(p)]))].filter((p) => p.length > 1);
/** A token that starts an absolute path, or a file URL, after the start, a space, a quote, a bracket or a separator. */
const ABSOLUTE_PATH = /(?:^|[\s'"`([{=:,])\/+[^\s'"`/]/;
/** A run of 12 hex digits: a part of a key, whichever key it is. */
const HEX_RUN = /[0-9a-fA-F]{12}/;
/** True when `text` holds a run of 12 hex digits outside the paths it names: a temporary folder's name can hold 12 digits
 *  (a TMPDIR under a numbered session folder), and a path is the business of the absolute path check, not of this one. */
const hexRunOutside = (text: string, paths: string[]) => HEX_RUN.test([...paths].sort((a, b) => b.length - a.length).reduce((s, p) => s.split(p).join('<path>'), text));
const escaped = (s: string) => s.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
/** True when `text` names `name` as a whole word: dev-signer.key does not name signer.key. */
const names = (text: string, name: string) => new RegExp(`(?:^|[^\\w-])${escaped(name)}(?![\\w-])`).test(text);
/** The error codes of node:fs a text names (ENOENT, EACCES, ELOOP, EROFS...): upper-case words that start with E. */
const codesIn = (text: string) => [...new Set(text.match(/(?<![A-Za-z0-9_])E[A-Z0-9]{2,}(?![A-Za-z0-9_])/g) ?? [])];

// ---- the stub chain: the chain id, and the wrapper reads lireWrapper makes before the evaluate route builds the engine ----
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
  oracle: typeof import('./repo.js').oracle;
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
  mods = { chargerSignataire: regles.chargerSignataire, oracle: repo.oracle, repos: repo.repos, abonner };
  const e = express();
  e.use(express.json());
  e.use('/', policyManager.routeur); e.use('/', repo.routeur);
  await new Promise<void>((ok) => { app = e.listen(0, '127.0.0.1', () => ok()); });
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

after(async () => {
  for (const s of [app, rpc]) { s?.closeAllConnections?.(); await new Promise<void>((ok) => (s ? s.close(() => ok()) : ok())); }
  // whatever a scenario left: the folders' modes given back, a link or a file at the data folder's path unlinked (never a
  // recursive removal through a link: one scenario points it at the root of the file system), then the whole tree removed
  try { chmodSync(root, 0o700); } catch { /* already gone */ }
  try { if (lstatSync(DATA, { throwIfNoEntry: false })?.isDirectory()) chmodSync(DATA, 0o700); } catch { /* already gone */ }
  try { restoreData(); } catch { /* the tree goes anyway */ }
  rmSync(root, { recursive: true, force: true });
});

const get = async (path: string) => { const r = await fetch(base + path); return { status: r.status, text: await r.text() }; };
const post = async (path: string, body: unknown = {}) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };

// a case 2B repo waiting for its evaluation: its collateral leg is on this chain, so the evaluate route reads that wrapper
// on the stub and then builds the example engine; the price route signs a new reference price with oracle() first
const REPO = DEV ? 'GMRA-UNIT-K2-0001/0001' : 'GMRA-UNIT-K2-0002/0001';
const UETR = `0x${(DEV ? '6a' : '6b').repeat(16)}`;
const putRepo = () => mods.repos.put({
  id: REPO, uetr: UETR, createdAt: new Date().toISOString(), variant: 'B', status: 'constructed', borrower: 'SGBK', lender: 'FRBK',
  cash: { wrapper: A(24), symbol: 'wCBDC-EUR', decimals: 6, amount: '1.0', units: '1000000' },
  collateral: { wrapper: A(26), symbol: 'wFUND', decimals: 6, quantity: '1.0', units: '1000000' },
  rateBps: 0, lltvBps: 9000, initialLtvBps: 5000, maturity: '2027-01-15',
  price: { value: '1.0000', currency: 'EUR', price36: '1', scale: '1', signer: A(9), signedAt: 0, signature: '0x', hash: '0x' },
  envelope: { uetr: UETR, asset: A(26), amount: 1_000_000n, parties: [{ role: 'borrower', wallet: A(2), jurisdiction: 'SG' }, { role: 'lender', wallet: A(1), jurisdiction: 'FR' }] },
  envelopeHash: '0x', evidence: [], legs: [], attestations: [],
} as unknown as Parameters<typeof mods.repos.put>[0]);
/** A well-formed service signer key, so GET /api/signer reaches oracle(). */
const wellFormedSignerKey = () => { rmEntry(SIGNER_FILE); writeFileSync(SIGNER_FILE, `${freshOn('prime256v1')}\n`, { mode: 0o600 }); };
const parsed = (text: string): Record<string, unknown> => { try { return JSON.parse(text) as Record<string, unknown>; } catch { return {}; } };

// ---- the two loaders and the routes that answer with their message ----
/** One way to reach a loader: the loader itself, or a route whose 500 body carries its message. */
interface Via {
  label: string;
  direct: boolean;
  /** Run before the scenario is arranged (a record the route acts on, the other key the route reads first). */
  prepare?: () => void;
  call: () => unknown;
  /** What a 200 body says of the key the loader read (the signer's point, the price signer's address). */
  identityOf?: (text: string) => unknown;
  /** True when the route reads another key file under PC_DATA_DIR first: it is taken only in scenarios that leave the
   *  data folder as it is until the loader touches its own key path. */
  keyPathOnly?: boolean;
}
interface Loader { label: string; file: string; name: string; fresh: () => string; identity: (key: string) => unknown; direct: Via; routes: Via[] }
const signerLoader = (): Loader => ({
  label: 'chargerSignataire', file: SIGNER_FILE, name: basename(SIGNER_FILE), fresh: () => freshOn('prime256v1'), identity: pointOf,
  direct: { label: 'chargerSignataire()', direct: true, call: () => { const s = mods.chargerSignataire(); return { qx: s.qx, qy: s.qy }; } },
  routes: [
    { label: 'GET /api/signer', direct: false, call: () => get('/api/signer'), identityOf: (text) => { const b = parsed(text); return { qx: b.qx, qy: b.qy }; } },
    { label: 'POST /api/repo/:id/evaluate', direct: false, prepare: putRepo, call: () => post(`/api/repo/${encodeURIComponent(REPO)}/evaluate`) },
  ],
});
const oracleLoader = (): Loader => ({
  label: 'oracle', file: ORACLE_FILE, name: 'oracle.key', fresh: () => freshOn('secp256k1'), identity: addressOf,
  direct: { label: 'oracle()', direct: true, call: () => mods.oracle().address },
  routes: [
    { label: 'POST /api/repo/:id/price', direct: false, prepare: putRepo, call: () => post(`/api/repo/${encodeURIComponent(REPO)}/price`, { value: '0.95' }) },
    { label: 'GET /api/signer', direct: false, prepare: wellFormedSignerKey, call: () => get('/api/signer'), identityOf: (text) => parsed(text).priceSigner, keyPathOnly: true },
  ],
});
/** The signer in both modes; the oracle once, in the signer.key mode (it reads the same oracle.key in both). */
const LOADERS: (() => Loader)[] = DEV ? [signerLoader] : [signerLoader, oracleLoader];

// ---- the file system around a call ----
const modeOf = (p: string) => statSync(p).mode & 0o7777;
/** Removes whatever stands at `p` without following a link: a real folder recursively, anything else unlinked. */
const rmEntry = (p: string) => {
  const st = lstatSync(p, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isDirectory()) rmSync(p, { recursive: true, force: true }); else unlinkSync(p);
};
const moveDataAside = () => renameSync(DATA, ASIDE);
/** Puts the real data folder back at its path: a link or a file put in its place is unlinked (never a recursive removal
 *  through a link), the folder moved aside is moved back, and the folder exists afterwards. Idempotent. */
function restoreData() {
  const st = lstatSync(DATA, { throwIfNoEntry: false });
  if (st && !st.isDirectory()) unlinkSync(DATA);
  if (lstatSync(ASIDE, { throwIfNoEntry: false })) {
    if (lstatSync(DATA, { throwIfNoEntry: false })?.isDirectory()) rmSync(DATA, { recursive: true, force: true });
    renameSync(ASIDE, DATA);
  }
  mkdirSync(DATA, { recursive: true });
}
const isFifo = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isFIFO() === true;
const isEmptyDir = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isDirectory() === true && readdirSync(p).length === 0;
const isLinkTo = (p: string, target: string) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() === true && readlinkSync(p) === target;
const makeFifo = (p: string) => { execFileSync('mkfifo', [p], { stdio: 'ignore' }); };
/** Every byte a FIFO's non-blocking read end holds, up to end of file or until nothing more is there. */
const drain = (fd: number) => {
  const parts: Buffer[] = [];
  const b = Buffer.alloc(4096);
  for (;;) {
    let n = 0;
    try { n = readSync(fd, b, 0, b.length, null); } catch (e) { if ((e as { code?: unknown }).code === 'EAGAIN') break; throw e; }
    if (n === 0) break;
    parts.push(Buffer.from(b.subarray(0, n)));
  }
  return Buffer.concat(parts).toString('utf8');
};

/** Why the FIFO cases cannot run here, if they cannot: mkfifo is probed once. */
const FIFO_SKIP: string | false = (() => {
  const p = join(root, 'probe.fifo');
  try { makeFifo(p); return isFifo(p) ? false : 'mkfifo made no FIFO here'; } catch { return 'no mkfifo here: the FIFO cases cannot be arranged'; } finally { rmSync(p, { force: true }); }
})();
/** Why the permission cases cannot run here: root is not bound by file modes. */
const NOT_ROOT: string | false = process.getuid?.() === 0 ? 'running as root: file modes do not bind root, so this permission failure cannot be produced (left unpinned here)' : false;
/** A folder where creating a file fails with EROFS without privileges: the root of the file system on macOS (the sealed
 *  system volume), probed once; elsewhere none is known, and the EROFS case is skipped saying so. */
const READ_ONLY: { dir: string; skip: string | false } = (() => {
  const dir = '/';
  if (process.platform !== 'darwin') return { dir, skip: `no folder that fails a creation with EROFS without privileges is known on ${process.platform}: EROFS left unpinned here` };
  if (KEY_FILE_NAMES.some((n) => lstatSync(join(dir, n), { throwIfNoEntry: false }))) return { dir, skip: 'a key file name stands at the root of the file system: EROFS left unpinned here' };
  const probe = join(dir, `pc-key-path-erofs-probe-${process.pid}`);
  try { writeFileSync(probe, '', { flag: 'wx' }); } catch (e) {
    const code = (e as { code?: unknown }).code;
    return code === 'EROFS' ? { dir, skip: false } : { dir, skip: `creating a file at the root of the file system fails with ${String(code)}, not EROFS: EROFS left unpinned here` };
  }
  rmSync(probe, { force: true });
  return { dir, skip: 'the root of the file system is writable here: EROFS left unpinned here' };
})();

/** The moments another process acts at: before the first call of node:fs that touches the key path whatever it does
 *  (look), before the first call that would create it (create: writeFileSync, or openSync with a creating flag), before
 *  the first call that would open it to read (read: readFileSync, or openSync without a creating flag). */
type Moment = 'look' | 'create' | 'read';
type Moments = Partial<Record<Moment, () => void>>;
const HOOKED = ['lstatSync', 'statSync', 'existsSync', 'accessSync', 'openSync', 'readFileSync', 'writeFileSync'] as const;
/** Runs `f` beside another process on the same folder: at each moment given, its action runs once, just before the call
 *  of node:fs that reaches that moment on `file`, then the call goes on as it was asked. The ESM exports of node:fs are
 *  synchronised so the modules' named imports see the hook, and node:fs is restored whatever happens. While an action
 *  runs, the hook passes every call through. `reached` says which moments came. */
async function inWorld<T>(file: string, moments: Moments, f: () => Promise<T> | T): Promise<{ value?: T; error?: unknown; reached: Record<string, boolean> }> {
  const fsObject = fs as unknown as Record<string, (...a: unknown[]) => unknown>;
  const real = Object.fromEntries(HOOKED.map((n) => [n, fsObject[n]])) as Record<string, (...a: unknown[]) => unknown>;
  const at = resolve(file);
  const reached: Record<string, boolean> = Object.fromEntries(Object.keys(moments).map((m) => [m, false]));
  let acting = false;
  const fire = (m: Moment) => {
    const act = moments[m];
    if (!act || reached[m]) return;
    reached[m] = true;
    acting = true;
    try { act(); } finally { acting = false; }
  };
  const pathOf = (p: unknown) => (typeof p === 'string' ? p : p instanceof URL ? fileURLToPath(p) : Buffer.isBuffer(p) ? p.toString() : undefined);
  const creates = (flag: unknown) => (typeof flag === 'number' ? (flag & fs.constants.O_CREAT) !== 0 : /[wa]/.test(String(flag)));
  const kindOf = (name: string, a: unknown[]): Moment => {
    if (name === 'writeFileSync') { const o = a[2]; const flag = typeof o === 'object' && o !== null ? (o as { flag?: unknown }).flag : undefined; return creates(flag ?? 'w') ? 'create' : 'read'; }
    if (name === 'openSync') return creates(a[1] ?? 'r') ? 'create' : 'read';
    if (name === 'readFileSync') return 'read';
    return 'look';
  };
  for (const name of HOOKED) {
    fsObject[name] = function (this: unknown, ...a: unknown[]) {
      const p = pathOf(a[0]);
      if (!acting && p !== undefined && resolve(p) === at) {
        fire('look');
        const kind = kindOf(name, a);
        if (kind !== 'look') fire(kind);
      }
      return real[name].apply(this, a);
    };
  }
  syncBuiltinESMExports();
  try {
    return { value: await f(), reached };
  } catch (error) {
    return { error, reached };
  } finally {
    Object.assign(fsObject, real);
    syncBuiltinESMExports();
  }
}

/** A last-resort writer for a FIFO a loader may block on, on a worker thread: armed before the call (ready), started
 *  with it (go), it releases the reader UNBLOCK_AFTER_MS later unless stood down (closes the writer the test holds, or
 *  opens and closes a write end), so a blocking read cannot hang the suite. Should a reader still be blocked 30 s after
 *  that, it ends the test process with a message on stderr: the run fails loudly instead of hanging. */
interface Unblocker { ready: Promise<void>; go(): void; standDown(): Promise<boolean> }
// the states: 0 armed, 1 the call is under way, 2 stood down by the test, 3 acted, 4 the test saw that it acted
const UNBLOCKER = `
const fs = require('node:fs');
const { workerData: w, parentPort } = require('node:worker_threads');
const state = new Int32Array(w.state);
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
parentPort.postMessage('armed');
Atomics.wait(state, 0, 0, 600000);
if (Atomics.load(state, 0) === 1) {
  Atomics.wait(state, 0, 1, w.afterMs);
  if (Atomics.compareExchange(state, 0, 1, 3) === 1) {
    if (typeof w.writeFd === 'number') fs.closeSync(w.writeFd);
    else for (const until = Date.now() + 10000; Date.now() < until; nap(20)) {
      try { fs.closeSync(fs.openSync(w.fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK)); break; } catch (e) { if (e.code !== 'ENXIO') break; }
    }
    if (Atomics.wait(state, 0, 3, 30000) === 'timed-out') {
      fs.writeSync(2, 'key-path-errors.test.ts: a loader stayed blocked on a FIFO after the last-resort writer acted; the test process is ended so that the suite cannot hang\\n');
      process.kill(process.pid, 'SIGKILL');
    }
  }
}`;
function unblocker(fifo: string, writeFd?: number): Unblocker {
  const shared = new SharedArrayBuffer(4);
  const state = new Int32Array(shared);
  const worker = new Worker(UNBLOCKER, { eval: true, execArgv: [], workerData: { fifo, writeFd, afterMs: UNBLOCK_AFTER_MS, state: shared } });
  worker.unref();
  const exited = new Promise<void>((ok) => { worker.once('exit', () => ok()); });
  const ready = new Promise<void>((ok, ko) => {
    worker.once('message', () => ok());
    worker.once('error', ko);
    worker.once('exit', () => ko(new Error('the last-resort writer stopped before it was armed')));
  });
  ready.catch(() => { /* awaited by attempt */ });
  return {
    ready,
    go() { Atomics.store(state, 0, 1); Atomics.notify(state, 0); },
    /** Stands the writer down (idempotent); true when it had acted, that is when the loader was blocked on the FIFO. */
    async standDown() {
      const was = Atomics.compareExchange(state, 0, 1, 2);
      if (was === 0) Atomics.compareExchange(state, 0, 0, 2);
      if (was === 3) Atomics.store(state, 0, 4);
      Atomics.notify(state, 0);
      await exited;
      return was === 3;
    },
  };
}

/** What a scenario puts in place around one call, and what it reads afterwards. */
interface Arranged {
  moments?: Moments;
  /** Key-shaped contents the scenario wrote: no run of them may be shown. */
  canaries?: string[];
  /** Absolute paths the scenario made, beyond the data folder and the key file: no refusal may name them. */
  paths?: string[];
  unblocker?: Unblocker;
  /** The state of the scenario's entries after the call; `fired` says whether the last-resort writer had to act. */
  facts?: (fired: boolean) => Record<string, unknown>;
  restore?: () => void;
}
interface Outcome { value?: unknown; error?: unknown; reached: Record<string, boolean>; ms: number; logs: string; events: string; canaries: string[]; paths: string[]; fired: boolean; facts: Record<string, unknown> }

/** One call through `via` in the world `arrange` makes: the key path cleared first, the route's records prepared, the
 *  console and the events kept, the time taken measured, the world put back whatever happens. */
async function attempt(L: Loader, arrange: () => Arranged, via: Via): Promise<Outcome> {
  restoreData();
  rmEntry(L.file);
  via.prepare?.();
  const basePaths = pathsOf(root, DATA, ASIDE, L.file, tmpdir());
  const w = arrange();
  try {
    // the last-resort writer is running before the call starts, and counts its delay from the start of the call
    if (w.unblocker) await w.unblocker.ready;
    const c = console as unknown as Record<string, (...a: unknown[]) => void>;
    const saved = Object.fromEntries(['log', 'error', 'warn', 'info', 'debug'].map((k) => [k, c[k]]));
    const logs: string[] = [];
    for (const k of Object.keys(saved)) c[k] = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === 'string' ? x : inspect(x, { depth: 8 }))).join(' ')); };
    const events: string[] = [];
    const off = mods.abonner((ev) => events.push(JSON.stringify(ev)));
    w.unblocker?.go();
    const t0 = performance.now();
    let r: Awaited<ReturnType<typeof inWorld<unknown>>>;
    try { r = await inWorld(L.file, w.moments ?? {}, via.call); } finally { Object.assign(c, saved); off(); }
    const ms = performance.now() - t0;
    const fired = w.unblocker ? await w.unblocker.standDown() : false;
    const facts = w.facts?.(fired) ?? {};
    return { ...r, ms, logs: logs.join('\n'), events: events.join('\n'), canaries: w.canaries ?? [], paths: [...basePaths, ...pathsOf(...(w.paths ?? []))], fired, facts };
  } finally {
    if (w.unblocker) await w.unblocker.standDown();
    w.restore?.();
    restoreData();
    rmEntry(L.file);
  }
}
const said = (o: Outcome) => (o.error !== undefined
  ? `threw: ${mask(messageOf(o.error)).slice(0, 240)}`
  : typeof o.value === 'object' && o.value !== null && 'status' in o.value ? `${(o.value as { status: number }).status} ${mask(String((o.value as { text?: unknown }).text)).slice(0, 240)}` : 'returned');
const bodyOf = (o: Outcome) => (o.value as { text?: string } | undefined)?.text ?? (o.error !== undefined ? shown(o.error) : '');
const statusOf = (o: Outcome) => (o.value as { status?: number } | undefined)?.status;

// ---- spec 1: every failure of node:fs is a plain Error naming the base name under PC_DATA_DIR and Node's code ----
interface Failure {
  label: string;
  /** Node's error code the refusal names: the code node:fs gives for that failure, measured on Node 20 and 24. */
  code: string;
  skip: string | false;
  /** True when the data folder stays as it is until the loader touches its own key path. */
  keyPathOnly: boolean;
  arrange: (L: Loader) => Arranged;
  /** The state the scenario's entries must be left in. */
  after?: Record<string, unknown>;
}
const nothingAt = (p: string) => () => ({ nothingAtThePath: lstatSync(p, { throwIfNoEntry: false }) === undefined });
const FAILURES: Failure[] = [
  {
    label: 'a regular file stands at the data folder\'s path, so the folder cannot be made', code: 'EEXIST', skip: false, keyPathOnly: false,
    arrange: () => { moveDataAside(); writeFileSync(DATA, ''); return {}; },
  },
  {
    label: 'the data folder is a symbolic link to itself, so the folder cannot be made', code: 'ELOOP', skip: false, keyPathOnly: false,
    arrange: () => { moveDataAside(); symlinkSync(DATA, DATA); return {}; },
  },
  {
    label: 'the data folder is missing and its parent cannot be written, so the folder cannot be made', code: 'EACCES', skip: NOT_ROOT, keyPathOnly: false,
    arrange: () => { moveDataAside(); const m = modeOf(root); chmodSync(root, 0o555); return { restore: () => chmodSync(root, m) }; },
  },
  {
    label: 'F2: the data folder cannot be searched, so the first look at the key path fails', code: 'EACCES', skip: NOT_ROOT, keyPathOnly: false,
    arrange: () => { const m = modeOf(DATA); chmodSync(DATA, 0o666); return { restore: () => chmodSync(DATA, m) }; },
  },
  {
    label: 'F2: the data folder becomes a symbolic link to itself just before the first look at the key path', code: 'ELOOP', skip: false, keyPathOnly: true,
    arrange: () => ({ moments: { look: () => { moveDataAside(); symlinkSync(DATA, DATA); } } }),
  },
  {
    label: 'F3: the key file is missing and the data folder cannot be written, so the creation fails', code: 'EACCES', skip: NOT_ROOT, keyPathOnly: false,
    arrange: () => { const m = modeOf(DATA); chmodSync(DATA, 0o555); return { restore: () => chmodSync(DATA, m) }; },
  },
  {
    label: 'F3: the data folder is gone when the missing key file is created', code: 'ENOENT', skip: false, keyPathOnly: true,
    arrange: () => ({ moments: { create: moveDataAside } }),
  },
  {
    label: 'F3: the data folder is on a read-only volume, so the creation fails', code: 'EROFS', skip: READ_ONLY.skip, keyPathOnly: false,
    arrange: (L) => { moveDataAside(); symlinkSync(READ_ONLY.dir, DATA); return { paths: [join(READ_ONLY.dir, L.name)] }; },
  },
  {
    label: 'F1: a regular key file another writer puts in the creation window is seen by the re-check, then removed before the read', code: 'ENOENT', skip: false, keyPathOnly: true,
    arrange: (L) => {
      const k = L.fresh();
      return { canaries: [k], moments: { create: () => writeFileSync(L.file, `${k}\n`, { mode: 0o600, flag: 'wx' }), read: () => rmSync(L.file) }, facts: nothingAt(L.file) };
    },
    after: { nothingAtThePath: true },
  },
  {
    label: 'F1: a regular key file another writer puts in the creation window is seen by the re-check, then swapped for a dangling symbolic link before the read', code: 'ENOENT', skip: false, keyPathOnly: true,
    arrange: (L) => {
      const k = L.fresh();
      const dir = mkdtempSync(join(tmpdir(), 'pc-key-path-link-target-'));
      const target = join(dir, LINK_TARGET_NAME);
      return {
        canaries: [k], paths: [dir, target],
        moments: { create: () => writeFileSync(L.file, `${k}\n`, { mode: 0o600, flag: 'wx' }), read: () => { rmSync(L.file); symlinkSync(target, L.file); } },
        facts: () => ({ linkKept: isLinkTo(L.file, target), targetNeverCreated: readdirSync(dir).length === 0 }),
        restore: () => { rmEntry(L.file); rmSync(dir, { recursive: true, force: true }); },
      };
    },
    after: { linkKept: true, targetNeverCreated: true },
  },
  {
    label: 'F4: a key file found at the first look is removed before the read', code: 'ENOENT', skip: false, keyPathOnly: true,
    arrange: (L) => {
      const k = L.fresh();
      writeFileSync(L.file, `${k}\n`, { mode: 0o600 });
      return { canaries: [k], moments: { read: () => rmSync(L.file) }, facts: nothingAt(L.file) };
    },
    after: { nothingAtThePath: true },
  },
];

/** The facts of a refusal the spec asks for, as booleans, names and lists: no message, path or key is shown by an assertion. */
const refusalFacts = (L: Loader, o: Outcome) => {
  const e = o.error;
  const message = e instanceof Error ? e.message : '';
  return {
    refused: e !== undefined,
    class: e instanceof Error ? e.constructor.name : `not an Error: ${typeof e}`,
    namesTheFileUnderDataDir: names(message, `${L.name} under PC_DATA_DIR`),
    namesNoOtherKeyFile: KEY_FILE_NAMES.filter((n) => n !== L.name).every((n) => !names(message, n)),
    codesNamed: codesIn(message),
    namesNoAbsolutePath: e !== undefined && !ABSOLUTE_PATH.test(message) && !o.paths.some((p) => toldBy(e).includes(p)),
    noHexRun: e !== undefined && !hexRunOutside(toldBy(e), o.paths),
    extras: extrasOf(e),
    hasCause: e instanceof Error && 'cause' in e,
    leakedRuns: leakedRuns(o.canaries, e !== undefined ? shown(e) : '', o.logs, o.events),
  };
};
const windowReached = (o: Outcome) => Object.values(o.reached).every(Boolean);

for (const make of LOADERS) {
  const L0 = make();
  for (const s of FAILURES) {
    const routeLabels = L0.routes.filter((r) => !r.keyPathOnly || s.keyPathOnly).map((r) => r.label).join(' and ');
    test(`${L0.direct.label} on ${L0.name}: ${s.label}: refused by a plain Error naming ${L0.name} under PC_DATA_DIR and ${s.code} only, no path, no extra property, no cause; ${routeLabels} answer 500 with that message`, { skip: s.skip }, async (t) => {
      const L = make();
      const direct = await attempt(L, () => s.arrange(L), L.direct);
      t.diagnostic(`${L.direct.label} ${said(direct)}`);
      const message = direct.error instanceof Error ? direct.error.message : undefined;
      const routes = [];
      for (const r of L.routes.filter((x) => !x.keyPathOnly || s.keyPathOnly)) {
        const o = await attempt(L, () => s.arrange(L), r);
        t.diagnostic(`${r.label} ${said(o)}`);
        const text = bodyOf(o);
        const error = errorOf(text);
        routes.push({
          via: r.label, windowReached: windowReached(o), status: statusOf(o),
          errorIsTheLoadersMessage: message !== undefined && error === message,
          bodyNamesNoAbsolutePath: !ABSOLUTE_PATH.test(error) && !o.paths.some((p) => text.includes(p)),
          noHexRunInBody: !hexRunOutside(text, o.paths),
          leakedRuns: leakedRuns(o.canaries, text, o.logs, o.events),
          ...o.facts,
        });
      }
      assert.deepEqual({ direct: { windowReached: windowReached(direct), ...refusalFacts(L, direct), ...direct.facts }, routes }, {
        direct: {
          windowReached: true, refused: true, class: 'Error', namesTheFileUnderDataDir: true, namesNoOtherKeyFile: true, codesNamed: [s.code],
          namesNoAbsolutePath: true, noHexRun: true, extras: [], hasCause: false, leakedRuns: 0, ...(s.after ?? {}),
        },
        routes: L.routes.filter((x) => !x.keyPathOnly || s.keyPathOnly).map((r) => ({
          via: r.label, windowReached: true, status: 500, errorIsTheLoadersMessage: true, bodyNamesNoAbsolutePath: true, noHexRunInBody: true, leakedRuns: 0, ...(s.after ?? {}),
        })),
      });
    });
  }
}

// ---- spec 2: the read goes through a descriptor checked with fstat; a directory or a FIFO is refused, promptly ----
/** The loader's existing not-a-regular-file refusal: what it says of a dangling link found at its key path (unit L2). */
async function notAFileOf(L: Loader): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'pc-key-path-link-target-'));
  try {
    const o = await attempt(L, () => { symlinkSync(join(dir, LINK_TARGET_NAME), L.file); return {}; }, L.direct);
    if (!(o.error instanceof Error)) throw new Error(`the reference failed: ${L.direct.label} did not refuse a dangling link at its key path`);
    return o.error.message;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
interface Entry {
  label: string;
  /** True when the entry is a FIFO the current read blocks on: one route only, the suite's time being the writer's delay. */
  fifo: boolean;
  arrange: (L: Loader) => Arranged;
  after: Record<string, unknown>;
}
const ENTRIES: Entry[] = [
  {
    label: 'an empty directory at the key path', fifo: false,
    arrange: (L) => { mkdirSync(L.file); return { facts: () => ({ entryKept: isEmptyDir(L.file) }) }; },
    after: { entryKept: true },
  },
  {
    label: 'a FIFO at the key path with no writer', fifo: true,
    arrange: (L) => { makeFifo(L.file); return { unblocker: unblocker(L.file), facts: () => ({ entryKept: isFifo(L.file) }) }; },
    after: { entryKept: true },
  },
  {
    label: 'a FIFO at the key path holding a key-shaped canary from a writer that keeps it open', fifo: true,
    arrange: (L) => {
      const content = `${L.fresh()}\n`;
      makeFifo(L.file);
      const readEnd = openSync(L.file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
      const writeEnd = openSync(L.file, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
      writeSync(writeEnd, content);
      return {
        canaries: [content.trim()], unblocker: unblocker(L.file, writeEnd),
        // the writer leaves (unless the last-resort writer closed it already), then what the FIFO still holds is read back
        facts: (fired) => { if (!fired) closeSync(writeEnd); const back = drain(readEnd); closeSync(readEnd); return { entryKept: isFifo(L.file), nothingTakenFromTheFifo: back === content }; },
      };
    },
    after: { entryKept: true, nothingTakenFromTheFifo: true },
  },
  {
    label: 'a symbolic link at the key path to a directory in a separate folder', fifo: false,
    arrange: (L) => {
      const dir = mkdtempSync(join(tmpdir(), 'pc-key-path-link-target-'));
      const target = join(dir, 'a-directory');
      mkdirSync(target);
      symlinkSync(target, L.file);
      return { paths: [dir, target], facts: () => ({ entryKept: isLinkTo(L.file, target) && isEmptyDir(target) }), restore: () => { rmEntry(L.file); rmSync(dir, { recursive: true, force: true }); } };
    },
    after: { entryKept: true },
  },
  {
    label: 'a symbolic link at the key path to a FIFO with no writer, in a separate folder', fifo: true,
    arrange: (L) => {
      const dir = mkdtempSync(join(tmpdir(), 'pc-key-path-link-target-'));
      const target = join(dir, 'a-fifo');
      makeFifo(target);
      symlinkSync(target, L.file);
      return { paths: [dir, target], unblocker: unblocker(target), facts: () => ({ entryKept: isLinkTo(L.file, target) && isFifo(target) }), restore: () => { rmEntry(L.file); rmSync(dir, { recursive: true, force: true }); } };
    },
    after: { entryKept: true },
  },
  {
    label: 'a regular key file at the first look, replaced by a FIFO with no writer just before the read', fifo: true,
    arrange: (L) => {
      const k = L.fresh();
      writeFileSync(L.file, `${k}\n`, { mode: 0o600 });
      return { canaries: [k], unblocker: unblocker(L.file), moments: { read: () => { rmSync(L.file); makeFifo(L.file); } }, facts: () => ({ entryKept: isFifo(L.file) }) };
    },
    after: { entryKept: true },
  },
  {
    label: 'a regular key file at the first look, replaced by an empty directory just before the read', fifo: false,
    arrange: (L) => {
      const k = L.fresh();
      writeFileSync(L.file, `${k}\n`, { mode: 0o600 });
      return { canaries: [k], moments: { read: () => { rmSync(L.file); mkdirSync(L.file); } }, facts: () => ({ entryKept: isEmptyDir(L.file) }) };
    },
    after: { entryKept: true },
  },
];

for (const make of LOADERS) {
  const L0 = make();
  for (const e of ENTRIES) {
    const vias = e.fifo ? [L0.direct, L0.routes[0]] : [L0.direct, ...L0.routes];
    test(`${L0.direct.label} on ${L0.name}: ${e.label}: refused promptly with the loader's not-a-regular-file message, nothing read, the entry left as it was; ${vias.filter((v) => !v.direct).map((v) => v.label).join(' and ')} answer 500 with it`, { skip: e.fifo ? FIFO_SKIP : false, timeout: 120_000 }, async (t) => {
      const L = make();
      const reference = await notAFileOf(L);
      assert.ok(names(reference, `${L.name} under PC_DATA_DIR`) && !ABSOLUTE_PATH.test(reference), 'the reference refusal (a dangling link found at the key path) names the file under PC_DATA_DIR and no path');
      const runs = [];
      for (const v of (e.fifo ? [L.direct, L.routes[0]] : [L.direct, ...L.routes])) {
        const o = await attempt(L, () => e.arrange(L), v);
        t.diagnostic(`${v.label} ${said(o)} (${Math.round(o.ms)} ms${o.fired ? ', released by the last-resort writer' : ''})`);
        const common = { via: v.label, windowReached: windowReached(o), prompt: o.ms < PROMPT_MS, lastResortWriterActed: o.fired };
        if (v.direct) {
          runs.push({
            ...common, refused: o.error !== undefined, class: o.error instanceof Error ? o.error.constructor.name : `not an Error: ${typeof o.error}`,
            isTheNotAFileRefusal: messageOf(o.error) === reference && o.error !== undefined, extras: extrasOf(o.error), hasCause: o.error instanceof Error && 'cause' in o.error,
            leakedRuns: leakedRuns(o.canaries, o.error !== undefined ? shown(o.error) : '', o.logs, o.events), ...o.facts,
          });
        } else {
          const text = bodyOf(o);
          runs.push({ ...common, status: statusOf(o), errorIsTheNotAFileRefusal: errorOf(text) === reference, leakedRuns: leakedRuns(o.canaries, text, o.logs, o.events), ...o.facts });
        }
      }
      assert.deepEqual(runs, vias.map((v) => (v.direct
        ? { via: v.label, windowReached: true, prompt: true, lastResortWriterActed: false, refused: true, class: 'Error', isTheNotAFileRefusal: true, extras: [], hasCause: false, leakedRuns: 0, ...e.after }
        : { via: v.label, windowReached: true, prompt: true, lastResortWriterActed: false, status: 500, errorIsTheNotAFileRefusal: true, leakedRuns: 0, ...e.after })));
    });
  }
}

// ---- spec 3, what stays: a link whose target is a regular key file is still read through it ----
for (const make of LOADERS) {
  const L0 = make();
  const vias = [L0.direct, ...L0.routes.filter((r) => r.identityOf)];
  test(`${L0.direct.label} on ${L0.name}: a symbolic link at the key path whose target is a regular key file in a separate folder is still read through it (${vias.map((v) => v.label).join(', ')}), the link and the target left as they were`, async (t) => {
    const L = make();
    const runs = [], expected = [];
    for (const v of [L.direct, ...L.routes.filter((r) => r.identityOf)]) {
      const k = L.fresh();
      const content = `${k}\n`;
      const dir = mkdtempSync(join(tmpdir(), 'pc-key-path-link-target-'));
      const target = join(dir, LINK_TARGET_NAME);
      const o = await attempt(L, () => {
        writeFileSync(target, content, { mode: 0o600 });
        symlinkSync(target, L.file);
        return { canaries: [k], paths: [dir, target], facts: () => ({ linkKept: isLinkTo(L.file, target), targetUnchanged: readFileSync(target, 'utf8') === content }), restore: () => { rmEntry(L.file); rmSync(dir, { recursive: true, force: true }); } };
      }, v);
      t.diagnostic(`${v.label} ${said(o)}`);
      const identity = v.direct ? o.value : v.identityOf!(bodyOf(o));
      runs.push({ via: v.label, threw: o.error !== undefined, status: v.direct ? undefined : statusOf(o), readsTheTargetsKey: isDeepStrictEqual(identity, L.identity(k)), leakedRuns: leakedRuns(o.canaries, bodyOf(o), o.logs, o.events), ...o.facts });
      expected.push({ via: v.label, threw: false, status: v.direct ? undefined : 200, readsTheTargetsKey: true, leakedRuns: 0, linkKept: true, targetUnchanged: true });
    }
    assert.deepEqual(runs, expected);
  });
}
