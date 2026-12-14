// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {MessagingFee, MessagingReceipt} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {SendParam, OFTReceipt} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/interfaces/IOFT.sol";

/// @title IComplianceOFTAdapter
/// @notice The settings surface of the cross-chain hook point, outside OFT/LayerZero: what the
///         composer and the deployment call. The deployment (the script, then the Orchestrator) relies on it.
/// @dev Declared under the `lz` profile only: the component enters neither the CI nor the participants'
///      zip (measured on 8 October: `lib/` is not in it).
interface IComplianceOFTAdapter {
    function policyWrapper() external view returns (address);
    function setComposer(address composer, bool allowed) external;
    function composers(address) external view returns (bool);
    function inboundComposer(bytes32 guid) external view returns (address);
    function inboundAmount(bytes32 guid) external view returns (uint256);
    function composePayloadFor(address beneficiary, bytes calldata attestation) external pure returns (bytes memory);
    function recordDelivery(bytes32 guid, address beneficiary, uint256 amountLD) external;
    function stageContext(bytes calldata context) external;
    function underlyingToken() external view returns (address);
    /// @dev The return of refused funds goes over the bridge: the composer sends its wEURX back to the source.
    function send(SendParam calldata sendParam, MessagingFee calldata fee, address refundAddress)
        external
        payable
        returns (MessagingReceipt memory, OFTReceipt memory);
    function quoteSend(SendParam calldata sendParam, bool payInLzToken) external view returns (MessagingFee memory);

    event ComposerSet(address indexed composer, bool allowed);
    event Inbound(bytes32 indexed guid, address indexed composer, uint256 amountLD);
    event Delivered(bytes32 indexed guid, address indexed composer, address indexed beneficiary, uint256 amountLD);
}
