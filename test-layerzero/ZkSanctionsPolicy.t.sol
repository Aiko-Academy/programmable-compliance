// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "./SanctionsRootRegistry.sol";
import {AtelierZkSanctionsPolicy, IZkVerifierLite, IIdentityLite} from "./AtelierZkSanctionsPolicy.sol";

/// @dev Fake verifier, named as such. It proves nothing about the circuit (the real verifier is exercised in
///      ZkSanctionsReal.t.sol): it models the only property of a real verifier, a proof made for given public
///      inputs does not verify for others. The first word of the proof says for which party it was made
///      (1 payer, 2 beneficiary).
contract MockZkVerifierProvesNothing is IZkVerifierLite {
    uint256 public provedRoot;
    uint256 public provedBinding;
    uint256 public provedType;
    uint256 public idPayer;
    uint256 public idBenef;
    bool public enabled = true;

    function prepare(uint256 root, uint256 binding, uint256 idType, uint256 payer, uint256 benef) external {
        provedRoot = root;
        provedBinding = binding;
        provedType = idType;
        idPayer = payer;
        idBenef = benef;
    }

    function setEnabled(bool e) external {
        enabled = e;
    }

    function verify(bytes calldata proof, uint256[] calldata pub) external view returns (bool) {
        if (!enabled || proof.length != 256 || pub.length != 4) return false;
        uint256 role = uint256(bytes32(proof[0:32]));
        uint256 expectedId = role == 1 ? idPayer : role == 2 ? idBenef : type(uint256).max;
        return pub[0] == provedRoot && pub[1] == provedBinding && pub[2] == provedType && pub[3] == expectedId;
    }
}

contract MockIdentity is IIdentityLite {
    mapping(address => bytes32) public getIdentity;

    function set(address a, bytes32 ccid) external {
        getIdentity[a] = ccid;
    }
}

