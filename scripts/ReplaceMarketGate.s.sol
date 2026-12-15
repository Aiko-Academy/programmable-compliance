// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {IdentityGatedPolicy} from "../contracts/policies/IdentityGatedPolicy.sol";
import {MarketGate} from "../contracts/market/MarketGate.sol";
import {MarketVenuePolicy} from "../contracts/market/MarketVenuePolicy.sol";
import {IMorphoBlue, MarketParams} from "../contracts/market/IMorphoBlue.sol";

/**
 * @title ReplaceMarketGate
 * @notice A new gate in front of the market of case 2D, when the gate's code grows (6 November 2026: the repurchase,
 *         `repay`). The market, its oracle, the wrappers' pipelines and their policy versions stay as they are. In
 *         order:
 *           1. the new gate, built on the market's own parameters (read on the old gate), its id checked against the
 *              tracker's market;
 *           2. on both wrappers, the venue policy pointed to (Morpho, new gate), and the new gate exempted from the
 *              identity check (it is no participant, the party on the other side of each of its legs is);
 *           3. the old gate's exemption withdrawn on both: the venue policy no longer lets the market pay it, and it
 *              keeps no exemption it could not use.
 *
 *         Refuses while the market holds anything: a party's position stays in its name, but a liquidation or a
 *         withdrawal half done through the old gate would have to end through a gate its party never authorised.
 *         Each party authorises the new gate on its first call: the service has the party approve the gate on its
 *         wrapper and grant it the market's authorisation, once per party.
 *
 *         Reads and rewrites `deployments/<chainId>-morpho-market.json`, or `MARKET_TRACKER` for a rehearsal on a fork:
 *         the new gate under `MarketGate`, the old one under `previousGate`, the block of the change under `gateBlock`.
 *         The caller must own the venue policy and the identity policy.
 */
contract ReplaceMarketGate is Script {
    function run() external {
        string memory chain = vm.toString(block.chainid);
        string memory path = vm.envOr("MARKET_TRACKER", string.concat("deployments/", chain, "-morpho-market.json"));
        string memory t = vm.readFile(path);
        IdentityGatedPolicy identity =
            IdentityGatedPolicy(vm.parseJsonAddress(vm.readFile(string.concat("deployments/", chain, ".json")), ".IdentityGatedPolicy"));
        MarketGate old = MarketGate(vm.parseJsonAddress(t, ".MarketGate"));
        MarketVenuePolicy venue = MarketVenuePolicy(vm.parseJsonAddress(t, ".MarketVenuePolicy"));
        IMorphoBlue morpho = IMorphoBlue(vm.parseJsonAddress(t, ".Morpho"));
        bytes32 id = vm.parseJsonBytes32(t, ".marketId");
        require(address(old.morpho()) == address(morpho) && old.id() == id, "ReplaceMarketGate: the old gate is not the tracker's");
        (uint128 supplied,, uint128 borrowed,,,) = morpho.market(id);
        require(supplied == 0 && borrowed == 0, "ReplaceMarketGate: the market holds a position, close or liquidate it first");
        MarketParams memory mp = old.marketParams();
        address[2] memory wrappers = [mp.loanToken, mp.collateralToken];

        vm.startBroadcast();
        MarketGate gate = new MarketGate(morpho, mp);
        require(gate.id() == id, "ReplaceMarketGate: the new gate names another market");
        for (uint256 w; w < 2; ++w) {
            venue.setVenue(wrappers[w], address(morpho), address(gate));
            identity.setExempt(wrappers[w], address(gate), true);
            identity.setExempt(wrappers[w], address(old), false);
        }
        vm.stopBroadcast();

        for (uint256 w; w < 2; ++w) {
            MarketVenuePolicy.Venue memory v = venue.venue(wrappers[w]);
            require(v.market == address(morpho) && v.gate == address(gate), "ReplaceMarketGate: venue not set");
            require(identity.isExempt(wrappers[w], address(gate)), "ReplaceMarketGate: new gate not exempt");
            require(!identity.isExempt(wrappers[w], address(old)), "ReplaceMarketGate: old gate still exempt");
        }

        string memory j = "market";
        vm.serializeAddress(j, "Morpho", address(morpho));
        vm.serializeBytes32(j, "marketId", id);
        vm.serializeAddress(j, "loanToken", mp.loanToken);
        vm.serializeAddress(j, "collateralToken", mp.collateralToken);
        vm.serializeAddress(j, "SignedPriceOracle", mp.oracle);
        vm.serializeAddress(j, "oracleSigner", vm.parseJsonAddress(t, ".oracleSigner"));
        vm.serializeAddress(j, "irm", mp.irm);
        vm.serializeUint(j, "lltv", mp.lltv);
        vm.serializeAddress(j, "MarketVenuePolicy", address(venue));
        vm.serializeUint(j, "policyVersionLoan", vm.parseJsonUint(t, ".policyVersionLoan"));
        vm.serializeUint(j, "policyVersionCollateral", vm.parseJsonUint(t, ".policyVersionCollateral"));
        vm.serializeString(j, "policyLabel", vm.parseJsonString(t, ".policyLabel"));
        vm.serializeUint(j, "block", vm.parseJsonUint(t, ".block"));
        vm.serializeAddress(j, "previousGate", address(old));
        vm.serializeUint(j, "gateBlock", block.number);
        string memory json = vm.serializeAddress(j, "MarketGate", address(gate));
        vm.writeJson(json, path);
        console.log("new gate", address(gate));
        console.log("written", path);
    }
}
