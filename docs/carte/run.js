// The runtime of the Les gardiennes map on PC-pc, adapted from settlement-node apps/bank/public/concept/carte/run.js (2026-11-06).
// What differs: the service's lines arrive as { type: 'run' } and { type: 'run-done' } on /api/events, mapped here to the
// reducer's events; a run's transactions are read from its repo (GET /api/repo/<id>: the records stamped after the zone's
// first line), not from the lines. Original header:
// The runtime of the project maps. A click on a zone POSTs its operation to the node (POST /api/run/<op>, 202 then the
// steps as DEMO_RUN events on the streams events, au/events and ph/events); the pure reducer (reducer.js, witness
// run.test.mjs) turns the events into zone states and the transaction hashes into explorer links; when a zone ends, the page
// reads its requests (/api/demo/replay) and the positions that moved (/api/demo/balances, read before and after). One run
// at a time on the node: clicks queue, a 409 is a wait. ?mock replays recorded runs (mock.js) without calling the node.
import { initialState, reduce, activeToPost, transfersOf, balanceTables as bookTables, formatUnits, proofsOf, rejectionOf, explorerUrl, TRANSFER_TOPIC } from './reducer.js';
import { stepOfRun, legTxs, storyRefusal, furtherHandling, viewLight, viewOfRun } from './run-view.js';
import { isMock, postOutcome, replayHref, lzTxs, shouldAskPlatform, platformReply, PLATFORM_ORIGIN, RELAY_WAIT_MS, platformOrigin, followAsk, followActions, mapStepMessage, recordedFields, recordedTxLabel, recordedChecks } from './live.js';
import { ledgerStateOf, flowOf, SPEC_2D } from './ledger-state.js';
import { pcAdapter } from './step-event.js';
import { projectionOn, mountProjection } from './projection.js';

const params = new URLSearchParams(location.search);
const ROOT = location.pathname.replace(/concept(\/.*)?$/, ''); // the node root, '/' on settlement.shared-ledger.eu
// /concept/repo, /concept/repo-close and /concept/repo-liquidation: one map, two scenes (2D one ledger; ?v=2c two ledgers)
// /concept/corridor (or ?v=lz): PC, cross-chain programmable compliance with LayerZero, GLEIF and the demo, played live through the PC
// service (lz:<mode>, server/src/lz-pass.ts) since 2026-11-10 (owner, prompt 15); ?mock, a 403 of the guard or a 503 (no
// runner on the host) gives the replay of the published passes
// /concept/payment (?v=1a or 1b): the cross-border payment with Chainlink and vLEI in the storyboard's views (owner,
// 2026-11-12, docs/DESIGN-pc-maps-storyboard-views.md), scene-payment.js
const UC = /\/concept\/payment\b/.test(location.pathname) || ['1a', '1b'].includes(params.get('v')) ? 'payment'
  : /\/concept\/corridor\b/.test(location.pathname) || params.get('v') === 'lz' ? 'corridor' : params.get('v') === '2c' ? 'repo2c' : 'repo';
// the storyboard's views when the map has them (pc-views.js): one diagram per variant, a step toggle, the contracts opened;
// the repo map's variants 2A to 2D (Q2) replace its two film scenes, ?v=2c still opens the two-ledger case
const STORY = (window.STORY || {})[UC === 'repo2c' ? 'repo' : UC] || null;
// the ledger view's grammar (owner, 2026-11-13: the PC maps drawn as the ledger view's settlement views, views-bridge.js), else the storyboard's views
const LEDGER_GRAMMAR = !!(STORY && STORY.variants[0].pre);
const VIEWS = window.PCV; // the storyboard's builder (pc-views.js) retired the same day
let variant = STORY ? (STORY.variants.find((v) => v.id === params.get('v')) || STORY.variants.find((v) => v.default) || STORY.variants[0]).id : null;
const vdef = () => (STORY ? STORY.variants.find((v) => v.id === variant) : null);
// a story's zones and whole-flow cards, per variant: zones of the reducer, ids carried by their variant
const STORY_ZONES = STORY ? STORY.variants.flatMap((v) => v.zones.map((z) => ({ ...z, id: `${v.id}-${z.id}`, variant: v.id }))
  // a card of the agentic layout only (the corridor's lz:agent, started by the platform's agent): kept out of the others
  .concat((v.cards || []).filter((c) => !c.agentOnly || params.get('layout') === 'agent').map((c) => ({ ...c, id: `${v.id}-card-${c.op.replace(/:/g, '-')}`, card: true, variant: v.id })))) : null;
const MOCK = isMock(location.search);
const MOCK_BAG = window.MOCK || {}; // the replay's mock data loads only in the test fixtures and the replay build; the live map runs without it
const MOCK_OPS = UC === 'payment' ? MOCK_BAG.opsPay : UC === 'repo2c' ? MOCK_BAG.ops2c : UC === 'corridor' ? MOCK_BAG.opsLz : MOCK_BAG.ops;
// a story's variant names its replay set (variant.mock: a key of MOCK_BAG), else the map's
const opsOf = (def) => (STORY && def && def.variant ? MOCK_BAG[(STORY.variants.find((v) => v.id === def.variant) || {}).mock] : null) || MOCK_OPS;
// the film scenes (scene-repo.js, scene-repo-2c.js, scene-corridor.js) retired on 2026-11-13 (owner, step G of prompt 10)
const scene = { ...STORY, zones: STORY_ZONES.filter((z) => !z.card), chains: STORY.variants[0].chains };
const RECORDED = STORY ? STORY.recorded : null; // the replay's date, said in the mode chip
const ALL = STORY_ZONES;
const zonesById = Object.fromEntries(ALL.map((z) => [z.id, z]));
const [Y0, Y1] = scene.view || [210, 900], H = Y1 - Y0; // the window on the stage the page shows
const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (h) => `${h.slice(0, 10)}…${h.slice(-4)}`;
// the node writes its lines with middle dots and its refusals with long dashes: the page shows commas and colons
// a map in the storyboard's views names its ledgers by role (owner, 2026-11-11), the service's and the runner's lines too
const BY_ROLE = [[/\bArbitrum Sepolia\b/g, 'the SGD jurisdictional ledger'], [/\b(Ethereum )?Sepolia\b/g, 'the EUR jurisdictional ledger'],
  [/\bHoodi\b/g, 'the International ledger'], [/\bthe Shared Ledger\b|\bShared Ledger\b/g, 'the Shared ledger testnet'], [/\bthe SGD Testnet\b|\bSGD Testnet\b/g, 'the SGD testnet']];
const FILM_WORDS = [[/\b(\d+|two|three) Party Packets\b/g, 'the party details of $1 parties'], [/\bParty Packets?\b/g, 'party details'],
  [/\bIdentity Manager\b/g, 'Identity Management']];
const plain = (s) => {
  let t = String(s ?? '').replace(/ \u00b7 /g, ', ').replace(/\s*\u2014\s*/g, ': ');
  for (const [re, w] of BY_ROLE) t = t.replace(re, w);
  // render 9's words on the ledger view's grammar (owner, G1 of 2026-11-13): the service's lines keep the storyboard's
  if (LEDGER_GRAMMAR) for (const [re, w] of FILM_WORDS) t = t.replace(re, w);
  return t.replace(/\bthe the\b/g, 'the').replace(/^the /, 'The ');
};

let state = initialState(ALL);
let focus = null;
const before = {}; // positions read before each zone's run
const read = new Set(); // zones whose requests were read after their run
let retryAt = 0; // after a 409: no new post before this time, unless the run in flight ends first
let busyZone = null; // the zone whose post answered 409: « one pass at a time » until it is accepted
const doneTxs = new Map(); // runId -> the transactions of a corridor pass, from the service's run-done detail
const gen = {}; // a zone's run generation: records read for an older run never land on a newer one
const reasons = {}; // why the chain refused, read in the zone's records or its last line
let lastActivity = Date.now();
const IDLE_RESET_MS = 5 * 60 * 1000; // a booth page left alone comes back to rest for the next visitor

// ---------- the page ----------

// the tab carries the name of the platform's Projects entry, which is the delivered film's name (owner, 2026-11-22, aiko-academy
// docs/harmonise-names/canonical.json); Les Gardiennes without the PC prefix (owner, 2026-11-17)
const TAB = { payment: 'PC, cross-border payment with Chainlink and vLEI', repo: 'Les Gardiennes: tokenised repo',
  repo2c: 'Les Gardiennes: tokenised repo', corridor: 'PC, cross-chain programmable compliance' };
document.title = TAB[UC] || `PC ${scene.title} map`;
document.getElementById('series').textContent = 'PC';
document.getElementById('title').innerHTML = `${esc(scene.title)}<span>${esc(scene.subtitle)}</span>`;
const mode = document.getElementById('mode');
const LIVE_TEXT = `live on ${vdef().chains}, demo tokens`;
mode.textContent = !MOCK ? LIVE_TEXT : UC === 'corridor' ? `replay of testnet passes of ${MOCK_BAG.lzRecorded}, the page sends nothing`
  : `replay of recorded testnet runs${RECORDED ? ` of ${RECORDED}` : ''}, nothing sent to the service`;
