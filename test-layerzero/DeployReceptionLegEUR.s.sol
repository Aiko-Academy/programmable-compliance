// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TokenRep} from "./DeployLeg.s.sol";
import {PolicyWrapperOZ4} from "./PolicyWrapperOZ4.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";

/// @title DeployReceptionLegEUR
/// @notice The EURX reception leg at the destination (Arbitrum Sepolia) of the FX corridor, decided on
///         2026-10-14: the destination adapter holds a prefunded reserve in EURX and releases it to the
///         composer. This leg carries no policy: the release (`_credit` -> `depositFor`) and the
///         unwrapping by the composer (`withdrawTo`) are PBM doors, with no gate. Compliance lives
///         on the SGDX delivery leg (already deployed, unchanged) where the composer delivers, gated.
///
///         It forms an OFT dedicated to the FX corridor: its adapter pairs with an EURX adapter on the source side
///         (new, deployed by DeployAdapter on the Sepolia wEURX). The existing 1:1 corridor keeps its
///         own adapter pair; the two coexist.
///
///         Profile lz (OZ 4.9.5), via_ir off: contracts in state variables to fit the stack.
contract DeployReceptionLegEUR is Script {
    TokenRep public eurx;
    PolicyWrapperOZ4 public wrapper;
    ComplianceOFTAdapter public adapter;

    function run() external {
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        address deployer = msg.sender;

        vm.startBroadcast();
        eurx = new TokenRep("EURX stablecoin", "EURX", 18);
        wrapper = new PolicyWrapperOZ4(IERC20(address(eurx)), "Policy Wrapper wEURX", "wEURX", 18);
        adapter = new ComplianceOFTAdapter(address(wrapper), endpoint, deployer);
        vm.stopBroadcast();

        console2.log("chainid              ", block.chainid);
        console2.log("deployer             ", deployer);
        console2.log("EURX (TokenRep)      ", address(eurx));
        console2.log("wEURX (PolicyWrapper)", address(wrapper));
        console2.log("recvAdapter EURX     ", address(adapter));
        console2.log("--> note these three addresses; pair recvAdapter with the NEW EURX adapter on Sepolia.");
    }
}
