#!/usr/bin/env node
// Remet les balances du corridor FX a leur point de depart, pour rejouer une demo testnet propre.
// Ne vise QUE le vivant testnet : en dev, anvil repart frais a chaque run (rien a reinitialiser).
//
//   --dry (DEFAUT) : lecture seule, imprime les balances avant et le PLAN, n'ecrit rien.
//   --execute      : diffuse les gestes de remise a zero (testnet de demo ; simuler d'abord = lancer sans --execute).
//
// Adresses lues du traceur `test-layerzero/deployments-leg/fx-corridor.json` (source unique), payeur et
// beneficiaire compris (`parties.adresses`) : jamais d'une variable d'environnement (FR_VASP_ADDRESS et BENEFICIARY
// de .env sont perimees). Clefs sourcees par NOM (DEPLOYER_PRIVATE_KEY, BANK_FR_PRIVATE_KEY, BANK_SG1_PRIVATE_KEY),
// jamais imprimees ; une clef qui ne derive pas de l'adresse du traceur fait REFUSER le script.
//
// Point de depart restaure (la logique est dans reset-plan.mjs, testee) :
//   1. payeur (BANK FR, Sepolia)       : EMBALLE a hauteur du montant de demo (mint de l'EURX manquant, puis approve et
//      depositFor par la clef du payeur) : il est pret a envoyer ;
//   2. reserve d'arrivee (Arbitrum)    : EURX ramene au montant de prefinance (les deux routes relachent depuis elle) ;
//   3. beneficiaire (BANK SG1, Arbitrum) : wSGDX ramene a 0 par withdrawTo (clef du beneficiaire), apres dotation
//      MINIMALE en gaz natif si besoin (il n'a pas d'ETH sur Arbitrum) ; sans la clef, on le DIT et la demo se lit en DELTA ;
//   4. composeur : USDX et wEURX en transit LUS (un reste est signale, jamais efface) ;
//   5. trois pools (direct, EURX/USDX, SGDX/USDX) : derive au prix de reference, seuil commun ; au-dela, renvoi vers
//      calibrate.mjs ou calibrate-pivot.mjs (on ne reprice pas en silence).
//
//   RPC : liste de repli (txutil.mjs) ; envois en legacy sur Sepolia, gaz explicite, delai qui ECHOUE.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet, Contract, formatUnits, formatEther, parseUnits, solidityPacked } from 'ethers';
import { garantirPoolEnJetonsDeBase } from './pool-base-guard.mjs';
import { fournisseur, avecEssais, appeler, envoyer } from './txutil.mjs';
import { planifier, verifierCle, ETH_DOTATION_BENEFICIAIRE } from './reset-plan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const toolkit = join(here, '..', '..');
const DRY = !process.argv.includes('--execute');

const tr = JSON.parse(readFileSync(join(toolkit, 'test-layerzero', 'deployments-leg', 'fx-corridor.json'), 'utf8'));
const s = tr.source.contracts, d = tr.destination.contracts;
const PAYEUR = tr.parties.adresses.payeur;
const BENEF = tr.parties.adresses.beneficiaire;
const REF = tr.reference_fx;

const MONTANT = parseUnits('1000', 18);    // montant de demo EURX (= prefinance reserve), 1000 depuis la decision du proprietaire du 2026-10-18 (50 avant)
const FEE = 100;                           // palier 0,01 % des trois pools

const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function mint(address,uint256)', 'function approve(address,uint256) returns (bool)'];
const WRAP = ['function balanceOf(address) view returns (uint256)', 'function withdrawTo(address,uint256) returns (bool)', 'function depositFor(address,uint256) returns (bool)'];
const QUOTER_ABI = [
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)',
];

const sep = fournisseur('sepolia');
const arb = fournisseur('arbitrum');
const f = (x) => formatUnits(x, 18);
const log = (m) => console.log(m);
const maintenant = () => new Date().toISOString();

/** Derive en bps du taux obtenu (sortie / entree) contre la reference. Lecture par le quoter, sans ecriture. */
async function derive(quoter, tokenIn, tokenOut, entree, reference) {
  try {
    const q = await avecEssais(() => quoter.quoteExactInputSingle.staticCall({ tokenIn, tokenOut, amountIn: entree, fee: FEE, sqrtPriceLimitX96: 0n }), { libelle: 'cotation' });
    const taux = Number(f(q[0])) / Number(f(entree));
    return { bps: (taux / reference - 1) * 1e4, sortie: q[0], taux };
  } catch (e) { return { bps: null, sortie: null, taux: null, erreur: e.message }; }
}

