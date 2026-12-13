// The pure decisions of the corridor map played live (owner, 2026-11-10: « faire fonctionner de bout en bout la démo
// programmable compliance avec layerzero », prompt 15): when the page plays live, what an answer to its POST means, how the
// service's end of pass becomes explorer links, where the replay lives. No DOM, no import: run.js uses it in the browser,
// run.test.mjs under node --test.

// The legs the runner names in its result files (live-pass.mjs, res.legs[].leg), as the page captions them. The pass
// carries four transactions: the wrap, the gated send that locks (transfer-source and lock share it), the change and the
// delivery at arrival (swap and deliver share it), the unwrap; a refusal at the source carries one, reverted.
export const LZ_LABELS = {
  wrap: 'wrap',
  'transfer-source': 'gated send and lock',
  lock: 'gated send and lock',
  swap: 'change and delivery',
  deliver: 'change and delivery',
  unwrap: 'unwrap',
  'send-refuse': 'refusal',
};
const CORRIDOR_CHAINS = new Set([11155111, 421614]);
const HASH = /^0x[0-9a-fA-F]{64}$/;

/** Live unless the address asks for the replay (?mock): the corridor no longer replays by default (gate G5 reversed for
 *  the live part on 2026-11-10; the replay stays the fallback). */
export function isMock(search) {
  return new URLSearchParams(search).has('mock');
}

// A signed-in platform admin launches through the platform (owner, 2026-11-11, prompt 16, D2 of
// docs/prompts/16-design-signed-in-launch.md): framed by the platform, a click the guard refuses is asked to the parent by
// postMessage; the platform calls its own api-server with its session, which relays the click to this service on the host's
// loopback. The map never holds a token: it only reads the status and body the platform passes back.

/** The platform that frames the map (nginx frame-ancestors of pc.shared-ledger.eu): the only parent the map asks,
 *  and the only origin whose answer it reads. */
export const PLATFORM_ORIGIN = 'https://app.shared-ledger.eu';
export const LZ_OPS = ['lz:compliant', 'lz:refusal-sanctions', 'lz:refusal-vlei'];
/** How long the map waits for the platform's answer before it offers the replay. */
export const RELAY_WAIT_MS = 8000;

/** Ask the platform: a corridor op the guard refused, on a map framed by another page. */
export function shouldAskPlatform(op, status, framed) {
  return !!framed && status === 403 && LZ_OPS.includes(op);
}

/** The platform's answer to the ask « id », as { status, body }, or null when the message is not that answer. */
export function platformReply(e, parent, id) {
  if (!e || !parent || e.source !== parent || e.origin !== PLATFORM_ORIGIN) return null;
  const d = e.data;
  if (!d || typeof d !== 'object' || d.type !== 'pc:launch-result' || d.id !== id) return null;
  const status = Number(d.status);
  return { status: Number.isInteger(status) ? status : 0, body: d.body && typeof d.body === 'object' ? d.body : {} };
}

/** What the page does with the answer to POST /api/run/<op>, its own or the one the platform relayed. */
export function postOutcome(status, body) {
  const j = body || {};
  if (status === 202) return { kind: 'accepted', runId: j.runId || j.id };
  // one pass at a time: the service holds one run, the launcher one lock (exit 75 is answered 409 before anything runs)
  if (status === 409) return { kind: 'busy', message: 'one pass at a time: another pass is running, this one starts after it' };
  // the service's guard (the fleet and the tailnet, Q2 of 2026-11-10), and the platform's answer for a visitor who is not
  // a signed-in admin (401, 403)
  if (status === 401 || status === 403) return { kind: 'replay', message: 'live passes are open to platform admins and the demo network: watch the replay' };
  // the admin's limits on the platform (owner, 2026-11-11): five minutes between two passes, twenty a day
  if (status === 429) return { kind: 'rejected', message: j.error || 'the limit of live passes is reached: try again later' };
  // no runner on the host, or its vLEI ecosystem unusable (launcher exit 69): the replay, never a bare status
  if (status === 503) return { kind: 'replay', message: 'live passes are not available right now: watch the replay' };
  return { kind: 'rejected', message: j.message || j.error || `HTTP ${status}` };
}

