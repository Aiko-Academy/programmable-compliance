# Programmable Compliance Toolkit, the guide

This pack puts in a participant's hands the two pieces that the reference white paper (22 June 2026) names as the core
of the model: the **Policy Wrapper**, which wraps an immutable token and transfers under policy, and the
**Policy Manager**, which orchestrates the evaluation. Around them: the Identity Manager (identity and
credential registries, LEI format validator), the verifiers (institution P-256 signature, endorsed TEE key,
zero-knowledge proofs), and an SDK that builds the Transaction Envelope, consolidates the Compliance
Attestation and writes the evidencing records.

## 1. What you deploy on your side

| step | command | what exists afterwards |
|---|---|---|
| the base | `node scripts/with-key.mjs --env-file <key file> --key <NAME> -- forge script scripts/Deploy.s.sol --rpc-url $RPC --broadcast` | the registries, the verifiers, the Policy Manager, the extractor, the four policies; `deployments/<chainId>.json` |
| a wrapper | `UNDERLYING=0x… WRAPPER_NAME=… WRAPPER_SYMBOL=… REQUIRED_CHECKS=a,b,c forge script scripts/DeployWrapper.s.sol …` | a Policy Wrapper on your ERC-20, attached to the manager, with the pipeline set on `transfer` and `transferFrom`; `deployments/<chainId>-<symbol>.json` |
| a party | `forge script scripts/Admit.s.sol --sig "admitParty(address,string,bytes32,bytes32,uint40)" <address> <LEI> <schema SAID> <credential SAID> <expiry> …` | an identity (CCID derived from the LEI) linked to the address, a KYB credential valid until the expiry |
| your engine | `forge script scripts/Admit.s.sol --sig "registerSigner(bytes32,bytes32,bytes32)" <orgId> <qx> <qy> …` | the P-256 key of your Compliance Rules Engine, active in the ComplianceKeyRegistry |
| a ZK verifier | `--sig "setZkVerifier(string,address)" <code> <adapter>` | the verifier of a check, readable by everyone |

The recorded passes of `examples/corridor-fx/` show the whole sequence on public test networks, each transaction
readable on its chain (`deployments/fx-corridor.json`).

## 2. The pipeline, in order

For a target (a wrapper) and an operation (`transfer`, `transferFrom`), the Policy Manager keeps an ordered
list. The pack sets it as follows, which is the order in service on Hoodi:

| position | policy | what it refuses | what it returns |
|---|---|---|---|
| 0 | `RequiredChecksPolicy` | a required check that is missing, or carried with a negative verdict | `Continue` |
| 1 | `EnvelopeBindingPolicy` | an attestation bound to another transfer (uetr, from, to, amount, asset, code), too old (TTL), in the future (skew), or already used (single use per leg) | `Continue` |
| 2 | `IdentityGatedPolicy` | a sender or a beneficiary without identity, or without a valid credential of the configured type | `Continue` |
| 3 | `AttestationValidatorPolicy` | a signature that does not verify (unknown key, revoked, altered digest) | `Continue` |

None returns `Allowed`: the list runs out, and the target's default rule grants. A policy that returned
`Allowed` would stop the chain before the ones that follow.

## 3. What the SDK does for you

```ts
import { buildEnvelope, enrich, readPolicyVersion, buildAttestation, InstitutionSigner,
         wrap, transferUnderPolicy, describeRefusal, RecordStore } from 'programmable-compliance-toolkit';

const envelope0 = buildEnvelope({ asset: wrapper, amount, mediationPattern: 'Entity-to-Entity', parties: [...] });
const { envelope, evidence } = await enrich(envelope0, provider, { identityRegistry, credentialRegistry, credentialType });
const results = await myRulesEngine.evaluate(envelope, ['customer-due-diligence', 'sanctions-screening', 'transaction-threshold']);
const version = await readPolicyVersion(provider, policyManager, wrapper);
const attestation = buildAttestation({ envelope, envelopeHash, leg, results, policyVersion: version, signer, domain });
await transferUnderPolicy(institutionSigner, wrapper, to, amount, attestation.context);
```

