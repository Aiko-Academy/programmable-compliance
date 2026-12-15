# Corridor FX : all the checks before the transaction

Internal (workshop). Lot 9 of the hardening prompt, 2026-10-18, reviewed the same day after the study of `settlement-monorepo`.
The owner's principle: the Policy Wrapper is there to avoid sending the funds back. All the proofs are produced and
verified before the first movement, and nothing moves if one fails.

## What settlement does (read in settlement-monorepo, export of 2026-10-15, read-only)

The compliance checks are made OFF-CHAIN, before any transaction. Each financial institution (FI) has its node; in pre-validation the
nodes share the data, each runs the checks that concern it (confirmation of the beneficiary PC01, public
and private sanctions SAN01 and SAN02, Travel Rule, capital flow limit, AML) and signs its result with its institution
key. The initiator collects the results, re-signs them for each settlement leg (the signature binds uetr,
from, to, amount, wrapper and the check's code), and verifies each signature by a read call to the on-chain verifier
before sending. The Policy Wrapper then only verifies these proofs (signature, active key, linkage, freshness): it
queries no identity registry.

Consequence for several chains: a proof verifies alone, with the verifier, the active keys and the clock of the
chain that receives it. It circulates from one chain to another without a cross read. A proof is bound to a leg and to a chain
(the signature binds the chain identifier and the verifier contract), so a packet of proofs is needed, one per leg.

## State before this lot, measured

`live-result-refusal.json` (first write): `lock` legs (Sepolia) then `refuse` (Arbitrum). The payer was checked at the
source; the beneficiary was only checked at arrival, after the lock, and a refusal required the return path.

## The owner's decision, reviewed on 2026-10-18

A first version had an "identity mirror": a copy of the arrival identity registry on the source chain, with an
hour's freshness. After the settlement study it is WITHDRAWN: it duplicated what the beneficiary's node's signed proof
already carries. The retained way is therefore: the beneficiary's check is made off-chain by its FI's node,
which signs the arrival attestation; the source adapter's guard verifies this proof before the debit.

| question | answer |
|---|---|
| where is the beneficiary checked | off-chain, by its FI's node, before any transaction |
| what does a beneficiary without a credential do | its node refuses to sign: no attestation exists, so no transaction |
| what does a forgery do | the source guard refuses it (signature, linkage to the party), before any lock |
| what stays on-chain at the source | the verification of the proof, in read, before the debit; the arrival's active keys copied by a key relayer |
| risk window | the proof's lifetime plus the propagation delay of a key revocation |

## What the guard verifies, before the debit

The source adapter calls the guard during the message construction, so also in `quoteSend`: a send that will not
pass is refused before any lock, and the revert undoes the debit if it had taken place.

| check | refusal |
|---|---|
| authentic arrival attestation (active key, signature under the arrival chain's domain, non-malleable) | `ProofNotAuthentic` |
| all the required checks present, threshold of distinct signatures reached | `ProofMissingCheck`, `ProofBelowThreshold` |
| proof bound to the composer and the beneficiary, positive verdict | `ProofNotBound` |
| proof still valid at arrival (transit margin) | `ProofStale` |
| signed range coherent with the floor and the ceiling of the charge | `ProofRangeIncoherent` |
| both parties absent from the sanctions list, by a read ZK proof | `PolicyRejected(ZkSanctionsPolicy: ...)` |

The payer is checked at the source as before, by the source wrapper's policies, and since 2026-10-22 also by the
vLEI policy (next section).

## What stays verified at arrival, and the net

The arrival re-verifies the attestation and the linkage. If a proof valid at signing stops being so before delivery (node
key revoked in between), the arrival refusal triggers the return path, which makes the payer whole. The return is an
exception.

History. When this lot was written (18/10), the arrival also re-verified an identity policy that read a registry of the
arrival chain (inheritance of the PC packet, which settlement does not have). It was withdrawn from the wrappers on 18/10 (tracker
`deployments-leg/fx-corridor.json`, generation of 06:45 UTC). This registry was called "vLEI"; it was not one: an
administrator entered a LEI checked in form only.

## Counterparty identity: the vLEI, since 2026-10-22

The counterparty identity (KYC_CP) is checked by `VleiAttestationPolicy`, placed at the end of the list on the source wEURX
(checked party: the payer) and on the delivery wSGDX (checked party: the beneficiary). It reads no registry. It
verifies an EIP-712 attestation signed by an off-chain verifier, after KERI/ACDC verification up to a pinned
root (TEST root, not GLEIF; fictitious LEIs). The attestation is bound to the transfer (uetr, wallet, asset, chain), fresh
for less than 3600 s, single use.

| where | what is checked | when |
|---|---|---|
| source, wEURX | the payer (OOR, or agent under a bounded mandate) | at the debit: a refusal reverts the send, no lock |
| arrival, wSGDX | the beneficiary (OOR or ECR) | before the send by a read `runFor`; at delivery, atomic refusal (pool still) then return path |

The beneficiary's guard, at the source, does not verify the arrival vLEI proof: the source chain does not read the
arrival chain's state. Design, measures and limits: `docs/design/2026-10-22-vlei-in-the-corridor.md`.

## Duplication and how it is held

The arrival logic (range linkage, validation) is copied into the guard. The witness
`test_witness_a_pre_check_agreement_implies_an_arrival_agreement` replays nine attestation variants against the arrival
alone, without pre-check, and requires that every pre-check agreement be an arrival agreement. Mutations of the guard
(authenticity, linkage, absent attestation) make it fail.

## Criterion

A pass refused for a beneficiary without a credential moves no funds, read two ways: (1) the beneficiary's node
refuses to sign, no transaction is emitted; (2) a third party that presents another beneficiary's attestation is refused by
the guard, transaction reverted, balances identical before and after (`live-result-refusal.json`).
