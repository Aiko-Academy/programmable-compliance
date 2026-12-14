# Corridor FX : the composer's trust boundary

Internal (workshop). Lot 1 of the hardening prompt, 2026-10-18. Purpose: state what is not controlled between
the arrival of the wEURX and the delivery of the wSGDX, why it is tenable, and what it would take to close it.

## The hole, as it is

During an `lzCompose`, the composer `ArrivalComposerFX` executes four actions in order: it unwraps the wEURX into
EURX (`withdrawTo`, the PBM gate without control), it exchanges the EURX for SGDX on the Uniswap V3 pool, it wraps the
SGDX (`depositFor`, without control), then it delivers the wSGDX to the beneficiary. Only the last action goes through the
compliance pipeline. Between the first and the last, the asset is a free underlying token at the composer, and
the pool applies no control: any address could trade there. This is the owner's choice
(2026-10-18): the pool stays in EURX and SGDX underlyings.

## Why it is tenable : the invariant and its proof

Invariant: at the end of each `lzCompose`, either the beneficiary holds wSGDX and the pool received the EURX (the
composer keeps only the surplus beyond `maxOut`, recorded by message identifier), or nothing moved
(pool still, the whole value in wEURX at the composer, refusal recorded and returnable).

| guarantee | mechanism | witness |
|---|---|---|
| all or nothing | the four actions are in a single `swapAndDeliver` call, reserved to the composer itself and under `try/catch`: a policy refusal undoes the swap | fuzz `testFuzz_delivery_atomic_all_or_nothing` (256 runs, two routes, rate of 80 to 120 %, valid or unknown beneficiary), both branches reached |
| no underlying stays | the composer ends at zero in EURX, USDX and wSGDX; only the surplus SGDX stays, sweepable to a fixed sink | same fuzz |
| no open approval | the router's approval is exactly the exchanged amount, consumed in full | same fuzz (mutation `+1` seen red) |
| the router is fixed | immutable address placed at construction, two routes only, no free path provided by the caller | `test_unknown_route_refused_and_nothing_moves` |
| origin of the compose | `lzCompose` accepts only the endpoint, and only for the reception adapter | `test_compose_from_elsewhere_than_the_endpoint_or_the_adapter_is_refused` |
| reentrancy | guard on `lzCompose`, `returnToSource`, `sweepSurplus`, `executeRescue`; `swapAndDeliver` is reserved to itself | code review, no written attack witness |
| funds of a refusal | returned to the payer by the bridge, or taken out by the compliance role after a delay, never twice | `test_rescue_*`, `test_double_return_is_refused` |

Mutations seen red: removal of the `try/catch` (the fuzz fails on the refusal surfacing), approval left open (the
fuzz fails on the allowance), swallowing of the delivery refusal (the fuzz fails on the wSGDX staying at the composer).

## What the invariant does not cover

- The price. The pool is spot and manipulable; the guardrail of lot 5 (signed quote, floor derived from the
  reference) bounds the beneficiary's delivery, it does not prevent a third party from trading in the pool.
- The liquidity: an uncontrolled third party can provide or withdraw pool liquidity, which moves the rate.
- A pool without access control stays a place where SGDX and EURX circulate outside the compliance perimeter. The
  underlying tokens are demonstration TokenReps, not central bank money.
- A compose that runs out of gas dies before writing anything: the message stays stored (lot 7, guard and runbook).

## To close the hole

A permissioned pool, in the manner of the Uniswap v4 pools announced on 2026-07-23: the pool checks an
authorisation list held by the issuer before each exchange and before each liquidity position. This supposes
changing pool (v4 hook) and moving the liquidity; it is not done here. Unlike compliance inside the
token (ERC-3643), the wrapper is justified because the underlying token is immutable.
