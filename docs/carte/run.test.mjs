// SPDX-License-Identifier: AGPL-3.0
// Witness of the map runtime's reducer (carte/reducer.js, an ES module: apps/bank is type module; .js because nginx serves no .mjs type), written before the module. Run:
//   node --test apps/bank/public/concept/carte/run.test.mjs
// The events reproduce what the node writes (server/src/index.ts: the function that appends a line to a run and emits
// it as an event, and its callers): eventType DEMO_RUN, data { runId, op, ok, text, ...run.ref }. The replay records
// reproduce /api/demo/replay (toRequestDto).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXPLORERS, explorerUrl, initialState, reduce, isTxHash, activeToPost, SEEN_MAX, BUFFER_MAX } from './reducer.js';
// public testnet addresses of the recorded book, read on 2026-11-12
var ADDR = {
  deliveryTo: '0x85711D76479fcB145Fa98de4322CA361b129BAe0',
  reserve: '0xbC2060BE78E637E16cD09a856dF2eE2534A59a80',
  sg: '0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde',
};
var TOK = {
  eurxArrival: '0x939731bADd5c55070f563CD0a5293e835586C91F',
  sgdx: '0x48660bd73791264d1ced1b3451e313a85d58c15b',
  wsgdx: '0xd8b0f8795141a0B2736BeF452726A39d55638f40',
};

const H1 = '0x' + '1a'.repeat(32);
const H2 = '0x' + '2b'.repeat(32);
const H3 = '0x' + '3c'.repeat(32);
const H4 = '0x' + '4d'.repeat(32);
const H5 = '0x' + '5e'.repeat(32);
let seq = 0;
const ev = (runId, ok, text, ref = {}) => ({
  eventId: `evt_${++seq}`, eventType: 'DEMO_RUN', timestamp: `2026-11-06T13:00:${String(seq % 60).padStart(2, '0')}.000Z`,
  preValidationId: null, data: { runId, op: 'x', ok, text, ...ref },
});
const ZONES = [{ id: 'fr', op: 'uc2a:initiate' }, { id: 'wrapper', op: 'uc2a:settle' }, { id: 'seal', op: 'uc2a:refused' }];
const run = (s, ...actions) => actions.reduce((acc, a) => reduce(acc, a), s);

test('explorer table and urls', () => {
  assert.equal(EXPLORERS[560048], 'https://hoodi.etherscan.io/tx/');
  assert.equal(EXPLORERS[6565], 'https://explorer.shared-ledger.eu/tx/');
  assert.equal(EXPLORERS[7020], 'https://explorer.sgd.cbdc-testnet.com/tx/');
  assert.equal(EXPLORERS[11155111], 'https://sepolia.etherscan.io/tx/');
  assert.equal(EXPLORERS[421614], 'https://sepolia.arbiscan.io/tx/');
  assert.equal(explorerUrl(H1, 560048), 'https://hoodi.etherscan.io/tx/' + H1);
  assert.equal(explorerUrl(H1, '6565'), 'https://explorer.shared-ledger.eu/tx/' + H1);
  assert.equal(explorerUrl(H1, null), null, 'no chain, no link: never a default explorer');
  assert.equal(explorerUrl(H1, 1), null, 'unknown chain, no link');
  assert.equal(explorerUrl('0x1234', 560048), null, 'not a 32-byte hash');
  assert.equal(isTxHash(H1), true);
  assert.equal(isTxHash(H1.toUpperCase().replace('0X', '0x')), true);
  assert.equal(isTxHash('0x' + 'g'.repeat(64)), false);
  assert.equal(isTxHash(H1 + 'ff'), false);
});

test('initial state: every zone idle, nothing active', () => {
  const s = initialState(ZONES);
  assert.deepEqual(Object.keys(s.zones), ['fr', 'wrapper', 'seal']);
  for (const z of Object.values(s.zones)) {
    assert.equal(z.state, 'idle');
    assert.deepEqual(z.lines, []);
    assert.deepEqual(z.txs, []);
    assert.deepEqual(z.ids, []);
  }
  assert.equal(s.zones.fr.op, 'uc2a:initiate');
  assert.equal(s.active, null);
  assert.deepEqual(s.queue, []);
  assert.deepEqual(s.buffer, []);
});

test('reduce never mutates its input', () => {
  const s0 = initialState(ZONES);
  const frozen = JSON.stringify(s0);
  const s1 = reduce(s0, { type: 'click', zone: 'fr' });
  assert.equal(JSON.stringify(s0), frozen);
  assert.notEqual(s1, s0);
});

test('a click on an unknown zone changes nothing', () => {
  const s0 = initialState(ZONES);
  assert.deepEqual(reduce(s0, { type: 'click', zone: 'nope' }), s0);
});

test('happy path UC2a initiate: waiting, buffered first line, running, done with the attestation', () => {
  let s = initialState(ZONES);
  s = reduce(s, { type: 'click', zone: 'fr' });
  assert.equal(s.zones.fr.state, 'waiting');
  assert.deepEqual(s.active, { zone: 'fr', runId: null, posted: false });
  assert.deepEqual(activeToPost(s), { zone: 'fr', op: 'uc2a:initiate' });
  s = reduce(s, { type: 'posting' });
  assert.equal(s.active.posted, true);
  assert.equal(activeToPost(s), null, 'posted once, never twice');
  // the node writes its first line before answering 202: buffered
  s = reduce(s, { type: 'event', event: ev('run-a', null, 'Initiate (UC2a) · 1 step(s)') });
  assert.equal(s.buffer.length, 1);
  assert.equal(s.zones.fr.lines.length, 0);
  s = reduce(s, { type: 'accepted', runId: 'run-a' });
  assert.equal(s.zones.fr.state, 'running');
  assert.equal(s.active.runId, 'run-a');
  assert.equal(s.buffer.length, 0, 'buffer flushed into the zone');
  assert.equal(s.zones.fr.lines.length, 1);
  assert.equal(s.zones.fr.lines[0].text, 'Initiate (UC2a) · 1 step(s)');
  const ref = { uetr: 'u-1', preValidationId: 'pv-1', corridor: 'uc2a-euraud' };
  s = run(s,
    { type: 'event', event: ev('run-a', true, 'FR to AU · initiated · UETR u-1', ref) },
    { type: 'event', event: ev('run-b', true, 'someone else', {}) },
    { type: 'event', event: ev('run-a', null, 'pre-validation by the nodes (checks, proofs, attestation)', ref) },
    { type: 'event', event: ev('run-a', true, 'COMPLIANT · compliance attestation on the Attestation Registry', ref) },
    { type: 'event', event: ev('run-a', true, 'done', ref) });
  assert.equal(s.zones.fr.lines.length, 5, 'the other run is ignored');
  assert.deepEqual(s.zones.fr.ids, ['pv-1'], 'request ids collected once');
  assert.equal(s.zones.fr.uetr, 'u-1');
  assert.equal(s.zones.fr.state, 'done');
  assert.equal(s.active, null);
  assert.equal(s.zones.fr.lines[0].ok, true, 'a running line is closed by the next line');
  s = reduce(s, { type: 'records', zone: 'fr', records: [{ found: true, id: 'pv-1', attestTx: H5, settlementChainId: null }] });
  assert.deepEqual(s.zones.fr.txs, [{ hash: H5, chainId: 560048, label: 'attestation', url: explorerUrl(H5, 560048) }]);
});

test('settle: the DEMO_RUN hash has no chain until the record names it; legs and clearing join, no duplicates', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'wrapper' }, { type: 'posting' }, { type: 'accepted', runId: 'run-s' });
  const ref = { preValidationId: 'pv-2' };
  s = run(s,
    { type: 'event', event: ev('run-s', null, 'settlement instructed by the node (bridges: two to four minutes)', ref) },
    { type: 'event', event: ev('run-s', true, `settled · uc2a · tx ${H1}`, ref) });
  assert.equal(s.zones.wrapper.txs.length, 1);
  assert.deepEqual(s.zones.wrapper.txs[0], { hash: H1, chainId: null, label: 'settlement', url: null });
  s = run(s, { type: 'event', event: ev('run-s', true, 'done', ref) });
  assert.equal(s.zones.wrapper.state, 'done');
  s = reduce(s, { type: 'records', zone: 'wrapper', records: [{
    found: true, id: 'pv-2', settlementTx: H1.toUpperCase().replace('0X', '0x'), settlementChainId: 560048,
    settlementLegs: { wrapTx: H2, leg1Tx: H3, slClearing: { tx: H4, chainId: 6565 } },
  }] });
  const byHash = Object.fromEntries(s.zones.wrapper.txs.map((t) => [t.hash, t]));
  assert.equal(s.zones.wrapper.txs.length, 4, 'the settlement hash in another case is the same transaction');
  assert.equal(byHash[H1].chainId, 560048);
  assert.equal(byHash[H1].url, explorerUrl(H1, 560048));
  assert.equal(byHash[H1].label, 'settlement');
  assert.equal(byHash[H2].label, 'wrap');
  assert.equal(byHash[H2].chainId, 560048);
  assert.equal(byHash[H3].label, 'leg 1');
  assert.equal(byHash[H4].label, 'Shared Ledger clearing');
  assert.equal(byHash[H4].chainId, 6565);
  assert.equal(byHash[H4].url, 'https://explorer.shared-ledger.eu/tx/' + H4);
});

test('a price line is on Hoodi: the oracle the node signs lives there', () => {
  const Z = [{ id: 'price', op: 'uc3:price-down' }];
  let s = run(initialState(Z), { type: 'click', zone: 'price' }, { type: 'posting' }, { type: 'accepted', runId: 'run-p' });
  s = run(s, { type: 'event', event: ev('run-p', true, `price -25% (12.0791 per unit) · signed by the node · tx ${H3}`) },
    { type: 'event', event: ev('run-p', true, 'done') });
  assert.deepEqual(s.zones.price.txs, [{ hash: H3, chainId: 560048, label: 'signed price', url: explorerUrl(H3, 560048) }]);
  assert.equal(s.zones.price.state, 'done');
});

