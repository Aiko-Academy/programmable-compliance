// The LayerZero corridor played live from the map (owner, 2026-11-10: « faire fonctionner de bout en bout la démo
// programmable compliance avec layerzero. Interface web accessible via le menu gauche. Partie projets PC », prompt 15).
// A click on a zone of /concept/corridor POSTs « lz:<mode> »; the service answers 202 at once, then spawns the launcher
// (examples/corridor-fx/live-pass-launcher.mjs: start position, dry read, broadcast, one lock per tree) on THIS
// host (Q1: the host, inside the service, like the settlement node runs its own steps), translates the lines it prints into the
// readable steps the page shows, and ends the run with the transactions of its last line PC_LIVE_PASS={json}.
//
// Who may launch (Q2): the fleet and the tailnet only, as the settlement node's write routes (the host garde-routes-noeud,
// 2026-10-26); any other caller gets a 403 before anything runs, and the page offers the replay.
import { spawn as spawnNode } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { readRegularFileOrNull } from './key-file.js';
import { publicText } from './public-error.js';

/** The three zones of the map (Q3, 2026-11-10): the pass, a borrowed sanctions proof, a revoked officer. */
/** and the vLEI agent's two (G-PC-8, owner gate 2026-11-23 14:02 UTC): the pass paid by the French FI's agent under its
 *  mandate, and the agent asking beyond its mandate, refused before any send. */
export const LZ_MODES = ['compliant', 'refusal-sanctions', 'refusal-vlei', 'agent', 'agent-out-of-mandate'] as const;
export type LzMode = (typeof LZ_MODES)[number];
export const isLzOp = (op: string): boolean => op.startsWith('lz:');
export const modeOf = (op: string): LzMode | null => {
  const m = op.slice(3);
  return (LZ_MODES as readonly string[]).includes(m) ? (m as LzMode) : null;
};

// ---------- who may launch ----------

/** Parse PC_WRITE_ALLOWED_NETS, a comma-separated CIDR list, into base,prefix pairs. An empty or missing value
 *  yields an empty list (the guard then fails closed); a malformed entry is dropped. */
function parseNets(env: NodeJS.ProcessEnv = process.env): [number, number][] {
  return (env.PC_WRITE_ALLOWED_NETS ?? '').split(',').map((s) => s.trim()).filter(Boolean).flatMap((cidr) => {
    const m = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(cidr);
    if (!m) return [];
    const base = v4(m[1]);
    const bits = Number(m[2]);
    return base !== null && bits >= 0 && bits <= 32 ? [[base, bits] as [number, number]] : [];
  });
}
function v4(a: string): number | null {
  const p = a.split('.');
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return p.reduce((acc, x) => acc * 256 + Number(x), 0);
}
const bare = (a: string) => a.trim().replace(/^::ffff:/i, '');
const loopback = (a: string) => a === '::1' || (v4(a) !== null && v4(a)! >>> 24 === 127);

/** The caller's address: the socket peer, or, when the peer is the local nginx, the address nginx states (X-Real-IP,
 *  else the last X-Forwarded-For entry, the one nginx appended). A direct local call carries neither: it is the host. */
