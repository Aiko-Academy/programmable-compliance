// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "./SanctionsRootRegistry.sol";
import {AtelierZkSanctionsPolicy, IZkVerifierLite, IIdentityLite} from "./AtelierZkSanctionsPolicy.sol";
import {SanctionsNonMembershipVerifier} from "./SanctionsNonMembershipVerifier.sol";
import {GnarkSanctionsAdapter, ISanctionsVerifier} from "./GnarkSanctionsAdapter.sol";

contract TestIdentity is IIdentityLite {
    mapping(address => bytes32) public getIdentity;

    function set(address a, bytes20 lei) external {
        getIdentity[a] = keccak256(abi.encodePacked(lei));
    }
}

/// @notice Real Groth16 proofs (produced by `prove-sanctions` on the demonstration list, key of the demonstration
///         ceremony), verified by the real generated verifier. No double. To regenerate the fixtures:
///         `zk/sanctions/fixtures.sh`. The transfer parameters are those fixed in that script.
contract ZkSanctionsRealTest is Test {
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
    TestIdentity internal ident;
    bytes32 internal listId;

    function setUp() public {
        vm.warp(1_789_000_000);
        string memory root = vm.readFile(string.concat(DIR, "root.json"));
        listId = vm.parseJsonBytes32(root, ".listId");
        reg = new SanctionsRootRegistry(PUBLISHER, 1 hours);
        verifier = new SanctionsNonMembershipVerifier();
        adapter = new GnarkSanctionsAdapter(ISanctionsVerifier(address(verifier)));
        pol = new AtelierZkSanctionsPolicy(MANAGER, address(this), reg, IZkVerifierLite(address(adapter)));
        ident = new TestIdentity();
        ident.set(PAYER, bytes20("FIFRLEI0000000000001"));
        ident.set(BENEF, bytes20("FISGLEI0000000000001"));
        vm.prank(PUBLISHER);
        reg.publish(listId, vm.parseJsonBytes32(root, ".racine"), 1);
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

    function _refusal(string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(IPolicy.PolicyRejected.selector, reason));
    }

    string internal constant INVALID = "ZkSanctionsPolicy: sanctions proof is not valid for this transfer";

    function test_two_real_address_proofs_pass_and_the_gas_is_reported() public {
        _config(1);
        bytes memory ctx = _ctx("address-payer.json", "address-beneficiary.json");
        bytes[] memory p = _params(AMOUNT);
        uint256 g = gasleft();
        IPolicy.PolicyResult r = pol.run(address(0), WRAP, bytes4(0), p, ctx);
        emit log_named_uint("run gas (two Groth16 verifications + reads)", g - gasleft());
        assertEq(uint8(r), uint8(IPolicy.PolicyResult.Continue));
    }

    function test_two_real_lei_proofs_pass() public {
        _config(2);
        assertEq(
            uint8(pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("lei-payer.json", "lei-beneficiary.json"))),
            uint8(IPolicy.PolicyResult.Continue)
        );
    }

    function test_lei_proofs_refused_in_address_mode_and_the_reverse() public {
        _config(1);
        _refusal(INVALID);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("lei-payer.json", "lei-beneficiary.json"));
    }

    function test_address_proofs_refused_in_lei_mode() public {
        _config(2);
        _refusal(INVALID);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_a_proof_tied_to_another_amount_is_refused() public {
        _config(1);
        _refusal(INVALID);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT + 1), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_proofs_swapped_between_payer_and_beneficiary_are_refused() public {
        _config(1);
        _refusal(INVALID);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-beneficiary.json", "address-payer.json"));
    }

    function test_the_payers_proof_used_twice_is_refused() public {
        _config(1);
        _refusal(INVALID);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-payer.json"));
    }

    function test_a_proof_falsified_by_one_bit_is_refused() public {
        _config(1);
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](2);
        items[0] = _item("address-payer.json");
        items[1] = _item("address-beneficiary.json");
        items[0].r = bytes32(uint256(items[0].r) ^ 1);
        _refusal(INVALID);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), abi.encode(items));
    }

    function test_a_proof_for_another_root_is_refused() public {
        _config(1);
        vm.warp(block.timestamp + 2 hours);
        vm.prank(PUBLISHER);
        reg.publish(listId, keccak256("another list"), 2);
        _refusal(INVALID);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_a_proof_for_another_chain_is_refused() public {
        _config(1);
        vm.chainId(421614);
        _refusal(INVALID);
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_a_stale_root_refuses_with_the_real_proofs() public {
        _config(1);
        vm.warp(block.timestamp + 24 hours + 1);
        _refusal("ZkSanctionsPolicy: sanctions root is stale");
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), _ctx("address-payer.json", "address-beneficiary.json"));
    }

    function test_replay_after_consumption_is_refused() public {
        _config(1);
        bytes memory ctx = _ctx("address-payer.json", "address-beneficiary.json");
        vm.prank(MANAGER);
        pol.postRun(address(0), WRAP, bytes4(0), _params(AMOUNT), ctx);
        _refusal("ZkSanctionsPolicy: proof already used");
        pol.run(address(0), WRAP, bytes4(0), _params(AMOUNT), ctx);
    }

    function test_the_adapter_says_false_on_an_empty_or_malformed_proof() public view {
        uint256[] memory pub = new uint256[](4);
        assertFalse(adapter.verify(hex"", pub));
        assertFalse(adapter.verify(new bytes(256), pub));
        assertFalse(adapter.verify(new bytes(256), new uint256[](3)));
    }
}
