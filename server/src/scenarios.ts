// Les scenarios de la seance, lances d'un bouton depuis la page de concept d'un cas (lot 8, 15 septembre au
// soir, demande du proprietaire : « cliquer sur un bouton, voir en dynamique l'evolution, les hashes cliquables
// a chaque etape »). Un scenario joue la sequence de l'E2E (scripts/e2e-pc.mjs) COTE SERVICE : le reglement
// par le noeud peut durer quatre minutes, au-dela du delai du relais nginx (300 s) et de la patience d'un
// navigateur ; la page n'attend donc pas la reponse, elle suit le flux d'evenements. Chaque pas du scenario
// s'ecrit dans ce flux (type `run`), et les routes de l'API restent la seule implementation : le scenario
// les appelle par HTTP sur le port du service, comme l'E2E.
//
// Un seul scenario a la fois : la cle d'une partie ne signe qu'une operation a la fois (nonce), et la page
// ne suit qu'une transaction.
import { Router } from 'express';
import { LIQUIDATEUR_FI } from './config.js';
import { diffuser } from './evenements.js';
import { isLzOp, modeOf, playLz, allowed, clientAddress, launchedBy, lzHost, lzUnavailable, lzLockHeld, redact, secretValues, type LzTx, type LzBalances } from './lz-pass.js';
import { ecouter, txDetail, checkDetails } from './annonces.js';
import { publicError } from './public-error.js';

/**
 * Les scenarios complets (transfer, repo-a, repo-b) et LES OPERATIONS DE L'OPERATEUR, une a une (proprietaire,
 * 15 septembre au soir : « mettre en avant les operations que peut faire l'operateur ») : initier, evaluer et
 * regler un transfert ; ouvrir un repo A ou B, signer un prix (a la hausse, a la baisse), reevaluer et clore,
 * liquider (liquidateur non identifie, liquidateur identifie). Une operation agit sur l'operation courante du
 * cas : le dernier transfert, le dernier repo ouvert (ou le dernier tout court pour l'ouverture).
 */
export type Scenario = 'transfer' | 'repo-a' | 'repo-b' | 'repo-c' | 'repo-c-td' | 'repo-d' | 'stablecoin'
  | 'transfer:initiate' | 'transfer:evaluate' | 'transfer:settle' | 'transfer:refused'
  | 'stablecoin:initiate' | 'stablecoin:evaluate' | 'stablecoin:settle' | 'stablecoin:refused' | 'stablecoin:review'
  | 'repo:open-a' | 'repo:open-b' | 'repo:price-up' | 'repo:price-down' | 'repo:close' | 'repo:liquidate-unidentified' | 'repo:liquidate'
  | 'repo-b-happy' | 'repo-b-refused' | 'repo:open-c' | 'repo:open-c-td' | 'repo-c-happy' | 'repo-c-refused' | 'repo:open-d' | 'repo-d-happy' | 'repo-d-refused' | 'repo-d-close'
  | 'repo:open-d-unwrap' | 'repo-d-unwrap'
  | 'lz:compliant' | 'lz:refusal-sanctions' | 'lz:refusal-vlei' | 'lz:agent' | 'lz:agent-out-of-mandate';
export const SCENARIOS: Scenario[] = ['transfer', 'repo-a', 'repo-b', 'stablecoin', 'transfer:initiate', 'transfer:evaluate', 'transfer:settle', 'transfer:refused', 'stablecoin:initiate', 'stablecoin:evaluate', 'stablecoin:settle', 'stablecoin:refused', 'stablecoin:review', 'repo:open-a', 'repo:open-b', 'repo:price-up', 'repo:price-down', 'repo:close', 'repo:liquidate-unidentified', 'repo:liquidate', 'repo-b-happy', 'repo-b-refused', 'repo-c', 'repo-c-td', 'repo:open-c', 'repo:open-c-td', 'repo-c-happy', 'repo-c-refused', 'repo-d', 'repo:open-d', 'repo-d-happy', 'repo-d-refused', 'repo-d-close', 'repo:open-d-unwrap', 'repo-d-unwrap', 'lz:compliant', 'lz:refusal-sanctions', 'lz:refusal-vlei', 'lz:agent', 'lz:agent-out-of-mandate'];
/** A run line: its text for the pages that read it, and its fields (E-PC-2, 2026-11-23): the step code, the outcome and
 *  the words on screen, built from values, never cut from the text. */
type Issue = 'ok' | 'failed' | 'refused' | 'pending' | 'observed';
interface Ligne { at: string; ok: boolean | null; text: string; step: string; outcome: Issue; label: string }
interface Run { id: string; scenario: Scenario; startedAt: string; endedAt?: string; ok?: boolean; lines: Ligne[]; ref?: { uetr?: string; id?: string }; txs?: LzTx[];
  balances?: { before?: LzBalances; beforeAt?: string | null; after?: LzBalances; afterAt?: string | null } }

let courant: Run | null = null;
const passes: Run[] = [];
let compteur = 0;

