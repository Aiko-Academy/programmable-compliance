#!/usr/bin/env node
// Reporte au traceur `fx-corridor.json` les adresses imprimees par PoseDurcie (lignes `POSE NOM=0x...`), en gardant
// l'ancienne generation sous `generations[]` : rien n'est efface, une adresse remplacee reste lisible.
//   node examples/corridor-fx/update-tracker-set.mjs source|dest|composeur|miroir|sanctions|adaptateur <fichier-de-log> [--execute]
// Sans --execute : imprime le diff. Les adresses viennent du journal de la pose, jamais d'une saisie.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const chemin = join(here, '..', '..', 'test-layerzero', 'deployments-leg', 'fx-corridor.json');
const [etape, log] = process.argv.slice(2);
const EXECUTE = process.argv.includes('--execute');
const pose = {};
for (const l of readFileSync(log, 'utf8').split('\n')) { const m = l.match(/POSE ([A-Z_]+)=(0x[0-9a-fA-F]{40})/); if (m) pose[m[1]] = m[2]; }
const PILE = { IDS: 'AtelierIds', CREDS: 'AtelierCreds', SEAL: 'TestSeal', EXTRACTOR: 'ERC20TransferExtractor', MANAGER: 'AtelierPolicyManager', REQUIRED: 'AtelierRequiredChecksPolicy', BINDING: 'AtelierEnvelopeBindingPolicy', VALIDATOR: 'TestAttestationValidatorPolicy' };
const MAP = {
  source: { cible: 'source', noms: { ...PILE, WRAP_SRC: 'wEURX_PolicyWrapper', SRC_ADAPTER_FX: 'SRC_ADAPTER_FX', RETURN_RECEIVER: 'RETURN_RECEIVER' } },
  dest: { cible: 'destination', noms: { ...PILE, WRAP_DST: 'wSGDX_delivery_PolicyWrapper', WRAP_EUR: 'wEURX_reception_PolicyWrapper', RECV_ADAPTER_EUR: 'RECV_ADAPTER_EUR' } },
  composeur: { cible: 'destination', noms: { COMPOSER_ARBITRUM_FX: 'COMPOSER_ARBITRUM_FX' } },
  miroir: { cible: 'source', noms: { BENEFICIARY_GATE: 'BeneficiaryMirrorGate' } },
  adaptateur: { cible: 'source', noms: { SRC_ADAPTER_FX: 'SRC_ADAPTER_FX', RETURN_RECEIVER: 'RETURN_RECEIVER' } },
};
const m = MAP[etape];
if (!m) { console.error('etape : source|dest|composeur|miroir|sanctions|adaptateur'); process.exit(2); }
const tr = JSON.parse(readFileSync(chemin, 'utf8'));
const c = tr[m.cible].contracts;
const gen = { date: new Date().toISOString(), etape, remplace: {} };
for (const [k, nom] of Object.entries(m.noms)) {
  if (!pose[k]) { console.error(`POSE ${k} absent du journal ${log}`); process.exit(1); }
  if (c[nom] && c[nom].toLowerCase() !== pose[k].toLowerCase()) gen.remplace[nom] = c[nom];
  console.log(`${m.cible}.${nom} : ${c[nom] || '(nouveau)'} -> ${pose[k]}`);
  c[nom] = pose[k];
}
if (Object.keys(gen.remplace).length) (tr.generations ||= []).push(gen);
if (EXECUTE) { writeFileSync(chemin, JSON.stringify(tr, null, 2) + '\n'); console.log('traceur ecrit'); } else console.log('--dry : traceur non ecrit');