export function clientAddress(peer: string | undefined, headers: Record<string, string | string[] | undefined>): string {
  const p = bare(peer || '');
  if (!loopback(p)) return p;
  const real = headers['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return bare(real);
  const xff = headers['x-forwarded-for'];
  const list = (Array.isArray(xff) ? xff.join(',') : xff || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? bare(list[list.length - 1]) : p;
}

/** Who may write: loopback always, then the CIDR list read from PC_WRITE_ALLOWED_NETS (the fleet and the
 *  tailnet, configured on the host and never published). No list = no remote writer: the guard fails closed. */
export function allowed(addr: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const a = bare(addr);
  if (loopback(a)) return true;
  const n = v4(a);
  if (n === null) return false;
  return parseNets(env).some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
}

/** Who launched, as the platform's api-server states it (D2, 2026-11-11): the X-Launched-By header of a DIRECT local call
 *  only (a loopback peer that carries no X-Real-IP nor X-Forwarded-For, so not relayed by nginx), and only a user id
 *  (uuid). Written to the service log, never into the run record: GET /api/run is public. */
export function launchedBy(peer: string | undefined, headers: Record<string, string | string[] | undefined>): string | null {
  if (!loopback(bare(peer || '')) || headers['x-real-ip'] !== undefined || headers['x-forwarded-for'] !== undefined) return null;
  const v = headers['x-launched-by'];
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim()) ? v.trim().toLowerCase() : null;
}

// ---------- the runner on this host ----------

export interface LzHost { root: string; launcher: string; lock: string }
/** Where the launcher, its vLEI state and its lock live on this host (the service runs from the deployed tree, whose
 *  root carries the runners and the vLEI state: <root>/examples/corridor-fx/ and <root>/vlei/, no toolkit/ copy). The
 *  lock is the tree's, <root>/examples/corridor-fx/.live-pass.lock, whatever PC_LIVE_PASS_ARCHIVE names (the history
 *  of the passes only): the launcher is spawned with PC_ROOT = root, so both name one file. */
export function lzHost(env: NodeJS.ProcessEnv = process.env): LzHost {
  const root = env.PC_ROOT || process.cwd();
  const launcher = env.PC_LZ_LAUNCHER || join(root, 'examples', 'corridor-fx', 'live-pass-launcher.mjs');
  return { root, launcher, lock: join(root, 'examples', 'corridor-fx', '.live-pass.lock') };
}

/** A JSON file's content, or null when it is missing or unreadable or not JSON, or not a regular file (a FIFO or a
 *  directory is refused before any byte is read, so the check never waits on one nor takes a root from it). */
const readJson = (f: string): unknown => {
  const text = readRegularFileOrNull(f);
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return null; }
};
/** The string at a path of keys, or null when a step is missing or the value is not a non-empty string. */
const stringAt = (o: unknown, ...keys: string[]): string | null => {
  let v = o;
  for (const k of keys) v = v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
  return typeof v === 'string' && v ? v : null;
};

/** Why no pass can run here (the page then offers the replay, 503), or null. Read before anything is spawned: the
 *  launcher, the vLEI state at <root>/vlei/.etat, and the keystore root equal to the root the verifier pins
 *  (<root>/vlei/sorties); the launcher refuses that last case itself (exit 69), so the service never starts it. The
 *  reason names no AID. */
export function lzUnavailable(h: LzHost): string | null {
  if (!existsSync(h.launcher)) return 'no corridor runner on this host';
  const state = join(h.root, 'vlei', '.etat', 'registre.json');
  if (!existsSync(state)) return 'no vLEI state on this host';
  const local = stringAt(readJson(state), 'aids', 'racine');
  const pinned = stringAt(readJson(join(h.root, 'vlei', 'sorties', 'config-verificateur.json')), 'rootAid');
  if (!local || local !== pinned) return 'the vLEI keystore on this host is not on the pinned root';
  return null;
}

/** A pass already holds the tree's lock, <root>/examples/corridor-fx/.live-pass.lock (its pid alive): the chat or a
 *  shell on the same tree, whatever archive folder it names. A lock that is not a regular file (a FIFO, a directory)
 *  reads as not held, at once and nothing taken from it; the launcher keeps its own lock. */
export function lzLockHeld(h: LzHost): boolean {
  try {
    const text = readRegularFileOrNull(h.lock);
    if (text === null) return false;
    const pid = Number(text);
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch { return false; }
}

// ---------- what the page reads ----------

/** Values of the secrets in the environment, by NAME, to blank out of any line before it leaves the host. */
export function secretValues(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env)
    .filter(([k, v]) => /KEY|SECRET|PASSWORD|TOKEN|PRIVATE|_PK$/i.test(k) && typeof v === 'string' && v.length >= 12)
    .map(([, v]) => v as string)
    .sort((a, b) => b.length - a.length);
}
export function redact(line: string, secrets: string[]): string {
  let out = line;
  for (const s of secrets) {
    out = out.split(s).join('[redacted]');
    if (s.startsWith('0x')) out = out.split(s.slice(2)).join('[redacted]');
  }
  return out;
}

