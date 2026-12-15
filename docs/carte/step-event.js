// One step event for the maps and the agent trace (aiko-academy docs/agentic-demo/specs/STEP-EVENT.md, version 1), from
// what a host writes. One file, no dependency, no import: it runs in the map (browser) and in the the host api-server (node),
// copied byte for byte (as ledger-views.js is between PC-pc and settlement-node). Pure: no fetch, no clock, no DOM; the caller
// feeds the host's events, the receipts it read and the holder book, and receives StepEvents in seq order.
//
// Rules (STEP-EVENT.md section 1): a label is built from fields and never carries a middle dot or an em dash; a hash is
// read from a named field only, never from a line's text; one verification per PolicyRunComplete in a receipt; balance
// changes come from the receipts' Transfer logs, in the book's order. PC today; the settlement and ECMS adapters join
// when their hosts carry the fields (E-MAN-1, section 3.2 and 3.4).

export const VERSION = 1;

export const LEDGERS = {
  560048: 'International ledger',
  6565: 'Shared ledger testnet',
  65650: 'Shared ledger staging',
  7020: 'SGD testnet',
  11155111: 'EUR jurisdictional ledger',
  421614: 'SGD jurisdictional ledger',
};
// partner surfaces link 6565 to the shared ledger's own explorer; 65650 has none (G-ALL-5)
export const EXPLORERS = {
  560048: 'https://hoodi.etherscan.io/tx/',
  6565: 'https://explorer.shared-ledger.eu/tx/',
  7020: 'https://explorer.sgd.cbdc-testnet.com/tx/',
  11155111: 'https://sepolia.etherscan.io/tx/',
  421614: 'https://sepolia.arbiscan.io/tx/',
};
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const PROOF_TOPICS = {
  '0x1fa5c054b35745204afab7704f4bed7cfd29a81e4558d4828d2a1a5f38da9fc9': 'engine',
  '0xf7e5fc5a26af7f5acea9ed7950bc8260be3f09ae0b5714875852ce68a5a697fd': 'manager',
};
const HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const FORBIDDEN_RE = new RegExp('[' + String.fromCharCode(0xb7) + String.fromCharCode(0x2014) + ']', 'g');
const CHECK_OUTCOME = { PASS: 'ok', FAIL: 'refused', FURTHER_HANDLING: 'observed' };
const LINE_KIND = { M2: 'instruction', M5: 'instruction', M3: 'proof' };
const STEP_WORDS = { M2: 'Transaction Envelope', M3: 'Compliance Attestation', M4: 'Enforcement', M5: 'Transaction Envelope', M6: 'Compliance Attestations', M7: 'Enforcement', M8: 'Re-evaluation', M9: 'Liquidation' };

