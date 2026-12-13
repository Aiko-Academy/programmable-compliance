// The corridor map as a conference projection (PC-pc prompt 21, owner 2026-11-16 19:41 UTC: « encore plus visuelle et claire
// à projeter lors d'une conférence, avec une évolution dynamique et interactive, le résultat des changements de balance au fur
// et à mesure et des liens vers les bloc explorer »). One screen inside the platform's frame: a « now » line, the pass's six
// stages lit as the service's lines and the receipts arrive, the drawing, the transactions in the order they land with their
// explorer links, the balances that move at each receipt, a QR code of the latest transaction. Shows only what the launcher or
// the chain said, with its time. The pure decisions are exported for run.test.mjs; mountProjection draws them.

export const LZ_SCAN = 'https://testnet.layerzeroscan.com/tx/';
const LEDGER = { 11155111: 'EUR ledger', 421614: 'SGD ledger' };

/** Projection on: ?projection=1 (or 0 to leave it), else the visitor's last choice on this browser. */
export function projectionOn(search, stored) {
  const p = new URLSearchParams(search || '').get('projection');
  if (p === '1' || p === '') return true;
  if (p === '0') return false;
  return stored === '1';
}

const has = (lines, re) => (lines || []).some((l) => re.test(String(l.text || '')));
const atOf = (lines, re) => { const l = (lines || []).find((x) => re.test(String(x.text || ''))); return l ? l.at || null : null; };
const txOf = (txs, re) => (txs || []).find((t) => re.test(String(t.label || '')));

/** The six stages of a pass and where each stands: idle, running, done, refused, or off (not reached past a refusal). */
export const STAGES = [
  { id: 'id', title: 'vLEI', what: 'Each FI checks the other’s vLEI' },
  { id: 'att', title: 'Attestation', what: 'One per party, accepted on both sides' },
  { id: 'san', title: 'Sanctions proof', what: 'One per party, checked on chain' },
  { id: 'src', title: 'EUR ledger', what: 'Wrapped, checked, locked' },
  { id: 'lz', title: 'LayerZero', what: 'Carries the compliance passport' },
  { id: 'dst', title: 'SGD ledger', what: 'Changed, checked, delivered' },
];
export function stagesOf(zone, op) {
  const lines = (zone && zone.lines) || [], txs = (zone && zone.txs) || [];
  const live = zone && (zone.state === 'running' || zone.state === 'waiting');
  const ok = (t) => t && t.status === 'success';
  const wrap = txOf(txs, /^wrap$/), send = txOf(txs, /^gated send/), deliv = txOf(txs, /^LayerZero delivery$/);
  const change = txOf(txs, /^change and delivery$/), unwrap = txOf(txs, /^unwrap$/), refusal = txOf(txs, /^refusal$/);
  const st = {};
  // vLEI: both checks, or the revoked credential
  const revoked = has(lines, /reads it revoked|credential is revoked/);
  const kyc = has(lines, /checks the French FI/) && has(lines, /checks the Singapore FI/);
  st.id = revoked ? 'refused' : kyc || ok(send) ? 'done' : has(lines, /^vLEI ·|witnesses/) ? 'running' : 'idle';
  // the attestation: accepted in the precheck, or relied upon in the gated send
  st.att = revoked ? 'refused' : has(lines, /accept the attestations/) || ok(send) ? 'done' : kyc ? 'running' : 'idle';
  // the sanctions proofs: accepted, or a listed party without proof, or a borrowed proof refused at the source
  const listed = has(lines, /listed party obtains no proof|proof made for another party/);
  st.san = listed || (refusal && refusal.status === 'failed') ? 'refused' : has(lines, /accept the sanctions proofs/) || ok(send) ? 'done'
    : st.att === 'done' ? 'running' : 'idle';
  // the EUR ledger: the wrap and the gated send; a refusal there reverts
  st.src = refusal ? (refusal.status === 'failed' ? 'refused' : 'running') : ok(send) ? 'done'
    : wrap || send || has(lines, /^broadcast/) ? 'running' : 'idle';
  // LayerZero: from the gated send to the delivery at arrival
  st.lz = ok(send) ? (deliv || ok(change) ? 'done' : 'running') : 'idle';
  // the SGD ledger: the change and delivery, then the unwrap
  st.dst = ok(change) ? (ok(unwrap) || !live ? 'done' : 'running') : deliv ? 'running' : 'idle';
  // the borrowed-proof case plays no vLEI exchange (the runner's refusal-sanctions mode prints none): not part of it
  if (op === 'lz:refusal-sanctions') { st.id = 'off'; st.att = 'off'; }
  // past a refusal nothing runs: the later stages are not reached
  const order = STAGES.map((s) => s.id);
  const first = order.findIndex((k) => st[k] === 'refused');
  if (first >= 0) {
    for (const k of order.slice(first + 1)) if (st[k] !== 'refused') st[k] = 'off';
  } else if (!live && zone && zone.state !== 'idle') {
    // an ended pass: what still ran is done, or not reached when the pass stopped
    for (const k of order) if (st[k] === 'running') st[k] = zone.state === 'failed' ? 'off' : 'done';
  }
  const at = {
    id: atOf(lines, /checks the Singapore FI|reads it revoked/), att: atOf(lines, /accept the attestations/), san: atOf(lines, /accept the sanctions proofs|listed party/),
    src: send ? send.at || null : refusal ? refusal.at || null : null, lz: deliv ? deliv.at || null : change ? change.at || null : null, dst: change ? change.at || null : null,
  };
  return STAGES.map((s) => ({ ...s, state: st[s.id], at: at[s.id] || null }));
}

