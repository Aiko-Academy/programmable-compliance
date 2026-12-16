// The holder book of the PC maps in the storyboard's views (owner, 2026-11-12, docs/DESIGN-pc-maps-storyboard-views.md
// section 5; the pattern of settlement-node server/src/lib/demo-book.ts): per map, the rows of its balance tables, each a holder
// in its role on screen and a token on a ledger named by its role, both addresses taken from what the service knows (its
// parties, its wrappers, the settlement node's own book for the euro side of case 1A, the SGD rail read in the receipt of a
// recorded bridge deposit), never typed. The page reads the book when a zone starts and ends and attributes each receipt's
// Transfer logs to these rows. Read only: balanceOf and decimals on each row's chain.
import { Router } from 'express';
import { join } from 'node:path';
import { Contract, JsonRpcProvider, Wallet } from 'ethers';
import { CHAIN_ID, CHAINE_CASH_2C, NOEUD, RACINE, jeuRepoPose, marche, marcheDeballe, parties, wrappers, type Hex } from './config.js';
import { providerDe, lireWrapper } from './chaine.js';
import { readRegularFileOrNull } from './key-file.js';
import { transferts } from './transfert.js';
import { publicError } from './public-error.js';

export const INTERNATIONAL = 'International ledger';
export const EUROSYSTEM = 'Shared ledger testnet';
export const SGD_TESTNET = 'SGD testnet';
export const EUR_JURISDICTION = 'EUR jurisdictional ledger'; // Sepolia, the corridor's source (owner, Q4 of 2026-11-12)
export const SGD_JURISDICTION = 'SGD jurisdictional ledger'; // Arbitrum Sepolia, the corridor's arrival

export interface BookSpecRow { ledger: string; chainId: number; holder: string; role: string; address: string; symbol: string; token: string }
export interface BookRow extends BookSpecRow { decimals: number | null; raw: string | null; amount: number | null }
/** A Morpho Blue market of case 2D, as its tracker names it: the instance holds both tokens of every market it lists. */
export interface BookMarket { Morpho: string; loanToken: string; collateralToken: string }
export interface BookSources {
  parties: Partial<Record<'FRBK' | 'SGBK' | 'FXD' | 'LQFI', string>>;
  /** the repo wallet set of cases 2C and 2D (PC_REPO_<code>_ADDRESS), when the service carries all three; else null */
  repoParties?: Partial<Record<'FRBK' | 'SGBK' | 'LQFI', string>> | null;
  /** a wrapper on its ledger: the served chain when chainId is absent */
  wrappers: { symbol: string; address: string; underlying: string; underlyingSymbol: string; chainId?: number }[];
  /** case 2D's two markets: the wrapped market (default) and the market of the underlying tokens (unwrap on the fly) */
  markets?: { wrapped?: BookMarket | null; unwrap?: BookMarket | null };
  node: { ledger: string; chainId: number; holder: string; symbol: string; address: string; token: string }[]; // the node's book, map uc2a
  sgdRail: { token: string; depositor: string } | null; // the SGD testnet token, read in a recorded bridge deposit
  // the LayerZero corridor: its tracer (test-layerzero/deployments-leg/fx-corridor.json) and the payer the host's
  // runner uses when PC_PAYER_KEY names another key (live-pass.mjs), else null
  corridor?: { tracer: Tracer; payer: string | null } | null;
}
interface Tracer {
  parties: { addresses: { payer?: string; beneficiary?: string } };
  source: { chainId: number; contracts: Record<string, string> };
  destination: { chainId: number; contracts: Record<string, string> };
}

const ok = (a: string | undefined | null): a is string => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);

