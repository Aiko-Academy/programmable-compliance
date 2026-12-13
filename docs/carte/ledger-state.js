// The state of the ledger view (the 2D map in the agentic layout, aiko-academy docs/agentic-demo/design/DIRECTION.md
// section 5): from the five zones the reducer holds (open, price, anyone, liq, close), the receipts read into their
// transactions (status, transfers, proofs) and the holder book, what each chip, seal, pin and actor shows. Pure, no
// import: run.js in the browser, ledger-state.test.mjs under node --test. Nothing here reads a hash from a text.

const OPS = ['open', 'price', 'anyone', 'liq', 'close'];
const ZERO = '0x0000000000000000000000000000000000000000';
const LTV_RE = /LTV (\d+(?:\.\d+)?) %/;
const PRICE_RE = /price(?: signed| fell to)? (\d+(?:\.\d+)?) (EUR|SGD|USD)/i;
const PRICE_LABEL_RE = /^Price (\d+(?:\.\d+)?) (EUR|SGD|USD)/;
const ATT_RE = /(\d+) attestations PASS/;

/** The chip a transaction lands on: a wrap on the wrapper it minted (else the borrower's at the open, the liquidator's at
 *  the liquidation), a signed price on the oracle, the opening legs on their wrapper, every gate call on the market. */
export function chipOf(label, op, transfers, wrappers) {
  const l = String(label || '').toLowerCase();
  if (/\bwrap\b/.test(l) && !/unwrap/.test(l)) {
    const mint = (transfers || []).find((t) => t.from === ZERO && wrappers && wrappers[t.token]);
    if (mint) return wrappers[mint.token];
    if (/wfund|\bfund/.test(l)) return 'wcoll';
    if (/weurx|\beurx/.test(l)) return 'wcash';
    return op === 'open' ? 'wcoll' : 'wcash';
  }
  if (/price/.test(l)) return 'oracle';
  if (/^(lend|cash)( leg)?$/.test(l)) return 'wcash';
  if (/^collateral( leg)?$/.test(l)) return 'wcoll';
  return 'mkt';
}

const pinOf = (z) => {
  if (!z || z.state === 'idle') return 'idle';
  if (z.state === 'waiting' || z.state === 'running') return 'running';
  if (z.state === 'refused' || ((z.state === 'done') && (z.lines || []).some((x) => /refused at evaluation/.test(x.text || '') || x.outcome === 'refused'))) return 'refused';
  return z.state === 'failed' ? 'failed' : 'done';
};
const lastMatch = (lines, re, field) => {
  let v = null;
  for (const x of lines || []) { const m = re.exec(String((field && x[field]) || x.label || x.text || '')); if (m) v = m[1]; }
  return v;
};

/**
 * Any case's ledger view (2026-11-23: the pilot 2D, then 1A, 1B, 2A to 2C and the corridor), driven by its spec (the
 * scene's ledger): { ops: the pins' zone keys, route(tx, op, wrappers): the chip a transaction lands on, wrapperOf:
 * symbol -> chip (the seals a proof lights), exclusive: [[a, b]] endings that exclude each other, refusalOp: the zone
 * whose refusal the Evaluation view tells, attestationsOn: { re, n } a line that counts n attestations, market: { open[], price[], liq, close } when the case holds a position, attestationsFrom: the zones whose lines count
 * the attestations }.
 * Input { ops: zone key -> reducer zone, book: holder rows, line: the LLTV in %, focus: the zone key in focus,
 * evaluation: { refused, failed[] } read in the records } gives { chips, seals, pins, market, ltv, price, refused, moves,
 * fresh, lit, touched, evaluation }.
 */
