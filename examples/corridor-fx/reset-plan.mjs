// Logique PURE du reset du corridor FX (aucun reseau, aucune cle) : plan a partir d'un etat lu, et verification que
// la cle sourcee derive bien de l'adresse du traceur. Testee par reset-plan.test.mjs, appelee par reset.mjs.
import { Wallet } from 'ethers';

export const SEUIL_DERIVE_BPS = 25;
export const ETH_MIN_BENEFICIAIRE = 50_000_000_000_000n;      // 0,00005 ETH : de quoi payer un withdrawTo sur Arbitrum
export const ETH_MIN_PAYEUR = 5_000_000_000_000_000n;          // 0,005 ETH Sepolia : de quoi payer deux transactions
export const ETH_DOTATION_BENEFICIAIRE = 200_000_000_000_000n; // 0,0002 ETH

/** Refuse si la cle ne derive pas de l'adresse attendue (lue du traceur). Rend l'adresse derivee. Un `cle` vide rend null. */
export function verifierCle(cle, attendue, role) {
  if (!cle) return null;
  const derivee = new Wallet(cle).address;
  if (derivee.toLowerCase() !== String(attendue).toLowerCase()) {
    throw new Error(`REFUS : la cle sourcee pour ${role} derive de ${derivee}, le traceur attend ${attendue}. Variable d'environnement perimee ?`);
  }
  return derivee;
}

/** `e` : { montant, payerEur, payerWEur, payerEth, reserveEur, benefWSgd, benefEth, composerUsdx, composerWEur, deployeurEth,
 *          cleBeneficiaire, clePayeur, derives: { direct, eurUsd, usdSgd } (bps, nombres) }
 *  Rend { etapes: [{ id, geste, quantite? }], avertissements: [] }. Une etape `geste` vaut 'rien' quand elle est deja a la cible. */
export function planifier(e) {
  const etapes = [], avertissements = [];
  const manque = (cible, actuel) => (cible > actuel ? cible - actuel : 0n);

  // 1. payeur : le point de depart d'une passe est le payeur EMBALLE (wEURX source) a hauteur du montant, prete a
  //    envoyer. On frappe ce qui manque en EURX (EURX + wEURX deja detenus comptent), puis, avec la clef du payeur,
  //    on emballe (approve puis depositFor) ce qui n'est pas encore en wEURX. Un wEURX en trop n'est pas defait.
  const payeurManque = manque(e.montant, e.payerEur + e.payerWEur);
  etapes.push({ id: 'payeur-eurx', geste: payeurManque > 0n ? 'mint' : 'rien', quantite: payeurManque });
  const aEmballer = manque(e.montant, e.payerWEur);
  if (aEmballer === 0n) etapes.push({ id: 'payeur-emballage', geste: 'rien', quantite: 0n });
  else if (!e.clePayeur) {
    etapes.push({ id: 'payeur-emballage', geste: 'impossible', quantite: aEmballer });
    avertissements.push(`le payeur ne detient que ${e.payerWEur} wei de wEURX pour ${e.montant} voulus : l'emballage (approve puis depositFor) exige sa clef (BANK_FR_PRIVATE_KEY), non fait`);
  } else if ((e.payerEth ?? 0n) < ETH_MIN_PAYEUR) {
    etapes.push({ id: 'payeur-emballage', geste: 'impossible', quantite: aEmballer });
    avertissements.push('le payeur n\'a pas assez d\'ETH Sepolia pour emballer (deux transactions) : emballage non fait');
  } else etapes.push({ id: 'payeur-emballage', geste: 'approve+depositFor', quantite: aEmballer });

  // 2. reserve d'arrivee : EURX >= montant (les deux routes relachent depuis elle).
  const reserveManque = manque(e.montant, e.reserveEur);
  etapes.push({ id: 'reserve-eurx', geste: reserveManque > 0n ? 'mint' : 'rien', quantite: reserveManque });

  // 3. beneficiaire : wSGDX a zero. Exige sa cle ET du gaz natif sur Arbitrum : sinon on le dit, la demo mesure un DELTA.
  if (e.benefWSgd === 0n) etapes.push({ id: 'beneficiaire-wsgdx', geste: 'rien', quantite: 0n });
  else if (!e.cleBeneficiaire) {
    etapes.push({ id: 'beneficiaire-wsgdx', geste: 'impossible', quantite: e.benefWSgd });
    avertissements.push(`le beneficiaire detient ${e.benefWSgd} wei de wSGDX, NON remis a zero (ni forcedTransfer ni burn sur le wrapper OZ4, sa clef BANK_SG1_PRIVATE_KEY est absente) : la demo se lit en DELTA`);
  } else {
    if (e.benefEth < ETH_MIN_BENEFICIAIRE) {
      if (e.deployeurEth < ETH_DOTATION_BENEFICIAIRE * 3n) avertissements.push('le deployeur n\'a pas assez d\'ETH Arbitrum pour doter le beneficiaire en gaz : lecture en DELTA');
      else etapes.push({ id: 'beneficiaire-gaz', geste: 'dotation', quantite: ETH_DOTATION_BENEFICIAIRE });
    }
    etapes.push({ id: 'beneficiaire-wsgdx', geste: 'withdrawTo', quantite: e.benefWSgd });
  }

  // 4. composeur : aucun USDX ne doit y rester (un reste dit qu'une passe du pivot s'est arretee a mi-chemin).
  if (e.composerUsdx > 0n) avertissements.push(`le composeur detient ${e.composerUsdx} wei d'USDX : une passe du pivot s'est arretee en route, a lire avant de rejouer`);
  if (e.composerWEur > 0n) avertissements.push(`le composeur detient ${e.composerWEur} wei de wEURX en transit (refus non rendus) : voir le chemin de retour des fonds refuses`);

  // 5. pools : derive au prix de reference, seuil commun ; au-dela on renvoie vers le calibrateur concerne.
  for (const [nom, bps, runner] of [['direct EURX/SGDX', e.derives.direct, 'calibrate.mjs'], ['pivot EURX/USDX', e.derives.eurUsd, 'calibrate-pivot.mjs'], ['pivot SGDX/USDX', e.derives.usdSgd, 'calibrate-pivot.mjs']]) {
    if (bps === null || bps === undefined) avertissements.push(`pool ${nom} : cotation illisible, derive non mesuree`);
    else if (Math.abs(bps) > SEUIL_DERIVE_BPS) avertissements.push(`pool ${nom} : derive ${bps.toFixed(2)} bps > ${SEUIL_DERIVE_BPS} : re-calibrer par 'node examples/corridor-fx/${runner}'`);
  }
  return { etapes, avertissements };
}
