// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {ReturnReceiver} from "./ReturnReceiver.sol";

/// @title ClaimReturnFX
/// @notice Settles, on Sepolia, a return delivery left pending at the `ReturnReceiver` (attestation of the return leg
///         expired or refused at delivery): signs a fresh attestation (receiver to payer, amount read in
///         `pending(guid)`) then calls `claim`. Env: RETURN_GUID (the guid of the return message delivered to the source,
///         not that of the refusal), RETURN_RECEIVER, WRAP_SRC, SEAL_SRC, NODE_DEMO_KEY. Sepolia: `--legacy
///         --gas-estimate-multiplier 900`. The broadcasting key is that of the payer or of the receiver's owner.
contract ClaimReturnFX is Script {
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant NAME_HASH = keccak256("InstitutionSig");
    bytes32 private constant VERSION_HASH = keccak256("1");
    bytes32 private constant SIG_TYPEHASH = keccak256(
        "InstitutionSignature(bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp)"
    );
    bytes32 private constant BINDING_DOMAIN = keccak256("LegBinding/v2");
    bytes32 private constant ORG = keccak256("node");

    string[] internal codes;
    bytes16 internal uetr;
    uint256 internal nodeKey;
    uint256 internal ts;

    function run() external {
        nodeKey = vm.envUint("NODE_DEMO_KEY");
        ts = block.timestamp;
        ReturnReceiver rr = ReturnReceiver(vm.envAddress("RETURN_RECEIVER"));
        bytes32 guid = vm.envBytes32("RETURN_GUID");
        (address payer, uint256 amount) = rr.pending(guid);
        require(amount != 0, "ClaimReturnFX: nothing pending for this guid");
        uetr = bytes16(keccak256(abi.encodePacked("claim", guid, block.timestamp)));
        codes.push("customer-due-diligence");
        codes.push("sanctions-screening");
        codes.push("transaction-threshold");
        bytes memory att = _attestation(address(rr), payer, vm.envAddress("WRAP_SRC"), amount, vm.envAddress("SEAL_SRC"));
        console2.log("chainid (must be 11155111)   ", block.chainid);
        console2.log("payer                        ", payer);
        console2.log("amount (LD)                  ", amount);
        vm.startBroadcast();
        rr.claim(guid, att);
        vm.stopBroadcast();
    }

    function _attestation(address from, address to, address asset, uint256 legAmount, address seal)
        internal
        view
        returns (bytes memory)
    {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](3);
        for (uint256 i; i < 3; ++i) {
            bytes32 cdh = keccak256(abi.encode(BINDING_DOMAIN, uetr, from, to, legAmount, asset, codes[i]));
            bytes32 domainSep = keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, uint256(11155111), seal));
            bytes32 structHash =
                keccak256(abi.encode(SIG_TYPEHASH, uetr, keccak256(bytes(codes[i])), true, cdh, bytes32(0), ts));
            (uint8 v, bytes32 r, bytes32 s) =
                vm.sign(nodeKey, keccak256(abi.encodePacked(hex"1901", domainSep, structHash)));
            items[i].kind = ComplianceTypes.KIND_INSTITUTION;
            items[i].orgId = ORG;
            items[i].sig = ComplianceTypes.CheckResult(uetr, codes[i], true, cdh, bytes32(0), ts);
            items[i].r = r;
            items[i].s = s;
            items[i].qx = bytes32(uint256(uint160(vm.addr(nodeKey))));
            items[i].qy = bytes32(uint256(v));
        }
        return abi.encode(items);
    }
}