if (!MOCK) mode.classList.add('off');

const stage = document.getElementById('stage');
const S = VIEWS.build(stage, STORY);
const box = document.getElementById('stagebox');
box.style.aspectRatio = `1920 / ${H}`;
const fit = () => { const k = box.clientWidth / 1920; stage.style.transform = `scale(${k}) translateY(-${Y0}px)`; };
new ResizeObserver(fit).observe(box); fit();

const pct = (x, w) => `${(x / w) * 100}%`;
const zoneLayer = document.getElementById('zones');
zoneLayer.innerHTML = scene.zones.map((z, i) => {
  const [x, y, w, h] = z.box, [nx, ny] = z.num || [x, y];
  const n = (z.variant ? scene.zones.filter((q) => q.variant === z.variant).indexOf(z) : i) + 1;
  return `<button class="zone" data-zone="${z.id}" aria-label="${n}. ${esc(z.title)}" style="left:${pct(x, 1920)};top:${pct(y - Y0, H)};width:${pct(w, 1920)};height:${pct(h, H)}">` +
    `<span class="num" style="left:${pct(nx - x, w)};top:${pct(ny - y, h)}">${n}</span><span class="hint" style="left:calc(${pct(nx - x, w)} + 22px);top:${pct(ny - y, h)}">${esc(z.title)}</span></button>` +
    `<div class="ztx" data-tx="${z.id}" style="left:${pct(z.tx[0], 1920)};top:${pct(z.tx[1] - Y0, H)}"></div>`;
}).join('');
zoneLayer.querySelectorAll('.zone').forEach((b) => b.addEventListener('click', () => click(b.dataset.zone)));
zoneLayer.insertAdjacentHTML('beforeend', '<div id="slots"></div>');
const slotLayer = document.getElementById('slots');

// ---------- the storyboard's views: the step toggle, the variants, the initiation link ----------
let view = STORY ? (VIEWS.STEPS.some(([k]) => k === params.get('view')) ? params.get('view') : VIEWS.STEPS[0][0]) : null;
let autoView = true; // a run in focus shows its step until the visitor picks one
const viewbar = document.getElementById('viewbar');
function setView(v, auto) {
  view = v;
  if (!auto) autoView = false;
  VIEWS.setStep(S, v);
  viewbar.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
}
function setVariant(id) {
  if (!STORY || id === variant) return;
  variant = id;
  VIEWS.setVariant(S, id);
  document.getElementById('variants').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.variant === id)));
  headStory();
}
function headStory() {
  const v = vdef();
  document.getElementById('after').textContent = v.after || `after the storyboard\u2019s \u00ab ${v.viewTitle} \u00bb`;
  // Q1 of the settlement maps (2026-11-12): the console's own pre-filled initiation page, in a new tab
  const a = document.getElementById('initiate');
  // a variant whose case has no form in the console (the corridor runs from the map only) shows no initiation link
  a.hidden = !v.console;
  if (v.console) { a.href = `${ROOT.replace(/pc-ui\/$/, '')}pc-ui/${v.console.path}`; a.title = `${v.console.name}: the form opens with demo values`; }
  if (!MOCK) mode.textContent = `live on ${v.chains}, demo tokens`;
  document.querySelectorAll('.step[data-step]').forEach((li) => { li.hidden = zonesById[li.dataset.step].variant !== variant; });
  document.querySelectorAll('.step[data-static]').forEach((li) => { li.hidden = li.dataset.static !== variant; });
}
if (STORY) {
  const foot = document.querySelector('.foot');
  if (foot) foot.innerHTML = STORY.foot ? `<span>${esc(STORY.foot)}</span>` : '<span>Testnets only: demo tokens, demo amounts, no real money.</span><span>Each transaction opens on its ledger\u2019s explorer.</span><span>After the the authority storyboard of the use case; the contracts, proofs and balances are ours, live.</span>';
  viewbar.hidden = false;
  document.getElementById('under').hidden = false;
  viewbar.querySelector('.toggle').innerHTML = VIEWS.STEPS.map(([k, label]) => `<button type="button" data-view="${k}" aria-pressed="${k === view}">${label}</button>`).join('');
  viewbar.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { setView(b.dataset.view, false); render(); }));
  const vs = document.getElementById('variants');
  vs.innerHTML = STORY.variants.map((v) => `<button type="button" data-variant="${esc(v.id)}" aria-pressed="${v.id === variant}">${esc(v.label)}</button>`).join('');
  vs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { setVariant(b.dataset.variant); autoView = false; render(); }));
  VIEWS.setVariant(S, variant);
  setView(view, true);
  // render 9 (FACTS R07, R08): who built the demo, and on what, under the title
  if (STORY.credit) document.getElementById('title').insertAdjacentHTML('afterend', `<p class="credit">${STORY.credit.map((c, i) => `<span class="${i ? 'test' : 'by'}">${esc(c)}</span>`).join('')}</p>`);
  // Reporting, the R of STAR: the records under the map
  if (LEDGER_GRAMMAR) document.querySelector('#rep summary').insertAdjacentHTML('afterbegin', '<b class="tagpill" title="STAR: Reporting">R</b> ');
}

const steps = document.getElementById('steps');
// the number a zone shows: its rank among its variant's zones
const rankOf = (z) => (z.variant ? scene.zones.filter((x) => x.variant === z.variant) : scene.zones).findIndex((x) => x.id === z.id) + 1;
steps.innerHTML = ALL.map((z) =>
  `<li class="step${z.twin ? ' refusedtwin' : ''}${z.card ? ' card' : ''}" data-step="${z.id}"><header><span class="n">${z.card ? '\u21bb' : rankOf(z)}</span><h2>${esc(z.title)}</h2></header>` +
  `<p>${esc(z.what)}</p><div class="state"></div><div class="txs"></div><table class="moves"></table>` +
  `<button class="go" type="button">Run</button><details hidden><summary>node log</summary><ol></ol></details></li>`).join('');
steps.querySelectorAll('[data-step] button.go').forEach((b) => b.addEventListener('click', () => click(b.closest('[data-step]').dataset.step)));
// the refusals the film names that this page does not run (owner, Q4 of 2026-11-13): one card, the recorded passes, no Run
for (const v of STORY ? STORY.variants : []) {
  const a = v.alsoRefused;
  if (!a) continue;
  steps.insertAdjacentHTML('beforeend', `<li class="step card static" data-static="${esc(v.id)}"${v.id === variant ? '' : ' hidden'}><header><span class="n">+</span><h2>${esc(a.title)}</h2></header><p>${esc(a.what)}</p><ul class="recorded">` +
    a.rows.map((r) => { const u = r.tx && explorerUrl(r.tx.hash, r.tx.chainId);
      return `<li>${esc(r.what)} <span class="when">${esc(r.when)}</span>${u ? ` <a href="${esc(u)}" target="_blank" rel="noopener" title="${esc(r.tx.hash)}">${esc(short(r.tx.hash))} \u2197</a>` : ''}</li>`; }).join('') + '</ul></li>');
}

// ---------- the projection (prompt 21, owner 2026-11-16): one screen for a conference room, the corridor only ----------
// on with ?projection=1 or the view bar's button (remembered on this browser), off with ?projection=0
let PROJ = null;
// never beside an agent (?layout=agent): a projection remembered from a talk would draw under the ledger view (owner's
// screen, 2026-11-23 19:5x UTC: the stages, the passes and the balances of the projection below the corridor's ledger)
if (UC === 'corridor' && params.get('layout') !== 'agent') {
  let stored = null;
  try { stored = localStorage.getItem('pc-projection'); } catch { /* no storage: the address decides */ }
  const on = projectionOn(location.search, stored);
  document.querySelector('.viewbar .vbend').insertAdjacentHTML('beforeend', `<button type="button" class="projbtn" aria-pressed="${on}" title="One screen for a room: the stages, the transactions and the balances beside the drawing">Projection</button>`);
  document.querySelector('.projbtn').addEventListener('click', () => {
    try { localStorage.setItem('pc-projection', on ? '0' : '1'); } catch { /* the address carries it */ }
    const q = new URLSearchParams(location.search);
    q.set('projection', on ? '0' : '1');
    location.replace(`${location.pathname}?${q.toString().replace(/=(&|$)/g, '$1')}`);
  });
  if (on) {
    let qr = null;
    try { ({ qrSvg: qr } = await import('./vendor/qrcode.js')); } catch { /* no QR code: the links stay */ }
    PROJ = mountProjection({ stagescroll: document.getElementById('stagescroll'), click, qr,
      zones: scene.zones.filter((z) => z.variant === variant).map((z) => ({ id: z.id, title: z.title, n: rankOf(z) })) });
  }
}

