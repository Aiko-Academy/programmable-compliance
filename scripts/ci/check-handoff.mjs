#!/usr/bin/env node
// Delivery guard of the exposure surface. Refuses, OFFLINE (contacts neither chain nor neighbouring
// repository), what must not leave for a third party (an external institutional counterparty):
//
//   1. a DERIVED artifact: one whose fingerprint no longer reproduces that of the MANIFEST;
//   2. an UNDECLARED file under abi/ interfaces/ deployments/ (surface = exactly the MANIFEST);
//   3. a non-redistributable LICENSE (BUSL-1.1, LZBL, UNLICENSED) or one off the whitelist;
//   4. a TOOL TRACE (mention of an assistant, machine co-author) in the surface read by the third party;
//   5. an INVENTED ADDRESS: null, or not EIP-55 checksummed (mixed case expected).
//
// The verification of the DEPLOYED bytecode against the source (online step, RPC) lives in the RUNBOOK:
// this guard stays offline so it can refuse BEFORE a push, in one second, without depending on the network.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
let refusals = 0;
const say = (m) => { console.error('  REFUSED: ' + m); refusals++; };

// Needles built from fragments so THIS file carries none of the literals it tracks.
const TRACES = [['Co-', 'Authored-', 'By'].join(''), ['Clau', 'de'].join(''),
  ['Anthro', 'pic'].join(''), ['Generated ', 'with'].join(''), ['Cop', 'ilot'].join('')];
// A forbidden licence is judged on a real SPDX DECLARATION in an artifact, not on prose
// that explains the policy (a doc is allowed to name BUSL to say it is excluded).
const FORBIDDEN_SPDX = new RegExp('SPDX-License-Identifier:\\s*(BUSL-1\\.1|' + ['LZ', 'BL'].join('') + '[-\\w.]*|UNLICENSED)');
const EM_DASH = String.fromCharCode(0x2014);
const OK_LICENCES = new Set(['AGPL-3.0', 'GPL-3.0', 'MIT', 'data']);
const ZERO = '0x' + '0'.repeat(40);

// 1 + 2 : MANIFEST loaded, fingerprints recomputed, surface = exactly the declared files.
const manifest = JSON.parse(readFileSync(join(ROOT, 'MANIFEST.json'), 'utf8'));
const declares = new Set(Object.keys(manifest.files));
for (const [rel, meta] of Object.entries(manifest.files)) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) { say(`${rel} declared in the MANIFEST but absent from disk`); continue; }
  const h = createHash('sha256').update(readFileSync(p)).digest('hex');
  if (h !== meta.sha256) say(`${rel} derived: fingerprint ${h.slice(0, 12)} != MANIFEST ${meta.sha256.slice(0, 12)}`);
  if (!OK_LICENCES.has(meta.licence)) say(`${rel} carries a licence off the whitelist: ${meta.licence}`);
}
for (const dir of ['abi', 'interfaces', 'deployments']) {
  for (const f of (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir)) : [])) {
    if (f.startsWith('.')) continue;
    if (!declares.has(`${dir}/${f}`)) say(`${dir}/${f} present on disk but not declared in the MANIFEST (surface = the MANIFEST)`);
  }
}

// 3 + 4 : the surface read by the third party (artifacts + docs), never the tooling that NAMES the rules.
function surfaceFiles() {
  const out = [];
  const walk = (d) => {
    const abs = join(ROOT, d);
    if (!existsSync(abs)) return;
    for (const f of readdirSync(abs, { withFileTypes: true })) {
      if (f.name.startsWith('.')) continue;
      const rel = d ? `${d}/${f.name}` : f.name;
      if (f.isDirectory()) walk(rel);
      else out.push(rel);
    }
  };
  ['abi', 'interfaces', 'deployments', 'references', 'scripts', '.githooks'].forEach(walk);
  for (const f of ['README.md', 'RUNBOOK.md', 'MANIFEST.json']) if (existsSync(join(ROOT, f))) out.push(f);
  return out;
}
for (const rel of surfaceFiles()) {
  const txt = readFileSync(join(ROOT, rel), 'utf8');
  for (const t of TRACES) if (txt.includes(t)) say(`${rel} carries a tool trace (${t})`);
  const spdx = txt.match(FORBIDDEN_SPDX);
  if (spdx) say(`${rel} declares a non-redistributable licence (${spdx[1]})`);
  if (txt.includes(EM_DASH)) say(`${rel} carries an em dash (layer 0: never the em dash)`);
}

// 5 : invented addresses in the trackers (0x + 40 hex; 32-byte hashes and numbers are ignored).
function addresses(val, acc = []) {
  if (typeof val === 'string') { if (/^0x[0-9a-fA-F]{40}$/.test(val)) acc.push(val); }
  else if (Array.isArray(val)) val.forEach((v) => addresses(v, acc));
  else if (val && typeof val === 'object') Object.values(val).forEach((v) => addresses(v, acc));
  return acc;
}
for (const f of (existsSync(join(ROOT, 'deployments')) ? readdirSync(join(ROOT, 'deployments')) : [])) {
  if (!f.endsWith('.json')) continue;
  const j = JSON.parse(readFileSync(join(ROOT, 'deployments', f), 'utf8'));
  for (const a of addresses(j)) {
    if (a.toLowerCase() === ZERO) say(`deployments/${f} : null address ${a}`);
    const body = a.slice(2);
    if (body === body.toLowerCase() || body === body.toUpperCase())
      say(`deployments/${f} : address not EIP-55 checksummed (uniform case) ${a} -> invented or placeholder`);
  }
}

if (refusals) { console.error(`\ncheck-handoff : ${refusals} refusals. The surface DOES NOT SHIP.`); process.exit(1); }
console.log('check-handoff : surface clean (fingerprints, scope, licences, traces, addresses).');
