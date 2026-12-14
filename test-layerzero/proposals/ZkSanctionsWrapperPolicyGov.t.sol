// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ZkSanctionsWrapperPolicyGov} from "./ZkSanctionsWrapperPolicyGov.sol";
import {SanctionsRootRegistry} from "../SanctionsRootRegistry.sol";
import {IZkVerifierLite} from "../AtelierZkSanctionsPolicy.sol";

/// @notice Bench of the governance proposal (proposals/ZkSanctionsWrapperPolicyGov.sol):
///         remove one list and set one window, without erasing the rest, by the owner alone.
contract ZkSanctionsWrapperPolicyGovTest is Test {
    ZkSanctionsWrapperPolicyGov internal pol;
    SanctionsRootRegistry internal regA;
    SanctionsRootRegistry internal regB;
    address internal owner = address(0xA11CE);
    address internal wrapper = address(0xBEEF);

    function setUp() public {
        pol = new ZkSanctionsWrapperPolicyGov(address(0xCAFE), owner, IZkVerifierLite(address(0xD00D)));
        regA = new SanctionsRootRegistry(address(this), 3600);
        regB = new SanctionsRootRegistry(address(this), 3600);
        vm.startPrank(owner);
        pol.setConfig(wrapper, false);
        pol.addList(wrapper, regA, keccak256("A"), 86400, "SAN01");
        pol.addList(wrapper, regB, keccak256("B"), 86400, "SAN02");
        vm.stopPrank();
    }

    function test_setMaxRootAge_change_une_seule_fenetre() public {
        vm.prank(owner);
        pol.setMaxRootAge(wrapper, 0, 3600);
        ZkSanctionsWrapperPolicyGov.ListCfg[] memory l = pol.listsOf(wrapper);
        assertEq(l.length, 2);
        assertEq(l[0].maxRootAge, 3600);
        assertEq(l[1].maxRootAge, 86400);
        assertEq(l[0].label, "SAN01");
    }

    function test_removeList_retire_une_liste_et_garde_l_autre() public {
        vm.prank(owner);
        pol.removeList(wrapper, 0);
        ZkSanctionsWrapperPolicyGov.ListCfg[] memory l = pol.listsOf(wrapper);
        assertEq(l.length, 1);
        assertEq(l[0].label, "SAN02");
        assertTrue(pol.configOf(wrapper).enabled, "the configuration remains");
    }

    function test_removeList_garde_l_ordre() public {
        vm.startPrank(owner);
        pol.addList(wrapper, regA, keccak256("C"), 86400, "SAN03");
        pol.removeList(wrapper, 0);
        vm.stopPrank();
        ZkSanctionsWrapperPolicyGov.ListCfg[] memory l = pol.listsOf(wrapper);
        assertEq(l.length, 2);
        assertEq(l[0].label, "SAN02");
        assertEq(l[1].label, "SAN03");
    }

    function test_seul_le_proprietaire() public {
        vm.expectRevert(ZkSanctionsWrapperPolicyGov.NotOwner.selector);
        pol.removeList(wrapper, 0);
        vm.expectRevert(ZkSanctionsWrapperPolicyGov.NotOwner.selector);
        pol.setMaxRootAge(wrapper, 0, 1);
    }

    function test_index_inconnu_et_fenetre_nulle_refuses() public {
        vm.startPrank(owner);
        vm.expectRevert("zk-sanctions: no such list");
        pol.removeList(wrapper, 2);
        vm.expectRevert("zk-sanctions: no such list");
        pol.setMaxRootAge(wrapper, 2, 10);
        vm.expectRevert("zk-sanctions: bad list");
        pol.setMaxRootAge(wrapper, 0, 0);
        vm.stopPrank();
    }

    /// @dev Finding on the deployed version: `setConfig` already erases all the lists of a subject.
    function test_setConfig_efface_toutes_les_listes() public {
        vm.prank(owner);
        pol.setConfig(wrapper, false);
        assertEq(pol.listsOf(wrapper).length, 0);
    }
}
