// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ArrivalComposer} from "./ArrivalComposer.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";
import {AtelierIdentityGatedPolicy} from "./AtelierPolicies.sol";

/// @title DeployComposer
/// @notice Deploys the arrival composer on the destination chain (gap 3 of the note of 2026-10-12):
///         deploys `ArrivalComposer`, admits it on the adapter (`setComposer`), and exempts it on the identity
///         gate of the local wrapper (it is an infrastructure third party, the `from` of the delivery; its
///         vLEI counterpart is the beneficiary). To be played after `DeployAdapter` (it needs the address of the
///         new adapter). Owner required: the deployer (setComposer and setExempt are onlyOwner).
///         Profile `lz` (OZ 4.9.5), via_ir off.
contract DeployComposer is Script {
    ArrivalComposer public composer;

    function run() external {
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        address adapterAddr = vm.envAddress("LOCAL_ADAPTER");
        address wrapper = vm.envAddress("POLICY_WRAPPER");
        address identityGated = vm.envAddress("IDENTITY_GATED");

        vm.startBroadcast();
        composer = new ArrivalComposer(endpoint, wrapper, adapterAddr);
        ComplianceOFTAdapter(adapterAddr).setComposer(address(composer), true);
        AtelierIdentityGatedPolicy(identityGated).setExempt(wrapper, address(composer), true);
        vm.stopBroadcast();

        console2.log("chainid        ", block.chainid);
        console2.log("adapter        ", adapterAddr);
        console2.log("policyWrapper  ", wrapper);
        console2.log("identityGated  ", identityGated);
        console2.log("composer       ", address(composer));
        // witnesses (read back on the chain, not assumed)
        console2.log("setComposer OK ", ComplianceOFTAdapter(adapterAddr).composers(address(composer)));
        console2.log("exempt OK      ", AtelierIdentityGatedPolicy(identityGated).isExempt(wrapper, address(composer)));
    }
}
