// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";

/// @title DeployAdapter
/// @notice Redeploys only the ComplianceOFTAdapter on one chain, against the existing Policy Wrapper and
///         LayerZero endpoint (the wrapper and the policies already deployed stay). To be played once
///         per chain after any change of the hook point (`_credit` moved from `mint` to the
///         release from a prefunded reserve on 2026-10-12: the old adapter no longer fits). The
///         cross-chain wiring (`WireLeg`, setPeer) and the composer deployment (`DeployComposer`) follow,
///         since the adapter's address changes.
///         Profile `lz` (OZ 4.9.5), via_ir off.
contract DeployAdapter is Script {
    ComplianceOFTAdapter public adapter;

    function run() external {
        address wrapper = vm.envAddress("POLICY_WRAPPER");
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        address deployer = msg.sender;

        vm.startBroadcast();
        adapter = new ComplianceOFTAdapter(wrapper, endpoint, deployer);
        vm.stopBroadcast();

        console2.log("chainid       ", block.chainid);
        console2.log("deployer      ", deployer);
        console2.log("policyWrapper ", wrapper);
        console2.log("lzEndpoint    ", endpoint);
        console2.log("oftAdapter    ", address(adapter));
        // witness: the adapter did read the wrapper's underlying (the reserve it will release at arrival)
        console2.log("underlying    ", adapter.underlyingToken());
    }
}
