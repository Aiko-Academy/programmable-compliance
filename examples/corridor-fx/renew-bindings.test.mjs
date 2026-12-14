// SPDX-License-Identifier: AGPL-3.0
// Witness of the bindings keeper (renew-bindings.sh) under trust rule C, run in a throwaway git repository with stubs:
// a fake `osascript` on PATH records each notification, and NODE points at a wrapper that runs the real node for
// `-e` and stands in for the attester otherwise (it rewrites the binding it is asked to renew). No key, no chain.
// Run: node --test examples/corridor-fx/renew-bindings.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const BINDINGS = [['fi-fr-payeur', 11155111], ['fi-fr-agent-mandate', 11155111], ['fi-sg1-beneficiaire', 421614]];
const DAY = 86400;

function repo({ daysLeft = 20 } = {}) {
  const t = mkdtempSync(join(tmpdir(), 'renew-bindings-'));
  const git = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
  git('config', 'core.hooksPath', '/dev/null'); git('config', 'commit.gpgsign', 'false');
  mkdirSync(join(t, 'examples', 'corridor-fx'), { recursive: true });
  copyFileSync(join(HERE, 'renew-bindings.sh'), join(t, 'examples', 'corridor-fx', 'renew-bindings.sh'));
  copyFileSync(join(ROOT, '.gitignore'), join(t, '.gitignore'));
  mkdirSync(join(t, 'vlei', 'sorties', 'liaisons'), { recursive: true });
  copyFileSync(join(ROOT, 'vlei', '.gitignore'), join(t, 'vlei', '.gitignore'));
  const until = Math.floor(Date.now() / 1000) + daysLeft * DAY + 3600;
  for (const [p, c] of BINDINGS) {
    writeFileSync(join(t, 'vlei', 'sorties', 'liaisons', `${p}-${c}.json`), JSON.stringify({ statement: { validUntil: String(until) } }) + '\n');
  }
  mkdirSync(join(t, 'vlei', '.etat'), { mode: 0o700 });
  chmodSync(join(t, 'vlei', '.etat'), 0o700);
  writeFileSync(join(t, '.env.local'), 'DUMMY=1\n');
  chmodSync(join(t, '.env.local'), 0o600);
  writeFileSync(join(t, 'README.md'), 'x\n');
  git('add', '.gitignore', 'vlei/.gitignore', 'README.md', 'examples/corridor-fx/renew-bindings.sh',
    ...BINDINGS.map(([p, c]) => `vlei/sorties/liaisons/${p}-${c}.json`));
  git('commit', '-q', '-m', 'base');
  // stubs
  const bin = join(t, '.stubs');
  mkdirSync(bin);
  writeFileSync(join(bin, 'osascript'), `#!/bin/bash\necho "$*" >> "${join(t, '.notified')}"\n`);
  writeFileSync(join(bin, 'node'), `#!/bin/bash\nif [ "$1" = "-e" ]; then exec "${process.execPath}" "$@"; fi\n`
    + `echo "$*" >> "${join(t, '.attester')}"\n`
    + `party=""; chain=""; while [ $# -gt 0 ]; do case "$1" in --party) party=$2; shift;; --chain) chain=$2; shift;; esac; shift; done\n`
    + `"${process.execPath}" -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));`
    + `j.statement.validUntil=String(Math.floor(Date.now()/1000)+30*86400);require("fs").writeFileSync(f,JSON.stringify(j)+"\\n")' `
    + `"vlei/sorties/liaisons/$party-$chain.json"\n`);
  chmodSync(join(bin, 'osascript'), 0o755); chmodSync(join(bin, 'node'), 0o755);
  return { t, git, bin, cleanup: () => rmSync(t, { recursive: true, force: true }) };
}

function run(d, args = [], env = {}) {
  return spawnSync('bash', [join(d.t, 'examples', 'corridor-fx', 'renew-bindings.sh'), ...args], {
    encoding: 'utf8',
    env: { PATH: `${d.bin}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: d.t, NODE: join(d.bin, 'node'), LOG: join(d.t, '.log'), ...env },
  });
}
const notified = (d) => existsSync(join(d.t, '.notified'));
const attesterCalled = (d) => existsSync(join(d.t, '.attester'));

test('--check on a sound setup reads the days left and refuses nothing', () => {
  const d = repo();
  try {
    const r = run(d, ['--check']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.split('\n').filter((l) => / days left$/.test(l)).length, 3);
    assert.ok(!notified(d));
  } finally { d.cleanup(); }
});

test('--check applies the key-file and state rules: a refusal exits 2, is logged and notified', () => {
  for (const fault of ['env-mode', 'state-mode', 'env-not-ignored', 'state-link']) {
    const d = repo();
    try {
      let env = {};
      if (fault === 'env-mode') chmodSync(join(d.t, '.env.local'), 0o644);
      if (fault === 'state-mode') chmodSync(join(d.t, 'vlei', '.etat'), 0o755);
      if (fault === 'env-not-ignored') {
        writeFileSync(join(d.t, 'keys.txt'), 'DUMMY=1\n'); chmodSync(join(d.t, 'keys.txt'), 0o600);
        env = { ENV_FILE: join(d.t, 'keys.txt') };
      }
      if (fault === 'state-link') {
        rmSync(join(d.t, 'vlei', '.etat'), { recursive: true });
        mkdirSync(join(d.t, 'elsewhere'), { mode: 0o700 });
        spawnSync('ln', ['-s', join(d.t, 'elsewhere'), join(d.t, 'vlei', '.etat')]);
      }
      const r = run(d, ['--check'], env);
      assert.equal(r.status, 2, `${fault}: ${r.stdout}${r.stderr}`);
      assert.match(readFileSync(join(d.t, '.log'), 'utf8'), /refused/, fault);
      assert.ok(notified(d), `${fault}: no notification`);
    } finally { d.cleanup(); }
  }
});

test('a key file outside the tree passes the ignore rule (it can never be committed here)', () => {
  const d = repo();
  const elsewhere = mkdtempSync(join(tmpdir(), 'renew-bindings-key-'));
  try {
    writeFileSync(join(elsewhere, 'keys'), 'DUMMY=1\n'); chmodSync(join(elsewhere, 'keys'), 0o600);
    const r = run(d, ['--check'], { ENV_FILE: join(elsewhere, 'keys') });
    assert.equal(r.status, 0, r.stderr);
  } finally { d.cleanup(); rmSync(elsewhere, { recursive: true, force: true }); }
});

test('anything else staged stops the keeper before it renews a binding', () => {
  const d = repo({ daysLeft: 2 });
  try {
    writeFileSync(join(d.t, 'README.md'), 'changed\n');
    d.git('add', 'README.md');
    const r = run(d);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.ok(!attesterCalled(d), 'the attester ran although the keeper had to stop');
    assert.ok(notified(d));
  } finally { d.cleanup(); }
});

test('--force renews the three bindings and commits exactly them', () => {
  const d = repo();
  try {
    const before = d.git('rev-parse', 'HEAD').stdout.trim();
    const r = run(d, ['--force']);
    assert.equal(r.status, 0, r.stdout + r.stderr + readFileSync(join(d.t, '.log'), 'utf8'));
    const after = d.git('rev-parse', 'HEAD').stdout.trim();
    assert.notEqual(after, before);
    const files = d.git('diff', '--name-only', before, after).stdout.trim().split('\n').sort();
    assert.deepEqual(files, BINDINGS.map(([p, c]) => `vlei/sorties/liaisons/${p}-${c}.json`).sort());
    assert.ok(!notified(d));
  } finally { d.cleanup(); }
});
