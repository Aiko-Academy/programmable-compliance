// SPDX-License-Identifier: AGPL-3.0
// The ledger drawing (ledger-views.js LDV.ledger) read as a string in node: its texts stay inside their lane. D1 of the live
// witness of 2026-11-23 12:41 UTC (aiko-academy docs/agentic-demo/JOURNAL.md): a live refusal names four checks and the red
// line ran past the frame's right edge; the replay's shorter text never showed it. The browser files are loaded as the page
// loads them (window globals), in a sandbox. Run: node --test docs/carte/ledger-view.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const box = { window: {}, document: undefined };
box.window.window = box.window;
vm.createContext(box);
for (const f of ['ledger-views.js', 'scene-repo.js']) vm.runInContext(readFileSync(join(HERE, f), 'utf8').replace(/^\(function \(\) \{/m, '(function () { var window = globalThis.window;'), box);
const LDV = box.window.LDV, REPO = box.window.STORY.repo;
const V2D = REPO.variants.find((v) => v.id === '2d');

/** every <text> of the drawing: x, y, size, anchor and its words (entities read back) */
function texts(svg) {
  const out = [];
  const re = /<text x="([\d.-]+)" y="([\d.-]+)"(?: text-anchor="(\w+)")? font-family="[^"]+" font-weight="\d+" font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/g;
  for (let m; (m = re.exec(svg));) out.push({ x: +m[1], y: +m[2], a: m[3] || 'start', s: +m[4], t: m[5].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'") });
  return out;
}
// a generous width for Instrument Sans: 0.56 of the size per character
const right = (t) => (t.a === 'end' ? t.x : t.a === 'middle' ? t.x + 0.28 * t.s * t.t.length : t.x + 0.56 * t.s * t.t.length);

const FOUR = ['Customer due diligence', 'Investor eligibility', 'Counterparty due diligence', 'Holder KYC attestation'];

test('D1: the refusal names four checks and every line of the Evaluation view stays inside its lane', () => {
  const lane = V2D.ledger.lane;
  const d = LDV.ledger(V2D, { evaluation: { refused: true, failed: FOUR }, chips: {}, pins: {} }, 'eval');
  const all = texts(d.svg);
  const inLane = all.filter((t) => t.y > lane.y && t.y < lane.y + lane.h);
  for (const t of inLane) assert.ok(right(t) <= lane.x + lane.w - 8, `${t.t} ends at ${right(t).toFixed(0)} past ${lane.x + lane.w}`);
  const words = inLane.map((t) => t.t).join(' ');
  for (const n of FOUR) assert.ok(words.includes(n), `${n} still named`);
  assert.ok(/nothing submitted/.test(words));
});

test('D1: a short refusal stays on one line, as before', () => {
  const d = LDV.ledger(V2D, { evaluation: { refused: true, failed: ['Holder KYC attestation'] }, chips: {}, pins: {} }, 'eval');
  assert.equal(texts(d.svg).filter((t) => /FAIL/.test(t.t)).length, 1);
  assert.ok(texts(d.svg).some((t) => t.t === 'Holder KYC attestation FAIL, nothing submitted'));
});

// ---------- the other cases (step C, 2026-11-23): each ledger draws, and routes each transaction to its chip ----------
for (const f of ['scene-payment.js', 'scene-corridor.js']) vm.runInContext(readFileSync(join(HERE, f), 'utf8').replace(/^\(function \(\) \{/m, '(function () { var window = globalThis.window;'), box);
const PAY = box.window.STORY.payment;
const CASES = { '1a': PAY.variants.find((v) => v.id === '1a'), '1b': PAY.variants.find((v) => v.id === '1b'), ...Object.fromEntries(['2a', '2b', '2c'].map((k) => [k, REPO.variants.find((v) => v.id === k)])) , lz: box.window.STORY.corridor.variants.find((v) => v.id === 'lz') };

test('each case\'s ledger draws both views, its pins name zones of its own variant, its state names every chip', () => {
  for (const [k, v] of Object.entries(CASES)) {
    const L = v.ledger;
    assert.ok(L && L.state, `${k} has a ledger and its state spec`);
    for (const view of ['chain', 'eval']) assert.match(LDV.ledger(v, { chips: {}, pins: {}, evaluation: {} }, view).svg, /<svg class="lsvg"/, `${k} ${view}`);
    const zoneIds = new Set([...v.zones.map((z) => z.id), ...(v.cards || []).map((c) => `card-${c.op.replace(/:/g, '-')}`)]);
    for (const p of L.pins) assert.ok(zoneIds.has(p.op), `${k} pin ${p.op} is a zone`);
    for (const op of L.state.ops) assert.ok(zoneIds.has(op), `${k} op ${op} is a zone`);
    for (const op of L.runAll) assert.ok(L.state.ops.includes(op), `${k} run all ${op}`);
    assert.deepEqual(Object.keys(L.state.chips).sort(), Object.keys(L.chips).sort(), `${k} state chips are the drawn chips`);
    for (const a of L.actors) assert.ok(a.x - (a.badge ? 104 : 40) >= 0 && a.x + 40 <= L.viewBox[0], `${k} ${a.id} inside the drawing`);
  }
});

test('routes: each recorded or live label lands on its chip', () => {
  const R = (k, label, op, extra = {}) => CASES[k].ledger.state.route({ label, ...extra }, op, extra.wrappers || {});
  for (const [l, c] of [['EUR bridge deposit', 'eurv'], ['SGD bridge deposit', 'sgdv'], ['SGD release', 'sgdv'], ['settlement', 'orch'], ['Settlement', 'orch']]) assert.equal(R('1a', l, 'card-transfer'), c, `1A ${l}`);
  for (const [l, c] of [['wrap EURX', 'weurx'], ['leg 1', 'weurx'], ['Leg 1', 'weurx'], ['wrap wEURX', 'weurx'], ['wrap SGDX', 'wsgdx'], ['leg 2', 'wsgdx'], ['Leg 2', 'wsgdx'], ['wrap wSGDX', 'wsgdx']]) assert.equal(R('1b', l, 'card-stablecoin'), c, `1B ${l}`);
  for (const [l, op, c] of [['collateral leg', 'open', 'wcoll'], ['cash leg', 'open', 'wcash'], ['close-cash leg', 'close', 'wcash'], ['close-collateral leg', 'close', 'wcoll'], ['Close cash leg', 'close', 'wcash']]) assert.equal(R('2a', l, op), c, `2A ${l}`);
  for (const [l, op, c] of [['wrap', 'open', 'wcoll'], ['wrap', 'liq', 'wcash'], ['liquidation-cash leg', 'liq', 'wcash'], ['liquidation-collateral leg', 'liq', 'wcoll'], ['Liquidation', 'liq', 'wcash']]) assert.equal(R('2b', l, op), c, `2B ${l}`);
  // live, both liquidation legs say Liquidation: the receipt's wrapper token decides
  const COLL = '0x' + 'a'.repeat(40), CASH = '0x' + 'b'.repeat(40), w2b = { [COLL]: 'wcoll', [CASH]: 'wcash' };
  assert.equal(R('2b', 'Liquidation', 'liq', { transfers: [{ token: COLL, from: '0x1', to: '0x2' }], wrappers: w2b }), 'wcoll', '2B the collateral leg by its token');
  assert.equal(R('2b', 'Liquidation', 'liq', { transfers: [{ token: CASH, from: '0x1', to: '0x2' }], wrappers: w2b }), 'wcash', '2B the cash leg by its token');
  const TD = '0x' + 'd'.repeat(40), CB = '0x' + 'c'.repeat(40);
  const wrappers = { [TD]: 'wtd', [CB]: 'wcb' };
  assert.equal(R('2c', 'cash leg', 'open'), 'wcb', '2C the CB opening by default');
  assert.equal(R('2c', 'cash leg', 'opentd'), 'wtd', '2C the TD opening');
  assert.equal(R('2c', 'liquidation-cash leg', 'liq', { transfers: [{ token: TD, from: '0x1', to: '0x2' }], wrappers }), 'wtd', '2C by the token the receipt moved');
  assert.equal(R('2c', 'collateral leg', 'opentd'), 'wcoll');
});

test('corridor: each recorded or live label lands on its chip; the agent\'s own pass is an agent-only card', () => {
  const R = (label) => CASES.lz.ledger.state.route({ label }, 'pass', {});
  for (const [l, c] of [['wrap', 'weurx'], ['gated send and lock', 'adapter'], ['transfer-source', 'adapter'], ['lock', 'adapter'], ['refusal', 'weurx'],
    ['LayerZero delivery', 'composer'], ['change and delivery', 'composer'], ['swap', 'composer'], ['deliver', 'composer'], ['unwrap', 'wsgdx']]) assert.equal(R(l), c, `corridor ${l}`);
  const card = (CASES.lz.cards || []).find((c) => c.op === 'lz:agent');
  assert.ok(card && card.agentOnly, 'lz:agent is a card of the agentic layout only');
  assert.ok(CASES.lz.ledger.state.ops.includes('card-lz-agent'), 'the agent\'s pass lights the chips it lands on');
  assert.ok(!CASES.lz.ledger.pins.some((p) => p.op === 'card-lz-agent'), 'no pin launches the agent\'s pass: it starts on the agent\'s Approve');
});
