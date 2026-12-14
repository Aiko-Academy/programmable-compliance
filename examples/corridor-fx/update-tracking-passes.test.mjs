// SPDX-License-Identifier: AGPL-3.0
// node --test examples/corridor-fx/update-tracking-passes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construire, options, SUIVI_DEFAUT } from './update-tracking-passes.mjs';

const H = '0x' + 'b'.repeat(64);
const suivi = () => ({ demonstration_passes: {
  note: 'n',
  modele: { outcome: 'refused', reason: 'r0', note: 'n0', legs: [{ chainId: 11155111, phase: 'expect_revert', tx: '0x' + 'a'.repeat(64), what: 'w0', expected_revert: { error: 'E0', contains: 'c0' } }] },
  not_played: ['a proof past its freshness window (stale root)', 'autre'],
} });
const resultat = () => ({ no_funds_moved: true, legs: [{ leg: 'send-refuse', status: 'reverted', tx: H }] });
const o = () => ({ nom: 'nouvelle', modele: 'modele', reason: 'r', note: 'n', error: 'PolicyRunRejected', selector: 'transferFrom', policy: 'p', contains: 'stale' });

test('construit l\'entree avec le hash du resultat et retire la ligne de not_played', () => {
  const r = construire(suivi(), resultat(), { ...o(), retirerNonJoue: 'stale root' });
  assert.equal(r.suivi.demonstration_passes.nouvelle.legs[0].tx, H);
  assert.deepEqual(r.suivi.demonstration_passes.nouvelle.legs[0].expected_revert, { error: 'PolicyRunRejected', selector: 'transferFrom', policy: 'p', contains: 'stale' });
  assert.deepEqual(r.suivi.demonstration_passes.not_played, ['autre']);
  assert.equal(r.suivi.demonstration_passes.modele.reason, 'r0', 'le modele n\'est pas touche');
});
test('refuse d\'ecraser une cle', () => assert.throws(() => construire(suivi(), resultat(), { ...o(), nom: 'modele' }), /existe deja/));
test('refuse un resultat qui a deplace des fonds', () => {
  const r = resultat(); r.no_funds_moved = false;
  assert.throws(() => construire(suivi(), r, o()), /aucun_fonds_deplace/);
});
test('refuse une jambe not reverted ou un hash invalide', () => {
  let r = resultat(); r.legs[0].status = 'confirmee';
  assert.throws(() => construire(suivi(), r, o()), /not reverted/);
  r = resultat(); r.legs[0].tx = '0x12';
  assert.throws(() => construire(suivi(), r, o()), /hash invalide/);
});
test('refuse un modele inconnu, un champ manquant, une ligne not_played introuvable', () => {
  assert.throws(() => construire(suivi(), resultat(), { ...o(), modele: 'zz' }), /inconnu/);
  assert.throws(() => construire(suivi(), resultat(), { ...o(), contains: '' }), /--contains manquant/);
  assert.throws(() => construire(suivi(), resultat(), { ...o(), retirerNonJoue: 'introuvable' }), /ne correspond a aucune ligne/);
});

test('the default tracker is the public one of this repository, never a path above it', () => {
  const racine = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  assert.equal(SUIVI_DEFAUT, join(racine, 'deployments', 'fx-corridor.json'));
  assert.ok(existsSync(SUIVI_DEFAUT), 'deployments/fx-corridor.json is tracked at the root');
});

test('the documented flags reach the keys the code reads, and an unknown flag is refused', () => {
  const o = options(['r.json', '--name', 'n', '--model', 'm', '--remove-unplayed', 'x', '--tracking', 't.json', '--execute']);
  assert.equal(o.fichier, 'r.json');
  assert.equal(o.nom, 'n');
  assert.equal(o.modele, 'm');
  assert.equal(o.retirerNonJoue, 'x');
  assert.equal(o.suivi, 't.json');
  assert.equal(o.execute, true);
  assert.throws(() => options(['r.json', '--trackng', 't.json']), /--trackng/);
  assert.throws(() => options(['r.json', '--suivi', 't.json']), /--suivi/);
  assert.throws(() => options(['r.json', '--constructor', 'x']), /--constructor/);
  assert.throws(() => options(['r.json', '--__proto__', 'x']), /--__proto__/);
  assert.equal(options(['r.json', '--what', 'w']).what, 'w');
});
