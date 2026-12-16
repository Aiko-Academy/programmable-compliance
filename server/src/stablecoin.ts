// Le second cas de transfert (16 septembre) : des stablecoins EURX et SGDX, directement sur Hoodi, sans pont
// ni Shared Ledger, le dealer FX (FXD) comme intermediaire (proche de l'UC2b de settlement, transpose dans le
// vocabulaire PC). Deux jambes sous politique, chacune sa propre Compliance Attestation, chaque partie
// signe la sienne avec sa propre cle de reglement (`cleDe`) : ni noeud, ni bridge, ni Shared Ledger a traverser.
import { Router } from 'express';
import { JsonRpcProvider, NonceManager, Wallet, formatUnits, parseUnits } from 'ethers';
import {
  buildEnvelope, hashEnvelope, enrich, readPolicyVersion, buildAttestation, describeRefusal, transferUnderPolicy, wrap,
  type ComplianceAttestation, type TransactionEnvelope, type Hex, type CheckResult,
} from 'programmable-compliance-toolkit';
import { CHAIN_ID, CLES_DEV, RPC, TAUX_SGD, explorateurTx, keyVariableOf, socle, wrappers, parties } from './config.js';
import { keyFrom } from './private-key.js';
import { provider, lireParties, lireWrapper, soldes, KYB, domaineDeLiaison, separateurAttestation } from './chaine.js';
import { Collection } from './magasin.js';
import { ExampleRulesEngine, chargerSignataire, libelle } from './regles.js';
import * as noeud from './noeud.js';
import { diffuser } from './evenements.js';
import { noter, records } from './transfert.js';
import { publicError } from './public-error.js';

export type Jambe = 'leg1' | 'leg2';
export interface AttesteeStablecoin { leg: Jambe; attestation: ComplianceAttestation & { labels: Record<string, string> }; wrapper: Hex; symbol: string; from: Hex; to: Hex; amount: string; settledTx?: Hex }
export interface JambeReglee { name: string; tx: Hex; explorer: string; block?: number; chainId?: number; attestation?: string; phase?: string; leg?: Jambe }
export interface Stablecoin {
  id: string; // l'UETR
  createdAt: string;
  status: 'constructed' | 'evaluated' | 'rejected' | 'further-handling' | 'refused' | 'settled';
  wrapperEurx: Hex; symbolEurx: string; wrapperSgdx: Hex; symbolSgdx: string; decimals: number;
  amount: string; amountUnits: string; symbol: string; // leg 1 : instructed, EURX
  delivered: string; deliveredUnits: string; rate: number; // leg 2 : delivered by the dealer, SGDX
  originator: string; intermediary: string; beneficiary: string;
  envelope: TransactionEnvelope; envelopeHash: Hex;
  evidence: { wallet: Hex; ccid: Hex; credentialValid: boolean; lei?: string }[];
  attestations: AttesteeStablecoin[];
  legs: JambeReglee[];
  refusal?: { policy?: Hex; reason: string; leg?: Jambe; source?: 'policy' | 'node' };
  /** En production : le verdict vient du noeud settlement (Compliance Rule Engine), comme 1A. Le reglement reste
   * celui du service (deux jambes sur Hoodi) : aucun rail stablecoin EUR->SGD n'existe cote noeud (UC2b ne
   * connait que EUR/MYR/AUD), donc le noeud DECIDE et le service ENFORCE on-chain sous sa decision. */
  noeud?: { preValidationId: string; status?: string; complianceOutcome?: string; attestationHash?: string; source: 'node' };
}

export const transferts2 = new Collection<Stablecoin>('stablecoins');
const objet = (s: Stablecoin) => `Policy Wrappers ${s.symbolEurx}, ${s.symbolSgdx}`;

export const routeur = Router();

