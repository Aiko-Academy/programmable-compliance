// Le cas d'usage 1, cote service : construire l'enveloppe, l'enrichir par l'Identity Manager, demander
// l'evaluation, consolider l'attestation, soumettre (en developpement, par le SDK contre anvil ; en
// production, par le noeud), et ecrire les evidencing records de chaque etape.
import { Router } from 'express';
import { Contract, JsonRpcProvider, NonceManager, Wallet, formatUnits, parseUnits } from 'ethers';
import {
  buildEnvelope, hashEnvelope, enrich, readPolicyVersion, buildAttestation, describeRefusal, transferUnderPolicy, wrap,
  type ComplianceAttestation, type EvidencingRecord, type TransactionEnvelope, type Hex, type CheckResult,
} from 'programmable-compliance-toolkit';
import { CHAIN_ID, CHAINE_CASH_2C, CHAINE_RAIL_EUR, CHAINE_RAIL_SGD, CLES_DEV, RPC, TAUX_SGD, explorateurTx, nomDeChaine, socle, wrappers, parties, jeuRepoPose } from './config.js';
import * as noeud from './noeud.js';
import { provider, providerDe, lireParties, lireWrapper, soldes, KYB, domaineDeLiaison, separateurAttestation } from './chaine.js';
import { Collection } from './magasin.js';
import { ExampleRulesEngine, libelle } from './regles.js';
import { diffuser, flux } from './evenements.js';
import { annoncer, type Annonce, type AnnonceChecks, type AnnonceTx } from './annonces.js';
import { keyFrom } from './private-key.js';
import { publicError } from './public-error.js';

export interface Transfert {
  id: string; // l'UETR
  createdAt: string;
  status: 'constructed' | 'evaluated' | 'settled' | 'refused' | 'rejected' | 'further-handling';
  wrapper: Hex; symbol: string; decimals: number; amount: string; amountUnits: string;
  originator: string; beneficiary: string;
  envelope: TransactionEnvelope; envelopeHash: Hex;
  evidence: { wallet: Hex; ccid: Hex; credentialValid: boolean; lei?: string }[];
  attestation?: ComplianceAttestation & { labels: Record<string, string> };
  /** `phase` rattache la jambe a une etape du concept : bridge-eur, bridge-sgd, unwrap-sgd, legs, wrap. */
  legs: { name: string; tx: Hex; explorer: string; block?: number; chainId?: number; chaine?: string; phase?: string }[];
  refusal?: { policy?: Hex; reason: string; source?: 'policy' | 'node' };
  /** En production : l'instruction (EUR), le taux, et la demande de pre-validation du noeud. */
  instructed?: { amount: string; currency: string; rate: number };
  noeud?: { preValidationId: string; status?: string; complianceOutcome?: string; attestationHash?: string; route?: string };
}

export const transferts = new Collection<Transfert>('transferts');
export const records = new Collection<EvidencingRecord & { id: string }>('records');
let compteur = records.all().length;
type Note = Omit<EvidencingRecord, 'time'> & { time?: string };
/** The records of an evaluation: each carries its attestation's structured results (E-PC-5). */
type Evaluation = 'compliance-evaluation' | 're-evaluation' | 'liquidation-evaluation' | 'leg-attestation';
type ChecksOf<A extends string> = [A] extends [Evaluation] ? { checks: AnnonceChecks } : unknown;
/**
 * Writes an evidencing record and announces it to the run in flight (annonces.ts). A record that carries a transaction
 * must say where it landed and what it called (block, leg, function), and a record of an evaluation must carry each
 * check's result: the types make both announcements compulsory, so a transaction the map would not see as it lands, or
 * a verdict whose checks the trace could not show, does not compile (2026-11-23, E-PC-1 and E-PC-5).
 */
export function noter<A extends string>(r: Note & { actionType: A; tx?: undefined }, ...a: [A] extends [Evaluation] ? [Annonce & ChecksOf<A>] : [Annonce?]): EvidencingRecord;
export function noter<A extends string>(r: Note & { actionType: A; tx: Hex }, a: Annonce & { tx: AnnonceTx } & ChecksOf<A>): EvidencingRecord;
export function noter(r: Note, a?: Annonce): EvidencingRecord {
  const rec = { ...r, time: r.time ?? new Date().toISOString(), id: `ER-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(++compteur).padStart(6, '0')}`, chainId: r.chainId ?? CHAIN_ID };
  records.put(rec);
  annoncer(rec, a);
  return rec;
}