const api = async (base: string, p: string, body?: unknown) => {
  const r = await fetch(base + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new Error(`${p}: ${j.error ?? r.status}`);
  return j as unknown;
};
const enc = (id: string) => encodeURIComponent(id);

const ETAPES: Record<string, string> = { M2: 'Transaction Envelope', M3: 'Compliance Attestation', M4: 'Enforcement', M5: 'Transaction Envelope', M6: 'Compliance Attestations', M7: 'Enforcement', M8: 'Re-evaluation', M9: 'Liquidation' };
/** The values of every variable named like a secret or an RPC endpoint (an RPC URL may carry its key): never in a line. */
const sensibles = () => [...secretValues(process.env), ...Object.entries(process.env).filter(([k, v]) => /RPC/i.test(k) && typeof v === 'string' && v.length >= 12).map(([, v]) => v as string)]
  .sort((a, b) => b.length - a.length);
function ligne(run: Run, ok: boolean | null, brut: string, champs: { step?: string; outcome?: Issue; label?: string } = {}) {
  const text = redact(brut, sensibles());
  const step = champs.step ?? /^(M\d+)\b/.exec(text)?.[1] ?? 'note';
  const outcome: Issue = champs.outcome ?? (ok === true ? 'ok' : ok === false ? 'failed' : 'pending');
  const label = champs.label ?? ETAPES[step] ?? 'Step';
  const l: Ligne = { at: new Date().toISOString(), ok, text, step, outcome, label };
  run.lines.push(l);
  // lineAt: the line's own time, so a page that catches up from GET /api/run never doubles a line it also streamed
  diffuser({ type: 'run', detail: { runId: run.id, scenario: run.scenario, ok, text, step, outcome, label, lineAt: l.at, ...(run.ref ?? {}) } });
}
const ltv = (bps: number) => `LTV ${(bps / 100).toFixed(2)} %`;
const prix = (p: { value: string; currency: string }) => `${p.value} ${p.currency}`;

/**
 * WHAT THE RECORDS ANNOUNCE, UNDER THE RUN THAT CAUSED THEM (E-PC-1 and E-PC-5, 2026-11-23). A record of the run's
 * frame (repo id) or UETR that carries a transaction becomes a run-tx as it lands, once per hash; a record with its
 * attestation's results becomes one run-check per check and one run-proof. A record of another frame is never part of the
 * run, even when it is written while the run is in flight.
 */
ecouter((rec, a) => {
  const run = courant;
  if (!run || run.endedAt || !run.ref) return;
  if (rec.transactionOrEventId !== run.ref.id && rec.transactionOrEventId !== run.ref.uetr) return;
  const t = txDetail(rec, a);
  if (t && !(run.txs ?? []).some((x) => x.hash === t.hash)) {
    (run.txs ??= []).push({ chainId: t.chainId, hash: t.hash, leg: t.leg ?? null });
    diffuser({ type: 'run-tx', detail: { runId: run.id, scenario: run.scenario, ...t } });
  }
  if (a?.checks) {
    const c = checkDetails(a.checks);
    for (const x of c.checks) diffuser({ type: 'run-check', detail: { runId: run.id, scenario: run.scenario, ...x } });
    diffuser({ type: 'run-proof', detail: { runId: run.id, scenario: run.scenario, ...c.proof } });
  }
});

/** Le transfert : M2, M3, M4, comme l'E2E ; le montant est instruit en EUR, le noeud regle en SGD. */
async function transfert(run: Run, base: string, amount: string) {
  const ws = (await api(base, '/api/wrappers')) as { symbol: string }[];
  const w = ws.find((x) => x.symbol === 'wCBDC-SGD') ?? ws[0];
  if (!w) throw new Error('no deployed wrapper');
  let t = (await api(base, '/api/transfer', { originator: 'FRBK', beneficiary: 'SGBK', wrapper: w.symbol, amount, purpose: 'GDDS' })) as { id: string; status: string; envelope: { parties: unknown[] }; attestation?: { id: string; outcome: string; results: { check: string; outcome: string }[] }; legs: unknown[]; refusal?: { reason: string } };
  run.ref = { uetr: t.id };
  ligne(run, t.status === 'constructed', `M2 ${SEP} Transaction Envelope ${t.id.slice(0, 10)}… ${SEP} ${t.envelope.parties.length} Party Packets ${SEP} ${amount} EUR instructed`, { label: `Envelope, ${amount} EUR` });
  t = (await api(base, `/api/transfer/${t.id}/evaluate`, {})) as typeof t;
  const pass = t.attestation?.outcome === 'PASS';
  ligne(run, pass, `M3 ${SEP} Compliance Attestation ${t.attestation?.id ?? ''} ${t.attestation?.outcome ?? ''} (${(t.attestation?.results ?? []).map((r) => `${r.check} ${r.outcome}`).join(', ')})`, { outcome: pass ? 'ok' : 'refused', label: `Attestation ${t.attestation?.outcome ?? ''}` });
  if (!pass) throw new Error('the attestation is REJECT: nothing presented to the wrapper');
  ligne(run, null, `M4 ${SEP} Enforcement ${SEP} the node settles the four legs (bridges, two to four minutes)`);
  t = (await api(base, `/api/transfer/${t.id}/settle`, {})) as typeof t;
  ligne(run, t.status === 'settled', t.status === 'settled' ? `M4 ${SEP} settled ${SEP} ${t.legs.length} legs on the two ledgers` : `M4 ${SEP} refused ${SEP} ${t.refusal?.reason ?? ''}`, { outcome: t.status === 'settled' ? 'ok' : 'refused', label: t.status === 'settled' ? `Settled, ${t.legs.length} legs` : 'Refused at settlement' });
  if (t.status !== 'settled') throw new Error(t.refusal?.reason ?? 'refused');
}

type ST = { id: string; status: string; envelope: { parties: unknown[] }; symbolSgdx: string; delivered: string; attestations: { leg: string; attestation: { id: string; outcome: string } }[]; legs: unknown[]; refusal?: { reason: string } };

/** Le second cas de transfert : M2, M3, M4, deux jambes sous politique, directement sur Hoodi (16 septembre). */
async function stablecoinTransfert(run: Run, base: string, amount: string) {
  let s = (await api(base, '/api/stablecoin', { amount })) as ST;
  run.ref = { uetr: s.id };
  ligne(run, s.status === 'constructed', `M2 ${SEP} Transaction Envelope ${s.id.slice(0, 10)}… ${SEP} ${s.envelope.parties.length} Party Packets ${SEP} ${amount} EURX instructed, delivered as ${s.delivered} ${s.symbolSgdx}`, { label: `Envelope, ${amount} EURX` });
  s = (await api(base, `/api/stablecoin/${s.id}/evaluate`, {})) as ST;
  const pass = s.status === 'evaluated';
  ligne(run, pass, `M3 ${SEP} ${s.attestations.length} attestations ${pass ? 'PASS' : 'REJECT'} (${s.attestations.map((a) => `${a.leg}: ${a.attestation.id} ${a.attestation.outcome}`).join(` ${SEP} `)})`, { outcome: pass ? 'ok' : 'refused', label: `${s.attestations.length} attestations ${pass ? 'PASS' : 'REJECT'}` });
  if (!pass) throw new Error('an attestation is REJECT: nothing presented to the wrappers');
  ligne(run, null, `M4 ${SEP} Enforcement, leg by leg ${SEP} wrap what is missing, then each leg under policy`);
  s = (await api(base, `/api/stablecoin/${s.id}/settle`, {})) as ST;
  ligne(run, s.status === 'settled', s.status === 'settled' ? `M4 ${SEP} settled ${SEP} ${s.legs.length} legs, directly on Hoodi` : `M4 ${SEP} refused ${SEP} ${s.refusal?.reason ?? ''}`, { outcome: s.status === 'settled' ? 'ok' : 'refused', label: s.status === 'settled' ? `Settled, ${s.legs.length} legs` : 'Refused at settlement' });
  if (s.status !== 'settled') throw new Error(s.refusal?.reason ?? 'refused');
}

/** Une baisse de 4 % : du prix signe, ou pour 2C de la VL en dollars (le taux EUR/USD est relu au meme bloc). */
/** Le corps de construction d'un cas : 2D a 10 parts (867,30 wEURX de dette au prix du 30 octobre), a couvrir par la FI qui liquide. */
const corpsDe = (variant: 'A' | 'B' | 'C' | 'D', cash?: string, mode?: 'unwrap') => variant === 'A' ? { variant, collateralQuantity: '45', rate: '3.25' }
  : { variant, collateralQuantity: variant === 'D' ? '10' : '100', rate: '2.90', liquidator: LIQUIDATEUR_FI, ...(cash ? { cash } : {}), ...(mode ? { marketMode: mode } : {}) };
/** 2D : le marche n'a pas d'IRM, le rachat rend le montant prete, sans interet (6 novembre). */
/** The run lines' separator, by name (the source carries no literal middle dot). */
const SEP = '\u00b7';
const CLOTURE_2D = `M8 ${SEP} re-evaluation at maturity, then the repurchase through the gate ${SEP} the debt repaid, the collateral back, the lender paid, no interest (the market has no IRM)`;
const baisse = (p: { value: string; nav?: { value: string } }, f = 0.96) => (p.nav ? { nav: (Number(p.nav.value) * f).toFixed(4) } : { value: (Number(p.value) * f).toFixed(4) });

/** Le repo A : ouverture, prix rafraichi, reevaluation et cloture. Le repo B (et C, sur deux registres) :
 *  ouverture, baisse du prix, declencheur, liquidateur non identifie refuse, liquidateur identifie. Le chemin
 *  `cloture` (2D, 6 novembre) : le motif de A sur le marche a porte, l'emprunteur rachete a l'echeance. */
async function repo(run: Run, base: string, variant: 'A' | 'B' | 'C' | 'D', chemin: 'tout' | 'heureux' | 'refus' | 'cloture' = 'tout', cash?: string, mode?: 'unwrap') {
  type R = { id: string; status: string; cash: { amount: string; symbol: string }; collateral: { quantity: string; symbol: string }; price: { value: string; currency: string; nav?: { value: string; currency: string } }; envelope: { parties: unknown[] }; attestations: { leg: string; attestation: { id: string } }[]; legs: unknown[]; health: { ltvBps: number; isHealthy: boolean; debt: string }; lltvBps: number; liquidation?: { trigger?: { record: string }; attempts: { outcome: string; record: string }[] }; refusal?: { reason: string } };
  let r = (await api(base, '/api/repo', corpsDe(variant, cash, mode))) as R;
  run.ref = { id: r.id, uetr: (r as unknown as { uetr: string }).uetr };
  ligneEnveloppe(run, r);
  r = (await api(base, `/api/repo/${enc(r.id)}/evaluate`, {})) as R;
  ligneAttestations(run, r);
  if (r.status !== 'evaluated') throw new Error('an attestation is REJECT');
  ligne(run, null, `M7 ${SEP} Enforcement, leg by leg ${SEP} wrap what is missing, then each leg under policy`, { label: 'Enforcement' });
  r = (await api(base, `/api/repo/${enc(r.id)}/settle`, {})) as R;
  ligneOuverture(run, r);
  if (r.status !== 'open') throw new Error(r.refusal?.reason ?? 'refused');
  if (variant === 'A' || chemin === 'cloture') {
    // un prix frais, 0,1 % au-dessus ; un prix tire d'une VL (2C, 2D) se signe depuis la VL
    r = (await api(base, `/api/repo/${enc(r.id)}/price`, r.price.nav ? { nav: (Number(r.price.nav.value) * 1.001).toFixed(4) } : { value: (Number(r.price.value) * 1.001).toFixed(4) })) as R;
    ligne(run, r.health.isHealthy, `M8 ${SEP} price signed ${r.price.value} ${r.price.currency} ${SEP} LTV ${(r.health.ltvBps / 100).toFixed(2)} % ${SEP} healthy`, { label: `Price ${prix(r.price)}, ${ltv(r.health.ltvBps)}` });
    ligne(run, null, variant === 'D' ? CLOTURE_2D : `M8 ${SEP} re-evaluation at maturity, then close ${SEP} cash and interest to the lender, collateral back`, { label: 'Repurchase' });
    r = (await api(base, `/api/repo/${enc(r.id)}/close`, {})) as R;
    ligneCloture(run, r);
    if (r.status !== 'closed') throw new Error(r.refusal?.reason ?? 'not closed');
  } else {
    r = (await api(base, `/api/repo/${enc(r.id)}/price`, baisse(r.price))) as R;
    ligne(run, !r.health.isHealthy && !!r.liquidation?.trigger, `M9 ${SEP} price fell to ${r.price.value} ${r.price.currency}${r.price.nav ? ` (NAV ${r.price.nav.value} ${r.price.nav.currency})` : ''} ${SEP} LTV ${(r.health.ltvBps / 100).toFixed(2)} % above ${(r.lltvBps / 100).toFixed(2)} % ${SEP} trigger ${r.liquidation?.trigger?.record ?? ''}`,
      { label: `Price ${prix(r.price)}, ${ltv(r.health.ltvBps)}` });
    // LE CHEMIN NON HEUREUX EST UN SCENARIO A PART (proprietaire, 16 septembre : « faire deux boutons, Run
    // happy path et Run non happy path ») : il s'arrete au refus, et la position reste ouverte a liquider.
    if (chemin !== 'heureux') {
      r = (await api(base, `/api/repo/${enc(r.id)}/liquidate`, { liquidator: 'unidentified' })) as R;
      const tentative = r.liquidation?.attempts.at(-1);
      const refuse = !!tentative && tentative.outcome.startsWith('not submitted');
      ligne(run, refuse, `M9 ${SEP} REFUSED ${SEP} unidentified liquidator: ${refuse ? 'refused at evaluation, nothing submitted on chain' : tentative?.outcome ?? ''} (${tentative?.record ?? ''})`,
        { outcome: refuse ? 'refused' : 'failed', label: refuse ? 'Unidentified liquidator refused at evaluation' : 'Unidentified liquidator not refused' });
      if (chemin === 'refus') { ligne(run, true, `M9 ${SEP} the position stays OPEN: nothing was submitted, the collateral is still to liquidate`, { outcome: 'observed', label: 'Position open' }); return; }
    }
    ligne(run, null, `M9 ${SEP} identified liquidator (Authorised FI) ${SEP} attestation, cash leg at discount, collateral to the liquidator`, { label: 'Named liquidator' });
    r = (await api(base, `/api/repo/${enc(r.id)}/liquidate`, { liquidator: LIQUIDATEUR_FI })) as R;
    ligne(run, r.status === 'liquidated', r.status === 'liquidated' ? `M9 ${SEP} LIQUIDATED ${SEP} ${r.legs.length} legs` : `M9 ${SEP} not liquidated ${SEP} ${r.refusal?.reason ?? ''}`,
      { label: r.status === 'liquidated' ? 'Liquidated' : 'Not liquidated' });
    if (r.status !== 'liquidated') throw new Error(r.refusal?.reason ?? 'not liquidated');
  }
}

/** The repo lines shared by the whole scenarios and the operator's operations: text as before, fields beside it. */
type RL = { id: string; status: string; cash: { amount: string; symbol: string }; collateral: { quantity: string; symbol: string }; price: { value: string; currency: string }; envelope: { parties: unknown[] }; attestations: { leg: string; attestation: { id: string } }[]; legs: unknown[]; health: { ltvBps: number; isHealthy: boolean; debt: string }; refusal?: { reason: string } };
function ligneEnveloppe(run: Run, r: RL) {
  ligne(run, r.status === 'constructed', `M5 ${SEP} ${r.id} ${SEP} ${r.cash.amount} ${r.cash.symbol} against ${r.collateral.quantity} ${r.collateral.symbol} ${SEP} ${r.envelope.parties.length} Party Packets ${SEP} price ${r.price.value} ${r.price.currency}`,
    { label: `Envelope ${r.id}` });
}
function ligneAttestations(run: Run, r: RL) {
  const pass = r.status === 'evaluated';
  ligne(run, pass, `M6 ${SEP} ${r.attestations.length} attestations ${pass ? 'PASS' : 'REJECT'} (${r.attestations.map((a) => `${a.leg}: ${a.attestation.id}`).join(` ${SEP} `)})`,
    { outcome: pass ? 'ok' : 'refused', label: `${r.attestations.length} attestations ${pass ? 'PASS' : 'REJECT'}` });
}
function ligneOuverture(run: Run, r: RL) {
  const open = r.status === 'open';
  ligne(run, open, open ? `M7 ${SEP} OPEN ${SEP} LTV ${(r.health.ltvBps / 100).toFixed(2)} % ${SEP} ${r.legs.length} legs` : `M7 ${SEP} refused ${SEP} ${r.refusal?.reason ?? ''}`,
    { outcome: open ? 'ok' : 'refused', label: open ? `Open, ${ltv(r.health.ltvBps)}` : 'Refused at settlement' });
}
function ligneCloture(run: Run, r: RL) {
  const closed = r.status === 'closed';
  ligne(run, closed, closed ? `M8 ${SEP} CLOSED ${SEP} ${r.health.debt} ${r.cash.symbol} returned ${SEP} ${r.legs.length} legs` : `M8 ${SEP} not closed ${SEP} ${r.refusal?.reason ?? ''}`,
    { label: closed ? 'Closed' : 'Not closed' });
}

type T = { id: string; status: string; envelope: { parties: unknown[] }; attestation?: { id: string; outcome: string; results: { check: string; outcome: string }[] }; legs: unknown[]; refusal?: { reason: string } };
type R = { id: string; uetr: string; status: string; variant: 'A' | 'B' | 'C' | 'D'; cash: { amount: string; symbol: string }; collateral: { quantity: string; symbol: string }; price: { value: string; currency: string; nav?: { value: string; currency: string } }; envelope: { parties: unknown[] }; attestations: { leg: string; attestation: { id: string } }[]; legs: unknown[]; health: { ltvBps: number; isHealthy: boolean; debt: string }; lltvBps: number; liquidation?: { trigger?: { record: string }; attempts: { outcome: string; record: string }[] }; refusal?: { reason: string } };
const attestationLigne = (run: Run, t: T) => ligne(run, t.attestation?.outcome === 'PASS', `M3 ${SEP} Compliance Attestation ${t.attestation?.id ?? ''} ${t.attestation?.outcome ?? ''} (${(t.attestation?.results ?? []).map((r) => `${r.check} ${r.outcome}`).join(', ')})`, { outcome: t.attestation?.outcome === 'PASS' ? 'ok' : 'refused', label: `Attestation ${t.attestation?.outcome ?? ''}` });

/** Une operation de l'operateur, sur l'operation courante du cas. */
async function operation(run: Run, base: string, s: Scenario, options: { amount?: string; id?: string }) {
  const dernierTransfert = async () => { const l = (await api(base, '/api/transfer')) as T[]; if (!l.length) throw new Error('no transfer yet: initiate one'); return l[0]; };
  const dernierRepo = async (ouvert: boolean) => { const l = (await api(base, '/api/repo')) as R[]; const r = ouvert ? l.find((x) => x.status === 'open') : l[0]; if (!r) throw new Error(ouvert ? 'no open repo: open one first' : 'no repo yet: open one'); return r; };
  // The frame a price, close or liquidation acts on: the one named by the caller (an approved proposal names its frame,
  // security T03 of 2026-11-23), else today's rule, the newest open frame. A named frame that is not open is refused.
  const cible = async () => {
    if (!options.id) return dernierRepo(true);
    const r = ((await api(base, '/api/repo')) as R[]).find((x) => x.id === options.id);
    if (!r) throw new Error(`repo ${options.id} not found`);
    if (r.status !== 'open') throw new Error(`repo ${options.id} is not open (${r.status})`);
    return r;
  };
  if (s === 'transfer:initiate') {
    const ws = (await api(base, '/api/wrappers')) as { symbol: string }[];
    const w = ws.find((x) => x.symbol === 'wCBDC-SGD') ?? ws[0]; if (!w) throw new Error('no deployed wrapper');
    const amount = options.amount ?? '50';
    const t = (await api(base, '/api/transfer', { originator: 'FRBK', beneficiary: 'SGBK', wrapper: w.symbol, amount, purpose: 'GDDS' })) as T;
    run.ref = { uetr: t.id }; ligne(run, t.status === 'constructed', `M2 ${SEP} Transaction Envelope ${t.id.slice(0, 10)}… ${SEP} ${t.envelope.parties.length} Party Packets ${SEP} ${amount} EUR instructed`, { label: `Envelope, ${amount} EUR` }); return;
  }
  // LE REFUS, UNE OPERATION A PART ENTIERE (16 septembre) : la meme enveloppe avec un montant au-dessus du
  // plafond de transaction. Le controle CFM01 echoue, l'attestation est REJECT, et RIEN n'est presente au
  // Policy Wrapper : aucune transaction n'est soumise sur la chaine, le refus est enregistre comme toute action.
  if (s === 'transfer:refused') {
    const ws = (await api(base, '/api/wrappers')) as { symbol: string }[];
    const w = ws.find((x) => x.symbol === 'wCBDC-SGD') ?? ws[0]; if (!w) throw new Error('no deployed wrapper');
    const amount = options.amount && Number(options.amount) > 0 ? options.amount : '9000000';
    let t = (await api(base, '/api/transfer', { originator: 'FRBK', beneficiary: 'SGBK', wrapper: w.symbol, amount, purpose: 'GDDS' })) as T;
    run.ref = { uetr: t.id };
    ligne(run, t.status === 'constructed', `M2 ${SEP} Transaction Envelope ${t.id.slice(0, 10)}… ${SEP} ${t.envelope.parties.length} Party Packets ${SEP} ${amount} EUR instructed, above the transaction threshold`, { label: `Envelope, ${amount} EUR` });
    t = (await api(base, `/api/transfer/${t.id}/evaluate`, {})) as T;
    const rejete = t.attestation?.outcome !== 'PASS';
    ligne(run, rejete, `M3 ${SEP} REFUSED ${SEP} Compliance Attestation ${t.attestation?.id ?? ''} ${t.attestation?.outcome ?? ''} (${(t.attestation?.results ?? []).map((r) => `${r.check} ${r.outcome}`).join(', ')}) ${SEP} nothing presented to the Policy Wrapper, nothing submitted on chain`, { outcome: rejete ? 'refused' : 'failed', label: rejete ? 'Refused at evaluation, nothing submitted' : 'Not refused at evaluation' });
    if (!rejete) throw new Error('the attestation passed: the threshold did not bind at this amount');
    return;
  }
  if (s === 'transfer:evaluate') {
    let t = await dernierTransfert(); run.ref = { uetr: t.id };
    t = (await api(base, `/api/transfer/${t.id}/evaluate`, {})) as T; attestationLigne(run, t);
    if (t.attestation?.outcome !== 'PASS') throw new Error('the attestation is REJECT'); return;
  }
  if (s === 'transfer:settle') {
    let t = await dernierTransfert(); run.ref = { uetr: t.id };
    if (!t.attestation) throw new Error('evaluate first');
    ligne(run, null, `M4 ${SEP} Enforcement ${SEP} the node settles the four legs (bridges, two to four minutes)`);
    t = (await api(base, `/api/transfer/${t.id}/settle`, {})) as T;
    ligne(run, t.status === 'settled', t.status === 'settled' ? `M4 ${SEP} settled ${SEP} ${t.legs.length} legs on the two ledgers` : `M4 ${SEP} refused ${SEP} ${t.refusal?.reason ?? ''}`, { outcome: t.status === 'settled' ? 'ok' : 'refused', label: t.status === 'settled' ? `Settled, ${t.legs.length} legs` : 'Refused at settlement' });
    if (t.status !== 'settled') throw new Error(t.refusal?.reason ?? 'refused'); return;
  }
  const dernierStablecoin = async () => { const l = (await api(base, '/api/stablecoin')) as ST[]; if (!l.length) throw new Error('no stablecoin transfer yet: initiate one'); return l[0]; };
  if (s === 'stablecoin:initiate') {
    const amount = options.amount ?? '50';
    const t = (await api(base, '/api/stablecoin', { amount })) as ST;
    run.ref = { uetr: t.id }; ligne(run, t.status === 'constructed', `M2 ${SEP} Transaction Envelope ${t.id.slice(0, 10)}… ${SEP} ${t.envelope.parties.length} Party Packets ${SEP} ${amount} EURX instructed, delivered as ${t.delivered} ${t.symbolSgdx}`, { label: `Envelope, ${amount} EURX` }); return;
  }
  // LE REFUS, UNE OPERATION A PART ENTIERE, meme motif que le transfert (16 septembre) : la meme enveloppe
  // avec un montant au-dessus du plafond de transaction. Le controle echoue sur sa jambe, l'attestation est
  // REJECT, et RIEN n'est presente aux Policy Wrappers : aucune transaction n'est soumise sur la chaine.
  if (s === 'stablecoin:refused') {
    const amount = options.amount && Number(options.amount) > 0 ? options.amount : '9000000';
    let t = (await api(base, '/api/stablecoin', { amount })) as ST;
    run.ref = { uetr: t.id };
    ligne(run, t.status === 'constructed', `M2 ${SEP} Transaction Envelope ${t.id.slice(0, 10)}… ${SEP} ${t.envelope.parties.length} Party Packets ${SEP} ${amount} EURX instructed, above the transaction threshold`, { label: `Envelope, ${amount} EURX` });
    t = (await api(base, `/api/stablecoin/${t.id}/evaluate`, {})) as ST;
    const rejete = t.status !== 'evaluated';
    ligne(run, rejete, `M3 ${SEP} REFUSED ${SEP} ${t.attestations.map((a) => `${a.leg}: ${a.attestation.outcome}`).join(` ${SEP} `)} ${SEP} nothing presented to the Policy Wrappers, nothing submitted on chain`, { outcome: rejete ? 'refused' : 'failed', label: rejete ? 'Refused at evaluation, nothing submitted' : 'Not refused at evaluation' });
    if (!rejete) throw new Error('the attestation passed: the threshold did not bind at this amount');
    return;
  }
  // LA REPRISE HUMAINE : la chaine automatique s'arrete sans refuser. Le montant tombe ENTRE la borne de
  // revue et le plafond : aucun controle ne repond non, mais le seuil ne peut pas trancher seul et demande
  // l'approbation d'un officier de conformite. Comme pour un refus, rien n'est presente aux Policy Wrappers
  // et rien n'est soumis sur la chaine ; a la difference d'un refus, l'operation n'est pas close, elle
  // ATTEND un humain. C'est la troisieme issue, et la demonstration la montre pour qu'on ne croie pas que
  // la conformite programmable ne sait dire que oui ou non.
  if (s === 'stablecoin:review') {
    const amount = options.amount && Number(options.amount) > 0 ? options.amount : '4000000';
    let t = (await api(base, '/api/stablecoin', { amount })) as ST;
    run.ref = { uetr: t.id };
    ligne(run, t.status === 'constructed', `M2 ${SEP} Transaction Envelope ${t.id.slice(0, 10)}… ${SEP} ${t.envelope.parties.length} Party Packets ${SEP} ${amount} EURX instructed, above the review threshold and under the cap`, { label: `Envelope, ${amount} EURX` });
    t = (await api(base, `/api/stablecoin/${t.id}/evaluate`, {})) as ST;
    const reprise = t.status === 'further-handling';
    ligne(run, reprise, `M3 ${SEP} FURTHER HANDLING ${SEP} ${t.attestations.map((a) => `${a.leg}: ${a.attestation.outcome}`).join(` ${SEP} `)} ${SEP} a compliance officer approves before anything is presented; nothing submitted on chain`, { outcome: reprise ? 'observed' : 'failed', label: reprise ? 'Further handling: compliance officer' : 'No further handling' });
    if (!reprise) throw new Error(`expected further handling, got ${t.status}`);
    return;
  }
  if (s === 'stablecoin:evaluate') {
    let t = await dernierStablecoin(); run.ref = { uetr: t.id };
    t = (await api(base, `/api/stablecoin/${t.id}/evaluate`, {})) as ST;
    const pass = t.status === 'evaluated';
    ligne(run, pass, `M3 ${SEP} ${t.attestations.length} attestations ${pass ? 'PASS' : 'REJECT'} (${t.attestations.map((a) => `${a.leg}: ${a.attestation.id} ${a.attestation.outcome}`).join(` ${SEP} `)})`, { outcome: pass ? 'ok' : 'refused', label: `${t.attestations.length} attestations ${pass ? 'PASS' : 'REJECT'}` });
    if (!pass) throw new Error('an attestation is REJECT'); return;
  }
  if (s === 'stablecoin:settle') {
    let t = await dernierStablecoin(); run.ref = { uetr: t.id };
    if (!t.attestations.length) throw new Error('evaluate first');
    ligne(run, null, `M4 ${SEP} Enforcement, leg by leg ${SEP} wrap what is missing, then each leg under policy`);
    t = (await api(base, `/api/stablecoin/${t.id}/settle`, {})) as ST;
    ligne(run, t.status === 'settled', t.status === 'settled' ? `M4 ${SEP} settled ${SEP} ${t.legs.length} legs, directly on Hoodi` : `M4 ${SEP} refused ${SEP} ${t.refusal?.reason ?? ''}`, { outcome: t.status === 'settled' ? 'ok' : 'refused', label: t.status === 'settled' ? `Settled, ${t.legs.length} legs` : 'Refused at settlement' });
    if (t.status !== 'settled') throw new Error(t.refusal?.reason ?? 'refused'); return;
  }
  if (s === 'repo:open-a' || s === 'repo:open-b' || s === 'repo:open-c' || s === 'repo:open-c-td' || s === 'repo:open-d' || s === 'repo:open-d-unwrap') {
    const variant = s === 'repo:open-a' ? 'A' : s === 'repo:open-b' ? 'B' : s.startsWith('repo:open-c') ? 'C' : 'D';
    // 2C en depot tokenise : le meme repo, l'autre actif de reglement sur le Shared Ledger (31 octobre) ; 2D deballe a la
    // volee : le marche des sous-jacents, par sa porte (18 novembre ; depuis la route des runs le 23 novembre, E-PC-4).
    let r = (await api(base, '/api/repo', corpsDe(variant, s === 'repo:open-c-td' ? 'wtEUR-TD' : undefined, s === 'repo:open-d-unwrap' ? 'unwrap' : undefined))) as R; run.ref = { id: r.id, uetr: r.uetr };
    ligneEnveloppe(run, r);
    r = (await api(base, `/api/repo/${enc(r.id)}/evaluate`, {})) as R;
    ligneAttestations(run, r);
    if (r.status !== 'evaluated') throw new Error('an attestation is REJECT');
    ligne(run, null, `M7 ${SEP} Enforcement, leg by leg ${SEP} wrap what is missing, then each leg under policy`, { label: 'Enforcement' });
    r = (await api(base, `/api/repo/${enc(r.id)}/settle`, {})) as R;
    ligneOuverture(run, r);
    if (r.status !== 'open') throw new Error(r.refusal?.reason ?? 'refused'); return;
  }
  if (s === 'repo:price-up' || s === 'repo:price-down') {
    let r = await cible(); run.ref = { id: r.id, uetr: r.uetr };
    const f = s === 'repo:price-up' ? 1.001 : 0.96;
    r = (await api(base, `/api/repo/${enc(r.id)}/price`, baisse(r.price, f))) as R;
    ligne(run, s === 'repo:price-up' ? r.health.isHealthy : !r.health.isHealthy, `${s === 'repo:price-up' ? 'M8' : 'M9'} ${SEP} price signed ${r.price.value} ${r.price.currency} ${SEP} LTV ${(r.health.ltvBps / 100).toFixed(2)} % ${r.health.isHealthy ? 'healthy' : `above ${(r.lltvBps / 100).toFixed(2)} %`}${r.liquidation?.trigger ? ` ${SEP} trigger ${r.liquidation.trigger.record}` : ''}`,
      { label: `Price ${prix(r.price)}, ${ltv(r.health.ltvBps)}` }); return;
  }
  if (s === 'repo:close') {
    let r = await cible(); run.ref = { id: r.id, uetr: r.uetr };
    ligne(run, null, r.variant === 'D' ? CLOTURE_2D : `M8 ${SEP} re-evaluation at maturity, then close ${SEP} cash and interest to the lender, collateral back`, { label: 'Repurchase' });
    r = (await api(base, `/api/repo/${enc(r.id)}/close`, {})) as R;
    ligneCloture(run, r);
    if (r.status !== 'closed') throw new Error(r.refusal?.reason ?? 'not closed'); return;
  }
  if (s === 'repo:liquidate-unidentified' || s === 'repo:liquidate') {
    let r = await cible(); run.ref = { id: r.id, uetr: r.uetr };
    const liquidator = s === 'repo:liquidate' ? LIQUIDATEUR_FI : 'unidentified';
    const nomme = liquidator === LIQUIDATEUR_FI;
    ligne(run, null, `M9 ${SEP} ${nomme ? 'identified liquidator (Authorised FI)' : 'unidentified liquidator'} ${SEP} attestation, then the cash leg at discount`, { label: nomme ? 'Named liquidator' : 'Unidentified liquidator' });
    r = (await api(base, `/api/repo/${enc(r.id)}/liquidate`, { liquidator })) as R;
    const tentative = r.liquidation?.attempts.at(-1);
    if (nomme) { ligne(run, r.status === 'liquidated', r.status === 'liquidated' ? `M9 ${SEP} LIQUIDATED ${SEP} ${r.legs.length} legs` : `M9 ${SEP} not liquidated ${SEP} ${tentative?.outcome ?? r.refusal?.reason ?? ''}`, { label: r.status === 'liquidated' ? 'Liquidated' : 'Not liquidated' }); if (r.status !== 'liquidated') throw new Error(r.refusal?.reason ?? 'not liquidated'); }
    else {
      const refuse = !!tentative && tentative.outcome.startsWith('not submitted');
      ligne(run, refuse, `M9 ${SEP} unidentified liquidator: ${refuse ? 'refused at evaluation, nothing submitted' : tentative?.outcome ?? ''} (${tentative?.record ?? ''})`,
        { outcome: refuse ? 'refused' : 'failed', label: refuse ? 'Unidentified liquidator refused at evaluation' : 'Unidentified liquidator not refused' });
    }
    return;
  }
  throw new Error(`unknown scenario ${s}`);
}

export function lancer(scenario: Scenario, base: string, options: { amount?: string; id?: string } = {}): Run {
  if (courant && !courant.endedAt) throw new Error(`a scenario is running (${courant.scenario}, started ${courant.startedAt})`);
  const run: Run = { id: `RUN-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(++compteur).padStart(3, '0')}`, scenario, startedAt: new Date().toISOString(), lines: [] };
  courant = run; passes.push(run); if (passes.length > 20) passes.shift();
  diffuser({ type: 'run-start', detail: { runId: run.id, scenario } });
  const travail = scenario === 'transfer' ? transfert(run, base, options.amount ?? '50')
    : scenario === 'stablecoin' ? stablecoinTransfert(run, base, options.amount ?? '50')
    : scenario === 'repo-a' ? repo(run, base, 'A')
    : scenario === 'repo-b' ? repo(run, base, 'B')
    : scenario === 'repo-b-happy' ? repo(run, base, 'B', 'heureux')
    : scenario === 'repo-b-refused' ? repo(run, base, 'B', 'refus')
    : scenario === 'repo-c' ? repo(run, base, 'C')
    : scenario === 'repo-c-happy' ? repo(run, base, 'C', 'heureux')
    : scenario === 'repo-c-refused' ? repo(run, base, 'C', 'refus')
    : scenario === 'repo-c-td' ? repo(run, base, 'C', 'tout', 'wtEUR-TD')
    : scenario === 'repo-d' ? repo(run, base, 'D')
    : scenario === 'repo-d-happy' ? repo(run, base, 'D', 'heureux')
    : scenario === 'repo-d-refused' ? repo(run, base, 'D', 'refus')
    : scenario === 'repo-d-close' ? repo(run, base, 'D', 'cloture')
    : scenario === 'repo-d-unwrap' ? repo(run, base, 'D', 'tout', undefined, 'unwrap')
    // the LayerZero corridor (2026-11-10): the launcher on this host, its transactions in run-done
    : isLzOp(scenario) ? playLz(modeOf(scenario)!, (ok, text) => ligne(run, ok, text), {
      // each transaction and each balance read as the runner announces them: the map shows them as the pass goes
      onTx: (tx) => diffuser({ type: 'run-tx', detail: { runId: run.id, scenario, ...tx } }),
      onBalances: (phase, balances, at) => {
        run.balances = { ...(run.balances ?? {}), [phase]: balances, [`${phase}At`]: at };
        diffuser({ type: 'run-balances', detail: { runId: run.id, scenario, phase, at, balances } });
      },
    }).then((end) => { run.txs = end.txs; })
    : operation(run, base, scenario, options);
  const fin = (ok: boolean) => diffuser({ type: 'run-done', detail: { runId: run.id, scenario, ok, ...(run.ref ?? {}), ...(run.txs ? { txs: run.txs } : {}), ...(run.balances ? { balances: run.balances } : {}) } });
  travail.then(() => { run.ok = true; run.endedAt = new Date().toISOString(); fin(true); })
    .catch((e: Error & { txs?: LzTx[] }) => { if (e.txs?.length) run.txs = e.txs; ligne(run, false, publicError(e) ?? String(e), { step: 'error', outcome: 'failed', label: 'Run stopped' }); run.ok = false; run.endedAt = new Date().toISOString(); fin(false); });
  return run;
}

export const routeur = Router();
/** Le scenario d'un bouton : 202 tout de suite, le flux d'evenements dit la suite. */
routeur.post('/api/run/:scenario', (req, res) => {
  const s = req.params.scenario as Scenario;
  if (!SCENARIOS.includes(s)) { res.status(400).json({ error: `scenario must be one of ${SCENARIOS.join(', ')}` }); return; }
  // a live corridor pass spends testnet gas and holds the corridor for minutes: the fleet and the tailnet only (owner, Q2
  // of 2026-11-10), refused before anything runs; no runner here, or a pass already holds the host's lock: said at once
  if (isLzOp(s)) {
    if (!allowed(clientAddress(req.socket.remoteAddress, req.headers))) { res.status(403).json({ error: 'live corridor passes are open to the demo network only' }); return; }
    const h = lzHost();
    const why = lzUnavailable(h);
    if (why) { res.status(503).json({ error: why }); return; }
    if (lzLockHeld(h)) { res.status(409).json({ error: 'one pass at a time: another corridor pass is running on this host' }); return; }
  }
  const port = Number(process.env.PORT ?? 4320);
  const base = `http://127.0.0.1:${port}`;
  const { amount, id } = (req.body ?? {}) as { amount?: string; id?: unknown };
  if (amount !== undefined && !(Number(amount) > 0)) { res.status(400).json({ error: 'amount must be a positive number' }); return; }
  // the frame a repo operation acts on, when the caller names it (security T03, 2026-11-23): a GMRA id, nothing else
  if (id !== undefined && !(typeof id === 'string' && /^GMRA-[A-Z]{4}-[A-Z]{4}-[0-9]{4}\/[0-9]{4}$/.test(id))) { res.status(400).json({ error: 'id must be a GMRA frame id such as GMRA-SGBK-FRBK-0003/0004' }); return; }
  try {
    const run = lancer(s, base, { amount, id: id as string | undefined });
    // a pass a platform admin launched through the api-server (D2, 2026-11-11): who, in the log only
    const by = isLzOp(s) ? launchedBy(req.socket.remoteAddress, req.headers) : null;
    if (by) console.log(`[lz] ${run.id} ${s} launched by platform user ${by} through the api-server`);
    res.status(202).json(run);
  } catch (e) { res.status(409).json({ error: publicError(e) }); }
});
routeur.get('/api/run', (_req, res) => res.json({ current: courant && !courant.endedAt ? courant : null, runs: passes.slice(-5) }));
