// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {RepresentedStablecoin} from "../contracts/mocks/RepresentedStablecoin.sol";

/**
 * @title DeployStablecoinAssets
 * @notice The second transfer case (16 September): EURX at French FI, SGDX at the FX dealer (its
 *         inventory), no SGDX counterpart on this network (same reason as the repo's collateral, lot 6). The
 *         Policy Wrappers wEURX and wSGDX are then placed by DeployWrapper. Writes
 *         deployments/<chainId>-EURX-token.json and deployments/<chainId>-SGDX-token.json.
 *
 *         Variables : HOLDER_EURX (French FI), HOLDER_SGDX (the FX dealer), AMOUNT (1 000 000 by default, 18 dec).
 */
contract DeployStablecoinAssets is Script {
    function run() external returns (RepresentedStablecoin eurx, RepresentedStablecoin sgdx) {
        address holderEurx = vm.envAddress("HOLDER_EURX");
        address holderSgdx = vm.envAddress("HOLDER_SGDX");
        uint256 amount = vm.envOr("AMOUNT", uint256(1_000_000e18));
        vm.startBroadcast();
        eurx = new RepresentedStablecoin("EURX (representation)", "EURX", 18, msg.sender);
        eurx.mint(holderEurx, amount);
        sgdx = new RepresentedStablecoin("SGDX (representation)", "SGDX", 18, msg.sender);
        sgdx.mint(holderSgdx, amount);
        vm.stopBroadcast();

        string memory je = "eurx";
        vm.serializeAddress(je, "holder", holderEurx);
        vm.serializeUint(je, "amount", amount);
        vm.serializeUint(je, "block", block.number);
        string memory outE = vm.serializeAddress(je, "EURX", address(eurx));
        vm.writeJson(outE, string.concat("deployments/", vm.toString(block.chainid), "-EURX-token.json"));

        string memory js = "sgdx";
        vm.serializeAddress(js, "holder", holderSgdx);
        vm.serializeUint(js, "amount", amount);
        vm.serializeUint(js, "block", block.number);
        string memory outS = vm.serializeAddress(js, "SGDX", address(sgdx));
        vm.writeJson(outS, string.concat("deployments/", vm.toString(block.chainid), "-SGDX-token.json"));

        console.log("EURX", address(eurx));
        console.log("SGDX", address(sgdx));
    }
}
