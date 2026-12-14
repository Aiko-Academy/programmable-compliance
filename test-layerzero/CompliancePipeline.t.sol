// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPolicyManager} from "../contracts/interfaces/IPolicyManager.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {ERC20TransferExtractor} from "../contracts/extractors/ERC20TransferExtractor.sol";
import {PolicyWrapperOZ4} from "./PolicyWrapperOZ4.sol";
import {
    AtelierPolicyManager,
    AtelierRequiredChecksPolicy,
    AtelierEnvelopeBindingPolicy,
    AtelierIdentityGatedPolicy,
    AtelierIds,
    AtelierCreds,
    IAtelierIdentity,
    IAtelierCredential
} from "./AtelierPolicies.sol";
import {TestAttestationValidatorPolicy} from "./TestAttestationValidatorPolicy.sol";
import {TestSeal} from "./TestSeal.sol";

/// @dev The stablecoin underlying of the leg (EURX on the Sepolia side, a demonstration image). The pack
///      imposes nothing on the wrapped token; it compiles here under the OZ4 version of the lz profile.
contract StablecoinEURX is ERC20 {
    constructor() ERC20("Demo EUR stablecoin", "EURX") {}

    function mint(address to, uint256 v) external {
        _mint(to, v);
    }
}

/// @title CompliancePipelineTest
/// @notice The witness that the compliance chain decides a transfer, under the `lz` profile (OZ 4.9.5)
///         and with the session doubles (PolicyWrapperOZ4, AtelierPolicies, TestSeal), the pipeline being the
///         pack's, read side by side: RequiredChecks (position 0), EnvelopeBinding (leg binding),
///         IdentityGated (vLEI of both parties), AttestationValidator (authenticity of the signature). The
///         LayerZero transport does not live here: this witness proves the atom (wrap -> setContext -> gated
///         transfer -> run), the base of the cross-chain leg. The session signature is secp256k1 (TestSeal,
///         ecrecover) and covers the same digest as the pack's P-256 one.
/// @dev A caller that sets the context in transient storage then gates in the same transaction, like the adapters.
///      Foundry treats each top-level call of the test as a transaction: the transient context does not survive
///      from one test call to the next, hence this contract (code placed at the holder's address by `vm.etch`).
contract TransientCaller {
    function transferWithTransient(PolicyWrapperOZ4 w, bytes calldata ctx, address to, uint256 amount) external {
        w.setContextTransient(ctx);
        w.transfer(to, amount);
    }

    function transferTwiceOnOneContext(PolicyWrapperOZ4 w, bytes calldata ctx, address to, uint256 amount) external {
        w.setContextTransient(ctx);
        w.transfer(to, amount / 2);
        w.transfer(to, amount / 2); // the context was consumed by the first one: the required checks policy refuses
    }
}

