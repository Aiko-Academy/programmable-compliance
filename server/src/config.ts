// La configuration du service : tout vient de l'environnement (.env.production sur the host, hors depot) ou des
// traceurs du pack (deployments/<chainId>*.json). Aucune adresse ecrite ici.
import { readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fsCodeOf, readRegularFile } from './key-file.js';

export const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CHAIN_ID = Number(process.env.PC_CHAIN_ID ?? 560048);
export const RPC = process.env.PC_RPC ?? (CHAIN_ID === 560048 ? (process.env.HOODI_RPC ?? 'https://rpc.hoodi.ethpandaops.io') : 'http://127.0.0.1:8545');
export const DEPLOIEMENTS = process.env.PC_DEPLOYMENTS_DIR ?? join(RACINE, 'deployments');
export const DONNEES = process.env.PC_DATA_DIR ?? join(RACINE, 'server', 'data');
/** L'adresse du noeud de reglement : PC_NODE_URL, sans defaut (elle nomme un reseau prive, posee dans l'environnement du service). */
export const NOEUD = process.env.PC_NODE_URL ?? '';
/** Les cles de developpement (anvil seulement) : en production le noeud regle le transfert, jamais ce service. */
export const CLES_DEV = process.env.PC_DEV_KEYS === '1' && CHAIN_ID !== 560048;
/**
 * La cle de reglement d'une partie pour les jambes du repo (lot 6), que le noeud ne connait pas : en
 * developpement les comptes d'anvil (PC_DEV_KEY_<code>), en production la cle de la partie confiee au
 * service (PC_KEY_<code>), posee dans .env.production par le proprietaire. Absente : la jambe n'est pas
 * soumise, et le service le dit. Le liquidateur FI n'a qu'un portefeuille, celui du jeu du repo, dans les deux jeux.
 */
export const cleDe = (code: string, jeu: JeuDePortefeuilles = 'commun'): string | undefined => {
  const name = keyVariableOf(code, jeu);
  return name === undefined ? undefined : process.env[name];
};
/** The name of the variable cleDe reads: the first one set, in its order, with the semantics of `??` (an empty value
 *  is set, and stops the search); none set, undefined. The key itself is read by name (keyFrom, private-key.ts). */
export const keyVariableOf = (code: string, jeu: JeuDePortefeuilles = 'commun'): string | undefined =>
  [...(jeu === 'repo' || code === LIQUIDATEUR_FI ? [`PC_REPO_KEY_${code}`] : []), `PC_KEY_${code}`, `PC_DEV_KEY_${code}`]
    .find((name) => process.env[name] != null);

/**
 * LES PORTEFEUILLES DU REPO (31 octobre, proprietaire : des portefeuilles a part pour les cas 2C et 2D, admis avec les
 * memes LEI et credentials vLEI, pour qu'une demonstration ne croise jamais un test d'the ledger view ou de la settlement sur les
 * portefeuilles des noeuds settlement). Cles nees sur the host (deploy/poser-portefeuilles-repo.sh), jamais copiees ailleurs :
 * PC_REPO_KEY_<code>, adresses PC_REPO_<code>_ADDRESS. Absentes : 2C et 2D gardent les portefeuilles communs.
 *
 * LE LIQUIDATEUR EST UNE FI AUTORISEE (proprietaire, 1er novembre : le dealer FX ne fait que le change sur la chaine).
 * Sa propre identite, son LEI et son credential vLEI ; un seul portefeuille, ne sur the host avec le jeu du repo, servi
 * aussi dans le jeu commun pour le cas 2B. Le jeu du repo ne porte plus le dealer FX.
 */
export const LIQUIDATEUR_FI = 'LQFI';
export type JeuDePortefeuilles = 'commun' | 'repo';
export const VARIANTES_JEU_REPO = ['C', 'D'];
export const jeuRepoPose = (): boolean => ['FRBK', 'SGBK', LIQUIDATEUR_FI].every((c) => !!process.env[`PC_REPO_${c}_ADDRESS`]);

export type Hex = `0x${string}`;

export interface Socle {
  chainId: number; block: number; owner: Hex;
  ComplianceKeyRegistry: Hex; InstitutionSignatureVerifier: Hex; TeeTrustRegistry: Hex; TeeAttestationVerifier: Hex; ZkCheckRegistry: Hex;
  VLEICredentialDataValidator: Hex; IdentityRegistry: Hex; CredentialRegistry: Hex; PolicyManager: Hex; ERC20TransferExtractor: Hex;
  RequiredChecksPolicy: Hex; EnvelopeBindingPolicy: Hex; IdentityGatedPolicy: Hex; AttestationValidatorPolicy: Hex;
}
export interface WrapperDeploye { PolicyWrapper: Hex; symbol: string; underlying: Hex; block: number; policyVersion: number; policyDescriptor: Hex }