/** « PolicyRejected(ZkSanctionsWrapperPolicy: SAN01 sanctions proof is not valid for this transfer) » reads as its message. */
const policyReason = (r: string) => r.replace(/^PolicyRejected\((?:\w+: )?(.*)\)$/, '$1');
const num = (s: string, d = 2) => Number(s).toLocaleString('en-US', { maximumFractionDigits: d });
const L = 'pc-live-pass: ';
/** The launcher's and the runner's lines, as the page tells them; null: kept in the service's log only. */
const STEPS: [RegExp, (m: RegExpMatchArray, mode?: LzMode) => string][] = [
  [new RegExp(`^${L}vLEI witnesses and schema server up`), () => 'vLEI · the test witnesses and the schema server are up on this host'],
  [new RegExp(`^${L}sanctions root SAN01 version (\\d+) valid until (\\S+)`), (m) => `sanctions · list root SAN01 version ${m[1]}, valid until ${m[2].slice(0, 16).replace('T', ' ')} UTC`],
  [new RegExp(`^${L}start position 1/2`), () => 'start position · the corridor is reset to its initial balances'],
  [new RegExp(`^${L}start position 2/2`), () => 'start position · the payer holds the EURX the pass wraps'],
  [new RegExp(`^${L}dry read`), () => 'dry read · the pass is simulated before anything is sent'],
  // the agent's own credential: a mandate under the Head of Payments' role credential (live-pass.mjs, party fi-fr-agent-mandate)
  [/^KYC_CP by FI SG1 on FI FR : OK \(fi-fr-agent-mandate,/, () => 'vLEI · the Singapore FI checks the French FI\'s agent: its mandate under the Head of Payments, LEI as expected, not revoked'],
  [/^KYC_CP by FI SG1 on FI FR : OK/, () => 'vLEI · the Singapore FI checks the French FI: test role credential of its Head of Payments, LEI as expected, not revoked'],
  [/^KYC_CP by FI FR on FI SG1 : OK/, () => 'vLEI · the French FI checks the Singapore FI: test role credential of its Head of Treasury, LEI as expected, not revoked'],
  [/^KYC_CP by (FI \w+) on (FI \w+) : (.+)$/, (m) => `vLEI · ${m[1]} on ${m[2]}: ${m[3]}`],
  [/^route (\d) \(direct [\d.]+, pivot [\d.]+\) ; expected output ([\d.]+) SGDX ; rate ([\d.]+)/, (m) => `route ${m[1] === '0' ? 'direct' : 'through the USD pivot'} · ${num(m[2])} SGDX expected, ${Number(m[3]).toFixed(4)} SGD per EUR`],
  // the attestations and the sanctions proofs, asked to both Policy Wrappers before the send (prompt 21, 2026-11-16: the
  // corridor map lit neither beat on a compliant pass, these lines stayed in the service's log); the dry read and the
  // broadcast print the same words, shown once
  [/^vLEI precheck \((?:runFor|real contexts)\): source Continue ; arrival Continue/, () => 'vLEI · both Policy Wrappers accept the attestations, one per party'],
  [/^sanctions precheck: source Continue ; arrival Continue/, () => 'sanctions · both Policy Wrappers accept the sanctions proofs, one per party'],
  // the vLEI refusal sends nothing: its « --execute » only records the refusal (the host witness, 2026-11-10 20:30 UTC)
  [new RegExp(`^${L}broadcast`), (_m, mode) => mode === 'refusal-vlei' || mode === 'agent-out-of-mandate' ? 'record · the refusal is recorded; nothing is sent on chain' : 'broadcast · the pass is sent on Sepolia'],
  [/^native LayerZero fees: ([\d.]+) ETH/, (m) => `LayerZero · fee quoted ${num(m[1], 6)} test ETH`],
  [/^sent, guid (0x[0-9a-fA-F]+)/, (m) => `Sepolia · EURX wrapped, sent under the source wrapper and locked; LayerZero carries the message (guid ${m[1].slice(0, 10)}…)`],
  [/^written live-result\S* \(issue : delivered\)/, () => 'Arbitrum Sepolia · changed into SGDX and delivered under the arrival wrapper to the Singapore FI'],
  [/^ARRIVAL REFUSED: (.+)/, (m) => `refused at arrival · ${m[1]}`],
  [/^listed party: prover code 3/, () => 'sanctions · a listed party obtains no proof: no proof of non-membership exists for it'],
  [/^client precheck \(runFor, source\): (.+)/, (m) => `Sepolia · the payer presents a sanctions proof made for another party; the source wrapper's precheck answers: ${policyReason(m[1])}`],
  [/^attester, revoked OOR: (.+)/, (m) => `vLEI · a former Head of Operations of the French FI presents its test credential: ${/revoked/.test(m[1]) ? 'the verifier reads it revoked and signs no attestation' : m[1]}`],
  [/^source runFor, context without vLEI proof: (.+)/, (m) => `Sepolia · the source wrapper, asked without an attestation, answers: ${policyReason(m[1])}`],
  [/^attester, agent for ([\d,.]+) EURX : amount [\d.]+ greater than maxAmount ([\d.]+)/, (m) => `vLEI · the French FI's agent asks for ${m[1]} EURX, beyond its mandate of ${Number(m[2]).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}: the verifier signs no attestation`],
  [/^source runFor, attestation within the mandate presented for ([\d,.]+): PolicyRejected\(VleiAttestationPolicy: ([^)]+)\); control for [\d,.]+: Continue/, (m) => `Sepolia · an attestation within the mandate, presented for ${m[1]} EURX, is refused by the source wrapper: ${m[2]}; within the mandate it passes`],
  [/^no funds moved: true/, () => 'no funds moved: the balances read before and after are equal'],
  [new RegExp(`^${L}nothing was sent .*one retry`), () => 'a public RPC did not answer: nothing was sent, one retry'],
  [new RegExp(`^${L}(reset|funds) failed`), (m) => `start position · the ${m[1]} step did not answer: one retry after a pause`],
  [/^(?:live-pass : |Fatal: |Error: )(.+)/, (m) => `error · ${publicText(m[1]).replace(/(['"])\/[^'"]*\1|([\s([{=:,])\/\S+/g, (s, q) => (q ? `${q}<path>${q}` : `${s[0]}<path>`))}`],
];
export function translate(line: string, mode?: LzMode): string | null {
  for (const [re, f] of STEPS) { const m = line.match(re); if (m) return f(m, mode); }
  return null;
}

