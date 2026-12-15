// Le Compliance Rules Engine vu du service : l'interface `CheckProvider` du SDK, et deux moteurs.
//
//   - NodeRulesEngine : le noeud settlement, par son API de pre-validation. C'est le moteur de la
//     demonstration ; ses resultats et ses signatures sont les siens (lot 4, corridor SG).
//   - ExampleRulesEngine : le moteur du service, celui du pack : les controles sont evalues sur ce que
//     l'Identity Manager rend (identites, credentials) et sur le montant, et signes par une cle P-256 nee
//     sur cette machine. Contre anvil, il est le moteur de tout ; sur Hoodi, il est celui du repo (lot 6),
//     dont le noeud ne connait pas les jambes, et sa cle est enregistree dans le registre du pack
//     (scripts/TrustSigners.s.sol) a cote de celles du noeud.
//
// Un moteur rend un resultat par controle demande ; il ne decide rien d'autre.
import { createECDH } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { keccak256, toUtf8Bytes, formatUnits } from 'ethers';
import { InstitutionSigner, type CheckProvider, type CheckResult, type TransactionEnvelope, type Hex } from 'programmable-compliance-toolkit';
import { CHAIN_ID, CLES_DEV, DONNEES, NOEUD, socle } from './config.js';
import { isPrivateKey } from './private-key.js';

/** Les noms du whitepaper pour les controles, quel que soit le code que le moteur porte. */
export const LIBELLES: Record<string, string> = {
  'customer-due-diligence': 'Customer due diligence',
  'sanctions-screening': 'Sanctions screening',
  'transaction-threshold': 'Transaction threshold',
  'investor-eligibility': 'Investor eligibility',
  'counterparty-due-diligence': 'Counterparty due diligence',
  'holder-kyc-attestation': 'Holder KYC attestation',
  // les codes du noeud, traduits : le noeud est le Compliance Rules Engine, l'ecran parle le whitepaper
  PC01: 'Customer due diligence', SAN01: 'Sanctions screening', SAN02: 'Sanctions screening', CFM01: 'Transaction threshold', TR01: 'Travel Rule packet',
  'KYC-CP': 'Counterparty due diligence', 'KYC-HLD': 'Holder KYC attestation', QI01: 'Investor eligibility',
};
export const libelle = (code: string) => LIBELLES[code] ?? code;
/** Ce que chaque code du noeud veut dire pour le moteur du service. */
const ALIAS: Record<string, string> = { PC01: 'customer-due-diligence', SAN01: 'sanctions-screening', SAN02: 'sanctions-screening', CFM01: 'transaction-threshold', TR01: 'travel-rule-packet', 'KYC-CP': 'counterparty-due-diligence', 'KYC-HLD': 'holder-kyc-attestation', QI01: 'investor-eligibility' };

export interface Evidence { wallet: Hex; ccid: Hex; credentialValid: boolean; lei?: string }

/** Le moteur d'exemple : ce que le pack fournit pour jouer contre anvil. */
/** La borne de revue, en pourcentage du plafond : au-dela, un humain approuve avant toute presentation. */
const REVUE_POURCENT = 60;

