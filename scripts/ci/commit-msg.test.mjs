// SPDX-License-Identifier: AGPL-3.0
// The commit-msg hook refuses a message carrying anything the surface gate refuses in a line (one rule source:
// scripts/ci/surface-rules.mjs), and ignores the comment lines and the scissors part git adds to the message file.
// Needles are built from fragments at run time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.githooks', 'commit-msg');
const f = (...p) => p.join('');

function hook(message) {
  const d = mkdtempSync(join(tmpdir(), 'commit-msg-test-'));
  try {
    const p = join(d, 'MSG');
    writeFileSync(p, message);
    const r = spawnSync('bash', [HOOK, p], { encoding: 'utf8' });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  } finally { rmSync(d, { recursive: true, force: true }); }
}

test('a plain message passes', () => assert.equal(hook('feat: the surface gate reads every tracked file\n').status, 0));

for (const [label, word] of [
  ['the former brand', f('G', 'L1 service')],
  ['a partner name', f('the ', 'Man', 'dala node')],
  ['a personal handle', f('ku', 'ph', 'am')],
  ['the internal company name', f('Aiko ', 'Kap', 'ital')],
  ['a fleet name', f('vm', '-cloud')],
  ['a machine name and a tailnet address', f('restart V', 'M2 at 100.', '101.2.3')],
  ['an institution full name', f('Bank for International ', 'Settlements')],
  ['a short acronym as a whole word', f('views of I', 'BM')],
  ['a short acronym in lower case', f('the i', 'bm views')],
  ['a tool trace', f('Co-', 'Authored-', 'By: x')],
]) {
  test(`a message carrying ${label} is refused without echoing it`, () => {
    const r = hook(`fix: ${word} wording\n`);
    assert.equal(r.status, 1, r.out);
    assert.ok(!r.out.includes(word), 'the hook echoes the refused word');
  });
}

test('comment lines and the scissors part are ignored', () => {
  const msg = 'feat: neutral wording\n\n' + f('# On branch merge/g', 'l1-pc-stage1\n') +
    '# ------------------------ >8 ------------------------\n' + f('+the ', 'man', 'dala node\n');
  assert.equal(hook(msg).status, 0);
});
