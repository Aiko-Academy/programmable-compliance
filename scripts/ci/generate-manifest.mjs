#!/usr/bin/env node
// Generates MANIFEST.json: sha256 fingerprint and licence of every published artifact. The check-handoff guard
// recomputes these fingerprints and refuses any drift. Provenance by commit fingerprint (neutral), never by a
// private repository path or name. Rerun after any update of an artifact, from the root of the exposure repository.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const WRITTEN_ON = new Date().toISOString().slice(0, 10);

// The two ZK verifiers are auto-generated from the circuits (snarkjs), redistributed under GPL-3.0;
// everything else on our surface is AGPL-3.0. Trackers are data, not licensed code.
const GPL = new Set(['HolderKycGroth16Verifier', 'SanctionsGroth16Verifier']);

function sha256(p) { return createHash('sha256').update(readFileSync(p)).digest('hex'); }
function spdx(p) {
  const m = readFileSync(p, 'utf8').match(/SPDX-License-Identifier:\s*([^\s]+)/);
  return m ? m[1] : null;
}
function listFiles(dir) {
  try { return readdirSync(join(ROOT, dir)).filter((f) => !f.startsWith('.')).sort(); }
  catch { return []; }
}

const files = {};
for (const f of listFiles('abi')) {
  const name = f.replace(/\.json$/, '');
  files[`abi/${f}`] = { sha256: sha256(join(ROOT, 'abi', f)), licence: GPL.has(name) ? 'GPL-3.0' : 'AGPL-3.0' };
}
for (const f of listFiles('interfaces')) {
  files[`interfaces/${f}`] = { sha256: sha256(join(ROOT, 'interfaces', f)), licence: spdx(join(ROOT, 'interfaces', f)) || 'UNKNOWN' };
}
for (const f of listFiles('deployments')) {
  files[`deployments/${f}`] = { sha256: sha256(join(ROOT, 'deployments', f)), licence: 'data' };
}

const manifest = {
  source: 'Aiko Academy, Programmable Compliance toolkit',
  written_on: WRITTEN_ON,
  note: 'Redistributable exposure surface. Contract ABIs are re-exportable from the published sources and matched by fingerprint; the cross-chain corridor sources are in test-layerzero/, built against third-party code this repository does not carry (pins in scripts/corridor-deps.json, fetched by scripts/fetch-corridor-deps.mjs) and compared with the on-chain bytecode by scripts/check-bytecode-corridor.mjs; trackers are read from the chain; AGPL-3.0 or GPL-3.0 licences only; no BUSL, LZBL or UNLICENSED artefact; no tool trace. ABIs are verified against the deployed bytecode by the RUNBOOK (online step, RPC).',
  allowed_licences: ['AGPL-3.0', 'GPL-3.0', 'data'],
  files,
};

writeFileSync(join(ROOT, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`MANIFEST.json written : ${Object.keys(files).length} files`);
