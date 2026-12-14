// SPDX-License-Identifier: AGPL-3.0
// Witness of the roots drift guard: green on two identical and fresh roots, RED on each defect.
// Run: node --test examples/corridor-fx/sanctions-roots.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aPublier, comparer, FENETRE_PAR_DEFAUT_S, cleDepuis, dossierEnv } from './sanctions-roots.mjs';

const R1 = '0x' + '11'.repeat(32), R2 = '0x' + '22'.repeat(32);
const now = 1_789_000_000;
const sep = { chain: 'sepolia', root: R1, publishedAt: now - 100, listVersion: 3n };
const arb = { chain: 'arbitrum-sepolia', root: R1, publishedAt: now - 120, listVersion: 3n };

test('two identical and fresh roots: no discrepancy', () => assert.deepEqual(comparer(sep, arb, { now }), []));
test('different roots: refuses and names both chains', () => {
  const e = comparer(sep, { ...arb, root: R2 }, { now });
  assert.match(e.join('|'), /different roots: sepolia .* against arbitrum-sepolia/);
});
test('different list versions: refuses', () => assert.match(comparer(sep, { ...arb, listVersion: 4n }, { now }).join('|'), /different list versions/));
test('stale root on one chain: refuses and names the chain', () => {
  const e = comparer({ ...sep, publishedAt: now - 90000 }, { ...arb, publishedAt: now - 90000 }, { now, toleranceS: 10, maxAgeS: 86400 });
  assert.match(e.join('|'), /sepolia: stale root/);
});
test('publication gap beyond the tolerance: refuses', () => {
  const e = comparer(sep, { ...arb, publishedAt: now - 1500 }, { now, toleranceS: 600 });
  assert.match(e.join('|'), /publication gap 1400 s/);
});
test('no root published: refuses (an absence is not a green)', () => {
  const e = comparer({ ...sep, root: '0x' + '00'.repeat(32) }, arb, { now });
  assert.match(e.join('|'), /sepolia: no root published/);
});
test('default 7-day window: a root of 90000 s is valid, one of 700000 s is stale', () => {
  assert.equal(FENETRE_PAR_DEFAUT_S, 604800);
  assert.deepEqual(comparer({ ...sep, publishedAt: now - 90000 }, { ...arb, publishedAt: now - 90000 }, { now, toleranceS: 10 }), []);
  assert.match(comparer({ ...sep, publishedAt: now - 700000 }, { ...arb, publishedAt: now - 700000 }, { now, toleranceS: 10 }).join('|'), /stale root/);
});

test('publish only when the chain is below the offered version: a scheduled rerun sends nothing', () => {
  assert.equal(aPublier(5n, 6n), true);
  assert.equal(aPublier('6', 7), true);
  assert.equal(aPublier(6n, 6n), false);
  assert.equal(aPublier(7n, 6n), false);
});

// The env folder and the publisher key file (trust rule C, also for the scheduled keeper of the root).
const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLE = 'ab'.repeat(32);

test('without PC_ENV_DIR the env files are read at the repository root, never above it', () => {
  const avant = process.env.PC_ENV_DIR;
  delete process.env.PC_ENV_DIR;
  try { assert.equal(dossierEnv(), RACINE); } finally { if (avant !== undefined) process.env.PC_ENV_DIR = avant; }
  process.env.PC_ENV_DIR = '/elsewhere';
  try { assert.equal(dossierEnv(), '/elsewhere'); } finally { if (avant === undefined) delete process.env.PC_ENV_DIR; else process.env.PC_ENV_DIR = avant; }
});

test('--key-from reads a key file of this user, mode 600, not a link, and never echoes a value', () => {
  const d = mkdtempSync(join(tmpdir(), 'cle-'));
  try {
    const f = join(d, 'keys');
    writeFileSync(f, `PUBLISHER_KEY=0x${CLE}\nBAD_KEY=not-a-key-${CLE.slice(0, 8)}\n`);
    chmodSync(f, 0o600);
    assert.equal(cleDepuis(`${f}:PUBLISHER_KEY`), `0x${CLE}`);
    assert.throws(() => cleDepuis(`${f}:BAD_KEY`), (e) => /BAD_KEY/.test(e.message) && !e.message.includes(CLE.slice(0, 8)));
    assert.throws(() => cleDepuis(`${f}:MISSING_KEY`), /MISSING_KEY/);
    chmodSync(f, 0o644);
    assert.throws(() => cleDepuis(`${f}:PUBLISHER_KEY`), /mode 600/);
    chmodSync(f, 0o600);
    const lien = join(d, 'link');
    symlinkSync(f, lien);
    assert.throws(() => cleDepuis(`${lien}:PUBLISHER_KEY`), /not a regular file/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
