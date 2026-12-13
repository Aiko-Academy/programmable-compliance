// What a PC map shows of a run (ledger-views.js draws through views-bridge.js, run.js wires; owner 2026-11-12, the ledger view's grammar
// since 2026-11-13). Pure, no
// DOM; witness run.test.mjs. A run's lines are the service's (server/src/scenarios.ts: « M2 · », « M3 · », « M4 · » for the
// fund transfer, M5 to M9 for the repo), its transactions come from its record (GET /api/transfer/<id>, /api/stablecoin/<id>:
// the legs, each with its hash, its ledger and its phase), each receipt read on its ledger with its proof verifications
// (reducer.js proofsOf, rejectionOf).

// the storyboard's step each of the service's screens belongs to
export const STEP_OF_SCREEN = { M2: 'construct', M3: 'evaluate', M4: 'enforce', M5: 'construct', M6: 'evaluate', M7: 'enforce', M8: 'enforce', M9: 'enforce' };

/** The step a run shows: the screen of its last line that names one, else the step its zone stands on. */
export function stepOfRun(zoneDef, zone) {
  const lines = (zone && zone.lines) || [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^(M\d+)\b/.exec(String(lines[i].text || ''));
    if (m && STEP_OF_SCREEN[m[1]]) return STEP_OF_SCREEN[m[1]];
  }
  return (zoneDef && zoneDef.step) || 'construct';
}

// the node's check codes, as the storyboard names the checks (CFM01 is the capital flow management check)
export const CHECK_NAMES = { PC01: 'customer due diligence', SAN01: 'sanctions screening', SAN02: 'sanctions screening', CFM01: 'capital flow management', TR01: 'Travel Rule' };

/** A refusal at evaluation, from the run's lines (« M3 · REFUSED · ... »): the checks that failed, named, else « the
 *  attestation is REJECT »; null when no line refused. */
export function refusalOf(lines) {
  for (const l of lines || []) {
    const t = String(l.text || '');
    if (!/\bREFUSED\b|refused at evaluation/.test(t)) continue;
    const failed = [...new Set([...t.matchAll(/\b([A-Z]{2,4}\d{2}|[A-Za-z][A-Za-z -]+?) FAIL\b/g)].map((m) => CHECK_NAMES[m[1]] || m[1].trim().toLowerCase()))];
    if (!failed.length && /verifier signs no attestation|revoked|vLEI/i.test(t)) return 'the officer\u2019s vLEI credential is revoked: no attestation';
    return failed.length ? `${failed.join(', ')} failed` : 'the attestation is REJECT';
  }
  return null;
}

/** The outcome a story shows for a run: a refusal at evaluation counts only when no later line closes, liquidates or
 *  settles (a whole-flow card that tries « anyone » first, then the named liquidator, ends liquidated). */
export function storyRefusal(lines) {
  const ls = lines || [];
  const at = ls.findIndex((l) => /\bREFUSED\b|refused at evaluation/.test(String(l.text || '')));
  if (at < 0) return null;
  if (ls.slice(at + 1).some((l) => /\b(LIQUIDATED|CLOSED|settled)\b/.test(String(l.text || '')))) return null;
  return refusalOf(ls);
}

/** A hand-over to a compliance officer (« M3 · FURTHER HANDLING »): true when a line says so. */
export const furtherHandling = (lines) => (lines || []).some((l) => /\bFURTHER HANDLING\b/.test(String(l.text || '')));

// a leg of a transfer or stablecoin record, named on the map by what it did
const LEG_LABEL = { 'bridge-eur': 'EUR bridge deposit', 'bridge-sgd': 'SGD bridge deposit', legs: 'settlement', 'unwrap-sgd': 'unwrap SGD', leg1: 'leg 1', leg2: 'leg 2' };
/** The transactions of a payment record, in its order: { hash, chainId, label }. */
export function legTxs(record) {
  const out = [];
  for (const l of (record && record.legs) || []) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(l.tx || ''))) continue;
    let label = LEG_LABEL[l.phase] || l.phase || 'transaction';
    if (l.phase === 'wrap') label = /EURX/.test(l.name || '') ? 'wrap EURX' : /SGDX/.test(l.name || '') ? 'wrap SGDX' : 'wrap';
    out.push({ hash: String(l.tx).toLowerCase(), chainId: Number(l.chainId) || 560048, label });
  }
  return out;
}

// ---------- the ledger view's grammar (owner, 2026-11-13: the PC maps drawn as the ledger view's settlement views, render 9's words) ----------

