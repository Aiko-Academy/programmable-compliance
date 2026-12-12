# WireLZ: complete wiring of a corridor adapter

`WireLZ.s.sol` sets, and reads back, the full LayerZero pathway of one corridor adapter: peer, send library,
receive library, ULN config on both libraries, executor, and enforced options. It covers the six steps of the
usual OFT wiring list, on both chains.

Before 2026-10-16 the corridor set only `setPeer`. The libraries, the ULN config and the options were the
LayerZero defaults. A default is not a security model: it can change, and nothing pins it.

## What is pinned

The values equal what was already effective, so the behaviour did not change. They are now set by the
application instead of inherited, with one exception: the optional DVN count of the live Arbitrum Sepolia receive
side (below). They are listed in `deployments/fx-corridor.json` under `wiring`:

- send and receive library: `SendUln302` and `ReceiveUln302` of each chain, set explicitly;
- ULN config: 2 confirmations, two required DVNs (LayerZero Labs and a second one, since 2026-10-20; one before), no
  optional DVN. As read on chain on 2026-12-12, the optional DVN count differs by side. Both send sides hold 255, an
  explicit "none", so that a future default optional DVN is not inherited. The Sepolia receive side holds 255 too
  (Sepolia block 12320970). The live Arbitrum Sepolia receive side holds 0, so it inherits LayerZero's default for
  optional DVNs (Arbitrum Sepolia block 337077884; the default held none that day). The tracker records this under
  `wiring.destination` as `receiveOptionalDVNCount: 0`, with its dated note; absent, the field means 255. The field
  is the number 0 or the number 255: `wiring-check.mjs` refuses any other value (exit 2) before any read.
  `wiring-check.mjs` and `check()` expect that count on the receive side and 255 on the send side. A new adapter pair
  is wired with 255 on both sides;
- executor and maximum message size (10,000 bytes);
- enforced options: `lzReceive` 500,000 gas on both chains, and `lzCompose` 4,500,000 gas on SEND_AND_CALL on the
  Sepolia side only (the return path has no composer).

Enforced options ADD to the caller's options: the executor sums the gas. A sender that repeats the same amounts
counts them twice, so the sender passes no options.

## Two ways to check

- `node scripts/demo/wiring-check.mjs` reads the chains with JSON-RPC only. No build, no key, no dependency. Exit
  code 1 if any value differs.
- `check()` in `WireLZ.s.sol` does the same from Foundry and reverts if any value differs.

Both read the raw value set by the application (`getAppUlnConfig`, `executorConfigs`), never the merged effective
value.

## Setting the values

`WireLZ.s.sol` is a Foundry script. It needs `forge-std` and the permissive `oapp` layer of LayerZero v2
(`OptionsBuilder`), mapped as `@layerzerolabs/lz-evm-oapp-v2/`. It declares the few types and interfaces of the
messaging libraries itself, so that nothing is imported from the source-available plumbing. It builds from the
repository root once the pinned dependencies are fetched:

```
node scripts/fetch-corridor-deps.mjs
FOUNDRY_PROFILE=lz forge build
```

The variables have no default: an unset or empty one is refused, naming it, because a default would silently read
the live pair. A malformed one is refused too, naming it and the form expected, never its value: neither a refusal
nor the trace forge prints of a failed run shows what the variable holds, so a secret pasted into the wrong variable
does not reach the terminal or a log. Each command below sets every variable its entry point requires:

- `LOCAL_ADAPTER`: the adapter on the chain being run, an address that holds code there (an address without code
  is refused by name); `REMOTE_ADAPTER`: its peer on the other chain (the zero address is refused by name);
- `EXTRA_REQUIRED_DVN`: the second required DVN, an address on the chain being run (see below);
- `ENFORCED_LZRECEIVE_GAS` and `ENFORCED_COMPOSE_GAS`: 500000 and 4500000, required on both chains (the compose
  amount is applied on the Sepolia side only), at most uint128;
- `RECEIVE_OPTIONAL_DVN_COUNT` (`check()` only): 255 or 0, the tracker's `receiveOptionalDVNCount` for that side, or
  255 when it is absent. `run()` does not read it: it writes 255 on both sides;
