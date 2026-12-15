// SPDX-License-Identifier: AGPL-3.0
// Deterministic witnesses of the live pass's vLEI integration (no network): the shape of the extended context, read by the
// policies already in place AND by the vLEI policy, the decoding of the VleiReliedUpon events compared against the attester's report,
// and the KYC_CP line the pass prints (kycLine, looked up at run time so a missing export fails an assertion, not the module link).
import test from 'node:test';
import assert from 'node:assert/strict';
import { AbiCoder, Interface, ZeroHash, hexlify, toUtf8Bytes, id as idOf, Wallet, getAddress } from 'ethers';
import { enc, encVlei, relianceVlei } from './live-pass.mjs';
import * as livePass from './live-pass.mjs';
import { PROOF_ABI, POLICY_ABI } from '../../vlei/attester/attester.mjs';

const ITEMS = 'tuple(uint8 kind,bytes32 orgId,tuple(bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp) sig,bytes32 r,bytes32 s,bytes32 qx,bytes32 qy)[]';
const UETR = '0x538a859d49a9960cbce077e6d61df36f';
const items = [0, 1].map((i) => [i, idOf('node'), [UETR, i ? 'transaction-threshold' : 'customer-due-diligence', true, ZeroHash, ZeroHash, 1_788_999_990n], ZeroHash, ZeroHash, ZeroHash, ZeroHash]);
const WALLET = getAddress('0x7c0984484391d6cd7bfc68d12d1fd3c48f1bbb38');
const ATT = [UETR, WALLET, hexlify(toUtf8Bytes('DEMO00FIFRPAYER00119')), 1, idOf('oor'), idOf('holder'), idOf('root'), ZeroHash, 0n, getAddress('0x738de4a03a18891e07ff001323ca4d150d4b2c84'), 11155111n, 1_792_000_000n, idOf('terms'), 1, idOf('dispute'), idOf('source')];
const PROOF = [ATT, idOf('r'), idOf('s'), 27];

test('extended context: first word = 640 (the offset the vLEI policy requires), same array for the policies already in place', () => {
  const plain = enc(items), extended = encVlei(items, PROOF);
  assert.equal(BigInt(extended.slice(0, 66)), 640n, '1 head word + 19 static words of VleiProof');
  const c = AbiCoder.defaultAbiCoder();
  assert.deepEqual(c.decode([ITEMS], extended).toArray(true), c.decode([ITEMS], plain).toArray(true), 'a policy that decodes abi.encode(items) reads the same array');
  const [, p] = c.decode([ITEMS, PROOF_ABI], extended);
  assert.equal(p.att.wallet, WALLET);
  assert.equal(p.att.uetr, UETR);
  assert.equal(Number(p.v), 27);
});

test('relianceVlei: decodes the policy VleiReliedUpon, LEI in clear, agreement with the attester, other addresses ignored', () => {
  const pol = getAddress('0x7f2f0e02ee528b991ff527ceacbfef767bebb237');
  const verifier = Wallet.createRandom().address;
  const iface = new Interface(POLICY_ABI);
  const ev = iface.getEvent('VleiReliedUpon');
  const { data, topics } = iface.encodeEventLog(ev, [ATT[9], UETR, WALLET, ATT[2], 1, ATT[4], ATT[5], ATT[6], ZeroHash, ATT[11], [ATT[12], ATT[13], ATT[14], ATT[15]], verifier]);
  const receipt = { hash: '0x' + '11'.repeat(32), blockNumber: 42, logs: [{ address: pol, data, topics }, { address: getAddress('0x' + '22'.repeat(20)), data, topics }] };
  const report = {
    lei: 'DEMO00FIFRPAYER00119', roleAttestation: 1, attester: verifier, wallet: WALLET, verifiedAt: new Date(1_792_000_000 * 1000).toISOString(),
    digests: { credentialSaid: ATT[4], holderAid: ATT[5], rootAid: ATT[6], mandateSaid: ZeroHash },
    terms: { termsHash: ATT[12], allocation: ATT[13], disputeRef: ATT[14], sourceRef: ATT[15] },
  };
  const [e, other] = relianceVlei(receipt, pol, 'sepolia', report);
  assert.equal(other, undefined, 'a log from another address is not a trace of the policy');
  assert.equal(e.lei, 'DEMO00FIFRPAYER00119');
  assert.equal(e.role, 1);
  assert.equal(e.uetr, UETR);
  assert.equal(e.wallet, WALLET);
  assert.equal(e.matches_the_attester, true);
  assert.deepEqual(e.terms, { termsHash: ATT[12], allocation: 1, disputeRef: ATT[14], sourceRef: ATT[15] }, 'the terms invoked are decoded');
  const [t] = relianceVlei(receipt, pol, 'sepolia', { ...report, terms: { ...report.terms, termsHash: idOf('other terms') } });
  assert.equal(t.matches_the_attester, false, 'other terms than the attester report do not match');
  const [f] = relianceVlei(receipt, pol, 'sepolia', { ...report, attester: Wallet.createRandom().address });
  assert.equal(f.matches_the_attester, false, 'another signer does not match');
  assert.equal(e.subject, ATT[9], 'the subject is the wrapper');
});

