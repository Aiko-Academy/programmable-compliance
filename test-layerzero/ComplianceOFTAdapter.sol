// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IContextTransient} from "./IContextTransient.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Origin} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {OFTAdapter} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/OFTAdapter.sol";
import {OFTMsgCodec} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/libs/OFTMsgCodec.sol";
import {IPolicyWrapper} from "../contracts/interfaces/IPolicyWrapper.sol";
import {ContextStaging} from "./ContextStaging.sol";
import {IBeneficiaryGate} from "./BeneficiaryMirrorGate.sol";
import {SendParam} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/interfaces/IOFT.sol";

/// @title ComplianceOFTAdapter
/// @notice The cross-chain hook point decided on 2026-10-09 (note "cross-chain LayerZero and Policy
///         Wrapper", open item 1): an OFTAdapter whose `innerToken` is the Policy Wrapper, with the
///         `_debit`/`_credit` override that calls the PolicyManager on the ACE hook pattern.
///         Compliance does not live here: the gating (what authorises a movement) is played by the Policy
///         Wrapper itself, `run(Payload)` by the Policy Manager, as on every leg of the demo; the
///         adapter's role is the GATE, not the decision.
///
///         Source (`_debit`): two steps, in order. First the gating: the payer (the holder who has
///         put its attestation in `setContext`) has approved the adapter; `transferFrom` from the payer to the
///         adapter's custody goes through the Policy Manager's `run`, and the payer's policy decides. Then
///         the lock: the adapter (holder of the wrap it has just received) calls `approve` then `depositFor`
///         on itself: the wrap held by the adapter is turned into underlying locked in the
///         wrapper (the PBM gate, ungated: the wrapper's irreducible function, not a usage
///         movement). The underlying enters the wrapper; the wrapped reserve holds through the two
///         custodies, not through the message.
///
///         Destination (`_credit`): the amount arrives in the CUSTODY of the registered composer
///         (`setComposer`), not at the beneficiary. The adapter refuses any arrival to a third party it
///         has not admitted: `ComposerNotRegistered`, `lzReceive` reverts, the queue stays (the upstream rule,
///         measured). The composer, called by the endpoint (`lzCompose`, measured on 11/10 on the
///         pinned commit: the queue sits under the adapter, the call plays at the third party), puts the
///         travelling attestation in context ON ITS OWN ADDRESS, approves the adapter, then asks for `deliverFrom`:
///         the adapter plays `transferFrom(thirdParty, beneficiary)` GATED by the local arrival policy
///         (the `from` the extractor reads is the third party: an infrastructure address, exempted at set-up,
///         see the IdentityGatedPolicy note). A policy refusal does not deliver, returns nothing, leaves the custody
///         in place and the `inbound` trace unconsumed.
///
///         Refused leg and return path: open item 3, the Orchestrator. The register
///         `inboundComposer`/`inboundAmount` leaves the trace for that step, nothing more. The contract
///         holds no role on the wrapper, can return nothing on its own, and does not move without the
///         gate.
///
///         What this contract IS NOT: the first-class hook that CCIP provides (`AdvancedPoolHooks`).
///         LayerZero does not offer it; this is the only place where the substitution requires us to write the
///         hook point, and it is here, under MIT, on the `oapp` layer of the pinned building block. The LZBL
///         plumbing (endpoint, ULN, DVN, executor) is not imported, not even seen.
///
///         Measured caution, twice: a `verifyPackets` on an empty queue runs the loop zero times and
///         proves nothing. The witness rereads the balances at both ends, and a refusal is proved by a balance
///         that has not moved, never by the absence of an error.
contract ComplianceOFTAdapter is OFTAdapter, ContextStaging {
    using SafeERC20 for IERC20;
    using OFTMsgCodec for bytes;

    /// @notice An arrival, or a requested delivery, whose third party is not registered.
    error ComposerNotRegistered(address to);

    /// @dev The composers admitted to receive an arrival and to request a delivery (set up, not guessed).
    mapping(address => bool) public composers;

    /// @dev What has arrived and waits: guid => (composer, amount). The return path (open
    ///      item 3) builds on it; here, the trace.
    mapping(bytes32 guid => address composer) public inboundComposer;
    mapping(bytes32 guid => uint256 amountLD) public inboundAmount;

    /// @notice Beneficiary check BEFORE the debit (work package 9). Zero address = no check at the source.
    address public beneficiaryGate;

    event BeneficiaryGateSet(address indexed gate);
    event ComposerSet(address indexed composer, bool allowed);
    event Inbound(bytes32 indexed guid, address indexed composer, uint256 amountLD);
    event Delivered(bytes32 indexed guid, address indexed composer, address indexed beneficiary, uint256 amountLD);

    /// @dev The underlying held as a prefunded reserve and released on arrival. Read once from the wrapper:
    ///      `IPolicyWrapper` does not declare `underlying()` (served by ERC20Wrapper, not virtual), but
    ///      `PolicyWrapperOZ4` exposes it as public, hence the small local interface.
    address private immutable _underlyingToken;

    constructor(address wrapper, address _endpoint, address _delegate) OFTAdapter(wrapper, _endpoint, _delegate) {
        _underlyingToken = IWrapperUnderlying(wrapper).underlying();
    }

    /// @notice The underlying the adapter keeps in reserve and releases on arrival (for the set-up and the witness).
    function underlyingToken() external view returns (address) {
        return _underlyingToken;
    }

    // ── set-up settings ───────────────────────────────────────────────────────────────────────────────

    function setBeneficiaryGate(address gate) external onlyOwner {
        beneficiaryGate = gate;
        emit BeneficiaryGateSet(gate);
    }

    /// @dev The final beneficiary opens `composeMsg` (20 bytes: the composer's payload, 1:1 as in FX). The check
    ///      plays here, while the message is built, hence also in `quoteSend`: a send to a beneficiary
    ///      that will not pass is refused before any lock, and the revert undoes the debit if it had happened.
    function _buildMsgAndOptions(SendParam calldata _sendParam, uint256 _amountLD)
        internal
        view
        virtual
        override
        returns (bytes memory message, bytes memory options)
    {
        address gate = beneficiaryGate;
        if (gate != address(0)) {
            IBeneficiaryGate(gate).requireValid(
                msg.sender, _amountLD, OFTMsgCodec.bytes32ToAddress(_sendParam.to), _sendParam.composeMsg, _sendParam.oftCmd
            );
        }
        return super._buildMsgAndOptions(_sendParam, _amountLD);
    }

    /// @notice The wrapped wrapper's gate, for the set-up (selectors, policies) and for the composer.
    function policyWrapper() external view returns (address) {
        return address(innerToken);
    }

    /// @notice Admit or remove a delivery composer (the beneficiary's agent, then the Orchestrator).
    function setComposer(address composer, bool allowed) external onlyOwner {
        composers[composer] = allowed;
        emit ComposerSet(composer, allowed);
    }

    // ── hook points, on the ACE hook pattern ──────────────────────────────────────────────────────────

    /// @dev Gated by the payer's policy, then locked in the wrapper through the PBM gate.
    function _debit(address _from, uint256 _amountLD, uint256 _minAmountLD, uint32 _dstEid)
        internal
        virtual
        override
        returns (uint256 amountSentLD, uint256 amountReceivedLD)
    {
        (amountSentLD, amountReceivedLD) = _debitView(_amountLD, _minAmountLD, _dstEid);
        IPolicyWrapper w = IPolicyWrapper(address(innerToken));
        // The gating: the HOLDER's policy, with ITS attestation in context (deposited at the counter by `stageContext`,
        // OFTCore line 182: `_from` = msg.sender of the send, the holder; measured on 11/10). The object of the
        // movement stays the payer's custody (`from` of the transfer = _from, the rightful owner), and it is the
        // PAYER who names the holder through its allowance. The travelling proof reads on both sides of the
        // Payload: `from` (the payer, the rightful owner) and `to` (the gate). Here the gate is the adapter.
        // Pack direction (aligned on 2026-10-18): the context is read at the wrapper's CALLER, here the adapter.
        // The holder deposits its attestation through `stageContext`, the adapter sets it on the wrapper and
        // consumes it in the same step.
        IContextTransient(address(w)).setContextTransient(_takeStaged(_from));
        w.transferFrom(_from, address(this), amountSentLD);
        // The lock: the adapter's wrap becomes underlying locked in the wrapper (PBM gate,
        // ungated: the wrapper's irreducible function, not a usage movement). The gate is
        // `withdrawTo`: the adapter BURNS the wrap it holds, the underlying LEAVES the wrapper for the
        // adapter's custody, where it waits for the return leg (measured on 11/10: `depositFor` was a
        // gate the wrong way round: it pulls underlying the adapter does not have, and leaves the wrap with
        // the adapter, where it is worth nothing at the destination). The wrapper's total holds: the underlying
        // is there, the value has left the payer and waits.
        w.withdrawTo(address(this), amountSentLD);
    }

    /// @dev The RELEASE from the prefunded reserve (the model the owner chose: OFTAdapter
    ///      lock/release, NOT a mint/burn OFT). The amount arrives AT THE registered COMPOSER, not at
    ///      the beneficiary; delivery to the beneficiary will play at compose time, GATED, by the composer.
    ///      The arrival step is UNGATED (measured on 11/10, rule 9: the network's entry gate
    ///      credits without proof, because verifying the upstream leg IS the network's work, and
    ///      the destination adapter carries NO proof from the distant payer; the travelling attestation is
    ///      READ at delivery). Local money is not BORN here: the adapter holds a stock of underlying
    ///      that the owner deposited (prefunding), wraps it through the ungated PBM gate `depositFor`
    ///      for the composer, and conservation holds through the two custodies, not through the message: the
    ///      source has LOCKED as much underlying as the destination RELEASES. (A mirror `mint`
    ///      would create value with no counterpart; a `transferFrom` would be GATED, and an
    ///      infrastructure step has nothing to present.)
    function _credit(
        address _to,
        uint256 _amountLD,
        uint32 /*_srcEid*/
    )
        internal
        virtual
        override
        returns (uint256 amountReceivedLD)
    {
        if (!composers[_to]) revert ComposerNotRegistered(_to);
        // The PBM gate, ungated: the adapter approves the wrapper for its underlying, then `depositFor`
        // wraps that underlying from the adapter to the composer. The adapter's stock drops by as much.
        IERC20(_underlyingToken).forceApprove(address(innerToken), _amountLD);
        IPolicyWrapper(address(innerToken)).depositFor(_to, _amountLD);
        return _amountLD;
    }

    /// @dev Override of the arrival path: the trace of what awaits a composed delivery. The trace
    ///      is set AFTER the packet is delivered (measured on 11/10: a trace set BEFORE the step is
    ///      the trace of an arrival that did not happen; a _credit that refuses leaves the trace, and the
    ///      witness would read it as a delivery. The dead packet is not written.)
    function _lzReceive(
        Origin calldata _origin,
        bytes32 _guid,
        bytes calldata _message,
        address _executor,
        bytes calldata _extraData
    ) internal override {
        address to = OFTMsgCodec.bytes32ToAddress(_message.sendTo());
        uint256 arrivedLD = _toLD(_message.amountSD());
        super._lzReceive(_origin, _guid, _message, _executor, _extraData);
        // The trace is set AFTER the step (measured on 11/10): a dead packet is not written. The
        // amount is the codec's (amountSD, the arrived amount in shared decimals, converted).
        inboundComposer[_guid] = to;
        inboundAmount[_guid] = arrivedLD;
        emit Inbound(_guid, to, arrivedLD);
    }

    /// @notice The payload the SOURCE must set in `SendParam.composeMsg`: the FINAL beneficiary
    ///         (20 bytes) ++ the arrival attestation (the form the destination wrapper decodes into
    ///         context, `abi.encode(AttestationItem[])`). The SendParam `to` designates the COMPOSER
    ///         (the address the adapter credits and composes to, `OFTCore._lzReceive` line 267:
    ///         sendCompose(toAddress...) = the third party); the beneficiary's final address lives only in
    ///         OUR payload (measured on 11/10 on the pinned commit: the upstream message does not carry it).
    function composePayloadFor(address beneficiary, bytes calldata attestation) external pure returns (bytes memory) {
        return abi.encodePacked(beneficiary, attestation);
    }

    /// @notice The composer's gate: the third party's delivery, GATED by the local arrival policy. The
    ///         third party puts the travelling attestation in context on its own address, approves the adapter,
    ///         then plays the delivery HERE: `transferFrom(thirdParty, beneficiary)` through the wrapper's gate,
    ///         and the Policy Manager's `run(Payload)` decides.
    /// @dev A policy refusal leaves everything in place: the wrap in the third party's custody, the compose
    ///      queue consumed by the endpoint (the compose is not replayed), the `inbound` trace open.
    function deliverFrom(address to, uint256 amountLD) external {
        if (!composers[msg.sender]) revert ComposerNotRegistered(msg.sender);
        IContextTransient(address(innerToken)).setContextTransient(_takeStaged(msg.sender));
        IPolicyWrapper(address(innerToken)).transferFrom(msg.sender, to, amountLD);
    }

    /// @notice The delivery trace played by the composer, for evidencing (and for the witness that wants to
    ///         count, not only reread a balance). Called by the composer in its transaction.
    function recordDelivery(bytes32 guid_, address beneficiary, uint256 amountLD) external {
        // The COMPOSER's gate, not the arrival's (measured on 11/10, the SILENT TEST failure: setting the
        // trace on condition of an arrival made the composer DIE on a gate refusal, when the
        // arrival step had died BEFORE it; a gate that refuses to SETTLE a step it
        // did not see play is not a gate, it is a hole). The ADMITTED composer writes its trace;
        // the absence of an arrival is reread ELSEWHERE (the inbound trace, the custody balance).
        if (!composers[msg.sender]) revert ComposerNotRegistered(msg.sender);
        delete inboundComposer[guid_];
        delete inboundAmount[guid_];
        emit Delivered(guid_, msg.sender, beneficiary, amountLD);
    }
}

/// @dev The wrapper's `underlying()` (which `IPolicyWrapper` does not declare, served by ERC20Wrapper), read
///      once in the constructor to hold the prefunded reserve.
interface IWrapperUnderlying {
    function underlying() external view returns (address);
}
