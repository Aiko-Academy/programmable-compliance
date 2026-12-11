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
    ['node scripts/with-key.mjs --env-file ~/keys --key DEPLOYER_PRIVATE_KEY -- bash scripts/deploy.sh', 'RUNBOOK.md'],
    ['const k = process.env.DEPLOYER_PRIVATE_KEY;', 'examples/corridor-fx/reset.mjs'],
  ]) assert.ok(!refused(line, rel), line);
});
