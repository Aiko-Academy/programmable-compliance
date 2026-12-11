// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {AtelierPolicyManager} from "./AtelierPolicies.sol";
import {VleiAttestationPolicy} from "./VleiAttestationPolicy.sol";

/// @title PoseVlei
/// @notice Installs the vLEI policy on a corridor wrapper: deployment, verifier, configuration, installation at the end of the
///         list (after requirements, binding, validator and sanctions) on `transfer` and `transferFrom`. Reversible action:
///         `retirer()` takes it out of the list. The deployer (`msg.sender`) owns the manager and the policy;
///         no multisig action is required. One chain per call. Simulate first (`--sender`), then `--broadcast`.
///         Sepolia: `--legacy --gas-estimate-multiplier 900`; Arbitrum: without `--legacy`.
///
///         Env of `poser()`: MANAGER, WRAP, SIDE (0 = from, the source; 1 = to, the arrival), ROLE_MASK (bit 1 << role: OOR = 2,
///         ECR = 4, agent = 8), MAX_AGE (seconds), ROOT_AID (keccak256 of the AID of the pinned root), TERMS_HASH (fingerprint of the reliance
///         terms document), ALLOCATION (1 to 4), DISPUTE_REF (fingerprint of the dispute reference), VLEI_VERIFIER (address
///         of the attester, never its key), CONDUIT (optional: an infrastructure address that is not screened).
contract PoseVlei is Script {
    bytes4 private constant SEL_TRANSFER = 0xa9059cbb;
    bytes4 private constant SEL_TRANSFER_FROM = 0x23b872dd;

    function poser() external {
        AtelierPolicyManager mgr = AtelierPolicyManager(vm.envAddress("MANAGER"));
        address wrap = vm.envAddress("WRAP");
        uint8 side = uint8(vm.envUint("SIDE"));
        uint8 roleMask = uint8(vm.envUint("ROLE_MASK"));
        uint32 maxAge = uint32(vm.envUint("MAX_AGE"));
        bytes32 root = vm.envBytes32("ROOT_AID");
        bytes32 termsHash = vm.envBytes32("TERMS_HASH");
        uint8 allocation = uint8(vm.envUint("ALLOCATION"));
        bytes32 disputeRef = vm.envBytes32("DISPUTE_REF");
        address verifier = vm.envAddress("VLEI_VERIFIER");
        address conduit = vm.envOr("CONDUIT", address(0));

        bytes32[] memory leg = new bytes32[](3);
        leg[0] = keccak256("from");
        leg[1] = keccak256("to");
        leg[2] = keccak256("amount");
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];

        vm.startBroadcast();
        VleiAttestationPolicy pol = new VleiAttestationPolicy(address(mgr), msg.sender);
        pol.setVerifier(verifier, true);
        pol.setConfig(wrap, side, maxAge, roleMask, root, termsHash, allocation, disputeRef);
        if (conduit != address(0)) pol.setConduit(wrap, conduit, true);
        for (uint256 i; i < 2; ++i) {
            mgr.addPolicy(wrap, sels[i], address(pol), leg);
        }
        vm.stopBroadcast();
        console2.log(string.concat("POSE VleiAttestationPolicy=", vm.toString(address(pol))));
    }

    /// @notice Takes the policy out of the wrapper's list (both selectors). Env: MANAGER, WRAP, POLICY.
    function retirer() external {
        AtelierPolicyManager mgr = AtelierPolicyManager(vm.envAddress("MANAGER"));
        address wrap = vm.envAddress("WRAP");
        address pol = vm.envAddress("POLICY");
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];
        vm.startBroadcast();
        for (uint256 i; i < 2; ++i) {
            mgr.removePolicy(wrap, sels[i], pol);
        }
        vm.stopBroadcast();
        console2.log(string.concat("REMOVED VleiAttestationPolicy=", vm.toString(pol)));
    }
}
