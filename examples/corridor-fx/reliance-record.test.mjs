// SPDX-License-Identifier: AGPL-3.0
// Witnesses of the reliance record: it reads the recorded live results, keeps the three roles apart,
// marks an agent by its mandate, and states what is not carried instead of filling it in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { relianceRecord, render } from './reliance-record.mjs';
import { termsValues, canonical, findTerms } from './reliance-terms.mjs';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));

test('conforming pass: two events, three roles apart, LEI equals the instruction', () => {
  const rows = relianceRecord(load('live-result-vlei.json'));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.side), ['source', 'arrival']);
  for (const r of rows) {
    assert.equal(r.verified.leiMatchesInstruction, true);
    assert.equal(r.verified.telStatus, 'issued');
    assert.equal(r.asserted.role, 'official role (OOR)');
    assert.ok(r.decided.tx.startsWith('0x') && r.decided.policy.startsWith('0x'));
    assert.ok(r.notCarried.length >= 3);
  }
});

test('agent pass: the mandate digest is present on the source event', () => {
  const rows = relianceRecord(load('live-result-agent.json'));
  const src = rows.find((r) => r.side === 'source');
  assert.equal(src.asserted.role, 'agent under mandate');
  assert.match(src.asserted.mandateDigest, /^0x[0-9a-f]{64}$/);
});

test('a result without vlei.reliance is refused, and the text never invents reliance terms', () => {
  assert.throws(() => relianceRecord({ vlei: {} }), /no vlei\.reliance/);
  const text = render(relianceRecord(load('live-result-vlei.json')));
  assert.match(text, /not carried by this record/);
  assert.match(text, /reliance terms/);
});

const demo = () => JSON.parse(readFileSync(new URL('./reliance-terms/demo-terms.json', import.meta.url), 'utf8'));

test('reliance terms: values are the keccak of the canonical document, key order does not matter', () => {
  const d = demo();
  const reordered = { dispute: d.dispute, allocation: d.allocation, version: d.version, relyingParty: d.relyingParty, status: d.status };
  assert.equal(canonical(reordered), canonical(d));
  assert.deepEqual(termsValues(reordered), termsValues(d));
  assert.equal(termsValues(d).allocation, 1);
  assert.throws(() => termsValues({ ...d, allocation: { scheme: 9 } }), /allocation\.scheme/);
  assert.notEqual(termsValues({ ...d, version: 2 }).termsHash, termsValues(d).termsHash, 'any change of the document changes the hash');
});

test('version 2 event: the terms are read, the document is found by its hash, the unmatched hash is reported', () => {
  const v = termsValues(demo());
  const result = load('live-result-vlei.json');
  const withTerms = (hash) => ({ ...result, vlei: { ...result.vlei, reliance: { source: result.vlei.reliance.source.map((e) => ({ ...e, terms: { termsHash: hash, allocation: v.allocation, disputeRef: v.disputeRef, sourceRef: '0x' + '55'.repeat(32) } })), arrival: [] } } });
  const [ok] = relianceRecord(withTerms(v.termsHash));
  assert.equal(ok.terms.hashVerified, true);
  assert.equal(ok.terms.document, 'demo-terms.json');
  assert.equal(ok.terms.allocationLabel, 'relying party');
  assert.equal(ok.notCarried.length, 1, 'only the assurance bound remains not carried');
  assert.match(render([ok]), /hash verified: true/);
  const [ko] = relianceRecord(withTerms('0x' + '77'.repeat(32)));
  assert.equal(ko.terms.hashVerified, false);
  assert.match(render([ko]), /not found in reliance-terms\/.*hash verified: false/);
  assert.equal(findTerms('0x' + '77'.repeat(32)), null);
});
