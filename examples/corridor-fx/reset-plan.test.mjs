// SPDX-License-Identifier: AGPL-3.0
// Witnesses of the reset plan (node --test). No network and no real key: a throwaway key and fabricated states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { Wallet } from 'ethers';
import { plan, verifyKey, BENEFICIARY_MIN_ETH, PAYER_MIN_ETH, DRIFT_THRESHOLD_BPS } from './reset-plan.mjs';
import * as txutil from './txutil.mjs';

/** rpcUrls of txutil.mjs, looked up at run time: a missing export fails this assertion, not the module link. */
const rpcUrls = (...args) => {
  assert.equal(typeof txutil.rpcUrls, 'function', 'txutil.mjs exports rpcUrls');
  return txutil.rpcUrls(...args);
};

const E18 = 10n ** 18n;
const base = {
  amount: 50n * E18, payerEur: 0n, payerWEur: 50n * E18, payerEth: PAYER_MIN_ETH, reserveEur: 50n * E18, benefWSgd: 0n, benefEth: 0n,
  composerUsdx: 0n, composerWEur: 0n, deployerEth: 10n ** 18n, beneficiaryKey: null, payerKey: null,
  drifts: { direct: -1, eurUsd: 0.5, usdSgd: -0.5 },
};
const step = (p, id) => p.steps.find((x) => x.id === id);

test('clean state: nothing to do, no warning', () => {
  const p = plan(base);
  assert.ok(p.steps.every((x) => x.action === 'nothing'));
  assert.deepEqual(p.warnings, []);
});

test('reserve short: mint the exact difference', () => {
  const p = plan({ ...base, reserveEur: 20n * E18 });
  assert.equal(step(p, 'reserve-eurx').quantity, 30n * E18);
});

test('payer at zero everywhere: mint the amount THEN wrap, in that order', () => {
  const p = plan({ ...base, payerEur: 0n, payerWEur: 0n, payerKey: 'x' });
  assert.equal(step(p, 'payer-eurx').quantity, 50n * E18);
  assert.equal(step(p, 'payer-wrap').action, 'approve+depositFor');
  assert.equal(step(p, 'payer-wrap').quantity, 50n * E18);
  const ids = p.steps.map((x) => x.id);
  assert.ok(ids.indexOf('payer-eurx') < ids.indexOf('payer-wrap'));
});

test('the wEURX already held COUNTS: no double counting (the defect seen on 17/10: 50 wEURX and 0 EURX gave mint 50 PLUS unwrap 50)', () => {
  const p = plan({ ...base, payerEur: 0n, payerWEur: 50n * E18, payerKey: 'x' });
  assert.equal(step(p, 'payer-eurx').action, 'nothing', 'nothing to mint: the payer already holds the amount in wEURX');
  assert.equal(step(p, 'payer-wrap').action, 'nothing');
  const p2 = plan({ ...base, payerEur: 20n * E18, payerWEur: 10n * E18, payerKey: 'x' });
  assert.equal(step(p2, 'payer-eurx').quantity, 20n * E18, 'mint only the shortfall: 50 - 20 - 10');
  assert.equal(step(p2, 'payer-wrap').quantity, 40n * E18, 'wrap only what is not yet in wEURX: 50 - 10');
});

test('wrapping without the payer key, or without gas: impossible and SAID', () => {
  const noKey = plan({ ...base, payerEur: 50n * E18, payerWEur: 0n, payerKey: null });
  assert.equal(step(noKey, 'payer-wrap').action, 'impossible');
  assert.match(noKey.warnings.join('\n'), /BANK_FR_PRIVATE_KEY/);
  const noGas = plan({ ...base, payerEur: 50n * E18, payerWEur: 0n, payerKey: 'x', payerEth: 0n });
  assert.equal(step(noGas, 'payer-wrap').action, 'impossible');
  assert.match(noGas.warnings.join('\n'), /Sepolia ETH/);
});

test('beneficiary with wSGDX and no key: impossible, said, never silent', () => {
  const p = plan({ ...base, benefWSgd: 73n * E18 });
  assert.equal(step(p, 'beneficiary-wsgdx').action, 'impossible');
  assert.match(p.warnings.join('\n'), /DELTA/);
});

test('beneficiary with a key but no gas: dotation THEN withdrawTo, in that order', () => {
  const p = plan({ ...base, benefWSgd: 73n * E18, beneficiaryKey: 'x', benefEth: BENEFICIARY_MIN_ETH - 1n });
  const ids = p.steps.map((x) => x.id);
  assert.ok(ids.indexOf('beneficiary-gas') >= 0 && ids.indexOf('beneficiary-gas') < ids.indexOf('beneficiary-wsgdx'));
});

test('beneficiary with key and gas: withdrawTo only', () => {
  const p = plan({ ...base, benefWSgd: 73n * E18, beneficiaryKey: 'x', benefEth: BENEFICIARY_MIN_ETH });
  assert.equal(step(p, 'beneficiary-gas'), undefined);
  assert.equal(step(p, 'beneficiary-wsgdx').action, 'withdrawTo');
});

test('deployer without ETH: no dotation promised, warning', () => {
  const p = plan({ ...base, benefWSgd: 1n, beneficiaryKey: 'x', deployerEth: 0n });
  assert.equal(step(p, 'beneficiary-gas'), undefined);
  assert.match(p.warnings.join('\n'), /not enough Arbitrum ETH/);
});

test('USDX at the composer and wEURX in transit are flagged', () => {
  const p = plan({ ...base, composerUsdx: 5n, composerWEur: 100n * E18 });
  assert.match(p.warnings.join('\n'), /USDX/);
  assert.match(p.warnings.join('\n'), /in transit/);
});

