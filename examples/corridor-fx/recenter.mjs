#!/usr/bin/env node
// Recenter the corridor's three pools on the ECB euro reference rate of the day (owner, 2026-11-11: « Check
// the EUR/SGD rates », then « Recenter on ECB »): the direct EURX/SGDX pool and the two pools of the USD pivot (EURX/USDX,
// USDX/SGDX), all at the 0.01 % tier on Arbitrum Sepolia. Until then they sat on the snapshot of a reference rate
// table (EUR/SGD 1.4699548386, August 2026 levels), about 2.5 % above the ECB rate of 10 November 2026 (1.4335).
//
// calibrate.mjs and calibrate-pivot.mjs CREATE a pool at a price; a pool exists once per pair and tier, so these three are
// moved in place, by the usual LPs (LP1, LP2), never by the deployer:
//   1. each LP position of the pool is withdrawn but for a dust (a millionth): the router refuses a swap that crosses no
//      liquidity at all (« swaps entirely within 0-liquidity regions are not supported »), so the dust carries the move;
//   2. LP1 swaps at most SWAP_CAP of the token the move sells, with the target price as the swap's price limit: the price
//      crosses the dust and the empty ticks and stops at the target;
//   3. the dust is withdrawn, then each LP lays again what it collected, concentrated +/- BAND_BPS around the new mid
//      (the band of the calibration of 2026-10-14).
// A pool where other liquidity is in range is refused (its owner would trade against the move). --dry (default) reads and
// prints the plan, writes nothing; --execute broadcasts (demo testnet: simulate first). The last line,
// RECENTER_RESULT={json}, carries the rates, the ticks and the transactions for the tracer (fx-corridor.json reference_fx).
//
//   node examples/corridor-fx/recenter.mjs --ecb                                   rates read from the ECB's daily file
//   node examples/corridor-fx/recenter.mjs --eur-usd 1.1214 --eur-sgd 1.4335 --date 2026-11-10 [--execute]
//
// Keys by NAME, never printed: LP1_PRIVATE_KEY, LP2_PRIVATE_KEY, and DEPLOYER_PRIVATE_KEY only to give an LP gas. Read from
// the environment, else from PC_ENV_DIR/.env(.local) (default: the repository root), else from the file PC_LP_ENV_FILE
// names, when it is set.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet, Contract, formatUnits, parseEther, parseUnits } from 'ethers';
import { ensurePoolInBaseTokens } from './pool-base-guard.mjs';
import { providerFor, callTx, sendTx } from './txutil.mjs';
import { keyFrom } from './private-key.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const toolkit = join(here, '..', '..');
const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const arg = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const EXECUTE = flag('--execute');
const FEE = 100, BAND_BPS = 100, DUST = 1_000_000n;
const SWAP_CAP = parseUnits('25', 18); // the most a move may spend: a dust crossing costs far less
const MAX128 = (1n << 128n) - 1n;
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