test('the refused twin ends refused, as intended, with the refusal on its chain', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'seal' }, { type: 'posting' }, { type: 'accepted', runId: 'run-r' });
  const ref = { preValidationId: 'pv-3' };
  s = run(s,
    { type: 'event', event: ev('run-r', true, 'FR to AU · initiated · UETR u-3 · refused twin (tampered proof)', ref) },
    { type: 'event', event: ev('run-r', true, 'refused on chain, as intended · proof does not verify', ref) },
    { type: 'event', event: ev('run-r', true, 'done', ref) });
  assert.equal(s.zones.seal.state, 'refused');
  s = reduce(s, { type: 'records', zone: 'seal', records: [{ found: true, id: 'pv-3', refusal: { reason: 'InvalidProof', txHash: H2, chainId: 560048 } }] });
  assert.deepEqual(s.zones.seal.txs, [{ hash: H2, chainId: 560048, label: 'refusal', url: explorerUrl(H2, 560048) }]);
});

test('a stopped run fails the zone and frees the node', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'wrapper' }, { type: 'posting' }, { type: 'accepted', runId: 'run-f' });
  s = reduce(s, { type: 'event', event: ev('run-f', false, 'stopped · no COMPLIANT request of this corridor to settle: initiate first') });
  assert.equal(s.zones.wrapper.state, 'failed');
  assert.equal(s.zones.wrapper.lines.at(-1).ok, false);
  assert.equal(s.active, null);
});

test('one run at a time: clicks queue in order, once each; done starts the next', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'accepted', runId: 'run-1' });
  s = run(s, { type: 'click', zone: 'wrapper' }, { type: 'click', zone: 'seal' }, { type: 'click', zone: 'wrapper' }, { type: 'click', zone: 'fr' });
  assert.deepEqual(s.queue, ['wrapper', 'seal'], 'no duplicate, the active zone is not queued again');
  assert.equal(s.zones.wrapper.state, 'waiting');
  s = reduce(s, { type: 'event', event: ev('run-1', true, 'done') });
  assert.equal(s.zones.fr.state, 'done');
  assert.deepEqual(s.active, { zone: 'wrapper', runId: null, posted: false });
  assert.deepEqual(s.queue, ['seal']);
  assert.deepEqual(activeToPost(s), { zone: 'wrapper', op: 'uc2a:settle' });
});

test('a 409 is a wait: the zone stays waiting and is posted again', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' });
  s = reduce(s, { type: 'busy' });
  assert.equal(s.zones.fr.state, 'waiting');
  assert.deepEqual(s.active, { zone: 'fr', runId: null, posted: false });
  assert.deepEqual(activeToPost(s), { zone: 'fr', op: 'uc2a:initiate' });
});

test('an HTTP refusal of the post fails the zone with its message and moves the queue on', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'click', zone: 'seal' });
  s = reduce(s, { type: 'rejected', message: 'unknown operation "x"' });
  assert.equal(s.zones.fr.state, 'failed');
  assert.equal(s.zones.fr.lines.at(-1).text, 'unknown operation "x"');
  assert.equal(s.zones.fr.lines.at(-1).ok, false);
  assert.deepEqual(s.active, { zone: 'seal', runId: null, posted: false });
});

test('a new click on a finished zone starts it again from a clean slate', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'accepted', runId: 'run-1' },
    { type: 'event', event: ev('run-1', true, `x · tx ${H1}`, { preValidationId: 'pv-9' }) }, { type: 'event', event: ev('run-1', true, 'done') });
  assert.equal(s.zones.fr.txs.length, 1);
  s = reduce(s, { type: 'click', zone: 'fr' });
  assert.equal(s.zones.fr.state, 'waiting');
  assert.deepEqual(s.zones.fr.lines, []);
  assert.deepEqual(s.zones.fr.txs, []);
  assert.deepEqual(s.zones.fr.ids, []);
});

test('replayed events (catch-up of a fresh stream) never drive a zone', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'accepted', runId: 'run-1' });
  const old = { ...ev('run-1', true, 'done'), replay: true };
  s = reduce(s, { type: 'event', event: old });
  assert.equal(s.zones.fr.state, 'running');
});

test('the same event twice (three streams carry it) counts once', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'accepted', runId: 'run-1' });
  const e = ev('run-1', true, `settled · tx ${H1}`);
  s = run(s, { type: 'event', event: e }, { type: 'event', event: e });
  assert.equal(s.zones.fr.lines.length, 1);
  assert.equal(s.zones.fr.txs.length, 1);
});

test('non DEMO_RUN events are ignored by the reducer', () => {
  const s0 = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'accepted', runId: 'run-1' });
  const s1 = reduce(s0, { type: 'event', event: { eventId: 'e-x', eventType: 'ONCHAIN_SETTLEMENT_RECORDED', data: { tx: H1, chainId: 560048 } } });
  assert.deepEqual(s1.zones, s0.zones);
});

test('balances: positions that moved between before and after, by actor and token', () => {
  const before = { useCases: [{ actors: [{ name: 'French FI', balances: [{ symbol: 'wEUR', balance: '100' }, { symbol: 'AUDX', balance: '5' }] }] }] };
  const after = { useCases: [{ actors: [{ name: 'French FI', balances: [{ symbol: 'wEUR', balance: '50' }, { symbol: 'AUDX', balance: '5' }] }] }] };
  const s = reduce(initialState(ZONES), { type: 'balances', zone: 'fr', before, after });
  assert.deepEqual(s.zones.fr.moves, [{ actor: 'French FI', token: 'wEUR', before: 100, after: 50, delta: -50 }]);
});

test('a refused post with an empty queue frees the node', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' });
  s = reduce(s, { type: 'rejected', message: 'HTTP 502' });
  assert.equal(s.zones.fr.state, 'failed');
  assert.equal(s.active, null);
  assert.deepEqual(s.queue, []);
});

test('balances read the tokens list and the formatted or value fields as well', () => {
  const before = { useCases: [{ actors: [{ code: 'FXP1', tokens: [{ token: 'wAUD', formatted: '10.5' }, { token: 'EURX', value: 3 }] }] }] };
  const after = { useCases: [{ actors: [{ code: 'FXP1', tokens: [{ token: 'wAUD', formatted: '12' }, { token: 'EURX', value: 3 }] }] }] };
  const s = reduce(initialState(ZONES), { type: 'balances', zone: 'wrapper', before, after });
  assert.deepEqual(s.zones.wrapper.moves, [{ actor: 'FXP1', token: 'wAUD', before: 10.5, after: 12, delta: 1.5 }]);
});

test('the buffer keeps the latest lines only while a post waits', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' });
  for (let i = 0; i < BUFFER_MAX + 20; i++) s = reduce(s, { type: 'event', event: ev('run-other', true, `line ${i}`) });
  assert.equal(s.buffer.length, BUFFER_MAX);
  assert.equal(s.buffer.at(-1).data.text, `line ${BUFFER_MAX + 19}`);
});

test('the seen ids are bounded over a long day', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'accepted', runId: 'run-long' });
  for (let i = 0; i < SEEN_MAX + 30; i++) s = reduce(s, { type: 'event', event: ev('run-long', true, `step ${i}`) });
  assert.equal(s.seen.length, SEEN_MAX);
  assert.equal(s.zones.fr.lines.length, SEEN_MAX + 30);
});

test('bridge deposits: out on the Shared Ledger side, back on Hoodi, whatever the record chainId says', () => {
  // recorded 2026-11-04 (motion-design/settlement-ii/facts/facts.json, uc2a-euraud accepted): the outbound deposit's block
  // 2074052 is a Shared Ledger height, the return deposit's hash has its receipt at Hoodi block 3947920; both records
  // carry chainId 6565. The record's keys are the settlement node's own names, kept as the node spells them
  const legs = { pont: { aller: { sens: 'SL->Hoodi', devise: 'EUR', chainId: 6565, depotTx: H1 }, retour: { sens: 'Hoodi->SL', devise: 'EUR', chainId: 6565, depotTx: H2 } },
    pontDest: { aller: { sens: 'SL->Hoodi', devise: 'AUD', chainId: 6565, depotTx: H3 }, retourErreur: 'transaction execution reverted' } };
  const s = reduce(initialState(ZONES), { type: 'records', zone: 'wrapper', records: [{ found: true, settlementTx: H4, settlementChainId: 560048, settlementLegs: legs }] });
  const byHash = Object.fromEntries(s.zones.wrapper.txs.map((t) => [t.hash, t]));
  assert.equal(s.zones.wrapper.txs.length, 4);
  assert.deepEqual(byHash[H1], { hash: H1, chainId: 6565, label: 'EUR bridge deposit, Shared Ledger to Hoodi', url: explorerUrl(H1, 6565) });
  assert.deepEqual(byHash[H2], { hash: H2, chainId: 560048, label: 'EUR bridge return, Hoodi to Shared Ledger', url: explorerUrl(H2, 560048) });
  assert.deepEqual(byHash[H3], { hash: H3, chainId: 6565, label: 'AUD bridge deposit, Shared Ledger to Hoodi', url: explorerUrl(H3, 6565) });
  assert.equal(byHash[H4].label, 'settlement');
});

test('events without an id are all applied, never deduplicated against each other', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'accepted', runId: 'run-n' });
  const bare = (text) => ({ eventType: 'DEMO_RUN', timestamp: '2026-11-06T13:00:00.000Z', data: { runId: 'run-n', ok: true, text } });
  s = run(s, { type: 'event', event: bare('step one') }, { type: 'event', event: bare('step two') }, { type: 'event', event: bare('done') });
  assert.equal(s.zones.fr.lines.length, 3);
  assert.equal(s.zones.fr.state, 'done');
});