/** kycLine of live-pass.mjs: the text showKyc prints after « KYC_CP by FI SG1 on FI FR : » for one kyc_cp entry. */
const kycLine = (entry) => {
  assert.equal(typeof livePass.kycLine, 'function', 'live-pass.mjs exports kycLine, the KYC_CP formatter showKyc prints');
  return livePass.kycLine(entry);
};
// kyc_cp entries as the committed result files hold them: live-result-2026-11-13-refusal-vlei.json (by_fi_sg1_on_fi_fr),
// live-result-counterparty-unexpected.json (by_fi_fr_on_fi_sg1), live-result-agent.json (by_fi_sg1_on_fi_fr).
const CHECK_SG1_ON_FR = 'FI SG1 node, before signing its arrival attestation : payer\'s vLEI presentation (OOR, or mandate and granter\'s OOR), wallet linkage, expected LEI';
const REVOKED = {
  check: CHECK_SG1_ON_FR, party: 'fi-fr-ancien-revoque', presented_lei: 'DEMO00FIFRPAYER00119', expected_lei: 'DEMO00FIFRPAYER00119', role: 'OOR',
  roleTitle: 'Head of Operations', verdict: false,
  reasons: ['presentation: EBxiSi8AGpcE8dEMfNMU8ylau-U58-2NQLzKbYaWUHmB (OOR): revoked', 'wallet attachment: holder signature KERI: OOR presentation refused: EBxiSi8AGpcE8dEMfNMU8ylau-U58-2NQLzKbYaWUHmB (OOR): revoked'],
  telStatus: 'revoked', checkedAt: '2026-11-13T17:54:48Z',
};
const UNEXPECTED = {
  check: 'FI FR, before sending : beneficiary\'s vLEI presentation, wallet linkage, expected LEI, then runFor of the arrival policy (Arbitrum)',
  party: 'fi-sg1-beneficiaire', presented_lei: 'DEMO00FISG1BENEF0172', expected_lei: 'DEMO00FISG2XXXXXXX81', role: 'OOR', roleTitle: 'Head of Treasury', verdict: false,
  reasons: ['KYC_CP : presented LEI DEMO00FISG1BENEF0172 differs from the expected LEI DEMO00FISG2XXXXXXX81'], telStatus: 'issued',
  checkedAt: '2026-10-22T00:57:46Z', runFor_arbitrum: 'not played : no signed attestation',
};
const AGENT = {
  check: CHECK_SG1_ON_FR, party: 'fi-fr-agent-mandate', presented_lei: 'DEMO00FIFRPAYER00119', expected_lei: 'DEMO00FIFRPAYER00119', role: 'MANDAT',
  roleTitle: 'Head of Payments', verdict: true, reasons: [], telStatus: 'issued', checkedAt: '2026-10-22T01:05:08Z',
};

test('kycLine: a refused counterparty reads REFUSAL, then party, LEIs, role, TEL status and every reason joined by « ; »', () => {
  assert.equal(kycLine(REVOKED), 'REFUSAL (fi-fr-ancien-revoque, LEI DEMO00FIFRPAYER00119 / expected DEMO00FIFRPAYER00119, OOR Head of Operations, TEL revoked)'
    + ' : presentation: EBxiSi8AGpcE8dEMfNMU8ylau-U58-2NQLzKbYaWUHmB (OOR): revoked'
    + ' ; wallet attachment: holder signature KERI: OOR presentation refused: EBxiSi8AGpcE8dEMfNMU8ylau-U58-2NQLzKbYaWUHmB (OOR): revoked');
  assert.equal(kycLine(UNEXPECTED), 'REFUSAL (fi-sg1-beneficiaire, LEI DEMO00FISG1BENEF0172 / expected DEMO00FISG2XXXXXXX81, OOR Head of Treasury, TEL issued)'
    + ' : KYC_CP : presented LEI DEMO00FISG1BENEF0172 differs from the expected LEI DEMO00FISG2XXXXXXX81');
});

test('kycLine: an accepted counterparty reads OK and, with no reason, ends at the TEL status', () => {
  assert.equal(kycLine(AGENT), 'OK (fi-fr-agent-mandate, LEI DEMO00FIFRPAYER00119 / expected DEMO00FIFRPAYER00119, MANDAT Head of Payments, TEL issued)');
});

test('kycLine: a verdict turned false after the attestation (the arrival policy refused) reads REFUSAL with no reason', () => {
  assert.equal(kycLine({ ...UNEXPECTED, expected_lei: 'DEMO00FISG1BENEF0172', verdict: false, reasons: [], runFor_arbitrum: 'reverted' }),
    'REFUSAL (fi-sg1-beneficiaire, LEI DEMO00FISG1BENEF0172 / expected DEMO00FISG1BENEF0172, OOR Head of Treasury, TEL issued)');
});

test('kycLine: a role without a title keeps the space printed before the comma', () => {
  assert.equal(kycLine({ ...AGENT, role: 'OOR', roleTitle: null }), 'OK (fi-fr-agent-mandate, LEI DEMO00FIFRPAYER00119 / expected DEMO00FIFRPAYER00119, OOR , TEL issued)');
  assert.equal(kycLine({ ...AGENT, role: 'OOR', roleTitle: '' }), 'OK (fi-fr-agent-mandate, LEI DEMO00FIFRPAYER00119 / expected DEMO00FIFRPAYER00119, OOR , TEL issued)');
});

test('kycLine: a control not played (no entry, as kyc_cp holds it when the first control refused) reads « not played »', () => {
  assert.equal(kycLine(null), 'not played');
  assert.equal(kycLine(undefined), 'not played');
});
