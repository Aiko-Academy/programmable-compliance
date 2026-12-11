#!/usr/bin/env node
// Calibrer le pool EURX/SGDX du corridor FX comme un vrai pool EURC/USDC : prix de REFERENCE, bande
// SERREE, liquidite fournie par les LP USUELS (LP1, LP2), pas un self-mint du deployeur. Calque la
// methode maison (fee concentre, LP1+LP2), adaptee a la
// paire EURX/SGDX sur Arbitrum Sepolia (TokenRep de demo a 18 decimales).
//
// Approche DETERMINISTE : on cree un pool NEUF au palier 0,01 % (le plus serre, microstructure EURC/USDC)
// et on l'INITIALISE directement au prix de reference (pas de swap de recalage), puis LP1 et LP2 posent
// chacun une position CONCENTREE de +/- 100 bps autour du mid. Le composeur FX sera redeploye sur ce pool
// (palier immutable) par la suite.
//
// Prix de REFERENCE EUR/SGD : triangule par l'USD depuis une table de taux de reference d'aout 2026 :
// EUR->USD 1.1600672375 x USD->SGD 1.2671290000.
//
//   LP keys (LP1_PRIVATE_KEY, LP2_PRIVATE_KEY), ARBITRUM_SEPOLIA_RPC_URL et DEPLOYER_PRIVATE_KEY : lus dans
//   l'environnement, sources par NOM, jamais affiches.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet, Contract, formatUnits, formatEther, parseEther } from 'ethers';
import { garantirPaireEnJetonsDeBase, garantirPoolEnJetonsDeBase } from './pool-base-guard.mjs';
import { fournisseur, appeler, envoyer } from './txutil.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const toolkit = join(here, '..', '..');
const RPC = process.env.ARBITRUM_SEPOLIA_RPC_URL;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY;
const LP_KEYS = [
  { label: 'LP1', key: process.env.LP1_PRIVATE_KEY },
  { label: 'LP2', key: process.env.LP2_PRIVATE_KEY },
];

const EURX = '0x939731bADd5c55070f563CD0a5293e835586C91F';
const SGDX = '0x48660bd73791264d1ced1b3451e313a85d58c15b';
const NPM = '0x6b2937Bde17889EDCf8fbD8dE31C3C2a70Bc4d65';
const QUOTER = '0x2779a0CC1c3e0E44D2542EC3e79e3864Ae93Ef0B';
const FEE = 100;            // 0,01 % : palier le plus serre, microstructure EURC/USDC
const TICK_SPACING = 1;
const BAND_BPS = 100;       // +/- 100 bps, comme la calibration maison
const Q96 = 2n ** 96n;

// Reference USD-pivot (the table of August 2026)
const EUR_USD = 1.1600672375;
const USD_SGD = 1.2671290000;
const REF_SGD_PER_EUR = EUR_USD * USD_SGD;          // 1.4699548386

// token0 = SGDX (adresse basse), token1 = EURX : prix pool = token1/token0 = EURX/SGDX = EUR par SGD
const token0 = SGDX.toLowerCase() < EURX.toLowerCase() ? SGDX : EURX;
const token1 = token0 === SGDX ? EURX : SGDX;
const poolPrice = token0 === SGDX ? 1 / REF_SGD_PER_EUR : REF_SGD_PER_EUR; // EUR par SGD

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
const sqrtBig = (x) => { // racine entiere babylonienne sur bigint
  if (x < 0n) throw new Error('neg'); if (x < 2n) return x;
  let z = x, y = (x + 1n) / 2n;
  while (y < z) { z = y; y = (x / y + y) / 2n; }
  return z;
};

const provider = fournisseur('arbitrum');   // liste de repli ; envois par txutil (delai qui echoue, jamais d'attente pendue)
const deployer = new Wallet(DEPLOYER_KEY, provider);

// sqrtPriceX96 = sqrt(poolPrice) * 2^96, calcule en entier : sqrt(poolPrice * 2^192)
const priceX192 = BigInt(Math.round(poolPrice * 1e12)) * (2n ** 192n) / (10n ** 12n);
const sqrtPriceX96 = sqrtBig(priceX192);
const midTick = Math.round(Math.log(poolPrice) / Math.log(1.0001));
const snap = (t) => Math.round(t / TICK_SPACING) * TICK_SPACING;
const tickLower = snap(midTick) - BAND_BPS;
const tickUpper = snap(midTick) + BAND_BPS;

const AMT = 50_000n * 10n ** 18n; // dotation par LP et par jeton (large devant la demo)

