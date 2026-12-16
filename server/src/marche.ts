// LE MARCHE MORPHO BLUE A PORTE DU CAS 2D, cote chaine (31 octobre). Le proprietaire a choisi un marche Morpho Blue
// sur Hoodi avec une porte devant : la porte (MarketGate) porte l'attestation de chaque partie pour sa jambe, le
// Policy Wrapper la verifie AVANT que le marche soit appele, et la politique de place (MarketVenuePolicy) ne laisse
// le marche deplacer wFUND et wEURX que vers la porte ou depuis elle. Un liquidateur qui appelle le marche
// directement ne deplace rien.
//
// Ce module ne fait que LIRE la chaine et pousser le prix signe : les jambes elles-memes se reglent dans repo.ts,
// avec les signataires et les records des autres cas. Les montants d'une liquidation se lisent sur la porte
// (previewLiquidation, previewWithdrawAll), qui repete l'arithmetique du marche : jamais recalcules ici.
import { Contract, Interface, parseUnits, type Signer, type TransactionReceipt } from 'ethers';
import { synchronised, type Hex } from 'programmable-compliance-toolkit';
import { marche, marcheDeballe, type Marche } from './config.js';
import { provider } from './chaine.js';
import type { PrixSigne } from './repo.js';
import { publicRefusal } from './public-error.js';

const PARAMS = 'tuple(address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)';
export const GATE_ABI = [
  'function lend(uint256 assets, bytes attestation) returns (uint256)',
  'function postCollateral(uint256 assets, bytes attestation)',
  'function borrow(uint256 assets, bytes attestation) returns (uint256)',
  'function withdraw(uint256 shares, uint256 assets, bytes attestation)',
  'function withdrawCollateral(uint256 assets, bytes attestation)',
  'function liquidate(address borrower, uint256 repaidShares, uint256 repaidAssets, uint256 seizedAssets, bytes cashAttestation, bytes collateralAttestation)',
  'function previewLiquidation(address borrower) view returns (uint256 repaidShares, uint256 repaidAssets, uint256 seizedAssets)',
  'function previewWithdrawAll(address account) view returns (uint256 shares, uint256 assets)',
  'function repay(uint256 shares, uint256 assets, bytes attestation)',
  'function previewRepayAll(address borrower) view returns (uint256 shares, uint256 assets)',
  'function health(address borrower) view returns (uint256 debt, uint256 collateral, uint256 maxBorrow, uint256 collateralPrice, bool healthy)',
  `function marketParams() view returns (${PARAMS})`,
  'function lltv() view returns (uint256)',
];
const MORPHO_ABI = [
  'function isAuthorized(address authorizer, address authorized) view returns (bool)',
  'function setAuthorization(address authorized, bool newIsAuthorized)',
  `function liquidate(${PARAMS} marketParams, address borrower, uint256 seizedAssets, uint256 repaidShares, bytes data) returns (uint256, uint256)`,
];
const ORACLE_ABI = [
  'function signedAt() view returns (uint256)',
  'function push(uint256 price36, uint256 signedAt, uint256 nav6, string navCurrency, uint256 eurPerUsd9, address fxSource, uint256 fxBlock, bytes signature)',
];
const ERC20 = ['function allowance(address owner, address spender) view returns (uint256)', 'function approve(address spender, uint256 value) returns (bool)'];

/**
 * Les deux modes de 2D : `wrapped`, le marche des Policy Wrappers (wFUND contre wEURX) que la politique de place ne
 * laisse regler que par sa porte ; `unwrap`, le marche des sous-jacents (FUND contre EURX), ou la porte deballe a
 * l'entree et remballe a la sortie, dans la transaction de chaque jambe. Une operation garde le mode de sa naissance.
 */
export type ModeMarche = 'wrapped' | 'unwrap';
export const modeDe = (r: { market?: { mode?: ModeMarche } }): ModeMarche => r.market?.mode ?? 'wrapped';

/** Le marche du cas 2D dans ce mode, ou une erreur qui le dit : 2D ne se regle jamais de partie a partie en silence. */
export function marcheExige(mode: ModeMarche = 'wrapped'): Marche {
  const m = mode === 'unwrap' ? marcheDeballe() : marche();
  if (!m) throw new Error(mode === 'unwrap'
    ? 'case 2D in the unwrap mode settles through the market of the underlying tokens, and no such tracker is deployed on this chain (scripts/DeployUnwrapMarket.s.sol)'
    : 'case 2D settles through the gated Morpho Blue market, and no market tracker is deployed on this chain (scripts/DeployMarket.s.sol)');
  return m;
}

