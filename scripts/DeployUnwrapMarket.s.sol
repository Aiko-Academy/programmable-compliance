// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {IdentityGatedPolicy} from "../contracts/policies/IdentityGatedPolicy.sol";
import {UnwrapMarketGate, IWrapperUnderlying} from "../contracts/market/UnwrapMarketGate.sol";
import {IMorphoBlue, MarketParams} from "../contracts/market/IMorphoBlue.sol";

/**
 * @title DeployUnwrapMarket
 * @notice The second mode of case 2D (owner, 18 November 2026: « un wrap vers policy wrapper, transfer du wrapper
 *         puis unwrap à la volée pour les déplacer dans Morpho Blue Market », and the same for the liquidation): a
 *         Morpho Blue market on the UNDERLYING tokens (the collateral's underlying, EURX as the loan), and its
 *         `UnwrapMarketGate`, which takes each party's wrapper tokens under policy and unwraps them on the fly into
 *         the market, and wraps what the market pays before the party's leg out. In order:
 *           1. the market, with the oracle of the market of wrapper tokens (one price for both markets: the wrapper
 *              is one for one, same decimals), no interest, LLTV 96.5 %; created only if it does not exist;
 *           2. its gate;
 *           3. the gate exempted from the identity check of both wrappers (it is no participant, the party on the
 *              other side of each of its legs is).
 *         Nothing else changes: the market of wrapper tokens, its gate, the venue policy and the wrappers' pipelines
 *         stay as they are (the venue policy only rules movements the market itself makes on a wrapper, and this
 *         market never holds one).
 *
 *         Reads `deployments/<chainId>.json` (the identity policy), `deployments/<chainId>-wEURX.json` and
 *         the tracker `COLLATERAL_TRACKER` names (the wrappers; their underlying is read on the chain), and the tracker of the market of
 *         wrapper tokens (Morpho, oracle, LLTV). Writes `deployments/<chainId>-morpho-market-unwrap.json`, or
 *         `MARKET_TRACKER` for a rehearsal. Refuses to run twice. The caller must own the identity policy.
 */
contract DeployUnwrapMarket is Script {
    function run() external {
        string memory chain = vm.toString(block.chainid);
        string memory out = vm.envOr("MARKET_TRACKER", string.concat("deployments/", chain, "-morpho-market-unwrap.json"));
        require(!vm.exists(out), "DeployUnwrapMarket: the tracker exists, the market is already deployed");
        string memory core = vm.readFile(string.concat("deployments/", chain, ".json"));
        string memory wrapped = vm.readFile(string.concat("deployments/", chain, "-morpho-market.json"));
        IdentityGatedPolicy identity = IdentityGatedPolicy(vm.parseJsonAddress(core, ".IdentityGatedPolicy"));
        address wCash = vm.parseJsonAddress(vm.readFile(string.concat("deployments/", chain, "-wEURX.json")), ".PolicyWrapper");
        address wColl = vm.parseJsonAddress(vm.readFile(vm.envString("COLLATERAL_TRACKER")), ".PolicyWrapper");
        IMorphoBlue morpho = IMorphoBlue(vm.parseJsonAddress(wrapped, ".Morpho"));
        address oracle = vm.parseJsonAddress(wrapped, ".SignedPriceOracle");
        uint256 lltv = vm.parseJsonUint(wrapped, ".lltv");
        address cash = address(IWrapperUnderlying(wCash).underlying());
        address coll = address(IWrapperUnderlying(wColl).underlying());
        require(morpho.isLltvEnabled(lltv) && morpho.isIrmEnabled(address(0)), "DeployUnwrapMarket: IRM zero or LLTV not enabled");
        require(cash != address(0) && coll != address(0), "DeployUnwrapMarket: no underlying");
        MarketParams memory mp = MarketParams({loanToken: cash, collateralToken: coll, oracle: oracle, irm: address(0), lltv: lltv});
        bytes32 id = keccak256(abi.encode(mp));
        (,,,, uint128 lastUpdate,) = morpho.market(id);

        vm.startBroadcast();
        if (lastUpdate == 0) morpho.createMarket(mp);
        UnwrapMarketGate gate = new UnwrapMarketGate(morpho, mp, wCash, wColl);
        identity.setExempt(wCash, address(gate), true);
        identity.setExempt(wColl, address(gate), true);
        vm.stopBroadcast();
        require(gate.id() == id, "DeployUnwrapMarket: gate id");

        string memory j = "unwrap";
        vm.serializeString(j, "mode", "unwrap-on-the-fly");
        vm.serializeAddress(j, "Morpho", address(morpho));
        vm.serializeBytes32(j, "marketId", id);
        vm.serializeAddress(j, "loanToken", cash);
        vm.serializeAddress(j, "collateralToken", coll);
        vm.serializeAddress(j, "loanWrapper", wCash);
        vm.serializeAddress(j, "collateralWrapper", wColl);
        vm.serializeAddress(j, "SignedPriceOracle", oracle);
        vm.serializeAddress(j, "oracleSigner", vm.parseJsonAddress(wrapped, ".oracleSigner"));
        vm.serializeAddress(j, "irm", address(0));
        vm.serializeUint(j, "lltv", lltv);
        vm.serializeAddress(j, "MarketVenuePolicy", vm.parseJsonAddress(wrapped, ".MarketVenuePolicy"));
        vm.serializeString(j, "policyLabel", vm.parseJsonString(wrapped, ".policyLabel"));
        vm.serializeUint(j, "block", block.number);
        string memory json = vm.serializeAddress(j, "MarketGate", address(gate));
        vm.writeJson(json, out);
        console.log("unwrap gate", address(gate));
        console.log("ecrit", out);
    }
}
