// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

/// @dev Sets the context of a gated transfer in transient storage (EIP-1153), for a caller that sets then gates in the
///      same transaction. See PolicyWrapperOZ4.setContextTransient.
interface IContextTransient {
    function setContextTransient(bytes calldata context) external;
}