export function ledgerStateOf(spec, input) {
  const o = input || {}, Z = o.ops || {}, book = o.book || [], OPK = spec.ops;
  const wrappers = {};
  for (const r of book) { const c = (spec.wrapperOf || {})[r.symbol]; if (c) wrappers[String(r.token).toLowerCase()] = c; }
  const pins = {};
  for (const k of OPK) pins[k] = pinOf(Z[k]);
  for (const [a, b] of spec.exclusive || []) {
    if (['done', 'running'].includes(pins[a]) && pins[b] === 'idle') pins[b] = 'off';
    if (['done', 'running'].includes(pins[b]) && pins[a] === 'idle') pins[a] = 'off';
  }

  const chips = {}, seals = {};
  for (const k of Object.keys(spec.chips || {})) chips[k] = { lit: false, last: null, count: 0 };
  for (const c of Object.values(spec.wrapperOf || {})) seals[c] = false;
  const seen = new Set();
  const moving = [];
  let fresh = null;
  for (const k of OPK) {
    const z = Z[k];
    if (!z || z.state === 'idle') continue;
    for (const t of z.txs || []) {
      const h = String(t.hash || '').toLowerCase();
      if (!h || seen.has(h)) continue;
      seen.add(h);
      const c = spec.route(t, k, wrappers);
      if (!chips[c]) chips[c] = { lit: false, last: null, count: 0 };
      chips[c] = { lit: true, last: { hash: h, url: t.url || null, label: t.label }, count: chips[c].count + 1, ...(t.status === 'failed' ? { refused: true } : {}) };
      for (const p of t.proofs || []) { const w = wrappers[String(p.target).toLowerCase()]; if (w && t.status !== 'failed') seals[w] = true; }
      if (t.status !== 'failed' && Array.isArray(t.transfers)) moving.push({ op: k, transfers: t.transfers });
      if (k === o.focus) fresh = c;
    }
  }

  // a position the case holds (the repo): the LTV and the price the service's own lines state, the last one standing
  const M = spec.market;
  let market = null, ltv = null, price = null;
  if (M) {
    const ltvLines = [], priceLines = [];
    for (const k of [...M.open, ...M.price, M.liq, M.close]) {
      const z = Z[k];
      if (!z || z.state === 'idle') continue;
      ltvLines.push(...(z.lines || []));
      if (M.open.includes(k) || M.price.includes(k)) priceLines.push(...(z.lines || []));
    }
    const l = lastMatch(ltvLines, LTV_RE);
    for (const x of priceLines) { const m = PRICE_LABEL_RE.exec(String(x.label || '')) || PRICE_RE.exec(String(x.text || '')); if (m) price = `${m[1]} ${m[2].toUpperCase()}`; }
    market = pins[M.close] === 'done' ? 'closed' : pins[M.liq] === 'done' ? 'liquidated'
      : M.open.some((k) => pins[k] === 'done') || M.price.some((k) => ['done', 'running'].includes(pins[k])) ? 'open' : 'none';
    ltv = market === 'open' && l !== null ? Number(l) : null;
  }

  // the net change of each holder of the book, in the book's order, from every Transfer log of the landed transactions
  const moves = {}, lit = {}, touched = {};
  for (const r of book) {
    const a = String(r.address).toLowerCase(), tok = String(r.token).toLowerCase();
    let d = 0n, focusMoved = false;
    for (const m of moving) for (const x of m.transfers) {
      if (x.token !== tok) continue;
      if (x.to === a) { d += BigInt(x.value); touched[r.holder] = true; if (m.op === o.focus) focusMoved = true; }
      if (x.from === a) { d -= BigInt(x.value); touched[r.holder] = true; if (m.op === o.focus) focusMoved = true; }
    }
    if (focusMoved) lit[r.holder] = true;
    if (d !== 0n) (moves[r.holder] = moves[r.holder] || []).push({ symbol: r.symbol, raw: d.toString(), decimals: r.decimals });
  }

  const ev = o.evaluation || {}, R = spec.refusalOp;
  // the checks a refusal names, when the records were not read (a recorded run): the service's line says « (X FAIL) »
  const named = [];
  for (const x of (R && Z[R] && Z[R].lines) || []) { const m = /\(([^()]+?) FAIL\)/.exec(String(x.text || '')); if (m) named.push(...m[1].split(/, | and /).map((n) => n.replace(/ FAIL$/, '').trim()).filter(Boolean)); }
  let att = null;
  for (const k of spec.attestationsFrom || OPK) { const v = lastMatch((Z[k] && Z[k].state !== 'idle' && Z[k].lines) || [], ATT_RE); if (v !== null) att = v; }
  // a case whose service names its attestations in words (the corridor: « accept the attestations, one per party »)
  const AO = spec.attestationsOn;
  if (att === null && AO) for (const k of spec.attestationsFrom || OPK) if (Z[k] && Z[k].state !== 'idle' && (Z[k].lines || []).some((x) => AO.re.test(String(x.text || x.label || '')))) att = String(AO.n);
  return {
    chips, seals, pins, market: market || 'none', ltv, line: o.line || null, price,
    refused: !!R && pins[R] === 'refused', moves, fresh, lit, touched,
    evaluation: { refused: (!!R && pins[R] === 'refused') || !!ev.refused, failed: Array.isArray(ev.failed) && ev.failed.length ? ev.failed : named, attestations: att === null ? null : Number(att) },
  };
}

/** The pilot, 2D: its five pins, its four chips, its market (the spec its scene states, kept here for its tests). */
export const SPEC_2D = {
  ops: OPS, route: (t, op, wrappers) => chipOf(t.label, op, t.transfers, wrappers), wrapperOf: { wFUND: 'wcoll', wEURX: 'wcash' },
  chips: { wcoll: 1, mkt: 1, wcash: 1, oracle: 1 }, exclusive: [['liq', 'close']], refusalOp: 'anyone',
  market: { open: ['open'], price: ['price'], liq: 'liq', close: 'close' }, attestationsFrom: ['open'],
};
/** The 2D state, as the pilot's tests and run.js read it. */
export function ledgerState(input) { return ledgerStateOf(SPEC_2D, input); }

/** The step under way, for the motion of the drawing (ledger-views.js st.flow, NEXT-maps-review-2 step B): the zone the
 *  reducer runs (key), the chip its latest transaction landed on and the holders it moved, read from the same state as
 *  the drawing; wait while none of its transactions landed (the node evaluates). Null when that zone is not this case's
 *  or does not run. */
export function flowOf(spec, input, key) {
  const z = key && spec.ops.includes(key) ? ((input || {}).ops || {})[key] : null;
  if (!z || !['waiting', 'running'].includes(z.state)) return null;
  const s = ledgerStateOf(spec, { ...input, focus: key });
  return { op: key, chip: s.fresh, actors: s.lit, wait: !s.fresh, refusal: key === spec.refusalOp };
}
