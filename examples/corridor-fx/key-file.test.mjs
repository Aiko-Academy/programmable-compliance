// SPDX-License-Identifier: AGPL-3.0
// Witness of the one reader of a key file by name (`--key-from FILE:NAME`), shared by the sanctions-root keeper and the
// vLEI attester (the bindings keeper): trust rule C on the file, a private key as the value, and no value in an error.
// Run: node --test examples/corridor-fx/key-file.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleDepuis } from './key-file.mjs';
import { cleDepuis as keyFromAttester } from '../../vlei/attester/attester.mjs';
import { cleDepuis as keyFromRoot } from './sanctions-roots.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEY = 'cd'.repeat(32);

test('the attester and the sanctions-root keeper read keys through this one function', () => {
  assert.equal(keyFromAttester, cleDepuis);
  assert.equal(keyFromRoot, cleDepuis);
});

test('a malformed value is refused before any wallet sees it, and no fragment of it is shown', () => {
  const d = mkdtempSync(join(tmpdir(), 'key-file-'));
  try {
    const f = join(d, 'keys');
    writeFileSync(f, `GOOD_KEY=${KEY}\nCOMMENTED_KEY=0x${KEY} # fund wallet\nSHORT_KEY=0x${KEY.slice(0, 40)}\n`);
    chmodSync(f, 0o600);
    assert.equal(cleDepuis(`${f}:GOOD_KEY`), KEY);
    for (const name of ['COMMENTED_KEY', 'SHORT_KEY']) {
      assert.throws(() => cleDepuis(`${f}:${name}`), (e) => e.message.includes(name) && !e.message.includes(KEY.slice(0, 12)), name);
    }
    assert.throws(() => cleDepuis(`${f}:bad name`), /NAME/);
    assert.throws(() => cleDepuis('no-separator'), /FILE:NAME/);
    chmodSync(f, 0o640);
    assert.throws(() => cleDepuis(`${f}:GOOD_KEY`), /mode 600/);
    chmodSync(f, 0o600);
    symlinkSync(f, join(d, 'link'));
    assert.throws(() => cleDepuis(`${join(d, 'link')}:GOOD_KEY`), /not a regular file/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('inside this tree, a key file must be ignored by git', () => {
  const tracked = join(ROOT, 'examples', 'corridor-fx', `.key-file-test-${process.pid}`);
  const ignored = join(ROOT, `.env.key-file-test-${process.pid}`);
  try {
    for (const f of [tracked, ignored]) { writeFileSync(f, `GOOD_KEY=${KEY}\n`); chmodSync(f, 0o600); }
    assert.throws(() => cleDepuis(`${tracked}:GOOD_KEY`), /not ignored by git/);
    assert.equal(cleDepuis(`${ignored}:GOOD_KEY`), KEY);
  } finally { rmSync(tracked, { force: true }); rmSync(ignored, { force: true }); }
});