const LABEL = { idle: '', waiting: 'waiting for the node', running: 'running on the node', done: 'done', refused: 'refused on chain, as intended', failed: 'stopped' };
if (UC === 'corridor') Object.assign(LABEL, { waiting: 'waiting for the demo host', running: 'running on the demo host' });
// on PC-pc the wraps, unwraps, approvals and market authorisations stand around the legs: in the card, under their own
// caption (an unwrap listed among the legs read as one more leg: platform witness, 2026-11-07)
// the chain is the witness of every transaction the page shows (measured live 2026-11-06: the node reported three
// reverted settlements as settled): each receipt is read on its chain, from the browser, and shown beside its link
// a mined receipt: its status, its ERC-20 Transfer logs (the balance tables) and its proof verifications (PolicyRunComplete,
// reducer.js proofsOf); a reverted one also gets the policy that refused it, by replaying its call at the block before
// (eth_call; the engine's PolicyRunRejected, reducer.js rejectionOf). null while not mined, 'limited' on a 429.
const RPC = {
  560048: 'https://rpc.hoodi.ethpandaops.io',
  // the corridor's two public testnets, CORS open (measured 2026-11-06): Sepolia through Tenderly's public gateway
  // (publicnode answers null for a receipt of October), Arbitrum Sepolia through publicnode
  11155111: 'https://sepolia.gateway.tenderly.co',
  421614: 'https://arbitrum-sepolia-rpc.publicnode.com',
  // the explorers' JSON-RPC, not their REST API: the REST API answers 404 until it has indexed a fresh transaction, and
  // the browser prints each 404 as a console error (two on the 2C live run of 2026-11-06); the RPC answers null
  6565: 'https://explorer.shared-ledger.eu/api/eth-rpc',
  7020: 'https://explorer.sgd.cbdc-testnet.com/api/eth-rpc', // CORS open, measured 2026-11-12
};
async function rpc(chainId, method, params) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  const x = await fetch(RPC[chainId], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  if (x.status === 429) return { limited: true };
  return x.ok ? await x.json() : {};
}
async function readReceipt(chainId, h) {
  const r = await rpc(chainId, 'eth_getTransactionReceipt', [h]);
  if (r.limited) return 'limited';
  const rc = r && r.result;
  if (!rc || !rc.status) return null;
  const out = { st: rc.status === '0x1' ? 'success' : 'failed', transfers: transfersOf(rc.logs), proofs: proofsOf(rc.logs), rejection: null, logs: rc.logs || [], chainId, block: rc.blockNumber ? Number(BigInt(rc.blockNumber)) : undefined };
  // the projection's marks (prompt 21): the vLEI record a gated transfer leaves, and the block, to find the LayerZero delivery
  META.set(h, { vlei: (rc.logs || []).some((l) => l.topics && l.topics[0] === VLEI_TOPIC), block: rc.blockNumber ? Number(BigInt(rc.blockNumber)) : null });
  if (PROJ && rc.blockNumber) {
    try { const b = (await rpc(chainId, 'eth_getBlockByNumber', [rc.blockNumber, false])).result; if (b && b.timestamp) TX_AT.set(h, new Date(Number(BigInt(b.timestamp)) * 1000).toISOString()); } catch { /* the announcement's time stays */ }
  }
  if (out.st === 'failed') {
    try {
      const tx = (await rpc(chainId, 'eth_getTransactionByHash', [h])).result;
      if (tx && tx.blockNumber) {
        const call = { from: tx.from, to: tx.to, data: tx.input, gas: tx.gas, value: tx.value };
        const c = await rpc(chainId, 'eth_call', [call, '0x' + (Number(BigInt(tx.blockNumber)) - 1).toString(16)]);
        out.rejection = rejectionOf(c && c.error && c.error.data);
      }
    } catch { /* the reason stays unknown; the status is the witness */ }
  }
  return out;
}
// VleiReliedUpon(address,bytes16,address,bytes20,uint8,bytes32,bytes32,bytes32,bytes32,uint64,(bytes32,uint8,bytes32,bytes32),address)
// (test-layerzero/VleiAttestationPolicy.sol): a gated transfer that relied on a vLEI attestation records it
const VLEI_TOPIC = '0xa8fb2566724396e54bf36ca170d6fe3205325a274dd4de8381e680bbddd85034';
const META = new Map(); // hash -> { vlei, block }, read in its receipt
const TX_AT = new Map(); // hash -> when the runner announced it (the service's event time), or its block's time
const RECEIPTS = Object.fromEntries(Object.keys(RPC).map((k) => [k, (h) => readReceipt(Number(k), h)]));
// the public Hoodi RPC limits its callers (six 429 answers on a burst replay of 2D, measured 2026-11-06): a final receipt
// never changes, so it is kept per hash for the page's life; reads go one at a time, spaced, the gap doubling on a 429
const FINAL = new Map(); // hash -> { st: 'success' | 'failed', transfers, proofs, rejection }
const asked = new Map(); // hash -> when its read was queued; a pending one (not mined yet) is queued again after 8 s
const reads = [], queued = new Set();
let reading = false, gap = 350;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const receiptAction = (hash, f) => ({ type: 'receipt', hash, status: f.st, transfers: f.transfers, proofs: f.proofs, rejection: f.rejection });
async function drainReads() {
  if (reading) return;
  reading = true;
  while (reads.length) {
    const t = reads.shift();
    let st = null;
    try { st = await RECEIPTS[t.chainId](t.hash); } catch { st = null; }
    if (st === 'limited') { gap = Math.min(gap * 2, 16000); reads.push(t); }
    else {
      queued.delete(t.hash);
      if (st) { gap = 350; FINAL.set(t.hash, st); dispatch(receiptAction(t.hash, st)); postReceipt(t.hash, st); for (const z of Object.values(state.zones)) if (z.txs.some((x) => x.hash === t.hash)) maybeBalances(z.id); void findDelivery(t); } else setTimeout(render, 8500);
    }
    await pause(gap);
  }
  reading = false;
}
function readReceipts() {
  const known = new Set();
  for (const z of Object.values(state.zones)) for (const t of z.txs) {
    if (t.status || !RECEIPTS[t.chainId]) continue;
    if (FINAL.has(t.hash)) { known.add(t.hash); continue; }
    const at = asked.get(t.hash);
    if (queued.has(t.hash) || (at && Date.now() - at < 8000)) continue;
    asked.set(t.hash, Date.now());
    queued.add(t.hash);
    reads.push(t);
  }
  for (const h of known) dispatch(receiptAction(h, FINAL.get(h)));
  void drainReads();
}
// The LayerZero delivery at arrival (prompt 21, measured 2026-11-16: the executor's transaction 0xed06...d727 released the
// reserve's EURX into the reception wrapper, 78 blocks before the change and delivery; the runner does not announce it, so
// the reserve's row read 0). The chain says it: the reserve's Transfer to the reception wrapper, latest in the window of
// blocks before the change and delivery. One pass at a time, so the latest is this pass's.
async function findDelivery(t) {
  const d = STORY && vdef().lzDelivery;
  if (!d || t.chainId !== d.chainId || !/^change and delivery$/.test(t.label || '')) return;
  const zone = Object.values(state.zones).find((z) => z.txs.some((x) => x.hash === t.hash));
  const block = (META.get(t.hash) || {}).block;
  if (!zone || !block || zone.txs.some((x) => x.label === 'LayerZero delivery')) return;
  const pad = (a) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
  try {
    const r = await rpc(d.chainId, 'eth_getLogs', [{ address: d.token, fromBlock: `0x${Math.max(0, block - d.window).toString(16)}`, toBlock: `0x${block.toString(16)}`, topics: [TRANSFER_TOPIC, pad(d.from), pad(d.to)] }]);
    const last = ((r && r.result) || []).filter((l) => Number(BigInt(l.blockNumber)) <= block).at(-1);
    if (!last || !state.zones[zone.id]) return;
    dispatch({ type: 'txs', zone: zone.id, txs: [{ hash: last.transactionHash, chainId: d.chainId, label: 'LayerZero delivery' }] });
  } catch { /* the delivery stays unnamed; the reserve's row says another movement touched it */ }
}
const mark = (t) => (t.status === 'success' ? '<b class="rs ok">ok</b>' : t.status === 'failed' ? '<b class="rs ko">reverted</b>' : '');
// under their caption, the bridge legs drop the word: « EUR deposit, Shared Ledger to Hoodi »
const txLink = (t, cls) => `<span class="txrow">${txAnchor(t, cls)}${mark(t)}</span>`;
const txAnchor = (t, cls) => t.url
  ? `<a class="${cls}${t.label === 'refusal' ? ' red' : ''}" href="${esc(t.url)}" target="_blank" rel="noopener" title="${esc(t.hash)}"><i>${esc(cls === 'bridge' ? t.label.replace(' bridge', '') : t.label)}</i>${esc(short(t.hash))} \u2197</a>`
  : `<span class="${cls} nolink" title="${esc(t.hash)}"><i>${esc(t.label)}</i>${esc(short(t.hash))} (chain not named yet)</span>`;