// measured live on 2026-11-06 (15:06:52 UTC): the node broadcasts a run's lines out of order (the function that writes a
// run's line does not wait for emitEvent, which awaits its insert), so « done » arrived before « price -25% ... tx 0x... »
// and the map missed the tx
test('a line that arrives after « done » still lands on its finished zone', () => {
  const Z = [{ id: 'down', op: 'uc3:price-down' }, { id: 'open', op: 'uc3:open' }];
  let s = run(initialState(Z), { type: 'click', zone: 'down' }, { type: 'posting' }, { type: 'accepted', runId: 'run-d' },
    { type: 'event', event: ev('run-d', true, 'done') });
  assert.equal(s.zones.down.state, 'done');
  assert.equal(s.active, null);
  s = reduce(s, { type: 'event', event: ev('run-d', true, `price -25% (12.23916864 per unit) · signed by the node · tx ${H3}`) });
  assert.deepEqual(s.zones.down.txs, [{ hash: H3, chainId: 560048, label: 'signed price', url: explorerUrl(H3, 560048) }]);
  assert.equal(s.zones.down.lines.length, 2);
  assert.equal(s.zones.down.state, 'done');
});

test('a refusal line after « done » turns the finished zone refused', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'seal' }, { type: 'posting' }, { type: 'accepted', runId: 'run-x' },
    { type: 'event', event: ev('run-x', true, 'done') });
  assert.equal(s.zones.seal.state, 'done');
  s = reduce(s, { type: 'event', event: ev('run-x', true, 'refused on chain, as intended') });
  assert.equal(s.zones.seal.state, 'refused');
});

test('late lines reach a finished zone even while the next zone runs, and only the last five finished runs', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'fr' }, { type: 'posting' }, { type: 'accepted', runId: 'run-a' },
    { type: 'click', zone: 'wrapper' }, { type: 'event', event: ev('run-a', true, 'done') }, { type: 'posting' }, { type: 'accepted', runId: 'run-b' });
  s = reduce(s, { type: 'event', event: ev('run-a', true, `late · tx ${H4}`) });
  assert.equal(s.zones.fr.txs.length, 1);
  assert.equal(s.zones.wrapper.txs.length, 0);
  assert.equal(s.active.runId, 'run-b');
  for (let i = 0; i < 6; i++) s = reduce(s, { type: 'finished', runId: `x-${i}`, zone: 'seal' }) ;
  assert.equal(s.finished.length, 5);
  assert.equal(s.finished.some((f) => f.runId === 'run-a'), false);
});

test('a receipt marks its transaction; a reverted settlement makes the zone refused, reverted on chain', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'seal' }, { type: 'posting' }, { type: 'accepted', runId: 'run-t' },
    { type: 'event', event: ev('run-t', true, `settled · settlement-adapter-direct · tx ${H1}`) }, { type: 'event', event: ev('run-t', true, 'done') });
  assert.equal(s.zones.seal.state, 'done');
  s = reduce(s, { type: 'records', zone: 'seal', records: [{ found: true, settlementLegs: { pont: { aller: { sens: 'SL->Hoodi', devise: 'EUR', chainId: 6565, depotTx: H2 } } } }] });
  s = reduce(s, { type: 'receipt', hash: H2, status: 'success' });
  assert.equal(s.zones.seal.txs.find((t) => t.hash === H2).status, 'success');
  assert.equal(s.zones.seal.state, 'done');
  s = reduce(s, { type: 'receipt', hash: H1.toUpperCase().replace('0X', '0x'), status: 'failed' });
  assert.equal(s.zones.seal.txs.find((t) => t.hash === H1).status, 'failed');
  assert.equal(s.zones.seal.state, 'refused');
  assert.equal(s.zones.seal.reverted, true);
});

test('a receipt for a hash no zone holds changes nothing', () => {
  const s0 = initialState(ZONES);
  assert.deepEqual(reduce(s0, { type: 'receipt', hash: H5, status: 'failed' }).zones, s0.zones);
});

// measured live 2026-11-06: the run route printed « settled · settlement-adapter-direct · tx » for three refusals (its
// line reads r.ok, true for a refusal), while the request held request_data.refusal and no settlement: the record decides
test('a record that carries a refusal turns a done zone refused and names its transaction', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'seal' }, { type: 'posting' }, { type: 'accepted', runId: 'run-r2' },
    { type: 'event', event: ev('run-r2', true, `settled · settlement-adapter-direct · tx ${H1}`) }, { type: 'event', event: ev('run-r2', true, 'done') });
  assert.equal(s.zones.seal.state, 'done');
  s = reduce(s, { type: 'records', zone: 'seal', records: [{ found: true, settlementStatus: null, refusal: { reason: 'ProofMismatch', txHash: H1, chainId: 560048 } }] });
  assert.equal(s.zones.seal.state, 'refused');
  assert.deepEqual(s.zones.seal.txs, [{ hash: H1, chainId: 560048, label: 'refusal', url: explorerUrl(H1, 560048) }]);
});

test('the hash of a refusal line is the refusal (the route writes « refused on chain, as intended · reason · tx »)', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'seal' }, { type: 'posting' }, { type: 'accepted', runId: 'run-q' });
  s = run(s, { type: 'event', event: ev('run-q', true, `refused on chain, as intended · ProofMismatch · tx ${H2}`) }, { type: 'event', event: ev('run-q', true, 'done') });
  assert.equal(s.zones.seal.state, 'refused');
  assert.deepEqual(s.zones.seal.txs, [{ hash: H2, chainId: null, label: 'refusal', url: null }]);
});

// PC-pc (phase B): its « anyone » liquidator is refused off chain, at evaluation; its transactions are read from the
// repo, not from the lines, and handed to the zone as a list
test('a refusal at evaluation ends the zone refused (PC-pc wording)', () => {
  let s = run(initialState(ZONES), { type: 'click', zone: 'seal' }, { type: 'posting' }, { type: 'accepted', runId: 'RUN-1' });
  s = run(s, { type: 'event', event: ev('RUN-1', true, 'M9 · unidentified liquidator: refused at evaluation, nothing submitted (KYC FAIL)') }, { type: 'event', event: ev('RUN-1', true, 'done') });
  assert.equal(s.zones.seal.state, 'refused');
});

test('a list of transactions lands on its zone with their chains, once each', () => {
  let s = reduce(initialState(ZONES), { type: 'txs', zone: 'wrapper', txs: [{ hash: H1, chainId: 560048, label: 'open: lend leg' }, { hash: H1, chainId: 560048, label: 'again' }, { hash: '0x12', chainId: 560048, label: 'not a hash' }, { hash: H2, chainId: 6565, label: 'wrap' }] });
  assert.deepEqual(s.zones.wrapper.txs, [{ hash: H1, chainId: 560048, label: 'open: lend leg', url: explorerUrl(H1, 560048) }, { hash: H2, chainId: 6565, label: 'wrap', url: explorerUrl(H2, 6565) }]);
  assert.deepEqual(reduce(s, { type: 'txs', zone: 'nope', txs: [] }).zones, s.zones);
});

// ---------- the corridor played live (prompt 15, 2026-11-10): docs/carte/live.js ----------
import { isMock, postOutcome, replayHref, lzTxs, LZ_LABELS, shouldAskPlatform, platformReply, PLATFORM_ORIGIN, LZ_OPS } from './live.js';

test('corridor: live by default, the replay only on ?mock', () => {
  assert.equal(isMock(''), false, 'no query: live');
  assert.equal(isMock('?live'), false, 'the platform frames ?live: live');
  assert.equal(isMock('?mock'), true);
  assert.equal(isMock('?v=lz&mock'), true);
});

test('corridor: a 202 starts the pass, the page follows the events', () => {
  assert.deepEqual(postOutcome(202, { runId: 'RUN-20261110-001' }), { kind: 'accepted', runId: 'RUN-20261110-001' });
  assert.deepEqual(postOutcome(202, { id: 'RUN-x' }), { kind: 'accepted', runId: 'RUN-x' }, 'the service answers its Run, keyed id');
});

test('corridor: a 409 is « one pass at a time », a wait, never a failure', () => {
  const o = postOutcome(409, { error: 'a scenario is running' });
  assert.equal(o.kind, 'busy');
  assert.match(o.message, /one pass at a time/);
  // the reducer keeps the zone waiting and lets the page post again
  let s = initialState([{ id: 'pass', op: 'lz:compliant' }]);
  s = run(s, { type: 'click', zone: 'pass' }, { type: 'posting' }, { type: 'busy' });
  assert.equal(s.zones.pass.state, 'waiting');
  assert.deepEqual(activeToPost(s), { zone: 'pass', op: 'lz:compliant' }, 'posted again after the wait');
});

test('corridor: a 403 of the guard and a 503 without runner offer the replay', () => {
  const g = postOutcome(403, { error: 'forbidden' });
  assert.equal(g.kind, 'replay');
  assert.match(g.message, /open to platform admins and the demo network: watch the replay/);
  assert.equal(postOutcome(401, { error: 'Missing authorization header' }).kind, 'replay', 'the platform: not signed in');
  const n = postOutcome(503, { error: 'no corridor runner on this host' });
  assert.equal(n.kind, 'replay');
  assert.match(n.message, /not available right now: watch the replay/);
  assert.deepEqual(postOutcome(400, { error: 'scenario must be one of x' }), { kind: 'rejected', message: 'scenario must be one of x' });
  assert.equal(postOutcome(500, {}).message, 'HTTP 500');
});

test('corridor: the replay link keeps the page and swaps ?live for ?mock', () => {
  assert.equal(replayHref('/concept/corridor', '?live'), '/concept/corridor?mock');
  assert.equal(replayHref('/concept/corridor', ''), '/concept/corridor?mock');
  assert.equal(replayHref('/concept/carte/', '?v=lz'), '/concept/carte/?v=lz&mock', 'the draft folder keeps its scene');
});

