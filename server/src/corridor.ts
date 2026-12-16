// Le corridor VASP a rampes FR->SG, cote service : le motif "corridor" generique de la demonstration PC,
// exerce sur le rail UC2c REEL du noeud settlement (complement du rail UC2a de 1A, qui reste le defaut). Trois
// rampes (on-ramp, crossing, off-ramp), chacune une pre-validation distincte du noeud (son transactionType,
// son UETR), chacune reglee par l'orchestrateur VaspTransfer du noeud en USDX. Le service INSTRUIT, LIT,
// COMPOSE ; le noeud DECIDE (verdict de conformite) et REGLE (jambes on-chain). Aucun mock ici : le verdict
// comme le reglement viennent du noeud.
import { Router } from 'express';
import type { CheckResult, EvidencingRecord } from 'programmable-compliance-toolkit';
import { CHAIN_ID, explorateurTx, nomDeChaine, type Hex } from './config.js';
import * as noeud from './noeud.js';
import { UC2C_RAMPES, labelRampe, type RampeUc2c } from './noeud.js';
import { Collection } from './magasin.js';
import { noter, records } from './transfert.js';
import { diffuser } from './evenements.js';
import { publicError } from './public-error.js';

interface CorridorLeg {
  ramp: RampeUc2c; label: string; preValidationId: string; uetr: string;
  status?: string; complianceOutcome?: string; attestationHash?: string;
  tx?: Hex; chainId?: number; explorer?: string; route?: string; refusal?: string;
}
export interface Corridor {
  id: string; createdAt: string;
  status: 'constructed' | 'evaluated' | 'rejected' | 'refused' | 'settled';
  originator: string; beneficiary: string; currency: string;
  legs: CorridorLeg[];
  refusal?: { reason: string; source?: 'policy' | 'node'; ramp?: RampeUc2c };
}

export const corridors = new Collection<Corridor>('corridors');
const ORDRE: RampeUc2c[] = ['onramp', 'crossing', 'offramp'];

export const routeur = Router();

