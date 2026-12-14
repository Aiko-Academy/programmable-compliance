#!/usr/bin/env node
// Puts the FX corridor balances back to their starting point, to replay a clean testnet demo.
// Targets ONLY the live testnet : in dev, anvil restarts fresh on each run (nothing to reset).
//
//   --dry (DEFAULT) : read-only, prints the balances before and the PLAN, writes nothing.
//   --execute       : broadcasts the reset actions (demo testnet ; simulate first = run without --execute).
//
// Addresses read from the tracker `test-layerzero/deployments-leg/fx-corridor.json` (single source), payer and
// beneficiary included (`parties.addresses`) : never from an environment variable (FR_VASP_ADDRESS and BENEFICIARY
// of .env are stale). Keys sourced by NAME (DEPLOYER_PRIVATE_KEY, BANK_FR_PRIVATE_KEY, BANK_SG1_PRIVATE_KEY),
// never printed ; a key that does not derive from the tracker's address makes the script REFUSE.
//
// Starting point restored (the logic is in reset-plan.mjs, tested) :
//   1. payer (BANK FR, Sepolia)          : WRAPPED up to the demo amount (mint of the missing EURX, then approve and
//      depositFor by the payer's key) : it is ready to send ;
//   2. arrival reserve (Arbitrum)       : EURX brought back to the pre-funding amount (both routes release from it) ;
//   3. beneficiary (BANK SG1, Arbitrum) : wSGDX brought back to 0 by withdrawTo (beneficiary's key), after a MINIMAL
//      native gas funding if needed (it has no ETH on Arbitrum) ; without the key, we SAY SO and the demo reads as a DELTA ;
//   4. composer : USDX and wEURX in transit READ (a remainder is reported, never erased) ;
//   5. three pools (direct, EURX/USDX, SGDX/USDX) : drift from the reference price, common threshold ; beyond it, point to
//      calibrate.mjs or calibrate-pivot.mjs (we do not reprice silently).
//
//   RPC : fallback list (txutil.mjs) ; legacy sends on Sepolia, explicit gas, a delay that FAILS.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet, Contract, formatUnits, formatEther, parseUnits, solidityPacked } from 'ethers';
import { garantirPoolEnJetonsDeBase } from './pool-base-guard.mjs';
import { fournisseur, avecEssais, appeler, envoyer } from './txutil.mjs';
import { plan, verifyKey, BENEFICIARY_ETH_DOTATION } from './reset-plan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const toolkit = join(here, '..', '..');
const DRY = !process.argv.includes('--execute');

const tr = JSON.parse(readFileSync(join(toolkit, 'test-layerzero', 'deployments-leg', 'fx-corridor.json'), 'utf8'));
const s = tr.source.contracts, d = tr.destination.contracts;
const PAYER = tr.parties.addresses.payer;
const BENEF = tr.parties.addresses.beneficiary;
const REF = tr.reference_fx;

const AMOUNT = parseUnits('1000', 18);    // demo EURX amount (= reserve pre-funding), 1000 since the owner's decision of 2026-10-18 (50 before)
const FEE = 100;                          // 0.01 % step of the three pools

const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function mint(address,uint256)', 'function approve(address,uint256) returns (bool)'];
const WRAP = ['function balanceOf(address) view returns (uint256)', 'function withdrawTo(address,uint256) returns (bool)', 'function depositFor(address,uint256) returns (bool)'];
const QUOTER_ABI = [
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)',
];

const sep = fournisseur('sepolia');
const arb = fournisseur('arbitrum');
const f = (x) => formatUnits(x, 18);
const log = (m) => console.log(m);
const now = () => new Date().toISOString();

/** Drift in bps of the obtained rate (output / input) against the reference. Read by the quoter, without writing. */
async function drift(quoter, tokenIn, tokenOut, input, reference) {
  try {
    const q = await avecEssais(() => quoter.quoteExactInputSingle.staticCall({ tokenIn, tokenOut, amountIn: input, fee: FEE, sqrtPriceLimitX96: 0n }), { libelle: 'quote' });
    const rate = Number(f(q[0])) / Number(f(input));
    return { bps: (rate / reference - 1) * 1e4, output: q[0], rate };
  } catch (e) { return { bps: null, output: null, rate: null, error: e.message }; }
}

