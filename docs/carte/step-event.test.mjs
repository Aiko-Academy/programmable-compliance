// SPDX-License-Identifier: AGPL-3.0
// Witness of the step event adapter (carte/step-event.js; aiko-academy docs/agentic-demo/specs/STEP-EVENT.md, version 1),
// written before the module. The input is the recorded liquidation of GMRA-SGBK-FRBK-0003/0004 (1 November 2026): the
// hashes, blocks and receipts read on Hoodi (fixtures/repo-d-0003-0004-receipts.json, 2026-11-23), the book rows of the
// replay (mock-repo.js), and the events the PC service writes for such a run since 2026-11-23 (server/src/scenarios.ts:
// run lines with {step, outcome, label}, run-check, run-proof, run-tx). Run: node --test docs/carte/step-event.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { VERSION, LEDGERS, EXPLORERS, explorerUrl, pcAdapter, formatAmount } from './step-event.js';

const here = new URL('.', import.meta.url).pathname;
const REC = JSON.parse(readFileSync(here + 'fixtures/repo-d-0003-0004-receipts.json', 'utf8'));
globalThis.window = {};
const require = createRequire(import.meta.url);
require(here + 'mock.js'); require(here + 'mock-repo.js');
const BOOK = window.MOCK.books['repo-2d'].rows;
const SYMBOLS = Object.fromEntries(BOOK.map((r) => [r.token.toLowerCase(), r.symbol]));
const FORBIDDEN = new RegExp('[' + String.fromCharCode(0xb7) + String.fromCharCode(0x2014) + ']');
const ID = 'GMRA-SGBK-FRBK-0003/0004';
const RUN = 'RUN-20261101-007';
const tx = (label) => REC.txs.find((t) => t.label === label);
const LIQ = ['wrap', 'approval', 'liquidation-cash leg', 'repayment leg', 'collateral-return leg'].map((l, i) => (l === 'wrap' ? REC.txs.filter((t) => t.label === 'wrap')[1] : tx(l)));
const LEG_OF = { wrap: 'liquidation-cash', approval: 'liquidation-cash', 'liquidation-cash leg': 'liquidation-cash', 'repayment leg': 'repayment', 'collateral-return leg': 'collateral-return' };
const LABEL_OF = { wrap: 'Wrap', approval: 'Approval', 'liquidation-cash leg': 'Liquidation', 'repayment leg': 'Repayment', 'collateral-return leg': 'Collateral return' };
const CHECKS = {
  'liquidation-cash': ['customer-due-diligence', 'sanctions-screening', 'transaction-threshold'],
  'liquidation-collateral': ['investor-eligibility', 'counterparty-due-diligence', 'holder-kyc-attestation'],
  repayment: ['customer-due-diligence', 'sanctions-screening', 'transaction-threshold'],
  'collateral-return': ['investor-eligibility', 'counterparty-due-diligence', 'holder-kyc-attestation'],
};
const NAMES = { 'customer-due-diligence': 'Customer due diligence', 'sanctions-screening': 'Sanctions screening', 'transaction-threshold': 'Transaction threshold',
  'investor-eligibility': 'Investor eligibility', 'counterparty-due-diligence': 'Counterparty due diligence', 'holder-kyc-attestation': 'Holder KYC attestation' };
let t0 = Date.parse('2026-11-01T22:38:41.000Z');
const at = () => new Date((t0 += 250)).toISOString();
const sse = (type, detail) => ({ type, at: at(), detail: { runId: RUN, scenario: 'repo:liquidate', ...detail } });

/** The host events of the recorded liquidation, in the order the service writes them. */
function hostEvents() {
  const out = [sse('run-start', {}), sse('run', { ok: null, text: 'M9 identified liquidator (Authorised FI), attestation, then the cash leg at discount', step: 'M9', outcome: 'pending', label: 'Named liquidator', id: ID })];
  for (const [leg, codes] of Object.entries(CHECKS)) {
    for (const c of codes) out.push(sse('run-check', { leg, phase: 'liquidate', attestation: `CA-7-${leg}`, check: { code: c, name: NAMES[c], outcome: 'PASS' } }));
    out.push(sse('run-proof', { leg, phase: 'liquidate', attestation: `CA-7-${leg}`, outcome: 'PASS', checks: codes.length }));
  }
  for (const t of LIQ) out.push(sse('run-tx', { chainId: 560048, hash: t.hash.toLowerCase(), block: t.blockNumber, leg: LEG_OF[t.label], label: LABEL_OF[t.label] }));
  out.push(sse('run', { ok: true, text: 'M9 LIQUIDATED, 9 legs', step: 'M9', outcome: 'ok', label: 'Liquidated', id: ID }));
  out.push(sse('run-done', { ok: true, id: ID }));
  return out;
}