contract ZkSanctionsPolicyTest is Test {
    address internal constant MANAGER = address(0xAA);
    address internal constant PUBLISHER = address(0xBB);
    address internal constant WRAP = address(0xC1);
    address internal constant PAYER = address(0xA1);
    address internal constant BENEF = address(0xB1);
    bytes32 internal constant LIST = keccak256("OFAC+EU+UN");
    bytes16 internal constant UETR = bytes16(0x538a859d49a9960cbce077e6d61df36f);
    uint256 internal constant AMOUNT = 1000e18;
    uint256 internal constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    SanctionsRootRegistry internal reg;
    MockZkVerifierProvesNothing internal mock;
    AtelierZkSanctionsPolicy internal pol;

    function setUp() public {
        vm.warp(1_789_000_000);
        reg = new SanctionsRootRegistry(PUBLISHER, 1 hours);
        mock = new MockZkVerifierProvesNothing();
        pol = new AtelierZkSanctionsPolicy(MANAGER, address(this), reg, mock);
        pol.setConfig(WRAP, LIST, 24 hours, 1, IIdentityLite(address(0)));
        vm.prank(PUBLISHER);
        reg.publish(LIST, keccak256("root-1"), 1);
        _prepareFor(UETR, PAYER, BENEF, AMOUNT);
    }

    function _prepareFor(bytes16 uetr, address from, address to, uint256 amount) internal {
        SanctionsRootRegistry.Root memory r = reg.current(LIST);
        mock.prepare(uint256(r.root) % FIELD, pol.bindingOf(WRAP, uetr, from, to, amount), 1, uint256(uint160(from)), uint256(uint160(to)));
    }

    function _item(bytes16 uetr, uint256 role) internal pure returns (ComplianceTypes.AttestationItem memory it) {
        it.kind = 2;
        it.orgId = bytes32(role); // a[0]: for whom the proof was made
        it.sig = ComplianceTypes.CheckResult(uetr, "sanctions-screening", true, bytes32(uint256(2)), bytes32(uint256(3)), 4);
        it.r = bytes32(uint256(5));
        it.s = bytes32(uint256(6));
        it.qx = bytes32(uint256(7));
        it.qy = bytes32(uint256(8));
    }

    function _ctx(bytes16 uetr) internal pure returns (bytes memory) {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](2);
        items[0] = _item(uetr, 1);
        items[1] = _item(uetr, 2);
        return abi.encode(items);
    }

    function _params(address from, address to, uint256 amount) internal pure returns (bytes[] memory p) {
        p = new bytes[](3);
        p[0] = abi.encode(from);
        p[1] = abi.encode(to);
        p[2] = abi.encode(amount);
    }

    function _run(bytes16 uetr, address from, address to, uint256 amount) internal view returns (IPolicy.PolicyResult) {
        return pol.run(address(0), WRAP, bytes4(0), _params(from, to, amount), _ctx(uetr));
    }

    function _expectRefusal(string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(IPolicy.PolicyRejected.selector, reason));
    }

    function test_proof_tied_to_the_transfer_and_the_current_root_passes() public view {
        assertEq(uint8(_run(UETR, PAYER, BENEF, AMOUNT)), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_invalid_proof_is_refused_with_its_reason() public {
        mock.setEnabled(false);
        _expectRefusal("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_proof_made_for_another_transfer_is_refused() public {
        _expectRefusal("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, BENEF, AMOUNT + 1); // another amount
    }

    function test_proof_made_for_another_beneficiary_or_payer_is_refused() public {
        _expectRefusal("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, address(0xB2), AMOUNT);
    }

    function test_proof_made_for_another_chain_is_refused() public {
        vm.chainId(421614);
        _expectRefusal("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_proof_made_for_a_replaced_root_is_refused() public {
        vm.warp(block.timestamp + 2 hours);
        vm.prank(PUBLISHER);
        reg.publish(LIST, keccak256("root-2"), 2); // the list moved: the proof on root `root-1` no longer holds
        _expectRefusal("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, BENEF, AMOUNT);
        _prepareFor(UETR, PAYER, BENEF, AMOUNT); // the issuer proves again on the current root: passes
        assertEq(uint8(_run(UETR, PAYER, BENEF, AMOUNT)), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_a_stale_root_refuses_even_with_a_valid_proof() public {
        vm.warp(block.timestamp + 24 hours + 1);
        _expectRefusal("ZkSanctionsPolicy: sanctions root is stale");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_no_published_root_refuses() public {
        pol.setConfig(WRAP, keccak256("another list"), 24 hours, 1, IIdentityLite(address(0)));
        _expectRefusal("ZkSanctionsPolicy: no sanctions root published");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_without_a_proof_item_refuses() public {
        _expectRefusal("ZkSanctionsPolicy: no sanctions proof supplied");
        pol.run(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), hex"");
    }

    function test_replay_of_an_already_consumed_proof_is_refused() public {
        vm.prank(MANAGER);
        pol.postRun(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), _ctx(UETR));
        _expectRefusal("ZkSanctionsPolicy: proof already used");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_only_the_manager_consumes() public {
        vm.expectRevert(AtelierZkSanctionsPolicy.Unauthorized.selector);
        pol.postRun(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), _ctx(UETR));
    }

    function test_a_payer_proof_in_place_of_the_beneficiarys_is_refused() public {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](2);
        items[0] = _item(UETR, 1);
        items[1] = _item(UETR, 1); // the same proof twice: it does not hold for the beneficiary
        _expectRefusal("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        pol.run(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), abi.encode(items));
    }

    function test_a_single_proof_is_not_enough() public {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](1);
        items[0] = _item(UETR, 1);
        _expectRefusal("ZkSanctionsPolicy: no sanctions proof supplied");
        pol.run(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), abi.encode(items));
    }

    function test_lei_mode_reads_the_ccid_of_the_registry_and_refuses_a_party_without_identity() public {
        MockIdentity id = new MockIdentity();
        pol.setConfig(WRAP, LIST, 24 hours, 2, id);
        bytes32 cp = keccak256("LEI-payer");
        bytes32 cb = keccak256("LEI-beneficiary");
        id.set(PAYER, cp);
        id.set(BENEF, cb);
        SanctionsRootRegistry.Root memory r = reg.current(LIST);
        mock.prepare(uint256(r.root) % FIELD, pol.bindingOf(WRAP, UETR, PAYER, BENEF, AMOUNT), 2, uint256(cp) % FIELD, uint256(cb) % FIELD);
        assertEq(uint8(_run(UETR, PAYER, BENEF, AMOUNT)), uint8(IPolicy.PolicyResult.Continue));
        id.set(BENEF, bytes32(0));
        _expectRefusal("ZkSanctionsPolicy: party has no identity to screen");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_lei_mode_without_an_identity_registry_is_refused_at_configuration() public {
        vm.expectRevert(bytes("zk-sanctions: bad idType"));
        pol.setConfig(WRAP, LIST, 24 hours, 2, IIdentityLite(address(0)));
    }

    // ── the root registry ───────────────────────────────────────────────────────────────────────────

    function test_only_the_publisher_publishes() public {
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert(abi.encodeWithSelector(SanctionsRootRegistry.NotPublisher.selector, address(this)));
        reg.publish(LIST, keccak256("x"), 2);
    }

    function test_publication_too_soon_or_a_version_behind_is_refused() public {
        vm.startPrank(PUBLISHER);
        SanctionsRootRegistry.Root memory r = reg.current(LIST);
        vm.expectRevert(abi.encodeWithSelector(SanctionsRootRegistry.PublishedTooSoon.selector, LIST, r.publishedAt + 1 hours));
        reg.publish(LIST, keccak256("x"), 2);
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(abi.encodeWithSelector(SanctionsRootRegistry.ListVersionNotIncreasing.selector, 1, 1));
        reg.publish(LIST, keccak256("x"), 1);
        vm.expectRevert(SanctionsRootRegistry.EmptyRoot.selector);
        reg.publish(LIST, bytes32(0), 2);
        vm.stopPrank();
    }
}
