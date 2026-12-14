// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {RepresentedStablecoin} from "../contracts/mocks/RepresentedStablecoin.sol";

/**
 * @title DeployTokenisedMoney
 * @notice The cash leg of the two-ledger repo (case 2C): a hypothetical tokenised euro on the private ledger,
 *         which stands for any tokenised money (a stablecoin, a tokenised deposit). Issuance by ISSUER_ROLE only,
 *         held by the deployer, never a public mint. Balances at the lender and at the liquidator. The Policy
 *         Wrapper is set afterwards by DeployWrapper. Writes deployments/<chainId>-<symbol>-token.json.
 *
 *         Variables: HOLDERS (comma-separated addresses), AMOUNT (1 000 000 by default, 18 decimals),
 *         TOKEN_NAME ("Tokenised euro (hypothetical)"), TOKEN_SYMBOL ("tEUR").
 */
contract DeployTokenisedMoney is Script {
    function run() external returns (RepresentedStablecoin token) {
        address[] memory holders = vm.envAddress("HOLDERS", ",");
        uint256 amount = vm.envOr("AMOUNT", uint256(1_000_000e18));
        string memory name = vm.envOr("TOKEN_NAME", string("Tokenised euro (hypothetical)"));
        string memory symbol = vm.envOr("TOKEN_SYMBOL", string("tEUR"));
        vm.startBroadcast();
        token = new RepresentedStablecoin(name, symbol, 18, msg.sender);
        for (uint256 i = 0; i < holders.length; i++) token.mint(holders[i], amount);
        vm.stopBroadcast();
        string memory j = "token";
        vm.serializeAddress(j, "holders", holders);
        vm.serializeUint(j, "amount", amount);
        vm.serializeUint(j, "block", block.number);
        string memory out = vm.serializeAddress(j, symbol, address(token));
        string memory path = string.concat("deployments/", vm.toString(block.chainid), "-", symbol, "-token.json");
        vm.writeJson(out, path);
        console.log(symbol, address(token), path);
    }
}