export function isHash(h) { return typeof h === 'string' && HASH_RE.test(h); }
export function explorerUrl(chainId, hash) {
  if (!isHash(hash)) return undefined;
  const base = EXPLORERS[Number(chainId)];
  return base ? base + hash.toLowerCase() : undefined;
}
/** A label made safe: no middle dot, no em dash, single spaces, at most 120 characters. */
export function clean(s) {
  return String(s == null ? '' : s).replace(FORBIDDEN_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}
/** A leg code in words: 'liquidation-cash' gives 'liquidation cash leg'. */
export function legWords(leg) { return clean(String(leg || '').replace(/-/g, ' ')) + ' leg'; }

/** An integer amount in token units, as the screens write it: two decimals, four under one, rounded half up, signed. */
export function formatAmount(raw, decimals) {
  let v = BigInt(raw);
  const neg = v < 0n; if (neg) v = -v;
  const unit = 10n ** BigInt(decimals);
  const places = v < unit ? 4 : 2;
  const scale = 10n ** BigInt(places);
  const n = (v * scale * 2n + unit) / (unit * 2n); // half up
  const whole = n / scale, frac = String(n % scale).padStart(places, '0');
  return (neg ? '-' : '') + whole.toString() + '.' + frac;
}
const signed = (raw, decimals) => { const s = formatAmount(raw, decimals); return s.startsWith('-') ? s : '+' + s; };
const word = (t) => '0x' + String(t).slice(-40).toLowerCase();

/** The proof verifications a receipt carries: one per PolicyRunComplete, with the wrapper it served (the target). */
export function proofsOf(logs) {
  const out = [];
  for (const l of logs || []) {
    const fam = l && Array.isArray(l.topics) && l.topics.length === 4 && PROOF_TOPICS[String(l.topics[0]).toLowerCase()];
    if (fam) out.push({ family: fam, engine: String(l.address).toLowerCase(), sender: word(l.topics[1]), target: word(l.topics[2]) });
  }
  return out;
}
/** The ERC-20 movements of a receipt: { token, from, to, value } per Transfer log, lower case. */
export function transfersOf(logs) {
  const out = [];
  for (const l of logs || []) {
    if (!l || !Array.isArray(l.topics) || l.topics.length !== 3 || String(l.topics[0]).toLowerCase() !== TRANSFER_TOPIC) continue;
    let value; try { value = BigInt(l.data).toString(); } catch { continue; }
    out.push({ token: String(l.address).toLowerCase(), from: word(l.topics[1]), to: word(l.topics[2]), value });
  }
  return out;
}

/**
 * The PC adapter. `useCase` names the case ('pc.repo.2d'); `symbols` maps token or wrapper addresses to symbols (for
 * the verification labels); `sessionId` marks a run the agent launched; `runId` binds the adapter to one run (the agent's
 * trace), else it takes every run of the stream (the map). Returns { event, receipt, balances }, each giving StepEvent[].
 */
export function pcAdapter(opts) {
  const o = opts || {};
  const symbols = {};
  for (const [k, v] of Object.entries(o.symbols || {})) symbols[String(k).toLowerCase()] = v;
  const runs = new Map(); // runId -> { op, ref, txs: Map(hash -> label) }
  let seq = 0;
  const runOf = (id, op) => { if (!runs.has(id)) runs.set(id, { op: op || '', ref: {}, txs: new Map(), ended: false }); const r = runs.get(id); if (op && !r.op) r.op = op; return r; };
  const make = (runId, at, kind, label, fields, raw) => ({
    v: VERSION, runId, ...(o.sessionId ? { sessionId: o.sessionId } : {}), host: 'pc', useCase: o.useCase || 'pc', op: runs.get(runId) ? runs.get(runId).op : '',
    seq: ++seq, at: at || new Date(0).toISOString(), kind, label: clean(label), ...fields, source: { type: raw && raw.type ? raw.type : 'pc', raw },
  });
  const mine = (runId) => typeof runId === 'string' && runId && (!o.runId || o.runId === runId);

  function event(e) {
    if (!e || typeof e !== 'object') return [];
    const d = e.detail || {};
    if (!mine(d.runId)) return [];
    const run = runOf(d.runId, d.scenario);
    if (d.id) run.ref.repoId = String(d.id);
    if (d.uetr) run.ref.uetr = String(d.uetr);
    const ref = Object.keys(run.ref).length ? { ref: { ...run.ref } } : {};
    switch (e.type) {
      case 'run-start':
        return o.sessionId ? [make(d.runId, e.at, 'agent', `Run ${run.op} launched`, { outcome: 'ok', ...ref }, e)] : [];
      case 'run': {
        const step = typeof d.step === 'string' ? d.step : (/^(M\d+)\b/.exec(String(d.text || '')) || [])[1] || 'note';
        const outcome = ['ok', 'failed', 'refused', 'pending', 'observed'].includes(d.outcome) ? d.outcome : d.ok === true ? 'ok' : d.ok === false ? 'failed' : 'pending';
        const label = typeof d.label === 'string' && d.label ? d.label : STEP_WORDS[step] || 'Step';
        if (step === 'M6') return []; // the attestations come as run-proof events, one per leg
        if (step === 'error') { run.ended = true; return [make(d.runId, e.at, 'end', label, { outcome: 'failed', ...ref }, e)]; }
        const kind = outcome === 'refused' ? 'refusal' : outcome === 'pending' ? 'instruction' : LINE_KIND[step] || 'end';
        return [make(d.runId, e.at, kind, label, { outcome, ...ref }, e)];
      }
      case 'run-check': {
        const c = d.check || {};
        const name = clean(c.name || c.code || 'Check'), verdict = ['PASS', 'FAIL', 'FURTHER_HANDLING'].includes(c.outcome) ? c.outcome : 'FAIL';
        return [make(d.runId, e.at, 'check', `${name} ${verdict}`, {
          outcome: CHECK_OUTCOME[verdict], leg: d.leg, check: { code: String(c.code || ''), name, outcome: verdict, ...(c.evidence ? { evidence: String(c.evidence) } : {}), ...(c.trustedIssuer ? { trustedIssuer: String(c.trustedIssuer) } : {}) }, ...ref,
        }, e)];
      }
      case 'run-proof': {
        const verdict = ['PASS', 'REJECT', 'FURTHER_HANDLING'].includes(d.outcome) ? d.outcome : 'REJECT';
        const out = [make(d.runId, e.at, 'proof', `Attestation ${verdict === 'FURTHER_HANDLING' ? 'further handling' : verdict}, ${legWords(d.leg)}`, { outcome: verdict === 'PASS' ? 'ok' : verdict === 'REJECT' ? 'refused' : 'observed', leg: d.leg, ...ref }, e)];
        if (verdict === 'FURTHER_HANDLING') out.push(make(d.runId, e.at, 'handover', 'Further handling: compliance officer', { outcome: 'pending', leg: d.leg, ...ref }, e));
        return out;
      }
      case 'run-tx': {
        if (!isHash(d.hash)) return [];
        const hash = d.hash.toLowerCase();
        if (run.txs.has(hash)) return [];
        const chainId = Number(d.chainId);
        const label = clean(d.label) || (d.leg ? legWords(d.leg) : 'Transaction');
        run.txs.set(hash, label);
        return [make(d.runId, e.at, 'tx', label, {
          outcome: 'ok', chainId, ...(LEDGERS[chainId] ? { ledger: LEDGERS[chainId] } : {}), hash,
          ...(Number.isInteger(d.block) ? { block: d.block } : {}), ...(explorerUrl(chainId, hash) ? { explorerUrl: explorerUrl(chainId, hash) } : {}),
          ...(d.leg ? { leg: String(d.leg) } : {}), ...(d.fn ? { fn: String(d.fn) } : {}), ...(d.contract ? { contract: String(d.contract) } : {}), ...ref,
        }, e)];
      }
      case 'run-done':
        if (d.ok === false && !run.ended) { run.ended = true; return [make(d.runId, e.at, 'end', 'Run stopped', { outcome: 'failed', ...ref }, e)]; }
        run.ended = true;
        return [];
      default:
        return []; // repo-* events repeat what the run lines and run-proof already say, joined by UETR only
    }
  }

  /** The verifications of one receipt of the run (fields hash, blockNumber or block, status, logs). */
  function receipt(runId, r) {
    if (!mine(runId) || !r || !isHash(r.hash || r.transactionHash)) return [];
    const hash = String(r.hash || r.transactionHash).toLowerCase();
    const run = runOf(runId);
    const chainId = Number(r.chainId || 0) || undefined;
    const block = r.blockNumber !== undefined ? Number(r.blockNumber) : r.block !== undefined ? Number(r.block) : undefined;
    const base = { hash, ...(chainId ? { chainId, ledger: LEDGERS[chainId], ...(explorerUrl(chainId, hash) ? { explorerUrl: explorerUrl(chainId, hash) } : {}) } : {}), ...(Number.isInteger(block) ? { block } : {}) };
    const at = r.time || r.at;
    if (r.status === '0x0' || r.status === 0 || r.status === 'failed') return [make(runId, at, 'refusal', `${run.txs.get(hash) || 'Transaction'} reverted`, { outcome: 'failed', ...base }, { type: 'receipt', hash })];
    return proofsOf(r.logs).map((p) => make(runId, at, 'verification', `${symbols[p.target] || 'Policy Wrapper'} verified`, { outcome: 'ok', contract: symbols[p.target] || p.target, ...base }, { type: 'receipt', hash, target: p.target }));
  }

  /**
   * One balance event per book row the run's receipts moved, in the book's order. `rows` are the holder book's rows
   * ({ holder, role, address, symbol, token, decimals, raw? }); `receipts` the run's receipts with their logs; `after`
   * the book read after the run, optional (before = after minus the change; check when both were read).
   */
  function balances(runId, rows, receipts, after) {
    if (!mine(runId)) return [];
    const seen = new Set();
    const moves = [];
    for (const r of receipts || []) {
      const h = String((r && (r.hash || r.transactionHash)) || '').toLowerCase();
      if (!isHash(h) || seen.has(h) || r.status === '0x0' || r.status === 'failed') continue;
      seen.add(h); moves.push(...transfersOf(r.logs));
    }
    const afterBy = new Map(((after && after.rows) || []).map((x) => [`${x.holder}|${x.symbol}`, x]));
    const out = [];
    for (const row of rows || []) {
      const a = String(row.address).toLowerCase(), t = String(row.token).toLowerCase();
      let d = 0n;
      for (const m of moves) { if (m.token !== t) continue; if (m.to === a) d += BigInt(m.value); if (m.from === a) d -= BigInt(m.value); }
      if (d === 0n || !Number.isInteger(row.decimals)) continue;
      const x = afterBy.get(`${row.holder}|${row.symbol}`);
      const aft = x && x.raw != null ? BigInt(x.raw) : null;
      const change = { holder: row.holder, role: row.role, symbol: row.symbol, token: row.token, decimals: row.decimals, change: d.toString(),
        ...(aft !== null ? { before: (aft - d).toString(), after: aft.toString() } : {}) };
      out.push(make(runId, undefined, 'balance', `${row.role} ${signed(d.toString(), row.decimals)} ${row.symbol}`, { outcome: 'ok', balances: [change] }, { type: 'book', holder: row.holder, symbol: row.symbol }));
    }
    return out;
  }

  return { event, receipt, balances };
}

// ---------- the settlement network (STEP-EVENT.md section 3.2), added 2026-11-23 ----------
// The node writes one DEMO_RUN line per fact of a run, each with named fields since settlement-node 38ebc2d3
// (server/src/lib/demo-run-fields.ts): { runId, op, ok, text, seq, step, outcome, label, hash?, chainId?, contract?, fn?,
// leg?, checks? }. The stream may deliver a run's lines out of order: they are released in seq order (E-MAN-4), a gap
// holds the lines after it until it fills or the caller flushes. A hash comes from the `hash` field only, never from text.
const PC_KIND = { initiate: 'instruction', prevalidation: 'instruction', settle: 'instruction', rfi: 'handover' };
const PC_OUTCOMES = ['ok', 'pending', 'failed', 'refused', 'observed'];
const PC_CHECK = { PASS: 'ok', FAIL: 'refused', PENDING: 'pending' };

/**
 * The the settlement network adapter. `useCase` names the case ('settlement.uc3'); `symbols` maps wrapper addresses to symbols (for the
 * verification labels); `sessionId` marks a run the agent launched; `runId` binds the adapter to one run (the agent's
 * trace), else it takes every run of the stream (the map). Returns { event, flush, receipt, balances }, each giving
 * StepEvent[]; `flush(runId)` releases the lines a gap still holds, in seq order (call it when the run ended).
 */
export function settlementAdapter(opts) {
  const o = opts || {};
  const symbols = {};
  for (const [k, v] of Object.entries(o.symbols || {})) symbols[String(k).toLowerCase()] = v;
  const runs = new Map(); // runId -> { op, ref, next, held: Map(seq -> line), txs: Map(hash -> label) }
  let seq = 0;
  const runOf = (id, op) => { if (!runs.has(id)) runs.set(id, { op: op || '', ref: {}, next: 1, held: new Map(), txs: new Map() }); const r = runs.get(id); if (op && !r.op) r.op = op; return r; };
  const make = (runId, at, kind, label, fields, raw) => ({
    v: VERSION, runId, ...(o.sessionId ? { sessionId: o.sessionId } : {}), host: 'settlement', useCase: o.useCase || 'settlement', op: runs.get(runId) ? runs.get(runId).op : '',
    seq: ++seq, at: at || new Date(0).toISOString(), kind, label: clean(label), ...fields, source: { type: raw && raw.eventType ? raw.eventType : 'settlement', raw },
  });
  const mine = (runId) => typeof runId === 'string' && runId && (!o.runId || o.runId === runId);
  const chainFields = (chainId, hash) => {
    const c = Number(chainId);
    if (!Number.isInteger(c) || c <= 0) return {};
    return { chainId: c, ...(LEDGERS[c] ? { ledger: LEDGERS[c] } : {}), ...(hash && explorerUrl(c, hash) ? { explorerUrl: explorerUrl(c, hash) } : {}) };
  };
  const callFields = (d) => ({ ...(d.contract ? { contract: clean(d.contract) } : {}), ...(d.fn ? { fn: clean(d.fn) } : {}), ...(d.leg ? { leg: clean(d.leg) } : {}) });

  function translate(run, e) {
    const d = e.data || {};
    const at = e.timestamp;
    const ref = Object.keys(run.ref).length ? { ref: { ...run.ref } } : {};
    const outcome = PC_OUTCOMES.includes(d.outcome) ? d.outcome : d.ok === true ? 'ok' : d.ok === false ? 'failed' : 'pending';
    const label = typeof d.label === 'string' && d.label ? d.label : '';
    switch (d.step) {
      case 'start':
        return o.sessionId ? [make(d.runId, at, 'agent', `Run ${run.op} launched`, { outcome: 'ok', ...ref }, e)] : [];
      case 'initiate': case 'prevalidation': case 'rfi':
        return [make(d.runId, at, PC_KIND[d.step], label || 'Step', { outcome, ...ref }, e)];
      case 'compliant': {
        const out = [];
        for (const c of Array.isArray(d.checks) ? d.checks : []) {
          const verdict = PC_CHECK[c && c.outcome] ? c.outcome : 'FAIL';
          const name = clean(c.name || c.code || 'Check'), fi = clean(c.fi || '');
          out.push(make(d.runId, at, 'check', `${fi ? fi + ' ' : ''}${name} ${verdict}`, { outcome: PC_CHECK[verdict], actor: { code: '', name: fi, role: '' }, check: { code: clean(c.code || ''), name, outcome: verdict }, ...ref }, e));
        }
        out.push(make(d.runId, at, 'proof', label || 'Compliant', { outcome, ...ref }, e));
        return out;
      }
      case 'settle':
        if (outcome === 'ok') return []; // the transaction lines that follow carry the settlement
        if (outcome === 'refused') return [make(d.runId, at, 'refusal', label || 'Refused on chain', { outcome: 'refused', ...ref }, e)];
        return [make(d.runId, at, 'instruction', label || 'Settlement instructed', { outcome, ...ref }, e)];
      case 'frame':
        return [make(d.runId, at, 'instruction', label || 'Frame', { outcome: 'observed', ...chainFields(d.chainId), ...callFields(d), ...ref }, e)];
      case 'tx': case 'price': case 'refusal': {
        if (!isHash(d.hash)) return [];
        const hash = d.hash.toLowerCase();
        if (run.txs.has(hash)) return [];
        const text = label || (d.leg ? legWords(d.leg) : 'Transaction');
        run.txs.set(hash, clean(text));
        return [make(d.runId, at, 'tx', text, { outcome: d.step === 'refusal' ? 'refused' : 'ok', hash, ...chainFields(d.chainId, hash), ...callFields(d), ...ref }, e)];
      }
      case 'done':
        return [make(d.runId, at, 'end', label || 'Done', { outcome: 'ok', ...ref }, e)];
      case 'stopped':
        return [make(d.runId, at, 'end', 'Stopped', { outcome: 'failed', ...ref }, e)];
      default: {
        // a line of an older node, without fields: only its end is read, never a hash from its text
        const t = String(d.text || '');
        if (t === 'done') return [make(d.runId, at, 'end', 'Done', { outcome: 'ok', ...ref }, e)];
        if (t.startsWith('stopped')) return [make(d.runId, at, 'end', 'Stopped', { outcome: 'failed', ...ref }, e)];
        return [];
      }
    }
  }

  function event(e) {
    if (!e || typeof e !== 'object' || e.eventType !== 'DEMO_RUN' || e.replay) return [];
    const d = e.data || {};
    if (!mine(d.runId)) return [];
    const run = runOf(d.runId, d.op);
    if (d.uetr) run.ref.uetr = String(d.uetr);
    if (d.preValidationId) run.ref.preValidationId = String(d.preValidationId);
    if (!Number.isInteger(d.seq)) return translate(run, e);
    if (d.seq < run.next || run.held.has(d.seq)) return [];
    run.held.set(d.seq, e);
    const out = [];
    while (run.held.has(run.next)) { const x = run.held.get(run.next); run.held.delete(run.next); run.next++; out.push(...translate(run, x)); }
    return out;
  }

  function flush(runId) {
    const run = runs.get(runId);
    if (!run) return [];
    const out = [];
    for (const k of [...run.held.keys()].sort((a, b) => a - b)) { out.push(...translate(run, run.held.get(k))); run.next = k + 1; }
    run.held.clear();
    return out;
  }

  /** The verifications of one receipt of the run (fields hash, chainId, blockNumber or block, status, logs). */
  function receipt(runId, r) {
    if (!mine(runId) || !r || !isHash(r.hash || r.transactionHash)) return [];
    const hash = String(r.hash || r.transactionHash).toLowerCase();
    const run = runOf(runId);
    const block = r.blockNumber !== undefined ? Number(r.blockNumber) : r.block !== undefined ? Number(r.block) : undefined;
    const base = { hash, ...chainFields(r.chainId, hash), ...(Number.isInteger(block) ? { block } : {}) };
    const at = r.time || r.at;
    if (r.status === '0x0' || r.status === 0 || r.status === 'failed') return [make(runId, at, 'refusal', `${run.txs.get(hash) || 'Transaction'} reverted`, { outcome: 'failed', ...base }, { eventType: 'receipt', hash })];
    return proofsOf(r.logs).map((p) => make(runId, at, 'verification', `${symbols[p.target] || 'Policy Wrapper'} verified`, { outcome: 'ok', contract: symbols[p.target] || p.target, ...base }, { eventType: 'receipt', hash, target: p.target }));
  }

  /**
   * One balance event per book row the run's receipts moved, in the book's order; a receipt counts only on its own
   * ledger. `rows` are the book's rows ({ ledger, chainId, holder, role, address, symbol, token, decimals, raw? }),
   * `receipts` the run's receipts with chainId and logs, `after` the book read after the run (before = after - change).
   */
  function balances(runId, rows, receipts, after) {
    if (!mine(runId)) return [];
    const seen = new Set();
    const moves = [];
    for (const r of receipts || []) {
      const h = String((r && (r.hash || r.transactionHash)) || '').toLowerCase();
      if (!isHash(h) || seen.has(h) || r.status === '0x0' || r.status === 0 || r.status === 'failed') continue;
      seen.add(h);
      for (const m of transfersOf(r.logs)) moves.push({ ...m, chainId: Number(r.chainId) });
    }
    const afterBy = new Map(((after && after.rows) || []).map((x) => [`${x.chainId}|${x.holder}|${x.symbol}`, x]));
    const out = [];
    for (const row of rows || []) {
      const a = String(row.address).toLowerCase(), t = String(row.token).toLowerCase(), c = Number(row.chainId);
      let d = 0n;
      for (const m of moves) { if (m.chainId !== c || m.token !== t) continue; if (m.to === a) d += BigInt(m.value); if (m.from === a) d -= BigInt(m.value); }
      if (d === 0n || !Number.isInteger(row.decimals)) continue;
      const x = afterBy.get(`${row.chainId}|${row.holder}|${row.symbol}`);
      const aft = x && x.raw != null ? BigInt(x.raw) : null;
      const change = { holder: row.holder, role: row.role, symbol: row.symbol, token: row.token, decimals: row.decimals, change: d.toString(),
        ...(aft !== null ? { before: (aft - d).toString(), after: aft.toString() } : {}) };
      out.push(make(runId, undefined, 'balance', `${row.role} ${signed(d.toString(), row.decimals)} ${row.symbol}`, { outcome: 'ok', ...chainFields(row.chainId), balances: [change] }, { eventType: 'book', holder: row.holder, symbol: row.symbol }));
    }
    return out;
  }

  return { event, flush, receipt, balances };
}

// ---------- Appia (STEP-EVENT.md sections 3.3 and 3.4): separate adapters, the PC one above untouched ----------

const camelWords = (s) => String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[/_-]+/g, ' ').toLowerCase().trim();
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** The contract's own error name in a refusal text ('... DuplicateReference(0x53...)' gives DuplicateReference). */
const errorName = (s) => (/\b([A-Z][A-Za-z0-9]{2,})\(/.exec(String(s || '')) || /:\s*([A-Z][A-Za-z0-9]{2,})\b/.exec(String(s || '')) || [])[1];
const TCEBM_READS = { liabilityOf: 'liability', intraEurosystemBalance: 'intra-Eurosystem balance', heldBy: 'held', totalSupply: 'total supply', balanceOf: 'balance', allowance: 'allowance', directParticipantOf: 'direct participant' };
const TCEBM_AMOUNT_READS = new Set(['liabilityOf', 'intraEurosystemBalance', 'heldBy', 'totalSupply', 'balanceOf', 'allowance']);
const TCEBM_CONTRACTS = { token: 'tCeBM token', control: 'tCeBM control', governance: 'tCeBM governance' };

/**
 * The Appia tokenised CeBM adapter: the events of the api-server's tCeBM run host (aiko-academy api-server/tcebm-run,
 * run-start, run-step, run-tx, run-balances, run-done, the run id in detail.runId). A transaction comes from its run-tx
 * (a refusal is broadcast and mined reverted: kind refusal, with the contract's error read on its step); a read is a
 * check carrying its value (a position, not a change); the balance changes come from the books read before and after.
 * Options as pcAdapter: useCase, sessionId, runId. Returns { event }.
 */
export function tcebmAdapter(opts) {
  const o = opts || {};
  const runs = new Map();
  let seq = 0;
  const runOf = (id, op) => { if (!runs.has(id)) runs.set(id, { op: op || '', txs: new Set(), refusals: new Map(), after: null }); const r = runs.get(id); if (op && !r.op) r.op = op; return r; };
  const make = (runId, at, kind, label, fields, raw) => ({
    v: VERSION, runId, ...(o.sessionId ? { sessionId: o.sessionId } : {}), host: 'tcebm', useCase: o.useCase || 'appia.cebm', op: runs.get(runId).op,
    seq: ++seq, at: at || new Date(0).toISOString(), kind, label: clean(label), ...fields, source: { type: raw && raw.type ? raw.type : 'tcebm', raw },
  });
  const mine = (runId) => typeof runId === 'string' && runId && (!o.runId || o.runId === runId);

  function event(e) {
    if (!e || typeof e !== 'object') return [];
    const d = e.detail || {};
    if (!mine(d.runId)) return [];
    const run = runOf(d.runId, d.op);
    const [target, fn] = String(d.fn || '').split('.');
    const contract = TCEBM_CONTRACTS[target];
    const actor = clean(d.actor || d.as || '');
    const what = (f) => ({ ...(contract ? { contract } : {}), ...(f ? { fn: f } : {}) });
    switch (e.type) {
      case 'run-start':
        return o.sessionId ? [make(d.runId, e.at, 'agent', `Run ${run.op} launched`, { outcome: 'ok' }, e)] : [];
      case 'run-step': {
        if (d.kind === 'read' && d.verdict === 'OK') {
          const words = TCEBM_READS[fn] || camelWords(fn);
          const m = TCEBM_AMOUNT_READS.has(fn) ? /^\[?(-?\d+)\]?$/.exec(String(d.detail || '').trim()) : null;
          return [make(d.runId, e.at, 'check', `${actor} ${words}${m ? ` ${formatAmount(m[1], 18)} tCeBM` : ''}`, { outcome: 'ok', ...what(fn), check: { code: String(fn || ''), name: words, outcome: 'PASS' } }, e)];
        }
        if (isHash(d.hash) && (d.kind === 'mined' || d.kind === 'reverted')) {
          if (d.kind === 'reverted') run.refusals.set(d.hash.toLowerCase(), errorName(d.detail));
          return []; // the run-tx that follows carries the transaction
        }
        if (d.verdict === 'SAUTE') return [make(d.runId, e.at, 'check', `${actor} ${camelWords(fn)} skipped`, { outcome: 'observed', ...what(fn) }, e)];
        if (d.verdict === 'ECART') return [make(d.runId, e.at, 'refusal', `${actor} ${camelWords(fn)} failed`, { outcome: 'failed', ...what(fn) }, e)];
        return [];
      }
      case 'run-tx': {
        if (!isHash(d.hash)) return [];
        const hash = d.hash.toLowerCase();
        if (run.txs.has(hash)) return [];
        run.txs.add(hash);
        const chainId = Number(d.chainId);
        const base = { chainId, ...(LEDGERS[chainId] ? { ledger: LEDGERS[chainId] } : {}), hash, ...(Number.isInteger(d.block) ? { block: d.block } : {}),
          ...(explorerUrl(chainId, hash) ? { explorerUrl: explorerUrl(chainId, hash) } : {}), ...what(fn) };
        if (d.status === 'success') return [make(d.runId, e.at, 'tx', `${actor} ${camelWords(fn)}`, { outcome: 'ok', ...base }, e)];
        const err = run.refusals.get(hash);
        return [make(d.runId, e.at, 'refusal', `${actor} ${camelWords(fn)} refused${err ? `, ${err}` : ''}`, { outcome: d.expected ? 'refused' : 'failed', ...base }, e)];
      }
      case 'run-balances':
        if (d.phase === 'after') run.after = { at: e.at, rows: d.rows || [], raw: e };
        return []; // the changes come from balances(runId) at the run's end, as for PC
      case 'run-done':
        return d.ok === true
          ? [make(d.runId, e.at, 'end', `Settled, ${(d.txs || []).length} transaction${(d.txs || []).length === 1 ? '' : 's'}`, { outcome: 'ok' }, e)]
          : [make(d.runId, e.at, 'end', 'Run stopped', { outcome: 'failed' }, e)];
      default:
        return [];
    }
  }

  /** No proof verification on the tCeBM token: a receipt adds no step. */
  function receipt() { return []; }

  /** One balance event per holder the run moved, from the books the host read before and after (its run-balances). */
  function balances(runId) {
    const run = mine(runId) && runs.get(runId);
    if (!run || !run.after) return [];
    const e = run.after.raw, d = e.detail || {};
    const out = [];
    for (const r of run.after.rows) {
      let c; try { c = BigInt(r.change); } catch { continue; }
      if (c === 0n || !Number.isInteger(r.decimals)) continue;
      const both = r.before != null && r.after != null;
      out.push(make(d.runId, e.at, 'balance', `${clean(r.holder)} ${signed(r.change, r.decimals)} ${clean(r.symbol)}`, { outcome: 'ok', balances: [{
        holder: String(r.holder), role: r.code === 'SUPPLY' ? 'supply' : clean(r.holder), symbol: String(r.symbol), token: String(r.token || ''), decimals: r.decimals,
        ...(both ? { before: String(r.before), after: String(r.after) } : {}), change: String(r.change), ...(both ? { check: BigInt(r.after) - BigInt(r.before) === c } : {}) }] }, e));
    }
    return out;
  }
  return { event, receipt, balances };
}

/** A whole number of units from a named numeric field, or null. */
const units = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' && Number.isInteger(Number(x)) ? BigInt(Number(x)) : null);
/** An amount in euro as integer cents, rounded once from the service's number, or null. */
const cents = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? BigInt(Math.round(Number(x) * 100)) : null);
/** Integer cents written as the service writes the euro: units, a point, two decimals. */
const eur = (c) => { const neg = c < 0n, v = neg ? -c : c, f = String(v % 100n).padStart(2, '0'); return `${neg ? '-' : ''}${v / 100n}.${f}`; };
const ECMS_SIGNERS = { counterparty: 'Counterparty', 'ecms operator': 'NCB operator', 'ncb lender': 'NCB lender', custodian: 'Custodian' };

