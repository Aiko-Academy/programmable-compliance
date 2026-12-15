// SPDX-License-Identifier: AGPL-3.0
// Witness of the live pass's key reader, keyFrom(name, env) of live-pass.mjs: every variable it reads is a private key,
// whatever its name, and reaches a wallet only once its value reads as 0x and 64 hex digits, so no library error (ethers appends value="..." to its own) can echo
// it to stderr and the launcher's relay. A refusal names the variable and carries no part of the value; the name is shown
// only when it reads as a key variable name, /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/ (upper-case words of letters and digits
// joined by single underscores, at least one underscore: every real key variable has one, a hex string never does),
// since an operator variable that should hold a name can hold a key: otherwise the error says the name is malformed and
// carries no part of it. keyFrom is pure:
// it reads the object of loaded variables it is given, never the process environment, and trims nothing itself.
// Throwaway keys only (Wallet.createRandom), no key file, no network. keyFrom is looked up at run time, so a missing
// export fails an assertion, not the module link.
// Run: node --test examples/corridor-fx/live-pass-keys.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { Wallet } from 'ethers';
import * as livePass from './live-pass.mjs';

// The variables live-pass reads through keyFrom, each a private key: the fixed names, the node's key, and a name chosen
// at run time (PC_PAYER_KEY and PC_ARRIVAL_OPERATOR_KEY name the variable to read), here an arbitrary one.
const NAMES = ['DEPLOYER_PRIVATE_KEY', 'BANK_FR_PRIVATE_KEY', 'BANK_SG1_PRIVATE_KEY', 'BANK_SG2_PRIVATE_KEY', 'VLEI_ATTESTER_PRIVATE_KEY',
  'NODE_DEMO_KEY', 'SOME_OTHER_NAME'];

const reader = () => {
  assert.equal(typeof livePass.keyFrom, 'function', 'live-pass.mjs exports keyFrom(name, env), its key reader');
  return livePass.keyFrom;
};
/** A throwaway private key: 0x and 64 lower-case hex digits, random at each call. */
const fresh = () => Wallet.createRandom().privateKey;
/** Every run of 8 characters of `value`. */
const runs = (value) => Array.from({ length: Math.max(0, value.length - 7) }, (_, i) => value.slice(i, i + 8));

/** keyFrom(name, env) must throw an Error that names `name` and carries no 8-character run of `value`, in its message
 *  or any other own property (a cause or a value field included; the stack frames are file paths and are left out). The
 *  assertion messages here never print the value. */
function assertRefused(name, env, value, label) {
  const keyFrom = reader();
  let error = null, returned;
  try { returned = keyFrom(name, env); } catch (e) { error = e; }
  assert.ok(error instanceof Error, `${label}: keyFrom refuses it (it returned a ${typeof returned} instead)`);
  assert.ok(error.message.includes(name), `${label}: the error names the variable ${name}`);
  const shown = [error.message, ...Object.getOwnPropertyNames(error).filter((p) => p !== 'stack').map((p) => inspect(error[p], { depth: 8 }))].join('\n');
  const leaked = runs(value).filter((r) => shown.includes(r)).length;
  assert.equal(leaked, 0, `${label}: the error carries ${leaked} run(s) of 8 characters of the value`);
}

test('keyFrom: a well-formed private key is returned as is, for each variable live-pass reads', () => {
  const keyFrom = reader();
  for (const name of NAMES) {
    const k = fresh();
    assert.ok(keyFrom(name, { [name]: k }) === k, `${name}: 0x and 64 lower-case hex digits, returned unchanged`);
  }
  const upper = `0x${fresh().slice(2).toUpperCase()}`;
  assert.ok(keyFrom('BANK_FR_PRIVATE_KEY', { BANK_FR_PRIVATE_KEY: upper }) === upper, 'upper-case hex digits pass, returned unchanged');
  const k = fresh();
  assert.ok(keyFrom('BANK_FR_PRIVATE_KEY', { BANK_FR_PRIVATE_KEY: k, DEPLOYER_PRIVATE_KEY: fresh() }) === k, 'the variable asked for, not another one');
});

