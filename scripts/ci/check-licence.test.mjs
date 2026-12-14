// SPDX-License-Identifier: AGPL-3.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { licenceNeeded, isChecked, isSource, spdxOf } from './check-licence.mjs';

test('a Solidity file needs AGPL, a generated zk verifier needs GPL', () => {
  assert.equal(licenceNeeded('scripts/Deploy.s.sol'), 'AGPL-3.0');
  assert.equal(licenceNeeded('contracts/verifiers-zk/HolderKycGroth16Verifier.sol'), 'GPL-3.0');
  assert.equal(licenceNeeded('zk/sanctions/ceremony-output/verifier.sol'), 'GPL-3.0');
});

test('a generated verifier under another ceremony path is also GPL', () => {
  assert.equal(licenceNeeded('zk/kyc/ceremony-output/verifier.sol'), 'GPL-3.0');
});

test('the gate judges Solidity files and shipped test files, not app or config sources', () => {
  assert.equal(isChecked('scripts/Deploy.s.sol'), true);
  assert.equal(isChecked('scripts/ci/served-routes.test.mjs'), true);
  assert.equal(isChecked('server/src/garde-ecriture.test.ts'), true);
  assert.equal(isChecked('vlei/tests/test_presentation.py'), true);
  assert.equal(isChecked('scripts/with-key.mjs'), false);
  assert.equal(isChecked('app/src/prefix.ts'), false);
  assert.equal(isChecked('app/vite.config.ts'), false);
  assert.equal(isChecked('docs/carte/run.js'), false);
});

test('isSource covers every shipped source file, including non-test scripts, and nothing else', () => {
  assert.equal(isSource('scripts/with-key.mjs'), true);
  assert.equal(isSource('test-layerzero/run-step.mjs'), true);
  assert.equal(isSource('app/src/prefix.ts'), true);
  assert.equal(isSource('docs/carte/run.js'), true);
  assert.equal(isSource('vlei/tests/test_presentation.py'), true);
  assert.equal(isSource('MANIFEST.json'), false);
  assert.equal(isSource('README.md'), false);
});

test('spdxOf reads the licence, and returns null when none is declared', () => {
  assert.equal(spdxOf('// SPDX-License-Identifier: AGPL-3.0\npragma solidity ^0.8.28;'), 'AGPL-3.0');
  assert.equal(spdxOf('// SPDX-License-Identifier: MIT\ncontract A {}'), 'MIT');
  assert.equal(spdxOf('# SPDX-License-Identifier: GPL-3.0\nimport x'), 'GPL-3.0');
  assert.equal(spdxOf('pragma solidity ^0.8.28;\ncontract A {}'), null);
  assert.equal(spdxOf(''), null);
});
