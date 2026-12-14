// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "./SanctionsRootRegistry.sol";
import {AtelierZkSanctionsPolicy, IZkVerifierLite, IIdentityLite} from "./AtelierZkSanctionsPolicy.sol";

/// @dev Fake verifier, named as such. It proves nothing about the circuit (the real verifier is exercised in
///      ZkSanctionsReelle.t.sol): it models the only property of a real verifier, a proof made for given public
///      inputs does not verify for others. The first word of the proof says for which party it was made
///      (1 payer, 2 beneficiary).
contract MockZkVerifierNeProuveRien is IZkVerifierLite {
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
    MockZkVerifierNeProuveRien internal mock;
    AtelierZkSanctionsPolicy internal pol;

    function setUp() public {
        vm.warp(1_789_000_000);
        reg = new SanctionsRootRegistry(PUBLISHER, 1 hours);
        mock = new MockZkVerifierNeProuveRien();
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

    function _expectRefus(string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(IPolicy.PolicyRejected.selector, reason));
    }

    function test_preuve_liee_au_transfert_et_a_la_racine_courante_passe() public view {
        assertEq(uint8(_run(UETR, PAYER, BENEF, AMOUNT)), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_preuve_invalide_est_refusee_avec_sa_raison() public {
        mock.setEnabled(false);
        _expectRefus("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_preuve_faite_pour_un_autre_transfert_est_refusee() public {
        _expectRefus("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, BENEF, AMOUNT + 1); // another amount
    }

    function test_preuve_faite_pour_un_autre_beneficiaire_ou_payeur_est_refusee() public {
        _expectRefus("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, address(0xB2), AMOUNT);
    }

    function test_preuve_faite_pour_une_autre_chaine_est_refusee() public {
        vm.chainId(421614);
        _expectRefus("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_preuve_faite_pour_une_racine_remplacee_est_refusee() public {
        vm.warp(block.timestamp + 2 hours);
        vm.prank(PUBLISHER);
        reg.publish(LIST, keccak256("root-2"), 2); // the list moved: the proof on root `root-1` no longer holds
        _expectRefus("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        _run(UETR, PAYER, BENEF, AMOUNT);
        _prepareFor(UETR, PAYER, BENEF, AMOUNT); // the issuer proves again on the current root: passes
        assertEq(uint8(_run(UETR, PAYER, BENEF, AMOUNT)), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_racine_perimee_refuse_meme_avec_une_preuve_valide() public {
        vm.warp(block.timestamp + 24 hours + 1);
        _expectRefus("ZkSanctionsPolicy: sanctions root is stale");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_aucune_racine_publiee_refuse() public {
        pol.setConfig(WRAP, keccak256("another list"), 24 hours, 1, IIdentityLite(address(0)));
        _expectRefus("ZkSanctionsPolicy: no sanctions root published");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_sans_item_de_preuve_refuse() public {
        _expectRefus("ZkSanctionsPolicy: no sanctions proof supplied");
        pol.run(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), hex"");
    }

    function test_rejeu_d_une_preuve_deja_consommee_est_refuse() public {
        vm.prank(MANAGER);
        pol.postRun(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), _ctx(UETR));
        _expectRefus("ZkSanctionsPolicy: proof already used");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_seul_le_gestionnaire_consomme() public {
        vm.expectRevert(AtelierZkSanctionsPolicy.Unauthorized.selector);
        pol.postRun(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), _ctx(UETR));
    }

    function test_preuve_du_payeur_glissee_a_la_place_de_celle_du_beneficiaire_est_refusee() public {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](2);
        items[0] = _item(UETR, 1);
        items[1] = _item(UETR, 1); // the same proof twice: it does not hold for the beneficiary
        _expectRefus("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
        pol.run(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), abi.encode(items));
    }

    function test_une_seule_preuve_ne_suffit_pas() public {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](1);
        items[0] = _item(UETR, 1);
        _expectRefus("ZkSanctionsPolicy: no sanctions proof supplied");
        pol.run(address(0), WRAP, bytes4(0), _params(PAYER, BENEF, AMOUNT), abi.encode(items));
    }

    function test_mode_lei_lit_le_ccid_du_registre_et_refuse_une_partie_sans_identite() public {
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
        _expectRefus("ZkSanctionsPolicy: party has no identity to screen");
        _run(UETR, PAYER, BENEF, AMOUNT);
    }

    function test_mode_lei_sans_registre_d_identite_est_refuse_a_la_configuration() public {
        vm.expectRevert(bytes("zk-sanctions: bad idType"));
        pol.setConfig(WRAP, LIST, 24 hours, 2, IIdentityLite(address(0)));
    }

    // ── the root registry ───────────────────────────────────────────────────────────────────────────

    function test_seul_le_publicateur_publie() public {
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert(abi.encodeWithSelector(SanctionsRootRegistry.NotPublisher.selector, address(this)));
        reg.publish(LIST, keccak256("x"), 2);
    }

    function test_publication_trop_rapprochee_ou_version_en_arriere_est_refusee() public {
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
