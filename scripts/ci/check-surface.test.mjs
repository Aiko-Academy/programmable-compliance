// SPDX-License-Identifier: AGPL-3.0
// Two-sided test of the surface gate (check-surface.mjs). Every planted violation must be refused by path or position,
// line and rule, without the matched text ever reaching the output; every legitimate case must pass. Needles are built
// from fragments at run time, so this file carries none of the strings the gate refuses. A refusal line is matched by
// its whole token at the start of the line, `  REFUSED: `, and the former token must no longer be printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), 'check-surface.mjs');
const f = (...p) => p.join('');
const DASH = String.fromCharCode(0x2014);
const PUBLIC = ['-c', 'user.name=Aiko Academy', '-c', 'user.email=dev@aiko-academy.eu'];
const HAS_GITLEAKS = !spawnSync('gitleaks', ['version']).error;
// The token the gate printed before REFUSED, built from fragments: no refusal line may still carry it (the colon right
// after its last letter keeps REFUSED: from matching).
const OLD_TOKEN = new RegExp(f('REF', 'US:'));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...PUBLIC, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function write(d, rel, content) { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), content); }

/** A scratch repository holding `files` ({ rel: string | Buffer }), all staged; `links` ({ rel: target }) staged too. */
function repo(files, { links = {}, baseline = null, binaries = null, commitFirst = null } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'surface-test-'));
  git(d, 'init', '-q');
  if (commitFirst) {
    for (const [rel, c] of Object.entries(commitFirst)) write(d, rel, c);
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'base'); git(d, 'branch', '-q', 'base-ref');
  }
  for (const [rel, c] of Object.entries(files)) write(d, rel, c);
  for (const [rel, target] of Object.entries(links)) { mkdirSync(dirname(join(d, rel)), { recursive: true }); symlinkSync(target, join(d, rel)); }
  if (baseline) write(d, 'scripts/ci/surface-baseline.json', JSON.stringify(baseline, null, 2));
  if (binaries) write(d, 'scripts/ci/surface-binaries.json', JSON.stringify(binaries, null, 2));
  git(d, 'add', '-A');
  return d;
}

