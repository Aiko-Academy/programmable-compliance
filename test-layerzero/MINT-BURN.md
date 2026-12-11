# Mint/burn variant of the adapter (specification, 2026-10-17)

Status: code and tests delivered, not deployed (a second adapter pair changes what LayerZero reads: the owner's confirmation is required).

## What changes

| | lock/release (`ComplianceOFTAdapter`) | mint/burn (`ComplianceMintBurnOFTAdapter`) |
|---|---|---|
| base | `OFTAdapter` | `OFTCore` (the repository does not carry `MintBurnOFTAdapter`: it lives in devtools `oft-evm`) |
| debit | gate, then `withdrawTo` (lock) | gate, then `burn` |
| credit | `depositFor` from the prefunded reserve | `mint` to the registered composer |
| conservation | source lock + arrival reserve = prefunding | total supply of the two chains = constant |
| prefunded reserve | yes | no |
| return of a refusal | the arrival burns, the source releases | the arrival burns, the source mints |

Identical: `IComplianceOFTAdapter` (composers, setComposer, inboundComposer, inboundAmount, recordDelivery, composePayloadFor, policyWrapper, underlyingToken), the `Inbound` trace set after the action, `deliverFrom`.

## Proofs

The tests run on LayerZero's in-memory test harness, so they are kept outside this repository (the harness is not
published under a licence that allows it here). Four tests: constant supply after delivery (and the burn visible before it), refusal by a composer not admitted (nothing minted, value burned in transit), return (constant supply), mint and burn roles reserved to the adapter. Seen red by mutation: mint without burn, partial burn (-1 wei), extra mint (+1 wei).

## Prerequisites before any deployment

1. The wrapped token must expose `mint` and `burn` reserved to the adapter. `PolicyWrapperOZ4` has neither: it needs either a dedicated token, or roles added to the wrapper, or minting the underlying then wrapping it. A choice to settle.
2. An arrival composer already admitted is not enough: the current FX composer assumes a released EURX reserve (`withdrawTo` of the wEURX into EURX). In mint/burn, the minted wEURX unwraps against an underlying that must exist: add the minting of the underlying, or keep the reserve.
3. Announce the second adapter pair on the LayerZero side.