function render() {
  queueMicrotask(readReceipts);
  const st = Object.fromEntries(Object.values(state.zones).map((z) => [z.id, z.state]));
  // the level tells the story of the zone in focus: a refused twin is drawn alone, never beside earlier successes
  // on PC-pc the refused « anyone » acts on an open position: the level keeps it; a refusal shows only in focus, and the
  // two endings (the liquidation, the close) exclude each other on the level; the cards keep the whole history
  const ENDINGS = ['fi', 'close'];
  const lv = Object.fromEntries(Object.keys(st).map((k) => [k,
    (zonesById[k].twin && k !== focus) || (ENDINGS.includes(k) && ENDINGS.includes(focus) && k !== focus) ? 'idle' : st[k]]));
  renderStory();
  const allIdle = Object.values(st).every((s) => s === 'idle');
  for (const z of Object.values(state.zones)) {
    const def = zonesById[z.id];
    const btn = zoneLayer.querySelector(`[data-zone="${z.id}"]`);
    // a story's refusal at evaluation ends « done » for the reducer (no transaction): the page says refused
    const evalRefused = STORY && ['done', 'refused'].includes(z.state) && storyRefusal(z.lines);
    // the reducer marks a run refused on any « refused at evaluation » line; a story card that went on to liquidate or close
    // ended done (run-view.js storyRefusal)
    const shownState = STORY && z.state === 'refused' && !evalRefused && !z.reverted && !reasons[z.id] ? 'done' : z.state;
    if (btn) {
      btn.className = `zone ${evalRefused ? 'refused' : shownState === 'done' ? 'done' : lv[z.id]}${allIdle && z.id === scene.zones[0].id ? ' start' : ''}`;
      if (STORY) btn.style.display = def.variant === variant && (LEDGER_GRAMMAR ? VIEWS.viewOf(def.step) : def.step) === view ? '' : 'none';
    }
    // on the level: the deciding transactions of the zone in focus; every link, bridges included, stays in its step
    const main = z.txs, bridges = [];
    // a scene may name the deciding links its level shows (levelTxs); the card keeps every link; a story shows its links
    // on their contracts (slots), not under the zone
    const ztx = zoneLayer.querySelector(`[data-tx="${z.id}"]`);
    if (ztx) ztx.innerHTML = '';
    const li = steps.querySelector(`[data-step="${z.id}"]`);
    li.className = `step ${evalRefused ? 'refused' : shownState}${def.twin ? ' refusedtwin' : ''}${def.card ? ' card' : ''}${allIdle && z.id === scene.zones[0].id ? ' start' : ''}`;
    const last = z.lines.filter((l) => l.text && l.text !== 'done').at(-1);
    let txt = LABEL[shownState];
    if (z.state === 'waiting' && state.active && state.active.zone !== z.id) txt = UC === 'corridor' ? 'queued: one pass at a time' : 'queued: one run at a time on the node';
    if (z.state === 'waiting' && busyZone === z.id) txt = 'one pass at a time: another pass is running, this one starts after it';
    if ((z.state === 'running' || z.state === 'failed') && last) txt = plain(last.text);
    if ((z.state === 'done' || z.state === 'refused') && read.has(z.id) && !z.txs.length && def.offchain) txt = def.offchain;
    if (shownState === 'refused') txt = reasons[z.id] ? reasons[z.id] : z.reverted ? (def.twin ? 'refused on chain: the settlement reverted' : 'reverted on chain') : txt;
    if (evalRefused) txt = reasons[z.id] || `refused at evaluation: ${evalRefused}; nothing reached the Policy Wrapper, nothing on chain`;
    else if (STORY && z.state === 'done' && furtherHandling(z.lines)) txt = 'further handling: a compliance officer approves before anything is presented; nothing on chain';
    if (LEDGER_GRAMMAR && read.has(z.id) && (reasons[z.id] || shownState === 'refused' || evalRefused) && unchanged(z)) txt += '; balances unchanged';
    li.querySelector('.state').textContent = txt;
    li.querySelector('.txs').innerHTML = main.map((t) => txLink(t, '')).join('') +
      (bridges.length ? `<b class="cap">around the legs: wraps and approvals</b>${bridges.map((t) => txLink(t, 'bridge')).join('')}` : '');
    li.querySelector('.moves').innerHTML = (z.moves || []).map((m) =>
      `<tr><td>${esc(m.actor)}</td><td>${esc(m.token)}</td><td class="v">${(m.delta > 0 ? '+' : '') + m.delta.toLocaleString('en-US', { maximumFractionDigits: 6 })}</td></tr>`).join('');
    const busy = z.state === 'waiting' || z.state === 'running';
    const go = li.querySelector('button.go');
    go.disabled = busy;
    const verb = MOCK ? 'Replay' : 'Run';
    go.textContent = busy ? (z.state === 'running' ? 'Running' : 'Waiting') : (z.state === 'idle' ? verb : `${verb} again`);
    const det = li.querySelector('details');
    det.hidden = !z.lines.length;
    det.querySelector('ol').innerHTML = z.lines.map((l) => `<li class="${l.ok === false ? 'ko' : ''}">${l.at ? esc(String(l.at).slice(11, 19)) + ' ' : ''}${esc(plain(l.text))}</li>`).join('');
  }
  if (PROJ) renderProjection();
  if (LEDGER()) renderLedger();
}
// a room reads two decimals: the tables under the map keep the six the reducer gives
const two = (raw, dec) => { const f = formatUnits(raw, dec); if (f === null) return '\u2026'; const n = Number(String(f).replace(/,/g, '')); return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : f; };
// the projection (prompt 21): the zone in focus, its transactions with their times, the book's tables as they move
function renderProjection() {
  const id = focus || (state.active && state.active.zone) || null;
  const z = id ? state.zones[id] : null;
  const b = id ? books[id] : null;
  const txs = z ? z.txs.map((t) => ({ ...t, at: TX_AT.get(t.hash) || null })) : [];
  const tables = b && (b.before || b.after) ? bookTables(b.before, MOCK ? null : b.after, txs) : [];
  PROJ.render({ zone: z ? { ...z, txs } : null, op: id ? zonesById[id].op : null, focus: id,
    busy: !!(state.active || state.queue.length), replay: MOCK, meta: META, explorer: explorerUrl, tables, format: two });
}

// ---------- the storyboard's views: what the run in focus shows ----------
const books = {}; // zone id -> { before, after }: the holder book read when the zone starts and ends
const records = {}; // zone id -> the evidencing records of its run (GET /api/transfer/<id>, /api/stablecoin/<id>)
const symbolOf = (zoneId) => {
  const b = books[zoneId] && (books[zoneId].before || books[zoneId].after);
  const m = new Map(((b && b.rows) || []).map((r) => [String(r.token).toLowerCase(), r.symbol]));
  return (a) => m.get(String(a).toLowerCase()) || null;
};
function renderStory() {
  const z = focus ? state.zones[focus] : null;
  const def = focus ? zonesById[focus] : null;
  const v = vdef();
  // the run in focus shows its step: construction, evaluation, enforcement as its lines reach them
  if (z && def && def.variant === variant && autoView && z.state !== 'idle') {
    const want = LEDGER_GRAMMAR ? viewOfRun(def, z, STORY.variants.find((v) => v.id === def.variant)) : stepOfRun(def, z);
    if (want !== view) setView(want, true);
  }
  const mine = z && def && def.variant === variant ? z : null;
  const lightOpts = { symbolOf: focus ? symbolOf(focus) : null, records: focus && records[focus] ? records[focus].length : 0, view };
  VIEWS.light(S, viewLight(v, def, mine, lightOpts));
  // the transactions where they land, on their contract
  const slots = v.slots || {};
  const by = {};
  for (const t of mine ? mine.txs : []) { const c = v.chipOf(t); if (c && slots[c]) (by[c] = by[c] || []).push(t); }
  slotLayer.innerHTML = view !== 'enforce' ? '' : Object.entries(by).map(([c, list]) =>
    `<div class="slot${slots[c][2] === 'end' ? ' end' : ''}" style="${slots[c][2] === 'end' ? `right:${pct(1920 - slots[c][0], 1920)}` : `left:${pct(slots[c][0], 1920)}`};top:${pct(slots[c][1] - Y0, H)}">${list.map((t) => txLink(t, '')).join('')}</div>`).join('');
  renderBook(mine, v);
  renderRecords(focus && mine ? records[focus] : null);
}
/** render 9 (FACTS R11, « balances unchanged »): every row of the zone's book moved by 0, and live the book read after
 *  equals the one read before; false while a balance is unknown */
