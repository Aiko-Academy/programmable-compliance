// SPDX-License-Identifier: AGPL-3.0
// Temoins du plan de reset (node --test). Sans reseau ni cle reelle : une cle jetable et des etats fabriques.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { planifier, verifierCle, ETH_MIN_BENEFICIAIRE, ETH_MIN_PAYEUR, SEUIL_DERIVE_BPS } from './reset-plan.mjs';
import { listeRpc } from './txutil.mjs';

const E18 = 10n ** 18n;
const base = {
  montant: 50n * E18, payerEur: 0n, payerWEur: 50n * E18, payerEth: ETH_MIN_PAYEUR, reserveEur: 50n * E18, benefWSgd: 0n, benefEth: 0n,
  composerUsdx: 0n, composerWEur: 0n, deployeurEth: 10n ** 18n, cleBeneficiaire: null, clePayeur: null,
  derives: { direct: -1, eurUsd: 0.5, usdSgd: -0.5 },
};
const etape = (p, id) => p.etapes.find((x) => x.id === id);

test('etat propre : rien a faire, aucun avertissement', () => {
  const p = planifier(base);
  assert.ok(p.etapes.every((x) => x.geste === 'rien'));
  assert.deepEqual(p.avertissements, []);
});

test('reserve a court : mint de la difference exacte', () => {
  const p = planifier({ ...base, reserveEur: 20n * E18 });
  assert.equal(etape(p, 'reserve-eurx').quantite, 30n * E18);
});

test('payeur a zero partout : mint du montant PUIS emballage, dans cet ordre', () => {
  const p = planifier({ ...base, payerEur: 0n, payerWEur: 0n, clePayeur: 'x' });
  assert.equal(etape(p, 'payeur-eurx').quantite, 50n * E18);
  assert.equal(etape(p, 'payeur-emballage').geste, 'approve+depositFor');
  assert.equal(etape(p, 'payeur-emballage').quantite, 50n * E18);
  const ids = p.etapes.map((x) => x.id);
  assert.ok(ids.indexOf('payeur-eurx') < ids.indexOf('payeur-emballage'));
});

test('le wEURX deja detenu COMPTE : pas de double comptage (le defaut vu le 17/10 : 50 wEURX et 0 EURX donnaient mint 50 PLUS unwrap 50)', () => {
  const p = planifier({ ...base, payerEur: 0n, payerWEur: 50n * E18, clePayeur: 'x' });
  assert.equal(etape(p, 'payeur-eurx').geste, 'rien', 'rien a frapper : le payeur a deja son montant en wEURX');
  assert.equal(etape(p, 'payeur-emballage').geste, 'rien');
  const p2 = planifier({ ...base, payerEur: 20n * E18, payerWEur: 10n * E18, clePayeur: 'x' });
  assert.equal(etape(p2, 'payeur-eurx').quantite, 20n * E18, 'on frappe seulement le manque : 50 - 20 - 10');
  assert.equal(etape(p2, 'payeur-emballage').quantite, 40n * E18, 'on emballe ce qui n\'est pas encore en wEURX : 50 - 10');
});

test('emballage sans cle du payeur, ou sans gaz : impossible et DIT', () => {
  const sansCle = planifier({ ...base, payerEur: 50n * E18, payerWEur: 0n, clePayeur: null });
  assert.equal(etape(sansCle, 'payeur-emballage').geste, 'impossible');
  assert.match(sansCle.avertissements.join('\n'), /BANK_FR_PRIVATE_KEY/);
  const sansGaz = planifier({ ...base, payerEur: 50n * E18, payerWEur: 0n, clePayeur: 'x', payerEth: 0n });
  assert.equal(etape(sansGaz, 'payeur-emballage').geste, 'impossible');
  assert.match(sansGaz.avertissements.join('\n'), /ETH Sepolia/);
});

test('beneficiaire avec wSGDX sans cle : impossible, dit, jamais silencieux', () => {
  const p = planifier({ ...base, benefWSgd: 73n * E18 });
  assert.equal(etape(p, 'beneficiaire-wsgdx').geste, 'impossible');
  assert.match(p.avertissements.join('\n'), /DELTA/);
});

test('beneficiaire avec cle mais sans gaz : dotation PUIS withdrawTo, dans cet ordre', () => {
  const p = planifier({ ...base, benefWSgd: 73n * E18, cleBeneficiaire: 'x', benefEth: ETH_MIN_BENEFICIAIRE - 1n });
  const ids = p.etapes.map((x) => x.id);
  assert.ok(ids.indexOf('beneficiaire-gaz') >= 0 && ids.indexOf('beneficiaire-gaz') < ids.indexOf('beneficiaire-wsgdx'));
});

test('beneficiaire avec cle et gaz : withdrawTo seul', () => {
  const p = planifier({ ...base, benefWSgd: 73n * E18, cleBeneficiaire: 'x', benefEth: ETH_MIN_BENEFICIAIRE });
  assert.equal(etape(p, 'beneficiaire-gaz'), undefined);
  assert.equal(etape(p, 'beneficiaire-wsgdx').geste, 'withdrawTo');
});

test('deployeur sans ETH : pas de dotation promise, avertissement', () => {
  const p = planifier({ ...base, benefWSgd: 1n, cleBeneficiaire: 'x', deployeurEth: 0n });
  assert.equal(etape(p, 'beneficiaire-gaz'), undefined);
  assert.match(p.avertissements.join('\n'), /pas assez d'ETH/);
});

test('USDX au composeur et wEURX en transit sont signales', () => {
  const p = planifier({ ...base, composerUsdx: 5n, composerWEur: 100n * E18 });
  assert.match(p.avertissements.join('\n'), /USDX/);
  assert.match(p.avertissements.join('\n'), /en transit/);
});

test('derive des trois pools : au seuil rien, au-dela le bon calibrateur est nomme', () => {
  const ok = planifier({ ...base, derives: { direct: SEUIL_DERIVE_BPS, eurUsd: -SEUIL_DERIVE_BPS, usdSgd: 0 } });
  assert.deepEqual(ok.avertissements, []);
  const ko = planifier({ ...base, derives: { direct: 40, eurUsd: -60, usdSgd: null } });
  const a = ko.avertissements.join('\n');
  assert.match(a, /direct EURX\/SGDX.*calibrate\.mjs/);
  assert.match(a, /pivot EURX\/USDX.*calibrate-pivot\.mjs/);
  assert.match(a, /SGDX\/USDX : cotation illisible/);
});

test('verifierCle : la cle qui derive passe, une autre est REFUSEE, une cle absente rend null', () => {
  const w = Wallet.createRandom();
  assert.equal(verifierCle(w.privateKey, w.address, 'x'), w.address);
  assert.throws(() => verifierCle(w.privateKey, Wallet.createRandom().address, 'beneficiaire'), /REFUS.*derive de/);
  assert.equal(verifierCle('', w.address, 'x'), null);
});

test('listeRpc : l\'URL de l\'environnement d\'abord, repli de l\'environnement, repli public, sans doublon', () => {
  const l = listeRpc('arbitrum', { ARBITRUM_SEPOLIA_RPC_URL: 'https://a.example', ARBITRUM_SEPOLIA_RPC_FALLBACKS: 'https://b.example, https://a.example' });
  assert.equal(l[0], 'https://a.example');
  assert.equal(l[1], 'https://b.example');
  assert.equal(new Set(l).size, l.length);
  assert.ok(l.length >= 4);
  assert.throws(() => listeRpc('base'), /unknown chain/);
});
