# Changelog of the pack

## French words inside names (2026-12-15)

- The surface gate's `french` rule judges names as well as words: each name of a tracked line (camelCase, snake_case,
  kebab-case, UPPER_SNAKE) is split into its words, and a French word glued into a name is refused like one in prose.
  Encoded data (KERI and CESR digests, base64 runs, EIP-55 addresses) is skipped whole by its shape. The exact names
  that the internal service and the deployed contracts still carry pass until their rename lands, and the same words
  stay refused anywhere else. A refusal still names the path, the line and the rule, never the word.

## The cross-chain corridor sources (2026-12-11)

- `test-layerzero/`: the corridor's contracts, deploy and wiring scripts and tests, built with `FOUNDRY_PROFILE=lz`
  against third-party code fetched at its pins (`scripts/corridor-deps.json`, `scripts/fetch-corridor-deps.mjs`); the
  tests that need LayerZero's own test harness are not published.
- `scripts/check-bytecode-corridor.mjs` compares the corridor contracts on Sepolia and Arbitrum Sepolia with that build
  (`deployments/corridor-reference.json`).
- Identifiers: the sample identifiers of the tests and examples were replaced by demonstration LEIs that GLEIF does not
  know (`vlei/sorties/preuve-lei-absents-gleif.json`); the surface gate refuses any LEI written in capitals that the
  tree has not proved absent (rule `real-lei`).
- CI: every action is pinned by its commit, and forge by its release (v1.8.5).

## Keys never on a command line (2026-12-11)

- `scripts/with-key.mjs`: runs a command with keys read by name from a key file (the user's, mode 600, not a link,
  in folders no one else may write); each key becomes an encrypted keystore in a private temporary folder, handed to
  Foundry through ETH_KEYSTORE and ETH_PASSWORD; only the addresses are printed.
- The surface gate refuses any tracked line that passes a private key or a mnemonic on a command line (rule
  `key-argv`); the deploy examples go through the helper.

## The toolkit and its operational runners (2026-12-11)

- `contracts/market/`: `MarketGate`, `MarketVenuePolicy`, `SignedPriceOracle`, `UnwrapMarketGate` and the
  `IMorphoBlue` interface, for case 2D (a repo settled through a gated Morpho Blue market). `UnwrapMarketGate` is the
  second mode: a market on the underlying tokens, the gate unwrapping on the way in and wrapping on the way out, the
  seized collateral of a liquidation included, in the same transaction as the party's leg. Deploy scripts:
  `scripts/DeployMarket.s.sol`, `DeployUnwrapMarket.s.sol`, `ReplaceMarketGate.s.sol`, `DeployStablecoinAssets.s.sol`,
  `DeployTokenisedMoney.s.sol`. The collateral wrapper is read from the tracker `COLLATERAL_TRACKER` names.
- Trackers: the sanctions registries, wrappers and verifiers on Sepolia, Arbitrum Sepolia and the SGD test network, the
  FX source and the foundation on Hoodi, the tokenised money of the Shared Ledger; the corridor trackers under
  `test-layerzero/deployments-leg/` (the corridor sources follow with the next generation of its wrappers).
- `examples/corridor-fx/`: the live pass launcher, the corridor reset and its plan, the pool recentering on the ECB rate,
  the two calibrations, the keepers of the sanctions root and of the vLEI wallet bindings, the reliance records and
  terms, the tracker updates. `update-tracking-passes.mjs` writes this repository's `deployments/fx-corridor.json` by
  default.
- The sanctions ceremony: `zk/sanctions/ceremony.sh`, `cmd/ceremony`, `ceremony-output/` (circuit manifest, verifier,
  verification key); the contributors are named by machine number.
- vLEI: the guide, the ignore rules, the mandate renewal test, the uv bootstrap lock, and the current ecosystem,
  orchestrator and attester.
- SDK: `commitment()` takes the binding domain of the policy installed on the wrapper, and the institution signature
  digest takes the verifier's own `DOMAIN_SEPARATOR()`, both read on chain by the caller (`bindingDomain`,
  `domain.separator`): a policy or a verifier deployed before the rename of 2026-10-12 keeps its earlier domain.
