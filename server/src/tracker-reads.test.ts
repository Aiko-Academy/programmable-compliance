// SPDX-License-Identifier: AGPL-3.0
// Witness of the pack tracker reads (unit TF, fix/trust-file-path), written before the code. The service reads its pack
// trackers through one reader, lire in config.ts: socle() reads <chain>.json and <chain>-trust.json, wrappers() each
// <chain>-*.json of the deployments folder, sourceFx() the first *-fx-source.json, marche() and marcheDeballe()
// <chain>-morpho-market.json and <chain>-morpho-market-unwrap.json, or the files named by PC_MARKET_TRACKER and
// PC_MARKET_UNWRAP_TRACKER; wrappers() and sourceFx() list the deployments folder first. The routes answer a failure with
// its message in an HTTP 500 body: GET /api/signer reads the trust tracker through orgService() and socle() before its key
// loader (signer.key mode: PC_DEV_KEYS unset on chain 560048), GET /api/wrappers lists the folder through wrappers().
// Today (620435a):
//   - a failure of node:fs other than absence (an unreadable tracker, a directory at its path, a tracker removed between
//     the existence look and the read, an unlistable folder) reaches the bodies as Node's own error, whose message names
//     the absolute path and whose own properties (errno, code, syscall, path) follow it;
//   - existsSync turns every failure of its look (a tracker that is a link to itself, a folder that cannot be searched, a
//     regular file at the folder's path) into "absent";
//   - a FIFO at a tracker path blocks the event loop until a writer comes, and then what it sends is taken;
//   - a malformed tracker gives JSON.parse's message, which quotes its first 10 characters, so a link at a tracker path
//     to the service's environment file or to a key puts 10 characters of it in a body.
// Pinned (NEED.md of unit TF, spec items 1 to 4 and the lead's rulings in its fact table):
//   1. every failure of node:fs in a tracker read other than an absent tracker is refused by a plain Error naming the
//      tracker as "<base name> under PC_DEPLOYMENTS_DIR" (or "<base name> named by PC_MARKET_TRACKER", or
//      PC_MARKET_UNWRAP_TRACKER, for an override) and Node's error code, that code only; a listing failure names
//      PC_DEPLOYMENTS_DIR and the code; no absolute path, no other tracker's name, no run of 12 hex digits outside a path,
//      no cause, no own property beyond message and stack; GET /api/signer (socle's trackers) and GET /api/wrappers (a
//      wrapper tracker, the listing) answer 500 with that very message;
//   2. a directory or a FIFO at a tracker path (present before the call, reached through a link at the path, or put in
//      place of a regular tracker just before the read, which only a check on the opened descriptor can see) is refused
//      promptly (under PROMPT_MS) as not a regular file, naming the tracker and no error code (EISDIR is not used), the
//      entry left as it was and nothing taken from a FIFO; a direct call, refused or not, leaves no descriptor open (the
//      lead's ruling on the read: the descriptor closed in every path);
//   3. a malformed tracker (a canary line, an empty file, an oversized file, a link to an environment-like file or to a
//      key-shaped file) is refused naming the tracker and saying it is not valid JSON, with no run of 6 characters of its
//      content in the message, the body, the logs or the events;
//   4. what stays: a missing tracker, a dangling link at its path, a tracker removed between the first look and the read
//      (the lead's ruling: only ENOENT at the open is absent) and a missing folder read as absent (null, or the list
//      without it); a well-formed tracker (an oversized one included) read as at 620435a; a link to an existing regular
//      tracker read through it; orgService()'s refusal when the trust tracker has no serviceSignerOrg keeps its message.
// How: races are driven by a hook on node:fs (inWorld, the one of key-path-errors.test.ts) that stands for another
// process on the same folder; permissions by chmod on the temporary folders (skipped when running as root, whom file
// modes do not bind); ELOOP by a tracker that is a link to itself; ENOTDIR by a regular file at the path of the folder that
// holds the tracker. A FIFO that blocks a read is released by a last-resort writer on a worker thread, armed before the
// call and acting UNBLOCK_AFTER_MS after its start, so the suite never hangs (should a read stay blocked anyway, the
// writer ends the test process with a message on stderr); that the writer had to act is a fact the tests expect false.
// Canaries are made at run time by node:crypto, never a literal, and no assertion shows one; the failures of fstat, read
// and close on an opened descriptor cannot be produced without privileges and are left unpinned; nothing leaves the
// machine (PC_RPC is a stub on 127.0.0.1, and no route taken here reads a chain).
// Run: cd server && node --import tsx --test src/tracker-reads.test.ts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs, {
  chmodSync, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { Worker } from 'node:worker_threads';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { id } from 'ethers';

const CHAIN = 560048;
const root = mkdtempSync(join(tmpdir(), 'pc-tracker-reads-'));
const DATA = join(root, 'data');
const DEPLOYMENTS = join(root, 'deployments');
/** Where a scenario moves the deployments folder while nothing stands at its path. */
const DEPLOYMENTS_ASIDE = join(root, 'deployments-aside');
/** The folder of the override trackers (a rehearsal on a fork names its market tracker by PC_MARKET_TRACKER). */
const REHEARSAL = join(root, 'rehearsal');
const REHEARSAL_ASIDE = join(root, 'rehearsal-aside');
const KEY_VARIABLE = /^PC_(?:DEV_|REPO_)?KEY_/;
const OVERRIDES = ['PC_MARKET_TRACKER', 'PC_MARKET_UNWRAP_TRACKER'] as const;
/** A refusal of an entry that is not a regular file must come within this bound; a FIFO's read blocks far longer. */
const PROMPT_MS = 1000;
/** The last-resort writer releases a read blocked on a FIFO after this delay. */
const UNBLOCK_AFTER_MS = 2000;
const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
/** The service signer's org in the trust tracker: made at run time from a label. */
const ORG = id('unit TF: the service signer org');
/** orgService()'s refusal when the trust tracker gives no serviceSignerOrg: pinned by regles.ts:110 at 620435a. */
const ORG_MESSAGE = `no serviceSignerOrg in deployments/${CHAIN}-trust.json: the service signer cannot name its org`;

// the environment the modules read when they load: the data and the pack deployment under the temporary folder, no key
// of the calling shell, no settlement node, no override of the calling shell, dev keys off on the served chain Hoodi
for (const k of Object.keys(process.env)) if (KEY_VARIABLE.test(k)) delete process.env[k];
for (const k of [...OVERRIDES, 'PC_DEV_KEYS', 'PC_NODE_URL', 'PC_REPO_C_CASH_CHAIN']) delete process.env[k];
Object.assign(process.env, { PC_DATA_DIR: DATA, PC_DEPLOYMENTS_DIR: DEPLOYMENTS, PC_CHAIN_ID: String(CHAIN) });

