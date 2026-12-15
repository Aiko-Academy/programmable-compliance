// Le cas d'usage 2, le repo tokenise, cote service (lot 6) : deux variantes, A (French FI apporte wtEUTBL,
// Singapore FI prete wCBDC-SGD) et B (Singapore FI apporte wFUND, French FI prete wCBDC-EUR, un
// liquidateur identifie nomme dans l'enveloppe). Chaque jambe est un transfert sous politique sur son
// Policy Wrapper, avec sa propre Compliance Attestation ; la position (dette courue, prix signe, LTV, seuil)
// est tenue par le service et reevaluee a la cloture et a la liquidation. Le prix de reference est signe
// par une cle du service, hors registre, son condense dans le record.
//
// Pourquoi pas Midnight ici : un Policy Wrapper consomme le contexte de `msg.sender`, et un pool qui
// execute `transferFrom` lui-meme ne peut jamais presenter une attestation. Le pool viendra quand le contexte
// pourra etre porte par le detenteur ; les ecrans et les records ne changeront pas.
//
// La variante C (30 octobre) est le repo sur deux registres : Singapore FI apporte wFUND sur Ethereum
// (Hoodi), French FI prete wtEUR, un euro tokenise hypothetique, sur le registre prive (Shared Ledger).
// Chaque jambe porte sa chaine ; les deux registres ne partagent aucune transaction, les jambes se reglent
// l'une apres l'autre et l'ecart entre elles est un record. Le prix en euros est la VL signee en dollars fois
// le taux EUR/USD lu sur l'OnchainFXProvider deploye, au bloc de la lecture.
import { Router } from 'express';
import { AbiCoder, Contract, JsonRpcProvider, MaxUint256, NonceManager, Wallet, formatUnits, keccak256, parseUnits } from 'ethers';
import { createECDH } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildEnvelope, hashEnvelope, enrich, readPolicyVersion, buildAttestation, describeRefusal, transferUnderPolicy, wrap,
  type ComplianceAttestation, type TransactionEnvelope, type Hex, type Leg,
} from 'programmable-compliance-toolkit';
import { CHAIN_ID, CHAINE_CASH_2C, DONNEES, LIQUIDATEUR_FI, RPC, VARIANTES_JEU_REPO, cleDe, explorateurTx, jeuRepoPose, keyVariableOf, nomDeChaine, rpcDe, socle, sourceFx, wrappers, parties, type JeuDePortefeuilles } from './config.js';
import { isPrivateKey, keyFrom } from './private-key.js';
import { appelDirectSimule, appelPorte, apercuCloture, apercuLiquidation, marcheExige, modeDe, pousserPrix, preparerPartie, santeMarche, wrappersDuMarche, type ModeMarche } from './marche.js';
import { provider, providerDe, lireParties, lireWrapper, soldes, KYB, domaineDeLiaison, separateurAttestation, type WrapperLu } from './chaine.js';
import { Collection } from './magasin.js';
import { fournisseurPour, refusGaz } from './gaz.js';
import { ExampleRulesEngine, libelle } from './regles.js';
import { diffuser } from './evenements.js';
import { noter, records } from './transfert.js';

export type Variante = 'A' | 'B' | 'C' | 'D';
/**
 * Les couples du plan : cash et collateral par symbole, roles par code de partie, monnaie du prix ; `frame` le cadre
 * GMRA de la variante (un par variante d'un meme couple de parties : un numero d'operation ne vaut que dans son
 * cadre) ; `cashChain` la chaine du cash quand ce n'est pas la chaine servie ; `cashOptions` les actifs de
 * reglement au choix ; `nav` la VL d'ou le prix se deduit.
 */
export interface VarianteRepo { cash: string; collateral: string; borrower: string; lender: string; liquidator?: string; currency: string; defaultPrice: string; label: string; frame: string; cashChain?: number; cashOptions?: { symbol: string; label: string }[]; nav?: { currency: string; defaultValue: string }; market?: string }
export const VARIANTES: Record<Variante, VarianteRepo> = {
  // Les libelles sont ceux des cas 2A a 2D de la demonstration (app/src/cas.ts, page de concept, storyboard).
  A: { cash: 'wCBDC-SGD', collateral: 'wtEUTBL', borrower: 'FRBK', lender: 'SGBK', currency: 'SGD', defaultPrice: '1.4885', frame: '0001', label: 'case 2A, French FI borrows SGD against wtEUTBL, closed at maturity' },
  B: { cash: 'wCBDC-EUR', collateral: 'wFUND', borrower: 'SGBK', lender: 'FRBK', liquidator: LIQUIDATEUR_FI, currency: 'EUR', defaultPrice: '98.44', frame: '0001', label: 'case 2B, Singapore FI borrows EUR against wFUND, liquidated on a price fall' },
  // 2C : l'euro sur le registre prive, en monnaie de banque centrale de gros ou en depot tokenise, au choix.
  C: { cash: 'wtEUR-CB', collateral: 'wFUND', borrower: 'SGBK', lender: 'FRBK', liquidator: LIQUIDATEUR_FI, currency: 'EUR', defaultPrice: '', frame: '0002', cashChain: CHAINE_CASH_2C,
    cashOptions: [{ symbol: 'wtEUR-CB', label: 'wholesale cash tokens (hypothetical)' }, { symbol: 'wtEUR-TD', label: 'tokenised deposit of the French FI (hypothetical)' }],
    nav: { currency: 'USD', defaultValue: '107.00' }, label: 'case 2C, Singapore FI borrows euros on a private ledger, wholesale cash tokens or tokenised deposit, against wFUND on Ethereum, liquidated on a price fall' },
  // 2D : tout sur Ethereum : FUND contre un stablecoin, EURX, par un marche Morpho Blue a porte (31 octobre).
  D: { cash: 'wEURX', collateral: 'wFUND', borrower: 'SGBK', lender: 'FRBK', liquidator: LIQUIDATEUR_FI, currency: 'EUR', defaultPrice: '', frame: '0003',
    nav: { currency: 'USD', defaultValue: '107.00' }, market: 'Morpho Blue',
    label: 'case 2D, Singapore FI borrows EURX, a stablecoin, against wFUND, everything on Ethereum, through a gated Morpho Blue market, liquidated on a price fall' },
};
const chaineDuCash = (v: Variante) => VARIANTES[v].cashChain ?? CHAIN_ID;

/** Le prix signe ; pour 2C, ses deux entrees : la VL du fonds et le taux lu sur la source de change, au bloc. */
export interface Fx { pair: string; eurPerUsd: string; source: Hex; chainId: number; block: number; quotedUsd: string; eurIn: string }
export interface PrixSigne { value: string; currency: string; price36: string; scale: string; signer: Hex; signedAt: number; signature: Hex; hash: Hex; block?: number; nav?: { value: string; currency: string }; fx?: Fx }
export interface Attestee { leg: string; attestation: ComplianceAttestation & { labels: Record<string, string> }; wrapper: Hex; symbol: string; from: Hex; to: Hex; amount: string; settledTx?: Hex; chainId?: number }
/** `phase` rattache la jambe a une etape du concept : wrap, open, close, liquidation ; `leg` la jambe (cash, collateral). */
export interface JambeReglee { name: string; tx: Hex; explorer: string; block?: number; chainId?: number; chaine?: string; attestation?: string; phase?: string; leg?: string }
export interface Repo {
  id: string; // le cadre GMRA et le numero d'operation
  uetr: Hex; createdAt: string; variant: Variante;
  status: 'constructed' | 'evaluated' | 'rejected' | 'further-handling' | 'refused' | 'open' | 'closed' | 'liquidated';
  borrower: string; lender: string; liquidator?: string;
  cash: { wrapper: Hex; symbol: string; decimals: number; amount: string; units: string; chainId?: number };
  collateral: { wrapper: Hex; symbol: string; decimals: number; quantity: string; units: string; chainId?: number };
  rateBps: number; lltvBps: number; initialLtvBps: number; maturity: string; openedAt?: number;
  price: PrixSigne;
  envelope: TransactionEnvelope; envelopeHash: Hex;
  evidence: { wallet: Hex; ccid: Hex; credentialValid: boolean; lei?: string }[];
  attestations: Attestee[];
  legs: JambeReglee[];
  refusal?: { policy?: Hex; reason: string; leg: string };
  liquidation?: { trigger?: { time: string; ltvBps: number; record: string }; attempts: { liquidator: string; wallet: Hex; outcome: string; time: string; record: string }[] };
  /** Cas 2C et 2D : 'repo' quand l'operation est construite sur les portefeuilles du repo (31 octobre). */
  wallets?: JeuDePortefeuilles;
  /** Cas 2D : le marche Morpho Blue et sa porte ; a la liquidation, les montants lus sur la porte avant d'attester. */
  market?: { Morpho: Hex; MarketGate: Hex; SignedPriceOracle: Hex; marketId: Hex; mode?: ModeMarche; liquidation?: { repaidShares: string; repaidAssets: string; seizedAssets: string; lenderShares: string; lenderAssets: string; rest: string }; close?: { repaidShares: string; repaidAssets: string; collateral: string; lenderShares: string; lenderAssets: string } };
  /** Cas 2C : pour chaque reglement en deux temps, les deux jambes et les secondes entre leurs blocs. */
  crossLedgerGaps?: { phase: string; first: { leg: string; chainId: number; block: number; tx: Hex }; second: { leg: string; chainId: number; block: number; tx: Hex }; seconds: number; between: string }[];
}

export const repos = new Collection<Repo>('repos');
const compteur = new Map<string, number>();

/**
 * REPARATION DU 30 OCTOBRE, une fois. Le premier repo 2C a recu GMRA-SGBK-FRBK-0001/0001, l'id du premier repo 2B
 * (14 septembre) : les numeros etaient comptes par variante dans un cadre partage. Le magasin ajoute une ligne par
 * ecriture et garde la derniere, rien n'est perdu : l'operation 2C passe dans son cadre (0002) avec ses records,
 * la derniere ligne 2B de l'id est reecrite pour regagner, et un record dit la correction. Idempotente.
 */
