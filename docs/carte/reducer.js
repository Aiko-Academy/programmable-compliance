// Runtime of the map screen (apps/bank/public/concept/carte): the state machine behind the zones.
// One file, no dependency, no import: it runs in the browser and under node --test (run.test.mjs).
// The events are the DEMO_RUN lines the node writes (server/src/index.ts); the records are the replay
// of /api/demo/replay. All reducers are pure: structuredClone the input, edit the copy, return it.

export const EXPLORERS = {
  560048: 'https://hoodi.etherscan.io/tx/',
  6565: 'https://explorer.shared-ledger.eu/tx/',
  7020: 'https://explorer.sgd.cbdc-testnet.com/tx/',
  11155111: 'https://sepolia.etherscan.io/tx/',
  421614: 'https://sepolia.arbiscan.io/tx/',
};

const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
// the repo calls a UC3 record names (server/src/lib/settlement-adapter-uc3-midnight.ts, legs.call and the call hashes)
const CALL_OF = { openCollateralLeg: 'collateral leg', closeTransaction: 'close', liquidateGmra: 'liquidation' };
const CALL_LABELS = new Set(['frame', 'attestation', 'cash leg', 'collateral leg', 'close', 'liquidation']);
const TX_IN_TEXT_RE = /tx (0x[0-9a-fA-F]{64})/g;
const HOODI = 560048;
// a booth day runs for hours: the seen ids and the buffer are bounded (the node writes about ten lines per run)
export const SEEN_MAX = 500;
export const BUFFER_MAX = 50;
// the node broadcasts a run's lines out of order (measured live 2026-11-06): the last finished runs still take their late lines
export const FINISHED_MAX = 5;
// the refusals the hosts write: the settlement node on chain, PC-pc at evaluation (off chain, nothing submitted)
const REFUSED_RE = /refused on chain, as intended|refused at evaluation/;

export function isTxHash(h) {
  return typeof h === 'string' && TX_HASH_RE.test(h);
}

export function explorerUrl(hash, chainId) {
  if (!isTxHash(hash)) return null;
  const base = EXPLORERS[Number(chainId)];
  if (!base) return null;
  return base + hash;
}

export function initialState(zones) {
  const out = { zones: {}, active: null, queue: [], buffer: [], seen: [], finished: [] };
  for (const z of zones || []) {
    out.zones[z.id] = { id: z.id, op: z.op, state: 'idle', lines: [], txs: [], ids: [], uetr: null, moves: null, reverted: false, book: null };
  }
  return out;
}

export function activeToPost(state) {
  const a = state.active;
  if (!a || a.posted) return null;
  const zone = state.zones[a.zone];
  if (!zone) return null;
  return { zone: a.zone, op: zone.op };
}

function addTx(zone, hash, chainId, label) {
  if (!isTxHash(hash)) return;
  const lower = hash.toLowerCase();
  const known = zone.txs.find((t) => t.hash === lower);
  if (known) {
    // the request's record names a refusal where the line said settlement: the record decides
    if (label === 'refusal') known.label = 'refusal';
    // and the call it was, on a repo (the ledger view's numbered calls, 2026-11-12): « settlement » gives way to the call's name
    else if (known.label === 'settlement' && CALL_LABELS.has(label)) known.label = label;
    if (known.chainId === null && chainId !== null && chainId !== undefined) {
      known.chainId = Number(chainId);
      known.url = explorerUrl(known.hash, known.chainId);
    }
    return;
  }
  const cid = chainId === null || chainId === undefined ? null : Number(chainId);
  zone.txs.push({ hash: lower, chainId: cid, label: label, url: explorerUrl(lower, cid) });
}

function startNext(state) {
  state.active = null;
  if (state.queue.length > 0) {
    state.active = { zone: state.queue.shift(), runId: null, posted: false };
  }
}

