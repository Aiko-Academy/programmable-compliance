// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "./SanctionsRootRegistry.sol";
import {AtelierZkSanctionsPolicy, IZkVerifierLite, IIdentityLite} from "./AtelierZkSanctionsPolicy.sol";
import {SanctionsNonMembershipVerifier} from "./SanctionsNonMembershipVerifier.sol";
import {GnarkSanctionsAdapter, ISanctionsVerifier} from "./GnarkSanctionsAdapter.sol";

contract IdentiteDeTest is IIdentityLite {
    mapping(address => bytes32) public getIdentity;

    function set(address a, bytes20 lei) external {
        getIdentity[a] = keccak256(abi.encodePacked(lei));
    }
}

/// @notice Real Groth16 proofs (produced by `prove-sanctions` on the demonstration list, key of the demonstration
///         ceremony), verified by the real generated verifier. No double. To regenerate the fixtures:
///         `zk/sanctions/fixtures.sh`. The transfer parameters are those fixed in that script.
contract ZkSanctionsReelleTest is Test {
    address internal constant MANAGER = address(0xAA);
    address internal constant PUBLISHER = address(0xBB);
    address internal constant WRAP = address(0xC1);
    address internal constant PAYER = address(0xA1);
    address internal constant BENEF = address(0xB1);
    bytes16 internal constant UETR = bytes16(0x538a859d49a9960cbce077e6d61df36f);
    uint256 internal constant AMOUNT = 1000e18;
    string internal constant DIR = "zk/sanctions/fixtures/";

    SanctionsRootRegistry internal reg;
    SanctionsNonMembershipVerifier internal verifier;
    GnarkSanctionsAdapter internal adapter;
    AtelierZkSanctionsPolicy internal pol;
    IdentiteDeTest internal ident;
    bytes32 internal listId;

    function setUp() public {
        vm.warp(1_789_000_000);
        string memory racine = vm.readFile(string.concat(DIR, "root.json"));
        listId = vm.parseJsonBytes32(racine, ".listId");
        reg = new SanctionsRootRegistry(PUBLISHER, 1 hours);
        verifier = new SanctionsNonMembershipVerifier();
        adapter = new GnarkSanctionsAdapter(ISanctionsVerifier(address(verifier)));
        pol = new AtelierZkSanctionsPolicy(MANAGER, address(this), reg, IZkVerifierLite(address(adapter)));
        ident = new IdentiteDeTest();
        ident.set(PAYER, bytes20("FIFRLEI0000000000001"));
        ident.set(BENEF, bytes20("FISGLEI0000000000001"));
        vm.prank(PUBLISHER);
        reg.publish(listId, vm.parseJsonBytes32(racine, ".racine"), 1);
    }

    function _item(string memory file) internal view returns (ComplianceTypes.AttestationItem memory it) {
        bytes32[] memory w = vm.parseJsonBytes32Array(vm.readFile(string.concat(DIR, file)), ".preuve");
        require(w.length == 8, "8 words");
        it.kind = 2;
        it.orgId = w[0];
        it.sig = ComplianceTypes.CheckResult(UETR, "sanctions-screening", true, w[1], w[2], uint256(w[3]));
        it.r = w[4];
        it.s = w[5];
        it.qx = w[6];
        it.qy = w[7];
    }

    function _ctx(string memory payer, string memory benef) internal view returns (bytes memory) {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](2);
        items[0] = _item(payer);
        items[1] = _item(benef);
        return abi.encode(items);
    }

    function _params(uint256 amount) internal pure returns (bytes[] memory p) {
        p = new bytes[](3);
        p[0] = abi.encode(PAYER);
        p[1] = abi.encode(BENEF);
        p[2] = abi.encode(amount);
    }

    function _config(uint8 idType) internal {
        pol.setConfig(WRAP, listId, 24 hours, idType, idType == 2 ? IIdentityLite(address(ident)) : IIdentityLite(address(0)));
    }

    function _refus(string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(IPolicy.PolicyRejected.selector, reason));
    }

    string internal constant INVALIDE = "ZkSanctionsPolicy: sanctions proof is not valid for this transfer";

    function test_deux_vraies_preuves_adresse_passent_et_le_gaz_est_dit() public {
        _config(1);
        bytes memory ctx = _ctx("address-payer.json", "address-beneficiary.json");
        bytes[] memory p = _params(AMOUNT);
        uint256 g = gasleft();
        IPolicy.PolicyResult r = pol.run(address(0), WRAP, bytes4(0), p, ctx);
        emit log_named_uint("run gas (two Groth16 verifications + reads)", g - gasleft());
        assertEq(uint8(r), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_deux_vraies_preuves_lei_passent() public {
        _config(2);
        assertEq(
            uint8(pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("lei-payer.json", "lei-beneficiary.json"))),
            uint8(IPolicy.PolicyResult.Continue)
        );
    }

    function test_preuves_lei_refusees_en_mode_adresse_et_inversement() public {
        _config(1);
        _refus(INVALIDE);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("lei-payer.json", "lei-beneficiary.json"));
    }

    function test_preuves_adresse_refusees_en_mode_lei() public {
        _config(2);
        _refus(INVALIDE);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_preuve_liee_a_un_autre_montant_est_refusee() public {
        _config(1);
        _refus(INVALIDE);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT + 1), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_preuves_echangees_entre_payeur_et_beneficiaire_sont_refusees() public {
        _config(1);
        _refus(INVALIDE);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-beneficiary.json", "address-payer.json"));
    }

    function test_preuve_du_payeur_utilisee_deux_fois_est_refusee() public {
        _config(1);
        _refus(INVALIDE);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-payer.json"));
    }

    function test_preuve_falsifiee_d_un_bit_est_refusee() public {
        _config(1);
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](2);
        items[0] = _item("address-payer.json");
        items[1] = _item("address-beneficiary.json");
        items[0].r = bytes32(uint256(items[0].r) ^ 1);
        _refus(INVALIDE);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), abi.encode(items));
    }

    function test_preuve_pour_une_autre_racine_est_refusee() public {
        _config(1);
        vm.warp(block.timestamp + 2 hours);
        vm.prank(PUBLISHER);
        reg.publish(listId, keccak256("another list"), 2);
        _refus(INVALIDE);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_preuve_pour_une_autre_chaine_est_refusee() public {
        _config(1);
        vm.chainId(421614);
        _refus(INVALIDE);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_racine_perimee_refuse_avec_les_vraies_preuves() public {
        _config(1);
        vm.warp(block.timestamp + 24 hours + 1);
        _refus("ZkSanctionsPolicy: sanctions root is stale");
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_rejeu_apres_consommation_est_refuse() public {
        _config(1);
        bytes memory ctx = _ctx("address-payer.json", "address-beneficiary.json");
        vm.prank(MANAGER);
        pol.postRun(address(0), WRAP, bytes4(0), _params(AMOUNT), ctx);
        _refus("ZkSanctionsPolicy: proof already used");
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), ctx);
    }

    function test_l_adaptateur_dit_false_sur_une_preuve_vide_ou_mal_formee() public view {
        uint256[] memory pub = new uint256[](4);
        assertFalse(adapter.verify(hex"", pub));
        assertFalse(adapter.verify(new bytes(256), pub));
        assertFalse(adapter.verify(new bytes(256), new uint256[](3)));
    }
}
