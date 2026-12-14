// SPDX-License-Identifier: AGPL-3.0
// Witness of the holder book (livre.ts), written before the module: the rows each map shows, built from what the service
// knows (its parties, its wrappers, the node's own book, the SGD rail read in a recorded receipt), never typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookRows, INTERNATIONAL, EUROSYSTEM, SGD_TESTNET, type BookSources } from './livre.js';
import * as livre from './livre.js';

const A = (n: number) => `0x${String(n).padStart(40, '0')}` as const;
const SRC: BookSources = {
  parties: { FRBK: A(1), SGBK: A(2), FXD: A(3) },
  wrappers: [
    { symbol: 'wCBDC-SGD', address: A(10), underlying: A(11), underlyingSymbol: 'wSGD' },
    { symbol: 'wDT-SGD', address: A(12), underlying: A(13), underlyingSymbol: 'DT-SGD-SG1' },
    { symbol: 'wEURX', address: A(14), underlying: A(15), underlyingSymbol: 'EURX' },
    { symbol: 'wSGDX', address: A(16), underlying: A(17), underlyingSymbol: 'SGDX' },
  ],
  node: [
    { ledger: INTERNATIONAL, chainId: 560048, holder: 'ofi', symbol: 'wDT-EUR', address: A(1), token: A(20) },
    { ledger: INTERNATIONAL, chainId: 560048, holder: 'ofi', symbol: 'wCBDC-EUR', address: A(1), token: A(21) },
    { ledger: INTERNATIONAL, chainId: 560048, holder: 'fxp', symbol: 'CBDC-EUR', address: A(30), token: A(22) },
    { ledger: INTERNATIONAL, chainId: 560048, holder: 'bfi', symbol: 'wDT-AUD', address: A(40), token: A(23) },
    { ledger: EUROSYSTEM, chainId: 6565, holder: 'ofi', symbol: 'CBDC-EUR', address: A(1), token: A(24) },
  ],
  sgdRail: { token: A(50), depositor: A(3) },
};

test('payment-1a: the euro side from the node, the Singapore dollar side from the service, three ledgers in order', () => {
  const rows = bookRows('payment-1a', SRC)!;
  assert.deepEqual(rows.map((r) => `${r.ledger}|${r.role}|${r.symbol}`), [
    `${INTERNATIONAL}|French FI|wDT-EUR`, `${INTERNATIONAL}|French FI|wCBDC-EUR`,
    `${INTERNATIONAL}|FX dealer|wEUR`, `${INTERNATIONAL}|FX dealer|wSGD`,
    `${INTERNATIONAL}|Singapore FI|wCBDC-SGD`, `${INTERNATIONAL}|Singapore FI|wDT-SGD`,
    `${EUROSYSTEM}|French FI|wEUR`, `${SGD_TESTNET}|FX dealer|wSGD`]);
  const fxSgd = rows.find((r) => r.role === 'FX dealer' && r.symbol === 'wSGD' && r.chainId === 560048)!;
  assert.equal(fxSgd.address, A(30), 'on the International ledger the FX dealer is the node’s on-chain provider');
  assert.equal(fxSgd.token, A(11), 'wSGD is the underlying of wCBDC-SGD');
  assert.equal(rows.at(-1)!.token, A(50), 'the SGD testnet token read in a recorded bridge deposit');
  assert.ok(!rows.some((r) => r.symbol === 'wDT-AUD'), 'no row of another corridor');
});

test('payment-1a: a source the service cannot read leaves its rows out, never a guessed address', () => {
  const rows = bookRows('payment-1a', { ...SRC, node: [], sgdRail: null })!;
  assert.deepEqual(rows.map((r) => `${r.role}|${r.symbol}`), ['Singapore FI|wCBDC-SGD', 'Singapore FI|wDT-SGD']);
  assert.ok(rows.every((r) => r.ledger === INTERNATIONAL));
  assert.ok(!rows.some((r) => r.role === 'French FI'), 'the French FI rows come from the node only');
  assert.ok(!rows.some((r) => r.role === 'FX dealer'), 'no on-chain provider address without the node');
});

test('payment-1b: wraps and legs on the International ledger, each holder its tokens', () => {
  const rows = bookRows('payment-1b', SRC)!;
  assert.deepEqual(rows.map((r) => `${r.role}|${r.symbol}|${r.address}`), [
    `French FI|EURX|${A(1)}`, `French FI|wEURX|${A(1)}`, `FX dealer|wEURX|${A(3)}`, `FX dealer|SGDX|${A(3)}`, `FX dealer|wSGDX|${A(3)}`, `Singapore FI|wSGDX|${A(2)}`]);
  assert.equal(bookRows('nothing', SRC), null);
});