test('drift of the three pools: at the threshold nothing, beyond it the right calibrator is named', () => {
  const ok = plan({ ...base, drifts: { direct: DRIFT_THRESHOLD_BPS, eurUsd: -DRIFT_THRESHOLD_BPS, usdSgd: 0 } });
  assert.deepEqual(ok.warnings, []);
  const ko = plan({ ...base, drifts: { direct: 40, eurUsd: -60, usdSgd: null } });
  const a = ko.warnings.join('\n');
  assert.match(a, /direct EURX\/SGDX.*calibrate\.mjs/);
  assert.match(a, /pivot EURX\/USDX.*calibrate-pivot\.mjs/);
  assert.match(a, /SGDX\/USDX : unreadable quote/);
});

test('verifyKey: the key that derives passes, another is refused with the word REFUSAL, an absent key returns null', () => {
  const w = Wallet.createRandom();
  const other = Wallet.createRandom().address;
  assert.equal(verifyKey(w.privateKey, w.address, 'x'), w.address);
  assert.equal(verifyKey(w.privateKey, w.address.toLowerCase(), 'x'), w.address, 'the tracker address is compared without case');
  assert.throws(() => verifyKey(w.privateKey, other, 'beneficiary'), { message: /^REFUSAL : .*derives from/ });
  let message = null;
  try { verifyKey(w.privateKey, other, 'beneficiary'); } catch (e) { message = e.message; }
  assert.equal(message, `REFUSAL : the key sourced for beneficiary derives from ${w.address}, the tracker expects ${other}. Stale environment variable ?`,
    'the refusal word, the role, the derived and the expected address, the stale variable hint');
  assert.equal(verifyKey('', w.address, 'x'), null);
  assert.equal(verifyKey(undefined, w.address, 'x'), null);
});

// verifyKey reads the key's shape through keyFrom's rule (exactly 0x and 64 hex digits) before it derives: ethers echoes
// a malformed key in its own error, which reset.mjs prints as « Fatal: ... » and the service relays to the map. A
// malformed key is refused with an error that carries no part of it and is not a derivation mismatch (no REFUSAL word).
/** Every run of 8 characters of `value`. */
const runs = (value) => Array.from({ length: Math.max(0, value.length - 7) }, (_, i) => value.slice(i, i + 8));
/** The error's message and every own property but the stack (a cause or a value field included). */
const shown = (e) => [e.message, ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack').map((p) => inspect(e[p], { depth: 8 }))].join('\n');

const MALFORMED_KEYS = [
  ['a key without 0x', (k) => k.slice(2)],
  ['a key with a trailing space', (k) => `${k} `],
  ['a key with a trailing carriage return (a file saved with CRLF)', (k) => `${k}\r`],
  ['a key of 63 hex digits', (k) => k.slice(0, -1)],
  ['a key of 65 hex digits', (k) => `${k}a`],
  ['a key with 0X in place of 0x', (k) => `0X${k.slice(2)}`],
  ['a key with a leading space', (k) => ` ${k}`],
  ['a key with an inline comment', (k) => `${k} # payer, rotated 2026-12-01`],
];
for (const [label, make] of MALFORMED_KEYS) {
  test(`verifyKey refuses ${label} before deriving: not a REFUSAL, no part of the key shown`, () => {
    const w = Wallet.createRandom();
    const bad = make(w.privateKey);
    // against the address the well-formed key derives (a lenient reader would pass it), then against another one
    for (const [expected, against] of [[w.address, 'the address its well-formed key derives'], [Wallet.createRandom().address, 'another address']]) {
      let error = null, returned;
      try { returned = verifyKey(bad, expected, 'the payer (BANK FR)'); } catch (e) { error = e; }
      assert.ok(error instanceof Error, `${label}, against ${against}: verifyKey refuses it (it returned ${returned} instead)`);
      assert.ok(!error.message.startsWith('REFUSAL'), `${label}, against ${against}: a malformed key is not a derivation mismatch (the error starts with REFUSAL)`);
      const leaked = runs(bad).filter((r) => shown(error).includes(r)).length;
      assert.equal(leaked, 0, `${label}, against ${against}: the error carries ${leaked} run(s) of 8 characters of the key`);
    }
  });
}

test('verifyKey: well-formed keys keep their behaviour (upper-case hex derives, a null key returns null)', () => {
  const w = Wallet.createRandom();
  const upper = `0x${w.privateKey.slice(2).toUpperCase()}`;
  assert.equal(verifyKey(upper, w.address, 'x'), w.address, 'upper-case hex digits are a well-formed key');
  assert.equal(verifyKey(null, w.address, 'x'), null, 'a null key returns null');
  const other = Wallet.createRandom().address;
  assert.throws(() => verifyKey(upper, other, 'the beneficiary (BANK SG1)'),
    { message: `REFUSAL : the key sourced for the beneficiary (BANK SG1) derives from ${w.address}, the tracker expects ${other}. Stale environment variable ?` });
});

test('rpcUrls: the environment URL first, environment fallback, public fallback, no duplicate', () => {
  const l = rpcUrls('arbitrum', { ARBITRUM_SEPOLIA_RPC_URL: 'https://a.example', ARBITRUM_SEPOLIA_RPC_FALLBACKS: 'https://b.example, https://a.example' });
  assert.equal(l[0], 'https://a.example');
  assert.equal(l[1], 'https://b.example');
  assert.equal(new Set(l).size, l.length);
  assert.ok(l.length >= 4);
  assert.throws(() => rpcUrls('base'), { message: /^unknown chain/ });
});
