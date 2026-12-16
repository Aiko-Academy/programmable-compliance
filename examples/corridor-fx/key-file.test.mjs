// SPDX-License-Identifier: AGPL-3.0
// Witness of the one reader of a key file by name (`--key-from FILE:NAME`), shared by the sanctions-root keeper and the
// vLEI attester (the bindings keeper): trust rule C on the file, a private key as the value, and no value in an error.
// A key pasted in place of its variable's NAME (upper case hexadecimal passes the NAME rule) is refused before the file
// is looked at, by this reader and by the attester's own --evm-key, and no fragment of it is shown.
// Run: node --test examples/corridor-fx/key-file.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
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

// Keys as an operator may paste them where a variable's NAME is asked: upper case, with 0x, with 0X in upper case, lower
// case, a 40-digit cut.
const PASTED = [KEY.toUpperCase(), `0x${KEY}`, `0X${KEY.toUpperCase()}`, KEY, KEY.toUpperCase().slice(0, 40)];
/** No fragment of the key in a text, whatever its case. */
const showsNoKey = (text) => !String(text).toLowerCase().includes(KEY.slice(0, 12));

test('a key typed in place of the NAME is refused before the file is looked at, and no fragment of it is shown', () => {
  const d = mkdtempSync(join(tmpdir(), 'key-file-'));
  try {
    const f = join(d, 'keys');
    writeFileSync(f, `GOOD_KEY=${KEY}\n`);
    chmodSync(f, 0o600);
    for (const pasted of PASTED) {
      for (const file of [f, join(d, 'no-such-file')]) {
        assert.throws(() => cleDepuis(`${file}:${pasted}`),
          (e) => /looks like a key value/.test(e.message) && showsNoKey(e.message),
          `${pasted.length} characters pasted as the NAME, file ${file === f ? 'present' : 'absent'}`);
      }
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('the attester names no fragment of a key typed as --evm-key, nor of a whole .env line, and still names a regular missing NAME', () => {
  const attester = join(ROOT, 'vlei', 'attester', 'attester.mjs');
  const env = { PATH: process.env.PATH || '', HOME: process.env.HOME || '' }; // no key variable reaches it
  const bind = (name) => spawnSync(process.execPath, [attester, 'bind', '--party', 'fi-fr-payer', '--chain', '11155111', '--evm-key', name],
    { encoding: 'utf8', env, timeout: 30000 });
  for (const pasted of [KEY.toUpperCase(), `0x${KEY}`, `0X${KEY.toUpperCase()}`, `BANK_FR_PRIVATE_KEY=0x${KEY}`]) {
    const r = bind(pasted);
    const out = `${r.stdout}${r.stderr}`;
    assert.notEqual(r.status, 0, `the bind is refused (${pasted.length} characters given)`);
    assert.ok(showsNoKey(out), `no fragment of the key on stdout or stderr (${pasted.length} characters given)`);
    assert.match(out, /it is not shown/, `the refusal says the name is not shown (${pasted.length} characters given)`);
  }
  const r = bind('NO_SUCH_KEY_NAME_FOR_THIS_TEST');
  assert.notEqual(r.status, 0, 'a regular missing NAME is refused');
  assert.match(`${r.stdout}${r.stderr}`, /NO_SUCH_KEY_NAME_FOR_THIS_TEST/, 'and named, as before');
});
