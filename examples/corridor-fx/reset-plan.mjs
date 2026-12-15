// PURE logic of the FX corridor reset (no network, no key): a plan from a read state, and the check that
// the sourced key derives from the tracker's address. Tested by reset-plan.test.mjs, called by reset.mjs.
import { Wallet } from 'ethers';
import { isPrivateKey } from './private-key.mjs';

export const DRIFT_THRESHOLD_BPS = 25;
export const BENEFICIARY_MIN_ETH = 50_000_000_000_000n;      // 0.00005 ETH : enough to pay a withdrawTo on Arbitrum
export const PAYER_MIN_ETH = 5_000_000_000_000_000n;         // 0.005 ETH Sepolia : enough to pay two transactions
export const BENEFICIARY_ETH_DOTATION = 200_000_000_000_000n; // 0.0002 ETH

/** Refuses if the key does not derive from the expected address (read from the tracker). Returns the derived address. An empty `key` returns null.
 *  A key that does not read as 0x and 64 hex digits is refused before any derivation (ethers would echo it in its own
 *  error), with an error that carries no part of it and is not a derivation mismatch. */
export function verifyKey(key, expected, role) {
  if (!key) return null;
  if (!isPrivateKey(key)) throw new Error(`the key sourced for ${role} is not a private key (0x and 64 hex digits expected; its value is not shown)`);
  const derived = new Wallet(key).address;
  if (derived.toLowerCase() !== String(expected).toLowerCase()) {
    throw new Error(`REFUSAL : the key sourced for ${role} derives from ${derived}, the tracker expects ${expected}. Stale environment variable ?`);
  }
  return derived;
}

/** `e` : { amount, payerEur, payerWEur, payerEth, reserveEur, benefWSgd, benefEth, composerUsdx, composerWEur, deployerEth,
 *          beneficiaryKey, payerKey, drifts: { direct, eurUsd, usdSgd } (bps, numbers) }
 *  Returns { steps: [{ id, action, quantity? }], warnings: [] }. A `action` of a step is 'nothing' when it is already at the target. */
export function plan(e) {
  const steps = [], warnings = [];
  const shortfall = (target, current) => (target > current ? target - current : 0n);

  // 1. payer : the starting point of a pass is the payer WRAPPED (source wEURX) up to the amount, ready to
  //    send. We mint what is missing in EURX (already-held EURX + wEURX count), then, with the payer's key,
  //    we wrap (approve then depositFor) what is not yet in wEURX. Excess wEURX is not undone.
  const payerShortfall = shortfall(e.amount, e.payerEur + e.payerWEur);
  steps.push({ id: 'payer-eurx', action: payerShortfall > 0n ? 'mint' : 'nothing', quantity: payerShortfall });
  const toWrap = shortfall(e.amount, e.payerWEur);
  if (toWrap === 0n) steps.push({ id: 'payer-wrap', action: 'nothing', quantity: 0n });
  else if (!e.payerKey) {
    steps.push({ id: 'payer-wrap', action: 'impossible', quantity: toWrap });
    warnings.push(`the payer holds only ${e.payerWEur} wei of wEURX for ${e.amount} wanted : the wrapping (approve then depositFor) requires its key (BANK_FR_PRIVATE_KEY), not done`);
  } else if ((e.payerEth ?? 0n) < PAYER_MIN_ETH) {
    steps.push({ id: 'payer-wrap', action: 'impossible', quantity: toWrap });
    warnings.push('the payer has not enough Sepolia ETH to wrap (two transactions) : wrapping not done');
  } else steps.push({ id: 'payer-wrap', action: 'approve+depositFor', quantity: toWrap });

  // 2. arrival reserve : EURX >= amount (both routes release from it).
  const reserveShortfall = shortfall(e.amount, e.reserveEur);
  steps.push({ id: 'reserve-eurx', action: reserveShortfall > 0n ? 'mint' : 'nothing', quantity: reserveShortfall });

  // 3. beneficiary : wSGDX to zero. Requires its key AND native gas on Arbitrum : otherwise we say so, the demo measures a DELTA.
  if (e.benefWSgd === 0n) steps.push({ id: 'beneficiary-wsgdx', action: 'nothing', quantity: 0n });
  else if (!e.beneficiaryKey) {
    steps.push({ id: 'beneficiary-wsgdx', action: 'impossible', quantity: e.benefWSgd });
    warnings.push(`the beneficiary holds ${e.benefWSgd} wei of wSGDX, NOT reset to zero (no forcedTransfer nor burn on the OZ4 wrapper, its BANK_SG1_PRIVATE_KEY key is absent) : the demo reads as a DELTA`);
  } else {
    if (e.benefEth < BENEFICIARY_MIN_ETH) {
      if (e.deployerEth < BENEFICIARY_ETH_DOTATION * 3n) warnings.push('the deployer has not enough Arbitrum ETH to fund the beneficiary in gas : read as a DELTA');
      else steps.push({ id: 'beneficiary-gas', action: 'fund', quantity: BENEFICIARY_ETH_DOTATION });
    }
    steps.push({ id: 'beneficiary-wsgdx', action: 'withdrawTo', quantity: e.benefWSgd });
  }

  // 4. composer : no USDX must stay there (a remainder says a pivot pass stopped halfway).
  if (e.composerUsdx > 0n) warnings.push(`the composer holds ${e.composerUsdx} wei of USDX : a pivot pass stopped on the way, to read before replaying`);
  if (e.composerWEur > 0n) warnings.push(`the composer holds ${e.composerWEur} wei of wEURX in transit (refusals not returned) : see the return path of refused funds`);

  // 5. pools : drift from the reference price, common threshold ; beyond it we point at the concerned calibrator.
  for (const [name, bps, runner] of [['direct EURX/SGDX', e.drifts.direct, 'calibrate.mjs'], ['pivot EURX/USDX', e.drifts.eurUsd, 'calibrate-pivot.mjs'], ['pivot SGDX/USDX', e.drifts.usdSgd, 'calibrate-pivot.mjs']]) {
    if (bps === null || bps === undefined) warnings.push(`pool ${name} : unreadable quote, drift not measured`);
    else if (Math.abs(bps) > DRIFT_THRESHOLD_BPS) warnings.push(`pool ${name} : drift ${bps.toFixed(2)} bps > ${DRIFT_THRESHOLD_BPS} : re-calibrate with 'node examples/corridor-fx/${runner}'`);
  }
  return { steps, warnings };
}