- `SIGNER` (`run()` and `handover()`): the adapter's owner. For `run()` it must also be the endpoint delegate; for
  `handover()` the delegate is `SIGNER` or already `NEW_OWNER` (see "Who controls the adapter"). The script refuses
  any other `SIGNER` before the first write, and broadcasts as `SIGNER`: pass `--sender` with the same address;
- `NEW_OWNER` and `HANDOVER_CONFIRM` (`handover()` only): the same address, typed twice.

forge loads a `.env` file lying at the top of the tree (the repository root, and the folder forge is run from) into
its environment when it starts. A variable typed on the command line keeps its typed value, but any other variable
the file carries is read as if it had been typed (`ALLOW_EOA_OWNER` or `NEW_OWNER`, for example), and a key it
carries is in the environment of the run. On the manual path below, no `.env` may lie there.

From the repository root, placeholders in angle brackets:

```
# check(): read only
LOCAL_ADAPTER=<adapter> REMOTE_ADAPTER=<remote adapter> EXTRA_REQUIRED_DVN=<second DVN> \
ENFORCED_LZRECEIVE_GAS=500000 ENFORCED_COMPOSE_GAS=4500000 RECEIVE_OPTIONAL_DVN_COUNT=<255 or 0> \
FOUNDRY_PROFILE=lz forge script scripts/wiring/WireLZ.s.sol:WireLZ --sig 'check()' --rpc-url <rpc>

# run(): a simulation without --broadcast
LOCAL_ADAPTER=<adapter> REMOTE_ADAPTER=<remote adapter> EXTRA_REQUIRED_DVN=<second DVN> \
ENFORCED_LZRECEIVE_GAS=500000 ENFORCED_COMPOSE_GAS=4500000 SIGNER=<signer> \
FOUNDRY_PROFILE=lz forge script scripts/wiring/WireLZ.s.sol:WireLZ --sig 'run()' --rpc-url <rpc> --sender <signer>

# run(): sets, the key passed by with-key.mjs, never on the command line
LOCAL_ADAPTER=<adapter> REMOTE_ADAPTER=<remote adapter> EXTRA_REQUIRED_DVN=<second DVN> \
ENFORCED_LZRECEIVE_GAS=500000 ENFORCED_COMPOSE_GAS=4500000 SIGNER=<signer> FOUNDRY_PROFILE=lz \
node scripts/with-key.mjs --key-file <key file> --key <NAME> -- \
  forge script scripts/wiring/WireLZ.s.sol:WireLZ --sig 'run()' --rpc-url <rpc> --sender <signer> --broadcast

# handover(): simulate first without the with-key.mjs line and --broadcast
LOCAL_ADAPTER=<adapter> REMOTE_ADAPTER=<remote adapter> EXTRA_REQUIRED_DVN=<second DVN> \
SIGNER=<signer> NEW_OWNER=<new owner> HANDOVER_CONFIRM=<new owner> FOUNDRY_PROFILE=lz \
node scripts/with-key.mjs --key-file <key file> --key <NAME> -- \
  forge script scripts/wiring/WireLZ.s.sol:WireLZ --sig 'handover()' --rpc-url <rpc> --sender <signer> --broadcast
```

`<NAME>` is the key's name in the key file, never `SIGNER`: `with-key.mjs` removes a variable named like a key.

For the live pair, the values are those of `wiring.source` (Sepolia) and `wiring.destination` (Arbitrum Sepolia) in
`deployments/fx-corridor.json`: `adapter`, `remoteAdapter`, the required DVN that is not LayerZero Labs, and
`receiveOptionalDVNCount`. The tracker's enforced option bytes encode the two gas amounts.

`run()` sets only what differs: the peer, the libraries, the config and the enforced options. A replay on a
conforming wiring broadcasts nothing. Run `check()` in a separate command after setting: inside `run()` the
read-back reads the simulated state.