contract CompliancePipelineTest is Test {
    address internal constant OWNER = address(0x0BEE);
    address internal constant BANK_FR = address(0xA1);
    address internal constant BANK_SG = address(0xB1);
    address internal constant STRANGER = address(0xC1);
    bytes20 internal constant LEI_FR = bytes20("DEMO00FIFRPAYER00119");
    bytes20 internal constant LEI_SG = bytes20("DEMO00FISG1BENEF0172");
    bytes32 internal constant ORG = keccak256("node");
    uint256 internal constant NODE_KEY = 0xA11CE0000000000000000000000000000000000000000000000000000000B0B0;
    bytes16 internal constant UETR = bytes16(0x538a859d49a9960cbce077e6d61df36f);
    uint256 internal constant AMOUNT = 50e18;

    StablecoinEURX internal cash;
    PolicyWrapperOZ4 internal wrapper;
    AtelierPolicyManager internal manager;
    ERC20TransferExtractor internal extractor;
    AtelierRequiredChecksPolicy internal required;
    AtelierEnvelopeBindingPolicy internal binding;
    AtelierIdentityGatedPolicy internal identity;
    TestAttestationValidatorPolicy internal validator;
    AtelierIds internal ids;
    AtelierCreds internal creds;
    TestSeal internal seal;
    address internal signer;
    bytes32 internal kyb;
    string[] internal codes;

    function setUp() public {
        vm.warp(1_789_000_000);
        codes.push("customer-due-diligence");
        codes.push("sanctions-screening");
        codes.push("transaction-threshold");

        // the session verifier and the key of the Compliance Rules Engine (the node)
        seal = new TestSeal();
        signer = vm.addr(NODE_KEY);
        seal.registerKey(ORG, signer);

        // the session Identity Manager: two financial institutions, one KYB credential (vLEI) each
        ids = new AtelierIds();
        creds = new AtelierCreds();
        kyb = keccak256("KYB");
        bytes32 ccidFr = ids.registerIdentity(BANK_FR, LEI_FR);
        bytes32 ccidSg = ids.registerIdentity(BANK_SG, LEI_SG);
        creds.registerCredential(ccidFr, kyb, uint40(block.timestamp + 365 days), hex"01");
        creds.registerCredential(ccidSg, kyb, uint40(block.timestamp + 365 days), hex"01");

        // the Policy Manager (default ALLOW: the policies only return Continue, the pass comes from
        // the default rule), the extractor, the attached wrapper
        manager = new AtelierPolicyManager(OWNER, true);
        extractor = new ERC20TransferExtractor();
        cash = new StablecoinEURX();
        wrapper = new PolicyWrapperOZ4(IERC20(address(cash)), "Policy Wrapper wEURX", "wEURX", 18);
        wrapper.setPolicyManager(address(manager));

        // the four policies, in the order of the pipeline in service
        required = new AtelierRequiredChecksPolicy(address(manager), OWNER);
        binding = new AtelierEnvelopeBindingPolicy(address(manager), OWNER);
        identity = new AtelierIdentityGatedPolicy(
            address(manager), OWNER, IAtelierIdentity(address(ids)), IAtelierCredential(address(creds))
        );
        validator = new TestAttestationValidatorPolicy(address(manager), OWNER, seal);

        vm.startPrank(OWNER);
        manager.setExtractor(IERC20.transfer.selector, address(extractor));
        manager.setExtractor(IERC20.transferFrom.selector, address(extractor));
        required.setRequiredChecks(address(wrapper), codes);
        binding.setBinding(address(wrapper), 300, 60, true);
        bytes32[] memory none;
        bytes32[] memory leg = new bytes32[](3);
        leg[0] = keccak256("from");
        leg[1] = keccak256("to");
        leg[2] = keccak256("amount");
        bytes4[2] memory sels = [IERC20.transfer.selector, IERC20.transferFrom.selector];
        for (uint256 i; i < 2; ++i) {
            manager.addPolicyAt(address(wrapper), sels[i], address(required), none, 0);
            manager.addPolicy(address(wrapper), sels[i], address(binding), leg);
            manager.addPolicy(address(wrapper), sels[i], address(validator), none);
        }
        vm.stopPrank();

        // the FR institution wraps its stablecoins (PBM door, without a gate)
        cash.mint(BANK_FR, AMOUNT);
        vm.startPrank(BANK_FR);
        cash.approve(address(wrapper), AMOUNT);
        wrapper.depositFor(BANK_FR, AMOUNT);
        vm.stopPrank();
    }

    // ── helpers: an attestation signed by the node, bound to the leg ────────────────────────────────────
    function _signed(string memory code, address from, address to, uint256 amount, uint256 ts)
        internal
        view
        returns (ComplianceTypes.AttestationItem memory it)
    {
        bytes32 cdh = binding.commitment(UETR, from, to, amount, address(wrapper), code);
        TestSeal.CheckResult memory cr = TestSeal.CheckResult(UETR, code, true, cdh, bytes32(0), ts);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(NODE_KEY, seal.digest(cr));
        it.kind = ComplianceTypes.KIND_INSTITUTION;
        it.orgId = ORG;
        it.sig = ComplianceTypes.CheckResult(UETR, code, true, cdh, bytes32(0), ts);
        it.r = r;
        it.s = s;
        it.qx = bytes32(uint256(uint160(signer)));
        it.qy = bytes32(uint256(v));
    }

    function _attestation(address from, address to, uint256 amount) internal view returns (bytes memory) {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](3);
        for (uint256 i; i < 3; ++i) {
            items[i] = _signed(codes[i], from, to, amount, block.timestamp);
        }
        return abi.encode(items);
    }

    // ── the approved path: a compliant transfer settles ─────────────────────────────────────────────────
    function test_transfert_conforme_passe() public {
        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        vm.startPrank(BANK_FR);
        wrapper.setContext(ctx);
        wrapper.transfer(BANK_SG, AMOUNT);
        vm.stopPrank();
        assertEq(wrapper.balanceOf(BANK_SG), AMOUNT, "the beneficiary is paid");
        assertEq(wrapper.balanceOf(BANK_FR), 0, "the payer is debited");
        assertEq(cash.balanceOf(address(wrapper)), AMOUNT, "the underlying stays locked in the wrapper");
    }

    // ── transient context ───────────────────────────────────────────────────────────────────────────
    function test_contexte_transitoire_regle_dans_une_transaction() public {
        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        vm.etch(BANK_FR, address(new TransientCaller()).code);
        TransientCaller(BANK_FR).transferWithTransient(wrapper, ctx, BANK_SG, AMOUNT);
        assertEq(wrapper.balanceOf(BANK_SG), AMOUNT, "the beneficiary is paid through the transient context");
        assertEq(wrapper.balanceOf(BANK_FR), 0, "the payer is debited");
    }

    function test_contexte_transitoire_oublie_ne_survit_pas_a_la_transaction() public {
        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        vm.startPrank(BANK_FR);
        wrapper.setContextTransient(ctx); // one transaction
        vm.expectRevert(); // the transfer is another transaction: the context is no longer there
        wrapper.transfer(BANK_SG, AMOUNT);
        vm.stopPrank();
        assertEq(wrapper.balanceOf(BANK_FR), AMOUNT, "nothing moved");
    }

    function test_contexte_transitoire_est_consomme_par_le_premier_gate() public {
        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        vm.etch(BANK_FR, address(new TransientCaller()).code);
        vm.expectRevert();
        TransientCaller(BANK_FR).transferTwiceOnOneContext(wrapper, ctx, BANK_SG, AMOUNT);
        assertEq(wrapper.balanceOf(BANK_FR), AMOUNT, "everything reverted: a context serves only once");
    }

    // ── the refused paths: compliance decides, nothing moves ──────────────────────────────────────
    function test_sans_attestation_refuse() public {
        // no setContext: the first policy (required checks) refuses, the transfer reverts.
        uint256 before = wrapper.balanceOf(BANK_FR);
        vm.prank(BANK_FR);
        vm.expectRevert();
        wrapper.transfer(BANK_SG, AMOUNT);
        assertEq(wrapper.balanceOf(BANK_FR), before, "the payer's balance did not move");
        assertEq(wrapper.balanceOf(BANK_SG), 0, "the beneficiary received nothing");
    }

    function test_attestation_d_une_autre_partie_refusee() public {
        // no identity policy on the wrapper any more (reference design model): the beneficiary's check is the proof signed by its
        // node. A third party presenting another party's attestation is refused by the party binding, and nothing moves.
        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        vm.startPrank(BANK_FR);
        wrapper.setContext(ctx);
        vm.expectRevert(
            abi.encodeWithSelector(
                IPolicyManager.PolicyRunRejected.selector,
                IERC20.transfer.selector,
                address(binding),
                "LegBindingPolicy: proof is not bound to this transfer"
            )
        );
        wrapper.transfer(STRANGER, AMOUNT);
        vm.stopPrank();
        assertEq(wrapper.balanceOf(STRANGER), 0, "the stranger received nothing");
        assertEq(wrapper.balanceOf(BANK_FR), AMOUNT, "the payer keeps its balance");
    }

    // ── a single direction for the context (lot 2, 2026-10-18): it is read at the caller, as in the pack ──
    function test_un_tiers_approuve_ne_consomme_pas_le_contexte_d_un_autre_porteur() public {
        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        vm.startPrank(BANK_FR);
        wrapper.setContext(ctx);
        wrapper.approve(STRANGER, AMOUNT);
        vm.stopPrank();

        // The approved third party attempts the transferFrom: its own context is empty, the required checks
        // policy refuses. Under the old reading (context of `from`) it passed.
        vm.prank(STRANGER);
        vm.expectRevert();
        wrapper.transferFrom(BANK_FR, BANK_SG, AMOUNT);
        assertEq(wrapper.balanceOf(BANK_FR), AMOUNT, "nothing moved");

        // The holder's context was not cleared by the third party's refusal: the holder then settles.
        vm.prank(BANK_FR);
        wrapper.transfer(BANK_SG, AMOUNT);
        assertEq(wrapper.balanceOf(BANK_SG), AMOUNT, "the holder settles with its context intact");
    }

    function test_transferFrom_passe_avec_le_contexte_de_l_appelant() public {
        // the caller (here an infrastructure contract played by STRANGER) sets its own context, bound to the leg
        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        vm.prank(BANK_FR);
        wrapper.approve(STRANGER, AMOUNT);
        vm.startPrank(STRANGER);
        wrapper.setContext(ctx);
        wrapper.transferFrom(BANK_FR, BANK_SG, AMOUNT);
        vm.stopPrank();
        assertEq(wrapper.balanceOf(BANK_SG), AMOUNT);
    }

    function test_restriction_gel_et_pause_sont_reserves_au_proprietaire() public {
        vm.startPrank(STRANGER);
        vm.expectRevert(abi.encodeWithSelector(PolicyWrapperOZ4.NotOwner.selector, STRANGER));
        wrapper.restrict(BANK_FR, true, "x");
        vm.expectRevert(abi.encodeWithSelector(PolicyWrapperOZ4.NotOwner.selector, STRANGER));
        wrapper.freeze(BANK_FR, 1, "x");
        vm.expectRevert(abi.encodeWithSelector(PolicyWrapperOZ4.NotOwner.selector, STRANGER));
        wrapper.pause();
        vm.expectRevert(abi.encodeWithSelector(PolicyWrapperOZ4.NotOwner.selector, STRANGER));
        wrapper.unpause();
        vm.stopPrank();
        assertFalse(wrapper.paused());
        assertFalse(wrapper.isRestricted(BANK_FR));

        wrapper.pause(); // the owner (this test contract, the deployer) can
        assertTrue(wrapper.paused());
        wrapper.unpause();
        wrapper.restrict(BANK_FR, true, "x");
        assertTrue(wrapper.isRestricted(BANK_FR));
    }

    // ── lot 4 (2026-10-18): signers, rotation, revocation, threshold, replay ───────────────────────────
    uint256 internal constant KEY2 = 0xA11CE0000000000000000000000000000000000000000000000000000000B0B1;
    uint256 internal constant KEY3 = 0xA11CE0000000000000000000000000000000000000000000000000000000B0B2;
    uint256 internal constant SECP_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    function _refus(address policy, string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(IPolicyManager.PolicyRunRejected.selector, IERC20.transfer.selector, policy, reason));
    }

    function _itemWith(uint256 key, string memory code, address from, address to, uint256 amount)
        internal
        view
        returns (ComplianceTypes.AttestationItem memory it)
    {
        bytes32 cdh = binding.commitment(UETR, from, to, amount, address(wrapper), code);
        TestSeal.CheckResult memory cr = TestSeal.CheckResult(UETR, code, true, cdh, bytes32(0), block.timestamp);
        (uint8 v, bytes32 r, bytes32 sg) = vm.sign(key, seal.digest(cr));
        it.kind = ComplianceTypes.KIND_INSTITUTION;
        it.orgId = ORG;
        it.sig = ComplianceTypes.CheckResult(UETR, code, true, cdh, bytes32(0), block.timestamp);
        it.r = r;
        it.s = sg;
        it.qx = bytes32(uint256(uint160(vm.addr(key))));
        it.qy = bytes32(uint256(v));
    }

    /// @dev The three checks signed by the keys of `keys` (each key signs each check).
    function _attestationBy(uint256[] memory keys, address from, address to, uint256 amount)
        internal
        view
        returns (bytes memory)
    {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](3 * keys.length);
        for (uint256 c; c < 3; ++c) {
            for (uint256 k; k < keys.length; ++k) {
                items[c * keys.length + k] = _itemWith(keys[k], codes[c], from, to, amount);
            }
        }
        return abi.encode(items);
    }

    function _sendRefuse(bytes memory ctx, address policy, string memory reason) internal {
        vm.startPrank(BANK_FR);
        wrapper.setContext(ctx);
        _refus(policy, reason);
        wrapper.transfer(BANK_SG, AMOUNT);
        vm.stopPrank();
    }

    function _send(bytes memory ctx) internal {
        vm.startPrank(BANK_FR);
        wrapper.setContext(ctx);
        wrapper.transfer(BANK_SG, AMOUNT);
        vm.stopPrank();
    }

    function test_seul_le_proprietaire_enregistre_ou_revoque_une_cle() public {
        vm.startPrank(STRANGER);
        vm.expectRevert(abi.encodeWithSelector(TestSeal.NotOwner.selector, STRANGER));
        seal.registerKey(ORG, STRANGER);
        vm.expectRevert(abi.encodeWithSelector(TestSeal.NotOwner.selector, STRANGER));
        seal.revokeKey(ORG, signer);
        vm.expectRevert(abi.encodeWithSelector(TestSeal.NotOwner.selector, STRANGER));
        seal.setThreshold(ORG, 1);
        vm.stopPrank();
    }

    function test_une_cle_revoquee_n_est_plus_acceptee_sans_toucher_au_wrapper() public {
        // rotation by overlap: the new key is set up, the old one revoked
        address k2 = vm.addr(KEY2);
        seal.registerKey(ORG, k2);
        seal.revokeKey(ORG, signer);
        assertFalse(seal.isActiveKey(ORG, bytes32(uint256(uint160(signer))), 0));

        _sendRefuse(_attestation(BANK_FR, BANK_SG, AMOUNT), address(validator), "AttestationValidatorPolicy: attestation of check customer-due-diligence is not authentic"); // signed by the old key

        uint256[] memory ks = new uint256[](1);
        ks[0] = KEY2;
        _send(_attestationBy(ks, BANK_FR, BANK_SG, AMOUNT)); // signed by the new one: passes
        assertEq(wrapper.balanceOf(BANK_SG), AMOUNT);
    }

    function test_une_signature_malleable_est_refusee() public {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](3);
        for (uint256 i; i < 3; ++i) {
            items[i] = _signed(codes[i], BANK_FR, BANK_SG, AMOUNT, block.timestamp);
            // (r, n - s, inverted v) verifies for ecrecover: only the lower-half rule refuses it
            items[i].s = bytes32(SECP_N - uint256(items[i].s));
            items[i].qy = bytes32(uint256(55) - uint256(items[i].qy));
        }
        _sendRefuse(abi.encode(items), address(validator), "AttestationValidatorPolicy: attestation of check customer-due-diligence is not authentic");
    }

    function test_un_rejeu_est_refuse_avec_sa_raison() public {
        cash.mint(BANK_FR, AMOUNT);
        vm.startPrank(BANK_FR);
        cash.approve(address(wrapper), AMOUNT);
        wrapper.depositFor(BANK_FR, AMOUNT);
        vm.stopPrank();

        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        _send(ctx);
        _sendRefuse(ctx, address(binding), "LegBindingPolicy: proof already used"); // the same proof, replayed
        assertEq(wrapper.balanceOf(BANK_SG), AMOUNT, "a single settlement");
    }

    function test_une_preuve_perimee_est_refusee() public {
        bytes memory ctx = _attestation(BANK_FR, BANK_SG, AMOUNT);
        vm.warp(block.timestamp + 301); // the binding's ttl is 300 s
        _sendRefuse(ctx, address(binding), "LegBindingPolicy: proof is stale");
    }

    function test_une_preuve_liee_a_une_autre_partie_est_refusee() public {
        bytes memory ctx = _attestation(BANK_FR, STRANGER, AMOUNT); // bound to STRANGER, not to BANK_SG
        _sendRefuse(ctx, address(binding), "LegBindingPolicy: proof is not bound to this transfer");
    }

    function test_seuil_deux_sur_trois() public {
        seal.registerKey(ORG, vm.addr(KEY2));
        seal.registerKey(ORG, vm.addr(KEY3));
        seal.setThreshold(ORG, 2);
        assertEq(seal.thresholdOf(ORG), 2);

        // a single signature: under the threshold
        uint256[] memory one = new uint256[](1);
        one[0] = NODE_KEY;
        _sendRefuse(_attestationBy(one, BANK_FR, BANK_SG, AMOUNT), address(validator), "AttestationValidatorPolicy: check customer-due-diligence is below the signature threshold");

        // the same key twice counts as one
        uint256[] memory dup = new uint256[](2);
        dup[0] = NODE_KEY;
        dup[1] = NODE_KEY;
        _sendRefuse(_attestationBy(dup, BANK_FR, BANK_SG, AMOUNT), address(validator), "AttestationValidatorPolicy: check customer-due-diligence is below the signature threshold");

        // two distinct keys: passes
        uint256[] memory two = new uint256[](2);
        two[0] = NODE_KEY;
        two[1] = KEY3;
        _send(_attestationBy(two, BANK_FR, BANK_SG, AMOUNT));
        assertEq(wrapper.balanceOf(BANK_SG), AMOUNT);
    }

    // ── identity and credential registries: the deployer alone writes (2026-10-18) ──────────────────
    function test_seul_le_deployeur_enregistre_une_identite_ou_un_credentiel() public {
        bytes32 ccid = ids.ccidOf(LEI_FR); // external call: before expectRevert
        vm.startPrank(STRANGER);
        vm.expectRevert(abi.encodeWithSelector(AtelierIds.NotRegistryOwner.selector, STRANGER));
        ids.registerIdentity(STRANGER, LEI_FR);
        vm.expectRevert(abi.encodeWithSelector(AtelierCreds.NotRegistryOwner.selector, STRANGER));
        creds.registerCredential(ccid, kyb, 0, hex"01");
        vm.stopPrank();
        assertEq(ids.getIdentity(STRANGER), bytes32(0), "no identity was written");
    }
}
