// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "./SanctionsRootRegistry.sol";
import {IZkVerifierLite} from "./AtelierZkSanctionsPolicy.sol";
import {AtelierZkSanctionsWrapperPolicy} from "./AtelierZkSanctionsWrapperPolicy.sol";
import {SanctionsNonMembershipVerifier} from "./SanctionsNonMembershipVerifier.sol";
import {GnarkSanctionsAdapter, ISanctionsVerifier} from "./GnarkSanctionsAdapter.sol";

/// @notice Real proofs, real verifier, the universal policy of the wrapper: it screens the from and the to of the gated
///         transfer, except the rail's conduits. Three transfer shapes: direct between two institutions (the reference
///         design's case), source leg (the `to` is the adapter), arrival leg (the `from` is the composer, amount in a range).
///         Fixtures: `zk/sanctions/fixtures-wrapper.sh` and `fixtures-arrival.sh`.
contract ZkSanctionsWrapperTest is Test {
    address internal constant MANAGER = address(0xAA);
    address internal constant PUB_PUBLISHER = address(0xBB);
    address internal constant FI_SG = address(0xF1);
    address internal constant WSRC = address(0xD6); // source wrapper, exact mode
    address internal constant WARR = address(0xD5); // arrival wrapper, range mode
    address internal constant WDIR = address(0xD7); // wrapper of a direct transfer, exact mode
    address internal constant ADAPTER = address(0xAD);
    address internal constant COMPOSER = address(0xC0);
    address internal constant A1 = address(0xA1);
    address internal constant B1 = address(0xB1);
    bytes16 internal constant UETR = bytes16(0x538a859d49a9960cbce077e6d61df36f);
    uint256 internal constant AMOUNT = 1000e18;
    uint256 internal constant MIN = 1450e18;
    uint256 internal constant MAX = 1500e18;
    uint256 internal constant IN_RANGE = 1469e18;
    string internal constant DIR = "zk/sanctions/fixtures/";
    string internal constant P = "ZkSanctionsWrapperPolicy: ";

    SanctionsRootRegistry internal pubReg;
    SanctionsRootRegistry internal privReg;
    AtelierZkSanctionsWrapperPolicy internal pol;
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
        privReg = new SanctionsRootRegistry(FI_SG, 1 hours);
        vm.prank(PUB_PUBLISHER);
        pubReg.publish(pubList, vm.parseJsonBytes32(rp, ".racine"), 1);
        vm.prank(FI_SG);
        privReg.publish(privList, vm.parseJsonBytes32(rv, ".racine"), 1);
        GnarkSanctionsAdapter adapter = new GnarkSanctionsAdapter(ISanctionsVerifier(address(new SanctionsNonMembershipVerifier())));
        pol = new AtelierZkSanctionsWrapperPolicy(MANAGER, address(this), IZkVerifierLite(address(adapter)));
    }

    // ── tools ──────────────────────────────────────────────────────────────────────────────────────

    function _cfg(address subject, bool range, bool withPrivate) internal {
        pol.setConfig(subject, range);
        pol.addList(subject, pubReg, pubList, 24 hours, "SAN01");
        if (withPrivate) pol.addList(subject, privReg, privList, 24 hours, "SAN02");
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

    function _signed() internal view returns (ComplianceTypes.AttestationItem memory it) {
        it.kind = 0;
        it.sig = ComplianceTypes.CheckResult(UETR, "arrival-attestation", true, bytes32(0), bytes32((MIN << 128) | MAX), block.timestamp);
    }

    function _ctx(ComplianceTypes.AttestationItem[] memory zk, bool withSigned) internal view returns (bytes memory) {
        uint256 off = withSigned ? 1 : 0;
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](zk.length + off);
        if (withSigned) items[0] = _signed();
        for (uint256 i; i < zk.length; ++i) items[i + off] = zk[i];
        return abi.encode(items);
    }

    function _one(string memory f) internal view returns (ComplianceTypes.AttestationItem[] memory z) {
        z = new ComplianceTypes.AttestationItem[](1);
        z[0] = _zk(f);
    }

    function _two(string memory f1, string memory f2) internal view returns (ComplianceTypes.AttestationItem[] memory z) {
        z = new ComplianceTypes.AttestationItem[](2);
        z[0] = _zk(f1);
        z[1] = _zk(f2);
    }

    function _four() internal view returns (ComplianceTypes.AttestationItem[] memory z) {
        z = new ComplianceTypes.AttestationItem[](4);
        z[0] = _zk("arrival-pub-orderer.json");
        z[1] = _zk("arrival-pub-beneficiary.json");
        z[2] = _zk("arrival-priv-orderer.json");
        z[3] = _zk("arrival-priv-beneficiary.json");
    }

    function _params(address from, address to, uint256 amount) internal pure returns (bytes[] memory p) {
        p = new bytes[](3);
        p[0] = abi.encode(from);
        p[1] = abi.encode(to);
        p[2] = abi.encode(amount);
    }

    function _run(address subject, address from, address to, uint256 amount, bytes memory ctx) internal view returns (IPolicy.PolicyResult) {
        return pol.run(address(0), subject, bytes4(0), _params(from, to, amount), ctx);
    }

    function _refus(string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(IPolicy.PolicyRejected.selector, reason));
    }

    function _direct() internal view returns (bytes memory) {
        return _ctx(_two("wrapper-direct-from.json", "wrapper-direct-to.json"), false);
    }

    // ── direct transfer between two institutions (the reference design's case) ────────────────────────

    function test_direct_deux_preuves_passent_et_le_gaz_est_dit() public {
        _cfg(WDIR, false, false);
        bytes memory ctx = _direct();
        uint256 g = gasleft();
        IPolicy.PolicyResult r = _run(WDIR, A1, B1, AMOUNT, ctx);
        emit log_named_uint("run gas, direct transfer, two verifications", g - gasleft());
        assertEq(uint8(r), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_direct_preuve_alteree_nomme_la_liste() public {
        _cfg(WDIR, false, false);
        ComplianceTypes.AttestationItem[] memory z = _two("wrapper-direct-from.json", "wrapper-direct-to.json");
        z[1].r = bytes32(uint256(z[1].r) ^ 1);
        _refus(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(WDIR, A1, B1, AMOUNT, _ctx(z, false));
    }

    function test_direct_autre_montant_est_refuse() public {
        _cfg(WDIR, false, false);
        bytes memory ctx = _direct();
        _refus(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(WDIR, A1, B1, AMOUNT + 1, ctx);
    }

    function test_direct_autre_beneficiaire_est_refuse() public {
        _cfg(WDIR, false, false);
        bytes memory ctx = _direct();
        _refus(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(WDIR, A1, address(0xB2), AMOUNT, ctx);
    }

    function test_direct_preuves_du_from_et_du_to_echangees_sont_refusees() public {
        _cfg(WDIR, false, false);
        bytes memory ctx = _ctx(_two("wrapper-direct-to.json", "wrapper-direct-from.json"), false);
        _refus(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(WDIR, A1, B1, AMOUNT, ctx);
    }

    function test_direct_une_preuve_ne_suffit_pas_quand_les_deux_parties_sont_a_cribler() public {
        _cfg(WDIR, false, false);
        bytes memory ctx = _ctx(_one("wrapper-direct-from.json"), false);
        _refus(string.concat(P, "no sanctions proof supplied"));
        _run(WDIR, A1, B1, AMOUNT, ctx);
    }

    function test_direct_autre_chaine_est_refuse() public {
        _cfg(WDIR, false, false);
        bytes memory ctx = _direct();
        vm.chainId(11155111);
        _refus(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(WDIR, A1, B1, AMOUNT, ctx);
    }

    function test_direct_rejeu_apres_consommation_est_refuse() public {
        _cfg(WDIR, false, false);
        bytes memory ctx = _direct();
        vm.prank(MANAGER);
        pol.postRun(address(0), WDIR, bytes4(0), _params(A1, B1, AMOUNT), ctx);
        _refus(string.concat(P, "proof already used"));
        _run(WDIR, A1, B1, AMOUNT, ctx);
    }

    function test_runFor_rend_le_meme_verdict_que_run() public {
        _cfg(WDIR, false, false);
        assertEq(uint8(pol.runFor(WDIR, A1, B1, AMOUNT, _direct())), uint8(IPolicy.PolicyResult.Continue));
        vm.expectRevert(abi.encodeWithSelector(IPolicy.PolicyRejected.selector, string.concat(P, "SAN01 sanctions proof is not valid for this transfer")));
        pol.runFor(WDIR, A1, B1, AMOUNT + 1, _direct());
    }

    // ── source leg: the to is the rail's adapter, a conduit ──────────────────────────────────────────

    function test_source_une_seule_preuve_celle_du_payeur_quand_l_adaptateur_est_un_conduit() public {
        _cfg(WSRC, false, false);
        pol.setConduit(WSRC, ADAPTER, true);
        bytes memory ctx = _ctx(_one("wrapper-source-from.json"), false);
        uint256 g = gasleft();
        IPolicy.PolicyResult r = _run(WSRC, A1, ADAPTER, AMOUNT, ctx);
        emit log_named_uint("run gas, source leg, one verification", g - gasleft());
        assertEq(uint8(r), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_source_sans_declarer_le_conduit_l_adaptateur_est_crible_comme_une_partie() public {
        _cfg(WSRC, false, false); // the adapter is not declared a conduit: two proofs are due
        bytes memory ctx = _ctx(_one("wrapper-source-from.json"), false);
        _refus(string.concat(P, "no sanctions proof supplied"));
        _run(WSRC, A1, ADAPTER, AMOUNT, ctx);
    }

    function test_source_la_preuve_du_payeur_ne_vaut_pas_pour_un_autre_payeur() public {
        _cfg(WSRC, false, false);
        pol.setConduit(WSRC, ADAPTER, true);
        bytes memory ctx = _ctx(_one("wrapper-source-from.json"), false);
        _refus(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(WSRC, address(0xA2), ADAPTER, AMOUNT, ctx);
    }

    // ── arrival leg: the from is the composer, a conduit; amount in a range ───────────────────────────

    function test_arrivee_une_seule_preuve_celle_du_beneficiaire_quand_le_composeur_est_un_conduit() public {
        _cfg(WARR, true, false);
        pol.setConduit(WARR, COMPOSER, true);
        bytes memory ctx = _ctx(_one("wrapper-arrival-to.json"), true);
        uint256 g = gasleft();
        IPolicy.PolicyResult r = _run(WARR, COMPOSER, B1, IN_RANGE, ctx);
        emit log_named_uint("run gas, arrival leg, one verification", g - gasleft());
        assertEq(uint8(r), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_arrivee_montant_hors_de_la_fourchette_attestee_est_refuse() public {
        _cfg(WARR, true, false);
        pol.setConduit(WARR, COMPOSER, true);
        bytes memory ctx = _ctx(_one("wrapper-arrival-to.json"), true);
        _refus(string.concat(P, "amount outside the attested range"));
        _run(WARR, COMPOSER, B1, MAX + 1, ctx);
    }

    function test_arrivee_sans_attestation_de_fourchette_est_refuse() public {
        _cfg(WARR, true, false);
        pol.setConduit(WARR, COMPOSER, true);
        bytes memory ctx = _ctx(_one("wrapper-arrival-to.json"), false);
        _refus(string.concat(P, "no range attestation supplied"));
        _run(WARR, COMPOSER, B1, IN_RANGE, ctx);
    }

    function test_arrivee_la_preuve_d_un_autre_beneficiaire_est_refusee() public {
        _cfg(WARR, true, false);
        pol.setConduit(WARR, COMPOSER, true);
        bytes memory ctx = _ctx(_one("wrapper-arrival-to.json"), true);
        _refus(string.concat(P, "SAN01 sanctions proof is not valid for this transfer"));
        _run(WARR, COMPOSER, address(0xB2), IN_RANGE, ctx);
    }

    // ── two lists, two parties, range (public list and an institution's list) ──────────────────────────

    function test_deux_listes_quatre_preuves_passent_en_fourchette() public {
        _cfg(WARR, true, true);
        uint256 g = gasleft();
        IPolicy.PolicyResult r = _run(WARR, A1, B1, IN_RANGE, _ctx(_four(), true));
        emit log_named_uint("run gas, two lists, four verifications", g - gasleft());
        assertEq(uint8(r), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_deuxieme_liste_alteree_nomme_SAN02() public {
        _cfg(WARR, true, true);
        ComplianceTypes.AttestationItem[] memory z = _four();
        z[3].r = bytes32(uint256(z[3].r) ^ 1);
        _refus(string.concat(P, "SAN02 sanctions proof is not valid for this transfer"));
        _run(WARR, A1, B1, IN_RANGE, _ctx(z, true));
    }

    function test_racine_de_la_liste_privee_perimee_nomme_SAN02() public {
        _cfg(WARR, true, true);
        bytes memory ctx = _ctx(_four(), true);
        vm.warp(block.timestamp + 24 hours + 1);
        vm.prank(PUB_PUBLISHER);
        pubReg.publish(pubList, vm.parseJsonBytes32(vm.readFile(string.concat(DIR, "root.json")), ".racine"), 2);
        _refus(string.concat(P, "SAN02 sanctions root is stale"));
        _run(WARR, A1, B1, IN_RANGE, ctx);
    }

    function test_racine_remplacee_invalide_la_preuve() public {
        _cfg(WARR, true, true);
        bytes memory ctx = _ctx(_four(), true);
        vm.warp(block.timestamp + 2 hours);
        vm.prank(FI_SG);
        privReg.publish(privList, keccak256("updated list"), 2);
        _refus(string.concat(P, "SAN02 sanctions proof is not valid for this transfer"));
        _run(WARR, A1, B1, IN_RANGE, ctx);
    }

    // ── conduits, items and configuration ───────────────────────────────────────────────────────────

    function test_deux_conduits_aucune_partie_a_cribler() public {
        _cfg(WSRC, false, false);
        pol.setConduit(WSRC, ADAPTER, true);
        pol.setConduit(WSRC, COMPOSER, true);
        assertEq(uint8(_run(WSRC, COMPOSER, ADAPTER, AMOUNT, hex"")), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_un_wrapper_non_configure_n_est_pas_l_objet_de_la_politique() public view {
        assertEq(uint8(_run(address(0x99), A1, B1, AMOUNT, hex"")), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_sans_liste_configuree_rien_ne_passe() public {
        pol.setConfig(WDIR, false);
        _refus(string.concat(P, "no list configured"));
        _run(WDIR, A1, B1, AMOUNT, _direct());
    }

    function test_un_item_kind_2_au_code_de_l_attestation_signee_n_est_pas_pris_pour_une_preuve() public {
        _cfg(WDIR, false, false);
        ComplianceTypes.AttestationItem[] memory z = _two("wrapper-direct-from.json", "wrapper-direct-to.json");
        z[0].sig.checkCode = "sanctions-screening";
        _refus(string.concat(P, "SAN01 sanctions proof is not valid for this transfer")); // the usurped item is ignored: the ranks shift
        _run(WDIR, A1, B1, AMOUNT, _ctx(z, false));
    }

    function test_seul_le_proprietaire_configure() public {
        vm.startPrank(address(0x77));
        vm.expectRevert(AtelierZkSanctionsWrapperPolicy.NotOwner.selector);
        pol.setConfig(WDIR, false);
        vm.expectRevert(AtelierZkSanctionsWrapperPolicy.NotOwner.selector);
        pol.setConduit(WDIR, ADAPTER, true);
        vm.expectRevert(AtelierZkSanctionsWrapperPolicy.NotOwner.selector);
        pol.addList(WDIR, pubReg, pubList, 1, "X");
        vm.stopPrank();
    }

    function test_seul_le_gestionnaire_consomme() public {
        _cfg(WDIR, false, false);
        vm.expectRevert(AtelierZkSanctionsWrapperPolicy.Unauthorized.selector);
        pol.postRun(address(0), WDIR, bytes4(0), _params(A1, B1, AMOUNT), _direct());
    }
}
