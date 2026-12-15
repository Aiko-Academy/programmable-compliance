// SPDX-License-Identifier: AGPL-3.0
// Witness of the key-argv rule of the surface gate: a command line that carries a private key or a mnemonic is
// readable by every user of the machine (the process list), so no tracked file may show one; keys go through
// scripts/with-key.mjs. Needles are built from fragments, so this file carries none of the strings it refuses.
// Run: node --test scripts/ci/surface-rules/key-argv.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import rule from './key-argv.mjs';

const f = (...p) => p.join('');
const FLAG = f('--private', '-key');
const ADDR = f('cast wallet ', 'addr');
const refused = (line, rel) => rule.line.some((r) => r.test(line, rel));

test('a private key or a mnemonic on a command line is refused in any tracked text', () => {
  for (const [line, rel] of [
    [`forge script scripts/Deploy.s.sol --rpc-url $RPC --broadcast ${FLAG} $KEY`, 'docs/README.md'],
    [`cast send "$W" 'add(address)' "$A" --rpc-url "$RPC" ${FLAG} "$KEY" -q`, 'scripts/x.sh'],
    [` *         Example: \`forge script x ${FLAG}s "$K1,$K2"\``, 'scripts/X.s.sol'],
    [`${ADDR}ess ${f('--mne', 'monic')} "$WORDS"`, 'examples/y.sh'],
  ]) assert.ok(refused(line, rel), line);
});

test('prose about keys, and the helper that keeps them off the command line, pass', () => {
  for (const [line, rel] of [
    ['Keys are read by name, never printed, never on a command line.', 'README.md'],
    ['node scripts/with-key.mjs --key-file ~/keys --key DEPLOYER_PRIVATE_KEY -- bash scripts/deploy.sh', 'RUNBOOK.md'],
    ['const k = process.env.DEPLOYER_PRIVATE_KEY;', 'examples/corridor-fx/reset.mjs'],
  ]) assert.ok(!refused(line, rel), line);
});

// Round 2 (reviews of 36c21e69): a keystore password on a command line exposes the key as much as the key itself; a
// key passed positionally to the command that derives its address escapes a flag rule.
test('a keystore password on a command line, or a key given positionally to derive an address, is refused', () => {
  for (const [line, rel] of [
    [`cast send "$T" "f()" --keystore ks.json ${f('--pass', 'word')} "$PW"`, 'scripts/x.sh'],
    [`forge script X --broadcast ${f('--pass', 'word')}=hunter2`, 'docs/x.md'],
    [`DEP="$(${ADDR}ess "$KEY")"`, 'scripts/y.sh'],
    [`${ADDR} 0xabc`, 'scripts/z.sh'],
  ]) assert.ok(refused(line, rel), line);
  for (const [line, rel] of [
    [`cast send "$T" "f()" ${f('--pass', 'word')}-file "$PWF"`, 'scripts/x.sh'],
    ['cast wallet address --keystore "$ETH_KEYSTORE"', 'scripts/y.sh'],
    ['echo "the signer is $(cast wallet address)"', 'scripts/z.sh'],
  ]) assert.ok(!refused(line, rel), line);
});

test('the gate refuses a tracked key flag through the rule folder', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'check-surface.mjs');
  const d = mkdtempSync(join(tmpdir(), 'key-argv-test-'));
  try {
    mkdirSync(join(d, 'scripts'));
    writeFileSync(join(d, 'scripts', 'x.sh'), `cast send "$T" "f()" ${FLAG} "$KEY"\n`);
    spawnSync('git', ['-C', d, 'init', '-q']); spawnSync('git', ['-C', d, 'add', '-A']);
    const r = spawnSync(process.execPath, [GATE], { cwd: d, encoding: 'utf8', env: { ...process.env, SURFACE_GITLEAKS: '0', SURFACE_BASELINE_REF: 'none' } });
    assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
    assert.match(`${r.stdout}${r.stderr}`, /^  REFUSED: scripts\/x\.sh:1 key-argv/m);
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, new RegExp(f('REF', 'US:')), 'the former token is still printed');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