async function main() {
  if (!process.env.DEPLOYER_PRIVATE_KEY) throw new Error('DEPLOYER_PRIVATE_KEY absente de l\'environnement (sourcer le .env.local de la racine du depot)');
  // Les clefs derivent de l'adresse du traceur, ou on refuse (avant toute lecture de plan ou ecriture).
  const clePayeur = process.env.BANK_FR_PRIVATE_KEY || '';
  const cleBenef = process.env.BANK_SG1_PRIVATE_KEY || process.env.BENEFICIARY_PRIVATE_KEY || '';
  verifierCle(clePayeur, PAYEUR, 'le payeur (BANK FR)');
  verifierCle(cleBenef, BENEF, 'le beneficiaire (BANK SG1)');

  const deployerSep = new Wallet(process.env.DEPLOYER_PRIVATE_KEY, sep);
  const deployerArb = new Wallet(process.env.DEPLOYER_PRIVATE_KEY, arb);
  const eurxSrc = new Contract(s.EURX_TokenRep, ERC20, deployerSep);
  const weurxSrc = new Contract(s.wEURX_PolicyWrapper, WRAP, sep);
  const eurxDst = new Contract(d.EURX_reception_TokenRep, ERC20, deployerArb);
  const weurxDst = new Contract(d.wEURX_reception_PolicyWrapper, WRAP, arb);
  const wsgd = new Contract(d.wSGDX_delivery_PolicyWrapper, WRAP, arb);
  const usdx = d.USDX_pivot_TokenRep ? new Contract(d.USDX_pivot_TokenRep, ERC20, arb) : null;
  const quoter = new Contract(tr.destination.uniswapV3Canonical.QuoterV2, QUOTER_ABI, arb);

  log(`== corridor FX : reset ${DRY ? '(--dry, lecture seule)' : '(--execute, DIFFUSION)'} ==`);
  log(`  mesure du ${maintenant()}  payeur ${PAYEUR}  beneficiaire ${BENEF}`);

  // garde : chaque pool est en jetons de base, lue sur la chaine, AVANT tout plan ou ecriture.
  const wraps = [d.wEURX_reception_PolicyWrapper, d.wSGDX_delivery_PolicyWrapper];
  const pools = [['direct', d.pool_EURX_SGDX], ['EURX/USDX', d.pool_EURX_USDX_fee100], ['SGDX/USDX', d.pool_SGDX_USDX_fee100]].filter(([, p]) => p);
  for (const [nom, pool] of pools) {
    const jetons = await avecEssais(() => garantirPoolEnJetonsDeBase({ provider: arb, pool, wrapsConnus: wraps }), { libelle: `garde ${nom}` });
    log(`  garde pool ${nom} en jetons de base : ${jetons.map((j) => `${j.role}=${j.symbol}`).join(', ')}  (OK)`);
  }

  // ── etat AVANT ──
  const lire = (fn, libelle) => avecEssais(fn, { libelle });
  const e = {
    montant: MONTANT,
    payerEur: await lire(() => eurxSrc.balanceOf(PAYEUR), 'EURX payeur'),
    payerWEur: await lire(() => weurxSrc.balanceOf(PAYEUR), 'wEURX payeur'),
    payerEth: await lire(() => sep.getBalance(PAYEUR), 'ETH payeur'),
    reserveEur: await lire(() => eurxDst.balanceOf(d.RECV_ADAPTER_EUR), 'EURX reserve'),
    benefWSgd: await lire(() => wsgd.balanceOf(BENEF), 'wSGDX beneficiaire'),
    benefEth: await lire(() => arb.getBalance(BENEF), 'ETH beneficiaire'),
    composerUsdx: usdx ? await lire(() => usdx.balanceOf(d.COMPOSER_ARBITRUM_FX), 'USDX composeur') : 0n,
    composerWEur: await lire(() => weurxDst.balanceOf(d.COMPOSER_ARBITRUM_FX), 'wEURX composeur'),
    deployeurEth: await lire(() => arb.getBalance(deployerArb.address), 'ETH deployeur'),
    cleBeneficiaire: cleBenef || null, clePayeur: clePayeur || null,
  };
  const direct = await derive(quoter, d.EURX_reception_TokenRep, d.SGDX_delivery_TokenRep, MONTANT, REF.sgd_per_eur);
  const eurUsd = d.pool_EURX_USDX_fee100 ? await derive(quoter, d.EURX_reception_TokenRep, d.USDX_pivot_TokenRep, MONTANT, REF.eur_usd) : { bps: null };
  const usdSgd = d.pool_SGDX_USDX_fee100 ? await derive(quoter, d.USDX_pivot_TokenRep, d.SGDX_delivery_TokenRep, parseUnits('58', 18), REF.usd_sgd) : { bps: null };
  e.derives = { direct: direct.bps, eurUsd: eurUsd.bps, usdSgd: usdSgd.bps };

  const before = {
    payerEURX: f(e.payerEur), payerwEURX: f(e.payerWEur), reserveEURX: f(e.reserveEur), beneficiaireWSGDX: f(e.benefWSgd),
    beneficiaireETH: formatEther(e.benefEth), composeurUSDX: f(e.composerUsdx), composeurwEURX: f(e.composerWEur),
  };
  log('\n-- balances AVANT --');
  log(`  payeur        EURX ${before.payerEURX}  wEURX ${before.payerwEURX}  (Sepolia)`);
  log(`  reserve       EURX ${before.reserveEURX}  (Arbitrum, RECV_ADAPTER_EUR)`);
  log(`  beneficiaire  wSGDX ${before.beneficiaireWSGDX}  ETH ${before.beneficiaireETH}  (Arbitrum)`);
  log(`  composeur     USDX ${before.composeurUSDX}  wEURX en transit ${before.composeurwEURX}`);
  log(`  pools         direct ${direct.bps?.toFixed(3)} bps, EURX/USDX ${eurUsd.bps?.toFixed(3)} bps, SGDX/USDX ${usdSgd.bps?.toFixed(3)} bps vs reference`);

  const plan = planifier(e);
  log('\n-- plan --');
  for (const et of plan.etapes) log(`  ${et.id.padEnd(20)} ${et.geste}${et.quantite ? ' ' + f(et.quantite) : ''}`);

  // ── execution ──
  const txs = [];
  const ecrit = async (chainId, phase, recuPromesse) => { const r = await recuPromesse; txs.push({ chainId, tx: r.hash, phase }); log(`  ${phase}  tx ${r.hash}`); };
  if (!DRY) {
    log('\n-- execution --');
    for (const et of plan.etapes) {
      if (et.geste === 'rien' || et.geste === 'impossible') continue;
      if (et.id === 'payeur-eurx') await ecrit(11155111, 'refund-payer-eurx', appeler(deployerSep, 'sepolia', eurxSrc, 'mint', [PAYEUR, et.quantite], { libelle: 'mint EURX payeur' }));
      else if (et.id === 'payeur-emballage') {
        // approve puis depositFor, par la clef du payeur : le wEURX se frappe chez le payeur lui-meme.
        const payeurSep = new Wallet(clePayeur, sep);
        await ecrit(11155111, 'approve-payer-eurx', appeler(payeurSep, 'sepolia', new Contract(s.EURX_TokenRep, ERC20, sep), 'approve', [s.wEURX_PolicyWrapper, et.quantite], { libelle: 'approve EURX au wrapper' }));
        await ecrit(11155111, 'wrap-payer-eurx', appeler(payeurSep, 'sepolia', new Contract(s.wEURX_PolicyWrapper, WRAP, sep), 'depositFor', [PAYEUR, et.quantite], { libelle: 'depositFor wEURX payeur', gasLimit: 800_000n }));
      }
      else if (et.id === 'reserve-eurx') await ecrit(421614, 'refund-reserve-eurx', appeler(deployerArb, 'arbitrum', eurxDst, 'mint', [d.RECV_ADAPTER_EUR, et.quantite], { libelle: 'mint EURX reserve' }));
      else if (et.id === 'beneficiaire-gaz') await ecrit(421614, 'fund-beneficiary-gas', envoyer(deployerArb, 'arbitrum', { to: BENEF, value: ETH_DOTATION_BENEFICIAIRE }, { libelle: 'dotation en gaz du beneficiaire', gasLimit: 100_000n }));
      else if (et.id === 'beneficiaire-wsgdx') await ecrit(421614, 'zero-beneficiary-wsgdx', appeler(new Wallet(cleBenef, arb), 'arbitrum', new Contract(d.wSGDX_delivery_PolicyWrapper, WRAP, arb), 'withdrawTo', [BENEF, et.quantite], { libelle: 'withdrawTo wSGDX beneficiaire' }));
    }
  }

  // ── etat APRES (relu si execute) ──
  const after = DRY ? before : {
    payerEURX: f(await lire(() => eurxSrc.balanceOf(PAYEUR), 'EURX payeur')), payerwEURX: f(await lire(() => weurxSrc.balanceOf(PAYEUR), 'wEURX payeur')),
    reserveEURX: f(await lire(() => eurxDst.balanceOf(d.RECV_ADAPTER_EUR), 'EURX reserve')), beneficiaireWSGDX: f(await lire(() => wsgd.balanceOf(BENEF), 'wSGDX beneficiaire')),
    beneficiaireETH: formatEther(await lire(() => arb.getBalance(BENEF), 'ETH beneficiaire')),
    composeurUSDX: before.composeurUSDX, composeurwEURX: before.composeurwEURX,
  };
  if (!DRY) log(`\n-- balances APRES (mesure du ${maintenant()}) --\n  ${JSON.stringify(after)}`);
  if (plan.avertissements.length) { log('\n-- avertissements --'); for (const w of plan.avertissements) log(`  ! ${w}`); }

  const pool = { direct: direct.bps, eurUsd: eurUsd.bps, usdSgd: usdSgd.bps, quoteDirect50: direct.sortie === null ? null : f(direct.sortie), reference: REF };
  console.log('\nPC_FX_RESET=' + JSON.stringify({ at: maintenant(), mode: DRY ? 'dry' : 'live', before, after, pool, txs, warnings: plan.avertissements }));
}

main().catch((e) => { console.error('Fatal:', e.message || e); process.exit(1); });
