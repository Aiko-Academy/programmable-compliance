// LES QUATRE CAS DE LA DEMONSTRATION, NOMMES UNE FOIS (proprietaire, 21 septembre : « il y a 2 cas de
// cross-border fund transfer, depot tokenise compense en CBDC et stablecoin, et 2 cas de cross-border repo,
// avec EUTBL et FUND ; annoncer ou montrer cas par cas sur les ecrans concept et l'UI de saisie »).
//
// Deux cas d'usage, deux cas chacun : 1A et 1B sont les deux formes du transfert, 2A et 2B les deux formes du
// repo. Un ecran de saisie annonce SON cas en tete, et laisse passer aux trois autres. Les codes A et B du
// repo sont ceux de l'API du service (`variant`), inchanges ; le prefixe 1 ou 2 est celui du cas d'usage.
// La page de concept et le storyboard reprennent ces libelles mot pour mot. Tout chemin vers un cas (ecran
// de saisie, page de concept en direct) se derive d'ici : la barre, l'accueil et l'en-tete de cas n'ecrivent
// aucune URL a la main.
export type Code = '1A' | '1B' | '2A' | '2B' | '2C' | '2D';
export interface Cas { code: Code; usecase: string; titre: string; court: string; detail: string; chemin: string; variant?: 'A' | 'B' | 'C' | 'D'; concept: string }

export const CAS: Cas[] = [
  { code: '1A', usecase: 'Use case 1 · Cross-border fund transfer', titre: 'tokenised deposit, settled in cash tokens', court: 'transfer',
    detail: 'French FI to Singapore FI, four legs: a tokenised deposit wrapped, settled in wholesale cash tokens across the two ledgers, delivered as a tokenised deposit', chemin: '/transfer', concept: 'transfer' },
  { code: '1B', usecase: 'Use case 1 · Cross-border fund transfer', titre: 'stablecoins, on the public network', court: 'stablecoins',
    detail: 'French FI to Singapore FI through an FX dealer, EURX in and SGDX out: two legs under policy, directly on the public network, no bridge and no cash-token ledger', chemin: '/stablecoin', concept: 'stablecoin' },
  { code: '2A', usecase: 'Use case 2 · Cross-border repo', titre: 't-EUTBL collateral, closed at maturity', court: 'repo',
    detail: 'French FI borrows Singapore dollars against wtEUTBL, a tokenised euro money market fund: re-evaluated and repurchased at maturity', chemin: '/repo', variant: 'A', concept: 'repo-close' },
  { code: '2B', usecase: 'Use case 2 · Cross-border repo', titre: 'FUND collateral, liquidated on a price fall', court: 'repo',
    detail: 'Singapore FI borrows euros against wFUND, a tokenised money market fund: the price falls below the threshold and only the named liquidator gets through', chemin: '/repo', variant: 'B', concept: 'repo-liquidation' },
  // Le repo sur deux registres (30 octobre) : le fonds reste sur Ethereum, la monnaie est sur le registre prive.
  { code: '2C', usecase: 'Use case 2 · Cross-border repo', titre: 'FUND on Ethereum, euro on a private ledger, liquidated', court: 'repo two ledgers',
    detail: 'Singapore FI borrows euros on the private ledger, in wholesale cash tokens or in a tokenised deposit, against wFUND on Ethereum: the price, the NAV in dollars times the EUR/USD rate read on chain, falls below the threshold and only the named liquidator gets through, one leg on each ledger', chemin: '/repo', variant: 'C', concept: 'repo-ledgers' },
  // Tout sur Ethereum (30 octobre), par un marche Morpho Blue a porte (31 octobre) : FUND contre un stablecoin.
  { code: '2D', usecase: 'Use case 2 · Cross-border repo', titre: 'FUND against a stablecoin, through a gated Morpho Blue market, liquidated', court: 'repo Morpho Blue',
    detail: 'Singapore FI borrows EURX, a stablecoin, against wFUND, both on Ethereum, through a gated Morpho Blue market: each leg carries its Compliance Attestation to the gate, checked before the market moves; the price, the NAV in dollars times the EUR/USD rate read on chain, falls below the threshold and only the named liquidator gets through', chemin: '/repo', variant: 'D', concept: 'repo-market' },
];

const PAR_CODE = Object.fromEntries(CAS.map((c) => [c.code, c])) as Record<Code, Cas>;
export const casDe = (code: Code): Cas => PAR_CODE[code];
/** Le cas du repo pour une variante de l'API : A vaut 2A, B vaut 2B, C vaut 2C, D vaut 2D. */
export const casDeVariante = (v: 'A' | 'B' | 'C' | 'D'): Cas => casDe(v === 'D' ? '2D' : v === 'C' ? '2C' : v === 'B' ? '2B' : '2A');
/** Le libelle court d'un cas, tel que l'oeil-de-boeuf d'un ecran le porte : « Case 1A · tokenised deposit, settled in cash tokens ». */
export const libelle = (c: Cas) => `Case ${c.code} · ${c.titre}`;
/** Le chemin de l'ecran de saisie d'un cas dans l'application ; les deux cas du repo partagent l'ecran et se distinguent par ?case=. */
export const cheminDe = (c: Cas) => (c.variant ? `${c.chemin}?case=${c.variant}` : c.chemin);
/** Le chemin de la page de concept en direct d'un cas, relatif a la racine servie. */
export const conceptDe = (c: Cas) => `concept/${c.concept}?live`;