// One DEMO_RUN line on a zone: close the previous running line, append, collect the request ids and the hashes.
function applyLine(state, zone, event) {
  const data = event.data || {};
  if (typeof event.eventId === 'string') {
    state.seen.push(event.eventId);
    if (state.seen.length > SEEN_MAX) state.seen.splice(0, state.seen.length - SEEN_MAX);
  }
  const last = zone.lines[zone.lines.length - 1];
  const text = data.text === undefined ? null : data.text;
  if (last && last.ok === null && (!last.text || last.text !== text)) last.ok = true;
  zone.lines.push({ at: event.timestamp, ok: data.ok === undefined ? null : data.ok, text: text });
  if (data.preValidationId && !zone.ids.includes(data.preValidationId)) zone.ids.push(data.preValidationId);
  if (data.uetr) zone.uetr = data.uetr;
  if (typeof text === 'string') {
    const isPrice = text.startsWith('price');
    const isRefusal = text.startsWith('refused on chain');
    TX_IN_TEXT_RE.lastIndex = 0;
    let m;
    while ((m = TX_IN_TEXT_RE.exec(text)) !== null) {
      if (isPrice) addTx(zone, m[1], HOODI, 'signed price');
      else addTx(zone, m[1], null, isRefusal ? 'refusal' : 'settlement');
    }
  }
  return text;
}

function remember(state, runId, zoneId) {
  state.finished.push({ runId: runId, zone: zoneId });
  if (state.finished.length > FINISHED_MAX) state.finished.splice(0, state.finished.length - FINISHED_MAX);
}

// One DEMO_RUN line of the active run, and the end of the run on « done » or « stopped ».
function applyEvent(state, event) {
  const a = state.active;
  if (!a) return;
  const zone = state.zones[a.zone];
  if (!zone) return;
  if (seenAlready(state, event)) return;
  const text = applyLine(state, zone, event);
  zone.state = 'running';
  if (typeof text !== 'string') return;
  if (text === 'done') {
    const refused = zone.lines.some((l) => REFUSED_RE.test(l.text || ''));
    zone.state = refused ? 'refused' : 'done';
    remember(state, a.runId, a.zone);
    startNext(state);
    return;
  }
  if (text.startsWith('stopped')) {
    zone.state = 'failed';
    remember(state, a.runId, a.zone);
    startNext(state);
  }
}

// A line of a run already ended: it still belongs to its zone, and may turn it refused or failed.
function applyLate(state, zoneId, event) {
  const zone = state.zones[zoneId];
  if (!zone || seenAlready(state, event)) return;
  const text = applyLine(state, zone, event) || '';
  if (REFUSED_RE.test(text) && zone.state === 'done') zone.state = 'refused';
  if (text.startsWith('stopped')) zone.state = 'failed';
}

function seenAlready(state, event) {
  return typeof event.eventId === 'string' && state.seen.includes(event.eventId);
}