- Keys: the keepers read a key file only when it belongs to the user, has mode 600, is not a link and is ignored by
  git (inside the tree); an error names the variable, never the value. `update-tracking-passes.mjs` refuses a flag
  outside its usage.
- Names: the runner output lines start with `PC_` (`PC_TX=`, `PC_BALANCES=`, `PC_LIVE_PASS=`, `PC_FX_RESET=`,
  `PC_FX_ROUTE=`); the launcher reads `PC_ROOT`, `PC_LIVE_PASS_ARCHIVE`, `PC_LIVE_PASS_RUNNER`,
  `PC_LIVE_PASS_RETRY_PAUSE_MS` and `PC_FX_INIT`; the keepers need `KEY_FROM` (no default); the white paper is cited as
  the reference white paper.
- The pack version is unchanged (0.1.1): no deployed contract changed; the core contracts changed in comments only.

## Only what a public chain records (2026-12-11)

- A surface gate (`scripts/ci/check-surface.mjs`, rules in `scripts/ci/surface-rules.mjs` and `scripts/ci/surface-rules/`)
  judges every tracked file and every pushed commit; the commit-msg and pre-push hooks and the CI run it.
- Removed, because they only ran on a local chain or a fork: the two anvil examples (`examples/transfer`, `examples/repo`),
  the local run of the FX corridor (`examples/corridor-fx/run.sh`, `run.mjs`), the sanctions fixtures verified on a fork
  only, the example token with its ABIs and deploy script. The recorded passes on the public test networks stay.
- Removed: the demonstration film; a neutral cut may come back later.
- The pack version is unchanged (0.1.1): no deployed contract, published ABI of a deployed contract or tracker changed.

## Demonstration material (2026-11-16)

- `media/Cross-chain programmable compliance demonstration.mp4` replaced (3:49): the official LayerZero logo, from the
  LayerZero brand kit, on the corridor chip, on the label "delivers the message" and on the end card, in place of the
  symbol with the name set in the film's type. Nothing else in the film changed.
- The pack version is unchanged (0.1.1): no contract, ABI or tracker changed.

## Demonstration material (2026-11-15)

- `media/Cross-chain programmable compliance demonstration.mp4` replaced (3:49): the same run of 2026-11-13, a clearer
  opening for the session of 19 November; the README section follows the new film.
- The pack version is unchanged (0.1.1): no contract, ABI or tracker changed.

## Demonstration material (2026-11-14)

- `media/Cross-chain programmable compliance demonstration.mp4` (3:15), and a README section on what it shows.
- `examples/corridor-fx/live-result-2026-11-13-*.json`: the compliant pass behind the film's figures and three refusals of the
  same day (revoked credential, agent beyond its mandate, someone else's attestation), nothing sent for the refusals.
- The pack version is unchanged (0.1.1): no contract, ABI or tracker changed.

## 0.1.1 (2026-09-14)

- `PolicyWrapper` emits `Paused` and `Unpaused`; a service can read them as evidencing records.
- `scripts/Control.s.sol`: the Administrative Control as an idempotent runner.
- SDK: reread after write between two submissions (`synchronised`); a public provider spreads its calls over
  several nodes, and the one that answers after a receipt may not have seen the block.
- `scripts/TrustSigners.s.sol`: two Compliance Rules Engines side by side; the pack's institution verifier is
  set at the EIP-712 domain of the verifier in service, on the pack's registry where the active keys of the
  registry in service (public points reread from its log) and the second engine's key are copied.
- `mocks/TokenisedMoneyMarketFund.sol`, `scripts/DeployRepoAssets.s.sol`: the repo assets (a tokenised money
  market fund representation and its wrapper).

## 0.1.0 (2026-09-14)

- First pack: `PolicyManager`, `PolicyWrapper`, ERC-20 extractor, presence, binding, identity and verification
  policies, identity and credential registries, vLEI validator, signature and TEE verifiers, ZK verifier
  registry, two Groth16 verifiers (GPL-3.0).
- SDK `programmable-compliance-toolkit`: envelope, enrichment, `CheckProvider`, P-256 signed attestation,
  submission, records, links.
- Scripts `Deploy`, `DeployWrapper`, `Admit`, `DeployExampleToken`; `examples/transfer` against anvil;
  `verifier-bytecode.mjs` against Hoodi (four contracts identical to the code in service).
