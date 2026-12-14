// SPDX-License-Identifier: AGPL-3.0
// Witness of the french rule of the surface gate: this public tree is delivered in English, and a French word in a
// comment, a JSON value or an identifier is residue that must not return. The refused fixtures are built from
// fragments so this file carries none of the strings it refuses. The dropped function words are locked as never
// refused here, so a regression that adds one back fails this file.
// Run: node --test scripts/ci/surface-rules/language.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import rule, * as language from './language.mjs';
import { normalize } from '../surface-rules.mjs';

const f = (...p) => p.join('');
const refused = (line, rel = 'x.sol') => rule.line.some((r) => r.test(line, rel));

// French fixtures built from fragments (no whole refused word in this source, even case-insensitively).
const ARR = f('arri', 'vee');
const LIQ = f('liqui', 'dite');

test('a French word is refused and its English equivalent passes', () => {
  assert.ok(refused(`the ${ARR} is late`), 'the French word is refused');
  assert.ok(!refused('the arrival is late'), 'the English equivalent passes');
  assert.ok(refused(`the ${LIQ} moved`), 'the French word is refused');
  assert.ok(!refused('the liquidity moved'), 'the English equivalent passes');
});

test('the rule is case-insensitive, so an uppercase French word is refused', () => {
  assert.ok(refused(`the ${ARR.toUpperCase()} is late`), 'the uppercase form is refused');
});

test('an accented French word is refused once normalized', () => {
  const accented = 'the arriv' + String.fromCharCode(0xe9) + 'e is late';
  assert.ok(!refused(accented), 'the raw accented form is not matched before normalization');
  assert.ok(rule.line.some((r) => r.test(normalize(accented), 'x.sol')), 'the normalized word is refused');
});

test('the dropped function words are never refused', () => {
  const dropped = ['le', 'la', 'les', 'des', 'un', 'et', 'est', 'pour', 'sur', 'pas', 'car', 'ce', 'ces',
    'nous', 'vous', 'il', 'elle', 'fait', 'ont', 'aux', 'au', 'du', 'se', 'sa', 'son', 'ses', 'en',
    'par', 'vers', 'sans', 'entre', 'comme', 'tout'];
  for (const w of dropped) assert.ok(!refused(w), `${w} must not be refused`);
});

test('the dropped words stay refused-free in their legitimate English sense', () => {
  assert.ok(!refused('the son and daughter left'), 'son is English');
  assert.ok(!refused('en route to the node'), 'en is English');
  assert.ok(!refused('a sans-serif font'), 'sans is English (the CSS keyword)');
  assert.ok(!refused('a transfer from FR to AU'), 'au is English (the country code)');
});

test('the rule skips the internal service paths and still refuses the exposure surface', () => {
  const accueil = f('Acc', 'ueil');
  const internal = [
    'server/src/config.ts',
    f('app/src/pages/', accueil, '.tsx'),
    'vlei/tools/lei.py',
    'zk/sanctions/tree.go',
  ];
  for (const rel of internal) {
    assert.ok(!refused(`the ${ARR} is late`, rel), `${rel} must not be refused`);
  }
  assert.ok(refused(`the ${ARR} is late`, 'docs/README.md'), 'the exposure surface is refused');
});

// Deferred names (owner ruling, 2026-12-14): the exact names of the deferred internal service (vlei/, zk/) and of the
// Unit B deployable renames pass; the same words in prose stay refused; a line that holds both stays refused.
const SORT = f('sor', 'ties'), PAY = f('pay', 'eur'), BEN = f('benefi', 'ciaire'), VERIF = f('verifica', 'teur');
const PRE = f('pre', 'uve'), RAC = f('rac', 'ine'), ATE = f('atel', 'ier'), DUR = f('dur', 'cie');

test('a deferred exact name passes, the same word in prose is refused', () => {
  const deferred = [
    `const DIR = 'vlei/${SORT}/liaisons';`,
    `join(ROOT, 'vlei', '${SORT}', 'liaisons')`,
    `the proof of absence, vlei/${SORT}/${PRE}-lei-absents-gleif.json`,
    `join(VLEI, 'config-${VERIF}.json')`,
    `party: 'fi-fr-${PAY}', 'fi-sg1-${BEN}'`,
    `vm.parseJsonBytes32(rp, ".${RAC}"); const w = JSON.parse(x).${PRE};`,
    `require(msg.sender == owner, "${ATE}: not owner"); return "${ATE}";`,
    `string internal constant POSE_${DUR.toUpperCase()} = "x";`,
  ];
  for (const l of deferred) assert.ok(!refused(normalize(l)), `a deferred name is refused: ${l}`);
  const prose = [`the ${SORT} of the run`, `the ${PAY} sends`, `the ${BEN} receives`, `the ${VERIF} answers`,
    `the ${PRE} is valid`, `it ends with the ${RAC}.`, `the ${ATE} owns it`, `the policy is ${DUR}`];
  for (const l of prose) assert.ok(refused(l), `a French word in prose passes: ${l}`);
  assert.ok(refused(`party: 'fi-fr-${PAY}', and the ${PAY} sends`), 'a deferred name does not shield the prose beside it');
});

test('every deferred entry still names a tracked line of the exposure surface, so an entry whose rename landed comes off', () => {
  assert.ok(Array.isArray(language.DEFERRED) && language.DEFERRED.length > 0, 'language.mjs exports its deferred list');
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: 'utf8' }).trim();
  const lines = [];
  for (const rel of execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).split('\n')) {
    if (!rel || /^(?:server|app|vlei|zk|lib)\//.test(rel)) continue;
    let b;
    try { b = readFileSync(join(root, rel)); } catch { continue; }
    if (!b.includes(0)) lines.push(...normalize(b.toString('utf8')).split('\n'));
  }
  for (const re of language.DEFERRED) {
    const probe = new RegExp(re.source, re.flags.replace('g', ''));
    assert.ok(lines.some((l) => probe.test(l)), `stale deferred entry, no tracked line holds it: ${re.source}`);
  }
});