/** Le Policy Wrapper que les parties deplacent pour le jeton de pret et pour le collateral du marche. */
export const wrappersDuMarche = (m: Marche): { loan: Hex; collateral: Hex } => ({ loan: (m.loanWrapper ?? m.loanToken) as Hex, collateral: (m.collateralWrapper ?? m.collateralToken) as Hex });

/** La position de l'emprunteur telle que le marche la juge : dette, collateral, emprunt maximal, prix lu sur l'oracle. */
export async function santeMarche(m: Marche, emprunteur: Hex) {
  const [debt, collateral, maxBorrow, collateralPrice, healthy] = (await new Contract(m.MarketGate, GATE_ABI, provider).health(emprunteur)) as [bigint, bigint, bigint, bigint, boolean];
  return { debt, collateral, maxBorrow, collateralPrice, healthy };
}

/** Ce qu'une liquidation de toute la dette deplacera, et ce que le preteur et l'emprunteur reprendront ensuite. */
export async function apercuLiquidation(m: Marche, emprunteur: Hex, preteur: Hex) {
  const g = new Contract(m.MarketGate, GATE_ABI, provider);
  const [[repaidShares, repaidAssets, seizedAssets], [lenderShares, lenderAssets], h] = await Promise.all([
    g.previewLiquidation(emprunteur) as Promise<[bigint, bigint, bigint]>,
    g.previewWithdrawAll(preteur) as Promise<[bigint, bigint]>,
    santeMarche(m, emprunteur),
  ]);
  return { repaidShares: repaidShares.toString(), repaidAssets: repaidAssets.toString(), seizedAssets: seizedAssets.toString(), lenderShares: lenderShares.toString(), lenderAssets: lenderAssets.toString(), rest: (h.collateral - seizedAssets).toString() };
}

/**
 * Ce que le rachat a l'echeance deplacera : toute la dette de l'emprunteur (ses parts, ce qu'elles coutent), tout son
 * collateral, et ce que le preteur retirera ensuite. Lu sur la porte, qui repete l'arithmetique du marche ; sans IRM
 * (irm zero), la dette est le montant prete, sans interet.
 */
export async function apercuCloture(m: Marche, emprunteur: Hex, preteur: Hex) {
  const g = new Contract(m.MarketGate, GATE_ABI, provider);
  const [[repaidShares, repaidAssets], [lenderShares, lenderAssets], h] = await Promise.all([
    g.previewRepayAll(emprunteur) as Promise<[bigint, bigint]>,
    g.previewWithdrawAll(preteur) as Promise<[bigint, bigint]>,
    santeMarche(m, emprunteur),
  ]);
  return { repaidShares: repaidShares.toString(), repaidAssets: repaidAssets.toString(), collateral: h.collateral.toString(), lenderShares: lenderShares.toString(), lenderAssets: lenderAssets.toString() };
}

/** Le prix signe du service, mis sur l'oracle du marche : n'importe quelle partie le relaie, seule la signature compte. */
export async function pousserPrix(m: Marche, signer: Signer, p: PrixSigne): Promise<TransactionReceipt | null> {
  if (!p.nav || !p.fx) throw new Error('the market oracle takes a price signed from a NAV and an on-chain rate');
  const o = new Contract(m.SignedPriceOracle, ORACLE_ABI, signer);
  if ((await o.signedAt()) >= BigInt(p.signedAt)) return null; // deja pousse, ou plus recent sur la chaine
  const r = (await (await o.push(p.price36, p.signedAt, parseUnits(p.nav.value, 6), p.nav.currency, parseUnits(p.fx.eurPerUsd, 9), p.fx.source, p.fx.block, p.signature)).wait()) as TransactionReceipt;
  await synchronised(signer, r);
  // un noeud du pool en retard lirait l'ancien prix au calcul de gaz suivant : attendre que la chaine le dise
  for (let i = 0; i < 30 && (await new Contract(m.SignedPriceOracle, ORACLE_ABI, provider).signedAt()) < BigInt(p.signedAt); i++) await new Promise((x) => setTimeout(x, 1000));
  return r;
}