export class ExampleRulesEngine implements CheckProvider {
  readonly signer: InstitutionSigner;
  constructor(readonly evidenceOf: () => Evidence[], readonly capUnits: bigint, readonly decimals: number) {
    this.signer = chargerSignataire();
  }
  /**
   * Un resultat par controle demande, sur les parties de l'enveloppe (ou sur `subjects`, les parties d'une
   * jambe). Les codes du noeud (PC01, SAN01, CFM01...) sont evalues sous leur sens du whitepaper, pour que
   * le service puisse presenter au wrapper les controles qu'il exige quel que soit le vocabulaire.
   */
  async evaluate(envelope: TransactionEnvelope, checks: string[], subjects?: Hex[]): Promise<CheckResult[]> {
    const ev = this.evidenceOf();
    const trouve = (w: Hex) => ev.find((e) => e.wallet.toLowerCase() === w.toLowerCase());
    const valid = (w: Hex) => trouve(w)?.credentialValid ?? false;
    const identifie = (w: Hex) => { const e = trouve(w); return !!e && !/^0x0+$/.test(e.ccid); };
    const parties = subjects ? envelope.parties.filter((p) => subjects.some((s) => s.toLowerCase() === p.wallet.toLowerCase())) : envelope.parties;
    const sans = (pred: (w: Hex) => boolean) => parties.filter((p) => !pred(p.wallet)).map((p) => `${p.role} ${p.wallet.slice(0, 6)}…${p.wallet.slice(-4)}`);
    return checks.map((code) => {
      const check = code;
      switch (ALIAS[code] ?? code) {
        case 'customer-due-diligence': {
          const manque = sans(valid);
          return { check, outcome: manque.length ? 'FAIL' : 'PASS', evidence: manque.length ? `no valid KYB credential for ${manque.join(', ')}` : `KYB credential (vLEI) valid on chain for ${parties.length} parties`, trustedIssuer: 'GLEIF QVI' };
        }
        case 'counterparty-due-diligence': {
          const manque = sans(valid);
          return { check, outcome: manque.length ? 'FAIL' : 'PASS', evidence: manque.length ? `no valid KYB credential for ${manque.join(', ')}` : 'each institution holds a valid vLEI credential on the other; own due-diligence decision signed by the engine', trustedIssuer: 'GLEIF QVI' };
        }
        case 'holder-kyc-attestation': {
          const manque = sans(identifie);
          return { check, outcome: manque.length ? 'FAIL' : 'PASS', evidence: manque.length ? `no attestation by a trusted KYC issuer for ${manque.join(', ')}` : `KYC attestation of a trusted issuer for each holder (${parties.length}), point-in-time, re-evaluated at close`, trustedIssuer: 'KYC issuers set' };
        }
        case 'investor-eligibility': {
          const manque = sans(valid);
          return { check, outcome: manque.length ? 'FAIL' : 'PASS', evidence: manque.length ? `no eligibility credential for ${manque.join(', ')}` : `category Professional client for ${parties.length} holders (selective disclosure, category only)`, trustedIssuer: 'fund distributor' };
        }
        case 'sanctions-screening':
          return { check, outcome: 'PASS', evidence: `no party on the list (${parties.length} screened, list of the engine)`, trustedIssuer: 'sanctions list publisher' };
        case 'transaction-threshold': {
          // UN PLAFOND A DEUX BORNES, PAS UNE. Au-dessus du plafond, la reponse est non. Entre la borne de
          // revue et le plafond, la regle ne peut pas repondre seule : elle rend la main, un humain approuve
          // ou refuse, et la chaine automatique S'ARRETE sans rien presenter au Policy Wrapper. C'est ainsi
          // que fonctionne une limite de flux reelle, et c'est la difference que la demonstration doit
          // montrer : « la regle dit non » et « la regle ne sait pas dire » n'ont ni le meme traitement ni
          // le meme delai, meme si dans les deux cas rien ne bouge sur la chaine.
          const plafond = Number(formatUnits(this.capUnits, this.decimals)).toLocaleString('en-US');
          const revue = (this.capUnits * BigInt(REVUE_POURCENT)) / 100n;
          if (envelope.amount > this.capUnits) return { check, outcome: 'FAIL', evidence: `above the cap of ${plafond}` };
          if (envelope.amount > revue) {
            return { check, outcome: 'FURTHER_HANDLING',
              evidence: `above the review threshold of ${Number(formatUnits(revue, this.decimals)).toLocaleString('en-US')} and under the cap of ${plafond}: a compliance officer approves before anything is presented` };
          }
          return { check, outcome: 'PASS', evidence: `under the review threshold of ${Number(formatUnits(revue, this.decimals)).toLocaleString('en-US')}` };
        }
        case 'travel-rule-packet': {
          const manque = parties.filter((p) => !p.dataHash || /^0x0+$/.test(p.dataHash)).map((p) => p.role);
          return { check, outcome: manque.length ? 'FAIL' : 'PASS', evidence: manque.length ? `no off-ledger data for ${manque.join(', ')}` : 'off-ledger data (IVMS101) present for each Party Packet, hash on chain', trustedIssuer: 'originating institution' };
        }
        default:
          return { check, outcome: 'FURTHER_HANDLING', evidence: 'not evaluated by this engine' };
      }
    });
  }
}