function unchanged(z) {
  const b = books[z.id];
  if (!b || !b.before || (!MOCK && !b.after)) return false;
  const tables = bookTables(b.before, MOCK ? null : b.after, z.txs);
  return tables.length > 0 && tables.every((t) => t.rows.every((r) => !r.moved && r.check !== false));
}
const ledgersBox = document.getElementById('ledgers');
const lastChange = new Map();
const signed = (raw, dec) => { const f = formatUnits(raw, dec); return f === null ? '\u2026' : BigInt(raw) > 0n ? `+${f}` : f.replace(/^-/, '\u2212'); };
function renderBook(z, v) {
  if (!ledgersBox) return;
  document.getElementById('balnote').textContent = MOCK ? 'a recorded run: the change each of its transactions made, read on chain'
    : 'before the run, the change at each transaction, after';
  const b = z && books[focus];
  if (!b || !(b.before || b.after)) {
    ledgersBox.innerHTML = `<p class="hint">${z && z.state !== 'idle' ? 'reading the balances\u2026' : 'Run a step: its holders\u2019 balances show here, read before the run, moved by each transaction as it lands, read again after.'}</p>`;
    return;
  }
  const order = v.balances || [];
  const tables = bookTables(b.before, MOCK ? null : b.after, z.txs).sort((x, y) => order.indexOf(x.ledger) - order.indexOf(y.ledger));
  ledgersBox.innerHTML = tables.map((L) => `<div class="ledger"><h3>${esc(L.ledger)}</h3><table><thead><tr><th>holder</th><th>token</th>` +
    `${MOCK ? '' : '<th>before</th>'}<th>change</th>${MOCK ? '' : '<th>after</th>'}</tr></thead><tbody>` +
    L.rows.map((r) => {
      const key = `${focus}|${L.ledger}|${r.holder}|${r.symbol}`;
      const flash = r.moved && lastChange.has(key) && lastChange.get(key) !== r.change;
      lastChange.set(key, r.change);
      const by = r.steps.map((x) => `${esc(x.label)} ${signed(x.change, r.decimals)}`).join(', ');
      const after = r.after !== null ? formatUnits(r.after, r.decimals) : r.before !== null && z.state === 'running' ? formatUnits((BigInt(r.before) + BigInt(r.change)).toString(), r.decimals) : '\u2026';
      const chk = r.check === true ? ' <span title="after minus before equals the changes of the transactions">\u2713</span>'
        : r.check === false ? '<span class="ko"> another movement touched this balance</span>' : '';
      return `<tr class="${r.moved ? 'moved' : ''}${flash ? ' flash' : ''}"><td>${esc(r.role)}</td><td>${esc(r.symbol)}</td>` +
        `${MOCK ? '' : `<td>${r.before !== null ? formatUnits(r.before, r.decimals) : '\u2026'}</td>`}` +
        `<td class="${r.moved ? (BigInt(r.change) > 0n ? 'up' : 'down') : ''}">${r.moved ? signed(r.change, r.decimals) : '0'}${by ? `<span class="steps-of">${by}</span>` : ''}</td>` +
        `${MOCK ? '' : `<td>${after}${chk}</td>`}</tr>`;
    }).join('') + '</tbody></table></div>').join('');
}
// Reporting: the evidencing records of the run, one per action (the storyboard's « who did what, when, with what outcome »)
function renderRecords(list) {
  const box = document.getElementById('records');
  if (!box) return;
  document.getElementById('recnote').textContent = list && list.length ? `${list.length} records of the run in focus` : 'the records of the run in focus';
  box.innerHTML = !list || !list.length ? '<li class="hint">Run a step: the evidencing records of the run show here.</li>'
    : list.map((r) => `<li><b>${esc(r.actionType)}</b> <span class="mono">${esc(r.id || '')}</span> ${esc(String(r.time || '').slice(11, 19))} UTC<br><span class="muted">${esc(r.actor || '')}: ${esc(plain(r.outcome || ''))}</span></li>`).join('');
}