/**
 * The Appia collateral adapter: the moments of the ECMS simulator's stream (appia ecms/server progression.mjs, GET
 * /concept/api/events: id, at, reference, the step key as the simulator spells it, detail), one run per gesture
 * reference. A transaction is pending when sent and ok when mined (the same hash twice: the latest says where it
 * stands); a refusal by the contract is read
 * at simulation and nothing is sent; the gesture ends once, on its answer or its failure, whose text is never shown.
 * Options: useCase, sessionId, runId (a reference). Returns { event }.
 */
export function ecmsAdapter(opts) {
  const o = opts || {};
  const runs = new Map();
  let seq = 0;
  const runOf = (id) => { if (!runs.has(id)) runs.set(id, { op: '', ended: false, pool: null }); return runs.get(id); };
  const make = (runId, at, kind, label, fields, raw) => ({
    v: VERSION, runId, ...(o.sessionId ? { sessionId: o.sessionId } : {}), host: 'ecms', useCase: o.useCase || 'appia.collateral', op: runs.get(runId).op,
    seq: ++seq, at: at || new Date(0).toISOString(), kind, label: clean(label), ...fields, source: { type: raw.etape, raw },
  });
  const mine = (ref) => typeof ref === 'string' && ref && (!o.runId || o.runId === ref);

  function event(m) {
    if (!m || typeof m !== 'object' || typeof m.etape !== 'string') return [];
    if (!mine(m.reference)) return [];
    const ref = m.reference, run = runOf(ref), d = m.detail || {};
    const name = `${d.contract || ''} ${camelWords(d.fn)}`.trim();
    const what = { ...(d.contract ? { contract: String(d.contract) } : {}), ...(d.fn ? { fn: String(d.fn) } : {}) };
    const chainId = Number(d.chainId) || undefined;
    const onChain = (outcome) => {
      if (!isHash(d.tx)) return [];
      const hash = d.tx.toLowerCase();
      return [make(ref, m.at, 'tx', `${ECMS_SIGNERS[d.signer] || capital(clean(d.signer)) || 'Signer'} ${name}`, {
        outcome, ...(chainId ? { chainId, ...(LEDGERS[chainId] ? { ledger: LEDGERS[chainId] } : {}), ...(explorerUrl(chainId, hash) ? { explorerUrl: explorerUrl(chainId, hash) } : {}) } : {}),
        hash, ...(Number.isInteger(Number(d.block)) && d.block != null ? { block: Number(d.block) } : {}), ...what, ...(ECMS_SIGNERS[d.signer] ? { actor: { code: String(d.signer), name: ECMS_SIGNERS[d.signer], role: String(d.signer) } } : {}),
      }, m)];
    };
    switch (m.etape) {
      case 'route.received':
        run.op = String(d.route || '');
        // a gesture under a reference whose gesture ended reopens it: the NCB's accept of a request that waited for it
        // (collateral UC2, 2026-11-23) ends with its own answer
        run.ended = false;
        return [make(ref, m.at, 'instruction', [d.direction ? `${capital(String(d.direction))} request` : capital(camelWords(d.route)), d.quantity, d.isin, d.gravity].filter((x) => x !== undefined && x !== null && x !== '').join(' '), { outcome: 'pending' }, m)];
      case 'chain.simulated':
        return [make(ref, m.at, 'check', `${name} simulated`, { outcome: 'ok', ...what, check: { code: 'simulation', name: 'Simulation', outcome: 'PASS' } }, m)];
      case 'chain.refused': {
        const err = errorName(d.refusal);
        return [make(ref, m.at, 'refusal', `${name} refused${err ? `, ${err}` : ''}`, { outcome: 'refused', ...what }, m)];
      }
      case 'chain.sent': return onChain('pending');
      case 'chain.mined': return onChain('ok');
      case 'proof':
        return [make(ref, m.at, 'proof', `${capital(camelWords(d.step))} proof`, { outcome: 'ok', ...(isHash(d.tx) ? { hash: d.tx.toLowerCase() } : {}), ...(d.contract ? { contract: String(d.contract) } : {}) }, m)];
      case 'position.moved': {
        // the actual quantity the NCB's custody holds for the pool (named fields delta.qa and after.qa, whole units); an account
        // ending -MKT is the FI's frame on the market substrate (option B, 2026-11-24), not the NCB's custody
        const q = units(d.delta && d.delta.qa), a = units(d.after && d.after.qa);
        const who = /-MKT$/.test(String(d.account || '')) ? 'Market frame' : 'NCB custody';
        const rows = q !== null && q !== 0n ? [{ holder: who, role: who, symbol: clean(d.isin), token: '', decimals: 0,
          ...(a !== null ? { before: String(a - q), after: String(a) } : {}), change: String(q), ...(a !== null ? { check: true } : {}) }] : null;
        // the label reads party, signed change, unit: the column takes the change from it, as for the other adapters
        return [make(ref, m.at, 'balance', rows ? `${who} ${signed(String(q), 0)} ${clean(d.isin)}` : `Position ${clean(d.isin)} unchanged`, { outcome: 'ok', ...(rows ? { balances: rows } : {}) }, m)];
      }
      case 'pool.recalculated': {
        // a pool is a step only when its figures change: the service recalculates it several times per gesture
        const cemc = cents(d.cemc), ecl = cents(d.ecl), key = `${d.poolId}|${cemc}|${ecl}`;
        if (cemc === null || run.pool === key) return [];
        run.pool = key;
        return [make(ref, m.at, 'balance', `Pool ${clean(d.poolId)}, collateral ${eur(cemc)} EUR${ecl !== null ? `, credit line ${eur(ecl)} EUR` : ''}`, { outcome: 'ok' }, m)];
      }
      case 'clm.creditline': {
        // the credit line CLM set on the counterparty's main cash account: a position, not a transaction (no hash)
        const b = cents(d.before), a = cents(d.after);
        if (b === null || a === null) return [];
        return [make(ref, m.at, 'balance', `Counterparty FI credit line ${signed(String(a - b), 2)} EUR`, { outcome: String(d.status || 'Settled') === 'Settled' ? 'ok' : 'pending',
          ...(a !== b ? { balances: [{ holder: 'Counterparty FI', role: 'Counterparty FI', symbol: 'EUR', token: '', decimals: 2, before: String(b), after: String(a), change: String(a - b), check: true }] } : {}) }, m)];
      }
      case 'network.decision':
        return [make(ref, m.at, 'approval', `NCB decision ${clean(d.decision || d.event || '')}`.trim(), { outcome: 'ok' }, m)];
      case 'route.answered': {
        if (run.ended) return [];
        run.ended = true;
        const st = Number(d.status);
        const outcome = st >= 200 && st < 300 ? 'ok' : st === 409 || st === 403 ? 'refused' : 'failed';
        return [make(ref, m.at, 'end', [d.businessStatus || (outcome === 'ok' ? 'Done' : 'Refused'), d.code].filter(Boolean).join(', '), { outcome }, m)];
      }
      case 'gesture.failed': case 'route.failed':
        if (run.ended) return [];
        run.ended = true;
        return [make(ref, m.at, 'end', 'Gesture failed', { outcome: 'failed' }, m)];
      default:
        if (m.etape.startsWith('clm.')) return [make(ref, m.at, 'tx', `CLM ${camelWords(m.etape.slice(4))}`, { outcome: 'ok' }, m)];
        return [];
    }
  }
  /** The ECMS stream carries its own positions (position.moved): no receipt verification, no book arithmetic here. */
  return { event, receipt: () => [], balances: () => [] };
}