/** Une fois par partie : la porte autorisee a prendre ses jetons (allowance), et a agir pour elle dans le marche. */
export async function preparerPartie(m: Marche, signer: Signer, wrapper: Hex | null, autoriserMarche: boolean): Promise<{ what: string; receipt: TransactionReceipt }[]> {
  const fait: { what: string; receipt: TransactionReceipt }[] = [];
  const moi = (await signer.getAddress()) as Hex;
  if (wrapper) {
    const w = new Contract(wrapper, ERC20, signer);
    if ((await w.allowance(moi, m.MarketGate)) === 0n) {
      const r = await synchronised(signer, (await (await w.approve(m.MarketGate, 2n ** 256n - 1n)).wait()) as TransactionReceipt);
      for (let i = 0; i < 30 && (await new Contract(wrapper, ERC20, provider).allowance(moi, m.MarketGate)) === 0n; i++) await new Promise((x) => setTimeout(x, 1000));
      fait.push({ what: 'approval', receipt: r });
    }
  }
  if (autoriserMarche) {
    const mo = new Contract(m.Morpho, MORPHO_ABI, signer);
    if (!(await mo.isAuthorized(moi, m.MarketGate))) {
      const r = await synchronised(signer, (await (await mo.setAuthorization(m.MarketGate, true)).wait()) as TransactionReceipt);
      for (let i = 0; i < 30 && !(await new Contract(m.Morpho, MORPHO_ABI, provider).isAuthorized(moi, m.MarketGate)); i++) await new Promise((x) => setTimeout(x, 1000));
      fait.push({ what: 'market-authorization', receipt: r });
    }
  }
  return fait;
}

/**
 * LE TEMOIN DU CONTOURNEMENT : un liquidateur qui irait au marche sans passer par la porte. Simule (eth_call), jamais
 * envoye : le marche verse le collateral au liquidateur, le wrapper refuse ce mouvement (politique de place), et
 * l'appel du marche revient en erreur. Le refus est lu, decode, et devient un record.
 */
export async function appelDirectSimule(m: Marche, liquidateur: Hex, emprunteur: Hex): Promise<{ refused: boolean; reason: string }> {
  const g = new Contract(m.MarketGate, GATE_ABI, provider);
  const [params, [repaidShares, , seized]] = await Promise.all([g.marketParams() as Promise<unknown>, g.previewLiquidation(emprunteur) as Promise<[bigint, bigint, bigint]>]);
  const data = new Interface(MORPHO_ABI).encodeFunctionData('liquidate', [params, emprunteur, 0n, repaidShares, '0x']);
  try {
    await provider.call({ from: liquidateur, to: m.Morpho, data });
    return { refused: false, reason: 'the market accepted the direct call' };
  } catch (e) {
    // Morpho ne rend que « transfer reverted » : la raison du wrapper se lit en lui demandant le meme mouvement, au
    // nom du marche (le collateral saisi, du marche au liquidateur).
    const marche = publicRefusal(e).reason;
    const t = new Interface(['function transfer(address to, uint256 value) returns (bool)']).encodeFunctionData('transfer', [liquidateur, seized]);
    let wrapper = 'the wrapper accepted the movement';
    try { await provider.call({ from: m.Morpho, to: m.collateralToken, data: t }); } catch (e2) { wrapper = publicRefusal(e2).reason; }
    return { refused: true, reason: `${marche}; asked to pay the seized collateral to this liquidator, the Policy Wrapper answers the market: ${wrapper}` };
  }
}

/** Un appel a la porte, repris quand le calcul de gaz tombe sur un noeud du pool qui n'a pas encore l'etat precedent. */
// LA MARGE DE GAZ (31 octobre, premier essai en direct) : la porte stocke l'attestation (setContext, 1,5 ko, environ
// 1,1 M de gaz) puis le wrapper la verifie (P-256) ; l'estimation du noeud a laisse le retour du reste du collateral a
// court de gaz sur le transfert sous politique. Chaque appel a la porte part avec moitie plus que l'estimation.
export async function appelPorte(signer: Signer, m: Marche, fn: string, args: unknown[]): Promise<TransactionReceipt> {
  const g = new Contract(m.MarketGate, GATE_ABI, signer);
  for (let i = 0; ; i++) {
    try {
      const f = g.getFunction(fn);
      const est = await f.estimateGas(...args);
      return await synchronised(signer, (await (await f(...args, { gasLimit: est * 3n / 2n + 100_000n })).wait()) as TransactionReceipt);
    }
    catch (e) {
      // une transaction minee et revenue en erreur ne se rejoue pas ; un calcul de gaz refuse, si (4 s, six fois)
      if ((e as { receipt?: unknown }).receipt || i === 5) throw e;
      await new Promise((x) => setTimeout(x, 4000));
    }
  }
}