// ---------- the loop ----------
function dispatch(action) {
  const prev = state;
  state = reduce(state, action);
  for (const id of Object.keys(state.zones)) {
    const a = prev.zones[id].state, b = state.zones[id].state;
    if (a !== b && ['done', 'refused', 'failed'].includes(b)) void ended(id);
  }
  render();
  void pump();
}
function click(id) {
  if (!zonesById[id]) return;
  focus = id; read.delete(id); delete reasons[id]; gen[id] = (gen[id] || 0) + 1; lastActivity = Date.now();
  if (STORY) {
    const d = zonesById[id];
    if (d.variant) setVariant(d.variant);
    autoView = true;
    setView(LEDGER_GRAMMAR ? VIEWS.viewOf(d.step) : d.step || 'construct', true);
    document.getElementById('bal').open = true;
  }
  dispatch({ type: 'click', zone: id });
  // on a narrow screen the level is a strip wider than the screen: bring the zone into view
  const strip = document.getElementById('stagescroll');
  if (zonesById[id].box && strip.scrollWidth > strip.clientWidth + 4) {
    const b = zonesById[id].box, k = box.clientWidth / 1920;
    strip.scrollTo({ left: Math.max(0, (b[0] + b[2] / 2) * k - strip.clientWidth / 2), behavior: 'smooth' });
    strip.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

async function pump() {
  const p = activeToPost(state);
  if (!p || Date.now() < retryAt) return;
  state = reduce(state, { type: 'posting' });
  const def = zonesById[p.zone];
  // the storyboard's views: the holder book read before the run (the service's, else the recorded rows of the replay)
  if (STORY) {
    const v = STORY.variants.find((x) => x.id === def.variant);
    const b = MOCK ? null : await getJson(`${ROOT}api/demo/book?map=${v.book}`);
    // a recorded pass may carry the book read before it (the corridor's passes of 16/11, prompt 21)
    const rec = MOCK ? (opsOf(def) || {})[p.op] : null;
    books[p.zone] = { before: b && b.rows ? b : (rec && rec.book) || (MOCK_BAG.books || {})[v.book] || (MOCK_BAG.bookPay || {})[v.book] || v.recordedBook || null, after: null };
    delete records[p.zone];
  }
  if (MOCK) return mockRun(p.op, def);
  try {
    const corridor = def.corridor || (p.op.startsWith(UC) && scene.corridor) || '';
    const r = await fetch(`${ROOT}api/run/${encodeURIComponent(p.op)}${corridor ? `?corridor=${encodeURIComponent(corridor)}` : ''}`, { method: 'POST' });
    let status = r.status;
    let j = await r.json().catch(() => ({}));
    // framed by the platform, a corridor click the guard refuses is relayed by the platform for a signed-in admin (D2,
    // 2026-11-11); no answer in RELAY_WAIT_MS keeps the guard's 403, so the replay
    if (shouldAskPlatform(p.op, status, window.parent !== window)) {
      const relayed = await askPlatform(p.op);
      if (relayed) ({ status, body: j } = relayed);
    }
    const o = postOutcome(status, j);
    if (o.kind === 'accepted') { busyZone = null; dispatch({ type: 'accepted', runId: o.runId }); return flushHost(o.runId); }
    if (o.kind === 'busy') { busyZone = p.zone; state = reduce(state, { type: 'busy' }); render(); retryAt = Date.now() + 4000; setTimeout(() => void pump(), 4000); return; }
    // the write routes answer the demo network only (settlement-node: the host garde-routes-noeud, 2026-10-26; PC-pc lz: runs:
    // the service's guard, 2026-11-10), or the host has no runner: say so, and offer the replay instead of a status code
    if (o.kind === 'replay') {
      const rp = document.getElementById('replay');
      rp.hidden = false; rp.href = replayHref(location.pathname, location.search);
      return dispatch({ type: 'rejected', message: o.message });
    }
    dispatch({ type: 'rejected', message: o.message });
  } catch (e) { dispatch({ type: 'rejected', message: `service unreachable: ${e.message}` }); }
}

// a zone's transactions on PC-pc: the repo's records that carry a hash, stamped from the zone's first line on (the
// service's own clock), named by what they did (« lend leg », « wrap », « signed price », « repayment leg »)
function repoTxs(repo, since) {
  const out = [];
  for (const c of (repo && repo.records) || []) {
    if (!c.tx || (since && Date.parse(c.time) < since - 1000)) continue;
    const leg = /-([a-z-]+) consumed/.exec(c.outcome || '');
    // on a story map a wrap names the token it issued (« 10 FUND locked, 10 wFUND issued »), so it lands on its wrapper
    const issued = STORY && /^(un)?wrap$/.test(c.actionType) ? /([\w-]+) issued|([\w-]+) released/.exec(c.outcome || '') : null;
    const label = c.actionType === 'transfer-under-policy' ? `${leg ? leg[1] : 'transfer'} leg` : c.actionType === 'price-on-chain' ? 'signed price'
      : issued ? `${c.actionType} ${issued[1] || issued[2]}` : c.actionType;
    out.push({ hash: c.tx, chainId: c.chainId ?? 560048, label });
  }
  return out;
}
async function ended(id) {
  const z = state.zones[id], def = zonesById[id], g = gen[id];
  lastActivity = Date.now();
  let txs = [];
  let failed = '';
  let fails = null;
  if (MOCK) { txs = opsOf(def)[def.op]?.txs || []; if (opsOf(def)[def.op]?.records) records[id] = opsOf(def)[def.op].records; }
  else if (UC === 'payment') {
    // the record of the transfer the run worked on: its legs (hash, ledger, phase) and its evidencing records
    const kind = /^stablecoin/.test(def.op) ? 'stablecoin' : 'transfer';
    const rec = z.uetr ? await getJson(`${ROOT}api/${kind}/${encodeURIComponent(z.uetr)}`) : null;
    txs = legTxs(rec);
    if (rec && Array.isArray(rec.records)) records[id] = rec.records;
    const v = STORY.variants.find((x) => x.id === def.variant);
    const b = await getJson(`${ROOT}api/demo/book?map=${v.book}`);
    if (b && b.rows && gen[id] === g) books[id] = { ...(books[id] || {}), after: b };
  } else if (UC === 'corridor') {
    // a pass names its transactions at its end (the launcher's PC_LIVE_PASS line, relayed in run-done)
    const fin = [...(state.finished || [])].reverse().find((f) => f.zone === id);
    txs = (fin && doneTxs.get(fin.runId)) || [];
  } else if (z.ids[0]) {
    const since = Math.min(...z.lines.map((l) => Date.parse(l.at)).filter(Number.isFinite));
    const repo = await getJson(`${ROOT}api/repo/${encodeURIComponent(z.ids[0])}`);
    txs = repoTxs(repo, since);
    if (STORY && repo && Array.isArray(repo.records)) records[id] = repo.records.filter((c) => !since || Date.parse(c.time) >= since - 1000);
    // a refusal at evaluation: the checks that failed, read in the repo's evaluation records (the line carries a record id)
    fails = new Set();
    for (const c of (repo && repo.records) || []) {
      if (c.actionType !== 'liquidation-evaluation' || Date.parse(c.time) < since - 1000 || !/^REJECT/.test(c.outcome || '')) continue;
      for (const m of String(c.outcome).matchAll(/([A-Za-z][A-Za-z ]+?) FAIL\b/g)) fails.add(m[1].trim());
    }
    failed = [...fails].map((f) => `${f.charAt(0).toUpperCase()}${f.slice(1)} failed`).join(', ');
  }
  if (gen[id] !== g) return; // the zone was clicked again while its repo was read
  if (STORY && !MOCK && UC !== 'payment') {
    const v = STORY.variants.find((x) => x.id === def.variant);
    const b = await getJson(`${ROOT}api/demo/book?map=${v.book}`);
    if (b && b.rows && gen[id] === g) books[id] = { ...(books[id] || {}), after: b };
  }
  state = reduce(state, { type: 'txs', zone: id, txs });
  if (fails && fails.size) failedChecks[id] = [...fails].map((f) => f.charAt(0).toUpperCase() + f.slice(1));
  for (const t of txs) if (!runOfHash.has(String(t.hash).toLowerCase())) runOfHash.set(String(t.hash).toLowerCase(), zoneRun(id));
  read.add(id);
  maybeBalances(id);
  // on a narrow screen, a zone may bring its outcome into view when it ends (endAt: the stage x of the outcome)
  const strip = document.getElementById('stagescroll');
  if (def.endAt && focus === id && strip.scrollWidth > strip.clientWidth + 4) {
    strip.scrollTo({ left: Math.max(0, def.endAt * (box.clientWidth / 1920) - strip.clientWidth / 2), behavior: 'smooth' });
  }
  const why = (state.zones[id].lines.map((l) => l.text || '').find((x) => /refused at evaluation/.test(x)) || '').replace(/^.*refused at evaluation,?\s*/, '');
  // the corridor's refusals: before any transaction (vLEI), or reverted on chain at the source; the reason from the line
  const onChain = (state.zones[id].lines.map((l) => l.text || '').find((x) => /refused on chain, as intended/.test(x)) || '').replace(/^.*as intended\W*/, '');
  if (UC === 'corridor' && (why || onChain)) reasons[id] = `${why ? 'refused before any transaction' : 'refused on chain'}: ${plain(why || onChain).replace(/^[\s,:\u00b7]+/, '')}`.slice(0, 160);
  else if (why && UC !== 'corridor' && STORY) {
    // a story: only a run that ends refused says so (a whole flow that goes on to liquidate or close ended done)
    const r = storyRefusal(state.zones[id].lines);
    // render 9: the Compliance Rules Engine evaluates, the Policy Wrapper enforces; a refusal at evaluation reaches neither
    // the wrapper nor the market
    if (r) reasons[id] = (LEDGER_GRAMMAR ? `refused at evaluation by the Compliance Rules Engine: ${failed || r}; nothing reached the Policy Wrapper` : `refused at evaluation by the Policy Wrapper: ${failed || r}; nothing reached the market`).slice(0, 160);
  } else if (why && UC !== 'corridor') reasons[id] = `refused at evaluation by the Policy Wrapper: ${failed || plain(why).replace(/nothing submitted\s*/, '').replace(/[()]/g, '').replace(/\bFAIL\b/g, 'failed')}, nothing reached the market`.slice(0, 160);
  render();
}
// the last clause of a revert reason, without its pairing hashes: « missing required check PC01 »
function shortReason(r) {
  const s = plain(r).replace(/\s*\(pairing[^)]*\)/g, '').replace(/\s*\[tx=[^\]]*\]/g, '');
  const tail = s.includes(': ') ? s.slice(s.lastIndexOf(': ') + 2) : s;
  return tail.length > 90 ? tail.slice(0, 88) + '\u2026' : tail;
}
// One ask to the platform per click: the op and a fresh id; the answer is read only from the parent, from
// PLATFORM_ORIGIN, under that id (live.js, platformReply). The map sends no token and reads none.
function askPlatform(op) {
  return new Promise((resolve) => {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    let timer = 0;
    const done = (v) => { window.removeEventListener('message', on); clearTimeout(timer); resolve(v); };
    const on = (e) => { const reply = platformReply(e, window.parent, id); if (reply) done(reply); };
    window.addEventListener('message', on);
    timer = setTimeout(() => done(null), RELAY_WAIT_MS);
    try { window.parent.postMessage({ type: 'pc:launch', op, id }, PLATFORM_ORIGIN); } catch { done(null); }
  });
}

async function getJson(url) { try { const r = await fetch(url, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } }

// ---------- the streams of the node ----------
const streams = [];
let evSeq = 0;
// { type: 'run', at, detail: { runId, ok, text, id } } and { type: 'run-done', detail: { runId, ok } }, as the reducer reads
// the settlement node's DEMO_RUN events; the id is built from the run, the time and the text, so the catch-up a fresh stream
// replays (the last ten events) never doubles a line
function normalize(e) {
  const d = e.detail || {};
  if (e.type === 'run') return { eventId: `${d.runId}|${d.lineAt || e.at}|${d.text}`, eventType: 'DEMO_RUN', timestamp: e.at, data: { ...d, preValidationId: d.id } };
  if (e.type === 'run-done') return { eventId: `${d.runId}|done`, eventType: 'DEMO_RUN', timestamp: e.at || new Date().toISOString(), data: { ...d, text: d.ok ? 'done' : 'stopped', preValidationId: d.id } };
  return null;
}
function stream(path) {
  try {
    const es = new EventSource(`${ROOT}${path}`);
    streams.push(es);
    es.onopen = () => { mode.className = 'mode'; mode.textContent = LIVE_TEXT; };
    es.onerror = () => { if (streams.every((s) => s.readyState !== EventSource.OPEN)) { mode.className = 'mode ko'; mode.textContent = 'service unreachable, retrying'; } };
    es.onmessage = (m) => { try { const raw = JSON.parse(m.data);
      if (/^run(-|$)/.test(raw.type || '')) feedHost(raw);
      if (raw.type === 'run-tx' || raw.type === 'run-balances') return onPassEvent(raw.type, raw.detail || {}, raw.at);
      const ev = normalize(raw); if (!ev) return;
      if (raw.type === 'run-done' && raw.detail && raw.detail.txs) doneTxs.set(raw.detail.runId, lzTxs(raw.detail));
      if (/^(done$|stopped)/.test(String(ev.data.text))) retryAt = 0; // a run ended: the service is free
      dispatch({ type: 'event', event: ev }); } catch { /* not ours */ } };
  } catch { /* no stream */ }
}
if (!MOCK) stream('api/events');

// ---------- as the pass goes (owner, 2026-11-11, prompt 16) ----------
// The runner announces each transaction as it lands (run-tx): it joins its zone at once, its receipt read on its chain.
// The balances come from the holder book (books, read before and after); the runner's own balance reads (run-balances)
// fed the retired film level's tables and are ignored. Only the runs this page launched or followed have a zone.
function zoneOfRun(runId) {
  if (state.active && state.active.runId === runId) return state.active.zone;
  const f = (state.finished || []).find((x) => x.runId === runId);
  return f ? f.zone : null;
}
function onPassEvent(type, d, at) {
  const zone = zoneOfRun(d.runId);
  if (!zone || (UC !== 'corridor' && !AGENT_LAYOUT)) return;
  // O4 (prompt 18, measured in prompt 21 on 2026-11-16): the book read at the click comes before the start position's top-up,
  // so the payer's and the reserve's rows read « another movement »; the runner's own read before the pass comes after it: the
  // book is read again then, and the pass's changes start from there
  if (type === 'run-balances' && d.phase === 'before' && STORY && books[zone]) {
    const g = gen[zone];
    void getJson(`${ROOT}api/demo/book?map=${vdef().book}`).then((b) => { if (b && b.rows && gen[zone] === g && books[zone]) { books[zone].before = b; render(); } });
    return;
  }
  if (type !== 'run-tx') return;
  const h = String(d.hash || d.tx || '').toLowerCase();
  if (h && at && !TX_AT.has(h)) TX_AT.set(h, at);
  if (UC !== 'corridor') {
    // a repo transaction as it lands (PC run-tx since 2026-11-23): its hash from the named field, its label from the leg
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(d.hash || ''))) return;
    runOfHash.set(h, d.runId);
    const label = d.label === 'Wrap' && d.contract ? `wrap ${d.contract}` : String(d.label || 'transaction');
    return dispatch({ type: 'txs', zone, txs: [{ hash: h, chainId: Number(d.chainId), label }] });
  }
  dispatch({ type: 'txs', zone, txs: lzTxs({ txs: [d] }) });
}