const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** The one line the room reads: what runs now, or how the pass ended. now: the page's clock (ms). */
export function nowLine(zone, stages, now) {
  if (!zone || zone.state === 'idle') return { text: 'Ready: run a pass, live on the test networks', tone: 'idle' };
  if (zone.state === 'waiting') return { text: 'Asking the demo host to start the pass', tone: 'run' };
  const by = Object.fromEntries(stages.map((s) => [s.id, s]));
  const refused = stages.find((s) => s.state === 'refused');
  if (refused) {
    const why = { id: 'Refused: the officer’s vLEI is revoked, nothing is sent',
      att: 'Refused: no attestation is signed, nothing is sent', san: by.src.state === 'refused'
        ? 'Refused on the EUR ledger: a proof made for another party'
        : 'A listed party obtains no sanctions proof', src: 'Refused on the EUR ledger: nothing is locked' }[refused.id];
    return { text: why || 'Refused, as intended', tone: zone.state === 'running' ? 'run' : 'ko' };
  }
  if (zone.state === 'failed') return { text: 'The pass stopped: the replay of the last live pass stays available', tone: 'off' };
  if (zone.state === 'done' && by.dst.state === 'done') return { text: 'Delivered: the Singapore FI holds the SGDX', tone: 'ok' };
  if (zone.state === 'done') return { text: 'Pass complete', tone: 'ok' };
  if (by.dst.state === 'running') return { text: 'SGD ledger: changed into SGDX, checked and delivered', tone: 'run' };
  if (by.lz.state === 'running') {
    const sent = by.src.at ? Date.parse(by.src.at) : NaN;
    return { text: `LayerZero carries the compliance passport${Number.isFinite(sent) && now ? `, ${mmss(now - sent)} in flight` : ''}`, tone: 'run' };
  }
  if (by.src.state === 'running') return { text: 'EUR ledger: wrapped, checked by the Policy Wrapper, locked', tone: 'run' };
  if (by.san.state === 'running') return { text: 'The institution screens, the ledger checks the proof', tone: 'run' };
  if (by.att.state === 'running') return { text: 'A verification service signs one attestation per party', tone: 'run' };
  if (by.id.state === 'running') return { text: 'Each FI checks the other’s test vLEI', tone: 'run' };
  return { text: 'Start position, then a dry read before anything is sent', tone: 'run' };
}

/** The transactions in the order they landed, each with its ledger, its explorer link and the marks its receipt carries;
 *  the LayerZero message linked on LayerZero Scan by its source transaction (the scan finds no message by its guid until
 *  it is indexed: measured 2026-11-16 20:05 and 20:07 UTC). meta: hash -> { vlei } read in the receipts. */