/**
 * A pack tracker, as the routes may answer with a refusal of its read in a 500 body: a refusal names the tracker by its
 * base name under PC_DEPLOYMENTS_DIR (or `named by` the variable that gives its path) and Node's error code only, never
 * a path nor Node's own error, and never a part of the tracker's content. Absent (null) only when the open finds no
 * entry (ENOENT: nothing at the path, a dangling link, a missing folder). The read goes through readRegularFile
 * (key-file.ts): a descriptor checked to be a regular file before any byte is read, so a directory or a FIFO is refused
 * at once.
 */
const lire = <T>(f: string, by = 'under PC_DEPLOYMENTS_DIR'): T | null => {
  const told = `the pack tracker ${basename(f)} ${by}`;
  const text = readRegularFile(f, {
    fs: (e) => new Error(`${told} cannot be read: file system error ${fsCodeOf(e)} (no path is shown)`),
    notAFile: () => new Error(`${told} is not a regular file (a directory, a FIFO or another entry): nothing is read from it`),
  });
  if (text === null) return null;
  try { return JSON.parse(text) as T; } catch {
    // JSON.parse's message quotes the start of its input: the refusal shows none of it
    throw new Error(`${told} is not valid JSON (its content is not shown)`);
  }
};
/** A tracker whose path a variable may give (a rehearsal on a fork): read from that path when it is set, named by it. */
const readOverridable = <T>(variable: string, fallback: string): T | null => {
  const f = process.env[variable];
  return f != null ? lire<T>(f, `named by ${variable}`) : lire<T>(fallback);
};
/** The entries of the deployments folder; none when the folder does not exist (ENOENT). Any other failure of node:fs is
 *  refused naming PC_DEPLOYMENTS_DIR and Node's error code only. */
const deploymentEntries = (): string[] => {
  try { return readdirSync(DEPLOIEMENTS); } catch (e) {
    if ((e as { code?: unknown } | null | undefined)?.code === 'ENOENT') return [];
    throw new Error(`the deployments folder (PC_DEPLOYMENTS_DIR) cannot be listed: file system error ${fsCodeOf(e)} (no path is shown)`);
  }
};

/**
 * Le socle du pack sur la chaine servie, tel que Deploy l'a ecrit. Absent : le service le dit, il n'invente rien.
 * `attestationDomain` est le contrat verifiant du domaine EIP-712 des attestations : le verificateur du pack,
 * ou celui en service quand TrustSigners a pose le verificateur du pack a son domaine (<chainId>-trust.json).
 */
export function socle(chainId: number = CHAIN_ID): (Socle & { attestationDomain: Hex; trust?: Trust }) | null {
  const s = lire<Socle>(join(DEPLOIEMENTS, `${chainId}.json`));
  if (!s) return null;
  const trust = lire<Trust>(join(DEPLOIEMENTS, `${chainId}-trust.json`));
  return { ...s, attestationDomain: trust?.attestationDomain ?? s.InstitutionSignatureVerifier, ...(trust ? { trust } : {}) };
}
export interface Trust { InstitutionSignatureVerifierLiveDomain: Hex; attestationDomain: Hex; liveInstitutionVerifier: Hex; liveTeeVerifier: Hex; keysMirrored: number; serviceSignerOrg: Hex; serviceSignerQx: Hex; serviceSignerQy: Hex; block: number }

/** Les wrappers deployes sur une chaine (la chaine servie par defaut) : un fichier par symbole, ecrit par DeployWrapper. */
export function wrappers(chainId: number = CHAIN_ID): WrapperDeploye[] {
  return deploymentEntries()
    .filter((f) => f.startsWith(`${chainId}-`) && f.endsWith('.json') && !f.includes('example-token'))
    .map((f) => lire<WrapperDeploye>(join(DEPLOIEMENTS, f)))
    .filter((w): w is WrapperDeploye => !!w && !!w.PolicyWrapper);
}

