// Le noeud settlement, Compliance Rules Engine et regleur de la demonstration : l'initiation d'un pacs.008 sur
// le corridor FR->SG, la lecture de ses controles (codes du noeud, traduits a l'ecran), le reglement par
// l'orchestrateur UC2a sur les deux Policy Wrappers du pack, et les jambes reglees (Hoodi, pont SGD).
// Le service ne signe rien ici : il instruit, il lit, il compose.
import { NOEUD } from './config.js';
import type { Hex } from './config.js';
import { diffuser } from './evenements.js';
import { publicText } from './public-error.js';

const EMAIL = process.env.PC_NODE_EMAIL ?? '';
const PASSWORD = process.env.PC_NODE_PASSWORD ?? process.env.PC_ADMIN_PASSWORD ?? '';
const TT = 'CROSS_BORDER_VIA_BLOCKCHAIN_ACCOUNT';

// Les personas du formulaire d'the ledger view, par pays du BIC : le noeud ne connait qu'elles.
const PERSONAS: Record<string, { person: string; account: string; street: string; city: string }> = {
  FR: { person: 'Bob Smith', account: 'FR7630009028379876543210940', street: '18 Avenue des Horizons', city: 'Paris' },
  SG: { person: 'George Smith', account: '4012345678', street: 'Suite 16-08, Meridian House', city: 'Singapore' },
  AU: { person: 'Alice Smith', account: '12345678', street: '42 Harbour View Road', city: 'Sydney' },
  IN: { person: 'Charlie Smith', account: '100123456780', street: '88 Lotus Business Park', city: 'New Delhi' },
};