`CheckProvider` is the interface of your Compliance Rules Engine: one result per requested check.
The SDK decides nothing; it consolidates, binds, signs and submits. A `REJECT` produces no attestation:
nothing is presented to the wrapper, and the record says why.

## 4. Vocabulary

| reference white paper | in the pack | origin |
|---|---|---|
| Policy Wrapper | `PolicyWrapper` | new (OpenZeppelin ERC20Wrapper, MIT) |
| Policy Manager | `PolicyManager` | new, same calling convention as the policies in service |
| Identity Management Module | `IdentityRegistry`, `CredentialRegistry`, `VLEICredentialDataValidator` | administered CCID registry, KYB credentials; format check of an LEI, no vLEI verification |
| Compliance Rules Engine | outside the pack: your engine, behind `CheckProvider`; its signed results | |
| Administrative Control | `restrict`, `freeze`, `forcedTransfer`, `pause` of the `PolicyWrapper` | new |
| Transaction Envelope, Party Packet | `ComplianceTypes`, `buildEnvelope`, `enrich` | new |
| Compliance Attestation | `AttestationItem[]` encoded as context, `buildAttestation` | the shape the policies in service decode |
| evidencing record | `EvidencingRecord`, `RecordStore` | new |
| presence of the required checks | `RequiredChecksPolicy` | new |
| binding to the transfer, single use | `EnvelopeBindingPolicy` | new |

The policies carry named refusal messages (`RequiredChecksPolicy: …`, `LegBindingPolicy: …`) so that the
reason for a refusal reads directly on the chain.

## 5. Governance

| function | who | where |
|---|---|---|
| set, order, remove a policy; activate, suspend; label a version | `owner()` of the Policy Manager | `addPolicyAt`, `removePolicy`, `setActive`, `labelPolicyVersion` |
| say which checks a target requires | `owner()` of `RequiredChecksPolicy` | `setRequiredChecks(target, codes)` |
| TTL, tolerance, single use | `owner()` of `EnvelopeBindingPolicy` | `setBinding(target, ttl, skew, singleUse)` |
| admit a party, revoke a credential | `owner()` of the registries | `registerIdentity`, `registerCredential`, `removeCredential` |
| admit an engine key | `DEFAULT_ADMIN_ROLE` of the ComplianceKeyRegistry | `registerKey`, `revokeKey` |
| restrict, freeze, force, pause | `COMPLIANCE_ROLE` of the wrapper | events `AddressRestricted`, `BalanceFrozen`, `ForcedTransfer` |

Every action emits an event: this is the material of the evidencing records. A timelock or a multisig
is set as `owner()` or as a role holder; the pack imposes none.

## 6. Portability and gas

Solidity 0.8.28, `via_ir`, EVM `cancun` by default; `osaka` profile for the chains that serve the P-256
precompile (RIP-7212), same code, less gas; `hoodi` profile for the bytecode comparison.
P-256 verification goes through OpenZeppelin `P256.verify`, which uses the precompile when it exists and
falls back to software otherwise.

Measured on 14 September 2026 on the receipts, same contracts, three-element signed attestation (P-256 through
the precompile on both networks):

| action | Ethereum Hoodi (560048) | Besu QBFT test network (6565, Osaka) |
|---|---|---|
| `setContext`, three signed elements | 1 112 105 | 1 112 717 |
| `transfer` under the four policies | 481 742 | 481 713 |
| `depositFor` (wrap) | 112 092 | 109 931 |
| `withdrawTo` (unwrap) | | 62 997 |
| `approve` of the underlying | 45 955 | |

Reading: a transfer under policy costs about 1.6 M gas, 70 % of it in `setContext`, which writes
the context to storage (about forty words at 22 100 each) before the transfer reads and
clears it. A context rewritten onto slots that are already non-zero costs 183 k instead of 1.11 M. A
variant that took the context in calldata (`transferWithContext`) would bring the leg under 600 k;
it would change the ERC-20 interface of the wrapper, which is why the pack keeps `setContext` then `transfer`,
the convention of the wrappers in service. Without the precompile (Foundry test on software `cancun`) the transfer
rises to about 2.0 M, mostly in the software verification of the signatures.

## 6 bis. Two Compliance Rules Engines side by side