// ---- the pack trackers, in the shapes Deploy, TrustSigners, DeployWrapper, DeployMarket and DeployUnwrapMarket write ----
const DEPLOYMENT = { chainId: CHAIN, block: 101, owner: A(40), ComplianceKeyRegistry: A(41), IdentityRegistry: A(42), CredentialRegistry: A(43), PolicyManager: A(50), InstitutionSignatureVerifier: A(51) };
const TRUST = { InstitutionSignatureVerifierLiveDomain: A(53), attestationDomain: A(52), liveInstitutionVerifier: A(53), liveTeeVerifier: A(54), keysMirrored: 3, serviceSignerOrg: ORG, serviceSignerQx: id('unit TF: qx'), serviceSignerQy: id('unit TF: qy'), block: 102 };
const WEURX = { PolicyWrapper: A(24), symbol: 'wEURX', underlying: A(61), block: 103, policyVersion: 1, policyDescriptor: id('unit TF: wEURX policy') };
const WFUND = { PolicyWrapper: A(26), symbol: 'wFUND', underlying: A(60), block: 104, policyVersion: 2, policyDescriptor: id('unit TF: wFUND policy') };
const FX = { chainId: CHAIN, OnchainFXProvider: A(90), EUR: A(91), USD: A(92) };
const MARKET = { Morpho: A(80), marketId: id('unit TF: wrapped market'), loanToken: A(24), collateralToken: A(26), SignedPriceOracle: A(81), oracleSigner: A(82), irm: A(83), MarketVenuePolicy: A(84), MarketGate: A(85), policyLabel: 'unit TF wrapped market', block: 105 };
const UNWRAP = { Morpho: A(80), marketId: id('unit TF: unwrap market'), loanToken: A(61), collateralToken: A(60), SignedPriceOracle: A(86), oracleSigner: A(82), irm: A(83), MarketVenuePolicy: A(87), MarketGate: A(88), policyLabel: 'unit TF unwrap market', block: 106, mode: 'unwrap-on-the-fly', loanWrapper: A(24), collateralWrapper: A(26) };
const REHEARSAL_MARKET = { ...MARKET, marketId: id('unit TF: rehearsal market'), MarketGate: A(95), policyLabel: 'unit TF rehearsal market', block: 107 };
const REHEARSAL_UNWRAP = { ...UNWRAP, marketId: id('unit TF: rehearsal unwrap market'), MarketGate: A(96), policyLabel: 'unit TF rehearsal unwrap market', block: 108 };
const FILES = {
  deployment: join(DEPLOYMENTS, `${CHAIN}.json`),
  trust: join(DEPLOYMENTS, `${CHAIN}-trust.json`),
  wEURX: join(DEPLOYMENTS, `${CHAIN}-wEURX.json`),
  wFUND: join(DEPLOYMENTS, `${CHAIN}-wFUND.json`),
  fx: join(DEPLOYMENTS, `${CHAIN}-fx-source.json`),
  market: join(DEPLOYMENTS, `${CHAIN}-morpho-market.json`),
  unwrap: join(DEPLOYMENTS, `${CHAIN}-morpho-market-unwrap.json`),
  rehearsalMarket: join(REHEARSAL, 'rehearsal-market.json'),
  rehearsalUnwrap: join(REHEARSAL, 'rehearsal-market-unwrap.json'),
};
const BASELINE: [string, unknown][] = [
  [FILES.deployment, DEPLOYMENT], [FILES.trust, TRUST], [FILES.wEURX, WEURX], [FILES.wFUND, WFUND], [FILES.fx, FX],
  [FILES.market, MARKET], [FILES.unwrap, UNWRAP], [FILES.rehearsalMarket, REHEARSAL_MARKET], [FILES.rehearsalUnwrap, REHEARSAL_UNWRAP],
];
/** Every tracker's base name: a refusal names its own and none of the others. */
const TRACKER_NAMES = BASELINE.map(([f]) => basename(f));
/** A tracker's text as the deploy scripts write it: pretty JSON and a final line feed. */
const trackerText = (c: unknown) => `${JSON.stringify(c, null, 2)}\n`;

// ---- canaries made at run time: an environment-like line, a key-shaped value ----
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** 24 random letters by node:crypto: a canary whose start JSON.parse would quote. */
const canary = () => Array.from(randomBytes(24), (b) => LETTERS[b % LETTERS.length]).join('');
/** A secp256k1 private key made at run time by node:crypto: 0x and 64 hex digits. */
const freshKey = (): string => { const e = createECDH('secp256k1'); e.generateKeys(); return `0x${e.getPrivateKey('hex').padStart(64, '0')}`; };

// ---- what a refusal or a body shows ----
/** Every run of `n` consecutive characters of `s`. */
const runsOf = (s: string, n = 6) => Array.from({ length: Math.max(0, s.length - n + 1) }, (_, i) => s.slice(i, i + n));
const withoutPaths = (text: string, paths: string[]) => [...paths].sort((a, b) => b.length - a.length).reduce((s, p) => s.split(p).join('<path>'), text);
/** How many distinct runs of 6 characters of the canaries the texts hold, outside the paths the scenario names. */
const leakedRuns = (canaries: string[], paths: string[], ...texts: string[]) => { const hay = withoutPaths(texts.join('\n'), paths); return [...new Set(canaries.flatMap((c) => runsOf(c)))].filter((r) => hay.includes(r)).length; };
/** What an error shows: its message, its stack and every own property. */
const shown = (e: unknown) => e instanceof Error
  ? [e.message, String(e.stack), ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 });
/** What a thrown value tells besides its stack: the message, then each other own property (a path, a code, a cause). */
const toldBy = (e: unknown) => (e instanceof Error
  ? [e.message, ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 }));