/** The replay of the page the visitor is on: the same address with ?mock in place of ?live. */
export function replayHref(pathname, search) {
  const q = new URLSearchParams(search);
  q.delete('live');
  q.set('mock', '');
  return `${pathname}?${q.toString().replace(/=(&|$)/g, '$1')}`;
}

/** The transactions of a pass, from the service's run-done detail ({ txs: [{ chainId, hash, leg }] }): one per hash, on a
 *  corridor chain only, captioned by its leg. */
export function lzTxs(detail) {
  const out = [];
  const seen = new Set();
  for (const t of (detail && detail.txs) || []) {
    const hash = String((t && (t.hash || t.tx)) || '').toLowerCase();
    const chainId = Number(t && t.chainId);
    if (!HASH.test(hash) || !CORRIDOR_CHAINS.has(chainId) || seen.has(hash)) continue;
    seen.add(hash);
    out.push({ hash, chainId, label: LZ_LABELS[t.leg] || t.leg || 'transaction' });
  }
  return out;
}

// ---------- the agentic pilot (aiko-academy docs/agentic-demo, 2026-11-23) ----------
// The platform frames the map beside its agent column, on either of its two names. It may ask the map to follow a run its
// agent launched after a human Approve (agent:follow): the map then shows that run as if clicked, without posting anything,
// once the service says that very run is in flight. The map posts each step it shows to the platform (map:step), so the
// column holds one record whoever launched. Security T15 (docs/agentic-demo/security/THREATS.md).
export const PLATFORM_ORIGINS = ['https://app.shared-ledger.eu', 'https://app.aiko-academy.eu'];
const RUN_ID = /^RUN-\d{8}-\d{3,6}$/;
const FRAME_ID = /^GMRA-[A-Z]{4}-[A-Z]{4}-\d{4}\/\d{4}$/;
const OP_RE = /^[a-z0-9-]{2,24}(:[a-z0-9-]{2,24})?$/;

/** The platform that frames the map: the first ancestor origin when the browser gives it, else the referrer's origin; null
 *  unless it is one of the two platform names. */
export function platformOrigin(ancestors, referrer) {
  const first = ancestors && ancestors.length ? String(ancestors[0]) : null;
  if (first) return PLATFORM_ORIGINS.includes(first) ? first : null;
  try { const o = new URL(String(referrer || '')).origin; return PLATFORM_ORIGINS.includes(o) ? o : null; } catch { return null; }
}

/** The platform's follow, { op, runId, id? }, from the parent window on a platform origin and well formed; else null. */
export function followAsk(e, parent) {
  if (!e || !parent || e.source !== parent || !PLATFORM_ORIGINS.includes(e.origin)) return null;
  const d = e.data;
  if (!d || typeof d !== 'object' || d.type !== 'agent:follow') return null;
  if (d.host !== undefined && d.host !== 'pc') return null;
  if (typeof d.runId !== 'string' || !RUN_ID.test(d.runId) || typeof d.op !== 'string' || !OP_RE.test(d.op)) return null;
  if (d.id !== undefined && !(typeof d.id === 'string' && FRAME_ID.test(d.id))) return null;
  return { op: d.op, runId: d.runId, ...(d.id ? { id: d.id } : {}) };
}

/** The reducer actions that make a zone show a run it did not launch, or null unless the service runs that very run
 *  (GET /api/run, current.id). Click, posting (so the page never posts it), accepted, then the lines a fresh stream missed,
 *  keyed as the streamed lines are (run id, the line's own time, its text), so none is shown twice. */
