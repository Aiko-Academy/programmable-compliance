// What an evidencing record announces to a run in flight (aiko-academy docs/agentic-demo/specs/STEP-EVENT.md section 3.1,
// E-PC-1 and E-PC-5, 2026-11-23). The record keeps its text for the audit; the fields a map or an agent trace needs (the
// block, the leg, the function called, each check's outcome) travel beside it, typed, so no reader ever cuts them from a
// sentence. scenarios.ts listens and re-announces them under the run whose frame or UETR the record names.
import type { CheckResult, EvidencingRecord } from 'programmable-compliance-toolkit';
import { libelle } from './regles.js';

/** A transaction the record carries: where it landed and what it called. */
export interface AnnonceTx { block?: number; leg?: string; fn?: string; contract?: string }
/** The structured result of one attestation: its leg, its id, its outcome and each check's result. */
export interface AnnonceChecks { leg: string; phase: string; attestation: string; outcome: string; results: CheckResult[] }
export interface Annonce { tx?: AnnonceTx; checks?: AnnonceChecks }

type Ecouteur = (rec: EvidencingRecord, a: Annonce | undefined) => void;
const ecouteurs = new Set<Ecouteur>();
/** Listens to every record written; returns its removal. */
export function ecouter(f: Ecouteur): () => void { ecouteurs.add(f); return () => { ecouteurs.delete(f); }; }
export function annoncer(rec: EvidencingRecord, a: Annonce | undefined): void { for (const f of ecouteurs) f(rec, a); }

const LEGS: Record<string, string> = {
  lend: 'Lend leg', collateral: 'Collateral leg', cash: 'Cash leg', 'liquidation-cash': 'Liquidation', 'liquidation-collateral': 'Liquidation',
  repayment: 'Repayment', 'collateral-return': 'Collateral return', 'close-cash': 'Close cash leg', 'close-collateral': 'Close collateral leg',
  'close-withdrawal': 'Close withdrawal leg',
  // the payments (1A, 1B): the node's settlement, each stablecoin leg
  settlement: 'Settlement', leg1: 'Leg 1', leg2: 'Leg 2',
  // 1A's bridges: the EUR and SGD vault deposits on their own ledgers, the SGD release at the end
  'bridge-eur': 'EUR bridge deposit', 'bridge-sgd': 'SGD bridge deposit', 'unwrap-sgd': 'SGD release',
};
const ACTIONS: Record<string, string> = { wrap: 'Wrap', approval: 'Approval', 'market-authorization': 'Market authorization', 'price-on-chain': 'Signed price' };
const phrase = (s: string) => { const t = s.replace(/[-_]+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : 'Transaction'; };

/** The words of a transaction row, from the record's action and the leg, never from its outcome text. */
export function labelTx(actionType: string, leg?: string): string {
  if (ACTIONS[actionType]) return ACTIONS[actionType];
  if ((actionType === 'transfer-under-policy' || actionType.startsWith('bridge-')) && leg) return LEGS[leg] ?? `${phrase(leg)} leg`;
  return phrase(actionType);
}

/** The run-tx fields of a record, or null when it carries no well-formed transaction hash. */
export function txDetail(rec: EvidencingRecord, a: Annonce | undefined): { chainId: number; hash: string; block?: number; leg?: string; fn?: string; contract?: string; label: string } | null {
  const hash = typeof rec.tx === 'string' && /^0x[0-9a-fA-F]{64}$/.test(rec.tx) ? rec.tx.toLowerCase() : null;
  if (!hash) return null;
  const t = a?.tx ?? {};
  return {
    chainId: Number(rec.chainId), hash,
    ...(t.block !== undefined ? { block: t.block } : {}), ...(t.leg ? { leg: t.leg } : {}), ...(t.fn ? { fn: t.fn } : {}), ...(t.contract ? { contract: t.contract } : {}),
    label: labelTx(rec.actionType, t.leg),
  };
}

/** One check event per result and one proof event for the attestation, typed. */
export function checkDetails(c: AnnonceChecks) {
  const base = { leg: c.leg, phase: c.phase, attestation: c.attestation };
  return {
    checks: c.results.map((x) => ({ ...base, check: { code: x.check, name: libelle(x.check), outcome: x.outcome, ...(x.evidence ? { evidence: x.evidence } : {}), ...(x.trustedIssuer ? { trustedIssuer: x.trustedIssuer } : {}) } })),
    proof: { ...base, outcome: c.outcome, checks: c.results.length },
  };
}
