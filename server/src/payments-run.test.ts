// SPDX-License-Identifier: AGPL-3.0
// Witness of the PC service additions for the payment cases 1A and 1B (aiko-academy docs/agentic-demo/NEXT-pc-other-cases.md
// step B; specs/STEP-EVENT.md section 3.1, E-PC-2 and E-PC-5), written before the code. A FAKE transfer and stablecoin
// API stands in for the node and the chain: it writes its evidencing records through the real `noter`, as transfert.ts
// and stablecoin.ts do. Nothing reaches a chain or a node.
// Run: npm test -w server (node --import tsx --test).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const root = mkdtempSync(join(tmpdir(), 'pc-payments-'));
process.env.PC_DATA_DIR = join(root, 'data');
process.env.PC_DEPLOYMENTS_DIR = join(root, 'deployments');
const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
process.env.PC_FRENCH_BANK_ADDRESS = A(1);
process.env.PC_SINGAPORE_BANK_ADDRESS = A(2);

const MIDDLE_DOT = String.fromCharCode(0xb7);
const H = (c: string) => '0x' + c.repeat(64);
const UETR = '0x' + 'ab'.repeat(16);
const OTHER = '0x' + 'ef'.repeat(16);

type Ev = { type: string; detail?: Record<string, unknown> };
const events: Ev[] = [];
let base = '';
let server: ReturnType<express.Express['listen']>;
let noter: typeof import('./transfert.js').noter;
let amountSeen = '';
let lastTransfer: Record<string, unknown> | null = null;

const transferView = (status: string, o: Record<string, unknown> = {}) => ({ id: UETR, status, envelope: { parties: [{}, {}] }, legs: status === 'settled' ? [{}, {}, {}] : [], ...o });
const stableView = (status: string, o: Record<string, unknown> = {}) => ({ id: UETR, status, envelope: { parties: [{}, {}, {}] }, symbolSgdx: 'wSGDX', delivered: '84.25',
  attestations: [{ leg: 'leg1', attestation: { id: 'CA-7-leg1', outcome: status === 'further-handling' ? 'FURTHER_HANDLING' : status === 'rejected' ? 'REJECT' : 'PASS' } }, { leg: 'leg2', attestation: { id: 'CA-7-leg2', outcome: 'PASS' } }],
  legs: status === 'settled' ? [{}, {}] : [], ...o });
const NODE = [{ check: 'PC01', outcome: 'PASS' as const, evidence: '2 result(s) signed by the node', trustedIssuer: 'institution key in the ComplianceKeyRegistry' },
  { check: 'SAN01', outcome: 'PASS' as const }, { check: 'CFM01', outcome: 'PASS' as const }, { check: 'TR01', outcome: 'PASS' as const }];

