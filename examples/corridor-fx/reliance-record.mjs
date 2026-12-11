#!/usr/bin/env node
// Reads a live result (live-result-vlei.json, live-result-agent.json) and lays out, for each reliance event, three columns:
// the fact asserted by the issuer, the verification performed by the verifier, the decision taken by the relying party.
// Read only: nothing is sent, nothing is signed. Fields the result does not carry are printed as "not carried", never filled in.
//   node reliance-record.mjs <live-result.json>
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOCATIONS, findTerms } from './reliance-terms.mjs';

const ZERO = /^0x0+$/;
// Results written before the terms existed (event version 1) carry none of this: they keep the full list.
const NOT_CARRIED = [
  'reliance terms (how a loss is allocated if this evidence proves wrong)',
  'dispute reference (route, responsible party, limitation period)',
  'assurance level and freshness bound set by a named party',
];

const NOT_CARRIED_WITH_TERMS = ['assurance level and freshness bound set by a named party (the bound is in the policy configuration, not in the event)'];

/** The terms an event carries, with the document found by its hash: a hash that matches no document is reported, not hidden. */
function termsOf(e) {
  if (!e.terms) return null;
  const found = findTerms(e.terms.termsHash);
  return {
    termsHash: e.terms.termsHash,
    allocation: e.terms.allocation,
    allocationLabel: ALLOCATIONS[e.terms.allocation] || 'unknown scheme',
    disputeRef: e.terms.disputeRef,
    sourceRef: e.terms.sourceRef,
    document: found ? found.file : null,
    hashVerified: Boolean(found),
    status: found ? found.doc.status : null,
    dispute: found ? found.doc.dispute : null,
  };
}

function checkFor(vlei, lei) {
  return Object.values(vlei.kyc_cp || {}).find((c) => c.presented_lei === lei) || null;
}

export function relianceRecord(result) {
  const v = result.vlei;
  if (!v || !v.reliance) throw new Error('no vlei.reliance in this result');
  const rows = [];
  for (const side of ['source', 'arrival']) {
    for (const e of v.reliance[side] || []) {
      const chk = checkFor(v, e.lei);
      const agent = !ZERO.test(e.mandateSaid || '0x0');
      rows.push({
        side,
        asserted: {
          lei: e.lei,
          role: agent ? 'agent under mandate' : 'official role (OOR)',
          credentialDigest: e.credentialSaid,
          rootDigest: e.rootAid,
          mandateDigest: agent ? e.mandateSaid : null,
        },
        verified: {
          by: e.verifier,
          at: e.verifiedAt,
          telStatus: chk ? chk.telStatus : null,
          expectedLei: chk ? chk.expected_lei : null,
          leiMatchesInstruction: chk ? chk.presented_lei === chk.expected_lei : null,
          verdict: chk ? chk.verdict : null,
        },
        decided: {
          chain: e.chain,
          policy: e.policy,
          tx: e.tx,
          block: e.block,
          wallet: e.wallet,
          uetr: e.uetr,
          attesterIsTheVerifier: e.matches_the_attester,
        },
        terms: termsOf(e),
        notCarried: e.terms ? NOT_CARRIED_WITH_TERMS : NOT_CARRIED,
      });
    }
  }
  return rows;
}

export function render(rows) {
  const out = [];
  for (const r of rows) {
    out.push(`reliance event, ${r.side} (${r.decided.chain}), uetr ${r.decided.uetr}`);
    out.push('  asserted by the issuer chain');
    out.push(`    LEI ${r.asserted.lei}, ${r.asserted.role}`);
    out.push(`    credential ${r.asserted.credentialDigest}`);
    out.push(`    pinned root ${r.asserted.rootDigest}`);
    if (r.asserted.mandateDigest) out.push(`    mandate ${r.asserted.mandateDigest}`);
    out.push('  verified by the verifier');
    out.push(`    attester ${r.verified.by} at ${r.verified.at}`);
    out.push(`    status ${r.verified.telStatus ?? 'not carried'}, LEI equals the instruction: ${r.verified.leiMatchesInstruction ?? 'not carried'}`);
    out.push('  decided by the relying party');
    out.push(`    policy ${r.decided.policy}, block ${r.decided.block}, tx ${r.decided.tx}`);
    out.push(`    wallet ${r.decided.wallet}; attestation signer is the verifier: ${r.decided.attesterIsTheVerifier}`);
    if (r.terms) {
      out.push('  reliance terms pinned by the relying party');
      out.push(`    allocation ${r.terms.allocation}: ${r.terms.allocationLabel}`);
      out.push(`    terms hash ${r.terms.termsHash}, document ${r.terms.document ?? 'not found in reliance-terms/'}, hash verified: ${r.terms.hashVerified}`);
      if (r.terms.dispute) out.push(`    dispute: ${r.terms.dispute.route}; responsible party: ${r.terms.dispute.responsibleParty}; limitation: ${r.terms.dispute.limitationPeriod}`);
      out.push(`    dispute reference ${r.terms.disputeRef}`);
      out.push(`    source consulted ${r.terms.sourceRef}`);
      if (r.terms.status) out.push(`    document status: ${r.terms.status}`);
    }
    out.push('  not carried by this record');
    for (const n of r.notCarried) out.push(`    ${n}`);
  }
  return out.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node reliance-record.mjs <live-result.json>'); process.exit(2); }
  console.log(render(relianceRecord(JSON.parse(readFileSync(file, 'utf8')))));
}