test('corridor: the tracer names every row on the two jurisdictional ledgers, the payer the host runs with', () => {
  const T = {
    parties: { addresses: { payer: A(61), beneficiary: A(62) } },
    source: { chainId: 11155111, contracts: { EURX_TokenRep: A(70), wEURX_PolicyWrapper: A(71), SRC_ADAPTER_FX: A(72) } },
    destination: { chainId: 421614, contracts: { EURX_reception_TokenRep: A(80), SGDX_delivery_TokenRep: A(81), USDX_pivot_TokenRep: A(82), wSGDX_delivery_PolicyWrapper: A(83),
      RECV_ADAPTER_EUR: A(84), pool_EURX_SGDX: A(85), pool_EURX_USDX_fee100: A(86), pool_SGDX_USDX_fee100: A(87) } },
  };
  const rows = bookRows('corridor', { ...SRC, corridor: { tracer: T, payer: null } })!;
  assert.deepEqual(rows.map((r) => `${r.ledger}|${r.role}|${r.symbol}|${r.chainId}`), [
    'EUR jurisdictional ledger|French FI, payer|EURX|11155111', 'EUR jurisdictional ledger|French FI, payer|wEURX|11155111',
    'EUR jurisdictional ledger|LayerZero adapter, lock|EURX|11155111',
    'SGD jurisdictional ledger|Arrival adapter, reserve|EURX|421614',
    'SGD jurisdictional ledger|EURX/SGDX pool|EURX|421614', 'SGD jurisdictional ledger|EURX/SGDX pool|SGDX|421614',
    'SGD jurisdictional ledger|EURX/USDX pool|EURX|421614', 'SGD jurisdictional ledger|EURX/USDX pool|USDX|421614',
    'SGD jurisdictional ledger|USDX/SGDX pool|USDX|421614', 'SGD jurisdictional ledger|USDX/SGDX pool|SGDX|421614',
    'SGD jurisdictional ledger|Singapore FI, payee|wSGDX|421614', 'SGD jurisdictional ledger|Singapore FI, payee|SGDX|421614']);
  assert.equal(rows[0].address, A(61));
  const other = bookRows('corridor', { ...SRC, corridor: { tracer: T, payer: A(63) } })!;
  assert.equal(other[0].address, A(63), 'PC_PAYER_KEY on the host: the payer is the address its key derives');
  assert.deepEqual(bookRows('corridor', { ...SRC, corridor: null }), []);
});

// Measured 2026-11-13 09:40 UTC: the Sepolia gateway answers 429 « rate limit exceeded » to a batch of six eth_call and 200
// to the same calls sent one by one; ethers batched the corridor's twelve rows and retried for 225 s, so the book hung.
test('the public gateways: one call per request, so a gateway that refuses batches still answers every row', async () => {
  const { createServer } = await import('node:http');
  const { Contract } = await import('ethers');
  const { publicProvider } = await import('./livre.js');
  let batches = 0;
  const srv = createServer((req, res) => {
    let s = ''; req.on('data', (d) => (s += d)).on('end', () => {
      const j = JSON.parse(s);
      if (Array.isArray(j)) { batches++; res.writeHead(429, { 'content-type': 'application/json' }); res.end('{"id":1,"jsonrpc":"2.0","error":{"code":-32005,"message":"rate limit exceeded"}}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, result: `0x${'0'.repeat(62)}12` }));
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const port = (srv.address() as { port: number }).port;
  try {
    const p = publicProvider(`http://127.0.0.1:${port}`, 11155111);
    const c = new Contract(A(70), ['function decimals() view returns (uint8)'], p);
    const t0 = Date.now();
    const out = await Promise.all(Array.from({ length: 6 }, () => c.decimals() as Promise<bigint>));
    assert.deepEqual(out.map(Number), [18, 18, 18, 18, 18, 18]);
    assert.equal(batches, 0, 'no batch reached the gateway');
    assert.ok(Date.now() - t0 < 5000, 'no retry loop');
    p.destroy();
  } finally { srv.close(); }
});

// The service reads the corridor's tracer where this tree ships it (the root layout since the cutover), so the deploy's
// copy is the one read: the demo host kept a stale toolkit/ copy from before the migration, which the service read instead.
test('corridor: the service reads the tracer this tree ships, with the payer and the payee', () => {
  const saved = process.env.PC_FX_TRACKER;
  delete process.env.PC_FX_TRACKER;
  try {
    const read = (livre as Record<string, unknown>).corridorSource as (() => BookSources['corridor']) | undefined;
    assert.equal(typeof read, 'function', 'livre.ts exports corridorSource');
    const c = read!();
    assert.ok(c, 'the tracer is found where this tree ships it');
    assert.match(c!.tracer.parties.addresses.payer ?? '', /^0x[0-9a-fA-F]{40}$/, 'the payer');
    assert.match(c!.tracer.parties.addresses.beneficiary ?? '', /^0x[0-9a-fA-F]{40}$/, 'the payee');
  } finally {
    if (saved !== undefined) process.env.PC_FX_TRACKER = saved;
  }
});
