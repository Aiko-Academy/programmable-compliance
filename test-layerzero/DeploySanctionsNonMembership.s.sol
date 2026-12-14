// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {SanctionsNonMembershipVerifier} from "./SanctionsNonMembershipVerifier.sol";
import {GnarkSanctionsAdapter, ISanctionsVerifier} from "./GnarkSanctionsAdapter.sol";

/// @notice Deploys the verifier of the non-membership circuit (demonstration setup) and its adapter, then writes
///         `deployments/<chainId>-sanctions-nonmembership.json`. The addresses live in the tracer, never in a .env.
///         Same circuit, same bytecode, on each chain: the script reads back `circuit.json` (the verification's fingerprint).
///         forge script --profile lz test-layerzero/DeploySanctionsNonMembership.s.sol --rpc-url <rpc> [--broadcast]
contract DeploySanctionsNonMembership is Script {
    function run() external {
        vm.startBroadcast();
        SanctionsNonMembershipVerifier v = new SanctionsNonMembershipVerifier();
        GnarkSanctionsAdapter a = new GnarkSanctionsAdapter(ISanctionsVerifier(address(v)));
        vm.stopBroadcast();
        console.log("verifier", address(v));
        console.log("adapter ", address(a));
        string memory j = "sn";
        vm.serializeAddress(j, "SanctionsNonMembershipVerifier", address(v));
        vm.serializeBytes32(j, "verifierCodehash", address(v).codehash);
        vm.serializeUint(j, "block", block.number);
        vm.serializeString(j, "circuit", "sanctions-non-membership-v1");
        vm.serializeString(j, "statut", "demonstration setup, not production");
        string memory out = vm.serializeAddress(j, "GnarkSanctionsAdapter", address(a));
        vm.writeJson(out, string.concat("deployments/", vm.toString(block.chainid), "-sanctions-nonmembership.json"));
    }
}
