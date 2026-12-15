#!/usr/bin/env node
// Calibrate the TWO pools of route 1 (USD pivot) of the FX corridor: EURX/USDX and SGDX/USDX, at the 0.01 % step,
// like `calibrate.mjs` does for EURX/SGDX: FRESH pools initialised directly at the reference price,
// CONCENTRATED liquidity +/- 100 bps placed by the usual LPs (LP1, LP2).
//
// REFERENCE price (the August 2026 reference rate table, the same as the direct pool):
//   EUR->USD 1.1600672375 ; USD->SGD 1.2671290000 (so EUR->SGD 1.4699548386 through the pivot, identical to the
//   direct pool's reference: only the fees and the depth separate the two routes).
//
//   --dry (DEFAULT) : reads, checks the guard and prints the plan, writes nothing.
//   --execute      : broadcasts (demo testnet). Simulate first = run without --execute.
//   LP keys (LP1_PRIVATE_KEY, LP2_PRIVATE_KEY) : read from the environment, sourced by NAME, never printed.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet, Contract, formatUnits, formatEther, parseEther } from 'ethers';
import { ensurePairInBaseTokens, ensurePoolInBaseTokens } from './pool-base-guard.mjs';
import { providerFor, callTx, sendTx } from './txutil.mjs';
import { keyFrom } from './private-key.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const toolkit = join(here, '..', '..');
const EXECUTE = process.argv.includes('--execute');
const tracePath = join(toolkit, 'test-layerzero', 'deployments-leg', 'fx-corridor.json');
const tr = JSON.parse(readFileSync(tracePath, 'utf8'));
const dst = tr.destination;

const RPC = process.env.ARBITRUM_SEPOLIA_RPC_URL;
// Every key through keyFrom (private-key.mjs), before any provider call: a malformed value is refused naming the
// variable, and never reaches a Wallet whose error would echo it. The LP keys sign only with --execute: read then.
const DEPLOYER_KEY = keyFrom('DEPLOYER_PRIVATE_KEY', process.env);
const LP_KEYS = EXECUTE
  ? [{ label: 'LP1', key: keyFrom('LP1_PRIVATE_KEY', process.env) }, { label: 'LP2', key: keyFrom('LP2_PRIVATE_KEY', process.env) }]
  : [];

const EURX = dst.contracts.EURX_reception_TokenRep;
const SGDX = dst.contracts.SGDX_delivery_TokenRep;
const USDX = dst.contracts.USDX_pivot_TokenRep;
if (!USDX) { console.error('Fatal: USDX_pivot_TokenRep absent from the tracker (deploy USDX first).'); process.exit(1); }
const NPM = dst.uniswapV3Canonical.NonfungiblePositionManager;
const FACTORY = dst.uniswapV3Canonical.UniswapV3Factory;
const FEE = 100, TICK_SPACING = 1, BAND_BPS = 100;
const EUR_USD = 1.1600672375, USD_SGD = 1.2671290000;
const AMT = 50_000n * 10n ** 18n;

const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function mint(address,uint256)'];
const NPM_ABI = [
  'function createAndInitializePoolIfNecessary(address,address,uint24,uint160) payable returns (address)',
  'function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
];
const POOL_ABI = ['function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)', 'function liquidity() view returns (uint128)'];
const FACTORY_ABI = ['function getPool(address,address,uint24) view returns (address)'];
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sqrtBig = (x) => { if (x < 2n) return x; let z = x, y = (x + 1n) / 2n; while (y < z) { z = y; y = (x / y + y) / 2n; } return z; };

const provider = providerFor('arbitrum');   // fallback list ; sends by txutil (a delay that fails, never a pending wait)
const deployer = new Wallet(DEPLOYER_KEY, provider);

/** A pair (base, quote) with `price` = quote per base. Returns ordered token0/token1 and the pool price (token1/token0). */
function plan(name, base, quote, price) {
  const baseIs0 = base.toLowerCase() < quote.toLowerCase();
  const token0 = baseIs0 ? base : quote, token1 = baseIs0 ? quote : base;
  const poolPrice = baseIs0 ? price : 1 / price;
  const priceX192 = BigInt(Math.round(poolPrice * 1e12)) * (2n ** 192n) / (10n ** 12n);
  const midTick = Math.round(Math.log(poolPrice) / Math.log(1.0001));
  return { name, token0, token1, poolPrice, sqrtPriceX96: sqrtBig(priceX192), tickLower: midTick - BAND_BPS, tickUpper: midTick + BAND_BPS, midTick };
}
const PAIRS = [plan('EURX/USDX', EURX, USDX, EUR_USD), plan('SGDX/USDX', USDX, SGDX, USD_SGD)];
// NB : SGDX/USDX = USDX/SGDX ; `plan(base=USDX, quote=SGDX, USD_SGD)` gives the price in SGDX per USDX.

