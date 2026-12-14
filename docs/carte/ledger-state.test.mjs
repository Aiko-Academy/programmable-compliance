// SPDX-License-Identifier: AGPL-3.0
// Witness of the ledger view's state (carte/ledger-state.js), written before the module: what the 2D map in the agentic
// layout shows (aiko-academy docs/agentic-demo/design/DIRECTION.md section 5, WORDS.md section 3), derived from the zones
// the reducer holds, the receipts read and the holder book. Input: the recorded run GMRA-SGBK-FRBK-0003/0004 (mock.js,
// receipts read on Hoodi on 2026-11-23). Run: node --test docs/carte/ledger-state.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ledgerState, ledgerStateOf, chipOf } from './ledger-state.js';
import { proofsOf, transfersOf } from './step-event.js';

const here = new URL('.', import.meta.url).pathname;
const REC = JSON.parse(readFileSync(here + 'fixtures/repo-d-0003-0004-receipts.json', 'utf8'));
globalThis.window = {};
createRequire(import.meta.url)(here + 'mock.js');
createRequire(import.meta.url)(here + 'mock-repo.js');
const BOOK = window.MOCK.books['repo-2d'].rows;
const OPS = window.MOCK.ops;
const MIDDLE = String.fromCharCode(0xb7);
// a zone as the reducer holds it after its run: its lines and its transactions with their receipts read
const zone = (op, state = 'done') => ({
  state, lines: OPS[op].lines.map(([, ok, text]) => ({ ok, text: text.split(MIDDLE).join(',') })),
  txs: (OPS[op].txs || []).map((t) => {
    const r = REC.txs.find((x) => x.hash.toLowerCase() === t.hash.toLowerCase());
    return { hash: t.hash.toLowerCase(), chainId: 560048, label: t.label, url: 'https://hoodi.etherscan.io/tx/' + t.hash.toLowerCase(),
      ...(r ? { status: 'success', transfers: transfersOf(r.logs), proofs: proofsOf(r.logs) } : {}) };
  }),
});
const idle = () => ({ state: 'idle', lines: [], txs: [] });
const ops = (o) => ({ open: idle(), price: idle(), anyone: idle(), liq: idle(), close: idle(), ...o });

test('chip of a transaction: by its leg, a wrap by what it minted, else by its operation', () => {
  assert.equal(chipOf('lend leg', 'open'), 'wcash');
  assert.equal(chipOf('Lend leg', 'open'), 'wcash');
  assert.equal(chipOf('collateral leg', 'open'), 'wcoll');
  assert.equal(chipOf('signed price', 'price'), 'oracle');
  assert.equal(chipOf('Liquidation', 'liq'), 'mkt');
  assert.equal(chipOf('repayment leg', 'liq'), 'mkt');
  assert.equal(chipOf('wrap', 'open'), 'wcoll', 'the borrower wraps its fund units at the open');
  assert.equal(chipOf('wrap', 'liq'), 'wcash', 'the liquidator wraps its EURX');
  assert.equal(chipOf('wrap wFUND', 'liq'), 'wcoll', 'a wrap that names its token');
});

test('at rest: nothing lit, no position, every pin idle', () => {
  const st = ledgerState({ ops: ops({}), book: BOOK, line: 96.5 });
  assert.equal(st.market, 'none');
  assert.deepEqual(st.pins, { open: 'idle', price: 'idle', anyone: 'idle', liq: 'idle', close: 'idle' });
  assert.deepEqual(Object.values(st.chips).filter((c) => c.lit), []);
  assert.deepEqual(st.moves, {});
});

test('after the open: each chip with its latest hash and count, seals verified, LTV 93.50, the borrower\'s and lender\'s moves', () => {
  const st = ledgerState({ ops: ops({ open: zone('repo:open-d') }), book: BOOK, line: 96.5, focus: 'open' });
  assert.equal(st.market, 'open'); assert.equal(st.ltv, 93.5);
  assert.equal(st.pins.open, 'done');
  assert.equal(st.chips.wcash.last.hash, '0x6f939de0313a4d9c8fcd11c2ed0ee0ce9307fabd7a5c2bdb4a0d99a2db9d29d8'); assert.equal(st.chips.wcash.count, 2);
  assert.equal(st.chips.wcoll.last.hash, '0x0754d2c258bcf9eec51d37e18b05a417958e52ec1593c4cc4da9fc6a89729399'); assert.equal(st.chips.wcoll.count, 2);
  assert.equal(st.chips.oracle.count, 1);
  assert.deepEqual(st.seals, { wcoll: true, wcash: true }, 'a PolicyRunComplete on each wrapper');
  assert.equal(st.fresh, 'wcash', 'the last landed transaction');
  assert.deepEqual(st.moves.sg.map((m) => `${m.symbol} ${m.raw}`), ['FUND -10000000000000000000', 'wEURX 867302849050000000000']);
  assert.deepEqual(st.moves.fr.map((m) => `${m.symbol} ${m.raw}`), ['wEURX -867302849050000000000']);
  assert.deepEqual(st.touched, { sg: true, fr: true, mkt: true }, 'the holders the open moved');
});

