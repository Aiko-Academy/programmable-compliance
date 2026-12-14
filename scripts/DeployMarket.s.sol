// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PolicyManager} from "../contracts/PolicyManager.sol";
import {IdentityGatedPolicy} from "../contracts/policies/IdentityGatedPolicy.sol";
import {MarketGate} from "../contracts/market/MarketGate.sol";
import {MarketVenuePolicy} from "../contracts/market/MarketVenuePolicy.sol";
import {SignedPriceOracle} from "../contracts/market/SignedPriceOracle.sol";
import {IMorphoBlue, MarketParams} from "../contracts/market/IMorphoBlue.sol";

/**
 * @title DeployMarket
 * @notice The gated Morpho Blue market of case 2D: a wrapped collateral, wEURX as the loan, the service's signed
 *         price as the oracle, no interest (irm zero), LLTV 96.5 %. In order:
 *           1. the zero-interest IRM enabled on the Morpho instance, if it is not (the caller must own Morpho);
 *           2. the oracle, signed by the service's price key (`ORACLE_SIGNER`, read from `GET /api/signer`);
 *           3. the market;
 *           4. the gate of that market;
 *           5. the venue policy, first in the pipeline of both wrappers on `transfer` and `transferFrom`, set to
 *              (Morpho, gate); the gate exempted from the identity check of both wrappers (it is no participant,
 *              the party on the other side of each of its legs is); a policy label for the new version.
 *
 *         Reads the foundation in `deployments/<chainId>.json`, the loan wrapper in
 *         `deployments/<chainId>-wEURX.json` and the collateral wrapper in the tracker `COLLATERAL_TRACKER` names
 *         (required). Variables: `ORACLE_SIGNER` (required), `MORPHO` (the instance on
 *         Hoodi by default), `LLTV` (0.965e18), `POLICY_LABEL` ("2026.10-01"). Writes
 *         `deployments/<chainId>-morpho-market.json`, or `MARKET_TRACKER` for a rehearsal on a fork. Refuses to run twice: the tracker would name two markets.
 *         The caller must own the Policy Manager, the identity policy and the Morpho instance (step 1 only).
 */
contract DeployMarket is Script {
    function run() external {
        string memory chain = vm.toString(block.chainid);
        // A rehearsal on a fork writes elsewhere (`MARKET_TRACKER`), never over the tracker of the real chain.
        string memory out = vm.envOr("MARKET_TRACKER", string.concat("deployments/", chain, "-morpho-market.json"));
        require(!vm.exists(out), "DeployMarket: the tracker exists, a market is already deployed");
        string memory core = vm.readFile(string.concat("deployments/", chain, ".json"));
        PolicyManager manager = PolicyManager(vm.parseJsonAddress(core, ".PolicyManager"));
        IdentityGatedPolicy identity = IdentityGatedPolicy(vm.parseJsonAddress(core, ".IdentityGatedPolicy"));
        address cash = vm.parseJsonAddress(vm.readFile(string.concat("deployments/", chain, "-wEURX.json")), ".PolicyWrapper");
        address coll = vm.parseJsonAddress(vm.readFile(vm.envString("COLLATERAL_TRACKER")), ".PolicyWrapper");
        IMorphoBlue morpho = IMorphoBlue(vm.envOr("MORPHO", address(0x22c4D7ddF3a53F1D066C4AEa9e802571c0e2F4E5)));
        address signer = vm.envAddress("ORACLE_SIGNER");
        uint256 lltv = vm.envOr("LLTV", uint256(0.965e18));
        string memory label = vm.envOr("POLICY_LABEL", string("2026.10-01"));
        require(morpho.isLltvEnabled(lltv), "DeployMarket: LLTV not enabled on this Morpho instance");

        vm.startBroadcast();
        if (!morpho.isIrmEnabled(address(0))) morpho.enableIrm(address(0));
        SignedPriceOracle oracle = new SignedPriceOracle(coll, "EUR", signer, msg.sender);
        MarketParams memory mp =
            MarketParams({loanToken: cash, collateralToken: coll, oracle: address(oracle), irm: address(0), lltv: lltv});
        morpho.createMarket(mp);
        MarketGate gate = new MarketGate(morpho, mp);
        MarketVenuePolicy venue = new MarketVenuePolicy(address(manager), msg.sender);
        bytes32[] memory leg = new bytes32[](3);
        leg[0] = keccak256("from");
        leg[1] = keccak256("to");
        leg[2] = keccak256("amount");
        address[2] memory wrappers = [cash, coll];
        bytes4[2] memory sels = [IERC20.transfer.selector, IERC20.transferFrom.selector];
        for (uint256 w; w < 2; ++w) {
            venue.setVenue(wrappers[w], address(morpho), address(gate));
            identity.setExempt(wrappers[w], address(gate), true);
            for (uint256 i; i < 2; ++i) {
                manager.addPolicyAt(wrappers[w], sels[i], address(venue), leg, 0);
            }
            manager.labelPolicyVersion(wrappers[w], label);
        }
        vm.stopBroadcast();

        string memory j = "market";
        vm.serializeAddress(j, "Morpho", address(morpho));
        vm.serializeBytes32(j, "marketId", gate.id());
        vm.serializeAddress(j, "loanToken", cash);
        vm.serializeAddress(j, "collateralToken", coll);
        vm.serializeAddress(j, "SignedPriceOracle", address(oracle));
        vm.serializeAddress(j, "oracleSigner", signer);
        vm.serializeAddress(j, "irm", address(0));
        vm.serializeUint(j, "lltv", lltv);
        vm.serializeAddress(j, "MarketVenuePolicy", address(venue));
        vm.serializeUint(j, "policyVersionLoan", manager.policyVersion(cash));
        vm.serializeUint(j, "policyVersionCollateral", manager.policyVersion(coll));
        vm.serializeString(j, "policyLabel", label);
        vm.serializeUint(j, "block", block.number);
        string memory json = vm.serializeAddress(j, "MarketGate", address(gate));
        vm.writeJson(json, out);
        console.log("written", out);
    }
}
