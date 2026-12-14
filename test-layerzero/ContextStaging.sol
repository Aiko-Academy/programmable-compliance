// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

/// @dev The context of a gated transfer is read at the caller of the wrapper (the pack's direction, aligned on 2026-10-18).
///      When the caller is an adapter that debits a third party (the payer, the composer), that third party can no longer
///      set the context on the wrapper: it stages it here, under its own address, and the adapter sets it
///      on the wrapper at the time of the debit. A staged context serves only once and can only be written by its
///      author: nobody consumes the context of another.
abstract contract ContextStaging {
    mapping(address account => bytes) private _staged;

    event ContextStaged(address indexed account, bytes32 contextHash);

    /// @notice Stages the attestation that the adapter will set on the wrapper at the next debit of `msg.sender`.
    function stageContext(bytes calldata context) external {
        _staged[msg.sender] = context;
        emit ContextStaged(msg.sender, keccak256(context));
    }

    /// @notice The pending staged context of `account` (a read for the witnesses).
    function stagedContextOf(address account) external view returns (bytes memory) {
        return _staged[account];
    }

    /// @dev Takes and clears the staged context of `account`.
    function _takeStaged(address account) internal returns (bytes memory context) {
        context = _staged[account];
        delete _staged[account];
    }
}
