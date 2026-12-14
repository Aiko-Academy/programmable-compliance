// SPDX-License-Identifier: AGPL-3.0
// Witness of the real-lei rule of the surface gate: an LEI is a real institution's identifier when GLEIF knows it, and
// this public tree names no institution (owner decision Q1, 2026-12-11: nothing admitted, identifiers included). Any
// 20-character string whose ISO 17442 check digits are valid is refused, unless the tree records GLEIF's 404 for it
// (vlei/sorties/proof of absence, or scripts/ci/surface-rules/fictional-leis.json) or it is the absence check's own
// positive control. The refused values here are generated (valid check digits on a neutral base, never an identifier
// GLEIF issued), so this file names no institution.
// Run: node --test scripts/ci/surface-rules/real-lei.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import rule, { checkDigitsValid, allowed, allowedFrom } from './real-lei.mjs';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const f = (...p) => p.join('');
const refused = (line, rel = 'x.sol') => rule.line.some((r) => r.test(line, rel));

// LEI-shaped values with valid ISO 17442 check digits on neutral bases: what a real LEI looks like to the rule, without
// naming one. Each base has 18 characters; its two check digits are computed here.
function withCheckDigits(base18) {
  let r = 0;
  for (const ch of base18 + '00') for (const d of String(Number.parseInt(ch, 36))) r = (r * 10 + Number(d)) % 97;
  return base18 + String(98 - r).padStart(2, '0');
}
const UNPROVEN = ['5299000NOTANLEIAAA', '9695000NOTANLEIBBB', 'IO00NOTANLEICCCCCC', '213800NOTANLEIDDDD'].map(withCheckDigits);

test('the check digits follow ISO 17442 (ISO 7064 mod 97-10)', () => {
  for (const lei of UNPROVEN) assert.ok(checkDigitsValid(lei), lei);
  assert.ok(checkDigitsValid('DEMO00FIFRPAYER00119'));
  assert.ok(!checkDigitsValid('DEMO00FIFRPAYER00118'), 'one check digit off');
  assert.ok(!checkDigitsValid('ABCDEFGHIJKLMNOPQRST'));
});

test('an LEI the tree has not proved absent from GLEIF is refused wherever it sits: code, comment, JSON, a bytes20 literal', () => {
  for (const lei of UNPROVEN) {
    for (const line of [
      `    bytes20 internal constant LEI_A = bytes20("${lei}");`,
      ` *   cast send $ids 'registerIdentity(address,bytes20)' 0xA1... ${lei} --rpc-url $RPC`,
      `  "lei": "${lei}",`,
      `// the payer's LEI is ${lei}.`,
    ]) assert.ok(refused(line), `${lei}: ${line.slice(0, 40)}`);
  }
});

test('the demonstration LEIs whose GLEIF absence the tree records pass, and so does the positive control', () => {
  for (const lei of ['DEMO00FIFRPAYER00119', 'DEMO00FISG1BENEF0172', 'DEMO00QVITESTPC00183', 'DEMO00FISG2XXXXXXX81']) {
    assert.ok(!refused(`"lei": "${lei}"`), lei);
  }
  const proof = JSON.parse(readFileSync(join(RACINE, 'vlei', 'sorties', 'preuve-lei-absents-gleif.json'), 'utf8'));
  assert.ok(!refused(`control ${proof.positiveControl.lei}`), 'the positive control of the absence proof');
  assert.ok(allowed().size >= 5);
});

test('a demonstration-looking LEI without a recorded absence is refused: the prefix proves nothing', () => {
  // valid check digits, never checked against GLEIF by this tree
  const base = 'DEMO00NOTCHECKED00';
  let lei = null;
  for (let d = 2; d <= 98 && !lei; d++) { const c = base + String(d).padStart(2, '0'); if (checkDigitsValid(c)) lei = c; }
  assert.ok(lei);
  assert.ok(refused(`"lei": "${lei}"`));
});

test('hashes, addresses, AIDs and words of the same length pass', () => {
  for (const line of [
    'const tx = "0x9731d7b334612e71cf79d3bd37b5e94499cba818";',
    'root EE5Cp9A0qLhGiRnD8E1xwkudKZKMLzhyzwnHmp7Zgkpu',
    'TRANSACTIONTHRESHOLD',
    'SANCTIONSSCREENING20',
    'uint256 constant X = 12345678901234567890;',
  ]) assert.ok(!refused(line), line);
});

test('the positive control allowed is GLEIF\'s own LEI only, and an absence counts only with a 404', () => {
  const other = UNPROVEN[0];
  const s = allowedFrom({ positiveControl: { lei: other }, fictionalLeis: [{ lei: UNPROVEN[1], absentFromGleif: true, httpStatus: 200 }] },
    { leis: [{ lei: UNPROVEN[2], httpStatus: 200 }] });
  for (const x of UNPROVEN) assert.ok(!s.has(x), x);
  const g = JSON.parse(readFileSync(join(RACINE, 'vlei', 'sorties', 'preuve-lei-absents-gleif.json'), 'utf8')).positiveControl.lei;
  assert.ok(allowedFrom({ positiveControl: { lei: g } }, null).has(g));
});