/** The end each mode announces, when the launcher exits 0 (the reducer's refusal words: « refused on chain, as
 *  intended » and « refused at evaluation »). */
const ENDINGS: Record<LzMode, string> = {
  compliant: 'pass complete · each transaction opens on its explorer; its receipt is read on its chain',
  'refusal-sanctions': 'refused on chain, as intended · the source wrapper reverts the gated transfer, before any lock',
  'refusal-vlei': 'refused at evaluation · the verifier signs no attestation and the source wrapper finds none: nothing sent',
  agent: 'pass complete · paid by the agent under the French FI\'s mandate; each transaction opens on its explorer; its receipt is read on its chain',
  'agent-out-of-mandate': 'refused at evaluation · the agent asks beyond its mandate: no attestation, nothing sent',
};

/** What the visitor waits for: the pass and the sanctions refusal set the start position first (reset, funds). */
const DURATION: Record<LzMode, string> = {
  // measured on the host through the page, 2026-11-10: 4 min 07 s, 2 min 05 s, 1 min 29 s
  compliant: 'with its start position and the LayerZero delivery, about four minutes',
  'refusal-sanctions': 'with its start position and two sanctions proofs, about two minutes',
  'refusal-vlei': 'nothing is sent, about a minute and a half',
  agent: 'with its start position and the LayerZero delivery, about four minutes',
  'agent-out-of-mandate': 'nothing is sent, about a minute and a half',
};

export interface LzTx { chainId: number; hash: string; leg: string | null }
/** The balances the runner reads before and after a pass, by holder (payer_EURX, pool_SGDX...), as decimal strings. */
export type LzBalances = Record<string, string>;

/** A transaction the runner announces as it lands (PC_TX={...}, live-pass.mjs suivi), or null. */
export function txLine(line: string): LzTx | null {
  if (!line.startsWith('PC_TX=')) return null;
  try {
    const o = JSON.parse(line.slice('PC_TX='.length)) as { chainId?: unknown; tx?: unknown; leg?: unknown };
    const chainId = Number(o.chainId);
    if (![11155111, 421614].includes(chainId) || typeof o.tx !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(o.tx)) return null;
    return { chainId, hash: o.tx.toLowerCase(), leg: typeof o.leg === 'string' && /^[a-z-]{1,40}$/.test(o.leg) ? o.leg : null };
  } catch { return null; }
}

