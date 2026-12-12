#!/usr/bin/env node
// Reliance terms of the vLEI policy: the off-chain document, its canonical form and the three values pinned on chain.
//   termsHash   = keccak256(canonical JSON of the whole document)
//   allocation  = document.allocation.scheme (1 relying party, 2 verifier, 3 issuer chain, 4 shared)
//   disputeRef  = keccak256(canonical JSON of document.dispute)
// Canonical JSON: keys sorted at every level, no whitespace, UTF-8. The document is DEMO content: its text carries no legal effect.
//   node reliance-terms.mjs [document.json]    prints TERMS_HASH, ALLOCATION, DISPUTE_REF, to compare with a policy's configOf(wrapper)
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256, toUtf8Bytes } from 'ethers';

const ICI = dirname(fileURLToPath(import.meta.url));
export const DOSSIER_TERMES = join(ICI, 'reliance-terms');
export const ALLOCATIONS = { 1: 'relying party', 2: 'verifier', 3: 'issuer chain', 4: 'shared (described in the document)' };

export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

export function termsValues(doc) {
  const scheme = doc?.allocation?.scheme;
  if (!Number.isInteger(scheme) || !ALLOCATIONS[scheme]) throw new Error('reliance terms: allocation.scheme must be 1 to 4');
  if (!doc.dispute || typeof doc.dispute !== 'object') throw new Error('reliance terms: dispute is missing');
  return { termsHash: keccak256(toUtf8Bytes(canonical(doc))), allocation: scheme, disputeRef: keccak256(toUtf8Bytes(canonical(doc.dispute))) };
}

/** The document of the folder whose hash is `termsHash`, or null: a hash is looked up, never assumed. */
export function findTerms(termsHash, dossier = DOSSIER_TERMES) {
  for (const f of readdirSync(dossier).filter((n) => n.endsWith('.json'))) {
    const doc = JSON.parse(readFileSync(join(dossier, f), 'utf8'));
    try { if (termsValues(doc).termsHash === termsHash) return { file: f, doc }; } catch { /* not a terms document */ }
  }
  return null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const doc = JSON.parse(readFileSync(process.argv[2] || join(DOSSIER_TERMES, 'demo-terms.json'), 'utf8'));
  const v = termsValues(doc);
  console.log(`TERMS_HASH=${v.termsHash}\nALLOCATION=${v.allocation}\nDISPUTE_REF=${v.disputeRef}`);
}