async function main() {
  // ── garde : le pool est en jetons de base, AVANT toute creation, frappe ou position ──
  // 1. la paire visee (EURX, SGDX) n'est faite d'aucun wrap (underlying() lu sur la chaine + wraps du traceur) ;
  // 2. si un pool existe deja a ce palier, ses token0/token1 relus sur la chaine le sont aussi.
  const tr = JSON.parse(readFileSync(join(toolkit, 'test-layerzero', 'deployments-leg', 'fx-corridor.json'), 'utf8'));
  const wrapsConnus = [tr.destination.contracts.wEURX_reception_PolicyWrapper, tr.destination.contracts.wSGDX_delivery_PolicyWrapper];
  await garantirPaireEnJetonsDeBase({ provider, tokenA: token0, tokenB: token1, wrapsConnus });
  const poolExistant = await new Contract('0x248AB79Bbb9bC29bB72f7Cd42F17e054Fc40188e', FACTORY_ABI, provider).getPool(token0, token1, FEE);
  if (poolExistant !== '0x0000000000000000000000000000000000000000') {
    await garantirPoolEnJetonsDeBase({ provider, pool: poolExistant, wrapsConnus });
  }
  log('garde pool en jetons de base : OK (paire et pool existant)');

  log(`reference EUR/SGD = ${REF_SGD_PER_EUR.toFixed(10)} SGD/EUR  (prix pool EURX/SGDX = ${poolPrice.toFixed(10)})`);
  log(`token0=${token0}  token1=${token1}  fee=${FEE}  sqrtPriceX96=${sqrtPriceX96}`);
  log(`bande concentree : [${tickLower}, ${tickUpper}]  (mid ${snap(midTick)}, +/-${BAND_BPS} bps)`);
  log(`deployeur ${deployer.address}`);

  // 1. creer + initialiser le pool neuf au prix de reference
  const npmD = new Contract(NPM, NPM_ABI, deployer);
  log('creation + initialisation du pool fee 0,01 % au prix de reference...');
  await appeler(deployer, 'arbitrum', npmD, 'createAndInitializePoolIfNecessary', [token0, token1, FEE, sqrtPriceX96], { gasLimit: 5_000_000n });
  // adresse du pool
  const factory = new Contract('0x248AB79Bbb9bC29bB72f7Cd42F17e054Fc40188e', FACTORY_ABI, provider);
  const pool = await factory.getPool(token0, token1, FEE);
  log(`pool EURX/SGDX (0,01 %) = ${pool}`);
  const poolC = new Contract(pool, POOL_ABI, provider);
  const s0 = await poolC.slot0();
  log(`  tick initial = ${s0[1]}  (mid vise ${snap(midTick)})`);

  // 2. LP1 et LP2 posent chacun une position concentree
  const eurxD = new Contract(EURX, ERC20, deployer);
  const sgdxD = new Contract(SGDX, ERC20, deployer);
  for (const lp of LP_KEYS) {
    const wallet = new Wallet(lp.key, provider);
    log(`${lp.label} ${wallet.address}`);
    // gaz : doter en ETH si bas
    const eth = await provider.getBalance(wallet.address);
    if (eth < parseEther('0.01')) {
      log(`  dotation gaz 0.02 ETH (solde ${formatEther(eth)})...`);
      await envoyer(deployer, 'arbitrum', { to: wallet.address, value: parseEther('0.02') }, { libelle: 'dotation en gaz', gasLimit: 100_000n });
    }
    // jetons de demo : le deployeur frappe EURX+SGDX au LP (mint public du TokenRep)
    log(`  frappe ${formatUnits(AMT, 18)} EURX + ${formatUnits(AMT, 18)} SGDX au ${lp.label}...`);
    await appeler(deployer, 'arbitrum', eurxD, 'mint', [wallet.address, AMT]);
    await appeler(deployer, 'arbitrum', sgdxD, 'mint', [wallet.address, AMT]);
    // approbations + mint de la position concentree (signe par le LP)
    const eurxL = new Contract(EURX, ERC20, wallet);
    const sgdxL = new Contract(SGDX, ERC20, wallet);
    await appeler(wallet, 'arbitrum', eurxL, 'approve', [NPM, AMT]);
    await appeler(wallet, 'arbitrum', sgdxL, 'approve', [NPM, AMT]);
    const npmL = new Contract(NPM, NPM_ABI, wallet);
    const deadline = Math.floor(Date.now() / 1000) + 600;
    const rc = await appeler(wallet, 'arbitrum', npmL, 'mint', [{
      token0, token1, fee: FEE, tickLower, tickUpper,
      amount0Desired: AMT, amount1Desired: AMT, amount0Min: 0n, amount1Min: 0n,
      recipient: wallet.address, deadline,
    }], { gasLimit: 1_000_000n });
    log(`  position posee (tx ${rc.hash})`);
  }

  // 3. etat final + cotation de reference
  const L = await poolC.liquidity();
  log(`liquidite du pool apres LP1+LP2 = ${L}`);
  const quoter = new Contract(QUOTER, QUOTER_ABI, provider);
  const q = await quoter.quoteExactInputSingle.staticCall({
    tokenIn: EURX, tokenOut: SGDX, amountIn: 50n * 10n ** 18n, fee: FEE, sqrtPriceLimitX96: 0n,
  });
  const out = q[0];
  const applied = Number(formatUnits(out, 18)) / 50;
  log(`cotation 50 EURX -> ${formatUnits(out, 18)} SGDX  (taux applique ${applied.toFixed(6)} SGD/EUR, reference ${REF_SGD_PER_EUR.toFixed(6)})`);
  log(`ecart a la reference : ${((applied / REF_SGD_PER_EUR - 1) * 1e4).toFixed(2)} bps`);

  console.log('\nPOOL_FX_100=' + pool);
}

main().catch((e) => { console.error('Fatal:', e); process.exit(1); });