/** Les parties de la demonstration : adresses par l'environnement, identites lues sur la chaine. */
/** `bic` est celui de l'ecran (le vLEI d'illustration) ; `bicNoeud` celui que le referentiel du noeud connait. */
export interface PartieConfig { code: 'FRBK' | 'SGBK' | 'FXD' | 'LQFI'; nom: string; bic: string; bicNoeud: string; pays: string; wallet: Hex; role: 'originator' | 'beneficiary' | 'fx-dealer' | 'liquidator' }
export function parties(jeu: JeuDePortefeuilles = 'commun'): PartieConfig[] {
  const p: PartieConfig[] = [];
  const repo = (c: string) => (jeu === 'repo' ? (process.env[`PC_REPO_${c}_ADDRESS`] as Hex | undefined) : undefined);
  const fr = repo('FRBK') ?? (process.env.PC_FRENCH_BANK_ADDRESS as Hex | undefined);
  const sg = repo('SGBK') ?? (process.env.PC_SINGAPORE_BANK_ADDRESS as Hex | undefined);
  const fx = jeu === 'repo' ? undefined : (process.env.PC_FX_DEALER_ADDRESS as Hex | undefined);
  const lq = process.env[`PC_REPO_${LIQUIDATEUR_FI}_ADDRESS`] as Hex | undefined;
  if (fr) p.push({ code: 'FRBK', nom: 'French FI', bic: process.env.PC_FRENCH_FI_BIC ?? 'FRXXFRPPXXX', bicNoeud: process.env.PC_FRENCH_FI_NODE_BIC ?? 'FRXXFRPP001', pays: 'FR', wallet: fr, role: 'originator' });
  if (sg) p.push({ code: 'SGBK', nom: 'Singapore FI', bic: process.env.PC_SINGAPORE_FI_BIC ?? 'SGXXSGSGXXX', bicNoeud: process.env.PC_SINGAPORE_FI_NODE_BIC ?? 'SGXXSGSG001', pays: 'SG', wallet: sg, role: 'beneficiary' });
  if (fx) p.push({ code: 'FXD', nom: 'FX dealer', bic: process.env.PC_FX_DEALER_BIC ?? 'FRXXFRPP002', bicNoeud: process.env.PC_FX_DEALER_NODE_BIC ?? 'FRXXFRPP002', pays: 'FR', wallet: fx, role: 'fx-dealer' });
  // le noeud ne connait pas le liquidateur : il ne regle que les jambes du repo, signees par le service
  if (lq) p.push({ code: LIQUIDATEUR_FI, nom: 'Authorised FI', bic: process.env.PC_LIQUIDATOR_FI_BIC ?? 'SGXXSGSG002', bicNoeud: process.env.PC_LIQUIDATOR_FI_BIC ?? 'SGXXSGSG002', pays: 'SG', wallet: lq, role: 'liquidator' });
  return p;
}

/**
 * LES CHAINES QUE LA DEMONSTRATION NOMME. Une jambe porte la chaine de son rail, elle ne la suppose pas : le
 * choix binaire « 6565 sinon Hoodi » etait un defaut latent, et il devient bloquant le jour ou une monnaie
 * prend sa propre chaine (decision du proprietaire du 16 septembre : donner au dollar de Singapour son
 * SGD Testnet, une chaine Besu dediee, pour que chaque emetteur garde son registre).
 *
 * Ajouter une chaine ne demande pas de toucher a ce fichier : `PC_CHAINES` en declare autant qu'on veut,
 * sous la forme `id:nom:explorateur`, separees par des virgules. Exemple :
 *   PC_CHAINES=7020:SGD Testnet:https://explorer.sgd-testnet.example
 * Une entree d'environnement remplace une entree par defaut de meme identifiant.
 */