before(async () => {
  ({ noter } = await import('./transfert.js'));
  const { abonner } = await import('./evenements.js');
  const { routeur: scenarios } = await import('./scenarios.js');
  abonner((e) => events.push(e as Ev));
  const fake = express.Router();
  fake.get('/api/wrappers', (_q, s) => { s.json([{ symbol: 'wCBDC-SGD' }]); });
  // 1A: the node's checks, one attestation for the payment
  fake.post('/api/transfer', (q, s) => { amountSeen = String(q.body.amount); lastTransfer = transferView('constructed'); s.json(lastTransfer); });
  fake.get('/api/transfer', (_q, s) => { s.json([lastTransfer ?? transferView('constructed')]); });
  fake.post('/api/transfer/:id/evaluate', (_q, s) => {
    const refused = Number(amountSeen) > 1_000_000;
    const results = refused ? NODE.map((r) => (r.check === 'CFM01' ? { ...r, outcome: 'FAIL' as const } : r)) : NODE;
    noter({ actionType: 'compliance-evaluation', transactionOrEventId: UETR, affectedObject: 'Compliance Rules Engine', actor: 'settlement node', outcome: refused ? 'REJECT' : 'PASS' },
      { checks: { leg: 'payment', phase: 'evaluate', attestation: 'CA-20261123-abab', outcome: refused ? 'REJECT' : 'PASS', results } });
    noter({ actionType: 'compliance-evaluation', transactionOrEventId: OTHER, affectedObject: 'x', actor: 'x', outcome: 'PASS' },
      { checks: { leg: 'payment', phase: 'evaluate', attestation: 'CA-OTHER', outcome: 'PASS', results: [{ check: 'PC01', outcome: 'PASS' }] } });
    lastTransfer = transferView(refused ? 'rejected' : 'evaluated', { attestation: { id: 'CA-20261123-abab', outcome: refused ? 'REJECT' : 'PASS', results } });
    s.json(lastTransfer);
  });
  fake.post('/api/transfer/:id/settle', (_q, s) => {
    noter({ actionType: 'transfer-under-policy', transactionOrEventId: UETR, affectedObject: 'Policy Wrapper wCBDC-SGD', actor: 'settlement node (orchestrator UC2a)', outcome: 'PASS', tx: H('4') as `0x${string}`, chainId: 560048 }, { tx: { leg: 'settlement' } });
    s.json(transferView('settled'));
  });
  // 1B: one attestation per leg; a review band ends in further handling
  fake.post('/api/stablecoin', (q, s) => { amountSeen = String(q.body.amount); s.json(stableView('constructed')); });
  fake.get('/api/stablecoin', (_q, s) => { s.json([stableView('constructed')]); });
  fake.post('/api/stablecoin/:id/evaluate', (_q, s) => {
    const n = Number(amountSeen);
    const status = n > 5_000_000 ? 'rejected' : n > 1_000_000 ? 'further-handling' : 'evaluated';
    const threshold = status === 'rejected' ? 'FAIL' : status === 'further-handling' ? 'FURTHER_HANDLING' : 'PASS';
    for (const leg of ['leg1', 'leg2']) {
      const t = leg === 'leg1' ? threshold : 'PASS';
      const outcome = t === 'PASS' ? 'PASS' : t === 'FAIL' ? 'REJECT' : 'FURTHER_HANDLING';
      noter({ actionType: 'compliance-evaluation', transactionOrEventId: UETR, affectedObject: `${leg} leg`, actor: 'Compliance Rules Engine (service)', outcome },
        { checks: { leg, phase: 'evaluate', attestation: `CA-7-${leg}`, outcome, results: [{ check: 'customer-due-diligence', outcome: 'PASS' }, { check: 'sanctions-screening', outcome: 'PASS' }, { check: 'transaction-threshold', outcome: t as 'PASS' }] } });
    }
    s.json(stableView(status));
  });
  fake.post('/api/stablecoin/:id/settle', (_q, s) => {
    noter({ actionType: 'transfer-under-policy', transactionOrEventId: UETR, affectedObject: 'Policy Wrapper wEURX', actor: 'FRBK', outcome: 'PASS', tx: H('5') as `0x${string}`, chainId: 560048 }, { tx: { block: 4000001, leg: 'leg1', fn: 'transfer', contract: 'wEURX' } });
    noter({ actionType: 'transfer-under-policy', transactionOrEventId: UETR, affectedObject: 'Policy Wrapper wSGDX', actor: 'FXD', outcome: 'PASS', tx: H('6') as `0x${string}`, chainId: 560048 }, { tx: { block: 4000003, leg: 'leg2', fn: 'transfer', contract: 'wSGDX' } });
    s.json(stableView('settled'));
  });
  const app = express();
  app.use(express.json());
  app.use('/', fake); app.use('/', scenarios);
  await new Promise<void>((ok) => { server = app.listen(0, '127.0.0.1', () => ok()); });
  const port = (server.address() as AddressInfo).port;
  process.env.PORT = String(port);
  base = `http://127.0.0.1:${port}`;
});
after(() => { server.close(); });