/** A balance read the runner announces (PC_BALANCES={phase,...}): the phase and the holders' decimal amounts, or null. */
export function balancesLine(line: string): { phase: 'before' | 'after'; at: string | null; balances: LzBalances } | null {
  if (!line.startsWith('PC_BALANCES=')) return null;
  try {
    const o = JSON.parse(line.slice('PC_BALANCES='.length)) as Record<string, unknown>;
    if (o.phase !== 'before' && o.phase !== 'after') return null;
    const balances: LzBalances = {};
    for (const [k, v] of Object.entries(o)) if (/^[a-z]+_[A-Za-z]+(_[A-Za-z]+)?$/.test(k) && typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) balances[k] = v;
    const at = typeof o.time === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(o.time) ? o.time : null;
    return { phase: o.phase, at, balances };
  } catch { return null; }
}
export interface LzEnd { exit: number; txs: LzTx[]; refused?: string; retried?: boolean }
type Line = (ok: boolean | null, text: string) => void;
type Spawn = typeof spawnNode;

/** One pass: spawns the launcher, streams its readable steps, resolves with its transactions or throws its reason. */
export function playLz(mode: LzMode, line: Line, opts: { env?: NodeJS.ProcessEnv; spawn?: Spawn; timeoutMs?: number; log?: (s: string) => void;
  onTx?: (tx: LzTx) => void; onBalances?: (phase: 'before' | 'after', balances: LzBalances, at: string | null) => void } = {}): Promise<LzEnd> {
  const env = opts.env ?? process.env;
  const h = lzHost(env);
  const secrets = secretValues(env);
  const log = opts.log ?? ((s: string) => console.log(`[lz ${mode}] ${s}`));
  const shown = new Set<string>();
  const show = (ok: boolean | null, text: string) => { if (shown.has(text)) return; shown.add(text); line(ok, redact(text, secrets)); };
  show(null, `${mode} · started on the demo host; ${DURATION[mode]}`);
  return new Promise((resolve, reject) => {
    const child = (opts.spawn ?? spawnNode)(process.execPath, [h.launcher, mode], {
      cwd: h.root, env: { ...env, PC_ROOT: h.root }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
    });
    let last: Record<string, unknown> | null = null;
    let lastError = '';
    const read = (stream: NodeJS.ReadableStream | null) => {
      if (!stream) return;
      createInterface({ input: stream }).on('line', (raw) => {
        const l = redact(raw, secrets);
        if (l.startsWith('PC_LIVE_PASS=')) { try { last = JSON.parse(l.slice('PC_LIVE_PASS='.length)); } catch { /* unreadable */ } return; }
        // each transaction as it lands, each balance read: to the page at once (2026-11-11, prompt 16)
        const tx = txLine(l);
        if (tx) { log(`tx ${tx.leg ?? '?'} ${tx.chainId} ${tx.hash}`); opts.onTx?.(tx); return; }
        const b = balancesLine(l);
        if (b) { log(`balances ${b.phase}`); opts.onBalances?.(b.phase, b.balances, b.at); return; }
        if (l.trim()) log(l);
        const t = translate(l.trim(), mode);
        if (t) { show(t.startsWith('error') ? false : true, t); if (t.startsWith('error')) lastError = t.slice(8); }
      });
    };
    read(child.stdout); read(child.stderr);
    const timer = setTimeout(() => {
      log('no end after the time limit: the pass is stopped');
      try { process.kill(-child.pid!, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
    }, opts.timeoutMs ?? 15 * 60_000);
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`the runner did not start: ${e.message}`)); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const end = (last ?? {}) as { exit?: number; txs?: { chainId: number; tx: string; leg?: string | null }[]; refused?: string; retried?: boolean };
      const exit = typeof end.exit === 'number' ? end.exit : code ?? (signal ? 143 : 1);
      const txs: LzTx[] = (end.txs ?? []).filter((t) => t && /^0x[0-9a-fA-F]{64}$/.test(t.tx)).map((t) => ({ chainId: Number(t.chainId), hash: t.tx.toLowerCase(), leg: t.leg ?? null }));
      if (code === 0 && exit === 0) { show(true, ENDINGS[mode]); resolve({ exit, txs, retried: !!end.retried }); return; }
      const why = code === 75 ? 'one pass at a time: another pass is running on this host'
        : code === 69 ? `the runner cannot play on this host: ${end.refused ?? 'see the service log'}`
        : signal || code === null ? 'the pass was stopped after the time limit'
        : `the pass stopped (exit ${code})${end.refused ? `: ${end.refused}` : lastError ? `: ${lastError}` : ''}`;
      const err = new Error(redact(why, secrets)) as Error & { txs?: LzTx[] };
      err.txs = txs;
      reject(err);
    });
  });
}