let jeton: { token: string; at: number } | null = null;
async function auth(): Promise<Record<string, string>> {
  if (!EMAIL) throw new Error('PC_NODE_EMAIL missing: the service cannot log into the node');
  if (!PASSWORD) throw new Error('PC_NODE_PASSWORD (or PC_ADMIN_PASSWORD) missing: the service cannot log into the node');
  if (!jeton || Date.now() - jeton.at > 20 * 60_000) {
    const r = await fetch(`${NOEUD}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
    if (!r.ok) throw new Error(`node login failed: HTTP ${r.status}`);
    jeton = { token: ((await r.json()) as { token: string }).token, at: Date.now() };
  }
  return { Authorization: `Bearer ${jeton.token}` };
}

export function pacs008(p: { srcBic: string; dstBic: string; srcCcy: string; dstCcy: string; instd: number; settled: number; purpose?: string }): { uetr: string; xml: string } {
  const u = crypto.randomUUID();
  const cc = (b: string) => b.slice(4, 6).toUpperCase();
  const payer = PERSONAS[cc(p.srcBic)] ?? PERSONAS.FR, payee = PERSONAS[cc(p.dstBic)] ?? PERSONAS.SG;
  const ts = Date.now();
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pacs.008.001.13"><FIToFICstmrCdtTrf>
  <GrpHdr><MsgId>PC-${ts}</MsgId><NbOfTxs>1</NbOfTxs>
    <InstgAgt><FinInstnId><BICFI>${p.srcBic}</BICFI></FinInstnId></InstgAgt>
    <InstdAgt><FinInstnId><BICFI>${p.dstBic}</BICFI></FinInstnId></InstdAgt></GrpHdr>
  <CdtTrfTxInf>
    <PmtId><InstrId>INSTR-${ts}</InstrId><EndToEndId>PC-${ts}</EndToEndId><TxId>TX-${ts}</TxId><UETR>${u}</UETR></PmtId>
    <IntrBkSttlmAmt Ccy="${p.dstCcy}">${p.settled}</IntrBkSttlmAmt><InstdAmt Ccy="${p.srcCcy}">${p.instd}</InstdAmt>
    <Dbtr><Nm>${payer.person}</Nm><PstlAdr><StrtNm>${payer.street}</StrtNm><TwnNm>${payer.city}</TwnNm><Ctry>${cc(p.srcBic)}</Ctry></PstlAdr><CtryOfRes>${cc(p.srcBic)}</CtryOfRes></Dbtr>
    <DbtrAcct><Id><Othr><Id>${payer.account}</Id></Othr></Id></DbtrAcct>
    <DbtrAgt><FinInstnId><BICFI>${p.srcBic}</BICFI></FinInstnId></DbtrAgt>
    <CdtrAgt><FinInstnId><BICFI>${p.dstBic}</BICFI></FinInstnId></CdtrAgt>
    <Cdtr><Nm>${payee.person}</Nm><PstlAdr><StrtNm>${payee.street}</StrtNm><TwnNm>${payee.city}</TwnNm><Ctry>${cc(p.dstBic)}</Ctry></PstlAdr><CtryOfRes>${cc(p.dstBic)}</CtryOfRes></Cdtr>
    <CdtrAcct><Id><Othr><Id>${payee.account}</Id></Othr></Id></CdtrAcct>
    <Purp><Cd>${p.purpose ?? 'GDDS'}</Cd></Purp><RmtInf><Ustrd>Programmable Compliance demonstration</Ustrd></RmtInf>
  </CdtTrfTxInf>
</FIToFICstmrCdtTrf></Document>`;
  return { uetr: u, xml };
}

export interface ControleDuNoeud { code: string; ok: boolean; status: string; participant?: string; proof?: unknown }
export interface DemandeDuNoeud { id: string; status: string; complianceOutcome?: string; uetr?: string; attestationHash?: string; checks: ControleDuNoeud[]; settlementStatus?: string; raw: Record<string, unknown> }

/** L'initiation : le pacs.008 part chez le noeud, qui rend l'identifiant de sa demande de pre-validation. */
export async function initier(p: Parameters<typeof pacs008>[0]): Promise<{ preValidationId: string; uetr: string }> {
  const { uetr, xml } = pacs008(p);
  const r = await fetch(`${NOEUD}/api/pre-validation/initiate?transactionType=${TT}`, { method: 'POST', headers: { ...(await auth()), 'content-type': 'application/xml' }, body: xml });
  if (!r.ok) throw new Error(`node initiate failed: HTTP ${r.status} ${await r.text()}`);
  const j = (await r.json()) as { preValidationId: string };
  return { preValidationId: j.preValidationId, uetr };
}

export async function lire(id: string): Promise<DemandeDuNoeud> {
  const r = await fetch(`${NOEUD}/api/pre-validation/prevalidation-requests/${id}`, { headers: await auth() });
  if (!r.ok) throw new Error(`node read failed: HTTP ${r.status}`);
  const d = (await r.json()) as Record<string, unknown> & { participants?: { bic?: string; checkOutcomes: { checkCode: string; verifiedResult?: boolean; status: string; proof?: unknown }[] }[] };
  const checks: ControleDuNoeud[] = (d.participants ?? []).flatMap((p) => p.checkOutcomes.map((c) => ({ code: c.checkCode, ok: !!c.verifiedResult, status: c.status, participant: p.bic, proof: typeof c.proof === 'string' ? publicText(c.proof) : c.proof })));
  return { id, status: String(d.status ?? ''), complianceOutcome: d.complianceOutcome as string | undefined, uetr: d.uetr as string | undefined, attestationHash: d.attestationHash as string | undefined, settlementStatus: d.settlementStatus as string | undefined, checks, raw: d };
}

/** Attendre la fin des controles (le noeud passe de VALIDATING a VALIDATED ou REJECTED). */
export async function attendre(id: string, ms = 90_000): Promise<DemandeDuNoeud> {
  const fin = Date.now() + ms;
  let d = await lire(id);
  while (d.status === 'VALIDATING' && Date.now() < fin) { await new Promise((r) => setTimeout(r, 2000)); d = await lire(id); }
  return d;
}

// `source` DIT QUI A DIT NON, et c'est la seule chose qu'un lecteur de conformite veut savoir d'un
// echec : 'policy' = une regle a mordu, le refus est le produit de la demonstration ; 'node' = le
// reglement n'a pas eu lieu (noeud injoignable, pre-validation absente, jambe qui echoue, attente
// epuisee), et aucune politique ne s'est prononcee. Les deux arrivaient ici par le meme `ok: false`,
// et l'ecran du transfert annoncait « Refused by the Policy Wrapper » pour un simple HTTP 409.
export interface ReglementDuNoeud { ok: boolean; txHash?: Hex; error?: string; source?: 'policy' | 'node'; route?: string; legs?: Record<string, unknown>; onchain?: Record<string, unknown> }

/**
 * Le reglement par le noeud (orchestrateur UC2a, quatre jambes gatees, ponts), puis ce qu'il a ecrit sur les
 * chaines. Le noeud repond 202 quand le reglement depasse sa fenetre synchrone (le corridor FR->SG traverse deux
 * ponts, environ quatre minutes) : on attend alors son etat sur la demande de pre-validation, jusqu'a huit
 * minutes. Idempotent : une demande deja reglee rend son reglement.
 */
/** M4 DUREE : le noeud traverse les deux ponts L'UN APRES L'AUTRE, une minute chacun (mesure du 16 septembre :
 *  clic a 07:06:3x, pont euro a 07:07:26, pont dollar a 07:08:31, les quatre jambes a 07:09:24). On ne peut pas
 *  raccourcir cela depuis ce service, mais on peut le MONTRER : a chaque sondage, une jambe nouvellement posee
 *  par le noeud est diffusee, et la page allume son etape au lieu de rester figee jusqu'a la fin.
 *  MESURE DU RELAIS, le 16 septembre : il fonctionne, mais le noeud ne remplit `settlementLegs` qu'A LA FIN, si
 *  bien que les deux traversees arrivent ensemble au dernier sondage et que l'ecran attend quand meme. Le relais
 *  reste : il servira le jour ou le noeud publiera ses jambes au fil de l'eau (demande faite a sa session, avec
 *  celle de traverser les deux ponts en parallele, qui rendrait une minute par UC2a). */
function signaler(uetr: string | undefined, d: DemandeDuNoeud, vus: Set<string>) {
  if (!uetr) return;
  const legs = ((d.raw as { settlementLegs?: Record<string, { aller?: { depotTx?: string }; retour?: { depotTx?: string } }> } | undefined)?.settlementLegs ?? {});
  const paires: [string, string | undefined][] = [
    ['bridge-eur', legs.pont?.aller?.depotTx],
    ['bridge-sgd', legs.pontDest?.aller?.depotTx],
    ['unwrap-sgd', legs.pontDest?.retour?.depotTx],
  ];
  for (const [phase, tx] of paires) if (tx && !vus.has(phase)) { vus.add(phase); diffuser({ type: 'settling-progress', uetr, step: 3, detail: { phase, tx } }); }
}

export async function regler(id: string, uetr?: string, attenteMs = 8 * 60_000): Promise<ReglementDuNoeud> {
  const d0 = await lire(id);
  const etat = (d: DemandeDuNoeud) => String(d.settlementStatus ?? '');
  if (!['SETTLED', 'SETTLEMENT_FAILED', 'FAILED', 'REFUSED'].includes(etat(d0))) {
    const r = await fetch(`${NOEUD}/api/settlement/initiate/${id}`, { method: 'POST', headers: { ...(await auth()), 'content-type': 'application/json' }, body: '{}' });
    const j = (await r.json().catch(() => ({}))) as ReglementDuNoeud & { error?: string };
    if (!r.ok) return { ok: false, source: 'node', error: j.error !== undefined ? publicText(j.error) : publicText(`HTTP ${r.status}`) };
  }
  const fin = Date.now() + attenteMs;
  const vus = new Set<string>();
  let d = await lire(id); signaler(uetr, d, vus);
  while (!['SETTLED', 'SETTLEMENT_FAILED', 'FAILED', 'REFUSED'].includes(etat(d)) && Date.now() < fin) { await new Promise((x) => setTimeout(x, 5000)); d = await lire(id); signaler(uetr, d, vus); }
  const raw = d.raw as { settlementTx?: string; settlementLegs?: Record<string, unknown>; settlementVia?: string; refusal?: unknown; failureReason?: string };
  let onchain: Record<string, unknown> | undefined;
  try { const o = await fetch(`${NOEUD}/api/settlement/${id}/onchain`, { headers: await auth() }); if (o.ok) onchain = (await o.json()) as Record<string, unknown>; } catch { /* pas d'onchain */ }
  if (etat(d) === 'SETTLED' && raw.settlementTx) return { ok: true, txHash: raw.settlementTx as Hex, route: raw.settlementVia, legs: raw.settlementLegs, onchain };
  const refus = typeof raw.refusal === 'string' ? publicText(raw.refusal) : raw.refusal ? publicText(JSON.stringify(raw.refusal).slice(0, 300)) : undefined;
  // Un refus se reconnait a ce que le noeud en PORTE un, ou a ce qu'il a conclu REFUSED. Tout le reste
  // (SETTLEMENT_FAILED, FAILED, l'attente epuisee) est un reglement qui n'a pas abouti : aucune regle ne
  // s'est prononcee, et l'annoncer comme un refus de politique serait un faux verdict de conformite.
  const source: 'policy' | 'node' = refus || etat(d) === 'REFUSED' ? 'policy' : 'node';
  return { ok: false, source, error: refus ?? (raw.failureReason !== undefined ? publicText(raw.failureReason) : undefined) ?? (etat(d) ? publicText(`node settlement ${etat(d)}`) : publicText('the node is still settling: try again')), legs: raw.settlementLegs, onchain };
}

// ── UC2c : le corridor VASP a rampes FR->SG (complement du rail UC2a de 1A) ──────────────────────────────
// Trois pre-validations distinctes (on-ramp, crossing, off-ramp), chacune son transactionType, son UETR, son
// reglement, sur l'orchestrateur VaspTransfer du noeud. La monnaie on-chain est USDX de bout en bout ; le
// change fiat se fait hors chaine aux deux rampes. La FORME du pacs.008 (enveloppe DgtlMny, types de
// portefeuille cote a cote, passeport du porteur, LEI du VASP crediteur, sauts de la rampe entrante) EST
// CELLE DU NOEUD (settlement-node `scripts/e2e-uc-all.mjs` `intentPacs`, exporte) : on la reproduit fidelement,
// corridor FR->SG fige, sinon la validation de forme du noeud refuse le message. Le receveur SG est BANK_SG1
// (`0xadEe3140`, deja pleinement admis). Cotations mesurees sur le noeud vivant le 2026-10-09.
export const UC2C_RAMPES = ['onramp', 'crossing', 'offramp'] as const;
export type RampeUc2c = typeof UC2C_RAMPES[number];
const TT_UC2C: Record<RampeUc2c, string> = {
  onramp: 'CROSS_BORDER_VIA_ON_RAMP', crossing: 'CROSS_BORDER_VIA_DIRECT_STABLECOIN', offramp: 'CROSS_BORDER_VIA_OFF_RAMP',
};

// Les identites que le referentiel du noeud porte pour ce corridor : le pacs.008 les nomme a l'identique,
// sinon le croisement LEI<->BIC<->portefeuille du noeud refuse. Figees depuis le referentiel the ledger view du noeud.
const UC2C_PERSONAS: Record<'FR' | 'SG', { person: string; walletPerson: string; passport: string; account: string; wallet: string; street: string; city: string }> = {
  FR: { person: 'Bob Smith', walletPerson: 'Ben Smith', passport: 'B343122111', account: 'FR7630009028379876543210940', wallet: '0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38', street: '18 Avenue des Horizons', city: 'Paris' },
  SG: { person: 'George Smith', walletPerson: 'George Smith', passport: 'G5678912345', account: '4012345678', wallet: '0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde', street: 'Suite 16-08, Meridian House', city: 'Singapore' },
};
// The node's own referential identifiers for this corridor. The real LEIs and the beneficiary VASP name and id
// live in the host's private environment, so they never sit in this public tree; the fallbacks are demo
// values. They must match the node's referential exactly or the LEI<->BIC<->wallet crossing refuses.
const UC2C_VASP_FR2 = { bic: 'FRXXFRPP002', name: 'French Financial Institution 2', lei: process.env.PC_UC2C_VASP_FR_LEI ?? 'DEMO000000000000000000', wallet: '0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c' };
const UC2C_FI_NAMES: Record<string, string> = { FRXXFRPP001: 'French Financial Institution 1', FRXXFRPP002: 'French Financial Institution 2' };
const UC2C_SG_VASP_LEI = process.env.PC_UC2C_VASP_SG_LEI ?? 'DEMO000000000000000001';
const UC2C_VASP_NM = process.env.PC_UC2C_VASP_NM ?? 'Demo VASP';
const UC2C_VASP_ID = process.env.PC_UC2C_VASP_ID ?? 'VASP-DEMO-0001';

interface ConfigRampe {
  tt: string; srcBic: string; dstBic: string; srcCcy: string; dstCcy: string; instd: number; settled: number;
  dbtrWallet: boolean; cdtrWallet: boolean; cdtrLei: boolean; payeePassport: boolean; intrmyAgt1Lei?: string; onRampHops?: string[];
  label: string;
}
const RAMPES_FRSG: Record<RampeUc2c, ConfigRampe> = {
  onramp:   { tt: TT_UC2C.onramp,   srcBic: 'FRXXFRPP001', dstBic: 'FRXXFRPP002', srcCcy: 'EUR',  dstCcy: 'USDX', instd: 29, settled: 25, dbtrWallet: true, cdtrWallet: true,  cdtrLei: true,  payeePassport: false, onRampHops: ['FRXXFRPP001', 'FRXXFRPP001', 'FRXXFRPP002'], label: 'on-ramp (EUR fiat to USDX at the sender)' },
  crossing: { tt: TT_UC2C.crossing, srcBic: 'FRXXFRPP001', dstBic: 'SGXXSGSG001', srcCcy: 'USDX', dstCcy: 'USDX', instd: 25, settled: 25, dbtrWallet: true, cdtrWallet: true,  cdtrLei: false, payeePassport: true,  label: 'crossing (USDX from French FI to Singapore FI)' },
  offramp:  { tt: TT_UC2C.offramp,  srcBic: 'SGXXSGSG001', dstBic: 'SGXXSGSG001', srcCcy: 'USDX', dstCcy: 'SGD',  instd: 25, settled: 32, dbtrWallet: true, cdtrWallet: false, cdtrLei: false, payeePassport: true,  intrmyAgt1Lei: UC2C_SG_VASP_LEI, label: 'off-ramp (USDX to SGD fiat at the receiver)' },
};
export const labelRampe = (ramp: RampeUc2c) => RAMPES_FRSG[ramp].label;
const partyUc2c = (bic: string) => UC2C_PERSONAS[(bic.slice(4, 6).toUpperCase() as 'FR' | 'SG')] ?? UC2C_PERSONAS.FR;

/** Le pacs.008 d'une rampe UC2c FR->SG, reproduction fidele de la forme du noeud (voir en-tete du bloc). */
export function pacs008Uc2c(ramp: RampeUc2c): { uetr: string; xml: string } {
  const r = RAMPES_FRSG[ramp];
  const u = crypto.randomUUID();
  const t = Date.now();
  const payer = partyUc2c(r.srcBic), payee = partyUc2c(r.dstBic);
  const payerCc = r.srcBic.slice(4, 6).toUpperCase(), payeeCc = r.dstBic.slice(4, 6).toUpperCase();
  const lp = r.cdtrLei ? UC2C_VASP_FR2 : null;
  const hops = (r.onRampHops ?? []).map((bic, i) => {
    const n = i + 1;
    const acct = n === 1 ? `<IntrmyAgt1Acct><Id><Othr><Id>${payer.account}</Id></Othr></Id></IntrmyAgt1Acct>` : '';
    return `<IntrmyAgt${n}><Nm>${UC2C_FI_NAMES[bic] ?? bic}</Nm><FinInstnId><BICFI>${bic}</BICFI></FinInstnId></IntrmyAgt${n}>${acct}`;
  }).join('');
  const dbtrId = r.onRampHops ? `<Id><PrvtId><Othr><Id>${payer.passport}</Id></Othr></PrvtId></Id>` : '';
  const cdtr = lp
    ? `<Cdtr><Nm>${lp.name}</Nm><PstlAdr><Ctry>${payeeCc}</Ctry></PstlAdr><Id><OrgId><LEI>${lp.lei}</LEI></OrgId></Id><CtryOfRes>${payeeCc}</CtryOfRes></Cdtr>`
    : `<Cdtr><Nm>${payee.walletPerson}</Nm>${r.payeePassport ? `<Id><PrvtId><Othr><Id>${payee.passport}</Id></Othr></PrvtId></Id>` : ''}<PstlAdr><StrtNm>${payee.street}</StrtNm><TwnNm>${payee.city}</TwnNm><Ctry>${payeeCc}</Ctry></PstlAdr><CtryOfRes>${payeeCc}</CtryOfRes></Cdtr>`;
  const cdtrAcctId = lp ? lp.wallet : (r.cdtrWallet ? payee.wallet : payee.account);
  const cdtrAgt = lp
    ? `<CdtrAgt><FinInstnId><BICFI>${r.dstBic}</BICFI><LEI>${lp.lei}</LEI></FinInstnId></CdtrAgt>`
    : `<CdtrAgt><FinInstnId><BICFI>${r.dstBic}</BICFI></FinInstnId></CdtrAgt>`;
  const intrmy1 = r.intrmyAgt1Lei ? `<IntrmyAgt1><FinInstnId><LEI>${r.intrmyAgt1Lei}</LEI></FinInstnId></IntrmyAgt1>` : '';
  const env = `<SplmtryData><Envlp><DgtlMny><Rail>WALLET</Rail><PayerWalletType>Custodial</PayerWalletType><PayeeWalletType>Custodial</PayeeWalletType><BnfcryVASPNm>${UC2C_VASP_NM}</BnfcryVASPNm><BnfcryVASPId>${UC2C_VASP_ID}</BnfcryVASPId><DstnStablecoin>${r.dstCcy}</DstnStablecoin><DstnNtwk>Ethereum</DstnNtwk></DgtlMny></Envlp></SplmtryData>`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pacs.008.001.13"><FIToFICstmrCdtTrf>
  <GrpHdr><MsgId>PC-${t}</MsgId><NbOfTxs>1</NbOfTxs>
    <InstgAgt><FinInstnId><BICFI>${r.srcBic}</BICFI></FinInstnId></InstgAgt>
    <InstdAgt><FinInstnId><BICFI>${r.dstBic}</BICFI></FinInstnId></InstdAgt></GrpHdr>
  <CdtTrfTxInf>
    <PmtId><InstrId>INSTR-${t}</InstrId><EndToEndId>PC-${t}</EndToEndId><TxId>TX-${t}</TxId><UETR>${u}</UETR></PmtId>
    <IntrBkSttlmAmt Ccy="${r.dstCcy}">${r.settled}</IntrBkSttlmAmt><InstdAmt Ccy="${r.srcCcy}">${r.instd}</InstdAmt>
    ${hops}<Dbtr><Nm>${payer.walletPerson}</Nm>${dbtrId}<PstlAdr><StrtNm>${payer.street}</StrtNm><TwnNm>${payer.city}</TwnNm><Ctry>${payerCc}</Ctry></PstlAdr><CtryOfRes>${payerCc}</CtryOfRes></Dbtr>
    <DbtrAcct><Id><Othr><Id>${r.dbtrWallet ? payer.wallet : payer.account}</Id></Othr></Id></DbtrAcct>
    <DbtrAgt><FinInstnId><BICFI>${r.srcBic}</BICFI></FinInstnId></DbtrAgt>
    ${cdtrAgt}${intrmy1}
    ${cdtr}
    <CdtrAcct><Id><Othr><Id>${cdtrAcctId}</Id></Othr></Id></CdtrAcct>
    <Purp><Cd>CHAR</Cd></Purp><RmtInf><Ustrd>Programmable Compliance demonstration</Ustrd></RmtInf>${env}
  </CdtTrfTxInf>
</FIToFICstmrCdtTrf></Document>`;
  return { uetr: u, xml };
}

/** L'initiation d'une rampe UC2c : le pacs.008 part chez le noeud sous le transactionType de la rampe. */
export async function initierUc2c(ramp: RampeUc2c): Promise<{ preValidationId: string; uetr: string; ramp: RampeUc2c; tt: string }> {
  const { uetr, xml } = pacs008Uc2c(ramp);
  const tt = RAMPES_FRSG[ramp].tt;
  const r = await fetch(`${NOEUD}/api/pre-validation/initiate?transactionType=${tt}`, { method: 'POST', headers: { ...(await auth()), 'content-type': 'application/xml' }, body: xml });
  if (!r.ok) throw new Error(`node initiate (${ramp}) failed: HTTP ${r.status} ${await r.text()}`);
  const j = (await r.json()) as { preValidationId: string };
  return { preValidationId: j.preValidationId, uetr, ramp, tt };
}

/**
 * Le reglement d'une rampe UC2c : une jambe gatee sur l'orchestrateur VaspTransfer du noeud (via:'direct'),
 * puis sa transaction on-chain. Le noeud refuse de regler une rampe dont la pre-validation n'est pas VALIDATED.
 * Forme du retour du noeud : `settlementLegs.leg1Tx` + `chainId` (et l'onchain donne le statut et l'event).
 */
export async function reglerUc2c(id: string, attenteMs = 6 * 60_000): Promise<ReglementDuNoeud & { chainId?: number }> {
  const echec = ['SETTLEMENT_FAILED', 'FAILED', 'REFUSED', 'REFUNDED'];
  const etat = (d: DemandeDuNoeud) => String(d.settlementStatus ?? '');
  const txDe = (d: DemandeDuNoeud) => { const r = d.raw as { settlementTx?: string; settlementLegs?: { leg1Tx?: string } }; return r.settlementTx ?? r.settlementLegs?.leg1Tx; };
  // Conclu = regle (une tx, ou SETTLED) OU en echec terminal. Le noeud AUTO-REGLE une rampe UC2c environ
  // 2 s apres COMPLIANT : a notre arrivee elle peut etre deja reglee ou en cours. On ne declenche le
  // reglement que si rien n'est conclu, et un 409 (« already in progress ») sur ce POST n'est pas un echec,
  // c'est que le noeud regle deja : on tombe dans la lecture de l'etat (meme tolerance que le runner E2E du
  // noeud, settlement-node scripts/e2e-uc-all.mjs).
  const fini = (d: DemandeDuNoeud) => etat(d) === 'SETTLED' || !!txDe(d) || echec.includes(etat(d));
  let d = await lire(id);
  if (!fini(d)) {
    await fetch(`${NOEUD}/api/settlement/initiate/${id}`, { method: 'POST', headers: { ...(await auth()), 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
  }
  const fin = Date.now() + attenteMs;
  while (!fini(d) && Date.now() < fin) { await new Promise((x) => setTimeout(x, 5000)); d = await lire(id); }
  const raw = d.raw as { settlementTx?: string; settlementChainId?: number; settlementLegs?: { leg1Tx?: string; chainId?: number }; settlementVia?: string; refusal?: unknown; failureReason?: string };
  let onchain: Record<string, unknown> | undefined;
  try { const o = await fetch(`${NOEUD}/api/settlement/${id}/onchain`, { headers: await auth() }); if (o.ok) onchain = (await o.json()) as Record<string, unknown>; } catch { /* pas d'onchain */ }
  const oc = onchain?.onchain as { tx?: string; chainId?: number; status?: string } | undefined;
  const txHash = (raw.settlementTx ?? raw.settlementLegs?.leg1Tx ?? oc?.tx) as Hex | undefined;
  const chainId = raw.settlementChainId ?? raw.settlementLegs?.chainId ?? oc?.chainId;
  if (txHash && !echec.includes(etat(d))) return { ok: true, txHash, chainId, route: raw.settlementVia, legs: raw.settlementLegs, onchain };
  const refus = typeof raw.refusal === 'string' ? publicText(raw.refusal) : raw.refusal ? publicText(JSON.stringify(raw.refusal).slice(0, 300)) : undefined;
  const source: 'policy' | 'node' = refus || etat(d) === 'REFUSED' ? 'policy' : 'node';
  return { ok: false, source, chainId, error: refus ?? (raw.failureReason !== undefined ? publicText(raw.failureReason) : undefined) ?? (etat(d) ? publicText(`node settlement ${etat(d)}`) : publicText('the node is still settling: try again')), legs: raw.settlementLegs, onchain };
}