test('corridor: the end of a pass becomes captioned explorer links, one per hash, corridor chains only', () => {
  const detail = { runId: 'RUN-1', ok: true, txs: [
    { chainId: 11155111, hash: H1, leg: 'wrap' },
    { chainId: 11155111, hash: H2, leg: 'transfer-source' },
    { chainId: 11155111, hash: H2, leg: 'lock' },
    { chainId: 421614, tx: H3, leg: 'swap' },
    { chainId: 421614, hash: H4, leg: 'unwrap' },
    { chainId: 560048, hash: H5, leg: 'wrap' },
    { chainId: 11155111, hash: '0x1234', leg: 'wrap' },
  ] };
  const txs = lzTxs(detail);
  assert.deepEqual(txs.map((t) => [t.chainId, t.label]), [[11155111, 'wrap'], [11155111, 'gated send and lock'], [421614, 'change and delivery'], [421614, 'unwrap']]);
  let s = initialState([{ id: 'pass', op: 'lz:compliant' }]);
  s = reduce(s, { type: 'txs', zone: 'pass', txs });
  assert.equal(s.zones.pass.txs[0].url, 'https://sepolia.etherscan.io/tx/' + H1);
  assert.equal(s.zones.pass.txs[2].url, 'https://sepolia.arbiscan.io/tx/' + H3);
  assert.equal(LZ_LABELS['send-refuse'], 'refusal');
  assert.deepEqual(lzTxs({ txs: [{ chainId: 11155111, hash: H1, leg: 'send-refuse' }] }), [{ hash: H1, chainId: 11155111, label: 'refusal' }]);
  assert.deepEqual(lzTxs(null), []);
});

test('corridor: a refusal line ends the zone refused, a pass without it ends done', () => {
  const zones = [{ id: 'listed', op: 'lz:refusal-sanctions' }, { id: 'pass', op: 'lz:compliant' }];
  let s = initialState(zones);
  s = run(s, { type: 'click', zone: 'listed' }, { type: 'posting' }, { type: 'accepted', runId: 'R1' },
    { type: 'event', event: ev('R1', null, 'Sepolia · the payer presents a sanctions proof made for another party') },
    { type: 'event', event: ev('R1', true, 'refused on chain, as intended · the source wrapper reverts the gated transfer, before any lock') },
    { type: 'event', event: ev('R1', true, 'done') });
  assert.equal(s.zones.listed.state, 'refused');
  s = run(s, { type: 'click', zone: 'pass' }, { type: 'posting' }, { type: 'accepted', runId: 'R2' },
    { type: 'event', event: ev('R2', true, 'Arbitrum Sepolia · changed and delivered under the arrival wrapper') },
    { type: 'event', event: ev('R2', true, 'done') });
  assert.equal(s.zones.pass.state, 'done');
});

// D2 (owner, 2026-11-11, docs/prompts/16-design-signed-in-launch.md): the platform relays a signed-in admin's click
test('corridor: the map asks the platform only for a corridor op the guard refused, when framed', () => {
  for (const op of LZ_OPS) assert.equal(shouldAskPlatform(op, 403, true), true, op);
  assert.equal(shouldAskPlatform('lz:compliant', 403, false), false, 'not framed: the replay, no ask');
  assert.equal(shouldAskPlatform('lz:compliant', 202, true), false, 'the fleet and the tailnet: its own POST went through');
  assert.equal(shouldAskPlatform('lz:compliant', 503, true), false, 'no runner: asking changes nothing');
  assert.equal(shouldAskPlatform('repo:open-d', 403, true), false, 'another map\'s op is never relayed');
  assert.equal(shouldAskPlatform('lz:unknown', 403, true), false);
});

test('corridor: the platform\'s answer is read from the parent, its origin, under the ask\'s id only', () => {
  const parent = {};
  const ok = { source: parent, origin: PLATFORM_ORIGIN, data: { type: 'pc:launch-result', id: 'a1', status: 202, body: { id: 'RUN-1' } } };
  assert.deepEqual(platformReply(ok, parent, 'a1'), { status: 202, body: { id: 'RUN-1' } });
  assert.equal(platformReply({ ...ok, source: {} }, parent, 'a1'), null, 'another window');
  assert.equal(platformReply({ ...ok, origin: 'https://evil.example' }, parent, 'a1'), null, 'another origin');
  assert.equal(platformReply({ ...ok, origin: 'https://app.shared-ledger.eu.evil.example' }, parent, 'a1'), null);
  assert.equal(platformReply(ok, parent, 'a2'), null, 'another ask');
  assert.equal(platformReply({ ...ok, data: { ...ok.data, type: 'pc:launch' } }, parent, 'a1'), null, 'not an answer');
  assert.equal(platformReply({ ...ok, data: 'x' }, parent, 'a1'), null);
  assert.equal(platformReply(ok, null, 'a1'), null, 'no parent');
  assert.deepEqual(platformReply({ ...ok, data: { ...ok.data, status: 'x', body: 'y' } }, parent, 'a1'), { status: 0, body: {} });
  assert.equal(PLATFORM_ORIGIN, 'https://app.shared-ledger.eu', 'the only frame-ancestor nginx admits');
});

test('corridor: what the map says to the platform\'s answers', () => {
  assert.deepEqual(postOutcome(202, { id: 'RUN-1' }), { kind: 'accepted', runId: 'RUN-1' }, 'relayed: the service\'s Run');
  assert.equal(postOutcome(403, { error: 'Admin role required for this operation' }).kind, 'replay', 'signed in, not an admin');
  assert.deepEqual(postOutcome(429, { error: 'wait 212 s before your next live pass' }), { kind: 'rejected', message: 'wait 212 s before your next live pass' });
  assert.equal(postOutcome(429, {}).kind, 'rejected');
  assert.equal(postOutcome(409, {}).kind, 'busy', 'a pass already runs: retried as for its own POST');
});

// ---------- proof verification on chain (PC maps, 2026-11-12) ----------
// Recorded receipts, every log kept (fixtures/proofs-2026-11-12.json): the PC case 1A settlement through the node's UC2a
// orchestrator (two PolicyRunComplete of the settlement PolicyEngine, two of the PC Policy Manager), a case 1B leg, the
// LayerZero corridor's gated send, and the the settlement network UC2a tampered twin with the revert data its replay returned.
const PROOFS = JSON.parse(readFileSync(new URL('./fixtures/proofs-2026-11-12.json', import.meta.url), 'utf8'));
const pTx = (label) => PROOFS.txs.find((t) => t.label === label);
const TRANSFER_TOPIC_HEX = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

test('proofsOf: one verification per leg, both engine families, the wrapper and the call it checked', async () => {
  const { proofsOf } = await import('./reducer.js');
  const p = proofsOf(pTx('settlement').logs);
  assert.equal(p.length, 4, 'four legs, four verifications');
  assert.deepEqual(p.map((x) => [x.family, x.target.slice(0, 10), x.call]), [
    ['engine', '0xec16e385', 'transferFrom'], ['engine', '0x30f54d4e', 'transferFrom'],
    ['manager', '0x415b12ce', 'transfer'], ['manager', '0x6f889927', 'transfer']]);
  assert.equal(p[0].engine, '0x3fc89e3d85270033968d5205f9f23fbf4e67b900');
  assert.equal(p[0].version, null, 'the settlement engine names no version');
  assert.equal(p[2].version, 9, 'the PC Policy Manager names its policy version');
  assert.equal(p[2].sender, '0x0493ad250a009304eac5520bc8b96ac6b26e9d2f', 'the orchestrator sent the leg');
  assert.deepEqual(proofsOf(pTx('leg 1').logs).map((x) => x.target), ['0x4f98d6aab2774df734815731da13b4a5dc900a5c']);
  const lz = proofsOf(pTx('gated send and lock').logs);
  assert.deepEqual([lz.length, lz[0].family, lz[0].call, lz[0].version], [1, 'manager', 'transferFrom', 1]);
  assert.deepEqual(proofsOf([]), []);
  assert.deepEqual(proofsOf([{ address: '0x' + '1'.repeat(40), topics: [TRANSFER_TOPIC_HEX, '0x' + '0'.repeat(64), '0x' + '0'.repeat(64)], data: '0x01' }]), [], 'a Transfer is no proof');
});


test('rejectionOf: the refusing policy and its reason, from the revert data of a replayed call', async () => {
  const { rejectionOf } = await import('./reducer.js');
  assert.deepEqual(rejectionOf(PROOFS.refusal.revertData), {
    selector: '0x23b872dd', call: 'transferFrom', policy: '0x058de36e60d3a44a5a93e086374b1d7106f9492a',
    reason: 'Man' + 'dalaComplianceProofPolicy: compliance proof verification failed' });
  assert.equal(rejectionOf('0x08c379a0' + '0'.repeat(128)), null, 'an Error(string) is not a policy refusal');
  assert.equal(rejectionOf('0xd8139a03' + '00'), null, 'truncated data reads as nothing');
  assert.equal(rejectionOf(null), null);
});

test('receipt: a transaction keeps its verifications, and a reverted one the policy that refused it', async () => {
  const { proofsOf, rejectionOf } = await import('./reducer.js');
  let s = run(initialState(ZONES), { type: 'click', zone: 'wrapper' }, { type: 'accepted', runId: 'r-p' });
  s = reduce(s, { type: 'txs', zone: 'wrapper', txs: [{ hash: H1, chainId: 560048, label: 'settlement' }, { hash: H2, chainId: 560048, label: 'refusal' }] });
  s = reduce(s, { type: 'receipt', hash: H1, status: 'success', proofs: proofsOf(pTx('settlement').logs) });
  s = reduce(s, { type: 'receipt', hash: H2, status: 'failed', rejection: rejectionOf(PROOFS.refusal.revertData) });
  const [a, b] = s.zones.wrapper.txs;
  assert.equal(a.proofs.length, 4);
  assert.equal(b.rejection.reason, 'Man' + 'dalaComplianceProofPolicy: compliance proof verification failed');
  // a later receipt event without the fields keeps what was read
  s = reduce(s, { type: 'receipt', hash: H1, status: 'success' });
  assert.equal(s.zones.wrapper.txs[0].proofs.length, 4);
});