// ---------- keys by name ----------
const WANTED = ['LP1_PRIVATE_KEY', 'LP2_PRIVATE_KEY', 'DEPLOYER_PRIVATE_KEY', 'ARBITRUM_SEPOLIA_RPC_URL'];
function loadByName() {
  const dir = process.env.PC_ENV_DIR || toolkit;
  const files = [join(dir, '.env'), join(dir, '.env.local'), process.env.PC_LP_ENV_FILE].filter(Boolean);
  for (const f of files) {
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    for (const l of text.split('\n')) {
      const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && WANTED.includes(m[1]) && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
}
// Every key through keyFrom (private-key.mjs): a malformed value is refused naming the variable, never shown.
const key = (n) => keyFrom(n, process.env);

// ---------- the rates ----------
/** The ECB euro reference rates of the last business day: { date, eurUsd, eurSgd }. */
async function ecbDaily() {
  const r = await fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', { headers: { 'user-agent': 'pc-recenter (research@aiko-academy.eu)' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`ECB daily file: HTTP ${r.status}`);
  const x = await r.text();
  const date = (x.match(/time=["'](\d{4}-\d\d-\d\d)["']/) || [])[1];
  const rate = (c) => Number((x.match(new RegExp(`currency=["']${c}["'] rate=["']([0-9.]+)["']`)) || [])[1]);
  const out = { date, eurUsd: rate('USD'), eurSgd: rate('SGD') };
  if (!out.date || !(out.eurUsd > 0) || !(out.eurSgd > 0)) throw new Error('ECB daily file: date, USD or SGD not found');
  return out;
}
/** The rates to recenter on, from the arguments or the ECB, checked against a sane window. */
export async function ratesFrom(args, fetchEcb = ecbDaily) {
  const r = args.ecb ? await fetchEcb() : { date: args.date, eurUsd: Number(args.eurUsd), eurSgd: Number(args.eurSgd) };
  if (!/^\d{4}-\d\d-\d\d$/.test(String(r.date)) || !(r.eurUsd > 0.8 && r.eurUsd < 1.6) || !(r.eurSgd > 1.1 && r.eurSgd < 2.0)) {
    throw new Error(`rates out of a sane window or undated: ${JSON.stringify(r)} (give --ecb, or --eur-usd, --eur-sgd and --date)`);
  }
  return { ...r, usdSgd: r.eurSgd / r.eurUsd, source: `ECB euro foreign exchange reference rates of ${r.date} (eurofxref-daily.xml)` };
}

// ---------- the pool math ----------
const sqrtBig = (x) => { if (x < 2n) return x; let z = x, y = (x + 1n) / 2n; while (y < z) { z = y; y = (x / y + y) / 2n; } return z; };
/** A pair (base, quote) with `price` = quote per base, as the pool sees it: token0/token1 ordered, its price token1 per
 *  token0, the target tick and sqrtPriceX96, the new band. The three tokens have 18 decimals (read and checked at run). */
export function target(name, base, quote, price) {
  const baseIs0 = base.toLowerCase() < quote.toLowerCase();
  const token0 = baseIs0 ? base : quote, token1 = baseIs0 ? quote : base;
  const poolPrice = baseIs0 ? price : 1 / price;
  const sqrtPriceX96 = sqrtBig(BigInt(Math.round(poolPrice * 1e12)) * (2n ** 192n) / (10n ** 12n));
  const tick = Math.round(Math.log(poolPrice) / Math.log(1.0001));
  return { name, base, quote, price, token0, token1, poolPrice, sqrtPriceX96, tick, tickLower: tick - BAND_BPS, tickUpper: tick + BAND_BPS };
}
/** The pool's price, quote per base, from its sqrtPriceX96. */
export function priceOf(t, sqrtPriceX96) {
  const p = (Number(sqrtPriceX96) / 2 ** 96) ** 2;
  return t.base.toLowerCase() === t.token0.toLowerCase() ? p : 1 / p;
}
/** The move: sell token0 when the pool's price (token1 per token0) must fall. */
export const zeroForOne = (currentTick, targetTick) => targetTick < currentTick;

// ---------- the chain ----------
const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function decimals() view returns (uint8)'];
const NPM_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function tokenOfOwnerByIndex(address,uint256) view returns (uint256)',
  'function positions(uint256) view returns (uint96 nonce,address operator,address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint128 liquidity,uint256,uint256,uint128 tokensOwed0,uint128 tokensOwed1)',
  'function decreaseLiquidity((uint256 tokenId,uint128 liquidity,uint256 amount0Min,uint256 amount1Min,uint256 deadline)) payable returns (uint256,uint256)',
  'function collect((uint256 tokenId,address recipient,uint128 amount0Max,uint128 amount1Max)) payable returns (uint256,uint256)',
  'function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
];
const ROUTER_ABI = ['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)'];
const POOL_ABI = ['function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)', 'function liquidity() view returns (uint128)'];
const FACTORY_ABI = ['function getPool(address,address,uint24) view returns (address)'];
const QUOTER_ABI = ['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)'];

async function main() {
  loadByName();
  // The keys are checked up front, before any network call: LP1's and LP2's always, the deployer's when it is set and
  // non-empty (absent or empty, a dry run goes on without it, and it is read where an LP needs gas).
  for (const n of ['LP1_PRIVATE_KEY', 'LP2_PRIVATE_KEY']) key(n);
  if (process.env.DEPLOYER_PRIVATE_KEY) key('DEPLOYER_PRIVATE_KEY');
  const rates = await ratesFrom({ ecb: flag('--ecb'), eurUsd: arg('--eur-usd'), eurSgd: arg('--eur-sgd'), date: arg('--date') });
  log(`== recenter ${EXECUTE ? '(--execute, BROADCAST)' : '(--dry, read only)'} on ${rates.source}: EUR/USD ${rates.eurUsd}, EUR/SGD ${rates.eurSgd}, USD/SGD ${rates.usdSgd.toFixed(6)} ==`);
  const tr = JSON.parse(readFileSync(join(toolkit, 'test-layerzero', 'deployments-leg', 'fx-corridor.json'), 'utf8'));
  const d = tr.destination.contracts, u = tr.destination.uniswapV3Canonical;
  const EURX = d.EURX_reception_TokenRep, SGDX = d.SGDX_delivery_TokenRep, USDX = d.USDX_pivot_TokenRep;
  const NAMES = { [EURX.toLowerCase()]: 'EURX', [SGDX.toLowerCase()]: 'SGDX', [USDX.toLowerCase()]: 'USDX' };
  const provider = providerFor('arbitrum');
  for (const t of [EURX, SGDX, USDX]) { const dec = Number(await new Contract(t, ERC20, provider).decimals()); if (dec !== 18) throw new Error(`token ${t} has ${dec} decimals, the math assumes 18`); }
  const lps = [{ label: 'LP1', w: new Wallet(key('LP1_PRIVATE_KEY'), provider) }, { label: 'LP2', w: new Wallet(key('LP2_PRIVATE_KEY'), provider) }];
  const factory = new Contract(u.UniswapV3Factory, FACTORY_ABI, provider);
  const npmRead = new Contract(u.NonfungiblePositionManager, NPM_ABI, provider);
  const quoter = new Contract(u.QuoterV2, QUOTER_ABI, provider);
  const wraps = [d.wEURX_reception_PolicyWrapper, d.wSGDX_delivery_PolicyWrapper];
  const pools = [target('EURX/SGDX', EURX, SGDX, rates.eurSgd), target('EURX/USDX', EURX, USDX, rates.eurUsd), target('USDX/SGDX', USDX, SGDX, rates.usdSgd)];

  const quotes = async () => {
    const a = parseUnits('1000', 18);
    const q = async (i, o, x) => (await quoter.quoteExactInputSingle.staticCall([i, o, x, FEE, 0]))[0];
    const direct = await q(EURX, SGDX, a), usd = await q(EURX, USDX, a), pivot = await q(USDX, SGDX, usd);
    return { direct_1000_EURX: formatUnits(direct, 18), pivot_1000_EURX: formatUnits(pivot, 18) };
  };
  const before = await quotes();
  log(`1,000 EURX now: ${Number(before.direct_1000_EURX).toFixed(2)} SGDX direct, ${Number(before.pivot_1000_EURX).toFixed(2)} SGDX through the pivot; at the ECB rate: ${(1000 * rates.eurSgd).toFixed(2)}`);

  // the plan: each pool, its LP positions, what else is in range
  for (const p of pools) {
    p.pool = await factory.getPool(p.token0, p.token1, FEE);
    if (/^0x0+$/.test(p.pool)) throw new Error(`${p.name}: no pool at the 0.01 % tier`);
    await ensurePoolInBaseTokens({ provider, pool: p.pool, knownWraps: wraps });
    const pc = new Contract(p.pool, POOL_ABI, provider);
    const [s0, L] = await Promise.all([pc.slot0(), pc.liquidity()]);
    p.tickNow = Number(s0.tick); p.priceNow = priceOf(p, s0.sqrtPriceX96); p.liquidityNow = L;
    p.positions = [];
    for (const lp of lps) {
      const n = Number(await npmRead.balanceOf(lp.w.address));
      for (let i = 0; i < n; i++) {
        const id = await npmRead.tokenOfOwnerByIndex(lp.w.address, i);
        const pos = await npmRead.positions(id);
        if (pos.liquidity > 0n && pos.fee === BigInt(FEE) && pos.token0.toLowerCase() === p.token0.toLowerCase() && pos.token1.toLowerCase() === p.token1.toLowerCase()) {
          p.positions.push({ lp, id, tickLower: Number(pos.tickLower), tickUpper: Number(pos.tickUpper), liquidity: pos.liquidity });
        }
      }
    }
    const inRange = p.positions.filter((x) => x.tickLower <= p.tickNow && p.tickNow < x.tickUpper).reduce((s, x) => s + x.liquidity, 0n);
    p.other = L - inRange;
    p.gapBps = (p.priceNow / p.price - 1) * 1e4;
    log(`${p.name} ${p.pool}: now ${p.priceNow.toFixed(6)} (tick ${p.tickNow}), target ${p.price.toFixed(6)} (tick ${p.tick}), ${p.gapBps >= 0 ? '+' : ''}${p.gapBps.toFixed(1)} bps; ` +
      `${p.positions.length} LP positions (${p.positions.map((x) => `${x.lp.label} #${x.id} [${x.tickLower}, ${x.tickUpper}]`).join(', ')}); other liquidity in range ${p.other}; ` +
      `move: sell ${NAMES[(zeroForOne(p.tickNow, p.tick) ? p.token0 : p.token1).toLowerCase()]}; new band [${p.tickLower}, ${p.tickUpper}]`);
    if (p.other !== 0n) throw new Error(`${p.name}: liquidity in range that is not LP1's or LP2's (${p.other}); nothing done`);
    if (!p.positions.length) throw new Error(`${p.name}: no LP1 or LP2 position to move`);
  }
  for (const lp of lps) {
    const eth = await provider.getBalance(lp.w.address);
    lp.needsGas = eth < parseEther('0.005');
    log(`${lp.label} ${lp.w.address}: ${formatUnits(eth, 18)} ETH${lp.needsGas ? ' (to be topped up by the deployer)' : ''}`);
  }
  if (!EXECUTE) { log('--dry: nothing written. Run again with --execute to move the three pools.'); return; }

  // the broadcast
  const txs = [];
  const send = async (w, contract, method, args, label, gasLimit = 1_000_000n) => { const rc = await callTx(w, 'arbitrum', contract, method, args, { gasLimit }); txs.push({ label, hash: rc.hash }); log(`${label}: ${rc.hash}`); return rc; };
  for (const lp of lps.filter((x) => x.needsGas)) {
    const dep = new Wallet(key('DEPLOYER_PRIVATE_KEY'), provider);
    const rc = await sendTx(dep, 'arbitrum', { to: lp.w.address, value: parseEther('0.02') }, { label: `gas for ${lp.label}`, gasLimit: 100_000n });
    txs.push({ label: `gas for ${lp.label}`, hash: rc.hash });
  }
  const deadline = () => Math.floor(Date.now() / 1000) + 900;
  const bal = async (t, a) => new Contract(t, ERC20, provider).balanceOf(a);
  for (const p of pools) {
    const npm = (w) => new Contract(u.NonfungiblePositionManager, NPM_ABI, w);
    const held = new Map(); // LP label -> [token0, token1] before the withdrawal
    for (const lp of lps) held.set(lp.label, [await bal(p.token0, lp.w.address), await bal(p.token1, lp.w.address)]);
    // 1. all but a dust
    for (const x of p.positions) {
      const dust = x.liquidity / DUST > 0n ? x.liquidity / DUST : 1n;
      x.dust = dust;
      await send(x.lp.w, npm(x.lp.w), 'decreaseLiquidity', [{ tokenId: x.id, liquidity: x.liquidity - dust, amount0Min: 0n, amount1Min: 0n, deadline: deadline() }], `${p.name} ${x.lp.label} #${x.id} withdraw`);
      await send(x.lp.w, npm(x.lp.w), 'collect', [{ tokenId: x.id, recipient: x.lp.w.address, amount0Max: MAX128, amount1Max: MAX128 }], `${p.name} ${x.lp.label} #${x.id} collect`);
    }
    // 2. the move, by LP1, to the target price at most
    const pc = new Contract(p.pool, POOL_ABI, provider);
    const tickNow = Number((await pc.slot0()).tick);
    if (Math.abs(tickNow - p.tick) > 1) {
      const z = zeroForOne(tickNow, p.tick), tokenIn = z ? p.token0 : p.token1, tokenOut = z ? p.token1 : p.token0, mover = lps[0].w;
      await send(mover, new Contract(tokenIn, ERC20, mover), 'approve', [u.SwapRouter02, SWAP_CAP], `${p.name} approve the move`, 200_000n);
      await send(mover, new Contract(u.SwapRouter02, ROUTER_ABI, mover), 'exactInputSingle', [{ tokenIn, tokenOut, fee: FEE, recipient: mover.address, amountIn: SWAP_CAP, amountOutMinimum: 0n, sqrtPriceLimitX96: p.sqrtPriceX96 }], `${p.name} move`, 3_000_000n);
    }
    const after = Number((await pc.slot0()).tick);
    if (Math.abs(after - p.tick) > 1) throw new Error(`${p.name}: the move stopped at tick ${after}, target ${p.tick}; positions withdrawn, nothing laid again`);
    // 3. the dust out, then everything collected laid again around the new mid
    for (const x of p.positions) {
      await send(x.lp.w, npm(x.lp.w), 'decreaseLiquidity', [{ tokenId: x.id, liquidity: x.dust, amount0Min: 0n, amount1Min: 0n, deadline: deadline() }], `${p.name} ${x.lp.label} #${x.id} withdraw the dust`);
      await send(x.lp.w, npm(x.lp.w), 'collect', [{ tokenId: x.id, recipient: x.lp.w.address, amount0Max: MAX128, amount1Max: MAX128 }], `${p.name} ${x.lp.label} #${x.id} collect the dust`);
    }
    for (const lp of lps) {
      if (!p.positions.some((x) => x.lp === lp)) continue;
      const [h0, h1] = held.get(lp.label);
      const a0 = (await bal(p.token0, lp.w.address)) - h0, a1 = (await bal(p.token1, lp.w.address)) - h1;
      const want0 = a0 > 0n ? a0 : 0n, want1 = a1 > 0n ? a1 : 0n;
      await send(lp.w, new Contract(p.token0, ERC20, lp.w), 'approve', [u.NonfungiblePositionManager, want0], `${p.name} ${lp.label} approve token0`, 200_000n);
      await send(lp.w, new Contract(p.token1, ERC20, lp.w), 'approve', [u.NonfungiblePositionManager, want1], `${p.name} ${lp.label} approve token1`, 200_000n);
      await send(lp.w, npm(lp.w), 'mint', [{ token0: p.token0, token1: p.token1, fee: FEE, tickLower: p.tickLower, tickUpper: p.tickUpper,
        amount0Desired: want0, amount1Desired: want1, amount0Min: 0n, amount1Min: 0n, recipient: lp.w.address, deadline: deadline() }], `${p.name} ${lp.label} lay again [${p.tickLower}, ${p.tickUpper}]`);
    }
    const s = await pc.slot0();
    p.result = { pool: p.pool, tick: Number(s.tick), price: priceOf(p, s.sqrtPriceX96), liquidity: String(await pc.liquidity()), band: [p.tickLower, p.tickUpper] };
    log(`${p.name}: now ${p.result.price.toFixed(6)} (tick ${p.result.tick}), liquidity ${p.result.liquidity}`);
  }
  const afterQuotes = await quotes();
  log(`1,000 EURX now: ${Number(afterQuotes.direct_1000_EURX).toFixed(2)} SGDX direct, ${Number(afterQuotes.pivot_1000_EURX).toFixed(2)} through the pivot (ECB ${(1000 * rates.eurSgd).toFixed(2)})`);
  console.log('RECENTER_RESULT=' + JSON.stringify({ at: new Date().toISOString(), rates, before, after: afterQuotes, pools: Object.fromEntries(pools.map((p) => [p.name, p.result])), txs }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(`Fatal: ${e.shortMessage || e.message}`); process.exit(1); });