/** The adapter fed as the map feeds it: each host event, then each transaction's receipt as it is read, then the book. */
function play(opts = {}) {
  const a = pcAdapter({ useCase: 'pc.repo.2d', symbols: SYMBOLS, ...opts });
  const out = [];
  for (const e of hostEvents()) {
    out.push(...a.event(e));
    if (e.type === 'run-tx') {
      const r = REC.txs.find((t) => t.hash.toLowerCase() === e.detail.hash);
      out.push(...a.receipt(RUN, r));
    }
  }
  out.push(...a.balances(RUN, BOOK, LIQ));
  return out;
}

test('constants: version 1, one ledger name and one explorer per chain, none for the test network', () => {
  assert.equal(VERSION, 1);
  assert.equal(LEDGERS[560048], 'International ledger');
  assert.equal(LEDGERS[6565], 'Shared ledger testnet');
  assert.equal(LEDGERS[65650], 'Shared ledger staging');
  assert.equal(EXPLORERS[6565], 'https://explorer.shared-ledger.eu/tx/');
  assert.equal(explorerUrl(65650, '0x' + 'a'.repeat(64)), undefined);
  assert.equal(explorerUrl(560048, 'tx 0x12'), undefined);
});

test('the recorded liquidation: checks, proofs, transactions, verifications, end, balances, in seq order', () => {
  const ev = play();
  assert.deepEqual(ev.map((e) => e.seq), ev.map((_, i) => i + 1), 'seq strictly increasing from 1');
  for (const e of ev) {
    assert.equal(e.v, 1); assert.equal(e.runId, RUN); assert.equal(e.host, 'pc'); assert.equal(e.useCase, 'pc.repo.2d'); assert.equal(e.op, 'repo:liquidate');
    assert.ok(!FORBIDDEN.test(e.label), e.label);
    assert.ok(typeof e.at === 'string' && e.at.includes('.'), 'time with milliseconds');
  }
  const kinds = ev.map((e) => e.kind);
  assert.deepEqual(kinds.slice(0, 17), ['instruction', 'check', 'check', 'check', 'proof', 'check', 'check', 'check', 'proof', 'check', 'check', 'check', 'proof', 'check', 'check', 'check', 'proof']);
  assert.deepEqual(kinds.slice(17), ['tx', 'tx', 'tx', 'verification', 'verification', 'verification', 'verification', 'tx', 'verification', 'verification', 'tx', 'verification', 'verification', 'end', 'balance', 'balance', 'balance', 'balance', 'balance']);
  assert.equal(ev[1].label, 'Customer due diligence PASS');
  assert.deepEqual(ev[1].check, { code: 'customer-due-diligence', name: 'Customer due diligence', outcome: 'PASS' });
  assert.equal(ev[4].label, 'Attestation PASS, liquidation cash leg');
  const txs = ev.filter((e) => e.kind === 'tx');
  assert.deepEqual(txs.map((e) => e.hash), LIQ.map((t) => t.hash.toLowerCase()), 'every hash from the named field');
  assert.deepEqual(txs.map((e) => e.label), ['Wrap', 'Approval', 'Liquidation', 'Repayment', 'Collateral return']);
  assert.deepEqual(txs.map((e) => e.block), [3932392, 3932393, 3932395, 3932397, 3932399]);
  assert.ok(txs.every((e) => e.explorerUrl === 'https://hoodi.etherscan.io/tx/' + e.hash && e.ledger === 'International ledger' && e.outcome === 'ok'));
  const ver = ev.filter((e) => e.kind === 'verification');
  assert.equal(ver.length, 8, 'eight PolicyRunComplete in the five receipts');
  assert.deepEqual(ver.slice(0, 4).map((e) => e.label), ['wEURX verified', 'wFUND verified', 'wEURX verified', 'wFUND verified']);
  assert.ok(ver.every((e) => e.hash && e.hash === txs.find((t) => t.hash === e.hash).hash), 'a verification names its transaction');
  assert.equal(ev.find((e) => e.kind === 'end').label, 'Liquidated');
});