/** M2 : construire le corridor et initier les trois pre-validations du noeud. */
routeur.post('/api/corridor', async (_req, res) => {
  try {
    const legs: CorridorLeg[] = [];
    for (const ramp of ORDRE) {
      const r = await noeud.initierUc2c(ramp);
      legs.push({ ramp, label: labelRampe(ramp), preValidationId: r.preValidationId, uetr: r.uetr, status: 'VALIDATING' });
    }
    const c: Corridor = {
      id: legs[0].uetr, createdAt: new Date().toISOString(), status: 'constructed',
      originator: 'FRBK', beneficiary: 'SGBK', currency: 'USDX', legs,
    };
    corridors.put(c);
    noter({ actionType: 'envelope-construction', transactionOrEventId: c.id, affectedObject: 'VASP corridor French FI to Singapore FI', actor: 'French FI', outcome: `cross-border payment via a VASP corridor, ${legs.length} ramps (on-ramp, crossing, off-ramp), USDX end to end, pre-validation at the node` });
    diffuser({ type: 'corridor-envelope', uetr: c.id, step: 1, detail: { ramps: legs.length } });
    res.json(vue(c));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

/** M3 : lire le verdict du noeud sur chaque rampe (Compliance Rule Engine). */
routeur.post('/api/corridor/:id/evaluate', async (req, res) => {
  try {
    const c = corridors.get(req.params.id);
    if (!c) { res.status(404).json({ error: 'unknown corridor' }); return; }
    const resultats = new Map<string, CheckResult[]>();
    for (const leg of c.legs) {
      const d = await noeud.attendre(leg.preValidationId);
      leg.status = d.status; leg.complianceOutcome = d.complianceOutcome; leg.attestationHash = d.attestationHash;
      // one result per code over the participants: PASS when each participant passed it (as transfert.ts)
      const parCode = new Map<string, boolean>();
      for (const x of d.checks) parCode.set(x.code, (parCode.get(x.code) ?? true) && x.ok);
      resultats.set(leg.preValidationId, [...parCode].map(([check, ok]) => ({ check, outcome: ok ? 'PASS' : 'FAIL' })));
      if (d.status === 'VALIDATING') throw new Error(`the node is still evaluating the ${leg.ramp}: try again`);
    }
    const pass = c.legs.every((l) => l.complianceOutcome === 'COMPLIANT');
    for (const leg of c.legs) {
      noter({ actionType: 'compliance-evaluation', transactionOrEventId: c.id, affectedObject: `${leg.label}`, actor: 'settlement node', outcome: `${leg.complianceOutcome ?? leg.status}, pre-validation ${leg.preValidationId}${leg.attestationHash ? `, attestation ${leg.attestationHash}` : ''}` },
        { checks: { leg: leg.ramp, phase: 'evaluate', attestation: leg.preValidationId, outcome: leg.complianceOutcome === 'COMPLIANT' ? 'PASS' : 'REJECT', results: resultats.get(leg.preValidationId) ?? [] } });
    }
    c.status = pass ? 'evaluated' : 'rejected';
    if (!pass) c.refusal = { reason: c.legs.filter((l) => l.complianceOutcome !== 'COMPLIANT').map((l) => `${l.ramp}: ${l.complianceOutcome ?? l.status}`).join(', '), source: 'policy' };
    corridors.put(c);
    diffuser({ type: pass ? 'corridor-attestation' : 'corridor-attestation-reject', uetr: c.id, step: pass ? 2 : 3, detail: {} });
    res.json(vue(c));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

/** M4 : regler les trois rampes dans l'ordre (on-ramp, crossing, off-ramp) sur l'orchestrateur du noeud. */
routeur.post('/api/corridor/:id/settle', async (req, res) => {
  try {
    const c = corridors.get(req.params.id);
    if (!c || c.status !== 'evaluated') { res.status(409).json({ error: 'unknown or unevaluated corridor' }); return; }
    diffuser({ type: 'corridor-settling', uetr: c.id, step: 4, detail: {} });
    for (const leg of c.legs) {
      const r = await noeud.reglerUc2c(leg.preValidationId);
      if (r.ok && r.txHash) {
        leg.tx = r.txHash; leg.chainId = r.chainId ?? CHAIN_ID; leg.route = r.route;
        leg.explorer = explorateurTx(r.txHash, leg.chainId);
        noter({ actionType: 'transfer-under-policy', transactionOrEventId: c.id, affectedObject: leg.label, actor: 'settlement node (orchestrator VaspTransfer)', outcome: `SETTLED on ${nomDeChaine(leg.chainId)}, ${r.route ?? ''}`.trim(), tx: r.txHash, chainId: leg.chainId }, { tx: { leg: leg.ramp } });
      } else {
        leg.refusal = r.error;
        const parLaPolitique = (r.source ?? 'node') === 'policy';
        c.status = 'refused'; c.refusal = { reason: `${leg.ramp}: ${r.error ?? 'refused'}`, source: parLaPolitique ? 'policy' : 'node', ramp: leg.ramp };
        noter(parLaPolitique
          ? { actionType: 'transfer-refused', transactionOrEventId: c.id, affectedObject: leg.label, actor: 'settlement node (orchestrator VaspTransfer)', outcome: r.error ?? 'refused' }
          : { actionType: 'transfer-settlement-failed', transactionOrEventId: c.id, affectedObject: leg.label, actor: 'settlement node (orchestrator VaspTransfer)', outcome: `settlement did not complete, no policy verdict: ${r.error ?? ''}` });
        break;
      }
    }
    if (!c.refusal) { c.status = 'settled'; diffuser({ type: 'corridor-settled', uetr: c.id, step: 5, detail: {} }); }
    else diffuser({ type: 'corridor-refused', uetr: c.id, step: 4, detail: { reason: c.refusal.reason } });
    corridors.put(c);
    res.json(vue(c));
  } catch (e) { res.status(500).json({ error: publicError(e) }); }
});

routeur.get('/api/corridor', (_req, res) => res.json(corridors.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(vue)));
routeur.get('/api/corridor/:id', (req, res) => {
  const c = corridors.get(req.params.id);
  if (!c) { res.status(404).json({ error: 'unknown corridor' }); return; }
  res.json(vue(c));
});

/**
 * La forme servie. `legs` est la forme APLATIE des jambes reglees (name/tx/explorateur/chaine/phase), celle
 * que `pc-run` et `onchain-results` lisent ; `ramps` garde le detail par rampe (verdict, attestation).
 */
function vue(c: Corridor) {
  const legs = c.legs.filter((l) => l.tx).map((l) => ({ name: l.label, tx: l.tx, explorer: l.explorer, chainId: l.chainId, chaine: l.chainId ? nomDeChaine(l.chainId) : undefined, phase: l.ramp }));
  const json = JSON.parse(JSON.stringify(c, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  return { ...json, ramps: c.legs, legs, records: records.all().filter((r: EvidencingRecord & { id: string }) => r.transactionOrEventId === c.id) };
}

// Expose les rampes connues pour une verification en lecture seule.
export const rampesConnues = UC2C_RAMPES;