export function reduce(state, action) {
  switch (action.type) {
    case 'click': {
      if (!state.zones[action.zone]) return state;
      const s = structuredClone(state);
      const zone = s.zones[action.zone];
      if (s.active && s.active.zone === action.zone) return s;
      if (s.queue.includes(action.zone)) return s;
      zone.state = 'waiting';
      zone.lines = [];
      zone.txs = [];
      zone.ids = [];
      zone.uetr = null;
      zone.moves = null;
      zone.reverted = false;
      zone.book = null;
      if (!s.active) s.active = { zone: action.zone, runId: null, posted: false };
      else s.queue.push(action.zone);
      return s;
    }
    case 'posting': {
      const s = structuredClone(state);
      if (s.active) s.active.posted = true;
      return s;
    }
    case 'accepted': {
      const s = structuredClone(state);
      if (!s.active) return s;
      s.active.runId = action.runId;
      const zone = s.zones[s.active.zone];
      if (zone) zone.state = 'running';
      const pending = s.buffer;
      s.buffer = [];
      for (const event of pending) {
        if (event && event.data && event.data.runId === action.runId) applyEvent(s, event);
      }
      return s;
    }
    case 'busy': {
      const s = structuredClone(state);
      if (s.active) s.active.posted = false;
      return s;
    }
    case 'rejected': {
      const s = structuredClone(state);
      if (!s.active) return s;
      const zone = s.zones[s.active.zone];
      if (zone) {
        zone.state = 'failed';
        zone.lines.push({ at: null, ok: false, text: action.message });
      }
      startNext(s);
      return s;
    }
    case 'event': {
      const event = action.event;
      if (!event || event.eventType !== 'DEMO_RUN') return structuredClone(state);
      if (event.replay) return structuredClone(state);
      if (seenAlready(state, event)) return structuredClone(state);
      const late = event.data && (state.finished || []).find((f) => f.runId === event.data.runId);
      if (late && !(state.active && state.active.runId === event.data.runId)) {
        const s = structuredClone(state);
        applyLate(s, late.zone, event);
        return s;
      }
      if (!state.active) return structuredClone(state);
      if (state.active.runId === null || state.active.runId === undefined) {
        const s = structuredClone(state);
        s.buffer.push(event);
        // another visitor's run may stream while ours waits on a 409: keep the latest lines only
        if (s.buffer.length > BUFFER_MAX) s.buffer.splice(0, s.buffer.length - BUFFER_MAX);
        return s;
      }
      if (!event.data || event.data.runId !== state.active.runId) return structuredClone(state);
      const s = structuredClone(state);
      applyEvent(s, event);
      return s;
    }
    case 'records': {
      const s = structuredClone(state);
      const zone = s.zones[action.zone];
      if (!zone) return s;
      for (const r of action.records || []) {
        if (!r || !r.found) continue;
        const settleChain = r.settlementChainId === undefined ? null : r.settlementChainId;
        if (r.settlementTx) addTx(zone, r.settlementTx, settleChain, 'settlement');
        if (r.attestTx) addTx(zone, r.attestTx, HOODI, 'attestation');
        const legs = r.settlementLegs;
        if (legs) {
          // a repo: each call of the ledger view's numbered sequence by its own hash
          if (legs.frameTx) addTx(zone, legs.frameTx, HOODI, 'frame');
          if (legs.attestTx) addTx(zone, legs.attestTx, HOODI, 'attestation');
          if (legs.cashTx) addTx(zone, legs.cashTx, HOODI, 'cash leg');
          if (legs.leg1Tx && CALL_OF[legs.call]) addTx(zone, legs.leg1Tx, HOODI, CALL_OF[legs.call]);
          if (legs.wrapTx) addTx(zone, legs.wrapTx, HOODI, 'wrap');
          if (legs.leg1Tx) addTx(zone, legs.leg1Tx, HOODI, 'leg 1');
          if (legs.leg2Tx) addTx(zone, legs.leg2Tx, HOODI, 'leg 2');
          if (legs.slClearing && legs.slClearing.tx) addTx(zone, legs.slClearing.tx, legs.slClearing.chainId, 'Shared Ledger clearing');
          // the bridges of the cash tokens (settlement-adapter-uc2a.ts, both bridge records): the outbound deposit is on
          // the Shared Ledger side (the record's chainId), the return deposit on Hoodi, whatever chainId the record carries
          for (const side of [legs.pont, legs.pontDest]) {
            if (!side) continue;
            for (const dir of ['aller', 'retour']) {
              const b = side[dir];
              if (!b || !b.depotTx) continue;
              const back = b.sens === 'Hoodi->SL' || dir === 'retour';
              addTx(zone, b.depotTx, back ? HOODI : b.chainId, `${b.devise || ''} bridge ${back ? 'return, Hoodi to Shared Ledger' : 'deposit, Shared Ledger to Hoodi'}`.trim());
            }
          }
        }
        if (r.refusal && r.refusal.txHash) {
          addTx(zone, r.refusal.txHash, r.refusal.chainId, 'refusal');
          if (zone.state === 'done') zone.state = 'refused';
        }
      }
      return s;
    }
    case 'finished': {
      const s = structuredClone(state);
      if (!s.finished) s.finished = [];
      remember(s, action.runId, action.zone);
      return s;
    }
    case 'receipt': {
      // the chain is the witness: a settlement the node reported and the chain reverted is a refusal
      const s = structuredClone(state);
      const h = String(action.hash || '').toLowerCase();
      for (const zone of Object.values(s.zones)) {
        for (const tx of zone.txs) {
          if (tx.hash !== h) continue;
          tx.status = action.status;
          if (Array.isArray(action.transfers)) tx.transfers = action.transfers;
          if (Array.isArray(action.proofs)) tx.proofs = action.proofs;
          if (action.rejection) tx.rejection = action.rejection;
          if (action.status === 'failed' && tx.label === 'settlement' && zone.state === 'done') { zone.state = 'refused'; zone.reverted = true; }
        }
      }
      return s;
    }
    case 'txs': {
      // a host that reads its transactions elsewhere than in the lines (PC-pc: the repo's legs and records)
      const s = structuredClone(state);
      const zone = s.zones[action.zone];
      if (!zone) return s;
      for (const t of action.txs || []) addTx(zone, t.hash, t.chainId, t.label);
      return s;
    }
    case 'book': {
      // the holder book of the map read at the zone's start (before) or end (after), server/src/lib/demo-book.ts
      const s = structuredClone(state);
      const zone = s.zones[action.zone];
      if (!zone || !action.book || !['before', 'after'].includes(action.phase)) return s;
      zone.book = zone.book || {};
      zone.book[action.phase] = action.book;
      return s;
    }
    case 'balances': {
      const s = structuredClone(state);
      const zone = s.zones[action.zone];
      if (!zone) return s;
      const before = indexBalances(action.before);
      const after = indexBalances(action.after);
      const moves = [];
      for (const [key, a] of after) {
        if (!before.has(key)) continue;
        const b = before.get(key);
        if (Math.abs(a.value - b.value) > 1e-9) {
          moves.push({ actor: a.actor, token: a.token, before: b.value, after: a.value, delta: a.value - b.value });
        }
      }
      zone.moves = moves;
      return s;
    }
    default:
      return structuredClone(state);
  }
}

