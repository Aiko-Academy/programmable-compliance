# Programmable Compliance Toolkit

Compliance as a detachable layer over a token: a Policy Wrapper holds the asset, a Policy Manager runs the
policies, and a transfer goes through only if the attached checks pass. This repository carries the Solidity
source of that layer, its tests, the exported ABIs, the on-chain deployment trackers and the notes that credit
the upstream projects (Chainlink ACE, GLEIF vLEI, LayerZero). It is meant to be read, compiled and verified by
institutional counterparties.

## The demonstration

The demonstration shows the toolkit on a payment that is cross-border,
cross-currency and cross-chain: a French financial institution sends 1000 EURX, a euro token, and an institution in Singapore
receives Singapore dollar tokens, on two test networks connected by LayerZero. It opens on one question: how can a ledger trust
the compliance checks of a payment that comes from another ledger? It answers in three parts: verifying the parties, applying
compliance requirements, and exchanging trusted information.

- Each institution performs its own checks. The data stays with the institution; only the proof is shared.
- Before any value moves, each institution checks who is on the other side with a verifiable LEI credential (vLEI): which
  institution, who may act for it, and whether this wallet is theirs. The credentials are test credentials under a test root,
  not GLEIF's.
- Just before the payment, a verification service that both ledgers recognise checks each credential and its status. It signs
  one attestation per party, for this payment only. Each ledger checks that signature, and accepts the attestation once, if it
  is less than one hour old.
- The paying institution signs the transaction. For each party, it attaches a proof that the party is not on the demo sanctions
  list. The chain does not screen any party: the institution screens, and the ledger checks the proof.
- On each ledger the Policy Wrapper holds the token and one proof per check; its Policy Manager verifies each proof before the
  token moves. The euro token is locked, and a LayerZero message carries the token's compliance passport to the other ledger;
  two independent networks on LayerZero (DVNs) must both confirm the message. A matching euro token, backed by a prefunded
  reserve, is then created on the Singapore ledger, swapped into Singapore dollar tokens on the best route, and the wrapper on
  that ledger checks the passport's proofs against its own rules, verifies the payee, then delivers. Each ledger records the
  credential it relied upon.
- If the counterparty is on a sanctions list, no proof can be made and nothing moves. The same outcome applies to a party
  without a credential, a revoked credential, an agent beyond its mandate, someone else's attestation, or a replay.
- To rely on credentials across borders, institutions need to know which issuers to trust: interoperable trust lists
  of recognised issuers, and supervisory confirmation that firms may rely on verified credentials, answer that need.
  Credentials support each institution's compliance checks. They do not replace them.