function reparerCollision20261030(): void {
  const ANCIEN = 'GMRA-SGBK-FRBK-0001/0001', NOUVEAU = 'GMRA-SGBK-FRBK-0002/0001';
  const c = repos.get(ANCIEN);
  if (!c || c.variant !== 'C' || repos.get(NOUVEAU)) return;
  const b = repos.historique(ANCIEN).filter((x) => x.variant === 'B').at(-1);
  if (!b) return;
  const recs = records.all().filter((x) => x.transactionOrEventId === ANCIEN && x.time >= c.createdAt);
  repos.put({ ...c, id: NOUVEAU });
  for (const x of recs) records.put({ ...x, transactionOrEventId: NOUVEAU });
  repos.put(b);
  noter({ actionType: 'record-correction', transactionOrEventId: NOUVEAU, affectedObject: `Repo ${NOUVEAU}`, actor: 'service',
    outcome: `created on ${c.createdAt} as ${ANCIEN}, the id of the case 2B repo of ${b.createdAt} (operation numbers were counted per variant in a shared frame); moved to frame 0002 with its ${recs.length} records; its envelope keeps the frame it was signed with; ${ANCIEN} is the case 2B repo again` });
}
reparerCollision20261030();

const ZERO = '0x0000000000000000000000000000000000000000' as Hex;
const objet = (r: Repo) => `Repo ${r.id}`;

/** True when `cle` (0x and 64 hex digits) is a secp256k1 private key, in [1, n - 1]: node:crypto (OpenSSL) decides, by
 *  its error code, so no curve library's message is relied on (isP256PrivateKey in regles.ts does the same for P-256). */
const isSecp256k1PrivateKey = (cle: string): boolean => {
  try { createECDH('secp256k1').setPrivateKey(Buffer.from(cle.slice(2), 'hex')); return true; } catch (e) {
    if ((e as { code?: unknown }).code === 'ERR_CRYPTO_INVALID_KEYTYPE') return false;
    throw e;
  }
};

/** Le prix de reference, signe par la cle d'oracle du service (secp256k1, nee dans server/data/). */
export function oracle(): Wallet {
  mkdirSync(DONNEES, { recursive: true });
  const f = join(DONNEES, 'oracle.key');
  // a missing key is created with flag 'wx' (O_CREAT|O_EXCL), so a symbolic link at the path is never followed: a link
  // that resolves to no file is refused and left as it is, its path not named; when another writer creates the path in
  // the window, a regular file is read as if it had been found, anything else is refused
  const notAFile = 'the oracle key file (oracle.key under PC_DATA_DIR) is not a regular file (a symbolic link to no file, or another entry): no key is created through it, and it is left as it is';
  const st = lstatSync(f, { throwIfNoEntry: false });
  if (st?.isSymbolicLink() && !existsSync(f)) throw new Error(notAFile);
  if (!st) {
    try { writeFileSync(f, Wallet.createRandom().privateKey + '\n', { mode: 0o600, flag: 'wx' }); } catch (e) {
      if ((e as { code?: unknown }).code !== 'EEXIST') throw e;
      if (!lstatSync(f, { throwIfNoEntry: false })?.isFile()) throw new Error(notAFile);
    }
  }
  const cle = readFileSync(f, 'utf8').trim();
  // refused before ethers reads it (its error echoes the value), out of the secp256k1 range too (ethers' curve library
  // is not asked); the file is left as it is, for its owner to look at
  if (!isPrivateKey(cle) || !isSecp256k1PrivateKey(cle)) throw new Error('the oracle key file (oracle.key under PC_DATA_DIR) is not a private key (0x and 64 hex digits expected; its content is not shown)');
  return new Wallet(cle);
}
/** L'echelle de Morpho : prix en unites du pret pour une unite de collateral, fois 1e36. */
function echelle(decLoan: number, decColl: number): bigint { return 10n ** BigInt(36 + decLoan - decColl); }
async function signerPrix(value: string, currency: string, collateral: Hex, decLoan: number, decColl: number, entrees?: { nav: { value: string; currency: string }; fx: Fx }): Promise<PrixSigne> {
  const v6 = parseUnits(Number(value).toFixed(6), 6); // le prix a six decimales, en entier
  const price36 = v6 * echelle(decLoan, decColl) / 10n ** 6n;
  const signedAt = Math.floor(Date.now() / 1000);
  // Avec ses entrees, le condense les couvre aussi : la VL, le taux, la source et le bloc de la lecture.
  const hash = (entrees
    ? keccak256(AbiCoder.defaultAbiCoder().encode(['address', 'uint256', 'uint256', 'string', 'uint256', 'string', 'uint256', 'address', 'uint256'],
      [collateral, price36, signedAt, currency, parseUnits(entrees.nav.value, 6), entrees.nav.currency, parseUnits(entrees.fx.eurPerUsd, 9), entrees.fx.source, entrees.fx.block]))
    : keccak256(AbiCoder.defaultAbiCoder().encode(['address', 'uint256', 'uint256', 'string'], [collateral, price36, signedAt, currency]))) as Hex;
  const w = oracle();
  const signature = (await w.signMessage(Buffer.from(hash.slice(2), 'hex'))) as Hex;
  let block: number | undefined;
  try { block = await provider.getBlockNumber(); } catch { /* le bloc n'est qu'un repere */ }
  return { value: Number(value).toFixed(4), currency, price36: price36.toString(), scale: echelle(decLoan, decColl).toString(), signer: w.address as Hex, signedAt, signature, hash, block, ...(entrees ?? {}) };
}

/**
 * LE PRIX EN EUROS DE 2C : la VL en dollars fois le taux EUR/USD de l'OnchainFXProvider, lu au bloc de la lecture
 * (quoteBest : les euros a apporter pour 1 000 dollars). Un taux qui bouge suffit a deplacer la LTV, comme une VL
 * qui baisse. Pas de route : le fournisseur rend MaxUint256, et le service refuse de signer un prix.
 */
async function prixDepuisVl(navUsd: string): Promise<{ value: string; fx: Fx }> {
  const src = sourceFx();
  if (!src) throw new Error('no FX source tracker (deployments/<chain>-fx-source.json)');
  const p = providerDe(src.chainId);
  const erc = ['function decimals() view returns (uint8)'];
  const [dEur, dUsd, block] = await Promise.all([new Contract(src.EUR, erc, p).decimals(), new Contract(src.USD, erc, p).decimals(), p.getBlockNumber()]);
  const usd = parseUnits('1000', Number(dUsd));
  const [eurIn] = (await new Contract(src.OnchainFXProvider, ['function quoteBest(address,address,uint256) view returns (uint256,bool)'], p).quoteBest(src.EUR, src.USD, usd, { blockTag: block })) as [bigint, boolean];
  if (eurIn === MaxUint256) throw new Error(`no EUR/USD route on the FX provider ${src.OnchainFXProvider} at block ${block}`);
  const echEur = 10n ** BigInt(dEur);
  const eurPerUsd9 = eurIn * 10n ** 9n / (1000n * echEur);
  const value6 = parseUnits(Number(navUsd).toFixed(6), 6) * eurIn / (1000n * echEur);
  return {
    value: formatUnits(value6, 6),
    fx: { pair: 'EUR/USD', eurPerUsd: formatUnits(eurPerUsd9, 9), source: src.OnchainFXProvider, chainId: src.chainId, block, quotedUsd: '1000', eurIn: formatUnits(eurIn, Number(dEur)) },
  };
}
async function signerPrixC(r: { collateral: Hex; decLoan: number; decColl: number; currency: string }, navUsd: string): Promise<PrixSigne> {
  const { value, fx } = await prixDepuisVl(navUsd);
  return signerPrix(value, r.currency, r.collateral, r.decLoan, r.decColl, { nav: { value: Number(navUsd).toFixed(4), currency: 'USD' }, fx });
}
const prixDecrit = (p: PrixSigne) => p.nav && p.fx
  ? `${p.value} ${p.currency} = NAV ${p.nav.value} ${p.nav.currency} x ${p.fx.eurPerUsd} ${p.fx.pair} (FX provider ${p.fx.source.slice(0, 10)}, ${nomDeChaine(p.fx.chainId)} block ${p.fx.block})`
  : `${p.value} ${p.currency}`;

/** La dette courue au taux du repo, ACT/360 sur les jours calendaires entiers depuis l'ouverture, en unites du cash. */
export function dette(r: Repo, at = Math.floor(Date.now() / 1000)): bigint {
  const cash = BigInt(r.cash.units);
  // 2D : la dette est celle du marche, qui n'a pas d'IRM (irm zero) ; un interet compte ici serait un montant que le
  // marche ne demande pas, et le rachat rembourse ce que la porte lit (previewRepayAll).
  if (!r.openedAt || r.market) return cash;
  const jours = BigInt(Math.max(0, Math.floor(at / 86400) - Math.floor(r.openedAt / 86400)));
  return cash + cash * BigInt(r.rateBps) * jours / (10000n * 360n);
}
/** La sante : valeur du collateral au prix signe, LTV, seuil. */
export function sante(r: Repo) {
  const value = BigInt(r.collateral.units) * BigInt(r.price.price36) / 10n ** 36n; // en unites du cash
  const d = dette(r);
  const ltvBps = value === 0n ? 0 : Number(d * 10000n / value);
  const days = r.openedAt ? Math.max(0, Math.floor(Date.now() / 1000 / 86400) - Math.floor(r.openedAt / 86400)) : 0;
  return { collateralValue: formatUnits(value, r.cash.decimals), debt: formatUnits(d, r.cash.decimals), debtUnits: d.toString(), accruedDays: days, ltvBps, lltvBps: r.lltvBps, isHealthy: ltvBps <= r.lltvBps };
}

export const routeur = Router();

