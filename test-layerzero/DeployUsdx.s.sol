// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {TokenRep} from "./DeployLeg.s.sol";

/// @title DeployUsdx
/// @notice Deploys the USDX pivot of the FX corridor (route 1) on Arbitrum Sepolia: a demonstration TokenRep
///         with 18 decimals, mintable for the deployment, without a wrapper. USDX lives only in the router's atomic
///         call between the two pools (EURX/USDX then USDX/SGDX): it is never held by the composer nor
///         wrapped, so compliance stays on the transfer of the wSGDX. Not issued by a central bank.
///         Simulate first (`--sender`), read back, then broadcast (Arbitrum: no `--legacy`).
contract DeployUsdx is Script {
    function run() external {
        vm.startBroadcast();
        TokenRep usdx = new TokenRep("USDX stablecoin", "USDX", 18);
        vm.stopBroadcast();
        console2.log("chainid       ", block.chainid);
        console2.log("USDX (TokenRep)", address(usdx));
        console2.log("--> note USDX_ARBITRUM in the fx-corridor.json tracer (destination.contracts).");
    }
}
