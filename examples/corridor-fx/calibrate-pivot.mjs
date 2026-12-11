#!/usr/bin/env node
// Calibrer les DEUX pools de la route 1 (pivot USD) du corridor FX : EURX/USDX et SGDX/USDX, au palier 0,01 %,
// comme `calibrate.mjs` le fait pour EURX/SGDX : pools NEUFS initialises directement au prix de reference,
// liquidite CONCENTREE +/- 100 bps posee par les LP usuels (LP1, LP2).
//
// Prix de REFERENCE (la table de taux de reference d'aout 2026, la meme que le pool direct) :
//   EUR->USD 1.1600672375 ; USD->SGD 1.2671290000 (donc EUR->SGD 1.4699548386 par le pivot, identique a la
//   reference du pool direct : seuls les frais et la profondeur separent les deux routes).
//
//   --dry (DEFAUT) : lit, verifie la garde et imprime le plan, n'ecrit rien.
//   --execute      : diffuse (testnet de demo). Simuler d'abord = lancer sans --execute.
//   LP keys (LP1_PRIVATE_KEY, LP2_PRIVATE_KEY) : lues dans l'environnement, sourcees par NOM, jamais affichees.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet, Contract, formatUnits, formatEther, parseEther } from 'ethers';
import { garantirPaireEnJetonsDeBase, garantirPoolEnJetonsDeBase } from './pool-base-guard.mjs';
import { fournisseur, appeler, envoyer } from './txutil.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const toolkit = join(here, '..', '..');
const EXECUTE = process.argv.includes('--execute');
const tracePath = join(toolkit, 'test-layerzero', 'deployments-leg', 'fx-corridor.json');
const tr = JSON.parse(readFileSync(tracePath, 'utf8'));
const dst = tr.destination;

const RPC = process.env.ARBITRUM_SEPOLIA_RPC_URL;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY;
const LP_KEYS = [{ label: 'LP1', key: process.env.LP1_PRIVATE_KEY }, { label: 'LP2', key: process.env.LP2_PRIVATE_KEY }];

const EURX = dst.contracts.EURX_reception_TokenRep;
const SGDX = dst.contracts.SGDX_delivery_TokenRep;
const USDX = dst.contracts.USDX_pivot_TokenRep;
if (!USDX) { console.error('Fatal: USDX_pivot_TokenRep absent du traceur (deployer USDX d\'abord).'); process.exit(1); }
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

const provider = fournisseur('arbitrum');   // liste de repli ; envois par txutil (delai qui echoue, jamais d'attente pendue)
const deployer = new Wallet(DEPLOYER_KEY, provider);

/** Une paire (base, quote) avec `price` = quote par base. Rend token0/token1 ordonnes et le prix du pool (token1/token0). */
function plan(name, base, quote, price) {
  const baseIs0 = base.toLowerCase() < quote.toLowerCase();
  const token0 = baseIs0 ? base : quote, token1 = baseIs0 ? quote : base;
  const poolPrice = baseIs0 ? price : 1 / price;
  const priceX192 = BigInt(Math.round(poolPrice * 1e12)) * (2n ** 192n) / (10n ** 12n);
  const midTick = Math.round(Math.log(poolPrice) / Math.log(1.0001));
  return { name, token0, token1, poolPrice, sqrtPriceX96: sqrtBig(priceX192), tickLower: midTick - BAND_BPS, tickUpper: midTick + BAND_BPS, midTick };
}
const PAIRS = [plan('EURX/USDX', EURX, USDX, EUR_USD), plan('SGDX/USDX', USDX, SGDX, USD_SGD)];
// NB : SGDX/USDX = USDX/SGDX ; `plan(base=USDX, quote=SGDX, USD_SGD)` donne le prix en SGDX par USDX.

async function main() {
  log(`== calibrate-pivot ${EXECUTE ? '(--execute, DIFFUSION)' : '(--dry, lecture seule)'} ==`);
  const wraps = [dst.contracts.wEURX_reception_PolicyWrapper, dst.contracts.wSGDX_delivery_PolicyWrapper];
  // garde : aucune des trois adresses n'est un wrap, avant toute action.
  for (const p of PAIRS) await garantirPaireEnJetonsDeBase({ provider, tokenA: p.token0, tokenB: p.token1, wrapsConnus: wraps });
  log('garde jetons de base : OK (EURX, SGDX, USDX)');
  const factory = new Contract(FACTORY, FACTORY_ABI, provider);
  for (const p of PAIRS) {
    p.existing = await factory.getPool(p.token0, p.token1, FEE);
    log(`${p.name}: token0=${p.token0} token1=${p.token1} prix pool=${p.poolPrice.toFixed(10)} bande [${p.tickLower}, ${p.tickUpper}] pool existant=${p.existing}`);
    if (p.existing !== '0x0000000000000000000000000000000000000000') await garantirPoolEnJetonsDeBase({ provider, pool: p.existing, wrapsConnus: wraps });
  }
  if (!EXECUTE) { log('--dry : rien ecrit. Relancer avec --execute pour creer les pools et poser la liquidite.'); return; }

  const npmD = new Contract(NPM, NPM_ABI, deployer);
  const out = {};
  for (const p of PAIRS) {
    await appeler(deployer, 'arbitrum', npmD, 'createAndInitializePoolIfNecessary', [p.token0, p.token1, FEE, p.sqrtPriceX96], { gasLimit: 5_000_000n });
    p.pool = await factory.getPool(p.token0, p.token1, FEE);
    // un pool prealable deja initialise a un autre prix n'est pas re-prixe en silence : on le dit.
    const s0 = await new Contract(p.pool, POOL_ABI, provider).slot0();
    log(`${p.name} pool ${p.pool} tick initial ${s0[1]} (mid vise ${p.midTick})`);
    out[p.name] = p.pool;
  }
  for (const lp of LP_KEYS) {
    const w = new Wallet(lp.key, provider);
    const eth = await provider.getBalance(w.address);
    if (eth < parseEther('0.01')) { await envoyer(deployer, 'arbitrum', { to: w.address, value: parseEther('0.02') }, { libelle: 'dotation en gaz', gasLimit: 100_000n }); log(`${lp.label} dote en gaz`); }
    for (const tkn of [EURX, SGDX, USDX]) await appeler(deployer, 'arbitrum', new Contract(tkn, ERC20, deployer), 'mint', [w.address, AMT * 2n]);
    for (const p of PAIRS) {
      await appeler(w, 'arbitrum', new Contract(p.token0, ERC20, w), 'approve', [NPM, AMT]);
      await appeler(w, 'arbitrum', new Contract(p.token1, ERC20, w), 'approve', [NPM, AMT]);
      const rc = await appeler(w, 'arbitrum', new Contract(NPM, NPM_ABI, w), 'mint', [{
        token0: p.token0, token1: p.token1, fee: FEE, tickLower: p.tickLower, tickUpper: p.tickUpper,
        amount0Desired: AMT, amount1Desired: AMT, amount0Min: 0n, amount1Min: 0n, recipient: w.address,
        deadline: Math.floor(Date.now() / 1000) + 600,
      }], { gasLimit: 1_000_000n });
      log(`${lp.label} position ${p.name} (tx ${rc.hash})`);
    }
  }
  for (const p of PAIRS) log(`${p.name} liquidite = ${await new Contract(p.pool, POOL_ABI, provider).liquidity()}`);
  console.log('\nPOOLS_PIVOT=' + JSON.stringify(out));
}
main().catch((e) => { console.error('Fatal:', e); process.exit(1); });