// ---------- the payment map's lines and legs (run-view.js, scene-payment.js) ----------
import vm from 'node:vm';
const storyWindow = (() => { const window = {}; vm.runInContext(readFileSync(new URL('./scene-payment.js', import.meta.url), 'utf8'), vm.createContext({ window })); return window.STORY; })();
const V1A = storyWindow.payment.variants.find((v) => v.id === '1a');
const V1B = storyWindow.payment.variants.find((v) => v.id === '1b');
const line = (text, ok = true) => ({ at: '2026-11-12T20:00:00Z', ok, text });

test('stepOfRun: the service screen of the last line names the storyboard step', async () => {
  const { stepOfRun } = await import('./run-view.js');
  const def = { step: 'evaluate' };
  assert.equal(stepOfRun(def, { lines: [] }), 'evaluate', 'no line yet: the zone’s own step');
  assert.equal(stepOfRun(def, { lines: [line('transfer · started'), line('M2 · Transaction Envelope')] }), 'construct');
  assert.equal(stepOfRun(def, { lines: [line('M2 · x'), line('M3 · Compliance Attestation CA-1 PASS'), line('done')] }), 'evaluate');
  assert.equal(stepOfRun(def, { lines: [line('M3 · x'), line('M4 · Enforcement', null)] }), 'enforce');
});

test('refusalOf: the checks that failed at evaluation, named as the storyboard names them', async () => {
  const { refusalOf, furtherHandling } = await import('./run-view.js');
  assert.equal(refusalOf([line('M3 · REFUSED · Compliance Attestation CA-1 REJECT (CFM01 FAIL, PC01 PASS, SAN01 PASS) · nothing presented to the Policy Wrapper')]), 'capital flow management failed');
  assert.equal(refusalOf([line('M3 · REFUSED · leg1: REJECT · leg2: REJECT · nothing presented')]), 'the attestation is REJECT');
  assert.equal(refusalOf([line('M3 · Compliance Attestation CA-1 PASS (CFM01 PASS)')]), null);
  assert.ok(furtherHandling([line('M3 · FURTHER HANDLING · leg1: REVIEW')]));
});

test('legTxs: a payment record’s legs, each named by what it did, on its own ledger', async () => {
  const { legTxs } = await import('./run-view.js');
  const h = (n) => '0x' + String(n).repeat(64);
  const t = legTxs({ legs: [{ phase: 'bridge-eur', tx: h(1), chainId: 6565 }, { phase: 'bridge-sgd', tx: h(2), chainId: 7020 }, { phase: 'legs', tx: h(3), chainId: 560048 },
    { phase: 'wrap', name: 'wrap 50.0 EURX into wEURX', tx: h(4) }, { phase: 'leg1', tx: h(5) }, { phase: 'legs', tx: '0x12' }] });
  assert.deepEqual(t.map((x) => `${x.label}@${x.chainId}`), ['EUR bridge deposit@6565', 'SGD bridge deposit@7020', 'settlement@560048', 'wrap EURX@560048', 'leg 1@560048']);
  assert.deepEqual(legTxs(null), []);
});

test('viewLight on the payment: each wrapper’s seal lights from its PolicyRunComplete, a revert turns them red, a refusal at evaluation stays off chain', async () => {
  const { viewLight } = await import('./run-view.js');
  const { proofsOf, rejectionOf } = await import('./reducer.js');
  const BOOK = { '0xec16e385e5665bff4bc9fa832de9f0b659ff4cbc': 'wDT-EUR', '0x30f54d4e10404d6da6ce47b3a97c29ca9908bec0': 'wCBDC-EUR',
    '0x415b12ce7a7d8c128e7758d564672053eb1a49ab': 'wCBDC-SGD', '0x6f88992735e2e1f6dc4acaf3b6175036dcb79889': 'wDT-SGD' };
  const symbolOf = (a) => BOOK[String(a).toLowerCase()] || null;
  const def = V1A.zones.find((z) => z.id === 'settle');
  const zone = { state: 'done', lines: [line('M4 · Enforcement', null), line('M4 · settled · 3 legs'), line('done')],
    txs: [{ hash: H1, chainId: 560048, label: 'settlement', status: 'success', proofs: proofsOf(pTx('settlement').logs) }, { hash: H2, chainId: 6565, label: 'EUR bridge deposit', status: 'success' }] };
  const L = viewLight(V1A, def, zone, { symbolOf, records: 9 });
  assert.deepEqual(Object.keys(L.seals).sort(), ['CB-EUR', 'CB-SGD', 'DT-EUR', 'DT-SGD']);
  assert.ok(Object.values(L.seals).every((x) => x === 'ok'));
  assert.equal(L.notes.wraps, '4 proof verifications on chain');
  assert.deepEqual([L.chips.wraps, L.chips.orch, L.chips.fx, L.chips.eurv], ['done', 'done', 'done', 'done']);
  assert.deepEqual(L.step.done, ['env', 'idm', 'pm', 'cre', 'att']);
  // the same settlement reverted: no proof in the receipt, the engine's refusal replayed; past it, nothing delivered
  const ko = viewLight(V1A, def, { ...zone, state: 'refused', txs: [{ hash: H1, chainId: 560048, label: 'settlement', status: 'failed', rejection: rejectionOf(PROOFS.refusal.revertData) }] }, { symbolOf });
  assert.ok(['DT-EUR', 'CB-EUR', 'CB-SGD', 'DT-SGD'].every((k) => ko.seals[k] === 'ko'));
  assert.equal(ko.chips.wraps, 'refused');
  assert.equal(ko.notes.wraps, 'refused: compliance proof verification failed');
  assert.equal(ko.arrows.deliver, false);
  // a refusal at evaluation: red in the band at the rules engine, nothing on chain
  const ev = viewLight(V1B, V1B.zones.find((z) => z.id === 'refused'), { state: 'done', lines: [line('M3 · REFUSED · leg1: REJECT · leg2: REJECT'), line('done')], txs: [] }, {});
  assert.deepEqual([ev.step.refused, ev.step.at, Object.keys(ev.chips).length, Object.keys(ev.seals).length], [true, 'cre', 0, 0]);
  assert.match(ev.step.label, /Refused at evaluation: the attestation is REJECT/);
  assert.equal(ev.arrows.att, false);
  assert.deepEqual(viewLight(V1A, def, { state: 'idle', lines: [], txs: [] }).chips, {});
});

// ---------- the ledger view's grammar (run-view.js viewLight, scene-corridor.js, owner 2026-11-13) ----------
const ledgerWindow = (() => { const window = { MOCK: {} }; const ctx = vm.createContext({ window });
  for (const f of ['scene-corridor.js', 'mock.js']) vm.runInContext(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), ctx);
  return window; })();
const LZV = ledgerWindow.STORY.corridor.variants[0];
const lzLines = (op) => ledgerWindow.MOCK.opsLz[op].lines.map(([, ok, text]) => line(text, ok));
const lzZone = (id) => LZV.zones.find((z) => z.id === id);

test('beatOf and viewOfRun: the film’s five beats, then the Policy Wrapper on chain', async () => {
  const { beatOf, viewOfRun, evaluationRefusal } = await import('./run-view.js');
  assert.equal(beatOf({ lines: [] }), -1);
  assert.equal(beatOf({ lines: [line('transfer · started'), line('M2 · Transaction Envelope')] }), 0);
  assert.equal(beatOf({ lines: lzLines('lz:compliant').slice(0, 3) }), 1, 'the two vLEI checks: identity');
  assert.equal(beatOf({ lines: [line('M3 · Compliance Attestation CA-1 PASS (CFM01 PASS)')] }), 4);
  assert.equal(beatOf({ lines: lzLines('lz:compliant') }), 5);
  assert.equal(beatOf({ lines: lzLines('lz:refusal-sanctions').slice(0, 2) }), 3, 'the listed party: the rules engine');
  assert.equal(viewOfRun(lzZone('listed'), { lines: [] }), 'enforce', 'idle: the zone’s own view');
  assert.equal(viewOfRun(lzZone('pass'), { lines: lzLines('lz:compliant').slice(0, 3), txs: [] }), 'evaluate');
  assert.equal(viewOfRun(lzZone('pass'), { lines: lzLines('lz:compliant'), txs: [] }), 'enforce');
  assert.equal(viewOfRun(lzZone('revoked'), { lines: lzLines('lz:refusal-vlei'), txs: [] }), 'evaluate');
  assert.deepEqual(evaluationRefusal(lzLines('lz:refusal-vlei')), { at: 'idm', why: 'the officer’s vLEI credential is revoked: no attestation' });
  assert.equal(evaluationRefusal([line('M3 · REFUSED · Compliance Attestation CA-1 REJECT (CFM01 FAIL, PC01 PASS)')]).at, 'cre');
  assert.equal(evaluationRefusal(lzLines('lz:refusal-sanctions')), null, 'refused on chain, not at evaluation');
});