/** The rows of a map, in the order of its diagram; a row whose address the sources cannot give is left out. */
export function bookRows(map: string, src: BookSources): BookSpecRow[] | null {
  const I = INTERNATIONAL, E = EUROSYSTEM, G = SGD_TESTNET;
  const w = (sym: string, chainId: number = CHAIN_ID) => src.wrappers.find((x) => x.symbol === sym && (x.chainId ?? CHAIN_ID) === chainId);
  // the repo maps (E-PC-3, 2026-11-23): the rows of the replay (docs/carte/mock-repo.js window.MOCK.books); 2A and 2B on the
  // common wallets, 2C and 2D on the repo wallets when the service carries them, as repo.ts builds their envelopes
  const c = src.parties, r = src.repoParties && src.repoParties.FRBK && src.repoParties.SGBK && src.repoParties.LQFI ? src.repoParties : src.parties;
  const C2 = CHAINE_CASH_2C, mk = src.markets?.wrapped ?? null, mu = src.markets?.unwrap ?? null;
  const sous = (token: string | undefined) => src.wrappers.find((x) => (x.chainId ?? CHAIN_ID) === CHAIN_ID && token && x.underlying.toLowerCase() === token.toLowerCase())?.underlyingSymbol;
  const node = (ledger: string, holder: string, symbol: string) => src.node.find((r) => r.ledger === ledger && r.holder === holder && r.symbol === symbol);
  const fxp = node(I, 'fxp', 'CBDC-EUR')?.address; // the node's on-chain FX provider, the FX dealer of case 1A on the International ledger
  const specs: Record<string, () => [string, number, string, string, string | undefined, string, string | undefined][]> = {
    'payment-1a': () => [
      [I, 560048, 'fr', 'French FI', node(I, 'ofi', 'wDT-EUR')?.address, 'wDT-EUR', node(I, 'ofi', 'wDT-EUR')?.token],
      [I, 560048, 'fr', 'French FI', node(I, 'ofi', 'wCBDC-EUR')?.address, 'wCBDC-EUR', node(I, 'ofi', 'wCBDC-EUR')?.token],
      [I, 560048, 'fxd', 'FX dealer', fxp, 'wEUR', node(I, 'fxp', 'CBDC-EUR')?.token],
      [I, 560048, 'fxd', 'FX dealer', fxp, 'wSGD', w('wCBDC-SGD')?.underlying],
      [I, 560048, 'sg', 'Singapore FI', src.parties.SGBK, 'wCBDC-SGD', w('wCBDC-SGD')?.address],
      [I, 560048, 'sg', 'Singapore FI', src.parties.SGBK, 'wDT-SGD', w('wDT-SGD')?.address],
      [E, 6565, 'fr', 'French FI', node(E, 'ofi', 'CBDC-EUR')?.address, 'wEUR', node(E, 'ofi', 'CBDC-EUR')?.token],
      [G, 7020, 'fxd', 'FX dealer', src.sgdRail?.depositor, 'wSGD', src.sgdRail?.token],
    ],
    'payment-1b': () => [
      [I, CHAIN_ID, 'fr', 'French FI', src.parties.FRBK, 'EURX', w('wEURX')?.underlying],
      [I, CHAIN_ID, 'fr', 'French FI', src.parties.FRBK, 'wEURX', w('wEURX')?.address],
      [I, CHAIN_ID, 'fxd', 'FX dealer', src.parties.FXD, 'wEURX', w('wEURX')?.address],
      [I, CHAIN_ID, 'fxd', 'FX dealer', src.parties.FXD, 'SGDX', w('wSGDX')?.underlying],
      [I, CHAIN_ID, 'fxd', 'FX dealer', src.parties.FXD, 'wSGDX', w('wSGDX')?.address],
      [I, CHAIN_ID, 'sg', 'Singapore FI', src.parties.SGBK, 'wSGDX', w('wSGDX')?.address],
    ],
    'repo-2a': () => [
      [I, CHAIN_ID, 'fr', 'French FI', c.FRBK, 't-EUTBL', w('wtEUTBL')?.underlying],
      [I, CHAIN_ID, 'fr', 'French FI', c.FRBK, 'wtEUTBL', w('wtEUTBL')?.address],
      [I, CHAIN_ID, 'fr', 'French FI', c.FRBK, 'wCBDC-SGD', w('wCBDC-SGD')?.address],
      [I, CHAIN_ID, 'sg', 'Singapore FI', c.SGBK, 'wSGD', w('wCBDC-SGD')?.underlying],
      [I, CHAIN_ID, 'sg', 'Singapore FI', c.SGBK, 'wCBDC-SGD', w('wCBDC-SGD')?.address],
      [I, CHAIN_ID, 'sg', 'Singapore FI', c.SGBK, 'wtEUTBL', w('wtEUTBL')?.address],
    ],
    'repo-2b': () => [
      [I, CHAIN_ID, 'sg', 'Singapore FI', c.SGBK, 'FUND', w('wFUND')?.underlying],
      [I, CHAIN_ID, 'sg', 'Singapore FI', c.SGBK, 'wFUND', w('wFUND')?.address],
      [I, CHAIN_ID, 'sg', 'Singapore FI', c.SGBK, 'wCBDC-EUR', w('wCBDC-EUR')?.address],
      [I, CHAIN_ID, 'fr', 'French FI', c.FRBK, 'wCBDC-EUR', w('wCBDC-EUR')?.address],
      [I, CHAIN_ID, 'fr', 'French FI', c.FRBK, 'wFUND', w('wFUND')?.address],
      [I, CHAIN_ID, 'lq', 'Authorised FI', c.LQFI, 'wEUR', w('wCBDC-EUR')?.underlying],
      [I, CHAIN_ID, 'lq', 'Authorised FI', c.LQFI, 'wCBDC-EUR', w('wCBDC-EUR')?.address],
      [I, CHAIN_ID, 'lq', 'Authorised FI', c.LQFI, 'wFUND', w('wFUND')?.address],
    ],
    'repo-2c': () => [
      [I, CHAIN_ID, 'sg', 'Singapore FI', r.SGBK, 'FUND', w('wFUND')?.underlying],
      [I, CHAIN_ID, 'sg', 'Singapore FI', r.SGBK, 'wFUND', w('wFUND')?.address],
      [I, CHAIN_ID, 'fr', 'French FI', r.FRBK, 'wFUND', w('wFUND')?.address],
      [I, CHAIN_ID, 'lq', 'Authorised FI', r.LQFI, 'wFUND', w('wFUND')?.address],
      [E, C2, 'fr', 'French FI', r.FRBK, 'wtEUR-CB', w('wtEUR-CB', C2)?.address],
      [E, C2, 'fr', 'French FI', r.FRBK, 'wtEUR-TD', w('wtEUR-TD', C2)?.address],
      [E, C2, 'sg', 'Singapore FI', r.SGBK, 'wtEUR-CB', w('wtEUR-CB', C2)?.address],
      [E, C2, 'sg', 'Singapore FI', r.SGBK, 'wtEUR-TD', w('wtEUR-TD', C2)?.address],
      [E, C2, 'lq', 'Authorised FI', r.LQFI, w('wtEUR-CB', C2)?.underlyingSymbol ?? 'tEUR-CB', w('wtEUR-CB', C2)?.underlying],
      [E, C2, 'lq', 'Authorised FI', r.LQFI, 'wtEUR-CB', w('wtEUR-CB', C2)?.address],
      [E, C2, 'lq', 'Authorised FI', r.LQFI, w('wtEUR-TD', C2)?.underlyingSymbol ?? 'tEUR-TD', w('wtEUR-TD', C2)?.underlying],
      [E, C2, 'lq', 'Authorised FI', r.LQFI, 'wtEUR-TD', w('wtEUR-TD', C2)?.address],
    ],
    'repo-2d': () => [
      [I, CHAIN_ID, 'sg', 'Singapore FI', r.SGBK, 'FUND', w('wFUND')?.underlying],
      [I, CHAIN_ID, 'sg', 'Singapore FI', r.SGBK, 'wFUND', w('wFUND')?.address],
      [I, CHAIN_ID, 'sg', 'Singapore FI', r.SGBK, 'wEURX', w('wEURX')?.address],
      [I, CHAIN_ID, 'fr', 'French FI', r.FRBK, 'wEURX', w('wEURX')?.address],
      [I, CHAIN_ID, 'lq', 'Authorised FI', r.LQFI, 'EURX', w('wEURX')?.underlying],
      [I, CHAIN_ID, 'lq', 'Authorised FI', r.LQFI, 'wEURX', w('wEURX')?.address],
      [I, CHAIN_ID, 'lq', 'Authorised FI', r.LQFI, 'wFUND', w('wFUND')?.address],
      [I, CHAIN_ID, 'mkt', 'Morpho Blue market', mk?.Morpho, 'wEURX', mk?.loanToken],
      [I, CHAIN_ID, 'mkt', 'Morpho Blue market', mk?.Morpho, 'wFUND', mk?.collateralToken],
      // the unwrap market lists the underlying tokens: the same instance holds them (G-PC-5)
      [I, CHAIN_ID, 'mkt', 'Morpho Blue market', mu?.Morpho, sous(mu?.loanToken) ?? 'EURX', mu && sous(mu.loanToken) ? mu.loanToken : undefined],
      [I, CHAIN_ID, 'mkt', 'Morpho Blue market', mu?.Morpho, sous(mu?.collateralToken) ?? 'FUND', mu && sous(mu.collateralToken) ? mu.collateralToken : undefined],
    ],
  };
  if (map === 'corridor') return corridorRows(src.corridor ?? null);
  const spec = specs[map];
  if (!spec) return null;
  return spec().filter(([, , , , a, , t]) => ok(a) && ok(t))
    .map(([ledger, chainId, holder, role, address, symbol, token]) => ({ ledger, chainId, holder, role, address: address as string, symbol, token: token as string }));
}