The figures come from the compliant pass of 2026-11-13, `examples/corridor-fx/live-result-2026-11-13-compliant.json`:
1000 EURX delivered as 1433.03 SGDX through the USD pivot, at 1.4330 SGD per EUR. The lock (Sepolia block 12127496) and the
mint on the arrival ledger (Arbitrum Sepolia block 328890232, transaction
`0x65496eaf98ae14132fbe145b303b4fbea319aeb6aa2d5a376044bde17b48143e`) are 80 seconds apart, by their block times. The
refusals of the same day sent no transaction and moved no funds: `live-result-2026-11-13-refusal-vlei.json` (a revoked
credential), `live-result-2026-11-13-agent-out-of-mandate.json` (an agent beyond its mandate) and
`live-result-2026-11-13-theft.json` (someone else's attestation). The required DVNs are read from the chain by
`node scripts/demo/wiring-check.mjs` (`deployments/fx-corridor.json`).

The map of the demonstration replays recorded passes for anyone; a live
pass is started from the platform by a signed-in operator. Both read the contracts of `deployments/fx-corridor.json`. All of
this runs on test networks, with a demo sanctions list and test credentials.

## Build and test in five minutes

Offline, no key, no network after the clone. It needs [Foundry](https://getfoundry.sh) and Node 18 or later.

```
git clone --recurse-submodules https://github.com/Aiko-Academy/programmable-compliance
cd programmable-compliance
forge build
forge test
```

Expected: the build succeeds and `forge test` ends with `62 tests passed, 0 failed, 0 skipped` (the figure of the
day this lot was prepared). The build uses `via_ir`: allow from a few seconds to a few minutes, depending on the machine and on whether the
compiler (solc 0.8.28) has to be downloaded.

Two more checks, both read only:

```
npm install                            # once: the scripts need ethers
node scripts/export-abi.mjs            # re-exports the ABIs of the contracts of this repository
node scripts/verifier-bytecode.mjs     # compares the compiled code to the contracts in service on Hoodi (needs a network)
```

`scripts/verifier-bytecode.mjs` says, contract by contract, whether the compiled runtime code equals the code on
chain, and it never rounds a difference to a match. Today it reports 2 identical (`ComplianceKeyRegistry`,
`ZkCheckRegistry`) and 2 different (`RequiredChecksPolicy`, `EnvelopeBindingPolicy`, deployed under the name
`LegBindingPolicy`): the code in service was compiled from an earlier version whose revert messages, and for the
binding policy the `BINDING_DOMAIN` constant, carried an earlier name. `deployments/hoodi-reference.json` records
this.

Read-only replays of the demonstration on the public test networks need only Node 18 or later, a network connection and no key:

```
node scripts/ci/tous.mjs --rapide          # offline: fingerprints, licences, tracker schema (about 1 second)
node scripts/demo/wiring-check.mjs         # the LayerZero pathway read back from both chains (about 3 seconds)
node scripts/demo/corridor-fx-e2e.mjs      # every demonstration transaction re-read live (about 25 seconds)
```

Expected: the first prints `surface propre` and `aucun refus`; the second ends with `0 difference`; the third ends with
`result : every check was made and passed` and exit code 0. Exit code 3 means a check could not be made because an
endpoint did not serve old blocks: pass your own node with `--rpc-sepolia` and `--rpc-arbitrum`. Details and the meaning
of each check: `RUNBOOK.md`.

## What the toolkit is

The atom is a compliant transfer of a wrapped token:
`wrap? -> setContext(attestation) -> transfer/transferFrom gated by the Policy Manager -> unwrap?`.
A use case is a composition of atoms. The toolkit composes four bricks, none imposed: the Policy Wrapper (compliance as
a detachable layer over an immutable asset), the Chainlink ACE compliance-engine model, vLEI (GLEIF) organisational
identity, and LayerZero as the cross-chain transport. On the FX corridor, vLEI credentials are verified off chain on a
test ecosystem (a test root, not GLEIF) and an attestation bound to the transfer, carrying the reliance terms it is
invoked under, is verified on chain before value moves. The cross-currency pivot is the Cross-Border Payment
Orchestrator (PvP), described by reference only: no ABI, interface or tracker for it is part of this repository.

| path | content | licence |
|---|---|---|
| `contracts/` | `PolicyWrapper`, `PolicyManager`, the ERC-20 extractor, the policies (presence, binding, identity, verification), the identity and credential registries, the signature and TEE verifiers, the ZK verifier registry | AGPL-3.0 |
| `contracts/interfaces/` | `IPolicy`, `IPolicyManager`, `IPolicyWrapper`, `ComplianceTypes` | AGPL-3.0 |
| `contracts/market/` | case 2D, a repo settled through a Morpho Blue market: `MarketGate` and `UnwrapMarketGate` (the gate, on wrapper tokens or on their underlying), `MarketVenuePolicy`, `SignedPriceOracle`, the `IMorphoBlue` interface | AGPL-3.0 |
| `contracts/mocks/` | demonstration tokens: `TokenisedMoneyMarketFund` (a tokenised money market fund with an issuer role and a fund manager role), `RepresentedStablecoin` | AGPL-3.0 |
| `contracts/verifiers-zk/` | two example Groth16 verifiers generated from circuits under GPL | GPL-3.0, separate module |
| `test/` | Foundry tests, including the whole pipeline with P-256 signatures produced in the test | AGPL-3.0 |
| `abi/` | ABIs. Those of the contracts `scripts/export-abi.mjs` lists are re-exported by it and match `MANIFEST.json`; the cross-chain corridor contracts are built from `test-layerzero/` and compared with the chain (`RUNBOOK.md`) | data |
| `deployments/` | on-chain trackers; addresses are read from the chain, never invented | data |
| `scripts/` | the deploy scripts (`Deploy*.s.sol`, `ReplaceMarketGate.s.sol`, `Admit.s.sol`, `Control.s.sol`, `TrustSigners.s.sol`), `with-key.mjs` (signs with keys read by name, never on a command line), `export-abi.mjs`, `verifier-bytecode.mjs` and `check-bytecode-corridor.mjs` (deployed code against source), `fetch-corridor-deps.mjs` (the corridor's pinned third-party code), and the offline gates in `scripts/ci/` | AGPL-3.0 |
| `sdk/` | TypeScript SDK `programmable-compliance-toolkit` | AGPL-3.0 |
| `examples/` | `corridor-fx/` holds the operational runners of the cross-chain FX corridor (the live pass and its launcher, the reset, the pool calibration and recentering, the keepers of the sanctions root and of the vLEI bindings, the tracker updates) and its recorded results, all on public test networks | AGPL-3.0, results as data |
| `test-layerzero/` | the cross-chain FX corridor: its contracts (wrappers, adapters, composer, return receiver, policies), deploy and wiring scripts and tests, built with `FOUNDRY_PROFILE=lz`; `deployments-leg/` holds the corridor trackers the runners read. The tests that need LayerZero's own test harness are not here | MIT, trackers as data |
| `vlei/`, `zk/` | the vLEI verification tooling (test ecosystem) and the sanctions circuit, its prover and its demonstration ceremony (`zk/sanctions/ceremony-output/`) | AGPL-3.0 |
| `scripts/demo/`, `scripts/wiring/` | read-only replays on the public test networks, and the complete LayerZero wiring of a corridor adapter with its read-back | AGPL-3.0 or MIT, per file |
| `docs/` | SDK notes and test vectors | AGPL-3.0 |
| `references/` | upstream projects credited by reference, under their own licence | upstream |
| `MANIFEST.json` | sha256 and licence of every ABI, interface, tracker and reference; the offline gate recomputes them. Source files carry their SPDX header | |

The Policy Wrapper makes the asset agnostic (any token, even immutable or foreign, can be governed without being
re-issued). The Chainlink ACE compliance-engine model and the vLEI organisational identity are credited by
reference (`references/`), never copied.

## Dependencies

Two submodules, pinned: `lib/openzeppelin-contracts` at v5.6.1 and `lib/forge-std` at v1.16.2.
`git clone --recurse-submodules` fetches them; after a plain clone, run `git submodule update --init`.

The cross-chain corridor (`test-layerzero/`) builds against third-party code this repository does not carry. Each
pin is in `scripts/corridor-deps.json`: LayerZero-v2 at commit `7da76840e41dc593d3c2007ce35b911b1d816b4b`, the npm
tarballs of `@openzeppelin/contracts` 4.9.5 and `solidity-bytes-utils` 0.8.1 by their sha256. Fetch and prove them,
then build:

```sh
node scripts/fetch-corridor-deps.mjs       # into ignored lib/ folders; --check reads without fetching
FOUNDRY_PROFILE=lz forge build && FOUNDRY_PROFILE=lz forge test --no-match-path 'test-layerzero/fork/*'   # the fork tests need archive RPCs in PC_RPC_11155111 and PC_RPC_421614
PC_RPC_11155111=<archive> PC_RPC_421614=<archive> FOUNDRY_PROFILE=lz forge test --threads 1 --match-path 'test-layerzero/fork/*'   # the fork tests, one thread
```

## How to verify

1. Reproducibility (offline). `node scripts/ci/check-handoff.mjs` recomputes the sha256 of every ABI, interface, tracker and reference against
   `MANIFEST.json`, rejects any undeclared file under `abi/`, `interfaces/` and `deployments/`, any non-whitelisted or non-redistributable licence, any tool trace and
   any invented address (zero, or uniform-case where an EIP-55 checksum is expected).
2. Bytecode against source (on chain). `node scripts/verifier-bytecode.mjs` and `RUNBOOK.md` compare the deployed
   runtime code at each address to the compiled artifact over an RPC endpoint. This step joins the chain and is kept
   out of the fast gate.

Enable the gates once per clone: `git config core.hooksPath .githooks`. `pre-push` then runs the offline gate and
`commit-msg` keeps commit messages free of tool traces.

## Chains

Trackers follow the chain id in their file name (for example `560048` is the public test network used for the
reference deployment). Each ledger is distinct; interoperability moves no asset between them.

## Licensing

The contracts, tests and scripts are under **AGPL-3.0** (`LICENSE`). The two Groth16 verifiers in
`contracts/verifiers-zk/` are generated from circuits published under **GPL-3.0** and stay under it
(`contracts/verifiers-zk/LICENSE`); the rest of the repository reaches them only through the `IZkVerifier`
interface, so an integrator can install their own verifiers without taking that licence. The cross-chain FX corridor sources in `test-layerzero/` are our own permissive code, under **MIT**.
LayerZero is consumed through its permissive messaging layer, fetched at its pinned commit and never copied here. The per-file licence is
recorded in `MANIFEST.json`. No file here is under a non-redistributable licence (BUSL-1.1, LZBL-1.2,
UNLICENSED).

## Contributing

External contributions are closed. Report a problem in an issue.
