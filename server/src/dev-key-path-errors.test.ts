// SPDX-License-Identifier: AGPL-3.0
// Witness of unit K2 (fix/key-path-errors) in dev-keys mode, written before the code. The service signer's key file is
// dev-signer.key when PC_DEV_KEYS=1 on a chain other than Hoodi, and chargerSignataire must refuse every failure of
// node:fs on it, and a directory or a FIFO at its path, as key-path-errors.test.ts pins for signer.key. That module reads
// its environment when it loads, so this file only names the dev-keys mode before importing it; the oracle's witnesses
// run once, in key-path-errors.test.ts (oracle.key is the same file in both modes).
// Run: cd server && node --import tsx --test src/dev-key-path-errors.test.ts
(globalThis as Record<symbol, unknown>)[Symbol.for('pc.key-path-errors.mode')] = 'dev-keys';
await import('./key-path-errors.test.js');

export {};
