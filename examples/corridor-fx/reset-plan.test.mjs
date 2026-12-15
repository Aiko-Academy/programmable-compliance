// SPDX-License-Identifier: AGPL-3.0
// Witnesses of the reset plan (node --test). No network and no real key: a throwaway key and fabricated states.
import test from 'node:test';
import assert from 'node:assert/strict';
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

test('rpcUrls: the environment URL first, environment fallback, public fallback, no duplicate', () => {
  const l = rpcUrls('arbitrum', { ARBITRUM_SEPOLIA_RPC_URL: 'https://a.example', ARBITRUM_SEPOLIA_RPC_FALLBACKS: 'https://b.example, https://a.example' });
  assert.equal(l[0], 'https://a.example');
  assert.equal(l[1], 'https://b.example');
  assert.equal(new Set(l).size, l.length);
  assert.ok(l.length >= 4);
  assert.throws(() => rpcUrls('base'), { message: /^unknown chain/ });
});