test('viewLight: the corridor’s pass, its refusal on chain with the path left grey, its refusal at evaluation', async () => {
  const { viewLight } = await import('./run-view.js');
  const { proofsOf } = await import('./reducer.js');
  assert.deepEqual(viewLight(LZV, lzZone('pass'), { state: 'idle', lines: [], txs: [] }).chips, {});
  // the pass: each wrapper's proof verification read in its receipt (one PolicyRunComplete each side)
  const WR = { '0xw1': 'wEURX', '0xw2': 'wSGDX' };
  const symbolOf = (a) => WR[String(a).toLowerCase()] || null;
  const proof = (target) => ({ sender: '0x1', target, selector: '0xa9059cbb', call: 'transfer', version: 1, family: 'manager' });
  const pass = viewLight(LZV, lzZone('pass'), { state: 'done', lines: lzLines('lz:compliant'), txs: [
    { hash: H1, chainId: 11155111, label: 'gated send and lock', status: 'success', proofs: [proof('0xW1')] },
    { hash: H2, chainId: 421614, label: 'change and delivery', status: 'success', proofs: [proof('0xW2')] }] }, { symbolOf });
  assert.deepEqual([pass.chips.wsrc, pass.chips.send, pass.chips.arr, pass.chips.wdst], ['done', 'done', 'done', 'done']);
  assert.equal(pass.notes.wsrc, 'proof verified on chain');
  assert.equal(pass.notes.wdst, 'proof verified on chain');
  // V9c's four beats (G1 of 2026-11-14), no rules engine
  assert.deepEqual(Array.from(pass.step.done), ['env', 'idm', 'att', 'san']);
  assert.equal(pass.step.num, '4 of 4');
  assert.equal(pass.step.label, 'The ledger checks the proofs: the Policy Wrapper enforces them');
  assert.equal(pass.arrows.lz, true);
  assert.equal(pass.actors.fr, 'done');
  // the borrowed proof: refused at the source wrapper, nothing past it lights
  const listed = viewLight(LZV, lzZone('listed'), { state: 'refused', lines: lzLines('lz:refusal-sanctions'), txs: [
    { hash: H1, chainId: 11155111, label: 'refusal', status: 'failed', rejection: { call: 'transfer', reason: 'ZkSanctionsWrapperPolicy: SAN01 sanctions proof is not valid for this party' } }] }, { symbolOf });
  assert.equal(listed.chips.wsrc, 'refused');
  assert.equal(listed.notes.wsrc, 'refused: SAN01 sanctions proof is not valid for this party');
  assert.equal(listed.chips.send, undefined);
  assert.equal(listed.chips.wdst, undefined);
  assert.deepEqual([listed.arrows.lz, listed.arrows.deliver], [false, false]);
  // the revoked credential: refused at identity, no attestation, nothing on chain
  const rev = viewLight(LZV, lzZone('revoked'), { state: 'done', lines: lzLines('lz:refusal-vlei'), txs: [] }, {});
  assert.equal(rev.step.refused, true);
  assert.equal(rev.step.at, 'idm');
  assert.deepEqual(Array.from(rev.step.done), ['env']);
  assert.match(rev.step.label, /^Refused at evaluation: the officer’s vLEI credential is revoked/);
  assert.deepEqual([rev.arrows.att, rev.arrows.instr, rev.arrows.lz, rev.arrows.deliver], [false, false, false, false]);
  assert.deepEqual(rev.chips, {});
});

test('the corridor scene in the ledger view’s grammar: V9c’s words in the header and the band, ledgers by role, the recorded refusals', () => {
  const s = ledgerWindow.STORY.corridor;
  const words = JSON.stringify(s);
  for (const w of ['Cross-chain programmable compliance', 'with LayerZero, GLEIF and the demo', 'after the film « Cross-chain programmable compliance demonstration »',
    'Reference implementation by the the authority', 'Test networks, demo sanctions list, test credentials', 'Transaction Envelope', 'vLEI attestation, bound to this payment',
    'The institution screens, and the ledger checks the proof.', 'compliance passport', 'Policy Wrapper', 'Administrative Control'])
    assert.ok(words.includes(w), w);
  for (const w of [/Sepolia/, /Arbitrum/, /Identity Manager\b/, /Party Packets/, /GLEIF test/, /rules engine/i, /render 9/, /·/, /\u2014/]) assert.doesNotMatch(words.replace(/"recordedBook":.*$/s, ''), w);
  assert.deepEqual(Array.from(LZV.pre.steps, (b) => b.id), Array.from(LZV.beats), 'the band draws the beats the lighting counts');
  assert.deepEqual(Array.from(LZV.alsoRefused.rows, (r) => r.file), ['live-result-refusal.json', 'live-result-theft.json', 'live-result-replay.json']);
});

test('viewLight on the repo: the liquidator’s attempt lights only its own arrows; a card refused later keeps its settled legs lit', async () => {
  const { viewLight } = await import('./run-view.js');
  const w = { MOCK: {} }; const ctx = vm.createContext({ window: w });
  for (const f of ['scene-repo.js', 'mock-repo.js']) vm.runInContext(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), ctx);
  const V2B = w.STORY.repo.variants.find((v) => v.id === '2b');
  const lines2b = (op) => w.MOCK.opsRepo2b[op].lines.map(([, ok, text]) => line(text, ok));
  const anyone = V2B.zones.find((z) => z.op === 'repo:liquidate-unidentified');
  const a = viewLight(V2B, anyone, { state: 'done', lines: lines2b('repo:liquidate-unidentified'), txs: [] }, {});
  assert.equal(a.step.refused, true);
  assert.equal(a.arrows.pd, true, 'the liquidator sent its party details');
  assert.equal(a.arrows.attq, false, 'no attestation came back');
  assert.equal(a.arrows.env, undefined, 'the borrower’s envelope is not part of this attempt');
  assert.equal(a.arrows.qliq, undefined);
  // the refusal card: opened (legs settled), the price fell, anyone refused; the opening's legs stay lit
  const card = { ...V2B.cards.find((c) => c.op === 'repo-b-refused'), variant: '2b' };
  const r = viewLight(V2B, card, { state: 'done', lines: lines2b('repo-b-refused'), txs: [{ hash: H1, chainId: 560048, label: 'collateral leg', status: 'success' }] }, {});
  assert.equal(r.step.refused, true);
  assert.equal(r.arrows.bcol, true);
  assert.equal(r.arrows.attq, false);
});

// ---------- the projection (prompt 21, 2026-11-16): the lines and transactions of the three live passes of that evening ----------
import { projectionOn, stagesOf, nowLine, feedOf, tilesOf, tokenText, LZ_SCAN } from './projection.js';
import { balanceTables, formatUnits } from './reducer.js';

const ln = (text, at = '2026-11-16T19:59:00Z') => ({ at, ok: true, text });
const PASS_LINES = [
  ln('compliant · started on the demo host; with its start position and the LayerZero delivery, about four minutes'),
  ln('vLEI · the test witnesses and the schema server are up on this host'),
  ln('vLEI · the Singapore FI checks the French FI: test role credential of its Head of Payments, LEI as expected, not revoked'),
  ln('vLEI · the French FI checks the Singapore FI: test role credential of its Head of Treasury, LEI as expected, not revoked', '2026-11-16T19:59:06.714Z'),
  ln('vLEI · both Policy Wrappers accept the attestations, one per party'),
  ln('broadcast · the pass is sent on Sepolia'),
];
const W = { hash: '0xe52f92dd1428f926d0c78d3ebd0a6d296d029cd1e52141fe7cf6b538b5f12e25', chainId: 11155111, label: 'wrap', status: 'success', at: '2026-11-16T20:00:00Z' };
const G = { hash: '0x74c1d7350744d34fa8d1e56dc2082fe6ac47c20ba7c3db77fa11d04f9252ea76', chainId: 11155111, label: 'gated send and lock', status: 'success', at: '2026-11-16T20:00:36Z', proofs: [{}] };
const D = { hash: '0xed06a15d9149ab01abeeada79bf783eb65bae5ac64ae7dcadd8c59fd5358d727', chainId: 421614, label: 'LayerZero delivery', status: 'success', at: '2026-11-16T20:02:09Z' };
const C = { hash: '0xf66a4a703fc0a3b572428f013abac6529f927c9d2b14a56d291ea1b1fe97e67a', chainId: 421614, label: 'change and delivery', status: 'success', at: '2026-11-16T20:02:29Z', proofs: [{}] };
const U = { hash: '0x17a3e928b090c0ae2a41f9c1e83d46a40b24610108b54260f5e525fa2c4e4855', chainId: 421614, label: 'unwrap', status: 'success', at: '2026-11-16T20:02:45Z' };
const st = (z, op) => Object.fromEntries(stagesOf(z, op).map((s) => [s.id, s.state]));

test('projection: on by the address, else by the stored choice', () => {
  assert.equal(projectionOn('?live&projection=1', null), true);
  assert.equal(projectionOn('?projection', null), true);
  assert.equal(projectionOn('?projection=0', '1'), false);
  assert.equal(projectionOn('?live', '1'), true);
  assert.equal(projectionOn('?live', null), false);
});

test('projection: the compliant pass lights its six stages as its lines and receipts arrive', () => {
  // « not revoked » in the vLEI checks is a pass (the first draft read it as a refusal)
  assert.deepEqual(st({ state: 'running', lines: PASS_LINES.slice(0, 4), txs: [] }), { id: 'done', att: 'running', san: 'idle', src: 'idle', lz: 'idle', dst: 'idle' });
  assert.deepEqual(st({ state: 'running', lines: PASS_LINES, txs: [W] }), { id: 'done', att: 'done', san: 'running', src: 'running', lz: 'idle', dst: 'idle' });
  const flying = { state: 'running', lines: PASS_LINES, txs: [W, G] };
  assert.deepEqual(st(flying), { id: 'done', att: 'done', san: 'done', src: 'done', lz: 'running', dst: 'idle' });
  assert.match(nowLine(flying, stagesOf(flying), Date.parse('2026-11-16T20:01:23Z')).text, /^LayerZero carries the compliance passport, 0:47 in flight$/);
  assert.equal(nowLine(flying, stagesOf(flying), null).text, 'LayerZero carries the compliance passport', 'a replay shows no clock');
  const done = { state: 'done', lines: PASS_LINES, txs: [W, G, D, C, U] };
  assert.deepEqual(st(done), { id: 'done', att: 'done', san: 'done', src: 'done', lz: 'done', dst: 'done' });
  assert.equal(nowLine(done, stagesOf(done), 0).text, 'Delivered: the Singapore FI holds the SGDX');
  assert.equal(stagesOf(done).find((s) => s.id === 'src').at, G.at, 'the EUR ledger at its gated send');
});