/** The corridor's rows, in the order of its diagram (scene-corridor-story.js): the payer and the lock on the EUR side, the
 *  arrival reserve, the three pools (direct, and the two of the USD pivot) and the payee on the SGD side. */
function corridorRows(c: { tracer: Tracer; payer: string | null } | null): BookSpecRow[] {
  if (!c) return [];
  const t = c.tracer, s = t.source.contracts, d = t.destination.contracts, E = EUR_JURISDICTION, G = SGD_JURISDICTION;
  const src = Number(t.source.chainId), dst = Number(t.destination.chainId);
  const payer = c.payer ?? t.parties.addresses.payer;
  const r: [string, number, string, string, string | undefined, string, string | undefined][] = [
    [E, src, 'payer', 'French FI, payer', payer, 'EURX', s.EURX_TokenRep],
    [E, src, 'payer', 'French FI, payer', payer, 'wEURX', s.wEURX_PolicyWrapper],
    [E, src, 'lock', 'LayerZero adapter, lock', s.SRC_ADAPTER_FX, 'EURX', s.EURX_TokenRep],
    [G, dst, 'reserve', 'Arrival adapter, reserve', d.RECV_ADAPTER_EUR, 'EURX', d.EURX_reception_TokenRep],
    [G, dst, 'pool', 'EURX/SGDX pool', d.pool_EURX_SGDX, 'EURX', d.EURX_reception_TokenRep],
    [G, dst, 'pool', 'EURX/SGDX pool', d.pool_EURX_SGDX, 'SGDX', d.SGDX_delivery_TokenRep],
    [G, dst, 'pool-eu', 'EURX/USDX pool', d.pool_EURX_USDX_fee100, 'EURX', d.EURX_reception_TokenRep],
    [G, dst, 'pool-eu', 'EURX/USDX pool', d.pool_EURX_USDX_fee100, 'USDX', d.USDX_pivot_TokenRep],
    [G, dst, 'pool-us', 'USDX/SGDX pool', d.pool_SGDX_USDX_fee100, 'USDX', d.USDX_pivot_TokenRep],
    [G, dst, 'pool-us', 'USDX/SGDX pool', d.pool_SGDX_USDX_fee100, 'SGDX', d.SGDX_delivery_TokenRep],
    [G, dst, 'payee', 'Singapore FI, payee', t.parties.addresses.beneficiary, 'wSGDX', d.wSGDX_delivery_PolicyWrapper],
    [G, dst, 'payee', 'Singapore FI, payee', t.parties.addresses.beneficiary, 'SGDX', d.SGDX_delivery_TokenRep],
  ];
  return r.filter(([, , , , a, , tk]) => ok(a) && ok(tk)).map(([ledger, chainId, holder, role, address, symbol, token]) => ({ ledger, chainId, holder, role, address: address as string, symbol, token: token as string }));
}

