# Corridor FX : the sanctions circuit ceremony

Internal (workshop). Ceremony of 2026-10-18, between 04:19 and 04:22 (Paris time). It is a DEMONSTRATION SETUP. Nothing here is production.

## 1. Nature

Groth16 requires a trusted setup specific to each circuit. Here it is gnark's multi-contributor tool (phase 1 then phase 2), with a public beacon after each phase. If a single contributor of each phase destroyed its randomness, no one can forge a proof for a false statement.

Limit to read first: the three contributors are three machines of the same owner, driven by a single session from the MacBook. The ceremony demonstrates the mechanism and drops the single-machine assumption, it does not bring the independence of three people. Whoever controlled the three machines and the session could in principle forge proofs. For real trust, independent contributors would be needed.

## 2. Contributors

| Phase | Order | Contributor | UTC time | SHA-256 fingerprint of the file |
|---|---|---|---|---|
| 1 | 1 | MacBook-Pro-Uy | 02:19:48 | e13982cbb668777f615e91faf9512b4d7cb498e7c0629944f66e677c6f4fa10e |
| 1 | 2 | mac-mini-aiko (the machine) | 02:20:00 | a897adde19b862898c91291e6aa74bf0ac608fd1625710bfb40070ed77b17920 |
| 1 | 3 | DGX Spark (spark-cd1b) | 02:20:22 | 5e532125af93f8360818c5c66d08188ddb59430414d20fa5efe8608e97a3c9a8 |
| 2 | 1 | MacBook-Pro-Uy | 02:21:16 | 786ce6a88f5409dd2f04dda98e8bbcb47db9f1a5ae504f5b123a9fbeb9742373 |
| 2 | 2 | mac-mini-aiko (the machine) | 02:21:22 | 3c8a34e18f5b6a4de72987d59ca73efb498f06174761069018253cb3127092ee |
| 2 | 3 | DGX Spark (spark-cd1b) | 02:21:32 | 63b9e3e5d19657e46d8a39fd98d5a3df137b47e45d92c21407b2e39996fbf3c0 |

## 3. Public beacons

| Phase | Beacon |
|---|---|
| 1 | drand, default chain, round 6561967, randomness cefb007b8599062640ea12855c53fa0bdd86236a734002dbcc3b6744eb5e0722 |
| 2 | drand, default chain, round 6561969, randomness bb24daf1bcb475f5f35c93f0e691f7fa82eee72167688dc01102c51112f527cb |

Each beacon was read after the last contribution of its phase. It re-reads on `https://api.drand.sh/public/<round>`.

## 4. Who holds what

| Object | Holder | Where |
|---|---|---|
| Randomness of each contribution (toxic waste) | nobody: it existed only in the memory of the machine's process, without a file, and vanished at its exit | none |
| Proof key `pk.bin` (3 610 953 bytes, SHA-256 bb196b32d1d9d06e965840d37ffdb8ddf9cbe7d4a42142e78083a79c2a9530d2) | the MacBook, mode 0600 | `~/.aiko-ceremonies/sanctions-v1/pk/`, OUTSIDE the repository |
| Contribution files of phases 1 and 2 (6.3 MB and 1.6 MB), journal | the MacBook | `~/.aiko-ceremonies/sanctions-v1/d/`, outside the repository. They hold no secret and can be published so others replay the verification. |
| Working folders of the mini and the Spark | erased at the end of the pass | re-read: `~/.aiko-ceremonie-sanctions` absent from both machines |
| Verification key, `verifier.sol`, manifest | the repository | `zk/sanctions/ceremonie-sortie/` |

Never a proof key nor randomness in git.

## 5. Published fingerprints

| Object | SHA-256 |
|---|---|
| Compiled constraint system (`ccsSha256`) | 0f7a1a10bc0e0fd18d0f02c410753626bbe4bf01f4f8ab782545fe3ba8513e66 |
| Verification key `vk.bin` | 602f39683b11a623de16e7062666ba5bc7bca5d5a1e026d6b55859be66e52599 |
| Generated `verifier.sol` | bd615771b6d43b558a68d6a6f8e22ad74cb1e8692594e01952d74065efeaf7ba |
| Ceremony binary darwin arm64 (MacBook, mini) | ab5a0f8eba1f0f47fb29e7d5263ad342a191f8269275250b5ebba3008b00cec1 |
| Ceremony binary linux arm64 (Spark) | ca0431fb2f04ef83e5aeaad052b2f61d4fd021588398bed0c08c39691ccd9e0a |
| Deployed verifier code (codehash), identical on Sepolia and Arbitrum Sepolia | 0xbda38b3cc03ba8266402c883b0b873de32c0cfe1fc41bcb8885cc348ab56bb20 |

The binaries are compiled by `ceremonie.sh` from `zk/sanctions/cmd/ceremonie`. The `prove-sanctions` tool refuses to prove if the circuit it compiles does not carry the manifest's `ccsSha256` fingerprint.

## 6. Verification

Each phase 1 and phase 2 contribution carries its proof of knowledge, verified by gnark's `VerifyPhase1` and `VerifyPhase2` at sealing time; an altered file makes the sealing fail. Measured on a trial ceremony (one bit changed): phase 1, `pairing mismatch`; phase 2, `point decompression failed`. To replay: take back the contribution files and the journal, run again `ceremonie commons` then `ceremonie sceller` with the same beacons, compare `vk.bin` to the fingerprint above.

Not done: the replay by a second independent machine was not executed.

## 7. What this ceremony does not claim

Neither production, nor independence of the contributors, nor audit. Any return to service with real stakes imposes a new ceremony with independent contributors, and a new verifier.
