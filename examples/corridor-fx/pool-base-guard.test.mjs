// SPDX-License-Identifier: AGPL-3.0
// Witness of the guard: it must REFUSE a pool of wraps (naming the token) and ACCEPT a pool of base tokens.
// The guard's names are looked up at run time, so a missing export fails an assertion, not the module link.
// Run: node --test examples/corridor-fx/pool-base-guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Interface } from 'ethers';
import * as guard from './pool-base-guard.mjs';

// The exports calibrate, calibrate-pivot, choose-route, recenter and reset import.
const NAMES = ['checkBaseTokens', 'tokenReader', 'ensurePoolInBaseTokens', 'ensurePairInBaseTokens'];
const fn = (name) => {
  assert.equal(typeof guard[name], 'function', `pool-base-guard.mjs exports ${name}`);
  return guard[name];
};

const EURX = '0x939731bADd5c55070f563CD0a5293e835586C91F';
const SGDX = '0x48660bd73791264d1ced1b3451e313a85d58c15b';
const WEURX = '0xA9bE00A49057a1AD5Ac16a4c610dD4434260F765';
const WSGDX = '0x50ac4aa1a067dfb22f56f61e04ac048d6ea1f2de';
const POOL = '0x7f2f0e02ee528b991ff527ceacbfef767bebb237';
const table = {
  [EURX.toLowerCase()]: { symbol: 'EURX', underlying: null },
  [SGDX.toLowerCase()]: { symbol: 'SGDX', underlying: null },
  [WEURX.toLowerCase()]: { symbol: 'wEURX', underlying: EURX },
  [WSGDX.toLowerCase()]: { symbol: 'wSGDX', underlying: SGDX },
};
const read = async (a) => table[a.toLowerCase()];

/** A chain read through ethers' `call`, in memory: symbol() and underlying() per token as `table` holds them, token0() and
 *  token1() of `pools`. A base token answers underlying() as a real one does: EURX reverts, SGDX returns no data.
 *  `underlyingFails` replaces every underlying() answer by that error (a network outage). */
function chain({ pools = {}, underlyingFails = null } = {}) {
  const abi = new Interface([
    'function symbol() view returns (string)', 'function underlying() view returns (address)',
    'function token0() view returns (address)', 'function token1() view returns (address)',
  ]);
  const selector = (name) => abi.getFunction(name).selector;
  return {
    call: async ({ to, data }) => {
      const addr = String(to).toLowerCase();
      const sel = data.slice(0, 10);
      if (pools[addr] && sel === selector('token0')) return abi.encodeFunctionResult('token0', [pools[addr][0]]);
      if (pools[addr] && sel === selector('token1')) return abi.encodeFunctionResult('token1', [pools[addr][1]]);
      const t = table[addr];
      if (!t) throw new Error(`no contract at ${to}`);
      if (sel === selector('symbol')) return abi.encodeFunctionResult('symbol', [t.symbol]);
      if (sel === selector('underlying')) {
        if (underlyingFails) throw underlyingFails;
        if (t.underlying) return abi.encodeFunctionResult('underlying', [t.underlying]);
        if (addr === EURX.toLowerCase()) throw Object.assign(new Error('execution reverted'), { code: 'CALL_EXCEPTION', data: null });
        return '0x';
      }
      throw new Error(`unexpected call ${sel} to ${to}`);
    },
  };
}