export function feedOf(txs, meta, explorer) {
  const rows = [];
  // in the order they landed on their ledgers (the block's time when read), else in the order they were announced
  const ordered = [...(txs || [])].map((t, i) => [t, i]).sort((a, b) => {
    const x = Date.parse(a[0].at || ''), y = Date.parse(b[0].at || '');
    return Number.isFinite(x) && Number.isFinite(y) && x !== y ? x - y : a[1] - b[1];
  }).map(([t]) => t);
  for (const t of ordered) {
    const m = (meta && meta.get && meta.get(t.hash)) || {};
    rows.push({ kind: 'tx', ledger: LEDGER[t.chainId] || 'ledger', call: t.label, hash: t.hash, short: `${t.hash.slice(0, 8)}…${t.hash.slice(-4)}`,
      url: explorer ? explorer(t.hash, t.chainId) : null, status: t.status || 'pending', proofs: (t.proofs || []).length, vlei: !!m.vlei, at: t.at || null });
    if (/^gated send/.test(t.label) && t.status === 'success') {
      const delivered = (txs || []).find((x) => /^(LayerZero delivery|change and delivery)$/.test(x.label) && x.status === 'success');
      rows.push({ kind: 'lz', ledger: 'LayerZero', call: 'compliance passport', hash: t.hash, short: 'LayerZero Scan',
        url: LZ_SCAN + t.hash, status: delivered ? 'delivered' : 'in flight', at: t.at || null, deliveredAt: delivered ? delivered.at || null : null });
    }
  }
  return rows;
}

/** The balance tiles: the five holders a room follows, from the book's tables (reducer.js balanceTables). A tile moves when a
 *  transaction of the pass moved its row; its value is the after read, else before plus the changes landed so far. */
export const TILES = [
  { id: 'payer', role: 'French FI, payer', ledger: 'EUR ledger', match: (r) => /^(payer|fr)$/.test(r.holder) && r.symbol === 'EURX' },
  { id: 'lock', role: 'LayerZero adapter, the lock', ledger: 'EUR ledger', match: (r) => r.holder === 'lock' },
  { id: 'reserve', role: 'Arrival adapter, the reserve', ledger: 'SGD ledger', match: (r) => r.holder === 'reserve' },
  { id: 'pools', role: 'Liquidity pools', ledger: 'SGD ledger', match: (r) => /^(pool|pool-eu|pool-us|eurusd|usdsgd)$/.test(r.holder) },
  { id: 'payee', role: 'Singapore FI, payee', ledger: 'SGD ledger', match: (r) => /^(payee|sg)$/.test(r.holder) && r.symbol === 'SGDX' },
];
const big = (x) => { try { return BigInt(x); } catch { return null; } };
export function tilesOf(tables, format) {
  const rows = (tables || []).flatMap((t) => t.rows);
  return TILES.map((T) => {
    const mine = rows.filter(T.match);
    if (T.id === 'pools') {
      // the pools: what entered (EURX) and what left (SGDX) the route the pass took
      const sum = (sym) => mine.filter((r) => r.symbol === sym && r.moved).reduce((a, r) => a + (big(r.change) || 0n), 0n);
      const dec = (mine[0] && mine[0].decimals) || 18;
      const eurIn = sum('EURX'), sgdOut = sum('SGDX');
      const moved = eurIn !== 0n || sgdOut !== 0n;
      return { ...T, moved, symbol: 'EURX in, SGDX out', value: moved ? `${format(eurIn.toString(), dec)} EURX in` : 'unchanged',
        delta: moved ? `${format((-sgdOut).toString(), dec)} SGDX out` : null, up: null, steps: [] };
    }
    const r = mine[0];
    if (!r) return { ...T, moved: false, symbol: '', value: '…', delta: null, up: null, steps: [] };
    const now = r.after !== null && r.after !== undefined ? r.after : r.before !== null && r.before !== undefined ? ((big(r.before) || 0n) + (big(r.change) || 0n)).toString() : null;
    const ch = big(r.change) || 0n;
    return { ...T, moved: !!r.moved, symbol: r.symbol, value: now === null ? '…' : format(now, r.decimals),
      before: r.before !== null && r.before !== undefined ? format(r.before, r.decimals) : null,
      delta: r.moved && ch !== 0n ? `${ch > 0n ? '+' : '−'}${format((ch > 0n ? ch : -ch).toString(), r.decimals)}` : null, up: ch > 0n ? true : ch < 0n ? false : null,
      steps: r.steps.map((s) => s.label), check: r.check };
  });
}