A pack can be read by several engines: in the demonstration, one node signs the legs of the
transfer and a second service signs those of the repo. The `AttestationValidatorPolicy` reads only one
institution verifier: `scripts/TrustSigners.s.sol` sets one up at the EIP-712 domain of the verifier in service
(`domainOverride`), on the pack's registry, into which it copies the active keys of the registry in service
(public points reread from its log, from the creation block of the registry, never from a block
chosen from memory) and the key of the second engine. The signatures of the first remain valid as they are, its
registry is not touched.

## 6 ter. A repo, leg by leg

A Policy Wrapper consumes the context of `msg.sender`. A pool (Morpho Blue, Midnight) that executes
`transferFrom` itself is `msg.sender` without having set a context: the presence policy refuses, and
this is intended. A repo is therefore settled leg by leg, one attestation per leg (the
checks that the leg's wrapper requires, on the parties of the leg), the binding nullifier
(target, UETR, from, to, amount) distinguishing opening, closing and liquidation; the position (signed
price, debt, LTV, threshold) is kept off chain by whoever settles. An attestation can be presented
only once: a half-settled operation keeps its leg already passed, and a replay is refused by the chain
("proof already used").

## 6 quater. Two layers: the trust layer and the point of enforcement

The demonstration corridor holds two things that are easy to confuse. Keeping them apart is what lets
another settlement system reuse the same evidence.

| layer | what it does | what it does not do | where |
|---|---|---|---|
| Trust layer | verifies a vLEI presentation (chain to a pinned root, key state re-read at the witnesses, revocation status, wallet binding, mandate limits), then signs one attestation bound to one transfer | settle, hold assets, decide whether the transfer proceeds | `vlei/verifier`, `vlei/attester` |
| Point of enforcement | reads the attestation and lets the transfer go or refuses it; carries the administrative controls of its asset (freeze, forced transfer, pause) | verify KERI or ACDC itself | `VleiAttestationPolicy`, Policy Wrapper, Policy Manager |

The attestation is the product of the trust layer. The Policy Wrapper is one consumer of it. A different
rail, a different token standard or an off-chain system could consume the same attestation and keep its own
decision. Each reliance leaves a `VleiReliedUpon` event, which `examples/corridor-fx/reliance-record.mjs`
lays out in three columns: the fact asserted by the issuer chain, the verification performed by the
verifier, the decision taken by the relying party.

Fail-closed rule. In `required` mode (the default, the one the corridor runs in), a verification whose
witnesses cannot be reached refuses with `freshness cannot be checked`: a presentation exported before a
revocation can only be refused by re-reading the witnesses, so an unreachable witness is never read as a
valid status. `optional` and `none` skip that guarantee and are for offline checks only. Three tests in
`vlei/tests/test_presentation.py` cover the three cases.

## 7. Limits, stated rather than implied

- The UETR is declared by the caller; the binding policy requires that an attestation name only one
  UETR and that it match the leg (from, to, amount, asset), not that the UETR be "the right one".
- The context is set by `setContext` then read by the next transfer of the same caller: two
  transactions; an integrator who wants atomicity goes through a calling contract. A pool that pulls through
  `transferFrom` cannot present an attestation (§6 ter).
- Between two submissions to a public RPC provider, the SDK rereads the sender's nonce count
  (`synchronised`): a pool node that has not seen the previous block returns "replacement underpriced"
  without anything being wrong.
- `forcedTransfer` ignores the policies by construction: it answers an order. Its event carries the
  reason; the governance of `COMPLIANCE_ROLE` is the integrator's.
- The pack verifies no vLEI credential. `VLEICredentialDataValidator` checks the shape of a record
  (20-character LEI, two non-null identifiers, an OOR or ECR type), without signature, issuer, chain up to
  GLEIF or revocation; the registries are written by their owner. A real vLEI verification (KERI, ACDC,
  TEL status) is done off chain in the demonstration FX corridor, then attested on chain by
  `VleiAttestationPolicy`.
- The Groth16 verifiers provided (`verifiers-zk/`) are under GPL-3.0 and serve as an example; an
  integrator sets their own through `ZkCheckRegistry.setVerifier`.
