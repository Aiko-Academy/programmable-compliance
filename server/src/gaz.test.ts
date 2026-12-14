// SPDX-License-Identifier: AGPL-3.0
// Gas on the Shared ledger testnet (owner gate 2026-11-23, question tool): the nodes run --min-gas-price=0 and the
// genesis zeroBaseFee, but eth_gasPrice follows recent traffic (1000 wei at 15:34 UTC, 0 at 18:04 UTC). Signing at the
// suggestion left the 2C parties' legs pooled for ten days (they hold no coin). A zero-fee ledger's provider is pinned at
// gas price 0, and a leg whose signer cannot pay gas is refused at once, the ledger named. No network in these tests.
// Run: node --import tsx --test src/gaz.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { CHAINES_SANS_FRAIS, fournisseurPour, refusGaz } from './gaz.js';

const NOWHERE = 'http://127.0.0.1:9';

test('the shared ledger and its test chain are zero-fee; Hoodi is not', () => {
  assert.ok(CHAINES_SANS_FRAIS.has(6565));
  assert.ok(CHAINES_SANS_FRAIS.has(65650));
  assert.ok(!CHAINES_SANS_FRAIS.has(560048));
});

test('a zero-fee ledger signs a legacy transaction at gas price 0, whatever its RPC suggests', async () => {
  const p = fournisseurPour(NOWHERE, 6565);
  const f = await p.getFeeData();
  assert.equal(f.gasPrice, 0n);
  assert.equal(f.maxFeePerGas, null);
  const w = Wallet.createRandom(p);
  const t = await w.populateTransaction({ to: w.address, value: 0n, gasLimit: 21000n, nonce: 0, chainId: 6565n });
  assert.equal(t.type, 0);
  assert.equal(t.gasPrice, 0n);
});

test('a leg whose signer holds less than its gas budget at a non-zero price is refused at once, the ledger named', () => {
  assert.match(String(refusGaz('FRBK', 'Shared ledger testnet', 0n, 1000n)), /FRBK holds no gas on the Shared ledger testnet/);
  assert.equal(refusGaz('FRBK', 'Shared ledger testnet', 0n, 0n), null);
  assert.equal(refusGaz('FRBK', 'Shared ledger testnet', 10n ** 18n, 1000n), null);
  assert.match(String(refusGaz('SGBK', 'International ledger', 1n, 1_000_000_000n)), /SGBK holds no gas on the International ledger/);
});