async function main() {
  log(`== calibrate-pivot ${EXECUTE ? '(--execute, BROADCAST)' : '(--dry, read-only)'} ==`);
  const wraps = [dst.contracts.wEURX_reception_PolicyWrapper, dst.contracts.wSGDX_delivery_PolicyWrapper];
  // guard : none of the three addresses is a wrap, before any action.
  for (const p of PAIRS) await ensurePairInBaseTokens({ provider, tokenA: p.token0, tokenB: p.token1, knownWraps: wraps });
  log('guard base tokens : OK (EURX, SGDX, USDX)');
  const factory = new Contract(FACTORY, FACTORY_ABI, provider);
  for (const p of PAIRS) {
    p.existing = await factory.getPool(p.token0, p.token1, FEE);
    log(`${p.name}: token0=${p.token0} token1=${p.token1} pool price=${p.poolPrice.toFixed(10)} band [${p.tickLower}, ${p.tickUpper}] existing pool=${p.existing}`);
    if (p.existing !== '0x0000000000000000000000000000000000000000') await ensurePoolInBaseTokens({ provider, pool: p.existing, knownWraps: wraps });
  }
  if (!EXECUTE) { log('--dry : nothing written. Run again with --execute to create the pools and place the liquidity.'); return; }

  const npmD = new Contract(NPM, NPM_ABI, deployer);
  const out = {};
  for (const p of PAIRS) {
    await callTx(deployer, 'arbitrum', npmD, 'createAndInitializePoolIfNecessary', [p.token0, p.token1, FEE, p.sqrtPriceX96], { gasLimit: 5_000_000n });
    p.pool = await factory.getPool(p.token0, p.token1, FEE);
    // a prior pool already initialised at another price is not re-priced silently : we say so.
    const s0 = await new Contract(p.pool, POOL_ABI, provider).slot0();
    log(`${p.name} pool ${p.pool} initial tick ${s0[1]} (targeted mid ${p.midTick})`);
    out[p.name] = p.pool;
  }
  for (const lp of LP_KEYS) {
    const w = new Wallet(lp.key, provider);
    const eth = await provider.getBalance(w.address);
    if (eth < parseEther('0.01')) { await sendTx(deployer, 'arbitrum', { to: w.address, value: parseEther('0.02') }, { label: 'gas funding', gasLimit: 100_000n }); log(`${lp.label} funded in gas`); }
    for (const tkn of [EURX, SGDX, USDX]) await callTx(deployer, 'arbitrum', new Contract(tkn, ERC20, deployer), 'mint', [w.address, AMT * 2n]);
    for (const p of PAIRS) {
      await callTx(w, 'arbitrum', new Contract(p.token0, ERC20, w), 'approve', [NPM, AMT]);
      await callTx(w, 'arbitrum', new Contract(p.token1, ERC20, w), 'approve', [NPM, AMT]);
      const rc = await callTx(w, 'arbitrum', new Contract(NPM, NPM_ABI, w), 'mint', [{
        token0: p.token0, token1: p.token1, fee: FEE, tickLower: p.tickLower, tickUpper: p.tickUpper,
        amount0Desired: AMT, amount1Desired: AMT, amount0Min: 0n, amount1Min: 0n, recipient: w.address,
        deadline: Math.floor(Date.now() / 1000) + 600,
      }], { gasLimit: 1_000_000n });
      log(`${lp.label} position ${p.name} (tx ${rc.hash})`);
    }
  }
  for (const p of PAIRS) log(`${p.name} liquidity = ${await new Contract(p.pool, POOL_ABI, provider).liquidity()}`);
  console.log('\nPOOLS_PIVOT=' + JSON.stringify(out));
}
main().catch((e) => { console.error('Fatal:', e); process.exit(1); });
