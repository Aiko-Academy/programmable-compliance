// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AtelierRequiredChecksPolicy} from "./AtelierPolicies.sol";

/// @notice A `kind = 2` item (ZK proof, not signed) must never satisfy a signed required check. Without this guard, a
///         proof item carrying the code "sanctions-screening" with a true verdict stands in for the signed attestation
///         of the private list: the binding and validation policies skip `kind = 2` items.
contract RequiredChecksKind2Test is Test {
    AtelierRequiredChecksPolicy internal pol;
    address internal constant SUBJECT = address(0xD5);

    function setUp() public {
        pol = new AtelierRequiredChecksPolicy(address(this), address(this));
        string[] memory codes = new string[](1);
        codes[0] = "sanctions-screening";
        pol.setRequiredChecks(SUBJECT, codes);
    }

    function _ctx(uint8 kind, string memory code) internal pure returns (bytes memory) {
        AtelierRequiredChecksPolicy.Item[] memory items = new AtelierRequiredChecksPolicy.Item[](1);
        items[0].kind = kind;
        items[0].sig = AtelierRequiredChecksPolicy.Sig(bytes16(uint128(1)), code, true, bytes32(0), bytes32(0), 0);
        return abi.encode(items);
    }

    function test_un_item_de_preuve_zk_ne_tient_pas_lieu_d_attestation_signee() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                AtelierRequiredChecksPolicy.PolicyRejected.selector, "RequiredChecksPolicy: missing required check sanctions-screening"
            )
        );
        pol.run(address(0), SUBJECT, bytes4(0), new bytes[](0), _ctx(2, "sanctions-screening"));
    }

    function test_un_item_signe_au_bon_code_satisfait_toujours_le_controle() public view {
        pol.run(address(0), SUBJECT, bytes4(0), new bytes[](0), _ctx(0, "sanctions-screening"));
    }
}