/** The film's five beats of the evaluation (render 9, paragraph 8): the band of the Evaluation view lights them. */
export const BEATS = ['env', 'idm', 'pm', 'cre', 'att'];
export const BEAT_WORDS = {
  env: 'Transaction Envelope: minimal details of the parties',
  idm: 'Identity Management enriches the envelope',
  pm: 'The Policy Manager selects the policy',
  cre: 'The Compliance Rules Engine evaluates',
  att: 'A single Compliance Attestation is returned',
};
const ON_CHAIN = /\bM[4789]\b|sent under|\blocked\b|delivered|\bsettled\b|\bleg\b|\bwrapped\b|\bLIQUIDATED\b|\bCLOSED\b|refused on chain|\breverts\b|unwraps/i;
const ATTEST = /Compliance Attestation|\bACCEPT\b|attestation signed/i;
const RULES = /\bM3\b|\bM6\b|due diligence|threshold|Travel Rule|eligib|non-membership|sanctions proof|listed party/i;
const IDENT = /vLEI|credential|\bLEI\b|identity/i;
const ENVELOPE = /\bM2\b|\bM5\b|started|envelope/i;

/** A map may name its own beats (PC-pc prompt 19, G1 of 2026-11-14: the corridor speaks the V9c film, four beats, no
 *  rules engine): variant.beats (ids in order), beatAt (the beat each kind of line reaches: envelope, identity, rules,
 *  attest), beatWords, beatDone (the band's line once on chain). Without them, render 9's five beats. */
const BEAT_AT = { envelope: 'env', identity: 'idm', rules: 'cre', attest: 'att' };
const beatsOf = (variant) => (variant && variant.beats) || BEATS;
const beatAtOf = (variant) => (variant && variant.beatAt) || BEAT_AT;

/** A refusal at evaluation (nothing reached a Policy Wrapper): the beat that refused, identity for a credential, else the
 *  rules engine (the map's own rules beat), and why; null when the run was not refused there (a later line that
 *  liquidates or closes wins). */
export function evaluationRefusal(lines, variant) {
  const why = storyRefusal(lines);
  if (!why) return null;
  const at = beatAtOf(variant);
  return { at: /vLEI|credential|identif|KYC|LEI/i.test(why) ? at.identity : at.rules, why };
}

/** How far a run went: the index of the beat of the evaluation it reached (0 to 4 with render 9's five beats), the number
 *  of beats past it (on chain), -1 nothing yet. A line counts by what it names; the beats only go forward. */
export function beatOf(zone, variant) {
  const beats = beatsOf(variant), at = beatAtOf(variant), idx = (kind) => beats.indexOf(at[kind]);
  let b = -1;
  for (const l of (zone && zone.lines) || []) {
    const t = String(l.text || '');
    if (/\bREFUSED\b|refused at evaluation/.test(t)) b = Math.max(b, idx('rules'));
    else if (ON_CHAIN.test(t)) b = Math.max(b, beats.length);
    else if (ATTEST.test(t)) b = Math.max(b, idx('attest'));
    else if (RULES.test(t)) b = Math.max(b, idx('rules'));
    else if (IDENT.test(t)) b = Math.max(b, idx('identity'));
    else if (ENVELOPE.test(t)) b = Math.max(b, idx('envelope'));
  }
  return b;
}

/** The view a run shows: Enforcement once it is on chain, else Evaluation; an idle zone its own view. */
export function viewOfRun(zoneDef, zone, variant) {
  if (!zone || !zone.lines || !zone.lines.length) return (zoneDef && zoneDef.step) === 'enforce' ? 'enforce' : 'evaluate';
  if (evaluationRefusal(zone.lines, variant)) return 'evaluate';
  return beatOf(zone, variant) >= beatsOf(variant).length || (zone.txs || []).length ? 'enforce' : 'evaluate';
}

/** What the ledger view's views show of the run in focus (ledger-views.js light): the nodes, the arrows of the phase, the chips a
 *  transaction landed on with the proofs it carries, the band's beats, and the path left grey past a refusal. symbolOf maps
 *  a token address (lower case) to its symbol, from the holder book. */