export interface Chaine { id: number; nom: string; explorateur: string }
const CHAINES_PAR_DEFAUT: Chaine[] = [
  { id: 560048, nom: 'Hoodi', explorateur: 'https://hoodi.etherscan.io' },
  { id: 6565, nom: 'Shared Ledger', explorateur: 'https://explorer.shared-ledger.eu' },
];
function lireChaines(): Map<number, Chaine> {
  const m = new Map<number, Chaine>(CHAINES_PAR_DEFAUT.map((c) => [c.id, c]));
  for (const morceau of (process.env.PC_CHAINES ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const i = morceau.indexOf(':'); const j = morceau.indexOf(':', i + 1);
    if (i < 0 || j < 0) continue;
    const id = Number(morceau.slice(0, i));
    if (!Number.isFinite(id) || id <= 0) continue;
    m.set(id, { id, nom: morceau.slice(i + 1, j).trim(), explorateur: morceau.slice(j + 1).trim().replace(/\/$/, '') });
  }
  return m;
}
export const CHAINES = lireChaines();
export const chaineDe = (id: number): Chaine | undefined => CHAINES.get(id);
export const nomDeChaine = (id: number): string => CHAINES.get(id)?.nom ?? `chain ${id}`;

/**
 * LA CHAINE DE CHAQUE RAIL DU PONT. Les deux valent la meme aujourd'hui ; le jour ou le dollar de Singapour
 * passe sur sa propre chaine, seule `PC_CHAINE_RAIL_SGD` change, avec l'entree `PC_CHAINES` qui la nomme.
 */
export const CHAINE_RAIL_EUR = Number(process.env.PC_CHAINE_RAIL_EUR ?? 6565);
export const CHAINE_RAIL_SGD = Number(process.env.PC_CHAINE_RAIL_SGD ?? 6565);

/**
 * LE REPO SUR DEUX REGISTRES (cas 2C, 30 octobre) : le collateral reste sur Ethereum (wFUND, Hoodi), le cash
 * est un euro tokenise hypothetique sur le registre prive (wtEUR, Shared Ledger). Chaque jambe porte sa
 * chaine ; seul le cash de 2C la change.
 */
export const CHAINE_CASH_2C = Number(process.env.PC_REPO_C_CASH_CHAIN ?? 6565);

/**
 * LE RPC D'UNE CHAINE. La chaine servie garde `PC_RPC` ; une autre se donne par `PC_RPC_<id>`. Le Shared
 * Ledger refuse les envois sur ses noms publics depuis le 25 octobre (the host/the node/nginx/njs/rpc-garde.js) :
 * le service qui regle une jambe sur 6565 doit pointer `PC_RPC_6565` sur le reseau prive ou le tailnet. Le
 * defaut public ne sert qu'aux lectures, et un envoi refuse le dit.
 */
const RPC_PAR_DEFAUT: Record<number, string> = { 6565: 'https://rpc.shared-ledger.eu/shared-ledger-rpc' };
export function rpcDe(chainId: number): string {
  if (chainId === CHAIN_ID) return RPC;
  return process.env[`PC_RPC_${chainId}`] ?? RPC_PAR_DEFAUT[chainId] ?? '';
}

/**
 * LA SOURCE DE CHANGE DU PRIX DE 2C. La VL d'FUND est en dollars, le pret en euros : le prix de reference en
 * euros est le produit de la VL signee et du taux EUR/USD lu sur l'OnchainFXProvider deploye (Hoodi), au bloc
 * de la lecture. Adresses dans le traceur `<chaine>-fx-source.json`, jamais ici.
 */
export interface SourceFx { chainId: number; OnchainFXProvider: Hex; EUR: Hex; USD: Hex }
export function sourceFx(): SourceFx | null {
  const f = deploymentEntries().find((x) => x.endsWith('-fx-source.json'));
  return f ? lire<SourceFx>(join(DEPLOIEMENTS, f)) : null;
}

/**
 * LE MARCHE MORPHO BLUE A PORTE DU CAS 2D (31 octobre, decision du proprietaire : un marche Morpho Blue sur Hoodi
 * avec une porte devant). Traceur ecrit par DeployMarket ; une repetition sur fork donne le sien par
 * `PC_MARKET_TRACKER`, jamais par-dessus celui de la chaine reelle.
 */
export interface Marche { Morpho: Hex; marketId: Hex; loanToken: Hex; collateralToken: Hex; SignedPriceOracle: Hex; oracleSigner: Hex; irm: Hex; MarketVenuePolicy: Hex; MarketGate: Hex; policyLabel: string; block: number; mode?: 'unwrap-on-the-fly'; loanWrapper?: Hex; collateralWrapper?: Hex }
export function marche(chainId: number = CHAIN_ID): Marche | null {
  return readOverridable<Marche>('PC_MARKET_TRACKER', join(DEPLOIEMENTS, `${chainId}-morpho-market.json`));
}
/**
 * LE SECOND MODE DE 2D (18 novembre, proprietaire : « un wrap vers policy wrapper, transfer du wrapper puis unwrap a la
 * volee pour les deplacer dans Morpho Blue Market », et de meme pour la liquidation). Un marche Morpho Blue sur les
 * jetons SOUS-JACENTS (FUND contre EURX) et sa porte UnwrapMarketGate : la partie deplace son Policy Wrapper sous
 * politique jusqu'a la porte, qui deballe a la volee dans le marche, et remballe ce que le marche paie avant la jambe
 * de sortie, dans la meme transaction. Traceur ecrit par DeployUnwrapMarket (`loanWrapper`, `collateralWrapper`).
 */
export function marcheDeballe(chainId: number = CHAIN_ID): Marche | null {
  return readOverridable<Marche>('PC_MARKET_UNWRAP_TRACKER', join(DEPLOIEMENTS, `${chainId}-morpho-market-unwrap.json`));
}

export function explorateurTx(hash: string, chainId: number = CHAIN_ID): string {
  const c = CHAINES.get(chainId);
  return c ? `${c.explorateur}/tx/${hash}` : '';
}
export function explorateurAdresse(a: string, chainId: number = CHAIN_ID): string {
  const c = CHAINES.get(chainId);
  return c ? `${c.explorateur}/address/${a}` : '';
}

/** Le taux EUR/SGD du corridor, celui que le noeud applique a defaut de <XchgRate> (UC2A_RATE_SGD_1E6). */
export const TAUX_SGD = Number(process.env.PC_RATE_EUR_SGD ?? '1.4712');