test('keyFrom: the key rule holds whatever the name: the node\'s key and a name chosen at run time', () => {
  for (const name of ['NODE_DEMO_KEY', 'SOME_OTHER_NAME']) {
    const k = fresh();
    assertRefused(name, { [name]: k.slice(0, -1) }, k.slice(0, -1), `${name}, a key of 63 hex digits`);
    assertRefused(name, { [name]: `${k} ` }, `${k} `, `${name}, a key with a trailing space`);
    assertRefused(name, { [name]: `${k} # node key` }, `${k} # node key`, `${name}, a key with an inline comment`);
    assert.ok(reader()(name, { [name]: k }) === k, `${name}: a well-formed key is returned unchanged`);
  }
});

test('keyFrom: reads only the variables it is given, never the process environment', () => {
  const keyFrom = reader();
  const name = 'BANK_SG2_PRIVATE_KEY';
  const saved = process.env[name];
  const inEnvironment = fresh();
  process.env[name] = inEnvironment;
  try {
    assertRefused(name, {}, inEnvironment, 'a key present only in the process environment');
    const given = fresh();
    assert.ok(keyFrom(name, { [name]: given }) === given, 'the given value wins over the process environment');
  } finally {
    if (saved === undefined) delete process.env[name]; else process.env[name] = saved;
  }
});

test('keyFrom: a missing or empty variable is refused, naming it', () => {
  assertRefused('DEPLOYER_PRIVATE_KEY', {}, '', 'missing');
  assertRefused('DEPLOYER_PRIVATE_KEY', { DEPLOYER_PRIVATE_KEY: '' }, '', 'empty');
  assertRefused('DEPLOYER_PRIVATE_KEY', { DEPLOYER_PRIVATE_KEY: undefined }, '', 'undefined');
  assertRefused('DEPLOYER_PRIVATE_KEY', { DEPLOYER_PRIVATE_KEY: '        ' }, '', 'blank');
});

// Malformed values as a key file or its loader can hand them over; each is built from a fresh throwaway key, so any echo
// of 8 characters or more is caught.
const MALFORMED = [
  ['a key without 0x', (k) => k.slice(2)],
  ['a key of 63 hex digits', (k) => k.slice(0, -1)],
  ['a key of 65 hex digits', (k) => `${k}a`],
  ['a key with a trailing space', (k) => `${k} `],
  ['a key with a leading space', (k) => ` ${k}`],
  ['a key with a trailing carriage return (a file saved with CRLF)', (k) => `${k}\r`],
  ['a key with an inline comment', (k) => `${k} # rotated on 2026-12-01 by ops`],
  ['a key with a non-hex character (O for 0)', (k) => `${k.slice(0, 30)}O${k.slice(31)}`],
  ['a key ending in non-hex characters', (k) => `${k.slice(0, -2)}zz`],
  ['an address in place of the key', () => Wallet.createRandom().address],
];
for (const [label, make] of MALFORMED) {
  test(`keyFrom refuses ${label}, naming the variable and showing no part of the value`, () => {
    NAMES.forEach((name) => {
      const value = make(fresh());
      assertRefused(name, { [name]: value }, value, `${name}, ${label}`);
    });
  });
}

// The name itself can come from an operator variable (PC_PAYER_KEY and PC_ARRIVAL_OPERATOR_KEY hold the NAME of the
// variable to read): one that holds a key, or anything else that is not a variable name, must not be echoed. A name is
// shown only when it matches /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/: an upper-case letter first, then upper-case words of
// letters and digits joined by single underscores, at least one underscore. A key in upper-case hex without 0x that
// starts with A to F reads as letters and digits, and only the underscore tells it from a name.

/** A generated key written without 0x in upper-case hex, its first character forced to A to F if it is a digit. */
const upperHexName = () => {
  const h = fresh().slice(2).toUpperCase();
  return /^[A-F]/.test(h) ? h : `A${h.slice(1)}`;
};