/** Any run of 8 hex digits and any run of 6 characters of a canary masked: what the service said can be shown. */
const mask = (s: string, canaries: string[] = []) => canaries.flatMap((c) => runsOf(c))
  .reduce((t, r) => t.split(r).join('<canary>'), s)
  .replace(/[0-9a-fA-F]{8,}/g, '<hex>').replace(/\r/g, '<CR>').replace(/\n/g, '<LF>');
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The own properties of an error beyond its message and stack (a cause, a code, a path...). */
const extrasOf = (e: unknown) => (e instanceof Error ? Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message') : undefined);
const parsed = (text: string): unknown => { try { return JSON.parse(text) as unknown; } catch { return undefined; } };
const errorOf = (text: string): string => { const b = parsed(text) as { error?: unknown } | undefined; return String(b?.error ?? ''); };
/** A path as the file system resolves it, for a path that may not exist: its nearest existing parent resolved. */
const resolved = (p: string): string => { try { return realpathSync(p); } catch { return p === dirname(p) ? p : join(resolved(dirname(p)), basename(p)); } };
/** The absolute paths a refusal must not name: each as given and as resolved (on macOS /var is /private/var). */
const pathsOf = (...ps: string[]) => [...new Set(ps.flatMap((p) => [p, resolved(p)]))].filter((p) => p.length > 1);
/** A token that starts an absolute path, or a file URL, after the start, a space, a quote, a bracket or a separator. */
const ABSOLUTE_PATH = /(?:^|[\s'"`([{=:,])\/+[^\s'"`/]/;
/** A run of 12 hex digits: a part of an address or a key held by a tracker. */
const HEX_RUN = /[0-9a-fA-F]{12}/;
/** True when `text` holds a run of 12 hex digits outside the paths it names (a TMPDIR under a numbered session folder). */
const hexRunOutside = (text: string, paths: string[]) => HEX_RUN.test(withoutPaths(text, paths));
const escaped = (s: string) => s.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
/** True when `text` names `name` as a whole word: 560048-trust.json does not name 560048.json. */
const names = (text: string, name: string) => new RegExp(`(?:^|[^\\w-])${escaped(name)}(?![\\w-])`).test(text);
/** The error codes of node:fs a text names (ENOENT, EACCES, ELOOP, ENOTDIR...): upper-case words that start with E. */
const codesIn = (text: string) => [...new Set(text.match(/(?<![A-Za-z0-9_])E[A-Z0-9]{2,}(?![A-Za-z0-9_])/g) ?? [])];

// ---- the stub chain: no route taken here reads a chain; the stub only names the chain if a provider asks ----
const rpc: Server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let msg: unknown = null;
    try { msg = JSON.parse(body); } catch { /* answered as an unknown call */ }
    const one = (m: { id?: unknown; method?: string } | null) => {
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
  socle: typeof import('./config.js').socle;
  wrappers: typeof import('./config.js').wrappers;
  sourceFx: typeof import('./config.js').sourceFx;
  marche: typeof import('./config.js').marche;
  marcheDeballe: typeof import('./config.js').marcheDeballe;
  orgService: typeof import('./regles.js').orgService;
  abonner: typeof import('./evenements.js').abonner;
};

// a top-level before hook runs as soon as it is registered: it uses nothing defined below it (each call resets the world)
before(async () => {
  await new Promise<void>((ok) => { rpc.listen(0, '127.0.0.1', () => ok()); });
  process.env.PC_RPC = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
  const config = await import('./config.js');
  const regles = await import('./regles.js');
  const policyManager = await import('./policy-manager.js');
  const transfert = await import('./transfert.js');
  const { abonner } = await import('./evenements.js');
  mods = { socle: config.socle, wrappers: config.wrappers, sourceFx: config.sourceFx, marche: config.marche, marcheDeballe: config.marcheDeballe, orgService: regles.orgService, abonner };
  const e = express();
  e.use(express.json());
  e.use('/', policyManager.routeur); e.use('/', transfert.routeur);
  await new Promise<void>((ok) => { app = e.listen(0, '127.0.0.1', () => ok()); });
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

after(async () => {
  for (const s of [app, rpc]) { s?.closeAllConnections?.(); await new Promise<void>((ok) => (s ? s.close(() => ok()) : ok())); }
  for (const k of OVERRIDES) delete process.env[k];
  // whatever a scenario left: the folders' modes given back, a file at a folder's path unlinked, then the whole tree removed
  try { resetWorld(); } catch { /* the tree goes anyway */ }
  rmSync(root, { recursive: true, force: true });
});

const get = async (path: string) => { const r = await fetch(base + path); return { status: r.status, text: await r.text() }; };

// ---- the file system around a call ----
/** Removes whatever stands at `p` without following a link: a real folder (its mode given back first) recursively,
 *  anything else unlinked. */
const clearEntry = (p: string) => {
  const st = lstatSync(p, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isDirectory()) { chmodSync(p, 0o700); rmSync(p, { recursive: true, force: true }); } else unlinkSync(p);
};
/** The world every call starts from and is put back to: no override variable, the deployments folder and the rehearsal
 *  folder at their paths (mode 0700) holding the baseline trackers (mode 0644), nothing moved aside. Idempotent. */
function resetWorld() {
  for (const k of OVERRIDES) delete process.env[k];
  for (const d of [DEPLOYMENTS, DEPLOYMENTS_ASIDE, REHEARSAL, REHEARSAL_ASIDE]) clearEntry(d);
  mkdirSync(DEPLOYMENTS, { mode: 0o700 });
  mkdirSync(REHEARSAL, { mode: 0o700 });
  for (const [f, c] of BASELINE) writeFileSync(f, trackerText(c), { mode: 0o644 });
}
const isFifo = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isFIFO() === true;
const isEmptyDir = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isDirectory() === true && readdirSync(p).length === 0;
const isLinkTo = (p: string, target: string) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() === true && readlinkSync(p) === target;
const textOf = (p: string) => { try { return readFileSync(p, 'utf8'); } catch { return undefined; } };
const makeFifo = (p: string) => { execFileSync('mkfifo', [p], { stdio: 'ignore' }); };
/** A separate folder for a link's target, under the temporary folder of the run. */
const separateFolder = () => mkdtempSync(join(tmpdir(), 'pc-tracker-reads-link-target-'));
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

/** The moments another process acts at: before the first call of node:fs that touches the tracker path whatever it does
 *  (look), before the first call that would open it to read (read: readFileSync, or openSync without a creating flag). */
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

/** A last-resort writer for a FIFO a read may block on, on a worker thread: armed before the call (ready), started with
 *  it (go), it releases the reader UNBLOCK_AFTER_MS later unless stood down (closes the writer the test holds, or opens
 *  a write end, holds it RELEASE_HOLD_MS and closes it), so a blocking read cannot hang the suite. A write end opened and
 *  closed at once can come and go before a reader asleep in open() is scheduled (seen on macOS under load: the reader
 *  slept on), so the write end is held a while, and the release is made again each second until the test sees that the
 *  writer acted (a reader gone makes the open fail with ENXIO, and nothing is done). Should a reader still be blocked
 *  30 s after the first release, it ends the test process with a message on stderr: the run fails loudly, never hangs. */
interface Unblocker { ready: Promise<void>; go(): void; standDown(): Promise<boolean> }
const RELEASE_HOLD_MS = 100;
// the states: 0 armed, 1 the call is under way, 2 stood down by the test, 3 acted, 4 the test saw that it acted
const UNBLOCKER = `
const fs = require('node:fs');
const { workerData: w, parentPort } = require('node:worker_threads');
const state = new Int32Array(w.state);
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const release = () => {
  let fd;
  try { fd = fs.openSync(w.fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); } catch (e) { return e.code === 'ENXIO' ? 'no reader' : 'failed'; }
  nap(w.holdMs);
  fs.closeSync(fd);
  return 'released';
};
parentPort.postMessage('armed');
Atomics.wait(state, 0, 0, 600000);
if (Atomics.load(state, 0) === 1) {
  Atomics.wait(state, 0, 1, w.afterMs);
  if (Atomics.compareExchange(state, 0, 1, 3) === 1) {
    if (typeof w.writeFd === 'number') fs.closeSync(w.writeFd);
    else for (const until = Date.now() + 10000; Date.now() < until && release() === 'no reader'; nap(20));
    for (const until = Date.now() + 30000; Atomics.load(state, 0) === 3;) {
      if (Date.now() > until) {
        fs.writeSync(2, 'tracker-reads.test.ts: a tracker read stayed blocked on a FIFO after the last-resort writer acted; the test process is ended so that the suite cannot hang\\n');
        process.kill(process.pid, 'SIGKILL');
      }
      if (Atomics.wait(state, 0, 3, 1000) === 'timed-out' && typeof w.writeFd !== 'number') release();
    }
  }
}`;
function unblocker(fifo: string, writeFd?: number): Unblocker {
  const shared = new SharedArrayBuffer(4);
  const state = new Int32Array(shared);
  const worker = new Worker(UNBLOCKER, { eval: true, execArgv: [], workerData: { fifo, writeFd, afterMs: UNBLOCK_AFTER_MS, holdMs: RELEASE_HOLD_MS, state: shared } });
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
    /** Stands the writer down (idempotent); true when it had acted, that is when the read was blocked on the FIFO. */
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

// ---- the tracker readers and the routes that answer with their message ----
/** One way to reach a tracker read: the tracker function itself, or a route whose 500 body carries its refusal. */
interface Via {
  label: string;
  direct: boolean;
  call: () => unknown;
  /** The route's answer in the "what stays" cases, when it can be taken without a chain: GET /api/signer answers with
   *  orgService()'s org or its refusal; GET /api/wrappers lists nothing when the folder is missing. */
  stays?: 'signer' | 'wrappers';
}
/** wrappers() in a fixed order: the order of a folder listing is the file system's. */
const bySymbol = <W extends { symbol: string }>(ws: W[]) => [...ws].sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
const SOCLE: Via = { label: 'socle()', direct: true, call: () => mods.socle() };
const WRAPPERS: Via = { label: 'wrappers()', direct: true, call: () => bySymbol(mods.wrappers()) };
const SOURCE_FX: Via = { label: 'sourceFx()', direct: true, call: () => mods.sourceFx() };
const MARCHE: Via = { label: 'marche()', direct: true, call: () => mods.marche() };
const MARCHE_DEBALLE: Via = { label: 'marcheDeballe()', direct: true, call: () => mods.marcheDeballe() };
const SIGNER_ROUTE: Via = { label: 'GET /api/signer', direct: false, call: () => get('/api/signer'), stays: 'signer' };
const WRAPPERS_ROUTE: Via = { label: 'GET /api/wrappers', direct: false, call: () => get('/api/wrappers'), stays: 'wrappers' };

interface Tracker {
  /** The tracker's absolute path, and its base name: the only name a refusal gives. */
  file: string;
  name: string;
  /** The folder that holds it, and where a scenario moves that folder. */
  dir: string;
  aside: string;
  /** How a refusal names it (the lead's ruling on messages). */
  told: string;
  /** The variable that names it, for an override tracker: set during the call. */
  env?: (typeof OVERRIDES)[number];
  content: unknown;
  read: Via;
  routes: Via[];
  /** What `read` gives with every baseline tracker in place, with this tracker absent, and with its folder missing. */
  wellFormed: unknown;
  absent: unknown;
  noFolder: unknown;
  /** True when `read` opens this tracker before touching any other entry of its folder, the folder's listing included:
   *  a failure on the folder itself is then a failure of this tracker's open. */
  opensFirst: boolean;
  /** True when a folder that can be listed but not searched fails first on this tracker's open. */
  searchedFirst: boolean;
}
const underDeployments = (file: string) => `${basename(file)} under PC_DEPLOYMENTS_DIR`;
const TRACKERS: Tracker[] = [
  {
    file: FILES.deployment, name: basename(FILES.deployment), dir: DEPLOYMENTS, aside: DEPLOYMENTS_ASIDE, told: underDeployments(FILES.deployment), content: DEPLOYMENT,
    read: SOCLE, routes: [SIGNER_ROUTE],
    // socle(): the deployment, its attestation domain the trust tracker's when there is one, and the trust tracker
    wellFormed: { ...DEPLOYMENT, attestationDomain: A(52), trust: TRUST }, absent: null, noFolder: null,
    opensFirst: true, searchedFirst: true,
  },
  {
    file: FILES.trust, name: basename(FILES.trust), dir: DEPLOYMENTS, aside: DEPLOYMENTS_ASIDE, told: underDeployments(FILES.trust), content: TRUST,
    read: SOCLE, routes: [SIGNER_ROUTE],
    // no trust tracker: the attestation domain is the pack's own verifier, and no trust key
    wellFormed: { ...DEPLOYMENT, attestationDomain: A(52), trust: TRUST }, absent: { ...DEPLOYMENT, attestationDomain: A(51) }, noFolder: null,
    opensFirst: false, searchedFirst: false,
  },
  {
    file: FILES.wFUND, name: basename(FILES.wFUND), dir: DEPLOYMENTS, aside: DEPLOYMENTS_ASIDE, told: underDeployments(FILES.wFUND), content: WFUND,
    read: WRAPPERS, routes: [WRAPPERS_ROUTE],
    wellFormed: [WEURX, WFUND], absent: [WEURX], noFolder: [],
    opensFirst: false, searchedFirst: false,
  },
  {
    file: FILES.fx, name: basename(FILES.fx), dir: DEPLOYMENTS, aside: DEPLOYMENTS_ASIDE, told: underDeployments(FILES.fx), content: FX,
    read: SOURCE_FX, routes: [],
    wellFormed: FX, absent: null, noFolder: null,
    opensFirst: false, searchedFirst: true,
  },
  {
    file: FILES.market, name: basename(FILES.market), dir: DEPLOYMENTS, aside: DEPLOYMENTS_ASIDE, told: underDeployments(FILES.market), content: MARKET,
    read: MARCHE, routes: [],
    wellFormed: MARKET, absent: null, noFolder: null,
    opensFirst: true, searchedFirst: true,
  },
  {
    file: FILES.unwrap, name: basename(FILES.unwrap), dir: DEPLOYMENTS, aside: DEPLOYMENTS_ASIDE, told: underDeployments(FILES.unwrap), content: UNWRAP,
    read: MARCHE_DEBALLE, routes: [],
    wellFormed: UNWRAP, absent: null, noFolder: null,
    opensFirst: true, searchedFirst: true,
  },
  {
    file: FILES.rehearsalMarket, name: basename(FILES.rehearsalMarket), dir: REHEARSAL, aside: REHEARSAL_ASIDE, told: `${basename(FILES.rehearsalMarket)} named by PC_MARKET_TRACKER`,
    env: 'PC_MARKET_TRACKER', content: REHEARSAL_MARKET, read: MARCHE, routes: [],
    // an override absent is absent: marche() does not fall back to the chain's tracker (config.ts:175 at 620435a)
    wellFormed: REHEARSAL_MARKET, absent: null, noFolder: null,
    opensFirst: true, searchedFirst: true,
  },
  {
    file: FILES.rehearsalUnwrap, name: basename(FILES.rehearsalUnwrap), dir: REHEARSAL, aside: REHEARSAL_ASIDE, told: `${basename(FILES.rehearsalUnwrap)} named by PC_MARKET_UNWRAP_TRACKER`,
    env: 'PC_MARKET_UNWRAP_TRACKER', content: REHEARSAL_UNWRAP, read: MARCHE_DEBALLE, routes: [],
    wellFormed: REHEARSAL_UNWRAP, absent: null, noFolder: null,
    opensFirst: true, searchedFirst: true,
  },
];
const trackerLabel = (T: Tracker) => `${T.read.label} on ${T.name}${T.env ? ` named by ${T.env}` : ''}`;

/** What a scenario puts in place around one call, and what it reads afterwards. */
interface Arranged {
  moments?: Moments;
  /** Contents the scenario wrote that no refusal, body, log or event may show a run of 6 characters of. */
  canaries?: string[];
  /** Absolute paths the scenario made, beyond the run's folders and the trackers: no refusal may name them. */
  paths?: string[];
  unblocker?: Unblocker;
  /** The state of the scenario's entries after the call; `fired` says whether the last-resort writer had to act. */
  facts?: (fired: boolean) => Record<string, unknown>;
  restore?: () => void;
}
interface Outcome { value?: unknown; error?: unknown; reached: Record<string, boolean>; ms: number; logs: string; events: string; canaries: string[]; paths: string[]; fired: boolean; facts: Record<string, unknown>; descriptorsLeft: number }
/** How many descriptors the process holds open: the entries of /dev/fd (the listing's own descriptor counted each time). */
const openDescriptors = () => { try { return readdirSync('/dev/fd').length; } catch { return -1; } };

/** One call through `via` in the world `arrange` makes: the world reset first, the override variable of the tracker set,
 *  the console and the events kept, the time taken measured, the world put back whatever happens. */
async function attempt(T: Tracker | undefined, arrange: () => Arranged, via: Via): Promise<Outcome> {
  resetWorld();
  if (T?.env) process.env[T.env] = T.file;
  const basePaths = pathsOf(root, DATA, DEPLOYMENTS, DEPLOYMENTS_ASIDE, REHEARSAL, REHEARSAL_ASIDE, ...BASELINE.map(([f]) => f), tmpdir());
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
    // a direct call is synchronous: between the two counts only microtasks run, so no socket of an earlier route call
    // opens or closes there, and a difference is a descriptor the read left open
    const before = openDescriptors();
    const t0 = performance.now();
    let r: Awaited<ReturnType<typeof inWorld<unknown>>>;
    try { r = await inWorld(T?.file ?? root, w.moments ?? {}, via.call); } finally { Object.assign(c, saved); off(); }
    const ms = performance.now() - t0;
    const descriptorsLeft = via.direct ? openDescriptors() - before : 0;
    const fired = w.unblocker ? await w.unblocker.standDown() : false;
    const facts = w.facts?.(fired) ?? {};
    return { ...r, ms, logs: logs.join('\n'), events: events.join('\n'), canaries: w.canaries ?? [], paths: [...basePaths, ...pathsOf(...(w.paths ?? []))], fired, facts, descriptorsLeft };
  } finally {
    if (w.unblocker) await w.unblocker.standDown();
    w.restore?.();
    resetWorld();
  }
}
const isResponse = (v: unknown): v is { status: number; text: string } => typeof v === 'object' && v !== null && 'status' in v && 'text' in v;
const said = (o: Outcome) => (o.error !== undefined
  ? `threw: ${mask(messageOf(o.error), o.canaries).slice(0, 240)}`
  : isResponse(o.value) ? `${o.value.status} ${mask(o.value.text, o.canaries).slice(0, 240)}` : `returned ${mask(inspect(o.value, { depth: 2, breakLength: Infinity }), o.canaries).slice(0, 240)}`);
const bodyOf = (o: Outcome) => (isResponse(o.value) ? o.value.text : o.error !== undefined ? shown(o.error) : '');
const statusOf = (o: Outcome) => (isResponse(o.value) ? o.value.status : undefined);
const windowReached = (o: Outcome) => Object.values(o.reached).every(Boolean);

/** The facts of a refusal the spec asks for, as booleans, names and lists: no message, path or canary is shown by an
 *  assertion. `told` is how the refusal must name what failed; `own` the tracker name it may give (none for a listing). */
const refusalFacts = (told: string, own: string | undefined, o: Outcome) => {
  const e = o.error;
  const message = e instanceof Error ? e.message : '';
  return {
    refused: e !== undefined,
    class: e instanceof Error ? e.constructor.name : `not an Error: ${typeof e}`,
    namesWhatFailed: names(message, told),
    namesNoOtherTracker: TRACKER_NAMES.filter((n) => n !== own).every((n) => !names(message, n)),
    codesNamed: codesIn(message),
    namesNoAbsolutePath: e !== undefined && !ABSOLUTE_PATH.test(message) && !o.paths.some((p) => toldBy(e).includes(p)),
    noHexRun: e !== undefined && !hexRunOutside(toldBy(e), o.paths),
    extras: extrasOf(e),
    hasCause: e instanceof Error && 'cause' in e,
    leakedRuns: leakedRuns(o.canaries, o.paths, e !== undefined ? shown(e) : '', o.logs, o.events),
    descriptorsLeft: o.descriptorsLeft,
  };
};
/** The facts of a route's answer to a refusal: its status, its error the direct refusal's very message, nothing shown. */
const routeFacts = (v: Via, o: Outcome, message: string | undefined) => {
  const text = bodyOf(o);
  const error = errorOf(text);
  return {
    via: v.label, windowReached: windowReached(o), status: statusOf(o),
    errorIsTheRefusal: message !== undefined && error === message,
    bodyNamesNoAbsolutePath: !ABSOLUTE_PATH.test(error) && !o.paths.some((p) => text.includes(p)),
    noHexRunInBody: !hexRunOutside(text, o.paths),
    leakedRuns: leakedRuns(o.canaries, o.paths, text, o.logs, o.events),
  };
};
const ROUTE_REFUSED = { status: 500, errorIsTheRefusal: true, bodyNamesNoAbsolutePath: true, noHexRunInBody: true, leakedRuns: 0 };
// the lead's ruling on messages (a plain Error, no path, no cause, no extra property) and on the read (the descriptor
// closed in every path: descriptorsLeft 0)
const DIRECT_REFUSED = { refused: true, class: 'Error', namesWhatFailed: true, namesNoOtherTracker: true, namesNoAbsolutePath: true, noHexRun: true, extras: [], hasCause: false, leakedRuns: 0, descriptorsLeft: 0 };

// ---- spec 1: every failure of node:fs on a tracker is a plain Error naming the tracker and Node's code ----
interface Failure {
  label: string;
  /** Node's error code the refusal names: the code node:fs gives for that failure (measured on Node 20 and 24). */
  code: string;
  skip: string | false;
  applies: (T: Tracker) => boolean;
  arrange: (T: Tracker) => Arranged;
  after?: Record<string, unknown>;
}
const FAILURES: Failure[] = [
  {
    label: 'the tracker cannot be read (mode 0000)', code: 'EACCES', skip: NOT_ROOT, applies: () => true,
    arrange: (T) => { chmodSync(T.file, 0o000); return { facts: () => ({ modeKept: (lstatSync(T.file).mode & 0o777) === 0 }) }; },
    after: { modeKept: true },
  },
  {
    label: 'the tracker is a symbolic link to itself', code: 'ELOOP', skip: false, applies: () => true,
    arrange: (T) => { unlinkSync(T.file); symlinkSync(T.file, T.file); return { facts: () => ({ linkKept: isLinkTo(T.file, T.file) }) }; },
    after: { linkKept: true },
  },
  {
    label: 'the folder that holds the tracker can be listed but not searched (mode 0600)', code: 'EACCES', skip: NOT_ROOT, applies: (T) => T.searchedFirst,
    arrange: (T) => { chmodSync(T.dir, 0o600); return {}; },
  },
  {
    label: 'a regular file stands at the path of the folder that holds the tracker', code: 'ENOTDIR', skip: false, applies: (T) => T.opensFirst,
    arrange: (T) => { clearEntry(T.dir); writeFileSync(T.dir, ''); return {}; },
  },
];

for (const T of TRACKERS) {
  for (const s of FAILURES.filter((f) => f.applies(T))) {
    const routeLabels = T.routes.map((r) => r.label).join(' and ');
    test(`${trackerLabel(T)}: ${s.label}: refused by a plain Error naming ${T.told} and ${s.code} only, no path, no extra property, no cause${routeLabels ? `; ${routeLabels} answers 500 with that message` : ''}`, { skip: s.skip }, async (t) => {
      const direct = await attempt(T, () => s.arrange(T), T.read);
      t.diagnostic(`${T.read.label} ${said(direct)}`);
      const message = direct.error instanceof Error ? direct.error.message : undefined;
      const routes = [];
      for (const r of T.routes) {
        const o = await attempt(T, () => s.arrange(T), r);
        t.diagnostic(`${r.label} ${said(o)}`);
        routes.push({ ...routeFacts(r, o, message), ...o.facts });
      }
      assert.deepEqual({ direct: { windowReached: windowReached(direct), ...refusalFacts(T.told, T.name, direct), ...direct.facts }, routes }, {
        // spec 1 and the lead's ruling on messages: the tracker named, Node's code only, no path, no cause, no extra property
        direct: { windowReached: true, ...DIRECT_REFUSED, codesNamed: [s.code], ...(s.after ?? {}) },
        // spec 1: the routes answer 500 with that message
        routes: T.routes.map((r) => ({ via: r.label, windowReached: true, ...ROUTE_REFUSED, ...(s.after ?? {}) })),
      });
    });
  }
}

// ---- spec 1: a listing failure names PC_DEPLOYMENTS_DIR and the code ----
interface ListingFailure { label: string; code: string; skip: string | false; arrange: () => Arranged }
const LISTING_FAILURES: ListingFailure[] = [
  { label: 'the deployments folder cannot be listed (mode 0300)', code: 'EACCES', skip: NOT_ROOT, arrange: () => { chmodSync(DEPLOYMENTS, 0o300); return {}; } },
  { label: 'a regular file stands at the deployments folder\'s path', code: 'ENOTDIR', skip: false, arrange: () => { clearEntry(DEPLOYMENTS); writeFileSync(DEPLOYMENTS, ''); return {}; } },
];
const LISTERS: { read: Via; routes: Via[] }[] = [{ read: WRAPPERS, routes: [WRAPPERS_ROUTE] }, { read: SOURCE_FX, routes: [] }];
for (const L of LISTERS) {
  for (const s of LISTING_FAILURES) {
    const routeLabels = L.routes.map((r) => r.label).join(' and ');
    test(`${L.read.label}: ${s.label}: refused by a plain Error naming PC_DEPLOYMENTS_DIR and ${s.code} only, no tracker, no path, no extra property, no cause${routeLabels ? `; ${routeLabels} answers 500 with that message` : ''}`, { skip: s.skip }, async (t) => {
      const direct = await attempt(undefined, s.arrange, L.read);
      t.diagnostic(`${L.read.label} ${said(direct)}`);
      const message = direct.error instanceof Error ? direct.error.message : undefined;
      const routes = [];
      for (const r of L.routes) {
        const o = await attempt(undefined, s.arrange, r);
        t.diagnostic(`${r.label} ${said(o)}`);
        routes.push(routeFacts(r, o, message));
      }
      assert.deepEqual({ direct: refusalFacts('PC_DEPLOYMENTS_DIR', undefined, direct), routes }, {
        // the lead's ruling on messages: a listing failure names PC_DEPLOYMENTS_DIR and the code
        direct: { ...DIRECT_REFUSED, codesNamed: [s.code] },
        routes: L.routes.map((r) => ({ via: r.label, windowReached: true, ...ROUTE_REFUSED })),
      });
    });
  }
}

// ---- spec 2: a directory or a FIFO at a tracker path is refused promptly as not a regular file, nothing read ----
interface Entry {
  label: string;
  /** True when the entry is a FIFO the read at 620435a blocks on. */
  fifo: boolean;
  arrange: (T: Tracker) => Arranged;
  after: Record<string, unknown>;
}
const ENTRIES: Entry[] = [
  {
    label: 'an empty directory at the tracker path', fifo: false,
    arrange: (T) => { unlinkSync(T.file); mkdirSync(T.file); return { facts: () => ({ entryKept: isEmptyDir(T.file) }) }; },
    after: { entryKept: true },
  },
  {
    label: 'a FIFO at the tracker path with no writer', fifo: true,
    arrange: (T) => { unlinkSync(T.file); makeFifo(T.file); return { unblocker: unblocker(T.file), facts: () => ({ entryKept: isFifo(T.file) }) }; },
    after: { entryKept: true },
  },
  {
    label: 'a FIFO at the tracker path holding a canary line from a writer that keeps it open', fifo: true,
    arrange: (T) => {
      const a = canary(), b = canary();
      const content = `${a}=${b}\n`;
      unlinkSync(T.file);
      makeFifo(T.file);
      const readEnd = openSync(T.file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
      const writeEnd = openSync(T.file, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
      writeSync(writeEnd, content);
      return {
        canaries: [a, b], unblocker: unblocker(T.file, writeEnd),
        // the writer leaves (unless the last-resort writer closed it already), then what the FIFO still holds is read back
        facts: (fired) => { if (!fired) closeSync(writeEnd); const back = drain(readEnd); closeSync(readEnd); return { entryKept: isFifo(T.file), nothingTakenFromTheFifo: back === content }; },
      };
    },
    after: { entryKept: true, nothingTakenFromTheFifo: true },
  },
  {
    label: 'a symbolic link at the tracker path to a directory in a separate folder', fifo: false,
    arrange: (T) => {
      const dir = separateFolder();
      const target = join(dir, 'a-directory');
      mkdirSync(target);
      unlinkSync(T.file);
      symlinkSync(target, T.file);
      return { paths: [dir, target], facts: () => ({ entryKept: isLinkTo(T.file, target) && isEmptyDir(target) }), restore: () => rmSync(dir, { recursive: true, force: true }) };
    },
    after: { entryKept: true },
  },
  {
    label: 'a symbolic link at the tracker path to a FIFO with no writer, in a separate folder', fifo: true,
    arrange: (T) => {
      const dir = separateFolder();
      const target = join(dir, 'a-fifo');
      makeFifo(target);
      unlinkSync(T.file);
      symlinkSync(target, T.file);
      return { paths: [dir, target], unblocker: unblocker(target), facts: () => ({ entryKept: isLinkTo(T.file, target) && isFifo(target) }), restore: () => rmSync(dir, { recursive: true, force: true }) };
    },
    after: { entryKept: true },
  },
  {
    label: 'a regular tracker at the first look, replaced by a FIFO with no writer just before the read', fifo: true,
    arrange: (T) => ({ unblocker: unblocker(T.file), moments: { read: () => { unlinkSync(T.file); makeFifo(T.file); } }, facts: () => ({ entryKept: isFifo(T.file) }) }),
    after: { entryKept: true },
  },
  {
    label: 'a regular tracker at the first look, replaced by an empty directory just before the read', fifo: false,
    arrange: (T) => ({ moments: { read: () => { unlinkSync(T.file); mkdirSync(T.file); } }, facts: () => ({ entryKept: isEmptyDir(T.file) }) }),
    after: { entryKept: true },
  },
];

for (const T of TRACKERS) {
  for (const e of ENTRIES) {
    const vias = [T.read, ...T.routes];
    const routeLabels = T.routes.map((r) => r.label).join(' and ');
    test(`${trackerLabel(T)}: ${e.label}: refused promptly as not a regular file, naming ${T.told} and no error code, nothing read, the entry left as it was${routeLabels ? `; ${routeLabels} answers 500 with that message` : ''}`, { skip: e.fifo ? FIFO_SKIP : false, timeout: 120_000 }, async (t) => {
      let message: string | undefined;
      const runs = [];
      for (const v of vias) {
        const o = await attempt(T, () => e.arrange(T), v);
        t.diagnostic(`${v.label} ${said(o)} (${Math.round(o.ms)} ms${o.fired ? ', released by the last-resort writer' : ''})`);
        const common = { prompt: o.ms < PROMPT_MS, lastResortWriterActed: o.fired };
        if (v.direct) {
          message = o.error instanceof Error ? o.error.message : undefined;
          runs.push({ via: v.label, windowReached: windowReached(o), ...common, ...refusalFacts(T.told, T.name, o), saysNotARegularFile: /not a regular file/i.test(message ?? ''), ...o.facts });
        } else {
          runs.push({ ...routeFacts(v, o, message), ...common, ...o.facts });
        }
      }
      assert.deepEqual(runs, vias.map((v) => (v.direct
        // spec 2: refused promptly as not a regular file, nothing read from a FIFO; spec 1: EISDIR is not used, so no code
        ? { via: v.label, windowReached: true, prompt: true, lastResortWriterActed: false, ...DIRECT_REFUSED, codesNamed: [], saysNotARegularFile: true, ...e.after }
        // spec 1: the routes answer 500 with that message
        : { via: v.label, windowReached: true, ...ROUTE_REFUSED, prompt: true, lastResortWriterActed: false, ...e.after })));
    });
  }
}

// ---- spec 3: a malformed tracker is refused naming its base name, no part of its content shown ----
interface Malformed { label: string; arrange: (T: Tracker) => Arranged; after: Record<string, unknown> }
const OVERSIZED = 2 * 1024 * 1024;
const MALFORMED: Malformed[] = [
  {
    label: 'a tracker whose content is an environment-like canary line, not JSON',
    arrange: (T) => {
      const a = canary(), b = canary();
      const content = `${a}=${b}\n`;
      writeFileSync(T.file, content);
      return { canaries: [a, b], facts: () => ({ contentKept: textOf(T.file) === content }) };
    },
    after: { contentKept: true },
  },
  {
    label: 'an empty tracker',
    arrange: (T) => { writeFileSync(T.file, ''); return { facts: () => ({ contentKept: textOf(T.file) === '' }) }; },
    after: { contentKept: true },
  },
  {
    label: 'an oversized tracker (2 MiB) whose content starts with a canary',
    arrange: (T) => {
      const a = canary();
      const content = `${a}\n${'# not JSON\n'.repeat(Math.ceil(OVERSIZED / 11))}`;
      writeFileSync(T.file, content);
      return { canaries: [a], facts: () => ({ contentKept: textOf(T.file) === content }) };
    },
    after: { contentKept: true },
  },
  {
    label: 'a symbolic link at the tracker path to an environment-like file in a separate folder whose content starts with a canary',
    arrange: (T) => {
      const a = canary(), b = canary();
      const content = `${a}=${b}\nPC_RATE_EUR_SGD=1.4712\n`;
      const dir = separateFolder();
      const target = join(dir, 'service.env');
      writeFileSync(target, content, { mode: 0o600 });
      unlinkSync(T.file);
      symlinkSync(target, T.file);
      return { canaries: [a, b], paths: [dir, target], facts: () => ({ linkKept: isLinkTo(T.file, target), targetUnchanged: textOf(target) === content }), restore: () => rmSync(dir, { recursive: true, force: true }) };
    },
    after: { linkKept: true, targetUnchanged: true },
  },
  {
    label: 'a symbolic link at the tracker path to a key-shaped file in a separate folder (0x and 64 hex digits made by node:crypto)',
    arrange: (T) => {
      const k = freshKey();
      const content = `${k}\n`;
      const dir = separateFolder();
      const target = join(dir, 'a-key-file');
      writeFileSync(target, content, { mode: 0o600 });
      unlinkSync(T.file);
      symlinkSync(target, T.file);
      return { canaries: [k], paths: [dir, target], facts: () => ({ linkKept: isLinkTo(T.file, target), targetUnchanged: textOf(target) === content }), restore: () => rmSync(dir, { recursive: true, force: true }) };
    },
    after: { linkKept: true, targetUnchanged: true },
  },
];

for (const T of TRACKERS) {
  for (const m of MALFORMED) {
    const vias = [T.read, ...T.routes];
    const routeLabels = T.routes.map((r) => r.label).join(' and ');
    test(`${trackerLabel(T)}: ${m.label}: refused naming ${T.told} and that it is not valid JSON, no run of its content shown${routeLabels ? `; ${routeLabels} answers 500 with that message` : ''}`, async (t) => {
      let message: string | undefined;
      const runs = [];
      for (const v of vias) {
        const o = await attempt(T, () => m.arrange(T), v);
        t.diagnostic(`${v.label} ${said(o)}`);
        if (v.direct) {
          message = o.error instanceof Error ? o.error.message : undefined;
          runs.push({ via: v.label, ...refusalFacts(T.told, T.name, o), saysNotValidJSON: /not valid JSON/.test(message ?? ''), ...o.facts });
        } else {
          runs.push({ ...routeFacts(v, o, message), ...o.facts });
        }
      }
      assert.deepEqual(runs, vias.map((v) => (v.direct
        // spec 3 and the lead's ruling on messages: the base name, "not valid JSON", its content not shown; no fs code
        ? { via: v.label, ...DIRECT_REFUSED, codesNamed: [], saysNotValidJSON: true, ...m.after }
        // spec 1: the routes answer 500 with that message
        : { via: v.label, windowReached: true, ...ROUTE_REFUSED, ...m.after })));
    });
  }
}

// ---- spec 4: what stays ----
type StayKind = 'absent' | 'noFolder' | 'wellFormed';
interface Stay { label: string; kind: StayKind; arrange: (T: Tracker) => Arranged; after?: Record<string, unknown> }
const nothingAt = (p: string) => () => ({ nothingAtThePath: lstatSync(p, { throwIfNoEntry: false }) === undefined });
const STAYS: Stay[] = [
  {
    // spec 4: a missing tracker reads as absent (config.ts:57 at 620435a)
    label: 'a missing tracker', kind: 'absent',
    arrange: (T) => { unlinkSync(T.file); return { facts: nothingAt(T.file) }; },
    after: { nothingAtThePath: true },
  },
  {
    // spec 4 and the lead's ruling on absence: a dangling link (ENOENT at the open) reads as absent
    label: 'a dangling symbolic link at the tracker path', kind: 'absent',
    arrange: (T) => {
      const dir = separateFolder();
      const target = join(dir, T.name);
      unlinkSync(T.file);
      symlinkSync(target, T.file);
      return { paths: [dir, target], facts: () => ({ linkKept: isLinkTo(T.file, target), targetNeverCreated: readdirSync(dir).length === 0 }), restore: () => rmSync(dir, { recursive: true, force: true }) };
    },
    after: { linkKept: true, targetNeverCreated: true },
  },
  {
    // the lead's ruling on absence: a tracker gone between the first look and the read is ENOENT at the open, so absent
    label: 'a tracker found at the first look, removed before the read', kind: 'absent',
    arrange: (T) => ({ moments: { read: () => unlinkSync(T.file) }, facts: nothingAt(T.file) }),
    after: { nothingAtThePath: true },
  },
  {
    // spec 4: a missing deployments folder reads as absent (config.ts:74 and :163 at 620435a); a missing override folder
    // is ENOENT at the open
    label: 'the folder that holds the tracker is missing', kind: 'noFolder',
    arrange: (T) => { renameSync(T.dir, T.aside); return { facts: nothingAt(T.dir) }; },
    after: { nothingAtThePath: true },
  },
  {
    // spec 4: a well-formed tracker read as at 620435a
    label: 'a well-formed tracker', kind: 'wellFormed',
    arrange: (T) => ({ facts: () => ({ trackerUnchanged: textOf(T.file) === trackerText(T.content) }) }),
    after: { trackerUnchanged: true },
  },
  {
    // spec 4: a link to an existing regular tracker read through it
    label: 'a symbolic link at the tracker path to a well-formed tracker in a separate folder', kind: 'wellFormed',
    arrange: (T) => {
      const dir = separateFolder();
      const target = join(dir, T.name);
      writeFileSync(target, trackerText(T.content), { mode: 0o644 });
      unlinkSync(T.file);
      symlinkSync(target, T.file);
      return { paths: [dir, target], facts: () => ({ linkKept: isLinkTo(T.file, target), targetUnchanged: textOf(target) === trackerText(T.content) }), restore: () => rmSync(dir, { recursive: true, force: true }) };
    },
    after: { linkKept: true, targetUnchanged: true },
  },
  {
    // spec 4: a well-formed tracker read whole, however large (JSON allows the white space after the value)
    label: 'a well-formed tracker followed by 2 MiB of white space', kind: 'wellFormed',
    arrange: (T) => { const text = `${trackerText(T.content)}${' '.repeat(OVERSIZED)}\n`; writeFileSync(T.file, text); return { facts: () => ({ trackerUnchanged: textOf(T.file) === text }) }; },
    after: { trackerUnchanged: true },
  },
];
/** What a route answers in a "what stays" case, or undefined when it cannot answer without a chain. GET /api/signer:
 *  orgService()'s org when the trust tracker gives it, else its refusal (regles.ts:110); GET /api/wrappers: an empty list
 *  when no wrapper is listed (transfert.ts:238-245). */
const routeStay = (v: Via, kind: StayKind): Record<string, unknown> | undefined => {
  if (v.stays === 'signer') return kind === 'wellFormed' ? { status: 200, orgId: ORG } : { status: 500, error: ORG_MESSAGE };
  if (v.stays === 'wrappers' && kind === 'noFolder') return { status: 200, list: [] };
  return undefined;
};
const routeSaid = (v: Via, o: Outcome): Record<string, unknown> => {
  const text = isResponse(o.value) ? o.value.text : '';
  const status = statusOf(o);
  if (v.stays === 'wrappers') return { status, list: parsed(text) };
  return status === 200 ? { status, orgId: (parsed(text) as { orgId?: unknown } | undefined)?.orgId } : { status, error: errorOf(text) };
};

for (const T of TRACKERS) {
  for (const s of STAYS) {
    const vias = [T.read, ...T.routes.filter((r) => routeStay(r, s.kind) !== undefined)];
    test(`${trackerLabel(T)}: ${s.label}: read as ${s.kind === 'wellFormed' ? 'at 620435a' : 'absent'} (${vias.map((v) => v.label).join(', ')})`, async (t) => {
      const runs = [], expected = [];
      for (const v of vias) {
        const o = await attempt(T, () => s.arrange(T), v);
        t.diagnostic(`${v.label} ${said(o)}`);
        if (v.direct) {
          runs.push({ via: v.label, windowReached: windowReached(o), threw: o.error !== undefined, value: o.error === undefined ? o.value : undefined, descriptorsLeft: o.descriptorsLeft, ...o.facts });
          // the lead's ruling on the read: the descriptor closed in every path, a successful read included
          expected.push({ via: v.label, windowReached: true, threw: false, value: T[s.kind], descriptorsLeft: 0, ...(s.after ?? {}) });
        } else {
          runs.push({ via: v.label, windowReached: windowReached(o), ...routeSaid(v, o), ...o.facts });
          expected.push({ via: v.label, windowReached: true, ...routeStay(v, s.kind), ...(s.after ?? {}) });
        }
      }
      assert.deepEqual(runs, expected);
    });
  }
}

// spec 4: orgService()'s refusal when the trust tracker gives no serviceSignerOrg keeps its message (regles.ts:110)
test('orgService() and GET /api/signer: a well-formed trust tracker without serviceSignerOrg is still refused with orgService()\'s message', async (t) => {
  const { serviceSignerOrg: _left, ...withoutOrg } = TRUST;
  const T = TRACKERS[1];
  const arrange = (): Arranged => { writeFileSync(T.file, trackerText(withoutOrg)); return {}; };
  const direct = await attempt(T, arrange, { label: 'orgService()', direct: true, call: () => mods.orgService() });
  t.diagnostic(`orgService() ${said(direct)}`);
  const route = await attempt(T, arrange, SIGNER_ROUTE);
  t.diagnostic(`GET /api/signer ${said(route)}`);
  assert.deepEqual(
    { direct: { class: direct.error instanceof Error ? direct.error.constructor.name : typeof direct.error, message: messageOf(direct.error) }, route: routeSaid(SIGNER_ROUTE, route) },
    { direct: { class: 'Error', message: ORG_MESSAGE }, route: { status: 500, error: ORG_MESSAGE } },
  );
});