test('the runners import these names from pool-base-guard.mjs', () => {
  const missing = NAMES.filter((n) => typeof guard[n] !== 'function');
  assert.deepEqual(missing, [], `pool-base-guard.mjs lacks ${missing.join(', ')}`);
});
test('pool of base tokens: accepts, and returns each token with its role, symbol and address', async () => {
  const r = await fn('checkBaseTokens')({ token0: SGDX, token1: EURX, read });
  assert.deepEqual(r, [{ role: 'token0', symbol: 'SGDX', address: SGDX }, { role: 'token1', symbol: 'EURX', address: EURX }]);
});
test('token1 = wEURX: refuses and names wEURX', async () => {
  await assert.rejects(fn('checkBaseTokens')({ token0: SGDX, token1: WEURX, read }), /token1 of the pool = wEURX .* WRAP/);
  await assert.rejects(fn('checkBaseTokens')({ token0: SGDX, token1: WEURX, read }), {
    message: `REFUSAL: token1 of the pool = wEURX (${WEURX}) is a WRAP (underlying() = ${EURX}). The pool must hold base tokens (EURX, SGDX), never wEURX or wSGDX.`,
  });
});
test('token0 = wSGDX: refuses and names wSGDX', async () => {
  await assert.rejects(fn('checkBaseTokens')({ token0: WSGDX, token1: EURX, read }), /token0 of the pool = wSGDX .* WRAP/);
});
test('second barrier: a tracer token listed as a wrap is refused even when underlying() stays silent', async () => {
  const silent = async () => ({ symbol: 'wEURX', underlying: null });
  await assert.rejects(fn('checkBaseTokens')({ token0: SGDX, token1: WEURX, knownWraps: [WEURX], read: silent }), /wrapper from the tracker/);
  await assert.rejects(fn('checkBaseTokens')({ token0: SGDX, token1: WEURX.toLowerCase(), knownWraps: [WEURX], read: silent }), {
    message: `REFUSAL: token1 of the pool = wEURX (${WEURX.toLowerCase()}) is a wrapper from the tracker. The pool must hold base tokens (EURX, SGDX).`,
  }, 'the tracker list is compared without case');
});
test('tokenReader reads symbol() and underlying() on the chain: null for a base token, the address for a wrap', async () => {
  const reader = fn('tokenReader')(chain());
  assert.deepEqual(await reader(EURX), { symbol: 'EURX', underlying: null }, 'underlying() reverts');
  assert.deepEqual(await reader(SGDX), { symbol: 'SGDX', underlying: null }, 'underlying() returns no data');
  assert.deepEqual(await reader(WEURX), { symbol: 'wEURX', underlying: EURX });
});
test('a network failure while reading underlying() fails the guard, never passes as a base token', async () => {
  const outage = Object.assign(new Error('socket hang up'), { code: 'NETWORK_ERROR' });
  await assert.rejects(fn('ensurePairInBaseTokens')({ provider: chain({ underlyingFails: outage }), tokenA: SGDX, tokenB: EURX }), { code: 'NETWORK_ERROR' });
});
test('ensurePairInBaseTokens: the two addresses for a new pool are read on the chain, a wrap among them refused', async () => {
  const ensurePair = fn('ensurePairInBaseTokens');
  const ok = await ensurePair({ provider: chain(), tokenA: SGDX, tokenB: EURX });
  assert.deepEqual(ok.map((x) => x.symbol), ['SGDX', 'EURX']);
  await assert.rejects(ensurePair({ provider: chain(), tokenA: WSGDX, tokenB: EURX }), /token0 of the pool = wSGDX .* WRAP/);
  await assert.rejects(ensurePair({ provider: chain(), tokenA: SGDX, tokenB: EURX, knownWraps: [EURX] }), /token1 of the pool = EURX .* wrapper from the tracker/);
});
test('ensurePoolInBaseTokens: token0 and token1 are read from the existing pool, then checked', async () => {
  const ensurePool = fn('ensurePoolInBaseTokens');
  const ok = await ensurePool({ provider: chain({ pools: { [POOL]: [SGDX, EURX] } }), pool: POOL });
  assert.deepEqual(ok.map((x) => [x.role, x.symbol]), [['token0', 'SGDX'], ['token1', 'EURX']]);
  await assert.rejects(ensurePool({ provider: chain({ pools: { [POOL]: [SGDX, WEURX] } }), pool: POOL }), /token1 of the pool = wEURX .* WRAP/);
  await assert.rejects(ensurePool({ provider: chain({ pools: { [POOL]: [SGDX, EURX] } }), pool: POOL, knownWraps: [SGDX] }), /token0 of the pool = SGDX .* wrapper from the tracker/);
});