/** keyFrom(name, env) with a name that is not a variable name must throw an Error that says the variable name is
 *  malformed and carries no 8-character run of the name, nor of the value env holds under it, in its message or any other
 *  own property (the stack left out, as above). The assertion messages here never print the name or the value. */
function assertNameRefused(name, env, label) {
  const keyFrom = reader();
  let error = null, returned;
  try { returned = keyFrom(name, env); } catch (e) { error = e; }
  assert.ok(error instanceof Error, `${label}: keyFrom refuses the name (it returned a ${typeof returned} instead)`);
  const shown = [error.message, ...Object.getOwnPropertyNames(error).filter((p) => p !== 'stack').map((p) => inspect(error[p], { depth: 8 }))].join('\n');
  const leakedName = typeof name === 'string' ? runs(name).filter((r) => shown.includes(r)).length : 0;
  assert.equal(leakedName, 0, `${label}: the error carries ${leakedName} run(s) of 8 characters of the name`);
  const held = env?.[name];
  const leakedValue = typeof held === 'string' ? runs(held).filter((r) => shown.includes(r)).length : 0;
  assert.equal(leakedValue, 0, `${label}: the error carries ${leakedValue} run(s) of 8 characters of the value`);
  assert.match(error.message, /malformed/i, `${label}: the error says the variable name is malformed`);
}

// Names as an operator variable can hand them over; each built fresh, so any echo of 8 characters or more is caught.
const MALFORMED_NAMES = [
  ['a generated private key in place of the name (0x and 64 hex digits)', () => fresh()],
  ['a generated private key without 0x', () => fresh().slice(2)],
  ['a generated private key with a trailing carriage return', () => `${fresh()}\r`],
  ['a generated private key without 0x in upper-case hex, starting with A to F', upperHexName],
  ['a name without an underscore', () => 'ARRIVALSLOTQZ7'],
  ['a name with a trailing underscore', () => 'ARRIVAL_SLOT_'],
  ['a name with a double underscore', () => 'ARRIVAL__SLOTQZ7'],
  ['a name in lower case', () => 'bank_fr_private_key'],
  ['a name in mixed case', () => 'Arrival_Operator_Slot'],
  ['a name with spaces', () => 'NODE DEMO KEY'],
  ['a name with a trailing space', () => 'ARRIVAL_SLOT_QZ7 '],
  ['a name with a trailing carriage return', () => 'ARRIVAL_SLOT_QZ7\r'],
  ['a name starting with a digit', () => '9ARRIVAL_SLOT_QZ'],
  ['a name with dashes', () => 'ARRIVAL-SLOT-QZ7'],
  ['a name, a newline, then a key', () => `ARRIVAL_SLOT_QZ7\n${fresh()}`],
  ['an empty name', () => ''],
];
for (const [label, make] of MALFORMED_NAMES) {
  test(`keyFrom refuses ${label} as a malformed variable name, showing no part of it`, () => {
    const name = make();
    assertNameRefused(name, {}, `${label}, nothing held under it`);
    const named = make();
    assertNameRefused(named, { [named]: fresh() }, `${label}, a well-formed key held under it`);
  });
}

test('keyFrom refuses a missing name (undefined) as a malformed variable name', () => {
  assertNameRefused(undefined, {}, 'undefined, nothing held');
  assertNameRefused(undefined, { undefined: fresh() }, 'undefined, a key held under the name undefined');
});

test('keyFrom: a well-formed name is still named when its variable is missing or malformed', () => {
  const keyFrom = reader();
  for (const name of ['PC_PAYER_KEY_TARGET', 'BANK_SG1_PRIVATE_KEY', 'K9_2']) {
    assert.throws(() => keyFrom(name, {}), (e) => e instanceof Error && e.message.includes(name), `${name}: missing, the error names it`);
    const k = fresh();
    assertRefused(name, { [name]: k.slice(0, -1) }, k.slice(0, -1), `${name}, a key of 63 hex digits`);
  }
});
