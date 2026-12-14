# Corridor FX : replay of a failed LayerZero message

Internal (workshop). Written on 2026-10-18 (lot 7 of the hardening prompt). Target: the Sepolia and Arbitrum Sepolia demos.

## What the supervision sees

`node examples/corridor-fx/lz-guard.mjs --textfile <path>` reads the corridor's two channels (tracker
`fx-corridor.json`) and writes two counters in Prometheus text format.

| counter | meaning | threshold |
|---|---|---|
| `pc_lz_pending_messages` | messages received by the endpoint but not executed (`inboundNonce` minus `lazyInboundNonce`) | anything above 0 blocks the channel |
| `pc_lz_receive_alerts` | `LzReceiveAlert` events towards the OApp over the block window | an old and replayed event stays visible: read the cause, not only the counter |

Exit code 1 if either is non-null. The RPCs read by name in `.env.local` (`PC_ENV_DIR` from a worktree).

## Who replays, with what

Replaying is permissionless: any address calls the endpoint, there is no role to obtain.

| failed step | call | gas and value |
|---|---|---|
| `lzReceive` (reception or source adapter) | `endpoint.lzReceive(origin, receiver, guid, message, extraData)` | at least 1 380 000 (measure of 2026-10-17: 919 673 needed, 1.5 margin) |
| `lzCompose` (composer, return receiver) | `endpoint.lzCompose(from, to, guid, index, message, extraData)` | at least 7 000 000 (replayed at 7 M, OutOfGas at 3.5 M) |

The `origin`, the `guid` and the `message` read in the `LzReceiveAlert` event (or `ComposeSent` for a compose).
Replaying with the original send's gas reproduces the failure: the replay gas is chosen, it is not inherited.

## Prevent

- A return whose options carry less than the floor is refused by `returnToSource` (`GasBelowMinimum`, with the
  figures). The floor is an immutable value of the composer (`minReturnReceiveGas`, `minReturnComposeGas`).
- An outbound send takes its options from the adapter's enforced options (`WireLZ`): re-read `WireLZ.check()` after
  any change of the policy's gas (the lot 6 sanctions proof will add gas to the compose).
- A compose from elsewhere than the endpoint, or from an OApp other than the adapter, is refused before any state
  change (`OnlyEndpoint`, `OnlyAdapter`), witnesses `ComposerGuards.t.sol`.

## Limit

The guard observes, it does not replay. A stored message blocks the channel until an address replays or
ignores it (`skip`, reserved to the OApp's delegate). This runbook was played only on the cycle 1 return case.