export function viewLight(variant, zoneDef, zone, opts = {}) {
  const L = { actors: {}, arrows: {}, chips: {}, notes: {}, seals: {}, step: { label: '', num: '', done: [], at: null, refused: false } };
  if (!zone || zone.state === 'idle') return L;
  const running = zone.state === 'running' || zone.state === 'waiting';
  // a zone may name its own arrows (the liquidator's attempt lights only the liquidator's), else its variant's
  const flow = (zoneDef && zoneDef.flow) || variant.flow || {};
  const nodes = ((variant.pre && variant.pre.actors) || []).filter((a) => a.kind === 'node' && a.part !== false).map((a) => a.id);
  const refusedEval = evaluationRefusal(zone.lines, variant);
  const beat = beatOf(zone, variant);
  const BEATS_ = beatsOf(variant), N = BEATS_.length, WORDS = (variant && variant.beatWords) || BEAT_WORDS;
  const DONE = (variant && variant.beatDone) || 'Compliance Attestation returned: the Policy Wrapper enforces it';
  // the band: the beats passed, the one reached, red on a refusal
  if (refusedEval) {
    const k = BEATS_.indexOf(refusedEval.at);
    L.step = { label: `Refused at evaluation: ${refusedEval.why}`, num: `${k + 1} of ${N}`, done: BEATS_.slice(0, k), at: refusedEval.at, refused: true };
  } else if (beat >= N || (!running && beat >= 0)) {
    L.step = { label: beat >= N ? DONE : WORDS[BEATS_[beat]], num: `${N} of ${N}`, done: beat >= N ? BEATS_.slice() : BEATS_.slice(0, beat + 1), at: null, refused: false };
  } else if (beat >= 0) {
    L.step = { label: WORDS[BEATS_[beat]], num: `${beat + 1} of ${N}`, done: BEATS_.slice(0, beat), at: BEATS_[beat], refused: false };
  }
  for (const n of nodes) L.actors[n] = running && beat < N && !refusedEval ? 'running' : 'done';
  // the arrows: those of the evaluation while it runs, then lit; the enforcement's as the transactions land
  for (const a of flow.evaluate || []) L.arrows[a] = running && beat < N && !refusedEval ? 'flow' : true;
  if (refusedEval) {
    // nothing reached a Policy Wrapper: no attestation back, nothing on chain
    for (const a of (flow.noAttestation || ['att'])) L.arrows[a] = false;
    // a whole flow refused at a later step keeps lit the legs that settled before it
    for (const a of flow.enforce || []) L.arrows[a] = (zone.txs || []).length ? true : false;
  } else if (beat >= N) {
    for (const a of flow.enforce || []) L.arrows[a] = running ? 'flow' : true;
  }
  // the transactions, on their chips; each wrapper's proof verification read in its receipt (PolicyRunComplete)
  const rank = { running: 1, done: 2, refused: 3 };
  const put = (k, v) => { if (!L.chips[k] || rank[v] > rank[L.chips[k]]) L.chips[k] = v; };
  const proofs = {};
  const grey = { chips: new Set(), arrows: new Set() };
  for (const t of zone.txs || []) {
    const slot = variant.chipOf ? variant.chipOf(t) : null;
    if (!slot) continue;
    const st = t.status === 'success' ? 'done' : t.status === 'failed' ? 'refused' : 'running';
    for (const c of (variant.chipsOf || {})[slot] || [slot]) put(c, st);
    for (const p of t.proofs || []) {
      const sym = opts.symbolOf ? opts.symbolOf(p.target) : null;
      const chip = sym && (variant.wrapperOf || {})[sym];
      const seal = sym && (variant.sealOf || {})[sym];
      if (chip) proofs[chip] = (proofs[chip] || 0) + 1;
      if (seal) L.seals[seal] = 'ok';
    }
    if (t.status === 'failed' || t.rejection) {
      const past = (variant.past || {})[slot] || {};
      for (const c of past.chips || []) grey.chips.add(c);
      for (const a of past.arrows || []) grey.arrows.add(a);
      const first = ((variant.chipsOf || {})[slot] || [slot])[0];
      // on the chip, the reason without its contract's name, short; the card under the map keeps it whole
      const why = t.rejection ? String(t.rejection.reason).replace(/^\w+(Policy|Wrapper)\w*:\s*/, '') : 'the transaction reverted';
      L.notes[first] = `refused: ${why.length > 50 ? `${why.slice(0, 49)}\u2026` : why}`;
      for (const seal of (variant.sealsOf || {})[slot] || []) if (!L.seals[seal]) L.seals[seal] = 'ko';
    }
  }
  for (const [chip, n] of Object.entries(proofs)) if (!L.notes[chip]) L.notes[chip] = n > 1 ? `${n} proof verifications on chain` : 'proof verified on chain';
  // past a refusal nothing moves: the rest of the path stays grey
  for (const c of grey.chips) delete L.chips[c];
  for (const a of grey.arrows) L.arrows[a] = false;
  return L;
}
