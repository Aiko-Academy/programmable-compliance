// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {ILayerZeroEndpointV2} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {IContextTransient} from "./IContextTransient.sol";
import {ILayerZeroComposer} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroComposer.sol";
import {OFTComposeMsgCodec} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/libs/OFTComposeMsgCodec.sol";
import {IPolicyWrapper} from "../contracts/interfaces/IPolicyWrapper.sol";
import {IComplianceOFTAdapter} from "./IComplianceOFTAdapter.sol";

/// @title ArrivalComposer
/// @notice The reference arrival composer of the witness (and the shape that the Orchestrator, open item 3,
///         will take once deployed): the third party that the source names in the message's `sendTo`, and that the adapter
///         credits at arrival (`_credit` wraps the prefunded underlying to it). It then receives
///         the compose and delivers to the final beneficiary, gated by the local policy.
///
///         Path measured on 11 October, not read in a documentation: the real endpoint (MessagingComposer.sol)
///         does not call a `setContext` then a `compose` on the third party. It queues the message with
///         `sendCompose` (OFTCore `_lzReceive`, index 0), then the executor calls
///         `endpoint.lzCompose(from, to, guid, index, message, extra)`, which calls the standard interface
///         `ILayerZeroComposer.lzCompose(from, guid, message, executor, extra)` on the third party, in a
///         transaction separate from the arrival. This contract implements that interface.
///
///         The recomposed message (`OFTComposeMsgCodec`): nonce 8, srcEid 4, amountLD 32, composeFrom 32
///         (= the source payer, `msg.sender` of the send, not the beneficiary), then our payload
///         (`composePayloadFor`): beneficiary 20 ++ arrival attestation. The final beneficiary lives
///         only in our payload (measured on 11 October: the upstream message does not carry it; `composeFrom` carries
///         the source payer). Hence the offset 76 for the payload, and 20 for the beneficiary.
///
///         Here, compliance: the travelling attestation is set in context on the wrapper (under the address of the
///         composer, the holder of the transfer that will consume it), then a `transfer` to the
///         beneficiary is played: the movement goes through the Policy Manager's `run(Payload)`, with this attestation
///         as context. `transfer` is used (gated by the composer's context), not a `transferFrom` from
///         self to self (which would need an allowance of the composer on itself): the extractor draws the
///         same pair from it (from = the composer, to = the beneficiary), so the attestation binds the same way. A policy
///         refusal leaves everything in place (the wrap in the composer's custody, the underlying locked
///         on the source side, the adapter's `inbound` trace not consumed) and is read back in `lastRefusal`.
contract ArrivalComposer is ILayerZeroComposer {
    /// @dev Layout of the compose message (OFTComposeMsgCodec): nonce 8 + srcEid 4 + amountLD 32 + composeFrom
    ///      32 = 76, then our payload. The beneficiary is the first 20 bytes of our payload.
    uint256 private constant COMPOSE_MSG_OFFSET = 76;
    uint256 private constant BENEFICIARY_LEN = 20;

    ILayerZeroEndpointV2 public immutable endpoint;
    IPolicyWrapper public immutable wrapper;
    IComplianceOFTAdapter public immutable adapter;

    /// @notice Last policy refusal read on a delivery (the witness reads it back; once deployed, it is a signal
    ///         for the Orchestrator, not an automatic return path).
    bytes public lastRefusal;

    event Delivered(bytes32 indexed guid, address indexed beneficiary, uint256 amountLD);
    event Refused(bytes32 indexed guid, address indexed beneficiary, uint256 amountLD, bytes reason);

    error OnlyEndpoint();
    error OnlyAdapter(address from);

    constructor(address _endpoint, address _wrapper, address _adapter) {
        endpoint = ILayerZeroEndpointV2(_endpoint);
        wrapper = IPolicyWrapper(_wrapper);
        adapter = IComplianceOFTAdapter(_adapter);
    }

    /// @dev Called by the endpoint (through its `lzCompose`, played by the executor), after the arrival. `_from` is
    ///      the OApp that queued the compose: our adapter. Both are asserted.
    function lzCompose(
        address _from,
        bytes32 _guid,
        bytes calldata _message,
        address, /*_executor*/
        bytes calldata /*_extraData*/
    ) external payable override {
        if (msg.sender != address(endpoint)) revert OnlyEndpoint();
        if (_from != address(adapter)) revert OnlyAdapter(_from);

        uint256 amountLD = OFTComposeMsgCodec.amountLD(_message);
        bytes calldata payload = _message[COMPOSE_MSG_OFFSET:];
        address beneficiary = address(bytes20(payload[:BENEFICIARY_LEN]));
        bytes calldata attestation = payload[BENEFICIARY_LEN:];

        IContextTransient(address(wrapper)).setContextTransient(attestation);
        try wrapper.transfer(beneficiary, amountLD) {
            adapter.recordDelivery(_guid, beneficiary, amountLD);
            delete lastRefusal;
            emit Delivered(_guid, beneficiary, amountLD);
        } catch (bytes memory reason) {
            lastRefusal = reason;
            emit Refused(_guid, beneficiary, amountLD, reason);
        }
    }
}