// ---------- the replay ----------
let mockSeq = 0;
function mockRun(op, def) {
  const rec = opsOf(def)[op];
  const runId = `mock-${++mockSeq}`;
  if (!rec) { setTimeout(() => dispatch({ type: 'rejected', message: 'no recorded run of this step yet: run it live' }), 300); return; }
  let t = 0;
  const at = () => new Date().toISOString();
  const host = (type, detail) => feedHost({ type, at: at(), detail: { runId, scenario: op, ...detail } });
  setTimeout(() => { dispatch({ type: 'accepted', runId }); host('run-start', {}); }, 250);
  rec.txs.forEach((x) => runOfHash.set(String(x.hash).toLowerCase(), runId));
  const total = rec.lines.reduce((a, l) => a + l[0], 0);
  // each transaction's step event spaced over the run; a recording without its landing times (txAt) lands the transaction
  // with its step event, as a live run does, so the drawing follows the run step by step (NEXT-maps-review-2 step B)
  rec.txs.forEach((x, i) => setTimeout(() => {
    host('run-tx', { chainId: x.chainId, hash: String(x.hash).toLowerCase(), label: recordedTxLabel(x.label) });
    if (!rec.txAt && state.active && state.active.runId === runId) dispatch({ type: 'txs', zone: def.id, txs: [x] });
  }, 300 + Math.round(total * (i + 1) / (rec.txs.length + 1))));
  rec.lines.forEach(([delay, ok, text, ref], i) => {
    t += delay;
    setTimeout(() => { dispatch({ type: 'event', event: { eventId: `${runId}-${i}`, eventType: 'DEMO_RUN', timestamp: new Date().toISOString(), data: { runId, op, ok, text, ...ref } } });
      const fields = recordedFields(text, ref);
      if (text === 'done') host('run-done', { ok: true, ...ref }); else if (fields) host('run', { ok, text, ...fields, ...ref });
      for (const c of recordedChecks(op, String(text || '').split(String.fromCharCode(0xb7)).join(' '))) host(c.type, c.detail); }, 300 + t);
  });
  // a recorded pass may say when each transaction landed (txAt, ms from its start): the replay lands them then, as live
  if (rec.txAt) rec.txs.forEach((x, i) => setTimeout(() => { if (state.active && state.active.runId === runId) dispatch({ type: 'txs', zone: def.id, txs: [x] }); }, 300 + rec.txAt[i]));
}

// the projection's clock: the LayerZero flight's time, once a second while a pass runs
if (PROJ) setInterval(() => { if (state.active) renderProjection(); }, 1000);

// the booth reset: no run in flight, nobody queued, nothing clicked for five minutes, and the page comes back to rest
setInterval(() => {
  // a projection keeps the last pass on screen for the speaker (prompt 21: the booth reset cleared it during a talk)
  if (PROJ || state.active || state.queue.length || Date.now() - lastActivity < IDLE_RESET_MS) return;
  if (Object.values(state.zones).every((z) => z.state === 'idle')) return;
  state = initialState(ALL); focus = null; read.clear();
  for (const k of Object.keys(reasons)) delete reasons[k];
  render();
}, 30000);