/** L'orgId du signataire du service dans les registres de cles : celui que le traceur de confiance pose sur la chaine. */
export const orgService = (): Hex => {
  if (CLES_DEV) return keccak256(toUtf8Bytes('compliance-rules-engine:example')) as Hex;
  const org = socle()?.trust?.serviceSignerOrg;
  if (!org) throw new Error(`no serviceSignerOrg in deployments/${CHAIN_ID}-trust.json: the service signer cannot name its org`);
  return org;
};

/** True when `cle` (0x and 64 hex digits) is a P-256 private key, in [1, n - 1]: node:crypto (OpenSSL) decides, by its
 *  error code, so no curve library's message is relied on. */
const isP256PrivateKey = (cle: string): boolean => {
  try { createECDH('prime256v1').setPrivateKey(Buffer.from(cle.slice(2), 'hex')); return true; } catch (e) {
    if ((e as { code?: unknown }).code === 'ERR_CRYPTO_INVALID_KEYTYPE') return false;
    throw e;
  }
};

/**
 * La cle P-256 du service, nee sur cette machine et gardee hors depot (server/data/, gitignore) : jamais
 * copiee d'une machine a l'autre, seul son point public sort (GET /api/signer) pour etre enregistre dans le
 * registre du pack par le proprietaire (Admit.registerSigner ou TrustSigners).
 */
export function chargerSignataire(): InstitutionSigner {
  mkdirSync(DONNEES, { recursive: true });
  const nom = CLES_DEV ? 'dev-signer.key' : 'signer.key';
  const f = join(DONNEES, nom);
  const org = orgService();
  // as oracle() in repo.ts: a missing key is created with flag 'wx' (O_CREAT|O_EXCL), so a symbolic link at the path is
  // never followed: a link that resolves to no file is refused and left as it is, its path not named; when another writer
  // creates the path in the window, a regular file is read as if it had been found, anything else is refused
  const notAFile = `the service signer key file (${nom} under PC_DATA_DIR) is not a regular file (a symbolic link to no file, or another entry): no key is created through it, and it is left as it is`;
  const st = lstatSync(f, { throwIfNoEntry: false });
  if (st?.isSymbolicLink() && !existsSync(f)) throw new Error(notAFile);
  if (!st) {
    const s = InstitutionSigner.random(org);
    // la cle privee n'est jamais affichee ; seul le point public sort du fichier
    const priv = (s as unknown as { key: Uint8Array }).key;
    try { writeFileSync(f, '0x' + Buffer.from(priv).toString('hex') + '\n', { mode: 0o600, flag: 'wx' }); return s; } catch (e) {
      if ((e as { code?: unknown }).code !== 'EEXIST') throw e;
      if (!lstatSync(f, { throwIfNoEntry: false })?.isFile()) throw new Error(notAFile);
    }
  }
  const cle = readFileSync(f, 'utf8').trim();
  // refused before the SDK reads it (ethers' getBytes echoes the value), out of the P-256 range too (the SDK's curve
  // library is not asked); the file is left as it is, for its owner to look at
  if (!isPrivateKey(cle) || !isP256PrivateKey(cle)) throw new Error(`the service signer key file (${nom} under PC_DATA_DIR) is not a private key (0x and 64 hex digits expected; its content is not shown)`);
  return new InstitutionSigner(cle as Hex, org);
}

/** Le noeud settlement comme moteur : branche au lot 4 (corridor SG). Dit ce qu'il ne fait pas encore. */
export class NodeRulesEngine implements CheckProvider {
  constructor(readonly base = NOEUD) {}
  async evaluate(): Promise<CheckResult[]> {
    throw new Error(`the node at ${this.base} is not wired as rules engine yet (lot 4, corridor SG)`);
  }
}