// ---------- the sources, read at the time of the call ----------
const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'];
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
// the SGD testnet answers its explorer's JSON-RPC when the service has no PC_RPC_7020 (CORS open, measured 2026-11-12)
// and the corridor's two public testnets, through the gateways the map reads from the browser (measured 2026-11-06), when the
// service has no PC_RPC_<id> for them
const PUBLIC_RPC: Record<number, string> = { 7020: 'https://explorer.sgd.cbdc-testnet.com/api/eth-rpc', 11155111: 'https://sepolia.gateway.tenderly.co', 421614: 'https://arbitrum-sepolia-rpc.publicnode.com' };
// One call per request: the Sepolia gateway answers 429 to a batch of six eth_call (measured 2026-11-13 09:40 UTC) and
// ethers then retried for 225 s, which hung the corridor's book; the same calls sent one by one answer at once.
export function publicProvider(url: string, chainId: number): JsonRpcProvider {
  return new JsonRpcProvider(url, chainId, { staticNetwork: true, batchMaxCount: 1 });
}
const publics = new Map<number, JsonRpcProvider>();
function provider(chainId: number): JsonRpcProvider {
  try { return providerDe(chainId); } catch {
    const url = PUBLIC_RPC[chainId];
    if (!url) throw new Error(`no RPC for chain ${chainId}`);
    if (!publics.has(chainId)) publics.set(chainId, publicProvider(url, chainId));
    return publics.get(chainId)!;
  }
}
// the root layout since the cutover: the tracer the deploy ships (a toolkit/ copy left on a host is stale)
const TRACER = join(RACINE, 'test-layerzero', 'deployments-leg', 'fx-corridor.json');
/** The corridor's tracer and the payer the host's runner uses: PC_PAYER_KEY names the variable of another key, and only the
 *  ADDRESS that key derives leaves this function, never the key. The tracker is read only when it is a regular file
 *  (readRegularFileOrNull): a FIFO or a directory at its path is null at once, nothing read from it, like a missing,
 *  unreadable or malformed tracker. */