// ---------- the agentic layout (aiko-academy docs/agentic-demo, owner 2026-11-23) ----------
// ?layout=agent: the platform frames this map beside its agent column. The page shows the view toggle, the run button, the
// ledger drawing (LDV.ledger, scene V2D.ledger) with its pins, and the legend; it posts each step it shows to the platform
// (map:step, step-event.js), and follows a run the agent launched after a human Approve (agent:follow). Other layouts and
// the six other maps are unchanged.
const AGENT_LAYOUT = params.get('layout') === 'agent';
const LEDGER = () => AGENT_LAYOUT && !!(vdef() && vdef().ledger);
// served from this machine (the probe's harness), the harness that frames it on the same origin stands for the platform
const LOCAL_PARENT = location.hostname === '127.0.0.1' && location.ancestorOrigins && location.ancestorOrigins[0] === location.origin ? location.origin : null;
const PLATFORM = window.parent !== window ? (platformOrigin(location.ancestorOrigins, document.referrer) || LOCAL_PARENT) : null;
const lbox = document.getElementById('lbox'), lmap = document.getElementById('lmap'), lstage = document.getElementById('lstage');
let lview = 'chain', lviewAuto = true, lmode = 'wrapped';
const runOfHash = new Map(); // hash -> the run that announced it
const balanced = new Set(); // zones whose balance steps were posted
const rawBuf = []; // the service's events of runs not yet known to the page (the stream may outrun the 202)
let adapter = null;
const ledgerZone = (k) => `${vdef().id}-${k}`;
// what a case's ledger names (its scene's ledger.state), else the pilot's: its pins, its chips, its refusal, its position
const LSPEC = () => (vdef().ledger && vdef().ledger.state) || SPEC_2D;
const zoneRun = (id) => (state.active && state.active.zone === id && state.active.runId ? state.active.runId : ((state.finished || []).filter((f) => f.zone === id).at(-1) || {}).runId || null);
function symbolsOf(rows) { const m = {}; for (const r of rows || []) m[String(r.token).toLowerCase()] = r.symbol; return m; }
function bookRows() {
  const v = vdef();
  const b = focus && books[focus] && (books[focus].after || books[focus].before);
  return (b && b.rows) || ((MOCK_BAG.books || {})[v.book] || (MOCK_BAG.bookPay || {})[v.book] || {}).rows || [];
}
// the latest step event of each run, for the card under the map: the same events the platform's column shows
const stepSaid = new Map();
let soonRq = 0;
function postSteps(list) {
  for (const s of list) if (s && s.runId && ['instruction', 'check', 'proof', 'tx', 'refusal', 'verification'].includes(s.kind)) stepSaid.set(s.runId, s);
  if (list.length && LEDGER() && !soonRq) soonRq = requestAnimationFrame(() => { soonRq = 0; render(); });
  if (!PLATFORM) return;
  for (const s of list) { const m = mapStepMessage(s); if (m) { try { window.parent.postMessage(m, PLATFORM); } catch { /* the frame was removed */ } } }
}
function feedHost(raw) {
  if (!AGENT_LAYOUT || !raw || !raw.detail) return;
  if (!adapter) adapter = pcAdapter({ useCase: vdef().ledger && vdef().ledger.useCase || `pc.repo.${vdef().id}`, symbols: symbolsOf(bookRows()) });
  if (!zoneOfRun(raw.detail.runId)) { rawBuf.push(raw); if (rawBuf.length > 100) rawBuf.shift(); return; }
  postSteps(adapter.event(raw));
}
function flushHost(runId) {
  for (let i = 0; i < rawBuf.length;) { if (rawBuf[i].detail.runId === runId) feedHost(rawBuf.splice(i, 1)[0]); else i++; }
}
function postReceipt(hash, f) {
  if (!AGENT_LAYOUT || !adapter || !f || !f.logs) return;
  const runId = runOfHash.get(hash);
  if (!runId) return;
  postSteps(adapter.receipt(runId, { hash, chainId: f.chainId, status: f.st === 'success' ? '0x1' : '0x0', blockNumber: f.block, logs: f.logs }));
}
function maybeBalances(id) {
  const z = state.zones[id], runId = zoneRun(id);
  if (!AGENT_LAYOUT || !adapter || !z || balanced.has(id) || !runId || !['done', 'refused', 'failed'].includes(z.state) || !read.has(id)) return;
  if (z.txs.some((t) => !FINAL.has(t.hash))) return;
  balanced.add(id);
  postSteps(adapter.balances(runId, bookRows(), z.txs.map((t) => ({ hash: t.hash, status: FINAL.get(t.hash).st === 'success' ? '0x1' : '0x0', logs: FINAL.get(t.hash).logs })), books[id] && books[id].after));
}
// the legend's marks as the drawing draws them (the maps refresh, 2026-11-27, SPEC-maps 2): the 3D signal disc of the party
// that evaluates, a glass disc for the others, a request dashed signal, an attestation dotted ice
const LEGEND = (() => {
  const mark = (inner) => `<svg viewBox="0 0 26 14" aria-hidden="true">${inner}</svg>`;
  const disc = mark('<circle cx="13" cy="7" r="5.5" fill="#2f6bff"/>');
  const glass = mark('<circle cx="13" cy="7" r="5" fill="#fff" stroke="#0d2347" stroke-opacity=".3" stroke-width="1.2"/>');
  const line = (stroke, dash, w) => mark(`<path d="M3 7 H23" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${dash}"/>`);
  return `<span>${disc}Takes part in the evaluation</span><span>${glass}Not part of the evaluation</span>` +
    `<span>${line('#2f6bff', '4 3.5', 1.8)}Request and data shared</span><span>${line('#8fe3ff', '0.1 4.6', 3.4)}Attestation and proofs returned</span>`;
})();
const failedChecks = {}; // zone id -> the names of the checks that failed at evaluation, read in its records
function fitLedger() {
  const L = vdef().ledger; if (!L || !lbox.clientHeight) return;
  // the room the drawing has: the box less the tools, the slot of the step and the legend, and the two gaps; the slot sits right under it
  const avail = lbox.clientHeight - 24 - lbox.querySelector('.ltools').offsetHeight - document.getElementById('lfoot').offsetHeight - 16;
  const [W, Hh] = L.viewBox, k = Math.min(lbox.clientWidth / W - 32 / W, avail / Hh);
  lstage.style.height = `${Math.round(Hh * k)}px`;
  lmap.style.width = `${Math.round(W * k)}px`; lmap.style.height = `${Math.round(Hh * k)}px`;
  // the pins grow with the drawing they sit on, never under 16 px: they are labels
  lmap.style.setProperty('--pin', `${Math.max(16, 21 * k).toFixed(1)}px`);
}
function renderLedger() {
  const v = vdef();
  const sp = LSPEC(), R = sp.refusalOp;
  const ops = Object.fromEntries(sp.ops.map((k) => [k, state.zones[ledgerZone(k)]]));
  const fz = focus && zonesById[focus] && zonesById[focus].variant === v.id ? focus.slice(v.id.length + 1) : null;
  const anyId = R ? ledgerZone(R) : null;
  const input = { ops, book: bookRows(), line: v.ledger.line, focus: fz, evaluation: { failed: (anyId && failedChecks[anyId]) || [] } };
  const st = ledgerStateOf(sp, input);
  // the step under way, for the motion: the zone the reducer runs now (Run all queues the others), never the one in focus
  const az = state.active && zonesById[state.active.zone] && zonesById[state.active.zone].variant === v.id ? state.active.zone.slice(v.id.length + 1) : null;
  st.flow = flowOf(sp, input, az);
  // the card's words: the latest step event of the run, but a transaction is named by the contract it lands on
  const said = st.flow && state.active.runId ? stepSaid.get(state.active.runId) : null;
  if (said && said.kind !== 'tx' && !(said.kind === 'verification' && st.flow.chip)) st.flow.words = said.label;
  // the refusal shows in the Evaluation view while the refused zone is in focus, until the visitor picks a view
  if (lviewAuto) lview = R && fz === R && ops[R] && ops[R].state !== 'idle' ? 'eval' : 'chain';
  const d = LDV.ledger(v, st, lview);
  lmap.innerHTML = d.svg + d.pins;
  LDV.motion(lmap);
  const card = document.getElementById('lstep');
  if (card.innerHTML !== d.card) card.innerHTML = d.card;
  document.getElementById('lfoot').classList.toggle('run', !!d.card);
  lmap.querySelectorAll('.lpin').forEach((b) => b.addEventListener('click', () => { if (b.getAttribute('aria-disabled') !== 'true') click(ledgerZone(b.dataset.op)); }));
  lbox.querySelectorAll('[data-lview]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lview === lview)));
  const busy = !!state.active || state.queue.length > 0;
  // the market mode is the pilot's (2D): another case shows no switch
  const lm = lbox.querySelector('.lmode'); if (lm) lm.hidden = !v.ledger.modes;
  lbox.querySelectorAll('[data-lmode]').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.lmode === lmode)); b.disabled = busy || (MOCK && b.dataset.lmode === 'unwrap'); });
  const any = Object.values(ops).some((z) => z && z.state !== 'idle');
  const run = document.getElementById('lrun');
  run.disabled = busy; run.textContent = busy ? 'Running' : any ? 'Run again' : 'Run all';
  const failed = Object.values(ops).find((z) => z && z.state === 'failed');
  const ls = document.getElementById('lstate');
  const unreachable = failed && /service unreachable/.test((failed.lines.at(-1) || {}).text || '');
  ls.className = `lstate${unreachable || mode.classList.contains('ko') ? ' ko' : ''}`;
  ls.textContent = unreachable || mode.classList.contains('ko') ? 'Service unreachable' : busyZone ? 'Host busy, waiting' : '';
  const rp = document.getElementById('lreplay');
  rp.hidden = !(unreachable || mode.classList.contains('ko') || !document.getElementById('replay').hidden);
  rp.href = replayHref(location.pathname, location.search);
  fitLedger();
}
if (AGENT_LAYOUT) {
  document.body.classList.add('agent');
  if (LEDGER()) {
    document.body.classList.add('ledger');
    lbox.hidden = false;
    document.getElementById('llegend').innerHTML = LEGEND;
    lbox.querySelectorAll('[data-lview]').forEach((b) => b.addEventListener('click', () => { lview = b.dataset.lview; lviewAuto = false; render(); }));
    // the market mode: the Open pin opens in the market of the Policy Wrappers or unwraps on the fly (PC repo:open-d-unwrap,
    // 2026-11-23); the replay holds wrapped runs only, so the unwrap mode is live only
    lbox.querySelectorAll('[data-lmode]').forEach((b) => { if (MOCK && b.dataset.lmode === 'unwrap') b.title = 'live only'; b.addEventListener('click', () => {
      if (b.disabled || state.active) return;
      lmode = b.dataset.lmode;
      state.zones[ledgerZone('open')].op = lmode === 'unwrap' ? 'repo:open-d-unwrap' : 'repo:open-d';
      render();
    }); });
    // Run all: the four steps of the recorded story, queued one at a time on the service
    document.getElementById('lrun').addEventListener('click', () => {
      const all = vdef().ledger.runAll || ['open', 'price', 'anyone', 'liq'];
      for (const k of all) { state.zones[ledgerZone(k)].state = 'idle'; balanced.delete(ledgerZone(k)); }
      for (const k of all) click(ledgerZone(k));
      lviewAuto = true;
    });
    new ResizeObserver(fitLedger).observe(lbox);
  }
  // the platform's follow: a run its agent launched after a human Approve, shown as if clicked, never posted
  window.addEventListener('message', async (e) => {
    const ask = followAsk(e, window.parent);
    if (!ask || MOCK) return;
    const op = ask.op === 'repo:open-d-unwrap' ? 'repo:open-d' : ask.op;
    // a step zone of the op, else its whole-flow card (an agent's payment runs the whole flow)
    const def = ALL.find((z) => z.variant === variant && z.op === op && !z.card) || ALL.find((z) => z.variant === variant && z.op === op);
    if (!def) return;
    for (let i = 0; i < 20; i++) {
      const r = await getJson(`${ROOT}api/run`);
      const acts = followActions(def.id, r && r.current, ask.runId);
      if (acts) {
        focus = def.id; read.delete(def.id); balanced.delete(def.id); gen[def.id] = (gen[def.id] || 0) + 1; lastActivity = Date.now();
        if (ask.op !== op) state.zones[def.id].op = ask.op;
        for (const a of acts) state = reduce(state, a);
        flushHost(ask.runId);
        render();
        return;
      }
      if (r && r.current === null && (r.runs || []).some((x) => x.id === ask.runId)) return; // already ended: nothing to animate
      await pause(500);
    }
  });
}

document.getElementById('steps').style.setProperty('--n', '4');
if (STORY) headStory();
render();