// ---------- the page ----------

const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hhmmss = (at) => { if (!at) return ''; const d = new Date(at); return Number.isFinite(d.getTime()) ? d.toISOString().slice(11, 19) : ''; };
const SHORT = { 1: 'The French FI pays', 2: 'A listed party', 3: 'A revoked credential' };
const MARK = { idle: '', running: '', done: '✓', refused: '✕', off: '' };
const STATUS = { success: 'ok', failed: 'reverted', pending: 'pending', delivered: 'delivered', 'in flight': 'in flight' };

/** Draws the projection around the page's own drawing. env: { root, stagescroll, zones: [{id, title, n}], click(id), qr(url) }. */
export function mountProjection(env) {
  document.body.classList.add('projection');
  const main = document.querySelector('main');
  const box = document.createElement('section');
  box.className = 'proj';
  box.setAttribute('aria-label', 'projection');
  box.innerHTML = '<div class="pnow" aria-live="polite"><span class="pdot"></span><p class="ptext"></p><div class="pruns" role="group" aria-label="run a pass"></div></div>' +
    `<ol class="prail">${STAGES.map((s, i) => `<li data-stage="${s.id}"><b class="pn">${i + 1}</b><span class="pt">${s.id === 'lz' ? '<img class="lzlogo" src="assets/marks/layerzero-logo-black.svg" alt="LayerZero">' : esc(s.title)}</span><span class="pw">${esc(s.what)}</span><span class="pat"></span></li>`).join('')}</ol>` +
    '<div class="pgrid"><div class="pdraw"></div><aside class="pfeed"><h2>Transactions, as they land</h2><ol class="prows"></ol></aside></div>' +
    '<div class="pbottom"><div class="ptiles"></div><div class="pqr" hidden><div class="pqrc"></div><p></p></div></div>';
  main.insertBefore(box, document.getElementById('after'));
  const draw = box.querySelector('.pdraw');
  draw.appendChild(env.stagescroll);
  // the drawing as large as its cell allows, its ratio kept (the page scales the stage to the box's width)
  const sbox = env.stagescroll.querySelector('.stagebox');
  const size = () => {
    const [w, h] = String(sbox.style.aspectRatio || '1920 / 895').split('/').map(Number);
    const W = Math.max(200, Math.floor(Math.min(draw.clientWidth, draw.clientHeight * (w / h))));
    env.stagescroll.style.width = `${W}px`;
  };
  new ResizeObserver(size).observe(draw);
  size();
  const motion = createMotion(env.stagescroll.querySelector('.stage'));
  const runs = box.querySelector('.pruns');
  runs.innerHTML = env.zones.map((z) => `<button type="button" class="prun${z.n > 1 ? ' twin' : ''}" data-zone="${esc(z.id)}" title="${esc(z.title)}"><b>${z.n}</b> ${esc(SHORT[z.n] || z.title)}</button>`).join('');
  runs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => env.click(b.dataset.zone)));
  const shown = new Map(); // tile id -> value shown, for the count
  let lastQr = '';
  let shownRows = 0;
  return {
    render(p) {
      const z = p.zone;
      const stages = stagesOf(z, p.op);
      const now = nowLine(z, stages, p.replay ? null : Date.now());
      box.dataset.tone = now.tone;
      box.querySelector('.ptext').textContent = now.text;
      runs.querySelectorAll('button').forEach((b) => {
        b.disabled = p.busy;
        b.setAttribute('aria-pressed', String(!!z && p.focus === b.dataset.zone));
      });
      for (const s of stages) {
        const li = box.querySelector(`[data-stage="${s.id}"]`);
        li.className = s.state;
        li.querySelector('.pn').textContent = MARK[s.state] || String(STAGES.findIndex((x) => x.id === s.id) + 1);
        const chainTime = ['src', 'lz', 'dst'].includes(s.id);
        li.querySelector('.pat').textContent = s.at && (chainTime || !p.replay) ? `${hhmmss(s.at)} UTC` : '';
      }
      // the transactions
      const rows = feedOf(z ? z.txs : [], p.meta, p.explorer);
      box.querySelector('.prows').innerHTML = rows.length ? rows.map((r) => `<li class="prow ${r.kind} ${esc(STATUS[r.status] || r.status).replace(/\s/g, '-')}">` +
        `<span class="pl">${r.kind === 'lz' ? '<img class="lzlogo" src="assets/marks/layerzero-logo-black.svg" alt="LayerZero">' : esc(r.ledger)}</span>` +
        `<span class="pc">${esc(r.call)}</span><span class="ps">${esc(STATUS[r.status] || r.status)}${r.kind === 'lz' && r.status === 'in flight' && r.at && !p.replay ? ` ${mmss(Date.now() - Date.parse(r.at))}` : ''}${r.kind === 'lz' && r.deliveredAt && r.at ? ` in ${mmss(Date.parse(r.deliveredAt) - Date.parse(r.at))}` : ''}</span>` +
        `${r.url ? `<a class="ph" href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(r.hash)}">${esc(r.short)} ↗</a>` : `<span class="ph">${esc(r.short)}</span>`}` +
        `<span class="pm">${r.proofs ? '<i>proof verified</i>' : ''}${r.vlei ? '<i>vLEI relied upon</i>' : ''}${r.at ? `<time>${hhmmss(r.at)} UTC</time>` : ''}</span></li>`).join('')
        : `<li class="pempty">${!z || z.state === 'idle' ? 'Each transaction of the pass lands here, with its explorer link'
          : z.state === 'running' || z.state === 'waiting' ? 'No transaction yet: the checks run off chain first' : 'No transaction: nothing was sent on chain'}</li>`;
      // the newest row in view when the list is longer than its box
      const list = box.querySelector('.prows');
      if (rows.length !== shownRows) { shownRows = rows.length; list.scrollTop = list.scrollHeight; }
      // the QR code of the latest transaction, for the room's phones
      const last = [...rows].reverse().find((r) => r.kind === 'tx' && r.url);
      const qr = box.querySelector('.pqr');
      if (last && env.qr && last.url !== lastQr) {
        lastQr = last.url;
        const svg = env.qr(last.url);
        if (svg) { qr.querySelector('.pqrc').innerHTML = svg; qr.querySelector('p').textContent = `${last.call}, ${last.ledger}: scan to open it on the explorer`; qr.hidden = false; }
      } else if (!last) { qr.hidden = true; lastQr = ''; }
      // the balances
      const tiles = tilesOf(p.tables, p.format);
      box.querySelector('.ptiles').innerHTML = tiles.map((t) => `<div class="ptile${t.moved ? ' moved' : ''}${shown.has(t.id) && shown.get(t.id) !== t.value && t.moved ? ' flash' : ''}" data-tile="${t.id}">` +
        `<span class="pr">${esc(t.role)}</span><span class="pv">${esc(t.value)}${t.symbol && t.id !== 'pools' ? ` <small>${esc(t.symbol)}</small>` : ''}</span>` +
        `<span class="pd${t.up === true ? ' up' : t.up === false ? ' down' : ''}">${esc(t.delta || (p.tables && p.tables.length ? 'no change' : ''))}</span>` +
        `<span class="pb"${t.steps && t.steps.length ? ` title="${esc(t.steps.join(', '))}"` : ''}>${t.before ? `before ${esc(t.before)}` : esc(t.ledger)}</span></div>`).join('');
      for (const t of tiles) shown.set(t.id, t.value);
      // the motion: a token travels where each transaction landed; the passport loops while LayerZero carries it
      motion.update(z, stages, p.tables, p.format, p.replay);
    },
  };
}