test('projection: the two refusals', () => {
  const listed = { state: 'done', lines: [ln('sanctions · a listed party obtains no proof: no proof of non-membership exists for it')],
    txs: [{ hash: '0xeb2d51671795831096122fb591baead2b69ed1a959d12ae4669d666fcbc207b2', chainId: 11155111, label: 'refusal', status: 'failed' }] };
  assert.deepEqual(st(listed, 'lz:refusal-sanctions'), { id: 'off', att: 'off', san: 'refused', src: 'refused', lz: 'off', dst: 'off' });
  assert.equal(nowLine(listed, stagesOf(listed, 'lz:refusal-sanctions'), 0).text, 'Refused on the EUR ledger: a proof made for another party');
  const revoked = { state: 'done', lines: [ln('vLEI · a former Head of Operations of the French FI presents its test credential: the verifier reads it revoked and signs no attestation')], txs: [] };
  assert.deepEqual(st(revoked, 'lz:refusal-vlei'), { id: 'refused', att: 'refused', san: 'off', src: 'off', lz: 'off', dst: 'off' });
  assert.equal(nowLine(revoked, stagesOf(revoked, 'lz:refusal-vlei'), 0).tone, 'ko');
});

test('projection: the transactions in the order they landed, the message linked by its source transaction', () => {
  const rows = feedOf([W, G, C, U, D], new Map([[G.hash, { vlei: true }], [C.hash, { vlei: true }]]), explorerUrl);
  assert.deepEqual(rows.map((r) => r.call), ['wrap', 'gated send and lock', 'compliance passport', 'LayerZero delivery', 'change and delivery', 'unwrap']);
  const lz = rows[2];
  assert.equal(lz.url, LZ_SCAN + G.hash);
  assert.equal(lz.status, 'delivered');
  assert.equal(rows[1].ledger, 'EUR ledger');
  assert.equal(rows[1].vlei, true);
  assert.equal(rows[1].proofs, 1);
  assert.equal(rows[4].url, 'https://sepolia.arbiscan.io/tx/' + C.hash);
  assert.equal(feedOf([W, { ...G, status: 'success' }], null, explorerUrl)[2].status, 'in flight');
});

test('projection: the tiles move with the receipts, the LayerZero delivery included', () => {
  const E18 = 10n ** 18n;
  const book = { rows: [
    { ledger: 'SGD jurisdictional ledger', chainId: 421614, holder: 'reserve', role: 'Arrival adapter, reserve', address: ADDR.reserve, symbol: 'EURX', token: TOK.eurxArrival, decimals: 18, raw: (2000n * E18).toString() },
    { ledger: 'SGD jurisdictional ledger', chainId: 421614, holder: 'payee', role: 'Singapore FI, payee', address: ADDR.sg, symbol: 'SGDX', token: TOK.sgdx, decimals: 18, raw: (36432n * E18).toString() },
  ] };
  const tr = (contract, from, to, v) => ({ token: contract.toLowerCase(), from: from.toLowerCase(), to: to.toLowerCase(), value: v.toString() });
  const d = { ...D, transfers: [tr(book.rows[0].token, book.rows[0].address, ADDR.deliveryTo, 1000n * E18)] };
  const u = { ...U, transfers: [tr(book.rows[1].token, TOK.wsgdx, book.rows[1].address, 1432n * E18)] };
  const tiles = tilesOf(balanceTables(book, null, [d, u]), formatUnits);
  const reserve = tiles.find((t) => t.id === 'reserve'), payee = tiles.find((t) => t.id === 'payee');
  assert.equal(reserve.value, '1,000');
  assert.equal(reserve.delta, '−1,000');
  assert.deepEqual(reserve.steps, ['LayerZero delivery']);
  assert.equal(payee.delta, '+1,432');
  assert.equal(payee.up, true);
  assert.equal(tiles.find((t) => t.id === 'pools').value, 'unchanged');
  assert.equal(tokenText('LayerZero delivery', [], formatUnits), 'compliance passport');
  assert.equal(tokenText('unwrap', balanceTables(book, null, [u]), formatUnits), '1,432 SGDX');
});

// ---------- the agentic pilot (aiko-academy docs/agentic-demo, 2026-11-23): the map beside the platform's agent column ----------
// The platform frames the map on either of its two names; it asks the map to follow a run its agent launched (agent:follow),
// and the map posts each step it shows (map:step). Security TP-01 to TP-03 of security/TESTS-NEEDED.md.
import { PLATFORM_ORIGINS, platformOrigin, followAsk, followActions, mapStepMessage } from './live.js';

const PARENT = { name: 'parent' };
const FOLLOW = { type: 'agent:follow', host: 'pc', op: 'repo:liquidate', runId: 'RUN-20261123-004', id: 'GMRA-SGBK-FRBK-0003/0004' };
const msg = (origin, data = FOLLOW, source = PARENT) => ({ origin, source, data });

test('follow: the two platform names are the only origins; the parent the only source (TP-01, TP-03)', () => {
  assert.deepEqual(PLATFORM_ORIGINS, ['https://app.shared-ledger.eu', 'https://app.aiko-academy.eu']);
  assert.deepEqual(followAsk(msg('https://app.shared-ledger.eu'), PARENT), { op: 'repo:liquidate', runId: 'RUN-20261123-004', id: 'GMRA-SGBK-FRBK-0003/0004' });
  assert.deepEqual(followAsk(msg('https://app.aiko-academy.eu'), PARENT), { op: 'repo:liquidate', runId: 'RUN-20261123-004', id: 'GMRA-SGBK-FRBK-0003/0004' });
  assert.equal(followAsk(msg('https://evil.example'), PARENT), null);
  assert.equal(followAsk(msg('https://app.shared-ledger.eu', FOLLOW, { name: 'another window' }), PARENT), null);
  assert.equal(followAsk(msg('https://app.shared-ledger.eu', { ...FOLLOW, type: 'pc:launch' }), PARENT), null);
});

test('follow: a malformed run id, op or frame id is ignored; another host too (TP-02)', () => {
  for (const bad of [{ runId: '../x' }, { runId: 'RUN-1' }, { op: 'repo:liquidate; drop' }, { id: 'GMRA-X' }, { host: 'settlement' }]) {
    assert.equal(followAsk(msg('https://app.shared-ledger.eu', { ...FOLLOW, ...bad }), PARENT), null, JSON.stringify(bad));
  }
});

test('follow: nothing until the service runs that very run; then the zone runs it without a post (TP-02)', () => {
  const zones = [{ id: '2d-liq', op: 'repo:liquidate' }, { id: '2d-open', op: 'repo:open-d' }];
  assert.equal(followActions('2d-liq', null, 'RUN-20261123-004'), null, 'no run in flight');
  assert.equal(followActions('2d-liq', { id: 'RUN-20261123-005', lines: [] }, 'RUN-20261123-004'), null, 'another run in flight');
  const current = { id: 'RUN-20261123-004', ref: { id: 'GMRA-SGBK-FRBK-0003/0004' }, lines: [{ at: '2026-11-23T10:00:00.000Z', ok: null, text: 'M9 named liquidator' }] };
  const acts = followActions('2d-liq', current, 'RUN-20261123-004');
  assert.deepEqual(acts.slice(0, 3), [{ type: 'click', zone: '2d-liq' }, { type: 'posting' }, { type: 'accepted', runId: 'RUN-20261123-004' }]);
  const s = acts.reduce((st, a) => reduce(st, a), initialState(zones));
  assert.equal(activeToPost(s), null, 'nothing left to post');
  assert.equal(s.zones['2d-liq'].state, 'running');
  assert.deepEqual(s.zones['2d-liq'].lines.map((l) => l.text), ['M9 named liquidator'], 'the line the stream missed');
  assert.deepEqual(s.zones['2d-liq'].ids, ['GMRA-SGBK-FRBK-0003/0004']);
  assert.equal(acts[3].event.eventId, 'RUN-20261123-004|2026-11-23T10:00:00.000Z|M9 named liquidator', 'the key a streamed line carries (lineAt)');
});

test('platform origin: the first ancestor, else the referrer, and only one of the two names', () => {
  assert.equal(platformOrigin(['https://app.aiko-academy.eu'], ''), 'https://app.aiko-academy.eu');
  assert.equal(platformOrigin(['https://evil.example'], 'https://app.shared-ledger.eu/projet/page/les-gardiennes'), null, 'an ancestor that is not the platform wins');
  assert.equal(platformOrigin([], 'https://app.shared-ledger.eu/projet/page/les-gardiennes'), 'https://app.shared-ledger.eu');
  assert.equal(platformOrigin(undefined, ''), null);
});

test('map:step: a version 1 step event, its public fields only, never its source', () => {
  const step = { v: 1, runId: 'RUN-20261123-004', host: 'pc', useCase: 'pc.repo.2d', op: 'repo:liquidate', seq: 3, at: '2026-11-23T10:00:00.000Z',
    kind: 'tx', label: 'Liquidation', outcome: 'ok', chainId: 560048, ledger: 'International ledger', hash: '0x' + 'ab'.repeat(32), block: 3932395,
    explorerUrl: 'https://hoodi.etherscan.io/tx/0x' + 'ab'.repeat(32), leg: 'liquidation-cash', source: { type: 'run-tx', raw: { secret: 'x' } }, extra: 'dropped' };
  const m = mapStepMessage(step);
  assert.equal(m.type, 'map:step');
  assert.equal(m.step.hash, step.hash);
  assert.equal(m.step.source, undefined, 'the raw source stays in the map');
  assert.equal(m.step.extra, undefined);
  assert.equal(mapStepMessage({ ...step, v: 2 }), null);
  assert.equal(mapStepMessage(null), null);
});