// Map of "actor|token" to its value, keeping the insertion order of `after` when diffing.
function indexBalances(root) {
  const out = new Map();
  const cases = (root && root.useCases) || [];
  for (const uc of cases) {
    for (const act of (uc && uc.actors) || []) {
      const actor = (act && (act.name || act.code)) || '?';
      const list = (act && (act.balances || act.tokens)) || [];
      for (const t of list) {
        if (!t) continue;
        const token = t.symbol || t.token;
        if (!token) continue;
        const raw = t.balance !== undefined && t.balance !== null ? t.balance
          : t.formatted !== undefined && t.formatted !== null ? t.formatted
          : t.value !== undefined && t.value !== null ? t.value
          : 0;
        const value = Number(raw);
        const v = Number.isFinite(value) ? value : 0;
        out.set(`${actor}|${token}`, { actor: actor, token: token, value: v });
      }
    }
  }
  return out;
}

// ---------- balances per transaction (the ledger view's two views, 2026-11-12) ----------
// Each receipt the page reads keeps its ERC-20 Transfer logs; the holder book of the map (/api/demo/book) names the rows.
// The change of a row at a transaction is what its Transfer logs move in and out of the row's address for the row's token,
// on the row's ledger. Amounts stay integers (BigInt) until they are shown.
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const word = (t) => '0x' + String(t).slice(-40).toLowerCase();

/** The ERC-20 Transfer logs of a receipt as { token, from, to, value } (addresses lower case, value a decimal string). */
export function transfersOf(logs) {
  const out = [];
  for (const l of logs || []) {
    if (!l || !Array.isArray(l.topics) || l.topics.length !== 3 || String(l.topics[0]).toLowerCase() !== TRANSFER_TOPIC) continue;
    let v;
    try { v = BigInt(l.data && l.data !== '0x' ? l.data : '0x0'); } catch { continue; }
    out.push({ token: String(l.address).toLowerCase(), from: word(l.topics[1]), to: word(l.topics[2]), value: v.toString() });
  }
  return out;
}

/** An integer amount in a token's decimals, written for the page: up to six decimals, no float on the way. */
export function formatUnits(raw, decimals) {
  if (raw === null || raw === undefined || decimals === null || decimals === undefined) return null;
  let v = BigInt(raw);
  const neg = v < 0n; if (neg) v = -v;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(Number(decimals), '0').slice(0, 6).replace(/0+$/, '');
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + w + (frac ? '.' + frac : '');
}

/** The balance tables of a run: per ledger, each row of the book, its balance before, the change of each transaction that
 *  moved it, the total change, the balance after and the check (after minus before equals the total, null until both are
 *  read). Rows follow the book's order; a transaction counts on the row's chain only, and only once per hash. */
