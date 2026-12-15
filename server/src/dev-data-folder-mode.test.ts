// SPDX-License-Identifier: AGPL-3.0
// Witness of unit M (fix/data-folder-mode) in dev-keys mode, written before the code: the service signer's key file is
// dev-signer.key when PC_DEV_KEYS=1 on a chain other than Hoodi, and the data folder it creates must be 0700, as
// data-folder-mode.test.ts pins for signer.key. That module reads its environment when it loads, so this file only names
// the dev-keys mode before importing it.
// Run: cd server && node --import tsx --test src/dev-data-folder-mode.test.ts
(globalThis as Record<symbol, unknown>)[Symbol.for('pc.data-folder-mode.mode')] = 'dev-keys';
await import('./data-folder-mode.test.js');

export {};