function run(d, env = {}, { cwd = d, args = [] } = {}) {
  const r = spawnSync(process.execPath, [GATE, ...args], { cwd, encoding: 'utf8', env: { ...process.env, SURFACE_GITLEAKS: '0', SURFACE_BASELINE_REF: 'none', ...env } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
function expectRefused(r, line, never = []) {
  assert.equal(r.status, 1, `expected a refusal, got exit ${r.status}:\n${r.out}`);
  assert.match(r.out, line, `the refusal does not name ${line}:\n${r.out}`);
  assert.doesNotMatch(r.out, OLD_TOKEN, `the output still carries the former token:\n${r.out}`);
  for (const s of never) assert.ok(!r.out.includes(s), 'the output carries the matched text');
}
function refused(files, opts, expect) {
  const d = repo(files, opts);
  try { expectRefused(run(d, opts?.env), expect.line, expect.never); } finally { rmSync(d, { recursive: true, force: true }); }
}
function passes(files, opts) {
  const d = repo(files, opts);
  try { const r = run(d, opts?.env); assert.equal(r.status, 0, `expected exit 0, got ${r.status}:\n${r.out}`); } finally { rmSync(d, { recursive: true, force: true }); }
}

test('a clean tree passes', () => passes({ 'README.md': '# toolkit\n', 'server/x.ts': 'export const a = 1;\n' }));

test('an em dash in server code is refused by line', () =>
  refused({ 'server/x.ts': `// a ${DASH} b\n` }, {}, { line: /^  REFUSED: server\/x\.ts:1 em-dash/m }));

test('a tool trace is refused', () =>
  refused({ 'app/y.md': `ok\n${f('Co-', 'Authored-', 'By')}: x\n` }, {}, { line: /^  REFUSED: app\/y\.md:2 tool-trace/m }));

test('the owner name, built from fragments, is refused without being printed', () => {
  const name = f('Kh', 'ai ', 'Ph', 'am');
  refused({ 'zk/x.json': `{"by": "${name}"}\n` }, {}, { line: /^  REFUSED: zk\/x\.json:1 identity/m, never: [name] });
});

test('a name hidden by diacritics or a zero-width character is refused', () => {
  refused({ 'docs/a.md': `by ${f('Ph', 'ạm')}\n` }, {}, { line: /^  REFUSED: docs\/a\.md:1 identity/m });
  refused({ 'docs/b.md': `the ${f('G', '​', 'L1')} map\n` }, {}, { line: /^  REFUSED: docs\/b\.md:1 brand/m });
});

test('the brand inside an identifier is refused', () =>
  refused({ 'server/z.ts': `const a${f('G', 'l1')}b = 1;\n` }, {}, { line: /^  REFUSED: server\/z\.ts:1 brand/m }));

test('a partner name in lower case is refused', () =>
  refused({ 'docs/n.md': `the ${f('man', 'dala')} node\n` }, {}, { line: /^  REFUSED: docs\/n\.md:1 partner/m }));

test('a short partner acronym as a whole word is refused in any case, not inside another word', () => {
  refused({ 'docs/p.md': `views of ${f('I', 'BM')}\n` }, {}, { line: /^  REFUSED: docs\/p\.md:1 partner/m });
  refused({ 'docs/p2.md': `import x from '@${f('i', 'bm')}/x'\n` }, {}, { line: /^  REFUSED: docs\/p2\.md:1 partner/m });
  passes({ 'docs/q.md': 'the MASK and the BISECT and LIBMX\n' });
});

test('the internal company name is refused', () =>
  refused({ 'server/c.ts': `// ${f('aiko', '-kap', 'ital')} note\n` }, {}, { line: /^  REFUSED: server\/c\.ts:1 identity/m }));

test('a fleet term is refused', () =>
  refused({ 'scripts/s.sh': `ssh ${f('azure', 'user')}@host\n` }, {}, { line: /^  REFUSED: scripts\/s\.sh:1 fleet/m }));

test('a tailnet address is refused', () =>
  refused({ 'scripts/t.sh': `RPC=http://${f('100.', '101.')}2.3:8545\n` }, {}, { line: /^  REFUSED: scripts\/t\.sh:1 fleet/m }));

test('a private-key style assignment is refused, quoted JSON key and camelCase included', () => {
  const v = '0x' + 'ab'.repeat(32);
  refused({ 'examples/k.env.example': `${f('PRIVATE', '_KEY')}=${v}\n` }, {}, { line: /^  REFUSED: examples\/k\.env\.example:1 secret/m, never: [v] });
  refused({ 'examples/k.json': `{"${f('private', 'Key')}": "${v}"}\n` }, {}, { line: /^  REFUSED: examples\/k\.json:1 secret/m, never: [v] });
  refused({ 'docs/k.pem.txt': `${f('-----BEGIN ENCRYPTED PRIVATE ', 'KEY-----')}\n` }, {}, { line: /^  REFUSED: docs\/k\.pem\.txt:1 secret/m });
});

// The vLEI state folder's name is built from pieces, so neither a fragment nor the expected line carries it whole.
test('a tracked vLEI state file is refused by path', () => {
  const rel = f('vlei/.', 'e', 'tat/k');
  refused({ [rel]: 'x\n' }, {}, { line: new RegExp(`^  REFUSED: ${esc(rel)} path`, 'm') });
});

test('env-like and key-like file names are refused; example env files pass', () => {
  for (const rel of [f('server/.', 'env'), f('.', 'envrc'), f('sgd/csd.', 'env'), f('server/.', 'env-local'), f('keys/id_', 'ed25519'),
    f('besu/node', 'key'), f('ks/UTC--2024-01-01T00-00-00.0Z--', 'ab'.repeat(20)), f('.', 'npmrc'), f('.', 'netrc'), f('w/a.', 'keystore')]) {
    refused({ [rel]: 'x\n' }, {}, { line: new RegExp(`^  REFUSED: ${esc(rel)} path`, 'm') });
  }
  passes({ [f('server/.', 'env.example')]: 'A=\n' });
});

test('a tracked path carrying a refused name is refused without printing the path', () => {
  const rel = f('server/src/', 'g', 'l1', '-bridge.ts');
  refused({ [rel]: 'export const a = 1;\n' }, {}, { line: /^  REFUSED: tracked path #\d+ path-brand/m, never: [rel] });
});

test('a tracked symbolic link is refused', () =>
  refused({ 'README.md': '# x\n' }, { links: { 'docs/l': '../README.md' } }, { line: /^  REFUSED: docs\/l symlink/m }));

test('a binary outside the allowlist is refused', () =>
  refused({ 'docs/i.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]) }, {}, { line: /^  REFUSED: docs\/i\.png binary/m }));

test('a binary on the allowlist with its fingerprint passes; a changed one is refused', () => {
  const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  passes({ 'docs/i.png': buf }, { binaries: { 'docs/i.png': { sha256, licence: 'AGPL-3.0' } } });
  refused({ 'docs/i.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 9]) },
    { binaries: { 'docs/i.png': { sha256, licence: 'AGPL-3.0' } } }, { line: /^  REFUSED: docs\/i\.png binary/m });
});

test('a lock file passes on a brand-like token inside a hash', () =>
  passes({ 'zk/go.sum': `example.org/m v1.0.0 h1:Ab${f('4G', 'L1')}E5xyz=\n` }));

test('the staged content is read, not the working copy', () => {
  const d = repo({ 'docs/n.md': `the ${f('man', 'dala')} node\n` });
  try {
    git(d, 'commit', '-q', '-m', 'c');
    writeFileSync(join(d, 'docs/n.md'), 'clean on disk only\n');
    expectRefused(run(d), /^  REFUSED: docs\/n\.md:1 partner/m);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a committed file deleted from the working tree is still read', () => {
  const d = repo({ 'docs/n.md': `the ${f('man', 'dala')} node\n` });
  try {
    git(d, 'commit', '-q', '-m', 'c');
    unlinkSync(join(d, 'docs/n.md'));
    expectRefused(run(d), /^  REFUSED: docs\/n\.md:1 partner/m);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('every commit of the pushed range is read: a name added then removed is refused', () => {
  const d = repo({ 'README.md': '# x\n' });
  try {
    git(d, 'commit', '-q', '-m', 'base'); const base = git(d, 'rev-parse', 'HEAD');
    write(d, 'docs/n.md', `the ${f('man', 'dala')} node\n`); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'add');
    write(d, 'docs/n.md', 'clean\n'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'fix');
    const tip = git(d, 'rev-parse', 'HEAD');
    expectRefused(run(d, { SURFACE_RANGE: `${base}..${tip}`, SURFACE_TREE: tip }), /^  REFUSED: commit [0-9a-f]{7,} docs\/n\.md:1 partner/m);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a commit of the range with another identity or a refused name in its message is refused', () => {
  const d = repo({ 'README.md': '# x\n' });
  try {
    git(d, 'commit', '-q', '-m', 'base'); const base = git(d, 'rev-parse', 'HEAD');
    write(d, 'a.md', 'a\n'); git(d, 'add', '-A');
    spawnSync('git', ['-C', d, '-c', 'user.name=Someone', '-c', 'user.email=s@example.org', 'commit', '-q', '-m', 'x'], { encoding: 'utf8' });
    write(d, 'b.md', 'b\n'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', `fix the ${f('man', 'dala')} wording`);
    const tip = git(d, 'rev-parse', 'HEAD');
    const r = run(d, { SURFACE_RANGE: `${base}..${tip}`, SURFACE_TREE: tip });
    expectRefused(r, /^  REFUSED: commit [0-9a-f]{7,} identity-author/m);
    expectRefused(r, /^  REFUSED: commit [0-9a-f]{7,} message partner/m, [f('man', 'dala')]);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('the baseline tolerates a measured old violation, refuses one more', () => {
  const old = `the ${f('man', 'dala')} node\n`;
  const baseline = [{ path: 'docs/old.md', rule: 'partner', count: 1 }];
  passes({ 'docs/old.md': old }, { baseline });
  refused({ 'docs/old.md': old + old }, { baseline }, { line: /^  REFUSED: docs\/old\.md:2 partner/m });
});

test('a baseline entry may shrink but never grow against the reference', () => {
  const old = `the ${f('man', 'dala')} node\n`;
  const ref = { 'docs/old.md': old, 'scripts/ci/surface-baseline.json': JSON.stringify([{ path: 'docs/old.md', rule: 'partner', count: 1 }]) };
  const grown = [{ path: 'docs/old.md', rule: 'partner', count: 1 }, { path: 'docs/new.md', rule: 'partner', count: 1 }];
  refused({ 'docs/new.md': old }, { commitFirst: ref, baseline: grown, env: { SURFACE_BASELINE_REF: 'base-ref' } },
    { line: /^  REFUSED: scripts\/ci\/surface-baseline\.json baseline-grew/m });
});

test('a reference without a baseline file counts as an empty baseline', () => {
  const old = `the ${f('man', 'dala')} node\n`;
  refused({ 'docs/old.md': old }, { commitFirst: { 'README.md': '# x\n' }, baseline: [{ path: 'docs/old.md', rule: 'partner', count: 1 }], env: { SURFACE_BASELINE_REF: 'base-ref' } },
    { line: /^  REFUSED: scripts\/ci\/surface-baseline\.json baseline-grew/m });
});

test('a baseline entry that no longer matches reality must be removed', () =>
  refused({ 'docs/old.md': 'clean now\n' }, { baseline: [{ path: 'docs/old.md', rule: 'partner', count: 1 }] },
    { line: /^  REFUSED: scripts\/ci\/surface-baseline\.json baseline-stale/m }));

test('gitleaks missing without the explicit opt-out is a refusal, not a silent pass', () => {
  const d = repo({ 'README.md': '# x\n' });
  try {
    const r = spawnSync(process.execPath, [GATE], { cwd: d, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, SURFACE_BASELINE_REF: 'none' } });
    assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
    assert.match(`${r.stdout}${r.stderr}`, /^  REFUSED: gitleaks-absent/m);
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, OLD_TOKEN);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('gitleaks catches a secret the line rules miss', { skip: HAS_GITLEAKS ? false : 'gitleaks is not installed on this machine' }, () => {
  const key = f('AKIA', 'IOSFODNN7', 'EXAMPLX');
  const d = repo({ 'docs/aws.md': `aws_access_key_id = ${key}\n` });
  try { expectRefused(run(d, { SURFACE_GITLEAKS: '1' }), /^  REFUSED: docs\/aws\.md:1 secret \(gitleaks/m, [key]); } finally { rmSync(d, { recursive: true, force: true }); }
});

test('run from a subfolder, the gate still reads the whole tree', () => {
  const d = repo({ 'docs/n.md': `the ${f('man', 'dala')} node\n`, 'server/x.ts': 'export const a = 1;\n' });
  try { expectRefused(run(d, {}, { cwd: join(d, 'server') }), /^  REFUSED: docs\/n\.md:1 partner/m); } finally { rmSync(d, { recursive: true, force: true }); }
});
