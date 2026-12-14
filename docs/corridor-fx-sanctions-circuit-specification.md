# Corridor FX : zero-knowledge proof sanctions circuit, specification

Internal (workshop). State at 2026-10-18. The circuit, its demonstration ceremony, the verifier and the policy are written and tested. The verifier and the root registry are deployed on Sepolia and Arbitrum Sepolia. The policy is not deployed: the corridor waits for its full redeployment. No corridor delivery has yet gone through an on-line sanctions proof. The "live zk" formula stays forbidden.

## 1. Proven statement

The identifier (type, id) does not belong to the list whose root is R.

| Element | Value |
|---|---|
| System | Groth16 on BN254, gnark 0.16.3 tool |
| Proof | 256 bytes, without Pedersen commitment |
| Circuit | `zk/sanctions/circuit.go`, 19 041 constraints, depth 16 |
| Circuit hash function | gnark's MiMC (same construction on the Go side, `gnark-crypto`), chosen because gnark provides it on both sides. Poseidon would have required a second implementation to audit. |

## 2. The owner's decisions, as applied

| # | Decision | Application |
|---|---|---|
| D1 | gnark, the settlement-zkp pattern | gnark yes. The settlement pattern is PLONK with a development SRS; the existing contract expects Groth16. The pack is therefore rewritten in Groth16 with gnark's multi-contributor ceremony. No settlement line is copied (see section 8). |
| D2 | LEI for the film, address for the wallet lists | Two types: 1 address (160-bit integer), 2 LEI (by its CCID, see below). The policy is configured per subject on one of the two. |
| D3 | Both parties, third public input | One proof per party, payer then beneficiary. The public inputs are four, not three (section 4). |
| D4 | Labelled demonstration list, a test entry of ours | Five addresses from settlement-onchain's `compliance-ref.ts`, two test entries of the workshop (one address, one fictitious LEI). |
| D5 | Several workshop contributors, labelled demonstration | Three machines per phase. See `corridor-fx-sanctions-ceremony.md`. |
| D6 | The institution's node produces the proof before the send | `prove-sanctions` command-line tool. |
| D7 | Level 1 alone | Non-membership of exact identifiers. Level 2 (names, SAN01 and SAN02 enclave) is not wired. |

The CCID is what the pack's IdentityRegistry keeps of a LEI: `keccak256(abi.encodePacked(bytes20 lei))`. The registry does not keep the LEI in clear. The identifier screened for type 2 is therefore `ccid mod p`, which the policy re-reads on chain.

## 3. The tree

The list is a Merkle tree of intervals, not of identifiers.

- Each entry becomes a point `x = MiMC(type, id)`. The points are sorted and deduplicated.
- The bounds are 0 and p minus 1 (p is the order of the BN254 field). The n points define n plus one consecutive open intervals.
- The leaf of the interval (low, high) is `MiMC(low, high)`. The tree has 2^16 leaves, completed by zero.
- Capacity: 65 535 identifiers. A larger list requires another circuit, so another ceremony.
- A point below the smallest identifier, above the largest, an empty list or a single-element list fall into an end interval: no special case in the circuit.

The circuit verifies that x is strictly between low and high (comparison on the whole field) and that `MiMC(low, high)` is a leaf under the root. An identifier present in the list is strictly inside no interval: it has no witness.

## 4. Proof inputs

| Input | Nature | Content |
|---|---|---|
| Root | public | current root, read at the registry by the policy, never provided by the caller |
| Binding | public | `keccak256(wrapper, uetr, payer, beneficiary, amount, chainid)` modulo the field. A proof made for another transfer, another chain or another wrapper is refused. |
| IdType | public | 1 address, 2 LEI |
| Id | public | the identifier of the screened party, computed by the policy from the transfer's party |
| Low, High, Index, Path | private | the interval, its position, the sixteen siblings |

Gap with the prompt's format: the prompt fixed two public inputs, root and binding, with the identifier private. With a private identifier, nothing binds the proof to the party: a listed payer could prove the non-membership of another clean identifier, and the proof would pass. The identifier must therefore be public. This costs no confidentiality, the payer being public in the transfer. This is also what stands for D3's "screened party".

## 5. Form in the context and link with the policy

`AtelierZkSanctionsPolicy` reads the first two `kind = 2` items of the context, the first for the payer, the second for the beneficiary. The eight words of the proof occupy `orgId, canonicalDataHash, policyRef, timestamp, r, s, qx, qy` (all 256 bits, without loss). The first item's `uetr` carries the transfer's identifier; it is consumed at the `postRun`, a replay is refused.

The policy refuses, with the read reason: no proof, a single proof, proof invalid for this transfer, absent root, stale root (`maxRootAge`, 24 h in demonstration), proof already used, party without identity (LEI mode).

The verifier generated by gnark exposes `verifyProof(bytes, uint256[4])` and reverts on a bad proof instead of returning a boolean. `Groth16ZkAdapter` (snarkjs form) does not apply to it. `GnarkSanctionsAdapter` brings it back to `verify(bytes, uint256[]) returns (bool)` and caps the call at 400 000 gas: a proof word off the curve makes the precompile fail, which burns all the transmitted gas (measured: 1.0 billion gas in test without a cap, 545 592 with).

## 6. What the proof does not do

- It does not hide the payer nor the beneficiary: they are public in the transfer. Its value is the succinct on-chain verification and the absence of a published list.
- It only covers exact identifiers. A person or an entity listed under another identifier (another wallet, an unlisted LEI) is not seen.
- It says nothing of a name. The fuzzy screening of names stays level 2 (SAN01, SAN02 of settlement, enclave attestation), not wired here.
- It is worth what the list is worth. The demonstration list is neither complete, nor up to date, nor official.

## 7. What happens when the list changes

| Event | Effect |
|---|---|
| New list compiled off-chain | `prove-sanctions root` recomputes the root, reproducible: same snapshot, same root |
| Publication of a new root | `sanctions-roots.mjs publish`, at most once an hour, strictly increasing version. Both chains receive the same root, the guard re-reads and fails if root, version or timestamp diverge. |
| Proof in flight | Lost: the root is a public input re-read at verification. The issuer re-proves (47 ms of proof measured, plus the tree construction). |
| Nobody publishes | Beyond `maxRootAge`, the policy refuses. A stale root proves nothing more. |
| List of more than 65 535 identifiers | Another depth, so another circuit and another ceremony |

## 8. Settlement licence

The `LICENSE` file of `settlement-monorepo` is 158 bytes: it names the BISIHL-1.0 licence without carrying its text. What it authorises for PC-pc (private) and for programmable-compliance (public) could therefore not be read here. Applied consequence: no line of `settlement-zkp` is copied. The circuit, the tree, the ceremony and the proof tool are written from the public gnark library (Apache-2.0). From settlement, we read the principle (circuit bundle, two screening levels), not the code. Before publishing this repository in programmable-compliance, obtain the text of BISIHL-1.0 and confirm there is nothing to clear.

## 9. What this work does not claim

Neither production, nor audit, nor regulatory compliance. The setup is a demonstration, the list is a demonstration. Level 2 does not exist.