export function corridorSource(): BookSources['corridor'] {
  const text = readRegularFileOrNull(process.env.PC_FX_TRACKER || TRACER);
  if (text === null) return null;
  let tracer: Tracer;
  try { tracer = JSON.parse(text) as Tracer; } catch { return null; }
  let payer: string | null = null;
  const name = process.env.PC_PAYER_KEY;
  if (name) { try { const k = (process.env[name] ?? '').trim(); payer = new Wallet(k.startsWith('0x') ? k : `0x${k}`).address; } catch { payer = null; } }
  return { tracer, payer };
}
let wrappersLus: { at: number; list: BookSources['wrappers'] } | null = null;
async function sources(): Promise<BookSources> {
  const p = Object.fromEntries(parties().map((x) => [x.code, x.wallet])) as BookSources['parties'];
  if (!wrappersLus || Date.now() - wrappersLus.at > 10 * 60_000) {
    const list: BookSources['wrappers'] = [];
    for (const ch of [...new Set([CHAIN_ID, CHAINE_CASH_2C])]) {
      for (const d of wrappers(ch)) { try { const r = await lireWrapper(d.PolicyWrapper, ch); list.push({ symbol: r.symbol, address: r.address, underlying: r.underlying, underlyingSymbol: r.underlyingSymbol, ...(ch !== CHAIN_ID ? { chainId: ch } : {}) }); } catch { /* left out */ } }
    }
    wrappersLus = { at: Date.now(), list };
  }
  let node: BookSources['node'] = [];
  try {
    const r = await fetch(`${NOEUD}/api/demo/book?map=uc2a`, { signal: AbortSignal.timeout(15_000) });
    if (r.ok) node = (((await r.json()) as { rows?: BookSources['node'] }).rows ?? []);
  } catch { node = []; }
  // the SGD rail: the token and the depositor of the last SGD bridge deposit the service recorded, read in its receipt
  let sgdRail: BookSources['sgdRail'] = null;
  const leg = transferts.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).flatMap((t) => t.legs).find((l) => l.phase === 'bridge-sgd' && l.chainId === 7020);
  if (leg) {
    try {
      const rc = await provider(7020).getTransactionReceipt(leg.tx);
      const lg = rc?.logs.find((x) => x.topics[0] === TRANSFER_TOPIC && x.topics.length === 3);
      if (lg) sgdRail = { token: lg.address, depositor: `0x${lg.topics[1].slice(-40)}` };
    } catch { sgdRail = null; }
  }
  const repoParties = jeuRepoPose() ? Object.fromEntries(parties('repo').filter((x) => x.code !== 'FXD').map((x) => [x.code, x.wallet])) as BookSources['repoParties'] : null;
  const m = (x: ReturnType<typeof marche>): BookMarket | null => (x ? { Morpho: x.Morpho, loanToken: x.loanToken, collateralToken: x.collateralToken } : null);
  return { parties: p, repoParties, wrappers: wrappersLus.list, node, sgdRail, corridor: corridorSource(), markets: { wrapped: m(marche()), unwrap: m(marcheDeballe()) } };
}

export const routeur = Router();
routeur.get('/api/demo/book', async (req, res) => {
  const map = String(req.query.map ?? '');
  try {
    const rows = bookRows(map, await sources());
    if (!rows) { res.status(404).json({ error: `unknown map ${map}` }); return; }
    const out: BookRow[] = await Promise.all(rows.map(async (r) => {
      try {
        const c = new Contract(r.token, ERC20, provider(r.chainId));
        const [raw, dec] = await Promise.all([c.balanceOf(r.address) as Promise<bigint>, c.decimals() as Promise<bigint>]);
        const d = Number(dec);
        return { ...r, decimals: d, raw: raw.toString(), amount: Number(raw) / 10 ** d };
      } catch { return { ...r, decimals: null, raw: null, amount: null }; }
    }));
    res.set('cache-control', 'no-store').json({ map, at: new Date().toISOString(), rows: out });
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});
