// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "./SanctionsRootRegistry.sol";
import {IZkVerifierLite} from "./AtelierZkSanctionsPolicy.sol";
import {AtelierZkSanctionsArrivalPolicy} from "./AtelierZkSanctionsArrivalPolicy.sol";
import {SanctionsNonMembershipVerifier} from "./SanctionsNonMembershipVerifier.sol";
import {GnarkSanctionsAdapter, ISanctionsVerifier} from "./GnarkSanctionsAdapter.sol";

/// @notice Real proofs, real verifier, arrival leg: the wSGDX transfer that the composer (the Onchain FX
///         Provider) makes to the beneficiary, two lists (SAN01 public, SAN02 private to the beneficiary's institution),
///         two parties each, range binding. Fixtures: `zk/sanctions/fixtures-arrival.sh`.
contract ZkSanctionsArrivalTest is Test {
    address internal constant MANAGER = address(0xAA);
    address internal constant PUB_PUBLISHER = address(0xBB);
    address internal constant FI_SG = address(0xF1); // the beneficiary's institution, publisher of its private list
    address internal constant WSGD = address(0xD5);
    address internal constant COMPOSER = address(0xC0);
    address internal constant ORIG = address(0xA1);
    address internal constant BENEF = address(0xB1);
    bytes16 internal constant UETR = bytes16(0x538a859d49a9960cbce077e6d61df36f);
    uint256 internal constant MIN = 1450e18;
    uint256 internal constant MAX = 1500e18;
    uint256 internal constant AMOUNT = 1469e18;
    string internal constant DIR = "zk/sanctions/fixtures/";

    SanctionsRootRegistry internal pubReg;
    SanctionsRootRegistry internal privReg;
    AtelierZkSanctionsArrivalPolicy internal pol;
    bytes32 internal pubList;
    bytes32 internal privList;

    function setUp() public {
        vm.chainId(421614);
        vm.warp(1_789_000_000);
        string memory rp = vm.readFile(string.concat(DIR, "root.json"));
        string memory rv = vm.readFile(string.concat(DIR, "root-private.json"));
        pubList = vm.parseJsonBytes32(rp, ".listId");
        privList = vm.parseJsonBytes32(rv, ".listId");
        pubReg = new SanctionsRootRegistry(PUB_PUBLISHER, 1 hours);
        privReg = new SanctionsRootRegistry(FI_SG, 1 hours); // a distinct registry, a distinct publisher
        vm.prank(PUB_PUBLISHER);
        pubReg.publish(pubList, vm.parseJsonBytes32(rp, ".racine"), 1);
        vm.prank(FI_SG);
        privReg.publish(privList, vm.parseJsonBytes32(rv, ".racine"), 1);
        GnarkSanctionsAdapter adapter = new GnarkSanctionsAdapter(ISanctionsVerifier(address(new SanctionsNonMembershipVerifier())));
        pol = new AtelierZkSanctionsArrivalPolicy(MANAGER, address(this), IZkVerifierLite(address(adapter)));
        pol.setConfig(WSGD, COMPOSER);
        pol.addList(WSGD, pubReg, pubList, 24 hours, "SAN01");
        pol.addList(WSGD, privReg, privList, 24 hours, "SAN02");
    }

    function _zk(string memory file) internal view returns (ComplianceTypes.AttestationItem memory it) {
        bytes32[] memory w = vm.parseJsonBytes32Array(vm.readFile(string.concat(DIR, file)), ".preuve");
        it.kind = 2;
        it.orgId = w[0];
        it.sig = ComplianceTypes.CheckResult(UETR, "sanctions-zkp-public", true, w[1], w[2], uint256(w[3]));
        it.r = w[4];
        it.s = w[5];
        it.qx = w[6];
        it.qy = w[7];
    }

    function _attestation() internal view returns (ComplianceTypes.AttestationItem memory it) {
        it.kind = 0;
        it.sig = ComplianceTypes.CheckResult(UETR, "arrival-attestation", true, bytes32(0), bytes32((MIN << 128) | MAX), block.timestamp);
    }

    function _ctx(ComplianceTypes.AttestationItem[] memory zk) internal view returns (bytes memory) {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](zk.length + 1);
        items[0] = _attestation();
        for (uint256 i; i < zk.length; ++i) items[i + 1] = zk[i];
        return abi.encode(items);
    }

    function _four() internal view returns (ComplianceTypes.AttestationItem[] memory z) {
        z = new ComplianceTypes.AttestationItem[](4);
        z[0] = _zk("arrival-pub-orderer.json");
        z[1] = _zk("arrival-pub-beneficiary.json");
        z[2] = _zk("arrival-priv-orderer.json");
        z[3] = _zk("arrival-priv-beneficiary.json");
    }

    function _params(address from, uint256 amount) internal pure returns (bytes[] memory p) {
        p = new bytes[](3);
        p[0] = abi.encode(from);
        p[1] = abi.encode(BENEF);
        p[2] = abi.encode(amount);
    }

    function _stage() internal {
        vm.prank(COMPOSER);
        pol.stageOriginator(WSGD, ORIG);
    }

    function _run(bytes memory ctx, uint256 amount) internal view returns (IPolicy.PolicyResult) {
        return pol.run(address(0), WSGD, bytes4(0), _params(COMPOSER, amount), ctx);
    }

    function _refusal(string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(IPolicy.PolicyRejected.selector, reason));
    }

    string internal constant P = "ZkSanctionsArrivalPolicy: ";

    function test_four_real_proofs_pass_and_the_gas_is_reported() public {
        _stage();
        bytes memory ctx = _ctx(_four());
        uint256 g = gasleft();
        IPolicy.PolicyResult r = _run(ctx, AMOUNT);
        emit log_named_uint("run gas (four Groth16 verifications, two lists)", g - gasleft());
        assertEq(uint8(r), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_the_runFor_precheck_returns_the_same_verdict_without_declaration() public view {
        assertEq(
            uint8(pol.runFor(WSGD, ORIG, BENEF, AMOUNT, _ctx(_four()))), uint8(IPolicy.PolicyResult.Continue)
        );
    }

    function test_without_a_declared_originator_refuses() public {
        _refusal(string.concat(P, "originator not declared by the provider"));
        _run(_ctx(_four()), AMOUNT);
    }

    function test_only_the_composer_declares_the_originator() public {
        vm.expectRevert(AtelierZkSanctionsArrivalPolicy.NotComposer.selector);
        pol.stageOriginator(WSGD, ORIG);
    }

    function test_a_transfer_whose_from_is_not_the_composer_is_not_its_subject() public view {
        assertEq(
            uint8(pol.run(address(0), WSGD, bytes4(0), _params(address(0x99), AMOUNT), hex"")), uint8(IPolicy.PolicyResult.Continue)
        );
    }

    function test_an_amount_outside_the_attested_range_is_refused() public {
        _stage();
        bytes memory ctx = _ctx(_four());
        _refusal(string.concat(P, "amount outside the attested range"));
        _run(ctx, MAX + 1);
    }

    function test_an_amount_below_the_range_is_refused() public {
        _stage();
        bytes memory ctx = _ctx(_four());
        _refusal(string.concat(P, "amount outside the attested range"));
        _run(ctx, MIN - 1);
    }

    function test_an_altered_public_proof_names_SAN01() public {
        _stage();
        ComplianceTypes.AttestationItem[] memory z = _four();
        z[1].r = bytes32(uint256(z[1].r) ^ 1);
        bytes memory ctx = _ctx(z);
        _refusal(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(ctx, AMOUNT);
    }

    function test_an_altered_private_proof_names_SAN02() public {
        _stage();
        ComplianceTypes.AttestationItem[] memory z = _four();
        z[3].r = bytes32(uint256(z[3].r) ^ 1);
        bytes memory ctx = _ctx(z);
        _refusal(string.concat(P, "SAN02 sanctions proof is not valid for this transfer"));
        _run(ctx, AMOUNT);
    }

    function test_an_originator_declared_different_from_the_one_of_the_proofs_is_refused() public {
        vm.prank(COMPOSER);
        pol.stageOriginator(WSGD, address(0xA2));
        bytes memory ctx = _ctx(_four());
        _refusal(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(ctx, AMOUNT);
    }

    function test_proofs_of_the_originator_and_the_beneficiary_swapped_are_refused() public {
        _stage();
        ComplianceTypes.AttestationItem[] memory z = _four();
        (z[0], z[1]) = (z[1], z[0]);
        bytes memory ctx = _ctx(z);
        _refusal(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(ctx, AMOUNT);
    }

    function test_lists_in_the_wrong_order_are_refused() public {
        _stage();
        ComplianceTypes.AttestationItem[] memory z = _four();
        (z[0], z[2]) = (z[2], z[0]);
        (z[1], z[3]) = (z[3], z[1]);
        bytes memory ctx = _ctx(z);
        _refusal(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(ctx, AMOUNT);
    }

    function test_two_proofs_instead_of_four_are_refused() public {
        _stage();
        ComplianceTypes.AttestationItem[] memory z = new ComplianceTypes.AttestationItem[](2);
        z[0] = _zk("arrival-pub-orderer.json");
        z[1] = _zk("arrival-pub-beneficiary.json");
        bytes memory ctx = _ctx(z);
        _refusal(string.concat(P, "no sanctions proof supplied"));
        _run(ctx, AMOUNT);
    }

    function test_without_a_range_attestation_refuses() public {
        _stage();
        ComplianceTypes.AttestationItem[] memory z = _four();
        _refusal(string.concat(P, "no range attestation supplied"));
        pol.run(address(0), WSGD, bytes4(0), _params(COMPOSER, AMOUNT), abi.encode(z));
    }

    function test_a_stale_private_root_names_SAN02() public {
        _stage();
        bytes memory ctx = _ctx(_four());
        vm.warp(block.timestamp + 24 hours + 1);
        vm.prank(PUB_PUBLISHER);
        pubReg.publish(pubList, vm.parseJsonBytes32(vm.readFile(string.concat(DIR, "root.json")), ".racine"), 2); // the public one stays fresh
        _refusal(string.concat(P, "SAN02 sanctions root is stale"));
        _run(ctx, AMOUNT);
    }

    function test_the_private_list_publishes_only_through_the_beneficiarys_institution() public {
        vm.warp(block.timestamp + 2 hours);
        vm.prank(PUB_PUBLISHER); // the publisher of the public list has no right over the private list
        vm.expectRevert(abi.encodeWithSelector(SanctionsRootRegistry.NotPublisher.selector, PUB_PUBLISHER));
        privReg.publish(privList, keccak256("x"), 2);
    }

    function test_a_replaced_private_root_invalidates_the_proof() public {
        _stage();
        bytes memory ctx = _ctx(_four());
        vm.warp(block.timestamp + 2 hours);
        vm.prank(FI_SG);
        privReg.publish(privList, keccak256("updated private list"), 2);
        _refusal(string.concat(P, "SAN02 sanctions proof is not valid for this transfer"));
        _run(ctx, AMOUNT);
    }

    function test_replay_after_consumption_is_refused_and_the_declaration_is_cleared() public {
        _stage();
        bytes memory ctx = _ctx(_four());
        vm.prank(MANAGER);
        pol.postRun(address(0), WSGD, bytes4(0), _params(COMPOSER, AMOUNT), ctx);
        assertEq(pol.stagedOriginator(WSGD), address(0));
        // a new declaration by the same orderer for the same uetr: single use
        _stage();
        _refusal(string.concat(P, "proof already used"));
        _run(ctx, AMOUNT);
    }

    function test_only_the_manager_consumes() public {
        vm.expectRevert(AtelierZkSanctionsArrivalPolicy.Unauthorized.selector);
        pol.postRun(address(0), WSGD, bytes4(0), _params(COMPOSER, AMOUNT), _ctx(_four()));
    }

    function test_an_unconfigured_list_lets_nothing_pass() public {
        pol.setConfig(WSGD, COMPOSER); // clears the lists
        _stage();
        _refusal(string.concat(P, "no list configured"));
        _run(_ctx(_four()), AMOUNT);
    }

    function test_changing_the_composer_keeps_the_lists_and_removes_the_former_ones_rights() public {
        address replacement = address(0xC1);
        pol.setComposer(WSGD, replacement);
        assertEq(pol.listsOf(WSGD).length, 2);
        vm.prank(COMPOSER);
        vm.expectRevert(AtelierZkSanctionsArrivalPolicy.NotComposer.selector);
        pol.stageOriginator(WSGD, ORIG);
        vm.prank(replacement);
        pol.stageOriginator(WSGD, ORIG);
        vm.prank(address(0x77));
        vm.expectRevert(AtelierZkSanctionsArrivalPolicy.NotOwner.selector);
        pol.setComposer(WSGD, address(0x77));
    }

    function test_a_kind_2_item_with_the_wrong_code_is_not_taken_for_a_proof() public {
        _stage();
        ComplianceTypes.AttestationItem[] memory z = _four();
        z[0].sig.checkCode = "sanctions-screening"; // the code of the signed attestation, usurped
        bytes memory ctx = _ctx(z);
        // the item is ignored: the three remaining ones shift by one rank, the first proof no longer verifies
        _refusal(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(ctx, AMOUNT);
    }
}
