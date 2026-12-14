// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {ILayerZeroComposer} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroComposer.sol";
import {IContextTransient} from "./IContextTransient.sol";
import {OFTComposeMsgCodec} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/libs/OFTComposeMsgCodec.sol";
import {IPolicyWrapper} from "../contracts/interfaces/IPolicyWrapper.sol";
import {IComplianceOFTAdapter} from "./IComplianceOFTAdapter.sol";

/// @title ReturnReceiver
/// @notice The return receiver of the FX corridor, deployed on the source chain (Sepolia). When a delivery is
///         refused at arrival, the composer sends its wEURX back over the bridge (`ArrivalComposerFX.returnToSource`):
///         the arrival adapter burns them and releases the EURX from its reserve, the source adapter releases the EURX
///         it held locked and credits it as wEURX to this contract. The source adapter only agrees to credit
///         a registered composer (`ComposerNotRegistered`): a payer is not one, hence this
///         receiver, registered on the source adapter, which delivers the wEURX to the original payer.
///
///         The delivery is gated by the policy of the source leg (transfer of the wEURX, attestation of the return
///         leg: the receiver is the `from`, the payer the `to`). If it refuses (expired attestation,
///         unidentified payer), the compose does not revert: the wEURX stays here and a `pending` entry
///         opens, which the payer (or the operator) settles with `claim` and a fresh attestation. No
///         funds therefore stay stuck in a compose queue.
///
///         This contract holds only what the source adapter credited to it, never chooses the payer
///         (read in the payload set by the arrival composer, whose identity is verified) and has no
///         other exit door.
contract ReturnReceiver is ILayerZeroComposer {
    uint256 private constant COMPOSE_MSG_OFFSET = 76;
    uint256 private constant PAYER_LEN = 20;

    address public immutable endpoint;
    IComplianceOFTAdapter public immutable adapter; // the source adapter
    IPolicyWrapper public immutable wrapper; // source wEURX
    address public immutable owner; // deployer: binds the composer, then operator of the settlement
    address public trustedComposer; // the arrival composer, the only admitted sender (set once)

    struct Pending {
        address payer;
        uint256 amount;
    }

    mapping(bytes32 guid => Pending) public pending;
    /// @notice Last delivery failure (the witness reads back the reason, not only the absence of delivery).
    bytes public lastFailure;

    event ReturnedToPayer(bytes32 indexed guid, address indexed payer, uint256 amountLD);
    event ReturnPending(bytes32 indexed guid, address indexed payer, uint256 amountLD, bytes reason);

    error OnlyEndpoint();
    error OnlyAdapter(address from);
    error OnlyOwner();
    error OnlySelf();
    error UntrustedSender(bytes32 composeFrom);
    error AlreadyBound();
    error NothingPending(bytes32 guid);
    error NotPayerOrOwner(address caller);

    constructor(address _endpoint, address _adapter, address _wrapper) {
        endpoint = _endpoint;
        adapter = IComplianceOFTAdapter(_adapter);
        wrapper = IPolicyWrapper(_wrapper);
        owner = msg.sender;
    }

    /// @notice Binds the trusted arrival composer. Once only: the two contracts reference each other
    ///         and cannot be built one before the other.
    function bindComposer(address composer) external {
        if (msg.sender != owner) revert OnlyOwner();
        if (trustedComposer != address(0)) revert AlreadyBound();
        trustedComposer = composer;
    }

    /// @dev Called by the endpoint (through its `lzCompose`) after the source adapter's credit. The payload:
    ///      payer (20 bytes) ++ attestation of the return leg (`abi.encode(AttestationItem[])`).
    function lzCompose(address _from, bytes32 _guid, bytes calldata _message, address, bytes calldata)
        external
        payable
        override
    {
        if (msg.sender != endpoint) revert OnlyEndpoint();
        if (_from != address(adapter)) revert OnlyAdapter(_from);
        bytes32 sender = OFTComposeMsgCodec.composeFrom(_message);
        if (sender != bytes32(uint256(uint160(trustedComposer)))) revert UntrustedSender(sender);

        uint256 amount = OFTComposeMsgCodec.amountLD(_message);
        bytes calldata payload = _message[COMPOSE_MSG_OFFSET:];
        address payer = address(bytes20(payload[:PAYER_LEN]));

        try this.pay(payer, amount, payload[PAYER_LEN:]) {
            adapter.recordDelivery(_guid, payer, amount);
            delete lastFailure;
            emit ReturnedToPayer(_guid, payer, amount);
        } catch (bytes memory reason) {
            lastFailure = reason;
            pending[_guid] = Pending(payer, amount);
            emit ReturnPending(_guid, payer, amount, reason);
        }
    }

    /// @dev The gated delivery, restricted to self so that the `try/catch` captures the revert.
    function pay(address payer, uint256 amount, bytes calldata attestation) external {
        if (msg.sender != address(this)) revert OnlySelf();
        IContextTransient(address(wrapper)).setContextTransient(attestation);
        wrapper.transfer(payer, amount);
    }

    /// @notice Settles a delivery left pending, with a fresh attestation (from = this contract, to = payer,
    ///         exact amount). The payer or the operator. A policy refusal reverts the call and leaves
    ///         the entry open.
    function claim(bytes32 guid, bytes calldata attestation) external {
        Pending memory p = pending[guid];
        if (p.amount == 0) revert NothingPending(guid);
        if (msg.sender != p.payer && msg.sender != owner) revert NotPayerOrOwner(msg.sender);
        delete pending[guid];
        IContextTransient(address(wrapper)).setContextTransient(attestation);
        wrapper.transfer(p.payer, p.amount);
        adapter.recordDelivery(guid, p.payer, p.amount);
        emit ReturnedToPayer(guid, p.payer, p.amount);
    }
}