/** M5 : l'enveloppe du repo, deux ou trois Party Packets, les donnees Travel Rule hors registre. */
routeur.post('/api/repo', async (req, res) => {
  try {
    const b = req.body as { variant: Variante; collateralQuantity: string; rate?: string; maturity?: string; price?: string; nav?: string; cash?: string; initialLtvBps?: number; lltvBps?: number; liquidator?: string; marketMode?: string };
    // the maturity is a calendar date or nothing (2026-11-23, security T04: a free string reached the records an agent reads)
    if (b.maturity !== undefined && !(typeof b.maturity === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.maturity) && !Number.isNaN(Date.parse(`${b.maturity}T00:00:00Z`)) && new Date(`${b.maturity}T00:00:00Z`).toISOString().slice(0, 10) === b.maturity)) {
      res.status(400).json({ error: 'maturity must be a date, YYYY-MM-DD' }); return;
    }
    const s = socle();
    if (!s) { res.status(503).json({ error: `no pack deployment for chain ${CHAIN_ID}` }); return; }
    const v = VARIANTES[b.variant];
    if (!v) { res.status(400).json({ error: 'variant must be A, B, C or D' }); return; }
    // L'actif de reglement : celui de la variante, ou l'un de ses choix (2C : CBDC de gros ou depot tokenise).
    const cashSym = b.cash ? v.cashOptions?.find((o) => o.symbol === b.cash)?.symbol : v.cash;
    if (!cashSym) { res.status(400).json({ error: `cash must be one of ${(v.cashOptions ?? []).map((o) => o.symbol).join(', ') || v.cash}` }); return; }
    // 2C et 2D sur leurs propres portefeuilles, quand the host les porte ; l'operation garde le jeu avec lequel elle est nee.
    const jeu: JeuDePortefeuilles = VARIANTES_JEU_REPO.includes(b.variant) && jeuRepoPose() ? 'repo' : 'commun';
    const ps = await lireParties(jeu);
    const borrower = ps.find((p) => p.code === v.borrower), lender = ps.find((p) => p.code === v.lender);
    const chCash = chaineDuCash(b.variant);
    const wc = wrappers(chCash).find((x) => x.symbol === cashSym), wk = wrappers().find((x) => x.symbol === v.collateral);
    if (!borrower || !lender || !wc || !wk) { res.status(400).json({ error: `variant ${b.variant} needs ${v.borrower}, ${v.lender}, ${cashSym} on ${nomDeChaine(chCash)} and ${v.collateral} on ${nomDeChaine(CHAIN_ID)}` }); return; }
    const [cash, coll] = await Promise.all([lireWrapper(wc.PolicyWrapper, chCash), lireWrapper(wk.PolicyWrapper)]);
    const price = v.nav
      ? await signerPrixC({ collateral: coll.address, decLoan: cash.decimals, decColl: coll.decimals, currency: v.currency }, b.nav ?? v.nav.defaultValue)
      : await signerPrix(b.price ?? v.defaultPrice, v.currency, coll.address, cash.decimals, coll.decimals);
    const initialLtvBps = b.initialLtvBps ?? 9350, lltvBps = b.lltvBps ?? 9650;
    // 2D : le marche a porte, ses deux jetons doivent etre ceux du repo (le traceur fait foi, jamais un symbole). Le
    // mode (18 novembre) : le marche des wrappers, ou celui des sous-jacents ou la porte deballe et remballe a la volee.
    if (b.marketMode && !['wrapped', 'unwrap'].includes(b.marketMode)) { res.status(400).json({ error: 'marketMode must be wrapped or unwrap' }); return; }
    const mode: ModeMarche = v.market && b.marketMode === 'unwrap' ? 'unwrap' : 'wrapped';
    const m = v.market ? marcheExige(mode) : null;
    const mw = m ? wrappersDuMarche(m) : null;
    if (m && mw && (mw.loan.toLowerCase() !== cash.address.toLowerCase() || mw.collateral.toLowerCase() !== coll.address.toLowerCase())) {
      res.status(409).json({ error: `the market ${m.marketId} lends ${m.loanToken} against ${m.collateralToken}, through the wrappers ${mw.loan} and ${mw.collateral}, not ${cash.symbol} against ${coll.symbol}` }); return;
    }
    const collUnits = parseUnits(String(b.collateralQuantity), coll.decimals);
    const cashUnits = collUnits * BigInt(price.price36) / 10n ** 36n * BigInt(initialLtvBps) / 10000n;
    // Le liquidateur : la partie nommee (identifiee), ou une adresse que l'Identity Manager ne connait pas.
    let liquidator: { code: string; nom: string; wallet: Hex; pays: string; bic: string; lei?: string } | undefined;
    if (b.liquidator === 'unidentified') liquidator = { code: 'UNKNOWN', nom: 'Unidentified liquidator', wallet: Wallet.createRandom().address as Hex, pays: 'XX', bic: 'none' };
    else if (b.liquidator ?? v.liquidator) { const l = ps.find((p) => p.code === (b.liquidator ?? v.liquidator)); if (l) liquidator = { code: l.code, nom: l.nom, wallet: l.wallet, pays: l.pays, bic: l.bic, lei: l.lei }; }
    // Un numero d'operation par cadre, et jamais un id deja ecrit : le magasin garde la derniere ligne d'un id, un
    // doublon masquerait l'operation plus ancienne (2C a pris le 30 octobre l'id du premier repo 2B, cadre partage).
    const prefixe = `GMRA-${v.borrower}-${v.lender}-${v.frame}/`;
    let n = (compteur.get(b.variant) ?? repos.all().filter((r) => r.id.startsWith(prefixe)).length) + 1;
    while (repos.get(`${prefixe}${String(n).padStart(4, '0')}`)) n++;
    compteur.set(b.variant, n);
    const id = `${prefixe}${String(n).padStart(4, '0')}`;
    const env0 = buildEnvelope({
      asset: cash.address, amount: cashUnits, mediationPattern: 'Entity-to-Entity',
      parties: [
        { role: 'borrower', wallet: borrower.wallet, jurisdiction: borrower.pays, offLedgerData: { name: borrower.nom, bic: borrower.bic, lei: borrower.lei ?? null, frame: id, side: 'collateral provider' } },
        { role: 'lender', wallet: lender.wallet, jurisdiction: lender.pays, offLedgerData: { name: lender.nom, bic: lender.bic, lei: lender.lei ?? null, frame: id, side: 'cash provider' } },
        ...(liquidator ? [{ role: 'liquidator', wallet: liquidator.wallet, jurisdiction: liquidator.pays, offLedgerData: { name: liquidator.nom, bic: liquidator.bic, lei: liquidator.lei ?? null, frame: id, side: 'liquidator (authorised FI)' } }] : []),
      ],
    });
    const { envelope, evidence } = await enrich(env0, provider, { identityRegistry: s.IdentityRegistry, credentialRegistry: s.CredentialRegistry, credentialType: KYB });
    const r: Repo = {
      id, uetr: envelope.uetr, createdAt: new Date().toISOString(), variant: b.variant, status: 'constructed',
      borrower: borrower.code, lender: lender.code, ...(liquidator ? { liquidator: liquidator.code } : {}),
      cash: { wrapper: cash.address, symbol: cash.symbol, decimals: cash.decimals, amount: formatUnits(cashUnits, cash.decimals), units: cashUnits.toString(), chainId: chCash },
      collateral: { wrapper: coll.address, symbol: coll.symbol, decimals: coll.decimals, quantity: formatUnits(collUnits, coll.decimals), units: collUnits.toString(), chainId: CHAIN_ID },
      rateBps: Math.round(Number(b.rate ?? (b.variant === 'A' ? '3.25' : '2.90')) * 100), lltvBps, initialLtvBps, maturity: b.maturity ?? new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10),
      price, envelope, envelopeHash: hashEnvelope(envelope), evidence, attestations: [], legs: [],
      ...(jeu === 'repo' ? { wallets: jeu } : {}),
      ...(m ? { market: { Morpho: m.Morpho, MarketGate: m.MarketGate, SignedPriceOracle: m.SignedPriceOracle, marketId: m.marketId, ...(mode === 'unwrap' ? { mode } : {}) } } : {}),
    };
    repos.put(r);
    noter({ actionType: 'envelope-construction', transactionOrEventId: r.id, affectedObject: objet(r), actor: `${borrower.nom} (${borrower.wallet})`, outcome: `envelope created, ${envelope.parties.length} Party Packets, ${r.cash.amount} ${r.cash.symbol} against ${r.collateral.quantity} ${r.collateral.symbol}, Travel Rule data off-ledger (hashes on chain)` });
    // ETAT puis ECART, comme 1A : le socle de reglement DEPLOYE du repo transfrontalier est UC3 sur Morpho
    // Midnight (le noeud settlement, rail reel) ; ce qui est MONTRE ici est l'enforcement de la conformite, jambe
    // par jambe, sur les Policy Wrappers (une attestation par jambe, contexte de msg.sender) ; le wrapper
    // COMPOSE sur le pool Midnight est la CIBLE. On ne dit jamais que ce repo montre regle sur Midnight.
    noter({ actionType: 'settlement-basis', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'Programmable Compliance', outcome: m && mode === 'unwrap'
      ? `Morpho Blue market ${m.marketId.slice(0, 10)} on ${nomDeChaine(CHAIN_ID)} (instance ${m.Morpho}, LLTV ${(lltvBps / 100).toFixed(2)} %, no interest, the signed price as oracle ${m.SignedPriceOracle}) lists the underlying tokens, ${coll.underlyingSymbol} against ${cash.underlyingSymbol}, reached through its gate ${m.MarketGate}: each party moves its Policy Wrapper (${coll.symbol}, ${cash.symbol}) under its own Compliance Attestation, checked by the wrapper; on the way in the gate unwraps on the fly into the market, on the way out (borrow, withdrawals, the seized collateral of a liquidation) it wraps what the market pays before the party's leg, in the same transaction. The market itself carries no policy: the check holds on every leg through the gate`
      : m
      ? `Morpho Blue market ${m.marketId.slice(0, 10)} on ${nomDeChaine(CHAIN_ID)} (instance ${m.Morpho}, LLTV ${(lltvBps / 100).toFixed(2)} %, no interest, the signed price as oracle ${m.SignedPriceOracle}), reached only through its gate ${m.MarketGate}: each leg carries the party's Compliance Attestation, checked by the Policy Wrapper before the market is called, and the market moves ${coll.symbol} and ${cash.symbol} only to and from the gate`
      : chCash !== CHAIN_ID
      ? `two ledgers: the collateral ${r.collateral.symbol} on ${nomDeChaine(CHAIN_ID)} (Ethereum), the cash ${r.cash.symbol} on ${nomDeChaine(chCash)} (private ledger); the two ledgers share no transaction, so each leg settles under its own Policy Wrapper and attestation, one after the other, and the gap between them is recorded`
      : 'deployed base: cross-border repo on Morpho Midnight (settlement node, UC3), the real repo rail; shown here: compliance enforced leg by leg on the Policy Wrappers (one attestation per leg); target: the composed wrapper on the Midnight pool' });
    noter({ actionType: 'price-signed', transactionOrEventId: r.id, affectedObject: `${r.collateral.symbol} reference price`, actor: `service oracle ${price.signer}`, outcome: `${prixDecrit(price)} per ${r.collateral.symbol}, scale 1e${price.scale.length - 1}, hash ${price.hash.slice(0, 10)}, block ${price.block ?? '?'}` });
    noter({ actionType: 'eligibility-decision', transactionOrEventId: r.id, affectedObject: 'Identity Manager', actor: 'Identity Manager', outcome: evidence.every((e) => e.credentialValid) ? `${evidence.length} KYB credentials valid` : `${evidence.filter((e) => !e.credentialValid).length} party without a valid credential` });
    diffuser({ type: 'repo-envelope', uetr: r.uetr, step: 1, detail: { id: r.id, variant: r.variant } });
    res.json(vue(r));
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

/** Les jambes d'une operation : qui paie quoi a qui, sur quel wrapper. */
function jambes(r: Repo, phase: 'open' | 'close' | 'liquidate', liquidator?: Hex): { leg: string; wrapper: Hex; symbol: string; from: Hex; to: Hex; amount: bigint; subjects: Hex[]; chainId: number }[] {
  const p = (role: string) => r.envelope.parties.find((x) => x.role === role)!.wallet;
  const B = p('borrower'), L = p('lender');
  const coll = BigInt(r.collateral.units), d = dette(r);
  const chCash = r.cash.chainId ?? CHAIN_ID, chColl = r.collateral.chainId ?? CHAIN_ID;
  // 2D : chaque jambe va de la partie a la porte du marche, ou de la porte a la partie ; les montants de la
  // liquidation sont ceux que la porte a lus sur le marche (toute la dette, le collateral qu'elle saisit, ce que
  // le preteur retire ensuite, le reste de collateral rendu a l'emprunteur).
  if (r.market) {
    const G = r.market.MarketGate;
    const c = { wrapper: r.cash.wrapper, symbol: r.cash.symbol, chainId: chCash }, k = { wrapper: r.collateral.wrapper, symbol: r.collateral.symbol, chainId: chColl };
    if (phase === 'open') return [
      { leg: 'lend', ...c, from: L, to: G, amount: BigInt(r.cash.units), subjects: [L, B] },
      { leg: 'collateral', ...k, from: B, to: G, amount: coll, subjects: [B, L] },
      { leg: 'cash', ...c, from: G, to: B, amount: BigInt(r.cash.units), subjects: [L, B] },
    ];
    // Le rachat a l'echeance (6 novembre) : l'emprunteur rembourse toute la dette a la porte, reprend tout son
    // collateral, puis le preteur retire ce qu'il a prete ; les montants sont ceux que la porte a lus sur le marche.
    if (phase === 'close') {
      const y = r.market.close;
      if (!y) throw new Error('read the repurchase on the market first');
      return [
        { leg: 'close-cash', ...c, from: B, to: G, amount: BigInt(y.repaidAssets), subjects: [B, L] },
        { leg: 'close-collateral', ...k, from: G, to: B, amount: BigInt(y.collateral), subjects: [B, L] },
        { leg: 'close-withdrawal', ...c, from: G, to: L, amount: BigInt(y.lenderAssets), subjects: [L, B] },
      ];
    }
    const x = r.market.liquidation;
    if (!x) throw new Error('read the liquidation on the market first');
    const Q = liquidator!;
    return [
      { leg: 'liquidation-cash', ...c, from: Q, to: G, amount: BigInt(x.repaidAssets), subjects: [Q, L] },
      { leg: 'liquidation-collateral', ...k, from: G, to: Q, amount: BigInt(x.seizedAssets), subjects: [L, Q] },
      { leg: 'repayment', ...c, from: G, to: L, amount: BigInt(x.lenderAssets), subjects: [L] },
      ...(BigInt(x.rest) > 0n ? [{ leg: 'collateral-return', ...k, from: G, to: B, amount: BigInt(x.rest), subjects: [B] }] : []),
    ];
  }
  if (phase === 'open') return [
    { leg: 'collateral', wrapper: r.collateral.wrapper, symbol: r.collateral.symbol, from: B, to: L, amount: coll, subjects: [B, L], chainId: chColl },
    { leg: 'cash', wrapper: r.cash.wrapper, symbol: r.cash.symbol, from: L, to: B, amount: BigInt(r.cash.units), subjects: [L, B], chainId: chCash },
  ];
  if (phase === 'close') return [
    { leg: 'close-cash', wrapper: r.cash.wrapper, symbol: r.cash.symbol, from: B, to: L, amount: d, subjects: [B, L], chainId: chCash },
    { leg: 'close-collateral', wrapper: r.collateral.wrapper, symbol: r.collateral.symbol, from: L, to: B, amount: coll, subjects: [L, B], chainId: chColl },
  ];
  const Q = liquidator!;
  return [
    { leg: 'liquidation-cash', wrapper: r.cash.wrapper, symbol: r.cash.symbol, from: Q, to: L, amount: d, subjects: [Q, L], chainId: chCash },
    { leg: 'liquidation-collateral', wrapper: r.collateral.wrapper, symbol: r.collateral.symbol, from: L, to: Q, amount: coll, subjects: [L, Q], chainId: chColl },
  ];
}

/** Les jambes d'ouverture : collateral et cash ; pour 2D, le pret du preteur au marche d'abord. */
const ouverture = (r: Repo) => (r.market ? ['lend', 'collateral', 'cash'] : ['collateral', 'cash']);

/** Une attestation par jambe : les controles que le wrapper de la jambe exige, sur les parties de la jambe. */
async function attester(r: Repo, phase: 'open' | 'close' | 'liquidate', liquidator?: Hex, seulement?: string[]): Promise<Attestee[]> {
  const out: Attestee[] = [];
  const lus = new Map<string, WrapperLu>();
  for (const j of jambes(r, phase, liquidator)) {
    if (seulement && !seulement.includes(j.leg)) continue;
    // Le socle, la version de politique et les deux domaines de signature sont ceux de la chaine de la jambe.
    const s = socle(j.chainId);
    if (!s) throw new Error(`no pack deployment for chain ${j.chainId} (${j.leg} leg)`);
    const k = `${j.chainId}:${j.wrapper}`;
    const lu = lus.get(k) ?? await lireWrapper(j.wrapper, j.chainId); lus.set(k, lu);
    const engine = new ExampleRulesEngine(() => r.evidence, parseUnits(process.env.PC_EXAMPLE_CAP ?? '5000000', lu.decimals), lu.decimals);
    const checks = lu.requiredChecks.length ? lu.requiredChecks : ['counterparty-due-diligence', 'holder-kyc-attestation'];
    const results = await engine.evaluate({ ...r.envelope, asset: j.wrapper, amount: j.amount }, checks, j.subjects);
    const version = await readPolicyVersion(providerDe(j.chainId), s.PolicyManager, j.wrapper);
    const leg: Leg = { uetr: r.envelope.uetr, from: j.from, to: j.to, amount: j.amount, asset: j.wrapper };
    const a = buildAttestation({ envelope: r.envelope, envelopeHash: r.envelopeHash, leg, bindingDomain: await domaineDeLiaison(j.wrapper, j.chainId), results, policyVersion: { number: version.number, label: version.label, descriptor: version.descriptor }, signer: engine.signer, domain: { chainId: j.chainId, verifyingContract: s.attestationDomain, separator: await separateurAttestation(j.wrapper, j.chainId) } });
    a.id = `${a.id}-${j.leg}`; // une attestation par jambe : son identifiant nomme la jambe
    out.push({ leg: j.leg, attestation: { ...a, labels: Object.fromEntries(results.map((x) => [x.check, libelle(x.check)])) }, wrapper: j.wrapper, symbol: j.symbol, from: j.from, to: j.to, amount: formatUnits(j.amount, lu.decimals), chainId: j.chainId });
    noter({ actionType: phase === 'open' ? 'compliance-evaluation' : phase === 'close' ? 're-evaluation' : 'liquidation-evaluation', transactionOrEventId: r.id, affectedObject: `${j.leg} leg, Policy Wrapper ${j.symbol}${j.chainId !== CHAIN_ID ? ` on ${nomDeChaine(j.chainId)}` : ''}`, actor: 'Compliance Rules Engine (service)', outcome: `${a.outcome}, ${results.map((x) => `${libelle(x.check)} ${x.outcome}`).join(', ')}, attestation ${a.id}, policy ${version.label} (v${version.number})` },
      { checks: { leg: j.leg, phase, attestation: a.id, outcome: a.outcome, results } });
  }
  return out;
}

/** M6 : l'evaluation des deux jambes d'ouverture. */
routeur.post('/api/repo/:id/evaluate', async (req, res) => {
  try {
    const r = repos.get(req.params.id);
    if (!r) { res.status(404).json({ error: 'unknown repo' }); return; }
    if (!['constructed', 'evaluated', 'refused', 'rejected', 'further-handling'].includes(r.status)) { res.status(409).json({ error: `nothing to evaluate in status ${r.status}` }); return; }
    // Une jambe deja reglee (une ouverture refusee sur la seconde jambe) garde son attestation consommee : seule
    // l'autre est reevaluee, et l'enforcement ne la rejouera pas.
    const reglees = r.attestations.filter((a) => a.settledTx && ouverture(r).includes(a.leg));
    const restantes = ouverture(r).filter((l) => !reglees.some((a) => a.leg === l));
    r.attestations = [...reglees, ...await attester(r, 'open', undefined, restantes)];
    r.status = r.attestations.every((a) => a.attestation.outcome === 'PASS') ? 'evaluated'
      : r.attestations.some((a) => a.attestation.outcome === 'REJECT') ? 'rejected' : 'further-handling';
    r.refusal = undefined;
    repos.put(r);
    diffuser({ type: r.status === 'evaluated' ? 'repo-attestation' : 'repo-attestation-reject', uetr: r.uetr, step: r.status === 'evaluated' ? 2 : 3, detail: { id: r.id, variant: r.variant } });
    res.json(vue(r));
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

/** Un signataire par partie : la cle confiee au service, jamais affichee. */
function signataire(code: string, chainId: number = CHAIN_ID, jeu: JeuDePortefeuilles = 'commun'): NonceManager {
  const name = keyVariableOf(code, jeu);
  if (!name || !process.env[name]) throw new Error(`no settlement key for ${code} on this service (PC_KEY_${code})`);
  const cle = keyFrom(name, process.env); // the variable cleDe picks, read by name: a malformed value is never shown
  // La meme cle de partie sur les deux registres ; sur le Shared Ledger, par le RPC prive (`PC_RPC_6565`).
  const p = chainId === CHAIN_ID ? new JsonRpcProvider(RPC, undefined, { cacheTimeout: -1 }) : fournisseurPour(rpcDe(chainId), chainId);
  return new NonceManager(new Wallet(cle, p));
}
function codeDe(r: Repo, wallet: Hex): string {
  const p = parties(r.wallets).find((x) => x.wallet.toLowerCase() === wallet.toLowerCase());
  if (p) return p.code;
  const role = r.envelope.parties.find((x) => x.wallet.toLowerCase() === wallet.toLowerCase())?.role;
  return role === 'borrower' ? r.borrower : role === 'lender' ? r.lender : r.liquidator ?? 'UNKNOWN';
}

/** Un envoi repris une fois quand le nonce lu au depart venait d'un noeud en retard (pool de RPC public). */
async function avecReprise<T>(signer: NonceManager, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== 'REPLACEMENT_UNDERPRICED' && code !== 'NONCE_EXPIRED') throw e;
    await new Promise((x) => setTimeout(x, 4000));
    signer.reset();
    return fn();
  }
}

/** Regler des jambes attestees, dans l'ordre : emballer ce qui manque, puis transfert sous politique. */
async function regler(r: Repo, atts: Attestee[], phase: string): Promise<boolean> {
  for (const a of atts) {
    if (a.settledTx) continue; // deja passee sous politique : une attestation ne se presente qu'une fois
    if (a.attestation.outcome !== 'PASS') { r.refusal = { reason: `attestation ${a.attestation.id} is REJECT`, leg: a.leg }; return false; }
    const code = codeDe(r, a.from);
    const ch = a.chainId ?? CHAIN_ID; // la chaine de la jambe : son signataire, son wrapper, son explorateur
    const signer = signataire(code, ch, r.wallets);
    // the signer pays its gas at the price it will sign at, or the leg is refused now (2C, 13 to 23 November 2026)
    const gaz = refusGaz(code, nomDeChaine(ch), await signer.provider!.getBalance(a.from), (await signer.provider!.getFeeData()).gasPrice ?? 0n);
    if (gaz) { r.refusal = { reason: gaz, leg: a.leg }; return false; }
    const lu = await lireWrapper(a.wrapper, ch);
    const amount = parseUnits(a.amount, lu.decimals);
    const bal = await soldes(a.wrapper, a.from, ch);
    if (parseUnits(bal.wrapped, lu.decimals) < amount) {
      const manque = amount - parseUnits(bal.wrapped, lu.decimals);
      if (parseUnits(bal.underlying, lu.decimals) < manque) { r.refusal = { reason: `${code} holds ${bal.wrapped} ${lu.symbol} and ${bal.underlying} ${lu.underlyingSymbol}: ${formatUnits(amount, lu.decimals)} needed`, leg: a.leg }; return false; }
      const w = await avecReprise(signer, () => wrap(signer, a.wrapper, lu.underlying, a.from, manque));
      r.legs.push({ name: `wrap ${formatUnits(manque, lu.decimals)} ${lu.underlyingSymbol} into ${lu.symbol}`, tx: w.hash as Hex, explorer: explorateurTx(w.hash, ch), block: w.blockNumber, chainId: ch, chaine: nomDeChaine(ch), phase: 'wrap', leg: a.leg });
      noter({ actionType: 'wrap', transactionOrEventId: r.id, affectedObject: `Policy Wrapper ${lu.symbol} ${a.wrapper}`, actor: `${code} (${a.from})`, outcome: `${formatUnits(manque, lu.decimals)} ${lu.underlyingSymbol} locked, ${formatUnits(manque, lu.decimals)} ${lu.symbol} issued`, tx: w.hash as Hex, chainId: ch },
        { tx: { block: w.blockNumber, leg: a.leg, fn: 'depositFor', contract: lu.symbol } });
      // pas de reset ici : le NonceManager a compte les deux envois ; un nonce relu sur un noeud public en retard
      // rejoue celui du depot (« replacement underpriced », mesure sur Hoodi le 14 septembre)
    }
    try {
      const t = await avecReprise(signer, () => transferUnderPolicy(signer, a.wrapper, a.to, amount, a.attestation.context));
      a.settledTx = t.transferTx;
      r.legs.push({ name: `${phase}: ${a.leg} leg, ${a.amount} ${lu.symbol} ${code} → ${codeDe(r, a.to)}`, tx: t.transferTx, explorer: explorateurTx(t.transferTx, ch), block: t.receipt.blockNumber, chainId: ch, chaine: nomDeChaine(ch), attestation: a.attestation.id , phase, leg: a.leg });
      noter({ actionType: 'transfer-under-policy', transactionOrEventId: r.id, affectedObject: `Policy Wrapper ${lu.symbol} ${a.wrapper}`, actor: `${code} (${a.from})`, outcome: `PASS, attestation ${a.attestation.id} consumed, ${a.amount} ${lu.symbol} to ${codeDe(r, a.to)} (${a.leg} leg)`, tx: t.transferTx, chainId: ch },
        { tx: { block: t.receipt.blockNumber, leg: a.leg, fn: 'transfer', contract: lu.symbol } });
    } catch (e) {
      const ref = describeRefusal(e);
      r.refusal = { ...ref, leg: a.leg };
      noter({ actionType: 'transfer-refused', transactionOrEventId: r.id, affectedObject: `Policy Wrapper ${lu.symbol} ${a.wrapper}`, actor: `${code} (${a.from})`, outcome: `${a.leg} leg: ${ref.reason}${ref.policy ? ` (policy ${ref.policy})` : ''}` });
      signer.reset();
      return false;
    }
  }
  return true;
}

/**
 * L'ECART ENTRE DEUX REGISTRES (cas 2C). Deux jambes sur deux chaines ne partagent aucune transaction : la
 * seconde n'est pas garantie par la premiere, et le temps entre leurs blocs est le temps ou une partie a livre
 * sans avoir recu. Mesure sur les horodatages des deux blocs, jamais sur l'horloge du service.
 */
async function ecartEntreRegistres(r: Repo, phase: string, entreDeux: string): Promise<void> {
  const ls = r.legs.filter((l) => l.phase === phase && l.block && l.chainId);
  if (ls.length < 2 || new Set(ls.map((l) => l.chainId)).size < 2) return;
  const [a, b] = ls.slice(-2);
  try {
    const [ta, tb] = await Promise.all([a, b].map(async (l) => (await providerDe(l.chainId!).getBlock(l.block!))?.timestamp ?? 0));
    const secondes = Math.abs(tb - ta);
    (r.crossLedgerGaps ??= []).push({ phase, first: { leg: a.leg ?? '', chainId: a.chainId!, block: a.block!, tx: a.tx }, second: { leg: b.leg ?? '', chainId: b.chainId!, block: b.block!, tx: b.tx }, seconds: secondes, between: entreDeux });
    noter({ actionType: 'cross-ledger-gap', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'service (block timestamps of the two ledgers)', outcome: `${a.leg} leg on ${nomDeChaine(a.chainId!)} block ${a.block}, then ${b.leg} leg on ${nomDeChaine(b.chainId!)} block ${b.block}, ${secondes} s apart: the two ledgers share no transaction; in between, ${entreDeux}` });
  } catch (e) { noter({ actionType: 'cross-ledger-gap', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'service', outcome: `gap not measured: ${(e as Error).message}` }); }
}

/**
 * LES JAMBES DE 2D, PAR LA PORTE DU MARCHE. La partie appelle la porte avec son attestation ; la porte la pose en
 * contexte sur le wrapper et deplace les jetons de la partie sous le pipeline complet du wrapper, puis appelle le
 * marche. Une fois par partie : l'allowance de la porte sur son wrapper, et son autorisation dans le marche pour
 * emprunter ou retirer en son nom. Le prix signe est mis sur l'oracle avant que le marche le lise. La jambe de cash
 * et la jambe de collateral d'une liquidation partent dans la meme transaction.
 */
async function reglerMarche(r: Repo, atts: Attestee[], phase: 'open' | 'close' | 'liquidation'): Promise<boolean> {
  const m = marcheExige(modeDe(r));
  const deballe = modeDe(r) === 'unwrap';
  const G = r.market!.MarketGate.toLowerCase();
  const par = (leg: string) => atts.find((x) => x.leg === leg);
  for (const a of atts) {
    if (a.settledTx) continue;
    if (a.attestation.outcome !== 'PASS') { r.refusal = { reason: `attestation ${a.attestation.id} is REJECT`, leg: a.leg }; return false; }
    if (a.leg === 'liquidation-collateral') continue; // part avec la jambe de cash, dans la meme transaction
    const entrant = a.to.toLowerCase() === G;
    const partie = entrant ? a.from : a.to;
    const code = codeDe(r, partie);
    const signer = signataire(code, CHAIN_ID, r.wallets);
    const lu = await lireWrapper(a.wrapper);
    const amount = parseUnits(a.amount, lu.decimals);
    try {
      // ce qui manque a la partie : ses jetons emballes, l'allowance de la porte, son autorisation dans le marche
      if (entrant) {
        const bal = await soldes(a.wrapper, a.from);
        const manque = amount - parseUnits(bal.wrapped, lu.decimals);
        if (manque > 0n) {
          if (parseUnits(bal.underlying, lu.decimals) < manque) { r.refusal = { reason: `${code} holds ${bal.wrapped} ${lu.symbol} and ${bal.underlying} ${lu.underlyingSymbol}: ${a.amount} needed`, leg: a.leg }; return false; }
          const w = await avecReprise(signer, () => wrap(signer, a.wrapper, lu.underlying, a.from, manque));
          r.legs.push({ name: `wrap ${formatUnits(manque, lu.decimals)} ${lu.underlyingSymbol} into ${lu.symbol}`, tx: w.hash as Hex, explorer: explorateurTx(w.hash), block: w.blockNumber, chainId: CHAIN_ID, chaine: nomDeChaine(CHAIN_ID), phase: 'wrap', leg: a.leg });
          noter({ actionType: 'wrap', transactionOrEventId: r.id, affectedObject: `Policy Wrapper ${lu.symbol} ${a.wrapper}`, actor: `${code} (${a.from})`, outcome: `${formatUnits(manque, lu.decimals)} ${lu.underlyingSymbol} locked, ${formatUnits(manque, lu.decimals)} ${lu.symbol} issued`, tx: w.hash as Hex, chainId: CHAIN_ID },
            { tx: { block: w.blockNumber, leg: a.leg, fn: 'depositFor', contract: lu.symbol } });
        }
      }
      for (const f of await preparerPartie(m, signer, entrant ? a.wrapper : null, ['cash', 'repayment', 'collateral-return', 'close-collateral', 'close-withdrawal'].includes(a.leg))) {
        noter({ actionType: f.what, transactionOrEventId: r.id, affectedObject: f.what === 'approval' ? `Policy Wrapper ${lu.symbol} ${a.wrapper}` : `Morpho Blue ${m.Morpho}`, actor: `${code} (${partie})`, outcome: f.what === 'approval' ? `the gate ${m.MarketGate} may take ${lu.symbol} from ${code}, each time under ${code}'s attestation` : `the gate ${m.MarketGate} may borrow and withdraw for ${code} in the market`, tx: f.receipt.hash as Hex, chainId: CHAIN_ID },
          { tx: { block: f.receipt.blockNumber, leg: a.leg, fn: f.what === 'approval' ? 'approve' : 'setAuthorization', contract: f.what === 'approval' ? lu.symbol : 'Morpho' } });
      }
      // le prix signe sur l'oracle avant l'emprunt, que le marche juge au prix de l'oracle
      if (a.leg === 'cash') {
        const pr = await pousserPrix(m, signataire(r.lender, CHAIN_ID, r.wallets), r.price);
        if (pr) noter({ actionType: 'price-on-chain', transactionOrEventId: r.id, affectedObject: `oracle ${m.SignedPriceOracle}`, actor: `${r.lender}, relayer of the service's signature`, outcome: `${prixDecrit(r.price)} put on the market oracle, signed by ${r.price.signer}`, tx: pr.hash as Hex, chainId: CHAIN_ID },
          { tx: { block: pr.blockNumber, leg: 'cash', fn: 'push', contract: 'SignedPriceOracle' } });
      }
      // une attestation vit 300 s sur la chaine (liaison) : passee 200 s, la jambe est reevaluee avant d'etre presentee
      for (const leg of a.leg === 'liquidation-cash' ? ['liquidation-cash', 'liquidation-collateral'] : [a.leg]) {
        const x = par(leg)!;
        if (Math.floor(Date.now() / 1000) - x.attestation.evaluatedAt > 200) {
          const [neuve] = await attester(r, phase === 'liquidation' ? 'liquidate' : phase, r.envelope.parties.find((p) => p.role === 'liquidator')?.wallet, [leg]);
          Object.assign(x, neuve);
          if (x.attestation.outcome !== 'PASS') { r.refusal = { reason: `re-evaluation of the ${leg} leg is ${x.attestation.outcome}`, leg }; return false; }
        }
      }
      const ctx = a.attestation.context as Hex;
      const x = r.market!.liquidation, y = r.market!.close;
      // the gate's function each leg calls, as the branches below call it: the run-tx names it (E-PC-1)
      const FN_PORTE: Record<string, string> = { lend: 'lend', 'close-cash': 'repay', 'close-withdrawal': 'withdraw', collateral: 'postCollateral', cash: 'borrow', 'liquidation-cash': 'liquidate', repayment: 'withdraw' };
      const fnPorte = FN_PORTE[a.leg] ?? 'withdrawCollateral';
      const t = a.leg === 'lend' ? await appelPorte(signer, m, 'lend', [amount, ctx])
        : a.leg === 'close-cash' ? await appelPorte(signer, m, 'repay', [BigInt(y!.repaidShares), amount, ctx])
        : a.leg === 'close-withdrawal' ? await appelPorte(signer, m, 'withdraw', [BigInt(y!.lenderShares), amount, ctx])
        : a.leg === 'collateral' ? await appelPorte(signer, m, 'postCollateral', [amount, ctx])
        : a.leg === 'cash' ? await appelPorte(signer, m, 'borrow', [amount, ctx])
        : a.leg === 'liquidation-cash' ? await appelPorte(signer, m, 'liquidate', [r.envelope.parties.find((p) => p.role === 'borrower')!.wallet, BigInt(x!.repaidShares), BigInt(x!.repaidAssets), BigInt(x!.seizedAssets), ctx, par('liquidation-collateral')!.attestation.context])
        : a.leg === 'repayment' ? await appelPorte(signer, m, 'withdraw', [BigInt(x!.lenderShares), amount, ctx])
        : await appelPorte(signer, m, 'withdrawCollateral', [amount, ctx]);
      const settled = a.leg === 'liquidation-cash' ? [a, par('liquidation-collateral')!] : [a];
      for (const s of settled) {
        s.settledTx = t.hash as Hex;
        const dans = s.to.toLowerCase() === G;
        const qui = codeDe(r, dans ? s.from : s.to);
        const sous = deballe ? (await lireWrapper(s.wrapper)).underlyingSymbol : '';
        const sens = deballe
          ? (dans ? `${qui} → gate, unwrapped on the fly into Morpho Blue as ${sous}` : `Morpho Blue → gate, ${sous} wrapped on the fly into ${s.symbol} → ${qui}`)
          : (dans ? `${qui} → Morpho Blue (gate)` : `Morpho Blue (gate) → ${qui}`);
        r.legs.push({ name: `${phase}: ${s.leg} leg, ${s.amount} ${s.symbol} ${sens}`, tx: t.hash as Hex, explorer: explorateurTx(t.hash), block: t.blockNumber, chainId: CHAIN_ID, chaine: nomDeChaine(CHAIN_ID), attestation: s.attestation.id, phase, leg: s.leg });
        noter({ actionType: 'transfer-under-policy', transactionOrEventId: r.id, affectedObject: `Policy Wrapper ${s.symbol} ${s.wrapper}, through the gate of Morpho Blue market ${m.marketId.slice(0, 10)}`, actor: `${qui} (${dans ? s.from : s.to})`, outcome: `PASS, attestation ${s.attestation.id} consumed by the wrapper before the market moved, ${s.amount} ${s.symbol} ${dans ? 'into' : 'out of'} the market (${s.leg} leg)${deballe ? (dans ? `, unwrapped by the gate into ${sous} in the same transaction` : `, paid by the market in ${sous} and wrapped by the gate in the same transaction`) : ''}`, tx: t.hash as Hex, chainId: CHAIN_ID },
          { tx: { block: t.blockNumber, leg: s.leg, fn: fnPorte, contract: deballe ? 'UnwrapMarketGate' : 'MarketGate' } });
      }
    } catch (e) {
      const ref = describeRefusal(e);
      r.refusal = { ...ref, leg: a.leg };
      noter({ actionType: 'transfer-refused', transactionOrEventId: r.id, affectedObject: `gate ${m.MarketGate} of Morpho Blue market ${m.marketId.slice(0, 10)}`, actor: `${code} (${partie})`, outcome: `${a.leg} leg: ${ref.reason}${ref.policy ? ` (policy ${ref.policy})` : ''}` });
      signer.reset();
      return false;
    }
  }
  return true;
}

/** M7 : l'ouverture, collateral puis cash, chaque jambe sous politique. */
routeur.post('/api/repo/:id/settle', async (req, res) => {
  try {
    const r = repos.get(req.params.id);
    if (!r) { res.status(404).json({ error: 'unknown repo' }); return; }
    if (r.status !== 'evaluated') { res.status(409).json({ error: `status ${r.status}: evaluate first (or re-evaluate after a refusal)` }); return; }
    diffuser({ type: 'repo-settling', uetr: r.uetr, step: 3, detail: { id: r.id, variant: r.variant } });
    const ouv = r.attestations.filter((a) => ouverture(r).includes(a.leg));
    const ok = r.market ? await reglerMarche(r, ouv, 'open') : await regler(r, ouv, 'open');
    if (ok) {
      r.status = 'open'; r.openedAt = Math.floor(Date.now() / 1000); r.refusal = undefined;
      await ecartEntreRegistres(r, 'open', 'the borrower had delivered the collateral and did not yet hold the cash');
      noter({ actionType: 'repo-opened', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'service', outcome: `OPEN, ${r.cash.amount} ${r.cash.symbol} to the borrower, ${r.collateral.quantity} ${r.collateral.symbol} to the lender, rate ${(r.rateBps / 100).toFixed(2)} % p.a., maturity ${r.maturity}, LTV ${(sante(r).ltvBps / 100).toFixed(2)} %` });
      diffuser({ type: 'repo-open', uetr: r.uetr, step: 4, detail: { id: r.id, variant: r.variant } });
    } else { r.status = 'refused'; diffuser({ type: 'repo-refused', uetr: r.uetr, step: 3, detail: { id: r.id, variant: r.variant, reason: r.refusal?.reason } }); }
    repos.put(r);
    res.json(vue(r));
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

/** M8, M9 : un nouveau prix signe, la sante relue. */
routeur.post('/api/repo/:id/price', async (req, res) => {
  try {
    const r = repos.get(req.params.id);
    if (!r) { res.status(404).json({ error: 'unknown repo' }); return; }
    const { value, nav } = req.body as { value?: string; nav?: string };
    const previous = r.price;
    // 2C : le prix se deduit de la VL (en dollars) et du taux relu a ce bloc ; la VL inchangee relit le seul taux.
    const parVl = !!previous.nav;
    const entree = parVl ? (nav ?? previous.nav!.value) : value;
    if (!entree || !Number.isFinite(Number(entree)) || Number(entree) <= 0) { res.status(400).json({ error: parVl ? 'nav must be a positive number (USD)' : 'value must be a positive number' }); return; }
    r.price = parVl
      ? await signerPrixC({ collateral: r.collateral.wrapper, decLoan: r.cash.decimals, decColl: r.collateral.decimals, currency: previous.currency }, entree)
      : await signerPrix(entree, previous.currency, r.collateral.wrapper, r.cash.decimals, r.collateral.decimals);
    const h = sante(r);
    noter({ actionType: 'price-signed', transactionOrEventId: r.id, affectedObject: `${r.collateral.symbol} reference price`, actor: `service oracle ${r.price.signer}`, outcome: `${prixDecrit(r.price)} (previous ${previous.value}), LTV ${(h.ltvBps / 100).toFixed(2)} % against ${(r.lltvBps / 100).toFixed(2)} %, isHealthy ${h.isHealthy}, hash ${r.price.hash.slice(0, 10)}` });
    // 2D : le prix va sur l'oracle du marche, et le marche juge lui-meme la position ; c'est son jugement qui compte.
    if (r.market && r.status === 'open') {
      const m = marcheExige(modeDe(r));
      const pr = await pousserPrix(m, signataire(r.lender, CHAIN_ID, r.wallets), r.price);
      const hm = await santeMarche(m, r.envelope.parties.find((p) => p.role === 'borrower')!.wallet);
      const lu = { actionType: 'price-on-chain', transactionOrEventId: r.id, affectedObject: `oracle ${m.SignedPriceOracle}`, actor: `${r.lender}, relayer of the service's signature`,
        outcome: `${pr ? 'price put on the market oracle' : 'the oracle already held this price'}; Morpho Blue reads debt ${formatUnits(hm.debt, r.cash.decimals)} ${r.cash.symbol}, collateral ${formatUnits(hm.collateral, r.collateral.decimals)} ${r.collateral.symbol}, most it may borrow ${formatUnits(hm.maxBorrow, r.cash.decimals)}: ${hm.healthy ? 'healthy' : 'liquidatable'}` };
      if (pr) noter({ ...lu, tx: pr.hash as Hex, chainId: CHAIN_ID }, { tx: { block: pr.blockNumber, leg: 'price', fn: 'push', contract: 'SignedPriceOracle' } });
      else noter(lu);
      if (hm.healthy !== h.isHealthy) noter({ actionType: 'record-correction', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'service', outcome: `the market judges the position ${hm.healthy ? 'healthy' : 'liquidatable'} and the service ${h.isHealthy ? 'healthy' : 'liquidatable'}: the market decides` });
    }
    if (r.status === 'open' && !h.isHealthy && !r.liquidation?.trigger) {
      const rec = noter({ actionType: 'liquidation-trigger', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'service (health from the signed price)', outcome: `LTV ${(h.ltvBps / 100).toFixed(2)} % above the threshold ${(r.lltvBps / 100).toFixed(2)} %: position to liquidate` });
      r.liquidation = { ...(r.liquidation ?? { attempts: [] }), trigger: { time: rec.time, ltvBps: h.ltvBps, record: (rec as { id?: string }).id ?? '' } };
      diffuser({ type: 'repo-trigger', uetr: r.uetr, step: 5, detail: { id: r.id, variant: r.variant, ltvBps: h.ltvBps } });
    }
    repos.put(r);
    res.json(vue(r));
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

/**
 * LA PORTE DU TRAQUEUR, PAS CELLE DE L'OUVERTURE. Une operation 2D ouverte avant un remplacement de la porte (6 novembre :
 * la porte qui sait racheter) continue par la porte que le traqueur nomme : la position est au nom des parties dans
 * le marche, et la nouvelle porte agit pour elles une fois autorisee (preparerPartie) ; l'ancienne ne peut plus rien,
 * la politique de place ne laisse le marche payer que la nouvelle.
 */
function porteCourante(r: Repo): void {
  const m = marcheExige(modeDe(r));
  if (!r.market || r.market.MarketGate.toLowerCase() === m.MarketGate.toLowerCase()) return;
  noter({ actionType: 'gate-replaced', transactionOrEventId: r.id, affectedObject: `Morpho Blue market ${m.marketId.slice(0, 10)}`, actor: 'service', outcome: `opened through the gate ${r.market.MarketGate}, continued through the gate ${m.MarketGate} named by the market tracker` });
  r.market.MarketGate = m.MarketGate;
}

/** M8 : la reevaluation a l'echeance puis la cloture : cash et interet au preteur, collateral a l'emprunteur. */
routeur.post('/api/repo/:id/close', async (req, res) => {
  try {
    const r = repos.get(req.params.id);
    if (!r) { res.status(404).json({ error: 'unknown repo' }); return; }
    if (r.status !== 'open') { res.status(409).json({ error: `status ${r.status}: only an open repo closes` }); return; }
    // 2D (6 novembre) : le rachat a l'echeance par la porte du marche, en trois jambes. Un rachat interrompu se
    // reprend : les jambes reglees gardent leur attestation consommee et les montants lus avant la premiere.
    if (r.market) {
      porteCourante(r);
      const m = marcheExige(modeDe(r));
      const B = r.envelope.parties.find((p) => p.role === 'borrower')!.wallet, L = r.envelope.parties.find((p) => p.role === 'lender')!.wallet;
      const faites = r.attestations.filter((a) => a.leg.startsWith('close-') && a.settledTx).map((a) => a.leg);
      if (!faites.length) r.market.close = await apercuCloture(m, B, L);
      const y = r.market.close!;
      if (BigInt(y.repaidShares) === 0n && !faites.length) { res.status(409).json({ error: 'the borrower owes nothing in the market: nothing to repurchase' }); return; }
      const restantes = ['close-cash', 'close-collateral', 'close-withdrawal'].filter((l) => !faites.includes(l));
      const atts = await attester(r, 'close', undefined, restantes);
      r.attestations.push(...atts);
      if (atts.some((a) => a.attestation.outcome !== 'PASS')) { r.refusal = { reason: 're-evaluation at close is REJECT: the position stays open', leg: atts.find((a) => a.attestation.outcome !== 'PASS')!.leg }; repos.put(r); res.json(vue(r)); return; }
      const ok = await reglerMarche(r, atts, 'close');
      if (ok) {
        r.status = 'closed'; r.refusal = undefined;
        noter({ actionType: 'repo-closed', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'service', outcome: `CLOSED through the gate of Morpho Blue: ${formatUnits(BigInt(y.repaidAssets), r.cash.decimals)} ${r.cash.symbol} repaid by the borrower (the whole debt, no interest: the market has no IRM), ${formatUnits(BigInt(y.collateral), r.collateral.decimals)} ${r.collateral.symbol} returned to the borrower, ${formatUnits(BigInt(y.lenderAssets), r.cash.decimals)} ${r.cash.symbol} withdrawn by the lender, enforced with ${atts.map((a) => a.attestation.id).join(', ')}${faites.length ? `; resumed after ${faites.join(', ')}` : ''}` });
        diffuser({ type: 'repo-closed', uetr: r.uetr, step: 6, detail: { id: r.id, variant: r.variant } });
      }
      repos.put(r); res.json(vue(r)); return;
    }
    const atts = await attester(r, 'close');
    r.attestations.push(...atts);
    if (atts.some((a) => a.attestation.outcome !== 'PASS')) { r.refusal = { reason: 're-evaluation at close is REJECT: the position stays open', leg: atts.find((a) => a.attestation.outcome !== 'PASS')!.leg }; repos.put(r); res.json(vue(r)); return; }
    const ok = await regler(r, atts, 'close');
    if (ok) {
      const h = sante(r);
      r.status = 'closed'; r.refusal = undefined;
      await ecartEntreRegistres(r, 'close', 'the borrower had repaid and did not yet hold its collateral back');
      noter({ actionType: 'repo-closed', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'service', outcome: `CLOSED, ${h.debt} ${r.cash.symbol} returned to the lender (principal and interest), ${r.collateral.quantity} ${r.collateral.symbol} returned to the borrower, enforced with ${atts.map((a) => a.attestation.id).join(', ')}` });
      diffuser({ type: 'repo-closed', uetr: r.uetr, step: 6, detail: { id: r.id, variant: r.variant } });
    }
    repos.put(r);
    res.json(vue(r));
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

/** M9 : la liquidation par un liquidateur : la jambe n'est soumise que si le liquidateur passe les controles. */
routeur.post('/api/repo/:id/liquidate', async (req, res) => {
  try {
    const r = repos.get(req.params.id);
    if (!r) { res.status(404).json({ error: 'unknown repo' }); return; }
    if (r.status !== 'open') { res.status(409).json({ error: `status ${r.status}: only an open repo is liquidated` }); return; }
    const h = sante(r);
    // 2D : UNE LIQUIDATION INTERROMPUE SE REPREND, elle ne recommence pas (31 octobre, premier essai en direct : le
    // retour du reste du collateral a manque de gaz apres la liquidation et le retrait du preteur). Les jambes deja
    // reglees gardent leur attestation consommee ; seules les autres sont reevaluees et presentees, et l'operation se
    // conclut.
    if (r.market && r.attestations.some((a) => a.leg === 'liquidation-cash' && a.settledTx)) {
      const reste = ['repayment', 'collateral-return'].filter((l) => !r.attestations.some((a) => a.leg === l && a.settledTx) && r.attestations.some((a) => a.leg === l));
      const Q = r.envelope.parties.find((p) => p.role === 'liquidator')!.wallet;
      const atts = reste.length ? await attester(r, 'liquidate', Q, reste) : [];
      r.attestations.push(...atts);
      const ok = await reglerMarche(r, atts, 'liquidation');
      const x = r.market.liquidation!;
      const rec = noter({ actionType: ok ? 'liquidation' : 'transfer-refused', transactionOrEventId: r.id, affectedObject: objet(r), actor: 'service (resumed liquidation)', outcome: ok
        ? `LIQUIDATED through the gate of Morpho Blue, resumed: ${formatUnits(BigInt(x.repaidAssets), r.cash.decimals)} ${r.cash.symbol} repaid by the liquidator, ${formatUnits(BigInt(x.seizedAssets), r.collateral.decimals)} ${r.collateral.symbol} seized, ${formatUnits(BigInt(x.lenderAssets), r.cash.decimals)} ${r.cash.symbol} withdrawn by the lender, ${formatUnits(BigInt(x.rest), r.collateral.decimals)} ${r.collateral.symbol} returned to the borrower; resumed legs: ${reste.join(', ') || 'none'}`
        : `resumed liquidation refused on chain: ${r.refusal?.reason}` });
      (r.liquidation ??= { attempts: [] }).attempts.push({ liquidator: r.liquidator ?? LIQUIDATEUR_FI, wallet: Q, outcome: ok ? 'liquidated' : `refused: ${r.refusal?.reason}`, time: rec.time, record: (rec as { id?: string }).id ?? '' });
      if (ok) { r.status = 'liquidated'; r.refusal = undefined; diffuser({ type: 'repo-liquidated', uetr: r.uetr, step: 6, detail: { id: r.id, variant: r.variant, liquidator: r.liquidator } }); }
      repos.put(r); res.json(vue(r)); return;
    }
    if (h.isHealthy) { res.status(409).json({ error: `the position is healthy (LTV ${(h.ltvBps / 100).toFixed(2)} % under ${(r.lltvBps / 100).toFixed(2)} %): nothing to liquidate` }); return; }
    // 2D : ce que la liquidation deplacera, lu sur la porte (toute la dette), avant toute attestation ; le marche
    // doit juger la position liquidable au prix de son oracle.
    if (r.market) porteCourante(r);
    const m2d = r.market ? marcheExige(modeDe(r)) : null;
    if (m2d) {
      const B = r.envelope.parties.find((p) => p.role === 'borrower')!.wallet, L = r.envelope.parties.find((p) => p.role === 'lender')!.wallet;
      const hm = await santeMarche(m2d, B);
      if (hm.healthy) { res.status(409).json({ error: 'Morpho Blue judges the position healthy at the price of its oracle: sign the fallen price first' }); return; }
      r.market!.liquidation = await apercuLiquidation(m2d, B, L);
    }
    const { liquidator } = req.body as { liquidator?: string };
    // Le liquidateur de l'enveloppe, ou un autre : une partie connue, ou une adresse sans identite.
    let wallet: Hex; let code: string; let nom = 'Unidentified liquidator'; let pays = 'XX';
    if (liquidator === 'unidentified') { wallet = Wallet.createRandom().address as Hex; code = 'UNKNOWN'; }
    else { const p = (await lireParties(r.wallets)).find((x) => x.code === (liquidator ?? r.liquidator)); if (!p) { res.status(400).json({ error: 'liquidator must name a party, or be "unidentified"' }); return; } wallet = p.wallet; code = p.code; nom = p.nom; pays = p.pays; }
    // L'enveloppe est enrichie a nouveau pour ce liquidateur, s'il n'y etait pas.
    if (!r.envelope.parties.some((p) => p.wallet.toLowerCase() === wallet.toLowerCase())) {
      const s = socle()!;
      const env0 = buildEnvelope({ uetr: r.envelope.uetr, asset: r.envelope.asset, amount: r.envelope.amount, datetime: r.envelope.datetime, mediationPattern: r.envelope.mediationPattern, parties: [...r.envelope.parties.map((p) => ({ role: p.role, wallet: p.wallet, jurisdiction: p.jurisdiction, offLedgerData: p.offLedgerData })), { role: 'liquidator', wallet, jurisdiction: pays, offLedgerData: { name: nom, frame: r.id, side: 'liquidator' } }] });
      const e = await enrich(env0, provider, { identityRegistry: s.IdentityRegistry, credentialRegistry: s.CredentialRegistry, credentialType: KYB });
      r.envelope = e.envelope; r.evidence = e.evidence;
    }
    const atts = await attester(r, 'liquidate', wallet);
    r.attestations.push(...atts);
    r.liquidation = r.liquidation ?? { attempts: [] };
    const rejet = atts.find((a) => a.attestation.outcome !== 'PASS');
    if (rejet) {
      const failed = rejet.attestation.results.filter((x) => x.outcome !== 'PASS').map((x) => `${libelle(x.check)} FAIL: ${x.evidence}`).join('; ');
      const rec = noter({ actionType: 'liquidation-not-submitted', transactionOrEventId: r.id, affectedObject: objet(r), actor: `${code} (${wallet})`, outcome: `${rejet.leg} leg not submitted, position still to liquidate: ${failed}` });
      r.liquidation.attempts.push({ liquidator: code, wallet, outcome: `not submitted: ${failed}`, time: rec.time, record: (rec as { id?: string }).id ?? '' });
      r.refusal = { reason: `liquidation by ${code} not submitted: ${failed}`, leg: rejet.leg };
      // Le refus est un evenement du flux, comme une ouverture : la page de concept et la page Transaction Flow
      // le montrent au meme titre que les gestes qui aboutissent (16 septembre).
      // 2D : et s'il allait au marche sans la porte ? Simule, jamais envoye : le wrapper refuse le mouvement du marche.
      if (m2d && modeDe(r) === 'unwrap') {
        noter({ actionType: 'market-direct-call', transactionOrEventId: r.id, affectedObject: `Morpho Blue ${m2d.Morpho}, market ${m2d.marketId.slice(0, 10)}`, actor: 'service', outcome: `not simulated: this market lists the underlying tokens, which carry no policy; the check holds on the legs through the gate, where ${code} was refused before anything moved` });
      } else if (m2d) {
        const d = await appelDirectSimule(m2d, wallet, r.envelope.parties.find((p) => p.role === 'borrower')!.wallet);
        noter({ actionType: 'market-direct-call', transactionOrEventId: r.id, affectedObject: `Morpho Blue ${m2d.Morpho}, market ${m2d.marketId.slice(0, 10)}`, actor: `${code} (${wallet}), simulated, not sent`, outcome: d.refused ? `a direct liquidate on the market reverts: ${d.reason}` : `WARNING: ${d.reason}` });
      }
      diffuser({ type: 'repo-liquidation-refused', uetr: r.uetr, step: 6, detail: { id: r.id, variant: r.variant, liquidator: code, reason: failed } });
      repos.put(r); res.json(vue(r)); return;
    }
    const ok = r.market ? await reglerMarche(r, atts, 'liquidation') : await regler(r, atts, 'liquidation');
    if (ok) await ecartEntreRegistres(r, 'liquidation', 'the liquidator had paid the lender and did not yet hold the collateral');
    const x = r.market?.liquidation;
    const rec = noter({ actionType: ok ? 'liquidation' : 'transfer-refused', transactionOrEventId: r.id, affectedObject: objet(r), actor: `${code} (${wallet})`, outcome: !ok ? `liquidation refused on chain: ${r.refusal?.reason}`
      : x ? `LIQUIDATED through the gate of Morpho Blue: ${formatUnits(BigInt(x.repaidAssets), r.cash.decimals)} ${r.cash.symbol} repaid by the liquidator (the whole debt), ${formatUnits(BigInt(x.seizedAssets), r.collateral.decimals)} ${r.collateral.symbol} seized at the market's incentive, ${formatUnits(BigInt(x.lenderAssets), r.cash.decimals)} ${r.cash.symbol} withdrawn by the lender, ${formatUnits(BigInt(x.rest), r.collateral.decimals)} ${r.collateral.symbol} returned to the borrower, enforced with ${atts.map((a) => a.attestation.id).join(', ')}`
      : `LIQUIDATED, ${h.debt} ${r.cash.symbol} supplied by the liquidator to the lender (debt repaid), ${r.collateral.quantity} ${r.collateral.symbol} to the liquidator, enforced with ${atts.map((a) => a.attestation.id).join(', ')}` });
    r.liquidation.attempts.push({ liquidator: code, wallet, outcome: ok ? 'liquidated' : `refused: ${r.refusal?.reason}`, time: rec.time, record: (rec as { id?: string }).id ?? '' });
    if (ok) { r.status = 'liquidated'; r.refusal = undefined; diffuser({ type: 'repo-liquidated', uetr: r.uetr, step: 6, detail: { id: r.id, variant: r.variant, liquidator: code } }); }
    repos.put(r);
    res.json(vue(r));
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

routeur.get('/api/repo', (_req, res) => res.json(repos.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(vue)));
routeur.get('/api/repo/:id', (req, res) => {
  const r = repos.get(req.params.id);
  if (!r) { res.status(404).json({ error: 'unknown repo' }); return; }
  res.json(vue(r));
});
routeur.get('/api/repo-variants', (_req, res) => res.json(VARIANTES));
/** Cas 2C : le prix qu'une VL donnerait maintenant, le taux EUR/USD lu sur la source de change (lecture seule, rien n'est signe). */
routeur.get('/api/repo-fx', async (req, res) => {
  try {
    const nav = String(req.query.nav ?? VARIANTES.C.nav!.defaultValue);
    if (!Number.isFinite(Number(nav)) || Number(nav) <= 0) { res.status(400).json({ error: 'nav must be a positive number (USD)' }); return; }
    res.json({ nav, currency: 'USD', ...(await prixDepuisVl(nav)) });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

/** La forme servie a l'ecran : les bigint en chaines, la sante calculee, les records de l'operation joints. */
function vue(r: Repo) {
  const json = JSON.parse(JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  return { ...json, health: sante(r), records: records.all().filter((x) => x.transactionOrEventId === r.id), keysAvailable: { borrower: !!cleDe(r.borrower, r.wallets), lender: !!cleDe(r.lender, r.wallets), liquidator: r.liquidator ? !!cleDe(r.liquidator, r.wallets) : false } };
}
export { ZERO };
