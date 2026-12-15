// SPDX-License-Identifier: AGPL-3.0
// Witness of the one key reader of the corridor: examples/corridor-fx/private-key.mjs exports keyFrom(name, env), and
// live-pass.mjs re-exports that same function (reset-plan.mjs's verifyKey reads a key's shape through it, witnessed in
// reset-plan.test.mjs). The full value cases are in live-pass-keys.test.mjs; here the module itself, read through its
// export. The module is loaded at run time, so a missing file or export fails an assertion, not the module link.
// Throwaway keys only (Wallet.createRandom), no key file, no network.
// Run: node --test examples/corridor-fx/private-key.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { Wallet } from 'ethers';
import * as livePass from './live-pass.mjs';

const loaded = await import('./private-key.mjs').then((m) => ({ m }), (e) => ({ e }));
/** keyFrom of private-key.mjs, or an assertion failure that says why it is not there. */
const reader = () => {
  assert.ok(loaded.m, `examples/corridor-fx/private-key.mjs loads (${loaded.e?.code || loaded.e?.message || 'no error'})`);
  assert.equal(typeof loaded.m.keyFrom, 'function', 'private-key.mjs exports keyFrom(name, env)');
  return loaded.m.keyFrom;
};
const fresh = () => Wallet.createRandom().privateKey;
const runs = (value) => Array.from({ length: Math.max(0, value.length - 7) }, (_, i) => value.slice(i, i + 8));
const shown = (e) => [e.message, ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack').map((p) => inspect(e[p], { depth: 8 }))].join('\n');
/** The error keyFrom throws, or an assertion failure. */
const thrown = (keyFrom, name, env, label) => {
  let error = null, returned;
  try { returned = keyFrom(name, env); } catch (e) { error = e; }
  assert.ok(error instanceof Error, `${label}: keyFrom refuses it (it returned a ${typeof returned} instead)`);
  return error;
};

test('private-key.mjs exports keyFrom, and live-pass.mjs re-exports that same function', () => {
  const keyFrom = reader();
  assert.ok(livePass.keyFrom === keyFrom, 'live-pass.mjs re-exports keyFrom from private-key.mjs, not a second copy');
});

test('keyFrom of private-key.mjs: the shape rule on the value and on the name, nothing of either shown', () => {
  const keyFrom = reader();
  const k = fresh();
  assert.ok(keyFrom('DEPLOYER_PRIVATE_KEY', { DEPLOYER_PRIVATE_KEY: k }) === k, 'a well-formed key is returned unchanged');

  const bad = `${fresh()}\r`;
  const e1 = thrown(keyFrom, 'DEPLOYER_PRIVATE_KEY', { DEPLOYER_PRIVATE_KEY: bad }, 'a key with a trailing carriage return');
  assert.ok(e1.message.includes('DEPLOYER_PRIVATE_KEY'), 'a malformed value: the error names the variable');
  assert.equal(runs(bad).filter((r) => shown(e1).includes(r)).length, 0, 'a malformed value: no 8-character run of it is shown');

  const asName = fresh();
  const e2 = thrown(keyFrom, asName, { [asName]: fresh() }, 'a private key given as the name');
  assert.match(e2.message, /malformed/i, 'a key given as the name: the error says the variable name is malformed');
  assert.equal(runs(asName).filter((r) => shown(e2).includes(r)).length, 0, 'a key given as the name: no 8-character run of it is shown');
});
