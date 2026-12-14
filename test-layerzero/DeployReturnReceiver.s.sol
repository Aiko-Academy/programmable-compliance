// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ReturnReceiver} from "./ReturnReceiver.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";

interface IIdentityGatedExemptRR {
    function setExempt(address target, address who, bool exempt) external;
}

/// @title DeployReturnReceiver
/// @notice Deploys the return receiver on the source chain (Sepolia) and wires it, in two stages, because the
///         receiver and the arrival composer reference each other:
///           1. `deploy()` (Sepolia): deploys the receiver, admits it on the source adapter (`setComposer`,
///              without which `_credit` refuses: `ComposerNotRegistered`) and exempts it on the identity gate of the
///              source leg (it is the `from` of the gated transfer to the payer, infrastructure).
///           2. deploy the arrival composer with `RETURN_RECEIVER` (DeployComposerFX, Arbitrum).
///           3. `bind()` (Sepolia): binds the trusted arrival composer (once only).
///         Sepolia: `--legacy --gas-estimate-multiplier 900`. Simulate first (`--sender <deployer>`), read back,
///         then broadcast; the address to keep is the one in the broadcast receipt (`broadcast/.../run-latest.json`).
contract DeployReturnReceiver is Script {
    function deploy() external {
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        address srcAdapter = vm.envAddress("SRC_ADAPTER_FX");
        address wrapSrc = vm.envAddress("WRAP_SRC");
        address identityGatedSrc = vm.envAddress("IDENTITY_GATED_SRC"); // identity gate of the source leg

        vm.startBroadcast();
        ReturnReceiver rr = new ReturnReceiver(endpoint, srcAdapter, wrapSrc);
        ComplianceOFTAdapter(srcAdapter).setComposer(address(rr), true);
        IIdentityGatedExemptRR(identityGatedSrc).setExempt(wrapSrc, address(rr), true);
        vm.stopBroadcast();

        console2.log("chainid            ", block.chainid);
        console2.log("return receiver    ", address(rr));
        console2.log("setComposer OK     ", ComplianceOFTAdapter(srcAdapter).composers(address(rr)));
        console2.log("--> note RETURN_RECEIVER; deploy the arrival composer with it, then bind().");
    }

    function bind() external {
        ReturnReceiver rr = ReturnReceiver(vm.envAddress("RETURN_RECEIVER"));
        address composer = vm.envAddress("COMPOSER_ARBITRUM_FX");
        vm.startBroadcast();
        rr.bindComposer(composer);
        vm.stopBroadcast();
        console2.log("trustedComposer    ", rr.trustedComposer());
    }
}