export function balanceTables(before, after, txs) {
  const rows = (before && before.rows) || (after && after.rows) || [];
  const afterBy = new Map(((after && after.rows) || []).map((r) => [`${r.ledger}|${r.holder}|${r.symbol}`, r]));
  const seen = new Set();
  const moving = (txs || []).filter((t) => t && Array.isArray(t.transfers) && t.status !== 'failed' && !seen.has(t.hash) && seen.add(t.hash));
  const ledgers = [];
  for (const r of rows) {
    let L = ledgers.find((x) => x.ledger === r.ledger);
    if (!L) { L = { ledger: r.ledger, rows: [] }; ledgers.push(L); }
    const addr = String(r.address).toLowerCase(), token = String(r.token).toLowerCase();
    const steps = [];
    let total = 0n;
    for (const t of moving) {
      if (Number(t.chainId) !== Number(r.chainId)) continue;
      let d = 0n;
      for (const x of t.transfers) {
        if (x.token !== token) continue;
        if (x.to === addr) d += BigInt(x.value);
        if (x.from === addr) d -= BigInt(x.value);
      }
      if (d !== 0n) { steps.push({ hash: t.hash, label: t.label, change: d.toString() }); total += d; }
    }
    const a = afterBy.get(`${r.ledger}|${r.holder}|${r.symbol}`);
    const b0 = r.raw === null || r.raw === undefined || !before ? null : BigInt(r.raw);
    const a0 = !a || a.raw === null || a.raw === undefined ? null : BigInt(a.raw);
    const dec = r.decimals === undefined ? null : r.decimals;
    L.rows.push({
      holder: r.holder, role: r.role, symbol: r.symbol, decimals: dec,
      before: b0 === null ? null : b0.toString(), after: a0 === null ? null : a0.toString(), change: total.toString(),
      steps, moved: total !== 0n, check: b0 === null || a0 === null ? null : a0 - b0 === total,
    });
  }
  return ledgers;
}

// ---------- proof verification on chain (PC maps, 2026-11-12) ----------
// A policy wrapper asks its engine before each transfer; the engine runs the policies (the proof of each compliance check
// among them) and, when they pass, emits PolicyRunComplete with the wrapper it served and the call it checked. Two engines
// live on the fleet: the settlement PolicyEngine (three indexed fields) and the PC Policy Manager (the same, plus its policy
// version in the data, PC-pc contracts/PolicyManager.sol). A refusal reverts with PolicyRunRejected(bytes4 selector,
// address policy, string reason); its data comes back from replaying the call at the block before (eth_call).
export const PROOF_TOPICS = {
  '0x1fa5c054b35745204afab7704f4bed7cfd29a81e4558d4828d2a1a5f38da9fc9': 'engine', // PolicyRunComplete(address,address,bytes4)
  '0xf7e5fc5a26af7f5acea9ed7950bc8260be3f09ae0b5714875852ce68a5a697fd': 'manager', // PolicyRunComplete(address,address,bytes4,uint64)
};
export const REJECTED_SELECTOR = '0xd8139a03'; // PolicyRunRejected(bytes4,address,string)
export const CALLS = { '0xa9059cbb': 'transfer', '0x23b872dd': 'transferFrom' };

/** The proof verifications a receipt carries: { family, engine, sender, target, selector, call, version } per leg. */
export function proofsOf(logs) {
  const out = [];
  for (const l of logs || []) {
    const fam = l && Array.isArray(l.topics) && l.topics.length === 4 && PROOF_TOPICS[String(l.topics[0]).toLowerCase()];
    if (!fam) continue;
    const selector = String(l.topics[3]).slice(0, 10).toLowerCase(); // an indexed bytes4 sits left aligned
    let version = null;
    if (fam === 'manager' && l.data && l.data !== '0x') { try { version = Number(BigInt(l.data)); } catch { version = null; } }
    out.push({ family: fam, engine: String(l.address).toLowerCase(), sender: word(l.topics[1]), target: word(l.topics[2]), selector, call: CALLS[selector] || selector, version });
  }
  return out;
}

/** The refusal in a revert's data, when the engine refused: { selector, call, policy, reason }; anything else is null. */
export function rejectionOf(data) {
  const d = String(data || '').toLowerCase();
  if (!d.startsWith(REJECTED_SELECTOR) || d.length < 10 + 64 * 4) return null;
  const at = (i) => d.slice(10 + 64 * i, 10 + 64 * (i + 1));
  try {
    const selector = '0x' + at(0).slice(0, 8);
    const policy = '0x' + at(1).slice(24);
    const off = Number(BigInt('0x' + at(2))) * 2, len = Number(BigInt('0x' + d.slice(10 + off, 10 + off + 64))) * 2;
    const hex = d.slice(10 + off + 64, 10 + off + 64 + len);
    if (hex.length !== len) return null;
    const bytes = new Uint8Array(hex.match(/../g)?.map((b) => parseInt(b, 16)) || []);
    return { selector, call: CALLS[selector] || selector, policy, reason: new TextDecoder().decode(bytes) };
  } catch { return null; }
}