// ---------- the motion on the drawing (the film's grammar: the token moves to the contract that just acted) ----------
// Paths in the stage's units of the Enforcement view (scene-corridor.js: chips at y 160 to 356 and 420 to 616, the payer
// at x 130, the payee at x 1770, the actors' row at y 700; the arrows « instr », « lz » and « deliver »).
export const FLIGHTS = {
  wrap: { path: 'M182 640 L130 600 V230 H560', from: 'payer' },
  'gated send and lock': { path: 'M600 230 H1260', from: 'payer' },
  'LayerZero delivery': { path: 'M1390 356 V374 H830 V470', pass: true },
  'change and delivery': { path: 'M840 470 H1560 L1745 518 V640', from: 'pool' },
  unwrap: { path: 'M1770 650 L1820 640', from: 'payee' },
};
/** The text of the token a transaction carries: its amount read in the balance tables (the change it made on the row it
 *  moved first), else its name. */
export function tokenText(label, tables, format) {
  const want = { wrap: ['wEURX', true], 'gated send and lock': ['EURX', true], 'change and delivery': ['wSGDX', true], unwrap: ['SGDX', true] }[label];
  if (label === 'LayerZero delivery') return 'compliance passport';
  if (!want) return label;
  for (const t of tables || []) for (const r of t.rows) {
    if (r.symbol !== want[0]) continue;
    const s = (r.steps || []).find((x) => x.label === label && (want[1] ? !String(x.change).startsWith('-') : true));
    if (s && format) return `${format(String(s.change).replace(/^-/, ''), r.decimals)} ${want[0]}`;
  }
  return label;
}
function createMotion(stage) {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!stage) return { update() {} };
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'pmotion'); svg.setAttribute('width', '1920'); svg.setAttribute('height', '1080'); svg.setAttribute('viewBox', '0 0 1920 1080');
  stage.appendChild(svg);
  const seen = new Set();
  let loop = null;
  const token = (text, pass) => {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', `tok${pass ? ' pass' : ''}`);
    const w = Math.max(120, text.length * 14 + 40);
    g.innerHTML = `<rect x="${-w / 2}" y="-24" width="${w}" height="48" rx="24"/><text x="0" y="9" text-anchor="middle">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`;
    svg.appendChild(g);
    return g;
  };
  const fly = (d, text, pass, ms, keep) => new Promise((done) => {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d); path.setAttribute('fill', 'none');
    svg.appendChild(path);
    const L = path.getTotalLength(), g = token(text, pass), t0 = performance.now();
    const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms), p = path.getPointAtLength(L * (reduced ? 1 : ease(k)));
      g.setAttribute('transform', `translate(${p.x} ${p.y})`);
      g.style.opacity = String(k > 0.85 && !keep ? Math.max(0, (1 - k) / 0.15) : 1);
      if (k < 1 && !reduced) requestAnimationFrame(step); else { path.remove(); if (!keep) g.remove(); done(g); }
    };
    requestAnimationFrame(step);
  });
  return {
    update(z, stages, tables, format) {
      if (!z || z.state === 'idle') { seen.clear(); svg.innerHTML = ''; loop = null; return; }
      for (const t of z.txs || []) {
        if (t.status !== 'success' || seen.has(t.hash) || !FLIGHTS[t.label]) continue;
        seen.add(t.hash);
        void fly(FLIGHTS[t.label].path, tokenText(t.label, tables, format), FLIGHTS[t.label].pass, 1800, false);
      }
      // while LayerZero carries the message, the passport runs the arc again and again
      const lz = stages.find((s) => s.id === 'lz');
      if (lz && lz.state === 'running' && !loop && !reduced) {
        loop = true;
        const again = () => { if (!loop) return; void fly(FLIGHTS['LayerZero delivery'].path, 'compliance passport', true, 2600, false).then(() => { if (loop) setTimeout(again, 300); }); };
        again();
      } else if (!lz || lz.state !== 'running') loop = null;
    },
  };
}