export function followActions(zoneId, current, runId) {
  if (!zoneId || !current || current.id !== runId) return null;
  const ref = current.ref && current.ref.id ? { preValidationId: current.ref.id, id: current.ref.id } : {};
  const lines = (current.lines || []).map((l) => ({ type: 'event', event: { eventId: `${runId}|${l.at}|${l.text}`, eventType: 'DEMO_RUN', timestamp: l.at, data: { runId, ok: l.ok, text: l.text, ...ref } } }));
  return [{ type: 'click', zone: zoneId }, { type: 'posting' }, { type: 'accepted', runId }, ...lines];
}

const STEP_FIELDS = ['v', 'runId', 'sessionId', 'host', 'useCase', 'op', 'seq', 'at', 'kind', 'label', 'actor', 'check', 'outcome', 'chainId', 'ledger',
  'contract', 'fn', 'event', 'hash', 'block', 'explorerUrl', 'leg', 'balances', 'durationMs', 'ref'];
/** The message the map posts for one step event (step-event.js, version 1): its public fields, never its raw source. */
export function mapStepMessage(step) {
  if (!step || typeof step !== 'object' || step.v !== 1) return null;
  const s = {};
  for (const k of STEP_FIELDS) if (step[k] !== undefined) s[k] = step[k];
  return { type: 'map:step', step: s };
}

// The recorded runs (mock.js, recorded before 2026-11-23) carry the service's text only. The replay gives each line the
// fields the service writes since then ({step, outcome, label}), composed from the recorded values (the frame id, the LTV,
// the price), so the platform's column shows the same words live and replayed; the start line is the run-start event.
const SEP_RE = new RegExp('\\s*' + String.fromCharCode(0xb7) + '\\s*', 'g');
export function recordedFields(text, ref) {
  const t = String(text || '').replace(SEP_RE, ' | ');
  if (/\| started$/.test(t) || t === 'done') return null;
  const step = (/^(M\d+)\b/.exec(t) || [])[1] || 'note';
  const ltv = (/LTV (\d+(?:\.\d+)?) %/.exec(t) || [])[1];
  const price = (/price (?:signed|fell to) (\d+(?:\.\d+)?) (EUR|SGD|USD)/.exec(t) || []);
  if (/refused at evaluation/.test(t)) return { step, outcome: 'refused', label: 'Unidentified liquidator refused at evaluation' };
  if (step === 'M5') return { step, outcome: 'ok', label: ref && ref.id ? `Envelope ${ref.id}` : 'Transaction Envelope' };
  if (step === 'M6') { const n = (/(\d+) attestations (PASS|REJECT)/.exec(t) || []); return { step, outcome: /REJECT/.test(t) ? 'refused' : 'ok', label: n[1] ? `${n[1]} attestations ${n[2]}` : `Attestations ${/REJECT/.test(t) ? 'REJECT' : 'PASS'}` }; }
  if (/Enforcement, leg by leg/.test(t)) return { step, outcome: 'pending', label: 'Enforcement' };
  if (/\| OPEN \|/.test(t)) return { step, outcome: 'ok', label: ltv ? `Open, LTV ${ltv} %` : 'Open' };
  if (price[1]) return { step, outcome: 'ok', label: `Price ${price[1]} ${price[2]}${ltv ? `, LTV ${ltv} %` : ''}` };
  if (/identified liquidator \(Authorised FI\)/.test(t)) return { step, outcome: 'pending', label: 'Named liquidator' };
  if (/unidentified liquidator \|/.test(t)) return { step, outcome: 'pending', label: 'Unidentified liquidator' };
  if (/LIQUIDATED/.test(t)) return { step, outcome: 'ok', label: 'Liquidated' };
  if (/CLOSED/.test(t)) return { step, outcome: 'ok', label: 'Closed' };
  if (/re-evaluation at maturity/.test(t)) return { step, outcome: 'pending', label: 'Repurchase' };
  return { step, outcome: 'ok', label: 'Step' };
}
const RECORDED_TX = { 'lend leg': 'Lend leg', wrap: 'Wrap', 'collateral leg': 'Collateral leg', 'signed price': 'Signed price', 'cash leg': 'Cash leg', approval: 'Approval',
  'market-authorization': 'Market authorization', 'liquidation-cash leg': 'Liquidation', 'repayment leg': 'Repayment', 'collateral-return leg': 'Collateral return',
  'close-cash leg': 'Close cash leg', 'close-collateral leg': 'Close collateral leg', 'close-withdrawal leg': 'Close withdrawal leg' };
