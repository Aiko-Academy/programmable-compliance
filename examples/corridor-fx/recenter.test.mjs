// SPDX-License-Identifier: AGPL-3.0
// The pure parts of recenter.mjs: the rates' window, the pool's order and target, the move's direction. No network.
// Run: node --test examples/corridor-fx/recenter.test.mjs (from the repository root)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ratesFrom, target, priceOf, zeroForOne } from './recenter.mjs';

// the three tokens of the corridor on Arbitrum Sepolia: SGDX sorts before EURX (the direct pool's tick is negative)
const EURX = '0x7Aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', SGDX = '0x1Bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', USDX = '0x9Ccccccccccccccccccccccccccccccccccccccc';

test('the rates: given, or the ECB file; refused out of a sane window or undated', async () => {
  const r = await ratesFrom({ eurUsd: '1.1214', eurSgd: '1.4335', date: '2026-11-10' });
  assert.equal(r.eurSgd, 1.4335);
  assert.ok(Math.abs(r.usdSgd - 1.4335 / 1.1214) < 1e-12, 'USD/SGD by the cross');
  assert.match(r.source, /ECB euro foreign exchange reference rates of 2026-11-10/);
  const e = await ratesFrom({ ecb: true }, async () => ({ date: '2026-11-10', eurUsd: 1.1214, eurSgd: 1.4335 }));
  assert.equal(e.date, '2026-11-10');
  await assert.rejects(ratesFrom({ eurUsd: '1.1214', eurSgd: '14.335', date: '2026-11-10' }), /sane window/, 'a misplaced decimal');
  await assert.rejects(ratesFrom({ eurUsd: '1.1214', eurSgd: '1.4335' }), /undated/);
});

test('the direct pool: SGDX is token0, the pool price is EUR per SGD, the tick matches the chain read', () => {
  // read on chain 2026-11-11 14:19 UTC: spot 1.469097 SGD per EUR at tick -3847
  const now = target('EURX/SGDX', EURX, SGDX, 1.469097);
  assert.equal(now.token0, SGDX);
  assert.equal(now.tick, -3847);
  const t = target('EURX/SGDX', EURX, SGDX, 1.4335);
  assert.ok(Math.abs(t.tick - Math.round(Math.log(1 / 1.4335) / Math.log(1.0001))) === 0);
  assert.deepEqual([t.tickLower, t.tickUpper], [t.tick - 100, t.tick + 100], 'the band of 2026-10-14, +/- 100 bps');
  assert.ok(Math.abs(priceOf(t, t.sqrtPriceX96) - 1.4335) < 1e-9, 'priceOf reads back SGD per EUR');
  // EUR/SGD falls, so EUR per SGD (token1 per token0) rises: the move sells token1 (EURX)
  assert.equal(zeroForOne(now.tick, t.tick), false);
});

test('the pivot pools: the order and the move of each', () => {
  // read on chain: EURX/USDX at tick 1482 (1.159772 USD per EUR), USDX/SGDX at tick -2365 (1.266759 SGD per USD)
  const eu = target('EURX/USDX', EURX, USDX, 1.1214), us = target('USDX/SGDX', USDX, SGDX, 1.4335 / 1.1214);
  assert.equal(eu.token0, EURX, 'EURX before USDX');
  assert.equal(target('EURX/USDX', EURX, USDX, 1.159772).tick, 1482);
  assert.equal(zeroForOne(1482, eu.tick), true, 'USD per EUR falls: sell EURX (token0)');
  assert.equal(us.token0, SGDX, 'SGDX before USDX');
  assert.equal(target('USDX/SGDX', USDX, SGDX, 1.266759).tick, -2365);
  assert.equal(zeroForOne(-2365, us.tick), true, 'SGD per USD rises, USD per SGD falls: sell SGDX (token0)');
  assert.ok(Math.abs(priceOf(us, us.sqrtPriceX96) - 1.4335 / 1.1214) < 1e-9);
});