test('the price falls, anyone is refused at evaluation, the named liquidator liquidates', () => {
  const st = ledgerState({ ops: ops({ open: zone('repo:open-d'), price: zone('repo:price-down'), anyone: zone('repo:liquidate-unidentified', 'refused'), liq: zone('repo:liquidate') }),
    book: BOOK, line: 96.5, focus: 'liq', evaluation: { refused: true, failed: ['Customer due diligence'] } });
  assert.equal(st.price, '89.0493 EUR');
  assert.equal(st.market, 'liquidated');
  assert.deepEqual(st.pins, { open: 'done', price: 'done', anyone: 'refused', liq: 'done', close: 'off' }, 'the two endings exclude each other');
  assert.equal(st.refused, true);
  assert.equal(st.chips.mkt.last.hash, '0x2c06c54dda09dd67c40d0a2aa599e2547e4c599ca68ac237ab4d925e8ce99c77');
  assert.deepEqual(st.moves.lq.map((m) => `${m.symbol} ${m.raw}`), ['EURX -867302849050000000000', 'wFUND 9842934084345014907']);
  assert.deepEqual(st.moves.sg.map((m) => m.symbol), ['FUND', 'wFUND', 'wEURX']);
  assert.equal(st.moves.fr, undefined, 'the lender is repaid what it lent: no net change');
  assert.equal(st.touched.fr, true, 'yet its leg lights: it took part');
  const only = ledgerState({ ops: ops({ liq: zone('repo:liquidate') }), book: BOOK, line: 96.5 });
  assert.equal(only.touched.fr, true, 'a holder that only receives (the repayment) took part');
  assert.equal(st.evaluation.refused, true);
  assert.deepEqual(st.evaluation.failed, ['Customer due diligence']);
  const st2 = ledgerState({ ops: ops({ open: zone('repo:open-d'), anyone: zone('repo:liquidate-unidentified', 'refused') }), book: BOOK, line: 96.5 });
  assert.deepEqual(st2.evaluation.failed, ['Customer due diligence'], 'the recorded line names the failed check');
});

test('a run in flight: its pin runs; a transaction without its receipt lights its chip but no seal', () => {
  const z = zone('repo:open-d', 'running');
  z.txs = z.txs.slice(0, 1).map((t) => ({ hash: t.hash, chainId: 560048, label: t.label, url: t.url }));
  const st = ledgerState({ ops: ops({ open: z }), book: BOOK, line: 96.5, focus: 'open' });
  assert.equal(st.pins.open, 'running');
  assert.equal(st.chips.wcash.lit, true);
  assert.equal(st.seals.wcash, false, 'no proof read yet');
  assert.equal(st.market, 'none');
});

test('a case that names its attestations in words (the corridor): the line counts its n attestations, only once it ran', () => {
  const spec = { ops: ['pass'], route: () => 'weurx', chips: { weurx: 1 }, attestationsFrom: ['pass'], attestationsOn: { re: /accept the attestations, one per party/, n: 2 } };
  const ran = { state: 'done', txs: [], lines: [{ text: 'vLEI · both Policy Wrappers accept the attestations, one per party' }] };
  assert.equal(ledgerStateOf(spec, { ops: { pass: ran } }).evaluation.attestations, 2);
  assert.equal(ledgerStateOf(spec, { ops: { pass: { ...ran, state: 'idle' } } }).evaluation.attestations, null);
  assert.equal(ledgerStateOf(spec, { ops: { pass: { ...ran, lines: [{ text: 'vLEI · the verifier signs no attestation' }] } } }).evaluation.attestations, null);
});
