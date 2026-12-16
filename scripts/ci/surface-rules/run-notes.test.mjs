// SPDX-License-Identifier: AGPL-3.0
// The run-notes rule refuses a tracked line naming a working note that never left the machine where a change was made
// (a brief, a ledger, the local state folder), and a test line citing the launcher by line number; other source files
// and other words pass. The tracked tree carries no line either rule refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import rule from './run-notes.mjs';

// The needles are built from fragments, so this file carries none of the strings the rule refuses.
const f = (...p) => p.join('');
const BRIEF = f('NE', 'ED.md');
const LEDGER = f('prog', 'ress.md');
const STATE = f('~/.loc', 'al/st', 'ate/x');
const LAUNCHER = f('live-pass-laun', 'cher.mjs');

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE = join(HERE, '..', 'check-surface.mjs');
const hits = (line, rel) => rule.line.filter((r) => r.test(line, rel)).map((r) => r.name);

test('a line naming a brief, a ledger or the local state folder is refused in any tracked file', () => {
  for (const rel of ['server/src/a.test.ts', 'examples/corridor-fx/b.test.mjs', 'README.md', 'server/src/c.ts', 'docs/d.md']) {
    assert.deepEqual(hits(`// ${BRIEF} spec 1: the route always answers`, rel), ['run-notes'], `a brief, ${rel}`);
    assert.deepEqual(hits(`// unit X spec 2 (${BRIEF}, owner's answer)`, rel), ['run-notes'], `a brief in brackets, ${rel}`);
    assert.deepEqual(hits(`assertDryPass(tree, out); // DC/${BRIEF} Spec 2`, rel), ['run-notes'], `a brief under a folder, ${rel}`);
    assert.deepEqual(hits(`see the ${LEDGER} line of 13:33`, rel), ['run-notes'], `a ledger, ${rel}`);
    assert.deepEqual(hits(`// read ${STATE}`, rel), ['run-notes'], `the state folder, ${rel}`);
  }
});

test('words that only look like a note pass', () => {
  for (const l of ['// what the reader needs', '// NEEDS.md is no file here', '// the progress of the pass', '// a NEED of the spec',
    `// ${f('NE', 'ED')}.mdx`, '// ~/.local/share/pc-live-pass, the archive', '// the state of the lock', `// ${f('MY', BRIEF)}`]) {
    assert.deepEqual(hits(l, 'server/src/a.test.ts'), [], l);
  }
});

test('a test line citing the launcher by line number is refused; elsewhere, or without a number, it passes', () => {
  for (const rel of ['examples/corridor-fx/a.test.mjs', 'server/src/b.test.ts', 'sdk/c.test.js']) {
    assert.deepEqual(hits(`// the refusal (${LAUNCHER}:130, kept)`, rel), ['launcher-line'], rel);
    assert.deepEqual(hits(`/** HOME's default (${LAUNCHER}:31). */`, rel), ['launcher-line'], rel);
    assert.deepEqual(hits(`// ${LAUNCHER} keeps its own lock`, rel), [], `no line number, ${rel}`);
    assert.deepEqual(hits('// the service refuses it (lz-pass.ts:110)', rel), [], `another source file, ${rel}`);
  }
  // the owner's scope: test files only
  for (const rel of ['examples/corridor-fx/README.md', 'server/src/lz-pass.ts', `examples/corridor-fx/${LAUNCHER}`]) {
    assert.deepEqual(hits(`// see ${LAUNCHER}:130`, rel), [], rel);
  }
});

test('the gate refuses a tracked test citing a brief and a launcher line, through the rule folder', () => {
  const d = mkdtempSync(join(tmpdir(), 'run-notes-test-'));
  try {
    const w = (rel, c) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), c); };
    w('server/src/x.test.ts', `// fine\n// ${BRIEF} spec 1\n`);
    w('examples/y.test.mjs', `// kept (${LAUNCHER}:218)\n`);
    spawnSync('git', ['-C', d, 'init', '-q']); spawnSync('git', ['-C', d, 'add', '-A']);
    const r = spawnSync(process.execPath, [GATE], { cwd: d, encoding: 'utf8', env: { ...process.env, SURFACE_GITLEAKS: '0', SURFACE_BASELINE_REF: 'none' } });
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 1, out);
    assert.match(out, /^ {2}REFUSED: server\/src\/x\.test\.ts:2 run-notes$/m, out);
    assert.match(out, /^ {2}REFUSED: examples\/y\.test\.mjs:1 launcher-line$/m, out);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('no tracked file of this repository carries a line either rule refuses', (t) => {
  const top = spawnSync('git', ['-C', HERE, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (top.status !== 0) { t.skip(`not in a git checkout: ${(top.stderr || '').trim()}`); return; }
  const root = top.stdout.trim();
  // each tracked file as the working tree holds it; a link, a binary or a file gone is left to the gate's own rules
  const ls = spawnSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(ls.status, 0, 'git ls-files');
  const found = [];
  for (const rel of ls.stdout.split('\0').filter(Boolean)) {
    const st = lstatSync(join(root, rel), { throwIfNoEntry: false });
    if (!st?.isFile()) continue;
    const buf = readFileSync(join(root, rel));
    if (buf.includes(0)) continue;
    buf.toString('utf8').split('\n').forEach((l, n) => { for (const h of hits(l, rel)) found.push(`${rel}:${n + 1} ${h}`); });
  }
  assert.deepEqual(found, [], `tracked lines the rule refuses: ${found.length}; each says the rule it pins in its own words`);
});