Before `run()` on a new pair, run `check()` on the predecessor pair with the same values (the same second DVN and gas
amounts, and the predecessor's `receiveOptionalDVNCount`). It must report 0 discrepancy. If it does not, stop: the
values are not those of the live pathway.

Measured on 2026-10-16: before, the check reported 7 differences on Sepolia and 5 on Arbitrum Sepolia; after,
0 on both. On a fork, changing one value turned the check red on that line only, and `run()` made it green again.

The fork tests run `check()`, `run()` and `handover()` on forks of both chains at pinned blocks. They need an archive
RPC of each chain, and `--threads 1`: the tests set environment variables, which forge shares between its threads.

```
PC_RPC_11155111=<archive RPC of Ethereum Sepolia> PC_RPC_421614=<archive RPC of Arbitrum Sepolia> \
FOUNDRY_PROFILE=lz forge test --threads 1 --match-path 'test-layerzero/fork/WireLZ.t.sol'
```

## A second required DVN

Since 2026-10-20 the spec pins two required DVNs on both chains: LayerZero Labs and a second one (`dvn2`), in the send
and the receive ULN config (the list is sorted ascending, as the ULN requires). `EXTRA_REQUIRED_DVN=<address on the
chain being run>` is required, with no default: it sets the second one, and the zero address removes it. The same
logical DVN has a different address on each chain, so the variable is set per run. `check()` and `run()` must use the
same value.
Before choosing a DVN, quote it on the pathway: a DVN that does not serve the pathway reverts on
`getFee(dstEid, confirmations, sender, options)`, called from the send library.

## Who controls the adapter

The owner of the adapter is also its delegate. Either can replace the DVN set or the peer, which is enough to
forge messages and drain the lockbox. Until 2026-10-20 the deployer key held both on the two testnets. `check()` and `wiring-check.mjs`
report whether the owner is a contract, as a warning. `REQUIRE_CONTRACT_OWNER=true` (script) and
`--require-contract-owner` (reader) turn that warning into a failure, for production.

`handover()` moves the delegate, then the ownership, to `NEW_OWNER`. It refuses an address without code
(`ALLOW_EOA_OWNER=true` lifts that), the adapter itself, `REMOTE_ADAPTER` and the endpoint, and `HANDOVER_CONFIRM`
must repeat `NEW_OWNER`. Both moves are immediate, so a wrong address is final. After a handover, `run()` must be
signed by the new owner.

The two moves are two transactions. If the run stops after `setDelegate` is mined and before `transferOwnership`,
the delegate is already `NEW_OWNER` and the owner is still `SIGNER`: finish it by rerunning `handover()` with the same
variables (simulate first, then broadcast). The rerun reads that state on chain, skips `setDelegate` and sends
`transferOwnership` alone. `handover()` requires `SIGNER` to be the adapter's owner and accepts an endpoint delegate
that is `SIGNER` or already `NEW_OWNER`; any other delegate is refused before any write. Once the handover is complete
(`NEW_OWNER` is the owner), a rerun is refused and writes nothing. `run()` is not a way to finish it: it requires
`SIGNER` to be both owner and delegate.

Rehearsal done on 2026-10-20. On both testnets the delegate and the owner of each adapter are now a test Safe,
`0x1C3467fa81202766C949433b1131f2f3eA41B8B7` (Safe 1.4.1, same address on Ethereum Sepolia and Arbitrum Sepolia, two
signers, threshold 1). `handover()` was simulated, then broadcast, then read back in a separate command:
`check()` with `REQUIRE_CONTRACT_OWNER=true` exits 0, and `wiring-check.mjs --require-contract-owner` reports 0
difference. This is a rehearsal of the mechanism. The production multisig is not chosen yet, and a threshold of 1
with a demonstration key is not a production control. From now on `run()` has to be signed through this Safe.

## Checking the DVN against LayerZero's metadata

`wiring-check.mjs --check-dvn-metadata` reads LayerZero's public testnet DVN metadata
(`https://metadata.layerzero-api.com/v1/metadata/dvns?environment=testnet`) and fails when a required DVN is unknown,
deprecated, or flagged `lzReadCompatible`. A DVN that offers an lzRead variant has two addresses per chain; the
message pathway uses the one without that flag. If the metadata cannot be read the command exits 2, never 0.
On 2026-10-20 both required DVNs on both chains were read back from the chain and found to be the message variant.