// The recorded runs (mock.js, before 2026-11-23) carry the service's text only: the replay gives each line the fields the
// service now writes ({step, outcome, label}), from the recorded values, so the column shows the same words live and replayed.
import { recordedFields, recordedTxLabel } from './live.js';
test('recorded lines: the service\'s fields from the recorded values; a refusal is a refusal', () => {
  const D = String.fromCharCode(0xb7);
  const F = (t, ref) => recordedFields(t.split('|').join(D), ref);
  assert.equal(F('repo:open-d | started'), null, 'the start line is the run-start');
  assert.deepEqual(F('M5 | GMRA-SGBK-FRBK-0003/0004 | 867.30284905 wEURX against 10.0 wFUND', { id: 'GMRA-SGBK-FRBK-0003/0004' }), { step: 'M5', outcome: 'ok', label: 'Envelope GMRA-SGBK-FRBK-0003/0004' });
  assert.deepEqual(F('M7 | Enforcement, leg by leg'), { step: 'M7', outcome: 'pending', label: 'Enforcement' });
  assert.deepEqual(F('M7 | OPEN | LTV 93.50 %'), { step: 'M7', outcome: 'ok', label: 'Open, LTV 93.50 %' });
  assert.deepEqual(F('M9 | price signed 89.0493 EUR | LTV 97.39 % unhealthy'), { step: 'M9', outcome: 'ok', label: 'Price 89.0493 EUR, LTV 97.39 %' });
  assert.deepEqual(F('M9 | unidentified liquidator: refused at evaluation, nothing submitted (ER-1)'), { step: 'M9', outcome: 'refused', label: 'Unidentified liquidator refused at evaluation' });
  assert.deepEqual(F('M9 | identified liquidator (Authorised FI) | attestation'), { step: 'M9', outcome: 'pending', label: 'Named liquidator' });
  assert.deepEqual(F('M9 | unidentified liquidator | attestation, then the cash leg'), { step: 'M9', outcome: 'pending', label: 'Unidentified liquidator' });
  assert.deepEqual(F('M9 | LIQUIDATED | 9 legs'), { step: 'M9', outcome: 'ok', label: 'Liquidated' });
  assert.deepEqual(F('M8 | CLOSED | 7 legs'), { step: 'M8', outcome: 'ok', label: 'Closed' });
  assert.deepEqual(F('M8 | re-evaluation at maturity, then close'), { step: 'M8', outcome: 'pending', label: 'Repurchase' });
  assert.deepEqual(F('M6 | attestations PASS'), { step: 'M6', outcome: 'ok', label: 'Attestations PASS' });
  assert.deepEqual(['lend leg', 'wrap', 'liquidation-cash leg', 'repayment leg', 'collateral-return leg', 'close-cash leg', 'market-authorization', 'signed price'].map(recordedTxLabel),
    ['Lend leg', 'Wrap', 'Liquidation', 'Repayment', 'Collateral return', 'Close cash leg', 'Market authorization', 'Signed price']);
});

import { recordedChecks } from './live.js';
test('recorded checks: a PASS attestation states its wrapper\'s checks; a refusal only the check its line names', () => {
  const open = recordedChecks('repo:open-d', 'M6 attestations PASS');
  assert.equal(open.filter((e) => e.type === 'run-check').length, 9);
  assert.deepEqual(open.filter((e) => e.type === 'run-proof').map((e) => e.detail.leg), ['lend', 'collateral', 'cash']);
  assert.deepEqual(open[0].detail.check, { code: 'customer-due-diligence', name: 'Customer due diligence', outcome: 'PASS' });
  assert.equal(recordedChecks('repo:liquidate', 'M9 identified liquidator (Authorised FI), attestation').filter((e) => e.type === 'run-proof').length, 4);
  const no = recordedChecks('repo:liquidate-unidentified', 'M9 unidentified liquidator: refused at evaluation, nothing submitted (Customer due diligence FAIL)');
  assert.deepEqual(no.map((e) => e.type), ['run-check', 'run-proof']);
  assert.deepEqual(no[0].detail.check, { code: 'customer-due-diligence', name: 'Customer due diligence', outcome: 'FAIL' });
  assert.equal(no[1].detail.outcome, 'REJECT', 'the refused attestation');
  assert.deepEqual(recordedChecks('repo:price-down', 'M9 price signed 89.0493 EUR'), []);
});

// ---------- the concept page's refusal detector (docs/concept.html, pinned 2026-12-15 at 6708491) ----------
// The case page sends a run line to its refusal step when one regex literal matches the relayed text, in the branch that
// reads `ev.type==='run'`. A rename of the page's identifiers leaves that literal as it is, and the words the corridor
// runners print (the KYC verdict, the reset's stale key) never match it: the service relays them as written
// (server/src/lz-pass.ts, translate). The literal is found by its anchors, never by the name of the function it calls.
// The page is read from the git index of the repository that holds this file (the blob a commit carries), never from
// the working copy.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// the repository is found from this file's folder: a caller's GIT_DIR, GIT_WORK_TREE or GIT_INDEX_FILE would read another
const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/.test(k)));
const git = (args, input) => spawnSync('git', args, { cwd: HERE, env: GIT_ENV, input, maxBuffer: 1 << 28 });

/** One tracked file, read from the index: its entry by exact path bytes, its blob by id through `git cat-file --batch`. */
function indexText(rel) {
  const top = git(['rev-parse', '--show-toplevel']);
  assert.equal(top.status, 0, `this test's folder is in no git work tree: ${String(top.stderr).trim()}`);
  const root = String(top.stdout).replace(/\n$/, '');
  assert.equal(relative(realpathSync(root), realpathSync(HERE)).split(sep).join('/'), 'docs/carte', 'the work tree found is the one that holds this test');
  const list = git(['-C', root, 'ls-files', '-s', '-z']);
  assert.equal(list.status, 0, `git ls-files -s -z failed: ${String(list.stderr).trim()}`);
  const want = Buffer.from(rel, 'utf8');
  const found = [];
  let start = 0, n = 0;
  for (let i = 0; i < list.stdout.length; i++) {
    if (list.stdout[i] !== 0) continue;
    const e = list.stdout.subarray(start, i); start = i + 1; n++;
    const tab = e.indexOf(9);
    const [mode, sha, stage] = e.subarray(0, tab).toString('latin1').split(' ');
    if (e.subarray(tab + 1).equals(want)) found.push({ n, mode, sha, stage });
  }
  assert.equal(found.length, 1, `${rel}: one index entry expected, ${found.length} found (a conflict leaves one per stage)`);
  const [e] = found;
  const at = `index entry #${e.n} (${rel})`;
  assert.ok(e.stage === '0' && /^100(644|755)$/.test(e.mode), `${at} is no regular file at stage 0 (mode ${e.mode}, stage ${e.stage}): a link or a submodule is not the page`);
  const cat = git(['-C', root, 'cat-file', '--batch'], `${e.sha}\n`);
  assert.equal(cat.status, 0, `${at}: git cat-file --batch failed`);
  const nl = cat.stdout.indexOf(10);
  const head = cat.stdout.subarray(0, nl < 0 ? 0 : nl).toString('latin1');
  const [id, type, size] = head.split(' ');
  assert.ok(nl > 0 && id === e.sha && type === 'blob' && /^\d+$/.test(size || ''), `${at} is unreadable: « ${head} »`);
  const body = cat.stdout.subarray(nl + 1, nl + 1 + Number(size));
  assert.equal(body.length, Number(size), `${at} is truncated`);
  assert.equal(body.includes(0), false, `${at} holds a NUL byte: not the text page`);
  return body.toString('utf8');
}

/** The regex literal tested against `String(d.text||'')` in the page's run branch: { source, flags }. */
function refusalDetector(page) {
  const branch = "ev.type==='run'";
  const tested = ".test(String(d.text||''))";
  const at = page.indexOf(branch);
  assert.notEqual(at, -1, `the page has a branch reading ${branch}`);
  assert.equal(page.indexOf(branch, at + 1), -1, `the page has one branch reading ${branch}`);
  const next = page.indexOf('ev.type===', at + branch.length);
  const t = page.indexOf(tested, at);
  assert.ok(t !== -1 && (next === -1 || t < next), `the run branch tests ${tested} before the next event branch`);
  const before = page.slice(page.lastIndexOf('\n', t) + 1, t);
  const m = before.match(/[(!\s]\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+)\/([a-z]*)$/);
  assert.ok(m, `a regex literal stands right before ${tested}: « ${before.trim()} »`);
  return { source: m[1], flags: m[2] };
}

// the two lines the service relays for a runner's refusal word (STEPS: the KYC verdict, and « Fatal: » of the reset)
const relayedKyc = (word) => `vLEI · FI SG1 on FI FR: ${word} (fi-fr-agent-mandate, OOR Head of Operations, TEL revoked) : revoked`;
const relayedReset = (word) => `error · ${word} : the key sourced for the payer (BANK FR) derives from 0x${'1'.repeat(40)}, the tracker expects 0x${'9'.repeat(40)}. Stale environment variable ?`;
// the word the runners print after the rename, and the word they printed at 6708491 (built from fragments)
const RUNNER_WORDS = ['REFUSAL', 'REF' + 'US'];
let detectorRead = null;
const detector = () => detectorRead || (detectorRead = refusalDetector(indexText('docs/concept.html')));

test('concept page: the refusal detector of the run branch keeps its literal, source and flags', () => {
  assert.deepEqual(detector(), { source: 'REJECT|refused at evaluation|not submitted|REFUSED', flags: 'i' });
});

test('concept page: no relayed runner word reaches the refusal detector, in either spelling', () => {
  const { source, flags } = detector();
  for (const word of RUNNER_WORDS) {
    for (const text of [relayedKyc(word), relayedReset(word)]) {
      assert.equal(new RegExp(source, flags).test(text), false, `the page would show a refusal for: ${text}`);
    }
  }
});

test('concept page: control, a refusal at evaluation is detected', () => {
  const { source, flags } = detector();
  assert.equal(new RegExp(source, flags).test('M3 · REFUSED · SAN01 FAIL'), true);
});
