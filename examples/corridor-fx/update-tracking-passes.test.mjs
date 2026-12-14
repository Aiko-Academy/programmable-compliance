// SPDX-License-Identifier: AGPL-3.0
// node --test examples/corridor-fx/update-tracking-passes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, options, DEFAULT_TRACKING } from './update-tracking-passes.mjs';

const H = '0x' + 'b'.repeat(64);
const tracking = () => ({ demonstration_passes: {
  note: 'n',
  model: { outcome: 'refused', reason: 'r0', note: 'n0', legs: [{ chainId: 11155111, phase: 'expect_revert', tx: '0x' + 'a'.repeat(64), what: 'w0', expected_revert: { error: 'E0', contains: 'c0' } }] },
  not_played: ['a proof past its freshness window (stale root)', 'other'],
} });
const result = () => ({ no_funds_moved: true, legs: [{ leg: 'send-refuse', status: 'reverted', tx: H }] });
const o = () => ({ name: 'new', model: 'model', reason: 'r', note: 'n', error: 'PolicyRunRejected', selector: 'transferFrom', policy: 'p', contains: 'stale' });

test('builds the entry with the hash of the result and removes the not_played line', () => {
  const r = build(tracking(), result(), { ...o(), removeUnplayed: 'stale root' });
  assert.equal(r.tracking.demonstration_passes.new.legs[0].tx, H);
  assert.deepEqual(r.tracking.demonstration_passes.new.legs[0].expected_revert, { error: 'PolicyRunRejected', selector: 'transferFrom', policy: 'p', contains: 'stale' });
  assert.deepEqual(r.tracking.demonstration_passes.not_played, ['other']);
  assert.equal(r.tracking.demonstration_passes.model.reason, 'r0', 'the model is not touched');
});
test('refuses to overwrite a key', () => assert.throws(() => build(tracking(), result(), { ...o(), name: 'model' }), /already exists/));
test('refuses a result that moved funds', () => {
  const r = result(); r.no_funds_moved = false;
  assert.throws(() => build(tracking(), r, o()), /no_funds_moved/);
});
test('refuses a leg not reverted or an invalid hash', () => {
  let r = result(); r.legs[0].status = 'confirmed';
  assert.throws(() => build(tracking(), r, o()), /not reverted/);
  r = result(); r.legs[0].tx = '0x12';
  assert.throws(() => build(tracking(), r, o()), /invalid hash/);
});
test('refuses an unknown model, a missing field, an unfindable not_played line', () => {
  assert.throws(() => build(tracking(), result(), { ...o(), model: 'zz' }), /unknown or without legs/);
  assert.throws(() => build(tracking(), result(), { ...o(), contains: '' }), /--contains missing/);
  assert.throws(() => build(tracking(), result(), { ...o(), removeUnplayed: 'unfindable' }), /matches no line/);
});

test('the default tracker is the public one of this repository, never a path above it', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  assert.equal(DEFAULT_TRACKING, join(root, 'deployments', 'fx-corridor.json'));
  assert.ok(existsSync(DEFAULT_TRACKING), 'deployments/fx-corridor.json is tracked at the root');
});

test('the documented flags reach the keys the code reads, and an unknown flag is refused', () => {
  const o = options(['r.json', '--name', 'n', '--model', 'm', '--remove-unplayed', 'x', '--tracking', 't.json', '--execute']);
  assert.equal(o.file, 'r.json');
  assert.equal(o.name, 'n');
  assert.equal(o.model, 'm');
  assert.equal(o.removeUnplayed, 'x');
  assert.equal(o.tracking, 't.json');
  assert.equal(o.execute, true);
  assert.throws(() => options(['r.json', '--trackng', 't.json']), /--trackng/);
  assert.throws(() => options(['r.json', '--constructor', 'x']), /--constructor/);
  assert.throws(() => options(['r.json', '--__proto__', 'x']), /--__proto__/);
  assert.equal(options(['r.json', '--what', 'w']).what, 'w');
});
