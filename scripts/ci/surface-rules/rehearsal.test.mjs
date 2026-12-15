// SPDX-License-Identifier: AGPL-3.0
// The rehearsal rule refuses what only ran on a local chain or a fork (stage 1 of the owner's decision of 2026-12-11:
// only transactions a reader can find on a public chain stay), and lets tests, fixtures and history through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import rule from './rehearsal.mjs';

const f = (...p) => p.join('');
const EX = f('Example', 'Token'); const MV = f('Mock', 'V3');

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'check-surface.mjs');
const pathHit = (rel) => rule.path.some((r) => r.test(rel, basename(rel)));
const lineHit = (line, rel) => rule.line.some((r) => r.test(line, rel));

test('rehearsal material is refused by path', () => {
  for (const rel of ['examples/transfer/run.sh', 'examples/repo/run.mjs', 'examples/corridor-fx/run.sh', 'examples/corridor-fx/run.mjs',
    'zk/sanctions/fixtures-wrapper-live.sh', 'zk/sanctions/fixtures/live-wrapper-source-from.json', `contracts/mocks/${EX}.sol`,
    `abi/${EX}.json`, `scripts/Deploy${EX}.s.sol`, `test-layerzero/${MV}Dex.sol`, f('zk/vlei-', 'rec', 'her', 'che/a.go'),
    f('scripts/simulate-repo-c-', 'on-forks.sh')]) assert.ok(pathHit(rel), rel);
  for (const rel of ['examples/corridor-fx/live-pass.mjs', 'zk/sanctions/fixtures.sh', 'zk/sanctions/fixtures/root.json',
    'contracts/mocks/RepresentedStablecoin.sol', 'scripts/DeployRepoAssets.s.sol']) assert.ok(!pathHit(rel), rel);
});

test('a shell line that starts a local chain is refused, prose about it is not', () => {
  assert.ok(lineHit('anvil --port "$PORT" --silent &', 'scripts/x.sh'));
  assert.ok(lineHit('  anvil --chain-id 1 &', 'scripts/x.sh'));
  assert.ok(!lineHit('# the anvil example is gone', 'scripts/x.sh'));
  assert.ok(!lineHit('anvil --port 1', 'README.md'));
});

test('the local chain id is refused outside tests, fixtures and lock files', () => {
  assert.ok(lineHit('const CHAIN = 31337;', 'sdk/src/x.ts'));
  for (const rel of ['test/A.t.sol', 'sdk/x.test.mjs', 'zk/sanctions/fixtures.sh', 'zk/sanctions/fixtures/a.json', 'vlei/requirements.lock'])
    assert.ok(!lineHit('chain 31337', rel), rel);
});

test('the rehearsal names are refused except in the changelog history', () => {
  assert.ok(lineHit(`deploy ${EX}`, 'README.md'));
  assert.ok(lineHit(`new ${MV}Router()`, 'scripts/a.mjs'));
  assert.ok(!lineHit(`- Scripts Deploy${EX}; examples/transfer`, 'CHANGELOG.md'));
});

test('the gate refuses a tracked anvil example through the rule folder', () => {
  const d = mkdtempSync(join(tmpdir(), 'rehearsal-test-'));
  try {
    const w = (rel, c) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), c); };
    w('examples/transfer/run.sh', 'echo x\n');
    spawnSync('git', ['-C', d, 'init', '-q']); spawnSync('git', ['-C', d, 'add', '-A']);
    const r = spawnSync(process.execPath, [GATE], { cwd: d, encoding: 'utf8', env: { ...process.env, SURFACE_GITLEAKS: '0', SURFACE_BASELINE_REF: 'none' } });
    assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
    assert.match(`${r.stdout}${r.stderr}`, /^  REFUSED: examples\/transfer\/run\.sh path \(rehearsal\)/m);
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, new RegExp(f('REF', 'US:')), 'the former token is still printed');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
