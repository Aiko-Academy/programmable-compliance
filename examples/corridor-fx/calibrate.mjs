#!/usr/bin/env node
// Calibrate the FX corridor's EURX/SGDX pool like a real EURC/USDC pool: REFERENCE price, TIGHT
// band, liquidity provided by the USUAL LPs (LP1, LP2), not a deployer self-mint. Mirrors the
// house method (concentrated fee, LP1+LP2), adapted to the
// EURX/SGDX pair on Arbitrum Sepolia (demo TokenRep at 18 decimals).
//
// DETERMINISTIC approach: we create a FRESH pool at the 0.01 % step (the tightest, EURC/USDC microstructure)
// and INITIALISE it directly at the reference price (no re-anchoring swap), then LP1 and LP2 each place
// a CONCENTRATED position of +/- 100 bps around the mid. The FX composer is then redeployed on this pool
// (immutable step) afterwards.
//
// REFERENCE EUR/SGD price: triangulated through the USD from an August 2026 reference rate table:
// EUR->USD 1.1600672375 x USD->SGD 1.2671290000.
//
//   LP keys (LP1_PRIVATE_KEY, LP2_PRIVATE_KEY), ARBITRUM_SEPOLIA_RPC_URL and DEPLOYER_PRIVATE_KEY: read from
//   the environment, sourced by NAME, never printed.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet, Contract, formatUnits, formatEther, parseEther } from 'ethers';
import { ensurePairInBaseTokens, ensurePoolInBaseTokens } from './pool-base-guard.mjs';
import { providerFor, callTx, sendTx } from './txutil.mjs';
import { keyFrom } from './private-key.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const toolkit = join(here, '..', '..');
const RPC = process.env.ARBITRUM_SEPOLIA_RPC_URL;
// Every key through keyFrom (private-key.mjs), before any provider call: a malformed value is refused naming the
// variable, and never reaches a Wallet whose error would echo it.
const DEPLOYER_KEY = keyFrom('DEPLOYER_PRIVATE_KEY', process.env);
const LP_KEYS = [
  { label: 'LP1', key: keyFrom('LP1_PRIVATE_KEY', process.env) },
  { label: 'LP2', key: keyFrom('LP2_PRIVATE_KEY', process.env) },
];

const EURX = '0x939731bADd5c55070f563CD0a5293e835586C91F';
const SGDX = '0x48660bd73791264d1ced1b3451e313a85d58c15b';
const NPM = '0x6b2937Bde17889EDCf8fbD8dE31C3C2a70Bc4d65';
const QUOTER = '0x2779a0CC1c3e0E44D2542EC3e79e3864Ae93Ef0B';
const FEE = 100;            // 0.01 % : the tightest step, EURC/USDC microstructure
const TICK_SPACING = 1;
const BAND_BPS = 100;       // +/- 100 bps, like the house calibration
const Q96 = 2n ** 96n;

// Reference USD-pivot (the table of August 2026)
const EUR_USD = 1.1600672375;
const USD_SGD = 1.2671290000;
const REF_SGD_PER_EUR = EUR_USD * USD_SGD;          // 1.4699548386

// token0 = SGDX (lower address), token1 = EURX : pool price = token1/token0 = EURX/SGDX = EUR per SGD
const token0 = SGDX.toLowerCase() < EURX.toLowerCase() ? SGDX : EURX;
const token1 = token0 === SGDX ? EURX : SGDX;
const poolPrice = token0 === SGDX ? 1 / REF_SGD_PER_EUR : REF_SGD_PER_EUR; // EUR per SGD

const ERC20 = [
  'function balanceOf(address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function decimals() view returns (uint8)',
  'function mint(address,uint256)',
];
const NPM_ABI = [
  'function createAndInitializePoolIfNecessary(address,address,uint24,uint160) payable returns (address)',
  'function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
];
const POOL_ABI = ['function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)', 'function liquidity() view returns (uint128)'];
const QUOTER_ABI = ['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)'];
const FACTORY_ABI = ['function getPool(address,address,uint24) view returns (address)'];

const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sqrtBig = (x) => { // integer babylonian square root on bigint
  if (x < 0n) throw new Error('neg'); if (x < 2n) return x;
  let z = x, y = (x + 1n) / 2n;
  while (y < z) { z = y; y = (x / y + y) / 2n; }
  return z;
};

const provider = providerFor('arbitrum');   // fallback list ; sends by txutil (a delay that fails, never a pending wait)
const deployer = new Wallet(DEPLOYER_KEY, provider);

// sqrtPriceX96 = sqrt(poolPrice) * 2^96, computed in integers: sqrt(poolPrice * 2^192)
const priceX192 = BigInt(Math.round(poolPrice * 1e12)) * (2n ** 192n) / (10n ** 12n);
const sqrtPriceX96 = sqrtBig(priceX192);
const midTick = Math.round(Math.log(poolPrice) / Math.log(1.0001));
const snap = (t) => Math.round(t / TICK_SPACING) * TICK_SPACING;
const tickLower = snap(midTick) - BAND_BPS;
const tickUpper = snap(midTick) + BAND_BPS;

const AMT = 50_000n * 10n ** 18n; // funding per LP and per token (large before the demo)

