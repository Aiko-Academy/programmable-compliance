// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {VleiAttestationPolicy} from "./VleiAttestationPolicy.sol";

/// @notice The vLEI policy alone, called as the manager calls it: each refusal has its test, each with the exact
///         reason, and the compatibility of the extended context with the policies already installed (which decode the array alone).
contract VleiAttestationPolicyTest is Test {
    address internal constant MANAGER = address(0xAA);
    address internal constant WSRC = address(0xD6); // source wrapper: the screened party is the from
    address internal constant WARR = address(0xD5); // arrival wrapper: the screened party is the to
    address internal constant ADAPTER = address(0xAD);
    address internal constant COMPOSER = address(0xC0);
    address internal constant RETURN_RECEIVER = address(0xEE);
    bytes16 internal constant UETR = bytes16(0x538a859d49a9960cbce077e6d61df36f);
    bytes20 internal constant LEI = bytes20("DEMO00FIFR0000000034");
    bytes32 internal constant ROOT = keccak256("EtestRootAid");
    bytes32 internal constant TERMS = keccak256("DEMO reliance terms");
    bytes32 internal constant DISPUTE = keccak256("DEMO dispute route");
    bytes32 internal constant SOURCE = keccak256("DEMO TEL registry");
    uint8 internal constant ALLOC = 1;
    uint256 internal constant AMOUNT = 1000e18;
    string internal constant P = "VleiAttestationPolicy: ";
    bytes4 internal constant SEL = bytes4(keccak256("transferFrom(address,address,uint256)"));

    VleiAttestationPolicy internal pol;
    uint256 internal verifierKey = 0xA11CE;
    address internal verifier;
    address internal payer = address(0xF00D);
    address internal benef = address(0xBEEF);

    function setUp() public {
        vm.chainId(11155111);
        vm.warp(1_789_000_000);
        verifier = vm.addr(verifierKey);
        pol = new VleiAttestationPolicy(MANAGER, address(this));
        pol.setVerifier(verifier, true);
        uint8 oorOrAgent = uint8(1 << 1) | uint8(1 << 3);
        pol.setConfig(WSRC, 0, 3600, oorOrAgent, ROOT, TERMS, ALLOC, DISPUTE);
        pol.setConfig(WARR, 1, 3600, uint8(1 << 1) | uint8(1 << 2), ROOT, TERMS, ALLOC, DISPUTE);
        pol.setConduit(WSRC, RETURN_RECEIVER, true);
    }

    // ── tools ──────────────────────────────────────────────────────────────────────────────────────

    function _att(address wallet, address asset) internal view returns (VleiAttestationPolicy.VleiAttestation memory a) {
        a = VleiAttestationPolicy.VleiAttestation({
            uetr: UETR,
            wallet: wallet,
            lei: LEI,
            role: 1,
            credentialSaid: keccak256("EoorCredentialSaid"),
            holderAid: keccak256("EholderAid"),
            rootAid: ROOT,
            mandateSaid: bytes32(0),
            maxAmount: 0,
            asset: asset,
            chainId: block.chainid,
            verifiedAt: uint64(block.timestamp - 60),
            termsHash: TERMS,
            allocation: ALLOC,
            disputeRef: DISPUTE,
            sourceRef: SOURCE
        });
    }

    function _sign(VleiAttestationPolicy.VleiAttestation memory a, uint256 key)
        internal
        view
        returns (VleiAttestationPolicy.VleiProof memory p)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, pol.digest(a));
        p = VleiAttestationPolicy.VleiProof(a, r, s, v);
    }

    function _items(bytes16 uetr) internal pure returns (ComplianceTypes.AttestationItem[] memory items) {
        items = new ComplianceTypes.AttestationItem[](2);
        for (uint256 i; i < 2; ++i) {
            items[i].kind = 0;
            items[i].orgId = keccak256("node");
            items[i].sig = ComplianceTypes.CheckResult(uetr, i == 0 ? "customer-due-diligence" : "transaction-threshold", true, bytes32(uint256(i + 1)), bytes32(0), 1_788_999_990);
            items[i].r = bytes32(uint256(7));
            items[i].s = bytes32(uint256(8));
            items[i].qx = bytes32(uint256(9));
            items[i].qy = bytes32(uint256(27));
        }
    }

    function _ctx(VleiAttestationPolicy.VleiProof memory p) internal pure returns (bytes memory) {
        return abi.encode(_items(UETR), p);
    }

    function _params(address from, address to, uint256 amount) internal pure returns (bytes[] memory ps) {
        ps = new bytes[](3);
        ps[0] = abi.encode(from);
        ps[1] = abi.encode(to);
        ps[2] = abi.encode(amount);
    }

    function _run(address subject, address from, address to, uint256 amount, bytes memory ctx) internal returns (IPolicy.PolicyResult) {
        vm.prank(MANAGER);
        return pol.run(ADAPTER, subject, SEL, _params(from, to, amount), ctx);
    }

    function _expectReject(string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(IPolicy.PolicyRejected.selector, string.concat(P, reason)));
    }

    // ── the compliant path ──────────────────────────────────────────────────────────────────────────

    function test_compliant_source_then_trace_and_single_use() public {
        bytes memory ctx = _ctx(_sign(_att(payer, WSRC), verifierKey));
        assertEq(uint8(_run(WSRC, payer, ADAPTER, AMOUNT, ctx)), uint8(IPolicy.PolicyResult.Continue));

        vm.expectEmit(true, true, true, true, address(pol));
        emit VleiAttestationPolicy.VleiReliedUpon(
            WSRC, UETR, payer, LEI, 1, keccak256("EoorCredentialSaid"), keccak256("EholderAid"), ROOT, bytes32(0),
            uint64(block.timestamp - 60), VleiAttestationPolicy.RelianceTerms(TERMS, ALLOC, DISPUTE, SOURCE), verifier
        );
        vm.prank(MANAGER);
        pol.postRun(ADAPTER, WSRC, SEL, _params(payer, ADAPTER, AMOUNT), ctx);

        _expectReject("attestation already used");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_arrival_checks_the_beneficiary() public {
        bytes memory ctx = _ctx(_sign(_att(benef, WARR), verifierKey));
        assertEq(uint8(_run(WARR, COMPOSER, benef, 1469e18, ctx)), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_runFor_returns_the_same_verdict() public view {
        bytes memory ctx = _ctx(_sign(_att(payer, WSRC), verifierKey));
        assertEq(uint8(pol.runFor(WSRC, payer, ADAPTER, AMOUNT, ctx)), uint8(IPolicy.PolicyResult.Continue));
    }

    // ── each refusal ────────────────────────────────────────────────────────────────────────────────

    function test_refusal_without_a_vlei_attestation() public {
        _expectReject("no vLEI attestation supplied");
        _run(WSRC, payer, ADAPTER, AMOUNT, abi.encode(_items(UETR)));
    }

    function test_refusal_unknown_verifier() public {
        bytes memory ctx = _ctx(_sign(_att(payer, WSRC), 0xBAD));
        _expectReject("not signed by a registered vLEI verifier");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_field_altered_after_signature() public {
        VleiAttestationPolicy.VleiProof memory p = _sign(_att(payer, WSRC), verifierKey);
        p.att.lei = bytes20("DEMO00OTHER000000099");
        _expectReject("not signed by a registered vLEI verifier");
        _run(WSRC, payer, ADAPTER, AMOUNT, _ctx(p));
    }

    function test_refusal_revoked_verifier() public {
        bytes memory ctx = _ctx(_sign(_att(payer, WSRC), verifierKey));
        pol.setVerifier(verifier, false);
        _expectReject("not signed by a registered vLEI verifier");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_malleable_signature() public {
        VleiAttestationPolicy.VleiProof memory p = _sign(_att(payer, WSRC), verifierKey);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        p.s = bytes32(n - uint256(p.s));
        p.v = p.v == 27 ? 28 : 27;
        _expectReject("not signed by a registered vLEI verifier");
        _run(WSRC, payer, ADAPTER, AMOUNT, _ctx(p));
    }

    function test_refusal_another_transfer() public {
        bytes memory ctx = abi.encode(_items(bytes16(uint128(1))), _sign(_att(payer, WSRC), verifierKey));
        _expectReject("attestation is for another transfer");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_another_asset() public {
        bytes memory ctx = _ctx(_sign(_att(payer, WARR), verifierKey));
        _expectReject("attestation is for another asset or chain");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_another_chain() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.chainId = 421614;
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        _expectReject("attestation is for another asset or chain");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_attestation_stolen_by_another_wallet() public {
        bytes memory ctx = _ctx(_sign(_att(payer, WSRC), verifierKey));
        _expectReject("attestation is for another wallet");
        _run(WSRC, address(0x5602), ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_another_root() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.rootAid = keccak256("EanotherRoot");
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        _expectReject("credential does not chain to the pinned root");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_role_not_accepted() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.role = 2; // ECR: the source only accepts OOR and agent
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        _expectReject("role not accepted for this asset");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_verification_too_old() public {
        bytes memory ctx = _ctx(_sign(_att(payer, WSRC), verifierKey));
        vm.warp(block.timestamp + 3600);
        _expectReject("vLEI verification is too old");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_verification_in_the_future() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.verifiedAt = uint64(block.timestamp + 301);
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        _expectReject("verification time is in the future");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_agent_under_a_mandate_then_above() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.role = 3;
        a.mandateSaid = keccak256("EmandateSaid");
        a.maxAmount = 2000e18;
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        assertEq(uint8(_run(WSRC, payer, ADAPTER, 2000e18, ctx)), uint8(IPolicy.PolicyResult.Continue));
        _expectReject("amount above the mandate");
        _run(WSRC, payer, ADAPTER, 2000e18 + 1, ctx);
    }

    function test_refusal_agent_without_a_mandate() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.role = 3;
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        _expectReject("agent without a mandate");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_an_unchecked_conduit() public {
        assertEq(uint8(_run(WSRC, RETURN_RECEIVER, payer, AMOUNT, "")), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_disabled_lets_it_pass() public {
        pol.disable(WSRC);
        assertEq(uint8(_run(WSRC, payer, ADAPTER, AMOUNT, "")), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_only_the_manager_writes() public {
        bytes memory ctx = _ctx(_sign(_att(payer, WSRC), verifierKey));
        vm.expectRevert(VleiAttestationPolicy.Unauthorized.selector);
        pol.postRun(ADAPTER, WSRC, SEL, _params(payer, ADAPTER, AMOUNT), ctx);
    }

    function test_only_the_owner_administers() public {
        vm.prank(address(0xDEAD));
        vm.expectRevert(VleiAttestationPolicy.NotOwner.selector);
        pol.setVerifier(address(0xDEAD), true);
    }

    // ── reliance terms ────────────────────────────────────────────────────────────────────────

    function test_refusal_terms_different_from_the_pinned_ones() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.termsHash = keccak256("DEMO other terms");
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        _expectReject("attestation carries other reliance terms than the pinned ones");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_an_allocation_different_from_the_pinned_one() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.allocation = 2;
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        _expectReject("attestation carries other reliance terms than the pinned ones");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_refusal_a_different_dispute_reference() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.disputeRef = keccak256("DEMO other route");
        bytes memory ctx = _ctx(_sign(a, verifierKey));
        _expectReject("attestation carries other reliance terms than the pinned ones");
        _run(WSRC, payer, ADAPTER, AMOUNT, ctx);
    }

    function test_the_consulted_source_is_signed_and_not_checked() public {
        VleiAttestationPolicy.VleiAttestation memory a = _att(payer, WSRC);
        a.sourceRef = keccak256("DEMO another registry");
        assertEq(uint8(_run(WSRC, payer, ADAPTER, AMOUNT, _ctx(_sign(a, verifierKey)))), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_refusal_configuration_without_terms() public {
        vm.expectRevert(bytes("vlei: bad config"));
        pol.setConfig(WSRC, 0, 3600, 2, ROOT, bytes32(0), ALLOC, DISPUTE);
        vm.expectRevert(bytes("vlei: bad config"));
        pol.setConfig(WSRC, 0, 3600, 2, ROOT, TERMS, ALLOC, bytes32(0));
    }

    function test_refusal_unknown_allocation_scheme() public {
        vm.expectRevert(bytes("vlei: unknown allocation scheme"));
        pol.setConfig(WSRC, 0, 3600, 2, ROOT, TERMS, 0, DISPUTE);
        vm.expectRevert(bytes("vlei: unknown allocation scheme"));
        pol.setConfig(WSRC, 0, 3600, 2, ROOT, TERMS, 5, DISPUTE);
    }

    function test_configOf_returns_the_terms() public view {
        VleiAttestationPolicy.Config memory c = pol.configOf(WSRC);
        assertEq(c.termsHash, TERMS);
        assertEq(c.allocation, ALLOC);
        assertEq(c.disputeRef, DISPUTE);
    }

    /// @dev A version 1 proof (12 fields, offset at 15 words) does not pass: it is rejected as an absence of proof.
    function test_refusal_a_version_1_proof() public {
        ComplianceTypes.AttestationItem[] memory items = _items(UETR);
        V1Proof memory old = V1Proof(
            V1Attestation(UETR, payer, LEI, 1, keccak256("c"), keccak256("h"), ROOT, bytes32(0), 0, WSRC, block.chainid, uint64(block.timestamp - 60)),
            bytes32(uint256(1)), bytes32(uint256(2)), 27
        );
        _expectReject("no vLEI attestation supplied");
        _run(WSRC, payer, ADAPTER, AMOUNT, abi.encode(items, old));
    }

    struct V1Attestation {
        bytes16 uetr;
        address wallet;
        bytes20 lei;
        uint8 role;
        bytes32 credentialSaid;
        bytes32 holderAid;
        bytes32 rootAid;
        bytes32 mandateSaid;
        uint256 maxAmount;
        address asset;
        uint256 chainId;
        uint64 verifiedAt;
    }

    struct V1Proof {
        V1Attestation att;
        bytes32 r;
        bytes32 s;
        uint8 v;
    }

    // ── compatibility: the policies already installed read the same array in the extended context ─────────────

    function test_the_extended_context_decodes_like_the_array_alone() public view {
        ComplianceTypes.AttestationItem[] memory items = _items(UETR);
        bytes memory extended = abi.encode(items, _sign(_att(payer, WSRC), verifierKey));
        ComplianceTypes.AttestationItem[] memory read = abi.decode(extended, (ComplianceTypes.AttestationItem[]));
        assertEq(keccak256(abi.encode(read)), keccak256(abi.encode(items)));
        assertEq(uint256(bytes32(this._firstWord(extended))), 32 + 19 * 32);
    }

    function _firstWord(bytes calldata b) external pure returns (bytes32) {
        return bytes32(b[0:32]);
    }
}