const objet = (t: Transfert) => `Policy Wrapper ${t.symbol} ${t.wrapper}`;

export const routeur = Router();

/** M2 : l'enveloppe. */
routeur.post('/api/transfer', async (req, res) => {
  try {
    const s = socle();
    if (!s) { res.status(503).json({ error: `no pack deployment for chain ${CHAIN_ID}` }); return; }
    const { originator, beneficiary, wrapper: sym, amount, purpose } = req.body as { originator: string; beneficiary: string; wrapper: string; amount: string; purpose?: string };
    const ps = await lireParties();
    const o = ps.find((p) => p.code === originator), b = ps.find((p) => p.code === beneficiary);
    const w = wrappers().find((x) => x.symbol === sym);
    if (!o || !b || !w) { res.status(400).json({ error: 'originator, beneficiary and wrapper must name known parties and a deployed wrapper' }); return; }
    const lu = await lireWrapper(w.PolicyWrapper);
    // En production le montant est instruit en EUR ; le noeud regle en SGD sur le wrapper de destination du
    // pack, et c'est cette jambe sous politique que l'enveloppe nomme (le montant en SGD, l'instruction a cote).
    let units = parseUnits(String(amount), lu.decimals);
    let uetrDuNoeud: Hex | undefined; let preValidationId: string | undefined; let instructed: Transfert['instructed'];
    if (!CLES_DEV) {
      const instd = Number(amount); const settled = Math.round(instd * TAUX_SGD * 100) / 100;
      const r = await noeud.initier({ srcBic: o.bicNoeud, dstBic: b.bicNoeud, srcCcy: 'EUR', dstCcy: 'SGD', instd, settled, purpose });
      preValidationId = r.preValidationId; uetrDuNoeud = ('0x' + r.uetr.replace(/-/g, '')) as Hex;
      units = parseUnits(settled.toFixed(2), lu.decimals); instructed = { amount: instd.toFixed(2), currency: 'EUR', rate: TAUX_SGD };
    }
    const env0 = buildEnvelope({
      uetr: uetrDuNoeud, asset: w.PolicyWrapper, amount: units, mediationPattern: 'Entity-to-Entity',
      parties: [
        { role: 'originator', wallet: o.wallet, jurisdiction: o.pays, offLedgerData: { name: o.nom, bic: o.bic, lei: o.lei ?? null, purpose: purpose ?? null } },
        { role: 'beneficiary', wallet: b.wallet, jurisdiction: b.pays, offLedgerData: { name: b.nom, bic: b.bic, lei: b.lei ?? null } },
      ],
    });
    const { envelope, evidence } = await enrich(env0, provider, { identityRegistry: s.IdentityRegistry, credentialRegistry: s.CredentialRegistry, credentialType: KYB });
    const t: Transfert = {
      id: envelope.uetr, createdAt: new Date().toISOString(), status: 'constructed', wrapper: w.PolicyWrapper, symbol: lu.symbol, decimals: lu.decimals,
      amount: formatUnits(units, lu.decimals), amountUnits: units.toString(), originator: o.code, beneficiary: b.code, envelope, envelopeHash: hashEnvelope(envelope), evidence, legs: [],
      ...(instructed ? { instructed } : {}), ...(preValidationId ? { noeud: { preValidationId } } : {}),
    };
    transferts.put(t);
    noter({ actionType: 'envelope-construction', transactionOrEventId: t.id, affectedObject: objet(t), actor: `${o.nom} (${o.wallet})`, outcome: `envelope created, ${envelope.parties.length} Party Packets, ${t.amount} ${t.symbol}` });
    diffuser({ type: 'envelope', uetr: t.id, step: 1, detail: { amount: t.amount, symbol: t.symbol } });
    noter({ actionType: 'eligibility-decision', transactionOrEventId: t.id, affectedObject: 'Identity Manager', actor: 'Identity Manager', outcome: evidence.every((e) => e.credentialValid) ? `${evidence.length} KYB credentials valid` : 'a party has no valid credential' });
    res.json(vue(t));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

/** M3 : l'evaluation par le Compliance Rules Engine, la Compliance Attestation. */
routeur.post('/api/transfer/:uetr/evaluate', async (req, res) => {
  try {
    const s = socle(); const t = transferts.get(req.params.uetr);
    if (!s || !t) { res.status(404).json({ error: 'unknown transfer' }); return; }
    const lu = await lireWrapper(t.wrapper);
    const checks = lu.requiredChecks.length ? lu.requiredChecks : ['customer-due-diligence', 'sanctions-screening', 'transaction-threshold'];
    let results: CheckResult[];
    let attestation: ComplianceAttestation;
    const version = await readPolicyVersion(provider, s.PolicyManager, t.wrapper);
    if (CLES_DEV) {
      const engine = new ExampleRulesEngine(() => t.evidence, parseUnits(process.env.PC_EXAMPLE_CAP ?? '5000000', lu.decimals), lu.decimals);
      results = await engine.evaluate(t.envelope, checks);
      const o = t.envelope.parties.find((p) => p.role === 'originator')!, b = t.envelope.parties.find((p) => p.role === 'beneficiary')!;
      attestation = buildAttestation({
        envelope: t.envelope, envelopeHash: t.envelopeHash, leg: { uetr: t.envelope.uetr, from: o.wallet, to: b.wallet, amount: t.envelope.amount, asset: t.wrapper },
        bindingDomain: await domaineDeLiaison(t.wrapper), results, policyVersion: { number: version.number, label: version.label, descriptor: version.descriptor }, signer: engine.signer, domain: { chainId: CHAIN_ID, verifyingContract: s.attestationDomain, separator: await separateurAttestation(t.wrapper) },
      });
    } else {
      if (!t.noeud) throw new Error('no pre-validation request at the node for this transfer');
      const d = await noeud.attendre(t.noeud.preValidationId);
      t.noeud = { ...t.noeud, status: d.status, complianceOutcome: d.complianceOutcome, attestationHash: d.attestationHash };
      if (d.status === 'VALIDATING') throw new Error('the node is still evaluating: try again');
      // Un resultat par code, sur l'ensemble des participants : PASS si chaque participant l'a passe.
      const parCode = new Map<string, { ok: boolean; n: number; participants: string[] }>();
      for (const c of d.checks) { const e = parCode.get(c.code) ?? { ok: true, n: 0, participants: [] }; e.ok = e.ok && c.ok; e.n++; if (c.participant) e.participants.push(c.participant); parCode.set(c.code, e); }
      const issuer: Record<string, string> = { PC01: 'institution key in the ComplianceKeyRegistry', SAN01: 'TEE key endorsed by the validator quorum', SAN02: 'TEE key endorsed by the validator quorum', CFM01: 'central bank cap, institution signature', TR01: 'Travel Rule packet (IVMS101), institution signature' };
      results = [...parCode.entries()].map(([code, e]) => ({ check: code, outcome: e.ok ? 'PASS' : 'FAIL', evidence: `${e.n} result(s) signed by the node for ${[...new Set(e.participants)].join(', ') || 'the transaction'}`, trustedIssuer: issuer[code] }));
      const pass = d.complianceOutcome === 'COMPLIANT';
      attestation = {
        id: `CA-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${t.id.slice(-6)}`, envelopeHash: t.envelopeHash, uetr: t.envelope.uetr, outcome: pass ? 'PASS' : 'REJECT', results,
        policyVersion: { number: version.number, label: version.label, descriptor: version.descriptor }, trustDependencies: [...new Set(results.map((r) => r.trustedIssuer).filter((x): x is string => !!x))],
        evaluatedAt: Math.floor(Date.now() / 1000), items: [], context: '0x', hash: (d.attestationHash ?? '0x') as Hex,
      };
    }
    t.attestation = { ...attestation, labels: Object.fromEntries(results.map((r) => [r.check, libelle(r.check)])) };
    t.status = attestation.outcome === 'PASS' ? 'evaluated' : attestation.outcome === 'FURTHER_HANDLING' ? 'further-handling' : 'rejected';
    transferts.put(t);
    diffuser({ type: attestation.outcome === 'PASS' ? 'attestation' : 'attestation-reject', uetr: t.id, step: attestation.outcome === 'PASS' ? 2 : 3, detail: { id: attestation.id } });
    noter({ actionType: 'compliance-evaluation', transactionOrEventId: t.id, affectedObject: 'Compliance Rules Engine', actor: CLES_DEV ? 'example rules engine' : 'settlement node', outcome: `${attestation.outcome}, ${results.map((r) => `${libelle(r.check)} ${r.outcome}`).join(', ')}, attestation ${attestation.id}, policy ${version.label} (v${version.number})` },
      { checks: { leg: 'payment', phase: 'evaluate', attestation: attestation.id, outcome: attestation.outcome, results } });
    res.json(vue(t));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

/** M4 : l'enforcement. En developpement, le SDK soumet avec la cle de l'emetteur ; en production le noeud regle. */
routeur.post('/api/transfer/:uetr/settle', async (req, res) => {
  try {
    const t = transferts.get(req.params.uetr);
    if (!t || !t.attestation) { res.status(404).json({ error: 'unknown or unevaluated transfer' }); return; }
    if (t.attestation.outcome !== 'PASS') { res.status(409).json({ error: 'the attestation is REJECT: nothing to present to the wrapper' }); return; }
    if (t.status === 'settled') { res.json(vue(t)); return; }
    diffuser({ type: 'settling', uetr: t.id, step: 3, detail: { id: t.attestation.id } });
    if (!CLES_DEV) {
      if (!t.noeud) { res.status(409).json({ error: 'no pre-validation request at the node' }); return; }
      const r = await noeud.regler(t.noeud.preValidationId, t.id);
      t.noeud = { ...t.noeud, route: r.route };
      const legs = (r.legs ?? {}) as { pont?: { aller?: { depotTx?: string; depotBloc?: number }; retour?: { depotTx?: string } }; pontDest?: { aller?: { depotTx?: string; depotBloc?: number }; retour?: { depotTx?: string } } };
      // CHAQUE JAMBE PORTE LA CHAINE DE SON RAIL, elle ne la suppose pas : le jour ou le dollar de Singapour
      // passe sur son propre registre, seule la variable du rail change, et le nom suit le registre des chaines.
      const chEur = CHAINE_RAIL_EUR, chSgd = CHAINE_RAIL_SGD;
      const pont = (actionType: string, leg: string, tx: string, chainId: number, block: number | undefined, contract: string, outcome: string) =>
        noter({ actionType, transactionOrEventId: t.id, affectedObject: contract, actor: 'settlement node (orchestrator UC2a)', outcome, tx: tx as Hex, chainId },
          { tx: { ...(block !== undefined ? { block } : {}), leg, fn: actionType === 'bridge-release' ? 'withdraw' : 'deposit', contract } });
      if (legs.pont?.aller?.depotTx) t.legs.push({ name: `wEUR locked on the ${nomDeChaine(chEur)} (EUR vault), minted on Hoodi`, tx: legs.pont.aller.depotTx as Hex, explorer: explorateurTx(legs.pont.aller.depotTx, chEur), block: legs.pont.aller.depotBloc, chainId: chEur, chaine: nomDeChaine(chEur), phase: 'bridge-eur' });
      // each bridge leg is a transaction of its own ledger: recorded and announced as it is read back (E-PC-1, 1A, 2026-11-23)
      if (legs.pont?.aller?.depotTx) pont('bridge-deposit', 'bridge-eur', legs.pont.aller.depotTx, chEur, legs.pont.aller.depotBloc, 'EUR vault', `CBDC-EUR of the French FI locked in the EUR vault on the ${nomDeChaine(chEur)}, wEUR minted on Hoodi`);
      if (legs.pontDest?.aller?.depotTx) t.legs.push({ name: `wSGD locked on the ${nomDeChaine(chSgd)} (SGD vault) by the FX dealer, minted on Hoodi`, tx: legs.pontDest.aller.depotTx as Hex, explorer: explorateurTx(legs.pontDest.aller.depotTx, chSgd), block: legs.pontDest.aller.depotBloc, chainId: chSgd, chaine: nomDeChaine(chSgd), phase: 'bridge-sgd' });
      if (legs.pontDest?.aller?.depotTx) pont('bridge-deposit', 'bridge-sgd', legs.pontDest.aller.depotTx, chSgd, legs.pontDest.aller.depotBloc, 'SGD vault', `wSGD of the FX dealer locked in the SGD vault on the ${nomDeChaine(chSgd)}, minted on Hoodi`);
      if (r.ok && r.txHash) {
        if (legs.pontDest?.retour?.depotTx) t.legs.push({ name: `wSGD burnt on Hoodi by the Singapore FI, released on the ${nomDeChaine(chSgd)} (SGD vault)`, tx: legs.pontDest.retour.depotTx as Hex, explorer: explorateurTx(legs.pontDest.retour.depotTx, 560048), chainId: 560048, chaine: nomDeChaine(560048), phase: 'unwrap-sgd' });
        t.legs.push({ name: 'four legs under policy on Hoodi (wDT-EUR, wCBDC-EUR, wCBDC-SGD, wDT-SGD), one transaction', tx: r.txHash, explorer: explorateurTx(r.txHash, 560048), chainId: 560048, chaine: nomDeChaine(560048), phase: 'legs' });
        t.refusal = undefined;
        t.status = 'settled';
        diffuser({ type: 'settled', uetr: t.id, step: 4, detail: { tx: r.txHash } });
        noter({ actionType: 'transfer-under-policy', transactionOrEventId: t.id, affectedObject: objet(t), actor: 'settlement node (orchestrator UC2a)', outcome: `PASS, ${t.amount} ${t.symbol} to the beneficiary, ${r.route ?? ''}`, tx: r.txHash, chainId: 560048 }, { tx: { leg: 'settlement' } });
        // the release follows the settlement it completes
        if (legs.pontDest?.retour?.depotTx) pont('bridge-release', 'unwrap-sgd', legs.pontDest.retour.depotTx, 560048, undefined, 'SGD vault', 'wSGD burnt on Hoodi by the Singapore FI, SGD released from the SGD vault');
      } else {
        // UN ECHEC DE REGLEMENT N'EST PAS UN REFUS, et le journal ne doit pas les confondre : « transfer-refused »
        // dit qu'une regle a mordu, et c'est ce que lira un regulateur. Le noeud rend les deux par le meme
        // `ok: false` (un HTTP 409 « no pre-validation request » comme un refus de politique), la source les separe.
        const parLaPolitique = (r.source ?? 'policy') === 'policy';
        t.status = 'refused'; t.refusal = { reason: r.error ?? 'refused', source: parLaPolitique ? 'policy' : 'node' };
        diffuser({ type: 'refused', uetr: t.id, step: 3, detail: { reason: t.refusal.reason } });
        noter(parLaPolitique
          ? { actionType: 'transfer-refused', transactionOrEventId: t.id, affectedObject: objet(t), actor: 'settlement node (orchestrator UC2a)', outcome: t.refusal.reason }
          : { actionType: 'transfer-settlement-failed', transactionOrEventId: t.id, affectedObject: objet(t), actor: 'settlement node (orchestrator UC2a)', outcome: `settlement did not complete, no policy verdict: ${t.refusal.reason}` });
      }
      transferts.put(t);
      res.json(vue(t));
      return;
    }
    // read by name before any provider: a missing or malformed key is refused by its name, never its value
    const cle = keyFrom(`PC_DEV_KEY_${t.originator}`, process.env);
    const p = new JsonRpcProvider(RPC, undefined, { cacheTimeout: -1 });
    const wallet = new Wallet(cle, p); const signer = new NonceManager(wallet);
    const o = t.envelope.parties.find((x) => x.role === 'originator')!, b = t.envelope.parties.find((x) => x.role === 'beneficiary')!;
    const lu = await lireWrapper(t.wrapper);
    const bal = await soldes(t.wrapper, o.wallet);
    if (parseUnits(bal.wrapped, lu.decimals) < t.envelope.amount) {
      const r = await wrap(signer, t.wrapper, lu.underlying, o.wallet, t.envelope.amount);
      t.legs.push({ name: `wrap ${lu.underlyingSymbol} into ${lu.symbol}`, tx: r.hash as Hex, explorer: explorateurTx(r.hash), block: r.blockNumber, phase: 'wrap' });
      noter({ actionType: 'wrap', transactionOrEventId: t.id, affectedObject: objet(t), actor: `${o.wallet}`, outcome: `${t.amount} ${lu.underlyingSymbol} locked, ${t.amount} ${lu.symbol} issued`, tx: r.hash as Hex }, { tx: { block: r.blockNumber, leg: 'transfer', fn: 'depositFor', contract: lu.symbol } });
      // pas de reset apres un envoi reussi : le NonceManager a compte, et un noeud public en retard rendrait l'ancien nonce
    }
    try {
      const r = await transferUnderPolicy(signer, t.wrapper, b.wallet, t.envelope.amount, t.attestation.context);
      t.legs.push({ name: `transfer under policy ${lu.symbol}`, tx: r.transferTx, explorer: explorateurTx(r.transferTx), block: r.receipt.blockNumber, phase: 'legs' });
      t.status = 'settled';
      diffuser({ type: 'settled', uetr: t.id, step: 4, detail: { tx: r.transferTx } });
      noter({ actionType: 'transfer-under-policy', transactionOrEventId: t.id, affectedObject: objet(t), actor: `${o.wallet}`, outcome: `PASS, attestation ${t.attestation.id} consumed, ${t.amount} ${lu.symbol} to ${b.wallet}`, tx: r.transferTx }, { tx: { block: r.receipt.blockNumber, leg: 'transfer', fn: 'transfer', contract: lu.symbol } });
    } catch (e) {
      const ref = describeRefusal(e);
      t.status = 'refused'; t.refusal = ref;
      diffuser({ type: 'refused', uetr: t.id, step: 3, detail: { reason: ref.reason } });
      noter({ actionType: 'transfer-refused', transactionOrEventId: t.id, affectedObject: objet(t), actor: `${o.wallet}`, outcome: `${ref.reason}${ref.policy ? ` (policy ${ref.policy})` : ''}` });
    }
    transferts.put(t);
    res.json(vue(t));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

routeur.get('/api/events', flux);
routeur.get('/api/transfer', (_req, res) => res.json(transferts.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(vue)));
routeur.get('/api/transfer/:uetr', (req, res) => {
  const t = transferts.get(req.params.uetr);
  if (!t) { res.status(404).json({ error: 'unknown transfer' }); return; }
  res.json(vue(t));
});

routeur.get('/api/parties', async (req, res) => {
  try { res.json(await lireParties(req.query.wallets === 'repo' && jeuRepoPose() ? 'repo' : 'commun')); } catch (e) { res.status(500).json({ error: publicError(e) }); }
});
routeur.get('/api/wrappers', async (_req, res) => {
  try {
    const out = [];
    for (const w of wrappers()) out.push(await lireWrapper(w.PolicyWrapper));
    // Le cash du cas 2C vit sur un autre registre : ses wrappers suivent, chacun avec sa chaine.
    if (CHAINE_CASH_2C !== CHAIN_ID) for (const w of wrappers(CHAINE_CASH_2C)) out.push(await lireWrapper(w.PolicyWrapper, CHAINE_CASH_2C));
    res.json(out);
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});
/**
 * Les positions de la seance : chaque partie sur chaque Policy Wrapper, le solde emballe et le sous-jacent,
 * lus sur la chaine a l'instant de l'appel. La page de concept d'un cas les relit a chaque evenement et
 * montre ce qui a bouge depuis le depart du scenario (proprietaire, 15 septembre : « voir les positions
 * changees »). Une lecture par couple, en parallele : trente appels RPC, pas trois cents.
 */
// `?chains=560048,6565` : les wrappers de plusieurs chaines, pour la page du cas 2C (l'euro sur le Shared Ledger) ;
// `?wallets=repo` : les portefeuilles du repo, ceux des pages 2C et 2D quand the host les porte.
routeur.get('/api/positions', async (req, res) => {
  try {
    const ps = parties(req.query.wallets === 'repo' && jeuRepoPose() ? 'repo' : 'commun');
    const chaines = String(req.query.chains ?? CHAIN_ID).split(',').map(Number).filter((c) => Number.isInteger(c) && c > 0).slice(0, 4);
    const lus = (await Promise.all(chaines.map((c) => Promise.all(wrappers(c).map(async (w) => ({ ...(await lireWrapper(w.PolicyWrapper, c)), chainId: c })))))).flat();
    const abi = ['function balanceOf(address) view returns (uint256)'];
    const lignes = await Promise.all(lus.flatMap((w) => ps.map(async (p) => {
      const pr = providerDe(w.chainId);
      const [b, u] = await Promise.all([new Contract(w.address, abi, pr).balanceOf(p.wallet) as Promise<bigint>, new Contract(w.underlying, abi, pr).balanceOf(p.wallet) as Promise<bigint>]);
      return { party: p.code, name: p.nom, wallet: p.wallet, wrapper: w.address, symbol: w.symbol, underlyingSymbol: w.underlyingSymbol, decimals: w.decimals, wrapped: formatUnits(b, w.decimals), underlying: formatUnits(u, w.decimals), chainId: w.chainId };
    })));
    res.set('Cache-Control', 'no-store');
    res.json({ chainId: CHAIN_ID, chainIds: chaines, at: new Date().toISOString(), positions: lignes });
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});
routeur.get('/api/balances/:wrapper/:account', async (req, res) => {
  try { res.json(await soldes(req.params.wrapper as Hex, req.params.account as Hex)); } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

/** La forme servie a l'ecran : les bigint en chaines, les records de la transaction joints. */
function vue(t: Transfert) {
  const json = JSON.parse(JSON.stringify(t, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  return { ...json, records: records.all().filter((r) => r.transactionOrEventId === t.id) };
}

// Le mode developpement se dit dans la sante du service : en production, `provider` est celui de Hoodi.
export const modeDev = CLES_DEV;
export { Contract };