/** A recorded transaction's label, in the words of the service's run-tx (server/src/annonces.ts labelTx). */
export function recordedTxLabel(label) {
  const l = String(label || '').toLowerCase();
  if (RECORDED_TX[l]) return RECORDED_TX[l];
  const x = l.replace(/-/g, ' ');
  return x ? x.charAt(0).toUpperCase() + x.slice(1) : 'Transaction';
}

// The checks of a recorded run: the recordings keep the attestation's verdict, not each check's. An attestation PASS means
// every check its wrapper requires passed (wEURX: customer due diligence, sanctions screening, transaction threshold; wFUND:
// investor eligibility, counterparty due diligence, holder KYC attestation; regles.ts and the wrappers' requiredChecks), so the
// replay states those; a refusal states only the check its line names. Live runs carry run-check events of their own.
const CASH_CHECKS = [['customer-due-diligence', 'Customer due diligence'], ['sanctions-screening', 'Sanctions screening'], ['transaction-threshold', 'Transaction threshold']];
const COLL_CHECKS = [['investor-eligibility', 'Investor eligibility'], ['counterparty-due-diligence', 'Counterparty due diligence'], ['holder-kyc-attestation', 'Holder KYC attestation']];
const RECORDED_LEGS = {
  open: [['lend', CASH_CHECKS], ['collateral', COLL_CHECKS], ['cash', CASH_CHECKS]],
  liquidate: [['liquidation-cash', CASH_CHECKS], ['liquidation-collateral', COLL_CHECKS], ['repayment', CASH_CHECKS], ['collateral-return', COLL_CHECKS]],
  close: [['close-cash', CASH_CHECKS], ['close-collateral', COLL_CHECKS], ['close-withdrawal', CASH_CHECKS]],
};
export function recordedChecks(op, text) {
  const t = String(text || '');
  const phase = /^repo:open/.test(op) && /^M6\b.*attestations PASS/.test(t) ? 'open'
    : op === 'repo:liquidate' && /identified liquidator \(Authorised FI\)/.test(t) ? 'liquidate'
    : op === 'repo:close' && /re-evaluation at maturity/.test(t) ? 'close' : null;
  const out = [];
  if (phase) {
    for (const [leg, checks] of RECORDED_LEGS[phase]) {
      for (const [code, name] of checks) out.push({ type: 'run-check', detail: { leg, phase, attestation: `recorded-${leg}`, check: { code, name, outcome: 'PASS' } } });
      out.push({ type: 'run-proof', detail: { leg, phase, attestation: `recorded-${leg}`, outcome: 'PASS', checks: checks.length } });
    }
    return out;
  }
  const m = /refused at evaluation.*\(([^()]+?) FAIL\)/.exec(t);
  if (m) {
    const name = m[1].trim(), found = [...CASH_CHECKS, ...COLL_CHECKS].find(([, n]) => n === name);
    out.push({ type: 'run-check', detail: { leg: 'liquidation-cash', phase: 'liquidate', attestation: 'recorded-refusal', check: { code: found ? found[0] : name, name, outcome: 'FAIL' } } });
    out.push({ type: 'run-proof', detail: { leg: 'liquidation-cash', phase: 'liquidate', attestation: 'recorded-refusal', outcome: 'REJECT', checks: 1 } });
  }
  return out;
}