async function main() {
  if (!process.env.DEPLOYER_PRIVATE_KEY) throw new Error('DEPLOYER_PRIVATE_KEY absent from the environment (source the .env.local of the repository root)');
  // The keys derive from the tracker's address, or we refuse (before any plan read or write).
  const payerKey = process.env.BANK_FR_PRIVATE_KEY || '';
  const benefKey = process.env.BANK_SG1_PRIVATE_KEY || process.env.BENEFICIARY_PRIVATE_KEY || '';
  verifyKey(payerKey, PAYER, 'the payer (BANK FR)');
  verifyKey(benefKey, BENEF, 'the beneficiary (BANK SG1)');

  const deployerSep = new Wallet(process.env.DEPLOYER_PRIVATE_KEY, sep);
  const deployerArb = new Wallet(process.env.DEPLOYER_PRIVATE_KEY, arb);
  const eurxSrc = new Contract(s.EURX_TokenRep, ERC20, deployerSep);
  const weurxSrc = new Contract(s.wEURX_PolicyWrapper, WRAP, sep);
  const eurxDst = new Contract(d.EURX_reception_TokenRep, ERC20, deployerArb);
  const weurxDst = new Contract(d.wEURX_reception_PolicyWrapper, WRAP, arb);
  const wsgd = new Contract(d.wSGDX_delivery_PolicyWrapper, WRAP, arb);
  const usdx = d.USDX_pivot_TokenRep ? new Contract(d.USDX_pivot_TokenRep, ERC20, arb) : null;
  const quoter = new Contract(tr.destination.uniswapV3Canonical.QuoterV2, QUOTER_ABI, arb);

  log(`== FX corridor : reset ${DRY ? '(--dry, read-only)' : '(--execute, BROADCAST)'} ==`);
  log(`  measured on ${now()}  payer ${PAYER}  beneficiary ${BENEF}`);

  // guard : each pool is in base tokens, read on the chain, BEFORE any plan or write.
  const wraps = [d.wEURX_reception_PolicyWrapper, d.wSGDX_delivery_PolicyWrapper];
  const pools = [['direct', d.pool_EURX_SGDX], ['EURX/USDX', d.pool_EURX_USDX_fee100], ['SGDX/USDX', d.pool_SGDX_USDX_fee100]].filter(([, p]) => p);
  for (const [name, pool] of pools) {
    const tokens = await avecEssais(() => garantirPoolEnJetonsDeBase({ provider: arb, pool, wrapsConnus: wraps }), { libelle: `guard ${name}` });
    log(`  guard pool ${name} in base tokens : ${tokens.map((j) => `${j.role}=${j.symbol}`).join(', ')}  (OK)`);
  }

  // ── state BEFORE ──
  const read = (fn, libelle) => avecEssais(fn, { libelle });
  const e = {
    amount: AMOUNT,
    payerEur: await read(() => eurxSrc.balanceOf(PAYER), 'EURX payer'),
    payerWEur: await read(() => weurxSrc.balanceOf(PAYER), 'wEURX payer'),
    payerEth: await read(() => sep.getBalance(PAYER), 'ETH payer'),
    reserveEur: await read(() => eurxDst.balanceOf(d.RECV_ADAPTER_EUR), 'EURX reserve'),
    benefWSgd: await read(() => wsgd.balanceOf(BENEF), 'wSGDX beneficiary'),
    benefEth: await read(() => arb.getBalance(BENEF), 'ETH beneficiary'),
    composerUsdx: usdx ? await read(() => usdx.balanceOf(d.COMPOSER_ARBITRUM_FX), 'USDX composer') : 0n,
    composerWEur: await read(() => weurxDst.balanceOf(d.COMPOSER_ARBITRUM_FX), 'wEURX composer'),
    deployerEth: await read(() => arb.getBalance(deployerArb.address), 'ETH deployer'),
    beneficiaryKey: benefKey || null, payerKey: payerKey || null,
  };
  const direct = await drift(quoter, d.EURX_reception_TokenRep, d.SGDX_delivery_TokenRep, AMOUNT, REF.sgd_per_eur);
  const eurUsd = d.pool_EURX_USDX_fee100 ? await drift(quoter, d.EURX_reception_TokenRep, d.USDX_pivot_TokenRep, AMOUNT, REF.eur_usd) : { bps: null };
  const usdSgd = d.pool_SGDX_USDX_fee100 ? await drift(quoter, d.USDX_pivot_TokenRep, d.SGDX_delivery_TokenRep, parseUnits('58', 18), REF.usd_sgd) : { bps: null };
  e.drifts = { direct: direct.bps, eurUsd: eurUsd.bps, usdSgd: usdSgd.bps };

  const before = {
    payerEURX: f(e.payerEur), payerwEURX: f(e.payerWEur), reserveEURX: f(e.reserveEur), beneficiaryWSGDX: f(e.benefWSgd),
    beneficiaryETH: formatEther(e.benefEth), composerUSDX: f(e.composerUsdx), composerwEURX: f(e.composerWEur),
  };
  log('\n-- balances BEFORE --');
  log(`  payer        EURX ${before.payerEURX}  wEURX ${before.payerwEURX}  (Sepolia)`);
  log(`  reserve      EURX ${before.reserveEURX}  (Arbitrum, RECV_ADAPTER_EUR)`);
  log(`  beneficiary  wSGDX ${before.beneficiaryWSGDX}  ETH ${before.beneficiaryETH}  (Arbitrum)`);
  log(`  composer     USDX ${before.composerUSDX}  wEURX in transit ${before.composerwEURX}`);
  log(`  pools        direct ${direct.bps?.toFixed(3)} bps, EURX/USDX ${eurUsd.bps?.toFixed(3)} bps, SGDX/USDX ${usdSgd.bps?.toFixed(3)} bps vs reference`);

  const planResult = plan(e);
  log('\n-- plan --');
  for (const st of planResult.steps) log(`  ${st.id.padEnd(20)} ${st.action}${st.quantity ? ' ' + f(st.quantity) : ''}`);

  // ── execution ──
  const txs = [];
  const write = async (chainId, phase, receiptPromise) => { const r = await receiptPromise; txs.push({ chainId, tx: r.hash, phase }); log(`  ${phase}  tx ${r.hash}`); };
  if (!DRY) {
    log('\n-- execution --');
    for (const st of planResult.steps) {
      if (st.action === 'nothing' || st.action === 'impossible') continue;
      if (st.id === 'payer-eurx') await write(11155111, 'refund-payer-eurx', appeler(deployerSep, 'sepolia', eurxSrc, 'mint', [PAYER, st.quantity], { libelle: 'mint EURX payer' }));
      else if (st.id === 'payer-wrap') {
        // approve then depositFor, by the payer's key : the wEURX mints at the payer itself.
        const payerSep = new Wallet(payerKey, sep);
        await write(11155111, 'approve-payer-eurx', appeler(payerSep, 'sepolia', new Contract(s.EURX_TokenRep, ERC20, sep), 'approve', [s.wEURX_PolicyWrapper, st.quantity], { libelle: 'approve EURX to the wrapper' }));
        await write(11155111, 'wrap-payer-eurx', appeler(payerSep, 'sepolia', new Contract(s.wEURX_PolicyWrapper, WRAP, sep), 'depositFor', [PAYER, st.quantity], { libelle: 'depositFor wEURX payer', gasLimit: 800_000n }));
      }
      else if (st.id === 'reserve-eurx') await write(421614, 'refund-reserve-eurx', appeler(deployerArb, 'arbitrum', eurxDst, 'mint', [d.RECV_ADAPTER_EUR, st.quantity], { libelle: 'mint EURX reserve' }));
      else if (st.id === 'beneficiary-gas') await write(421614, 'fund-beneficiary-gas', envoyer(deployerArb, 'arbitrum', { to: BENEF, value: BENEFICIARY_ETH_DOTATION }, { libelle: 'gas funding of the beneficiary', gasLimit: 100_000n }));
      else if (st.id === 'beneficiary-wsgdx') await write(421614, 'zero-beneficiary-wsgdx', appeler(new Wallet(benefKey, arb), 'arbitrum', new Contract(d.wSGDX_delivery_PolicyWrapper, WRAP, arb), 'withdrawTo', [BENEF, st.quantity], { libelle: 'withdrawTo wSGDX beneficiary' }));
    }
  }

  // ── state AFTER (re-read if executed) ──
  const after = DRY ? before : {
    payerEURX: f(await read(() => eurxSrc.balanceOf(PAYER), 'EURX payer')), payerwEURX: f(await read(() => weurxSrc.balanceOf(PAYER), 'wEURX payer')),
    reserveEURX: f(await read(() => eurxDst.balanceOf(d.RECV_ADAPTER_EUR), 'EURX reserve')), beneficiaryWSGDX: f(await read(() => wsgd.balanceOf(BENEF), 'wSGDX beneficiary')),
    beneficiaryETH: formatEther(await read(() => arb.getBalance(BENEF), 'ETH beneficiary')),
    composerUSDX: before.composerUSDX, composerwEURX: before.composerwEURX,
  };
  if (!DRY) log(`\n-- balances AFTER (measured on ${now()}) --\n  ${JSON.stringify(after)}`);
  if (planResult.warnings.length) { log('\n-- warnings --'); for (const w of planResult.warnings) log(`  ! ${w}`); }

  const pool = { direct: direct.bps, eurUsd: eurUsd.bps, usdSgd: usdSgd.bps, quoteDirect50: direct.output === null ? null : f(direct.output), reference: REF };
  console.log('\nPC_FX_RESET=' + JSON.stringify({ at: now(), mode: DRY ? 'dry' : 'live', before, after, pool, txs, warnings: planResult.warnings }));
}

main().catch((e) => { console.error('Fatal:', e.message || e); process.exit(1); });