async function run(op: string, body: unknown = {}) {
  events.length = 0;
  const r = await fetch(`${base}/api/run/${op}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(r.status, 202, `${op} starts`);
  const { id } = (await r.json()) as { id: string };
  for (let i = 0; i < 300; i++) {
    const j = (await (await fetch(`${base}/api/run`)).json()) as { current: unknown; runs: { id: string; ok?: boolean; lines: { step: string; outcome: string; label: string; text: string }[] }[] };
    if (!j.current) return { id, run: j.runs.find((x) => x.id === id)! };
    await new Promise((x) => setTimeout(x, 10));
  }
  throw new Error('run did not end');
}
const of = (type: string, runId: string) => events.filter((e) => e.type === type && e.detail?.runId === runId);
const lines = (r: { lines: { step: string; outcome: string; label: string }[] }) => r.lines.map((l) => `${l.step} ${l.outcome} ${l.label}`);
const clean = (r: { lines: { label: string }[] }) => { for (const l of r.lines) assert.ok(!l.label.includes(MIDDLE_DOT), l.label); };

test('E-PC-2 1A: the payment run lines carry labels built from fields; a refusal says refused', async () => {
  const { run: r } = await run('transfer', { amount: '50' });
  assert.equal(r.ok, true);
  assert.deepEqual(lines(r), ['M2 ok Envelope, 50 EUR', 'M3 ok Attestation PASS', 'M4 pending Enforcement', 'M4 ok Settled, 3 legs']);
  clean(r);
  const { run: k } = await run('transfer:refused');
  assert.deepEqual(lines(k), ['M2 ok Envelope, 9000000 EUR', 'M3 refused Refused at evaluation, nothing submitted']);
  clean(k);
});

test('E-PC-2 1B: the stablecoin run lines carry labels built from fields; the review hands over, the refusal says refused', async () => {
  const { run: r } = await run('stablecoin', { amount: '50' });
  assert.deepEqual(lines(r), ['M2 ok Envelope, 50 EURX', 'M3 ok 2 attestations PASS', 'M4 pending Enforcement', 'M4 ok Settled, 2 legs']);
  clean(r);
  const { run: v } = await run('stablecoin:review');
  assert.deepEqual(lines(v), ['M2 ok Envelope, 4000000 EURX', 'M3 observed Further handling: compliance officer']);
  clean(v);
  const { run: k } = await run('stablecoin:refused');
  assert.deepEqual(lines(k), ['M2 ok Envelope, 9000000 EURX', 'M3 refused Refused at evaluation, nothing submitted']);
  clean(k);
});

test('E-PC-2 the step ops say the same as the whole runs', async () => {
  assert.deepEqual(lines((await run('transfer:initiate', { amount: '50' })).run), ['M2 ok Envelope, 50 EUR']);
  assert.deepEqual(lines((await run('transfer:evaluate')).run), ['M3 ok Attestation PASS']);
  assert.deepEqual(lines((await run('transfer:settle')).run), ['M4 pending Enforcement', 'M4 ok Settled, 3 legs']);
  assert.deepEqual(lines((await run('stablecoin:initiate', { amount: '50' })).run), ['M2 ok Envelope, 50 EURX']);
  assert.deepEqual(lines((await run('stablecoin:evaluate')).run), ['M3 ok 2 attestations PASS']);
  assert.deepEqual(lines((await run('stablecoin:settle')).run), ['M4 pending Enforcement', 'M4 ok Settled, 2 legs']);
});

test('E-PC-5 1A: one run-check per node result and one run-proof, under the run only', async () => {
  const { id } = await run('transfer', { amount: '50' });
  const checks = of('run-check', id).map((e) => e.detail!);
  assert.deepEqual(checks.map((c) => `${(c.check as { code: string }).code} ${(c.check as { name: string }).name} ${(c.check as { outcome: string }).outcome}`),
    ['PC01 Customer due diligence PASS', 'SAN01 Sanctions screening PASS', 'CFM01 Transaction threshold PASS', 'TR01 Travel Rule packet PASS']);
  assert.deepEqual(of('run-proof', id).map((e) => `${e.detail!.leg} ${e.detail!.attestation} ${e.detail!.outcome} ${e.detail!.checks}`), ['payment CA-20261123-abab PASS 4']);
  assert.deepEqual(of('run-tx', id).map((e) => `${e.detail!.hash} ${e.detail!.label}`), [`${H('4')} Settlement`]);
});

test('E-PC-5 1B: per leg checks and proofs; the review\'s threshold check is FURTHER_HANDLING', async () => {
  const { id } = await run('stablecoin', { amount: '50' });
  assert.equal(of('run-check', id).length, 6);
  assert.deepEqual(of('run-proof', id).map((e) => `${e.detail!.leg} ${e.detail!.outcome} ${e.detail!.checks}`), ['leg1 PASS 3', 'leg2 PASS 3']);
  assert.deepEqual(of('run-tx', id).map((e) => e.detail!.label), ['Leg 1', 'Leg 2'], 'the legs in words');
  const { id: rv } = await run('stablecoin:review');
  const t = of('run-check', rv).find((e) => (e.detail!.check as { code: string }).code === 'transaction-threshold' && e.detail!.leg === 'leg1');
  assert.equal((t!.detail!.check as { outcome: string }).outcome, 'FURTHER_HANDLING');
  assert.deepEqual(of('run-proof', rv).map((e) => `${e.detail!.leg} ${e.detail!.outcome}`), ['leg1 FURTHER_HANDLING', 'leg2 PASS']);
  assert.equal(of('run-tx', rv).length, 0, 'nothing submitted');
});

// E-PC-5, the type guard itself: an evaluation record without its checks does not compile (tsc reads this file; were the
// guard gone, the directive below would be unused and tsc would fail)
export const evaluationWithoutChecks = () =>
  // @ts-expect-error an evaluation record must carry each check's result
  noter({ actionType: 'compliance-evaluation', transactionOrEventId: UETR, affectedObject: 'x', actor: 'x', outcome: 'PASS' });

test('E-PC-1 1A: the bridge legs in words, each a transaction of its own ledger', async () => {
  const { labelTx } = await import('./annonces.js');
  assert.equal(labelTx('bridge-deposit', 'bridge-eur'), 'EUR bridge deposit');
  assert.equal(labelTx('bridge-deposit', 'bridge-sgd'), 'SGD bridge deposit');
  assert.equal(labelTx('bridge-release', 'unwrap-sgd'), 'SGD release');
  assert.equal(labelTx('transfer-under-policy', 'settlement'), 'Settlement');
});