test('the balance changes of the recorded liquidation, read from the receipts\' Transfer logs, in the book\'s order', () => {
  const bal = play().filter((e) => e.kind === 'balance');
  assert.deepEqual(bal.map((e) => e.label), ['Singapore FI +0.1571 wFUND', 'French FI +867.30 wEURX', 'Authorised FI -867.30 EURX', 'Authorised FI +9.84 wFUND', 'Morpho Blue market -10.00 wFUND']);
  const lq = bal.find((e) => e.label.startsWith('Authorised FI') && e.label.endsWith('EURX') && !e.label.endsWith('wEURX'));
  assert.deepEqual(lq.balances, [{ holder: 'lq', role: 'Authorised FI', symbol: 'EURX', token: '0x2e23b5a2A790AFF1d7431f7426C9FEEd9463519f', decimals: 18, change: '-867302849050000000000' }]);
  assert.equal(formatAmount('157065915654985093', 18), '0.1571');
  assert.equal(formatAmount('-867302849050000000000', 18), '-867.30');
  assert.equal(formatAmount('-10000000000000000000', 18), '-10.00');
});

test('a hash only in a line\'s text never becomes a transaction; a line with old fields keeps a safe label', () => {
  const a = pcAdapter({ useCase: 'pc.repo.2d' });
  a.event(sse('run-start', {}));
  const out = a.event(sse('run', { ok: true, text: 'M7 settled, tx 0x' + 'ab'.repeat(32) + ' landed', id: ID }));
  assert.equal(out.filter((e) => e.kind === 'tx').length, 0);
  assert.ok(!out.some((e) => JSON.stringify(e).includes('ab'.repeat(32)) && e.hash), 'no hash field from text');
  assert.ok(out.every((e) => !FORBIDDEN.test(e.label)));
  const bad = a.event(sse('run-tx', { chainId: 560048, hash: 'tx 0x' + 'cd'.repeat(32), leg: 'lend', label: 'Lend leg' }));
  assert.deepEqual(bad, [], 'a malformed hash field is dropped');
  const dirty = a.event(sse('run-tx', { chainId: 560048, hash: '0x' + 'ef'.repeat(32), leg: 'lend', label: 'Lend' + String.fromCharCode(0xb7) + 'leg' }));
  assert.ok(!FORBIDDEN.test(dirty[0].label));
  const again = a.event(sse('run-tx', { chainId: 560048, hash: '0x' + 'EF'.repeat(32), leg: 'lend', label: 'Lend leg' }));
  assert.deepEqual(again, [], 'a hash already shown is not shown twice, whatever its case');
});

test('a refusal at evaluation and a further handling: refusal and handover kinds, no transaction', () => {
  const a = pcAdapter({ useCase: 'pc.repo.2d' });
  a.event(sse('run-start', {}));
  const f = a.event(sse('run-check', { leg: 'liquidation-cash', phase: 'liquidate', attestation: 'CA-8', check: { code: 'customer-due-diligence', name: 'Customer due diligence', outcome: 'FAIL', evidence: 'no identity' } }));
  assert.equal(f[0].kind, 'check'); assert.equal(f[0].outcome, 'refused'); assert.equal(f[0].label, 'Customer due diligence FAIL');
  const r = a.event(sse('run', { ok: true, text: 'M9 unidentified liquidator: refused at evaluation, nothing submitted', step: 'M9', outcome: 'refused', label: 'Unidentified liquidator refused at evaluation', id: ID }));
  assert.equal(r[0].kind, 'refusal');
  const h = a.event(sse('run-proof', { leg: 'cash', phase: 'open', attestation: 'CA-9', outcome: 'FURTHER_HANDLING', checks: 3 }));
  assert.deepEqual(h.map((e) => e.kind), ['proof', 'handover']);
  assert.equal(h[1].label, 'Further handling: compliance officer');
});

test('the agent\'s session id travels on every event of a run it launched; another run of the host is not mixed in', () => {
  const a = pcAdapter({ useCase: 'pc.repo.2d', sessionId: 's-1', runId: RUN });
  const mine = a.event(sse('run-start', {}));
  assert.equal(mine[0].kind, 'agent'); assert.equal(mine[0].sessionId, 's-1'); assert.equal(mine[0].label, 'Run repo:liquidate launched');
  const other = a.event({ type: 'run-tx', at: at(), detail: { runId: 'RUN-20261101-008', scenario: 'repo:open-d', chainId: 560048, hash: '0x' + '12'.repeat(32), leg: 'lend', label: 'Lend leg' } });
  assert.deepEqual(other, [], 'an adapter bound to a run id drops the others');
});