/** M2 : l'enveloppe, trois Party Packets (originator, intermediary, beneficiary). */
routeur.post('/api/stablecoin', async (req, res) => {
  try {
    const s0 = socle();
    if (!s0) { res.status(503).json({ error: `no pack deployment for chain ${CHAIN_ID}` }); return; }
    const { amount } = req.body as { amount: string };
    const ps = await lireParties();
    const originator = ps.find((p) => p.code === 'FRBK'), intermediary = ps.find((p) => p.code === 'FXD'), beneficiary = ps.find((p) => p.code === 'SGBK');
    const weurx = wrappers().find((x) => x.symbol === 'wEURX'), wsgdx = wrappers().find((x) => x.symbol === 'wSGDX');
    if (!originator || !intermediary || !beneficiary || !weurx || !wsgdx) { res.status(400).json({ error: 'FRBK, FXD, SGBK, wEURX and wSGDX must all be deployed and configured on this chain' }); return; }
    const [eurx, sgdx] = await Promise.all([lireWrapper(weurx.PolicyWrapper), lireWrapper(wsgdx.PolicyWrapper)]);
    const units = parseUnits(String(amount), eurx.decimals);
    const rate = TAUX_SGD;
    const deliveredUnits = parseUnits((Number(amount) * rate).toFixed(2), sgdx.decimals);
    // EN PRODUCTION, LE VERDICT VIENT DU NOEUD (comme 1A) : on initie une pre-validation du corridor FR->SG
    // (devise instruite EUR, livree SGD), et l'enveloppe prend l'UETR du noeud pour que tout l'ecran et les
    // evidencing records portent le meme identifiant. Le reglement reste celui du service (deux jambes Hoodi) :
    // aucun orchestrateur stablecoin EUR->SGD n'existe cote noeud, on n'en invente pas.
    let uetrDuNoeud: Hex | undefined; let preValidationId: string | undefined;
    if (!CLES_DEV) {
      const instd = Number(amount); const settled = Math.round(instd * rate * 100) / 100;
      const r = await noeud.initier({ srcBic: originator.bicNoeud, dstBic: beneficiary.bicNoeud, srcCcy: 'EUR', dstCcy: 'SGD', instd, settled });
      preValidationId = r.preValidationId; uetrDuNoeud = ('0x' + r.uetr.replace(/-/g, '')) as Hex;
    }
    const env0 = buildEnvelope({
      uetr: uetrDuNoeud, asset: weurx.PolicyWrapper, amount: units, mediationPattern: 'Entity-to-Entity',
      parties: [
        { role: 'originator', wallet: originator.wallet, jurisdiction: originator.pays, offLedgerData: { name: originator.nom, bic: originator.bic, lei: originator.lei ?? null } },
        { role: 'intermediary', wallet: intermediary.wallet, jurisdiction: intermediary.pays, offLedgerData: { name: intermediary.nom, bic: intermediary.bic, lei: intermediary.lei ?? null, side: 'FX dealer' } },
        { role: 'beneficiary', wallet: beneficiary.wallet, jurisdiction: beneficiary.pays, offLedgerData: { name: beneficiary.nom, bic: beneficiary.bic, lei: beneficiary.lei ?? null } },
      ],
    });
    const { envelope, evidence } = await enrich(env0, provider, { identityRegistry: s0.IdentityRegistry, credentialRegistry: s0.CredentialRegistry, credentialType: KYB });
    const s: Stablecoin = {
      id: envelope.uetr, createdAt: new Date().toISOString(), status: 'constructed',
      wrapperEurx: weurx.PolicyWrapper, symbolEurx: eurx.symbol, wrapperSgdx: wsgdx.PolicyWrapper, symbolSgdx: sgdx.symbol, decimals: eurx.decimals,
      amount: formatUnits(units, eurx.decimals), amountUnits: units.toString(), symbol: eurx.symbol,
      delivered: formatUnits(deliveredUnits, sgdx.decimals), deliveredUnits: deliveredUnits.toString(), rate,
      originator: originator.code, intermediary: intermediary.code, beneficiary: beneficiary.code,
      envelope, envelopeHash: hashEnvelope(envelope), evidence, attestations: [], legs: [],
      ...(preValidationId ? { noeud: { preValidationId, source: 'node' as const } } : {}),
    };
    transferts2.put(s);
    noter({ actionType: 'envelope-construction', transactionOrEventId: s.id, affectedObject: objet(s), actor: `${originator.nom} (${originator.wallet})`, outcome: `envelope created, ${envelope.parties.length} Party Packets, ${s.amount} ${s.symbolEurx} to be delivered as ${s.delivered} ${s.symbolSgdx}` });
    diffuser({ type: 'stablecoin-envelope', uetr: s.id, step: 1, detail: { amount: s.amount, symbol: s.symbolEurx } });
    noter({ actionType: 'eligibility-decision', transactionOrEventId: s.id, affectedObject: 'Identity Manager', actor: 'Identity Manager', outcome: evidence.every((e) => e.credentialValid) ? `${evidence.length} KYB credentials valid` : 'a party has no valid credential' });
    res.json(vue(s));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

/** Les deux jambes d'un transfert : qui paie quoi a qui, sur quel Policy Wrapper. */
function jambes(s: Stablecoin): { leg: Jambe; wrapper: Hex; symbol: string; from: Hex; to: Hex; amount: bigint; subjects: Hex[] }[] {
  const p = (role: string) => s.envelope.parties.find((x) => x.role === role)!.wallet;
  const O = p('originator'), I = p('intermediary'), B = p('beneficiary');
  return [
    { leg: 'leg1', wrapper: s.wrapperEurx, symbol: s.symbolEurx, from: O, to: I, amount: BigInt(s.amountUnits), subjects: [O, I] },
    { leg: 'leg2', wrapper: s.wrapperSgdx, symbol: s.symbolSgdx, from: I, to: B, amount: BigInt(s.deliveredUnits), subjects: [I, B] },
  ];
}

/**
 * M3 : une attestation par jambe. En DEVELOPPEMENT (anvil), le moteur d'exemple du pack evalue chaque jambe.
 * En PRODUCTION, le VERDICT vient du noeud settlement (Compliance Rule Engine) sur le corridor FR->SG, comme 1A :
 * le noeud DECIDE (COMPLIANT / UNCOMPLIANT), le service ENFORCE on-chain sous sa decision (deux jambes signees
 * pour les Policy Wrappers). Le moteur d'exemple ne porte aucun verdict en production.
 */
routeur.post('/api/stablecoin/:uetr/evaluate', async (req, res) => {
  try {
    const s0 = socle(); const s = transferts2.get(req.params.uetr);
    if (!s0 || !s) { res.status(404).json({ error: 'unknown stablecoin transfer' }); return; }
    const out: AttesteeStablecoin[] = [];
    if (CLES_DEV) {
      for (const j of jambes(s)) {
        const lu = await lireWrapper(j.wrapper);
        const checks = lu.requiredChecks.length ? lu.requiredChecks : ['customer-due-diligence', 'sanctions-screening', 'transaction-threshold'];
        const engine = new ExampleRulesEngine(() => s.evidence, parseUnits(process.env.PC_EXAMPLE_CAP ?? '5000000', lu.decimals), lu.decimals);
        const results = await engine.evaluate({ ...s.envelope, asset: j.wrapper, amount: j.amount }, checks, j.subjects);
        const version = await readPolicyVersion(provider, s0.PolicyManager, j.wrapper);
        const a = buildAttestation({ envelope: s.envelope, envelopeHash: s.envelopeHash, leg: { uetr: s.envelope.uetr, from: j.from, to: j.to, amount: j.amount, asset: j.wrapper }, bindingDomain: await domaineDeLiaison(j.wrapper), results, policyVersion: { number: version.number, label: version.label, descriptor: version.descriptor }, signer: engine.signer, domain: { chainId: CHAIN_ID, verifyingContract: s0.attestationDomain, separator: await separateurAttestation(j.wrapper) } });
        a.id = `${a.id}-${j.leg}`;
        out.push({ leg: j.leg, attestation: { ...a, labels: Object.fromEntries(results.map((x) => [x.check, libelle(x.check)])) }, wrapper: j.wrapper, symbol: j.symbol, from: j.from, to: j.to, amount: formatUnits(j.amount, lu.decimals) });
        noter({ actionType: 'compliance-evaluation', transactionOrEventId: s.id, affectedObject: `${j.leg} leg, Policy Wrapper ${j.symbol}`, actor: 'example rules engine', outcome: `${a.outcome}, ${results.map((x) => `${libelle(x.check)} ${x.outcome}`).join(', ')}, attestation ${a.id}, policy ${version.label} (v${version.number})` },
          { checks: { leg: j.leg, phase: 'evaluate', attestation: a.id, outcome: a.outcome, results } });
      }
      s.attestations = out;
      s.status = out.every((a) => a.attestation.outcome === 'PASS') ? 'evaluated'
        : out.some((a) => a.attestation.outcome === 'REJECT') ? 'rejected' : 'further-handling';
    } else {
      // PRODUCTION : le verdict du noeud fait foi. Une seule pre-validation du corridor FR->SG couvre le
      // paiement ; les deux jambes stablecoin sont l'enforcement de sa decision.
      if (!s.noeud) throw new Error('no pre-validation request at the node for this stablecoin transfer');
      const d = await noeud.attendre(s.noeud.preValidationId);
      s.noeud = { ...s.noeud, status: d.status, complianceOutcome: d.complianceOutcome, attestationHash: d.attestationHash, source: 'node' };
      if (d.status === 'VALIDATING') throw new Error('the node is still evaluating: try again');
      // Un resultat par code du noeud, consolide sur l'ensemble des participants (PASS si chacun l'a passe).
      const parCode = new Map<string, { ok: boolean; n: number; participants: string[] }>();
      for (const c of d.checks) { const e = parCode.get(c.code) ?? { ok: true, n: 0, participants: [] }; e.ok = e.ok && c.ok; e.n++; if (c.participant) e.participants.push(c.participant); parCode.set(c.code, e); }
      const issuer: Record<string, string> = { PC01: 'institution key in the ComplianceKeyRegistry', SAN01: 'TEE key endorsed by the validator quorum', SAN02: 'TEE key endorsed by the validator quorum', CFM01: 'central bank cap, institution signature', TR01: 'Travel Rule packet (IVMS101), institution signature' };
      const nodeResults: CheckResult[] = [...parCode.entries()].map(([code, e]) => ({ check: code, outcome: e.ok ? 'PASS' : 'FAIL', evidence: `${e.n} result(s) signed by the node for ${[...new Set(e.participants)].join(', ') || 'the transaction'}`, trustedIssuer: issuer[code] }));
      const pass = d.complianceOutcome === 'COMPLIANT';
      noter({ actionType: 'compliance-evaluation', transactionOrEventId: s.id, affectedObject: 'Compliance Rules Engine', actor: 'settlement node', outcome: `${pass ? 'COMPLIANT' : 'UNCOMPLIANT'}, ${nodeResults.map((r) => `${libelle(r.check)} ${r.outcome}`).join(', ')}, pre-validation ${s.noeud.preValidationId}${d.attestationHash ? `, attestation ${d.attestationHash}` : ''}` },
        { checks: { leg: 'payment', phase: 'evaluate', attestation: s.noeud.preValidationId, outcome: pass ? 'PASS' : 'REJECT', results: nodeResults } });
      // L'enforcement on-chain : chaque jambe porte une attestation SIGNEE PAR LE SERVICE pour son Policy
      // Wrapper, transcrivant la decision du noeud (PASS sous son endos quand COMPLIANT). Le service ne
      // re-juge pas, et le moteur d'exemple ne tourne pas ici.
      const signer = chargerSignataire();
      for (const j of jambes(s)) {
        const lu = await lireWrapper(j.wrapper);
        const version = await readPolicyVersion(provider, s0.PolicyManager, j.wrapper);
        const checks = lu.requiredChecks.length ? lu.requiredChecks : ['customer-due-diligence', 'sanctions-screening', 'transaction-threshold'];
        const results: CheckResult[] = pass
          ? checks.map((check) => ({ check, outcome: 'PASS' as const, evidence: `verified by the settlement node, pre-validation ${s.noeud!.preValidationId}`, trustedIssuer: 'settlement node (Compliance Rule Engine)' }))
          : nodeResults;
        const a = buildAttestation({ envelope: s.envelope, envelopeHash: s.envelopeHash, leg: { uetr: s.envelope.uetr, from: j.from, to: j.to, amount: j.amount, asset: j.wrapper }, bindingDomain: await domaineDeLiaison(j.wrapper), results, policyVersion: { number: version.number, label: version.label, descriptor: version.descriptor }, signer, domain: { chainId: CHAIN_ID, verifyingContract: s0.attestationDomain, separator: await separateurAttestation(j.wrapper) } });
        a.id = `${a.id}-${j.leg}`;
        out.push({ leg: j.leg, attestation: { ...a, labels: Object.fromEntries(results.map((x) => [x.check, libelle(x.check)])) }, wrapper: j.wrapper, symbol: j.symbol, from: j.from, to: j.to, amount: formatUnits(j.amount, lu.decimals) });
        // the leg's attestation, signed by the service under the node's decision: its own record, so a trace shows each leg's proof
        noter({ actionType: 'leg-attestation', transactionOrEventId: s.id, affectedObject: `${j.leg} leg, Policy Wrapper ${j.symbol}`, actor: 'Programmable Compliance (service)', outcome: `${a.outcome}, attestation ${a.id}, under the node's decision ${s.noeud!.preValidationId}, policy ${version.label} (v${version.number})` },
          { checks: { leg: j.leg, phase: 'evaluate', attestation: a.id, outcome: a.outcome, results } });
      }
      s.attestations = out;
      s.status = pass ? 'evaluated' : 'rejected';
      if (!pass) s.refusal = { reason: nodeResults.filter((r) => r.outcome === 'FAIL').map((r) => libelle(r.check)).join(', ') || 'the settlement node returned UNCOMPLIANT', source: 'policy' };
    }
    transferts2.put(s);
    diffuser({ type: s.status === 'evaluated' ? 'stablecoin-attestation' : 'stablecoin-attestation-reject', uetr: s.id, step: s.status === 'evaluated' ? 2 : 3, detail: {} });
    res.json(vue(s));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

function codeDe(s: Stablecoin, wallet: Hex): string {
  const p = parties().find((x) => x.wallet.toLowerCase() === wallet.toLowerCase());
  if (p) return p.code;
  const role = s.envelope.parties.find((x) => x.wallet.toLowerCase() === wallet.toLowerCase())?.role;
  return role === 'originator' ? s.originator : role === 'intermediary' ? s.intermediary : role === 'beneficiary' ? s.beneficiary : 'UNKNOWN';
}
function signataire(code: string): NonceManager {
  const name = keyVariableOf(code);
  if (!name || !process.env[name]) throw new Error(`no settlement key for ${code} on this service (PC_KEY_${code})`);
  const cle = keyFrom(name, process.env); // the variable cleDe picks, read by name: a malformed value is never shown
  return new NonceManager(new Wallet(cle, new JsonRpcProvider(RPC, undefined, { cacheTimeout: -1 })));
}
async function avecReprise<T>(signer: NonceManager, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== 'REPLACEMENT_UNDERPRICED' && code !== 'NONCE_EXPIRED') throw e;
    await new Promise((x) => setTimeout(x, 4000));
    signer.reset();
    return fn();
  }
}

/** M4 : chaque jambe, dans l'ordre (leg 1 puis leg 2), chacune sa propre cle, son propre wrap si besoin. */
routeur.post('/api/stablecoin/:uetr/settle', async (req, res) => {
  try {
    const s = transferts2.get(req.params.uetr);
    if (!s || s.status !== 'evaluated') { res.status(409).json({ error: 'unknown or unevaluated stablecoin transfer' }); return; }
    diffuser({ type: 'stablecoin-settling', uetr: s.id, step: 4, detail: {} });
    for (const a of s.attestations) {
      if (a.attestation.outcome !== 'PASS') { s.refusal = { reason: `attestation ${a.attestation.id} is REJECT`, leg: a.leg }; break; }
      const code = codeDe(s, a.from);
      const signer = signataire(code);
      const lu = await lireWrapper(a.wrapper);
      const amount = parseUnits(a.amount, lu.decimals);
      const bal = await soldes(a.wrapper, a.from);
      if (parseUnits(bal.wrapped, lu.decimals) < amount) {
        const manque = amount - parseUnits(bal.wrapped, lu.decimals);
        if (parseUnits(bal.underlying, lu.decimals) < manque) { s.refusal = { reason: `${code} holds ${bal.wrapped} ${lu.symbol} and ${bal.underlying} ${lu.underlyingSymbol}: ${formatUnits(amount, lu.decimals)} needed`, leg: a.leg }; break; }
        const w = await avecReprise(signer, () => wrap(signer, a.wrapper, lu.underlying, a.from, manque));
        s.legs.push({ name: `wrap ${formatUnits(manque, lu.decimals)} ${lu.underlyingSymbol} into ${lu.symbol}`, tx: w.hash as Hex, explorer: explorateurTx(w.hash), block: w.blockNumber, chainId: CHAIN_ID, phase: 'wrap', leg: a.leg });
        noter({ actionType: 'wrap', transactionOrEventId: s.id, affectedObject: `Policy Wrapper ${lu.symbol} ${a.wrapper}`, actor: `${code} (${a.from})`, outcome: `${formatUnits(manque, lu.decimals)} ${lu.underlyingSymbol} locked, ${formatUnits(manque, lu.decimals)} ${lu.symbol} issued`, tx: w.hash as Hex, chainId: CHAIN_ID }, { tx: { block: w.blockNumber, leg: a.leg, fn: 'depositFor', contract: lu.symbol } });
      }
      try {
        const t = await avecReprise(signer, () => transferUnderPolicy(signer, a.wrapper, a.to, amount, a.attestation.context));
        a.settledTx = t.transferTx;
        s.legs.push({ name: `${a.leg}: ${a.amount} ${lu.symbol} ${code} → ${codeDe(s, a.to)}`, tx: t.transferTx, explorer: explorateurTx(t.transferTx), block: t.receipt.blockNumber, chainId: CHAIN_ID, attestation: a.attestation.id, phase: a.leg, leg: a.leg });
        noter({ actionType: 'transfer-under-policy', transactionOrEventId: s.id, affectedObject: `Policy Wrapper ${lu.symbol} ${a.wrapper}`, actor: `${code} (${a.from})`, outcome: `PASS, attestation ${a.attestation.id} consumed, ${a.amount} ${lu.symbol} to ${codeDe(s, a.to)} (${a.leg})`, tx: t.transferTx, chainId: CHAIN_ID }, { tx: { block: t.receipt.blockNumber, leg: a.leg, fn: 'transfer', contract: lu.symbol } });
      } catch (e) {
        const ref = describeRefusal(e);
        s.refusal = { ...ref, leg: a.leg };
        noter({ actionType: 'transfer-refused', transactionOrEventId: s.id, affectedObject: `Policy Wrapper ${lu.symbol} ${a.wrapper}`, actor: `${code} (${a.from})`, outcome: `${a.leg}: ${ref.reason}${ref.policy ? ` (policy ${ref.policy})` : ''}` });
        signer.reset();
        break;
      }
    }
    if (s.refusal) { s.status = 'refused'; diffuser({ type: 'stablecoin-refused', uetr: s.id, step: 4, detail: { reason: s.refusal.reason } }); }
    else { s.status = 'settled'; diffuser({ type: 'stablecoin-settled', uetr: s.id, step: 7, detail: {} }); }
    transferts2.put(s);
    res.json(vue(s));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

routeur.get('/api/stablecoin', (_req, res) => res.json(transferts2.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(vue)));
routeur.get('/api/stablecoin/:uetr', (req, res) => {
  const s = transferts2.get(req.params.uetr);
  if (!s) { res.status(404).json({ error: 'unknown stablecoin transfer' }); return; }
  res.json(vue(s));
});

function vue(s: Stablecoin) {
  const json = JSON.parse(JSON.stringify(s, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  return { ...json, records: records.all().filter((r) => r.transactionOrEventId === s.id) };
}