async function main() {
  // ── guard : the pool is in base tokens, BEFORE any creation, mint or position ──
  // 1. the targeted pair (EURX, SGDX) is made of no wrap (underlying() read on the chain + the tracker's wraps);
  // 2. if a pool already exists at this step, its token0/token1 re-read on the chain are too.
  const tr = JSON.parse(readFileSync(join(toolkit, 'test-layerzero', 'deployments-leg', 'fx-corridor.json'), 'utf8'));
  const knownWraps = [tr.destination.contracts.wEURX_reception_PolicyWrapper, tr.destination.contracts.wSGDX_delivery_PolicyWrapper];
  await ensurePairInBaseTokens({ provider, tokenA: token0, tokenB: token1, knownWraps });
  const existingPool = await new Contract('0x248AB79Bbb9bC29bB72f7Cd42F17e054Fc40188e', FACTORY_ABI, provider).getPool(token0, token1, FEE);
  if (existingPool !== '0x0000000000000000000000000000000000000000') {
    await ensurePoolInBaseTokens({ provider, pool: existingPool, knownWraps });
  }
  log('guard pool in base tokens : OK (pair and existing pool)');

  log(`reference EUR/SGD = ${REF_SGD_PER_EUR.toFixed(10)} SGD/EUR  (EURX/SGDX pool price = ${poolPrice.toFixed(10)})`);
  log(`token0=${token0}  token1=${token1}  fee=${FEE}  sqrtPriceX96=${sqrtPriceX96}`);
  log(`concentrated band : [${tickLower}, ${tickUpper}]  (mid ${snap(midTick)}, +/-${BAND_BPS} bps)`);
  log(`deployer ${deployer.address}`);

  // 1. create + initialise the fresh pool at the reference price
  const npmD = new Contract(NPM, NPM_ABI, deployer);
  log('creation + initialisation of the 0.01 % fee pool at the reference price...');
  await callTx(deployer, 'arbitrum', npmD, 'createAndInitializePoolIfNecessary', [token0, token1, FEE, sqrtPriceX96], { gasLimit: 5_000_000n });
  // pool address
  const factory = new Contract('0x248AB79Bbb9bC29bB72f7Cd42F17e054Fc40188e', FACTORY_ABI, provider);
  const pool = await factory.getPool(token0, token1, FEE);
  log(`EURX/SGDX pool (0.01 %) = ${pool}`);
  const poolC = new Contract(pool, POOL_ABI, provider);
  const s0 = await poolC.slot0();
  log(`  initial tick = ${s0[1]}  (targeted mid ${snap(midTick)})`);

  // 2. LP1 and LP2 each place a concentrated position
  const eurxD = new Contract(EURX, ERC20, deployer);
  const sgdxD = new Contract(SGDX, ERC20, deployer);
  for (const lp of LP_KEYS) {
    const wallet = new Wallet(lp.key, provider);
    log(`${lp.label} ${wallet.address}`);
    // gas : fund in ETH if low
    const eth = await provider.getBalance(wallet.address);
    if (eth < parseEther('0.01')) {
      log(`  gas funding 0.02 ETH (balance ${formatEther(eth)})...`);
      await sendTx(deployer, 'arbitrum', { to: wallet.address, value: parseEther('0.02') }, { label: 'gas funding', gasLimit: 100_000n });
    }
    // demo tokens : the deployer mints EURX+SGDX to the LP (public mint of the TokenRep)
    log(`  mint ${formatUnits(AMT, 18)} EURX + ${formatUnits(AMT, 18)} SGDX to ${lp.label}...`);
    await callTx(deployer, 'arbitrum', eurxD, 'mint', [wallet.address, AMT]);
    await callTx(deployer, 'arbitrum', sgdxD, 'mint', [wallet.address, AMT]);
    // approvals + mint of the concentrated position (signed by the LP)
    const eurxL = new Contract(EURX, ERC20, wallet);
    const sgdxL = new Contract(SGDX, ERC20, wallet);
    await callTx(wallet, 'arbitrum', eurxL, 'approve', [NPM, AMT]);
    await callTx(wallet, 'arbitrum', sgdxL, 'approve', [NPM, AMT]);
    const npmL = new Contract(NPM, NPM_ABI, wallet);
    const deadline = Math.floor(Date.now() / 1000) + 600;
    const rc = await callTx(wallet, 'arbitrum', npmL, 'mint', [{
      token0, token1, fee: FEE, tickLower, tickUpper,
      amount0Desired: AMT, amount1Desired: AMT, amount0Min: 0n, amount1Min: 0n,
      recipient: wallet.address, deadline,
    }], { gasLimit: 1_000_000n });
    log(`  position placed (tx ${rc.hash})`);
  }

  // 3. final state + reference quote
  const L = await poolC.liquidity();
  log(`pool liquidity after LP1+LP2 = ${L}`);
  const quoter = new Contract(QUOTER, QUOTER_ABI, provider);
  const q = await quoter.quoteExactInputSingle.staticCall({
    tokenIn: EURX, tokenOut: SGDX, amountIn: 50n * 10n ** 18n, fee: FEE, sqrtPriceLimitX96: 0n,
  });
  const out = q[0];
  const applied = Number(formatUnits(out, 18)) / 50;
  log(`quote 50 EURX -> ${formatUnits(out, 18)} SGDX  (applied rate ${applied.toFixed(6)} SGD/EUR, reference ${REF_SGD_PER_EUR.toFixed(6)})`);
  log(`gap to the reference : ${((applied / REF_SGD_PER_EUR - 1) * 1e4).toFixed(2)} bps`);

  console.log('\nPOOL_FX_100=' + pool);
}

main().catch((e) => { console.error('Fatal:', e); process.exit(1); });
