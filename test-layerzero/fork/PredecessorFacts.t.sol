// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {ForkBase} from "./ForkBase.sol";
import {AtelierPolicyManager} from "../AtelierPolicies.sol";
import {AtelierZkSanctionsWrapperPolicy} from "../AtelierZkSanctionsWrapperPolicy.sol";
import {BeneficiaryMirrorGate} from "../BeneficiaryMirrorGate.sol";
import {ArrivalComposerFX} from "../ArrivalComposerFX.sol";

interface IOwnedFork {
    function owner() external view returns (address);
}

interface IEndpointDelegates {
    function delegates(address oapp) external view returns (address);
}

/// @notice The predecessor facts every redeploy unit relies on, read on forks of Ethereum Sepolia and Arbitrum Sepolia
///         at the blocks pinned in ForkBase. Each expected value is a literal copied from the trackers
///         (deployments/fx-corridor.json, test-layerzero/deployments-leg/fx-corridor.json), from
///         scripts/wiring/README.md or from deployments/560048.json, never read back the way ForkBase reads it.
///         A failing test names the fact that no longer holds.
///
///         What this file needs from ForkBase (test-layerzero/fork/ForkBase.sol):
///         - SEPOLIA, ARBITRUM_SEPOLIA: the chain ids; SEPOLIA_FORK_BLOCK, ARBITRUM_SEPOLIA_FORK_BLOCK: the pinned blocks;
///         - setUp(): forks both chains at the pinned blocks through forkAt() and sets S to MANAGER_SRC.owner() on Sepolia;
///         - forkAt(chainId, blockNumber): reads PC_RPC_<chainId> first (required, no default), creates the fork, then
///           requires code at the chain's pinned manager. A missing or empty variable reverts with a sentence that names
///           the variable and says it is required; no code there reverts with a sentence that names the chain id and
///           says the state is pruned;
///         - selectSepolia(), selectArbitrum(): select the forks made in setUp();
///         - predecessor(chainId, name): the address under .predecessor.<chainId>.<name> of the pin file
///           test-layerzero/deployments-leg/redeploy-neutral-tag.json;
///         - assertSameList(actual, expected, what) and assertSameConfig(actual, expected, what): fail with a message
///           that contains `what` when the address lists, or the encoded configurations, differ.
///
///         Run: FOUNDRY_PROFILE=lz PC_RPC_11155111=<archive RPC> PC_RPC_421614=<archive RPC>
///              forge test --match-path 'test-layerzero/fork/PredecessorFacts.t.sol'
contract PredecessorFactsTest is ForkBase {
    // The blocks read as the heads of both chains on 2026-12-12 at 07:40 UTC, after the pin's pinned_at.
    uint256 internal constant EXPECTED_SEPOLIA_BLOCK = 12320970;
    uint256 internal constant EXPECTED_ARBITRUM_BLOCK = 337075136;

    // S: the previous deployer. Plan F1 (0x0012b891...), full value from deployments/560048.json "owner".
    address internal constant PREVIOUS_DEPLOYER = 0x0012b89181499aA91ddc868828bf6025977A08f0;
    // The owner recorded in deployments/6565.json: the owner of both old vLEI policies at the pinned blocks.
    address internal constant VLEI_POLICIES_OWNER = 0xbb935A36950eaD33d83561F39D9A200139B60868;
    // The test Safe that owns and is the delegate of both old adapters (scripts/wiring/README.md, 2026-10-20).
    address internal constant TEST_SAFE = 0x1C3467fa81202766C949433b1131f2f3eA41B8B7;
    // LayerZero EndpointV2, same address on both chains (trackers, "lzEndpointV2").
    address internal constant ENDPOINT = 0x6EDCE65403992e310A62460808c4b910D972f10f;

    bytes4 internal constant TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 internal constant TRANSFER_FROM = 0x23b872dd; // transferFrom(address,address,uint256)

    // Sepolia, from the trackers' source.contracts.
    address internal constant WRAP_SRC = 0x738DE4A03a18891e07Ff001323cA4d150d4B2C84;
    address internal constant SRC_ADAPTER_FX = 0x6ad8F75cfef4BA21499106acE487c3273902eD91;
    address internal constant RETURN_RECEIVER = 0xf17029e6129C3dAc1DE2663f3e8761ef45FE6Cc4;
    address internal constant BENEFICIARY_GATE = 0xE833f363AbB0f601eA3d0Fcbb871C1cC589f236B;
    address internal constant VLEI_POLICY_SRC = 0x76D62740b6109b7F45249053aa70d51eF83D5280;
    address internal constant MANAGER_SRC = 0x9b4Abe496A3F387d2D7723915844C9bEF96C7a26;
    address internal constant ZK_POLICY_SRC = 0xE01A715f3C9bF529f50d93561ec9Ac369fe53376;
    address internal constant EURX_SEPOLIA = 0x9731D7b334612e71cf79D3bD37b5e94499cBa818;
    address internal constant SEAL_SRC = 0x8b924387CB4425B5Bf171AC3235EBfFB670B9Db0;
    // AtelierIds and AtelierCreds, the pin's IDS_SRC and CREDS_SRC (the identity and the KYB registries).
    address internal constant IDENTITY_REGISTRY_SRC = 0x279f48B33cAe3C886A795275AEbfb270CEf7320c;
    address internal constant KYB_REGISTRY_SRC = 0xF6D517Bf9FeaddCA12D2eE3cE77619938C184688;
    address internal constant REQUIRED_SRC = 0x650139Ae7041EB5f1ecaE9FfeA9fEDab6f4cCaeC;
    address internal constant BINDING_SRC = 0xB00C6179b72B5D47FaB2B0839d16c122F08E3627;
    address internal constant VALIDATOR_SRC = 0x6fC68FcA0f9FcAe4fCd3D2C36b5D05323EeF85f4;
    address internal constant SANCTIONS_ROOTS_SRC = 0xf3E3218B2E7d17d84F02537C80F57578253CbfBC;

    // Arbitrum Sepolia, from the trackers' destination.contracts.
    address internal constant WRAP_SGD = 0xd8b0f8795141a0B2736BeF452726A39d55638f40;
    address internal constant WRAP_EUR = 0x85711D76479fcB145Fa98de4322CA361b129BAe0;
    address internal constant RECV_ADAPTER_EUR = 0xbC2060BE78E637E16cD09a856dF2eE2534A59a80;
    address internal constant COMPOSER_ARBITRUM_FX = 0x36145Dd3E3b8f5dFa4b4044B1d80Ee5c5b9f356a;
    address internal constant VLEI_POLICY_DST = 0x4172b03746B6C480278AD0394B2a9790181C8b78;
    address internal constant MANAGER_DST = 0x21AD6DC26A2F727A7b329cEB1279Ffe64e2AC269;
    address internal constant ZK_POLICY_DST = 0xF06E68B2ba0596b6b5aceaf14A73e2df46D51057;
    address internal constant EURX_ARBITRUM = 0x939731bADd5c55070f563CD0a5293e835586C91F;
    address internal constant SGDX_ARBITRUM = 0x48660bD73791264D1cED1b3451e313a85d58c15b;
    address internal constant SEAL_DST = 0x50656CE806dC4cC840cF1f849063a02427526FB1;
    // AtelierIds and AtelierCreds, the pin's IDS_DST and CREDS_DST.
    address internal constant IDENTITY_REGISTRY_DST = 0x8D244A136C84B1BDeeA15dAF5E05df8034AFb1eb;
    address internal constant KYB_REGISTRY_DST = 0xa7AC0D11A3cefB1e1AA85622b39a517ACaC6E84b;
    address internal constant REQUIRED_DST = 0x125EbDCF73B39a8fb28DC49024d34083FC9eC9f3;
    address internal constant BINDING_DST = 0x481f3a553F5481553A6a8dA1D5708A4c91f9aD78;
    address internal constant VALIDATOR_DST = 0x73f7587bed5c0988dBA9513e61CACa2016edD98e;
    address internal constant SANCTIONS_ROOTS_DST = 0x68A4a9172e4858BA8cF2fb714EcEB7CEf1528C44;

    // A chain id whose PC_RPC_ variable no run sets.
    uint256 internal constant UNSET_CHAIN = 999999999;

    // ── the pinned blocks ─────────────────────────────────────────────────────────────────────────────

    function test_ForkBlocks_AreTheHeadsReadAfterThePin() public {
        assertEq(SEPOLIA_FORK_BLOCK, EXPECTED_SEPOLIA_BLOCK, "Sepolia fork block");
        assertEq(ARBITRUM_SEPOLIA_FORK_BLOCK, EXPECTED_ARBITRUM_BLOCK, "Arbitrum Sepolia fork block");
        selectSepolia();
        assertEq(vm.getChainId(), SEPOLIA, "selectSepolia() selects chain 11155111");
        assertEq(vm.getBlockNumber(), EXPECTED_SEPOLIA_BLOCK, "the Sepolia fork sits at its pinned block");
        selectArbitrum();
        assertEq(vm.getChainId(), ARBITRUM_SEPOLIA, "selectArbitrum() selects chain 421614");
        // Not compared on Arbitrum: on that fork forge reports the L1 block (12320969 here) as block.number.
    }

    // ── the pin and S ────────────────────────────────────────────────────────────────────────────────

    function test_Predecessors_AreReadFromThePinFile() public view {
        assertEq(predecessor(SEPOLIA, "WRAP_SRC"), WRAP_SRC, "WRAP_SRC");
        assertEq(predecessor(SEPOLIA, "SRC_ADAPTER_FX"), SRC_ADAPTER_FX, "SRC_ADAPTER_FX");
        assertEq(predecessor(SEPOLIA, "RETURN_RECEIVER"), RETURN_RECEIVER, "RETURN_RECEIVER");
        assertEq(predecessor(SEPOLIA, "BENEFICIARY_GATE"), BENEFICIARY_GATE, "BENEFICIARY_GATE");
        assertEq(predecessor(SEPOLIA, "VLEI_POLICY_SRC"), VLEI_POLICY_SRC, "VLEI_POLICY_SRC");
        assertEq(predecessor(SEPOLIA, "MANAGER_SRC"), MANAGER_SRC, "MANAGER_SRC");
        assertEq(predecessor(SEPOLIA, "ZK_POLICY_SRC"), ZK_POLICY_SRC, "ZK_POLICY_SRC");
        assertEq(predecessor(SEPOLIA, "EURX_SEPOLIA"), EURX_SEPOLIA, "EURX_SEPOLIA");
        assertEq(predecessor(SEPOLIA, "SEAL_SRC"), SEAL_SRC, "SEAL_SRC");
        assertEq(predecessor(SEPOLIA, "IDS_SRC"), IDENTITY_REGISTRY_SRC, "IDS_SRC");
        assertEq(predecessor(SEPOLIA, "CREDS_SRC"), KYB_REGISTRY_SRC, "CREDS_SRC");

        assertEq(predecessor(ARBITRUM_SEPOLIA, "WRAP_SGD"), WRAP_SGD, "WRAP_SGD");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "WRAP_EUR"), WRAP_EUR, "WRAP_EUR");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "RECV_ADAPTER_EUR"), RECV_ADAPTER_EUR, "RECV_ADAPTER_EUR");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "COMPOSER_ARBITRUM_FX"), COMPOSER_ARBITRUM_FX, "COMPOSER_ARBITRUM_FX");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "VLEI_POLICY_DST"), VLEI_POLICY_DST, "VLEI_POLICY_DST");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "MANAGER_DST"), MANAGER_DST, "MANAGER_DST");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "ZK_POLICY_DST"), ZK_POLICY_DST, "ZK_POLICY_DST");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "EURX_ARBITRUM"), EURX_ARBITRUM, "EURX_ARBITRUM");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "SGDX_ARBITRUM"), SGDX_ARBITRUM, "SGDX_ARBITRUM");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "SEAL_DST"), SEAL_DST, "SEAL_DST");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "IDS_DST"), IDENTITY_REGISTRY_DST, "IDS_DST");
        assertEq(predecessor(ARBITRUM_SEPOLIA, "CREDS_DST"), KYB_REGISTRY_DST, "CREDS_DST");
    }

    function test_Predecessor_UnknownName_Reverts() public view {
        try this.callPredecessor(ARBITRUM_SEPOLIA, "NO_SUCH_CONTRACT") returns (address got) {
            revert(string.concat("predecessor() returned ", vm.toString(got), " for a name the pin does not hold"));
        } catch {}
    }

    function test_S_IsThePreviousDeployer() public view {
        assertEq(S, PREVIOUS_DEPLOYER, "S, read as the source manager's owner()");
        assertEq(S.code.length, 0, "S is an account, not a contract");
    }

    // ── fact 1: the old wSGDX lists ──────────────────────────────────────────────────────────────────

    function test_Fact1_OldWsgdxLists_AreRequiredBindingValidatorSanctionsVlei() public {
        selectArbitrum();
        address[] memory expected = _list5(REQUIRED_DST, BINDING_DST, VALIDATOR_DST, ZK_POLICY_DST, VLEI_POLICY_DST);
        AtelierPolicyManager m = AtelierPolicyManager(MANAGER_DST);
        _sameList(m.getPolicies(WRAP_SGD, TRANSFER), expected, "fact 1: old wSGDX list, transfer");
        _sameList(m.getPolicies(WRAP_SGD, TRANSFER_FROM), expected, "fact 1: old wSGDX list, transferFrom");
    }

    // ── fact 2: the old reception wrapper's list ─────────────────────────────────────────────────────

    function test_Fact2_OldReceptionWrapperList_IsRequiredBindingValidator() public {
        selectArbitrum();
        address[] memory expected = new address[](3);
        expected[0] = REQUIRED_DST;
        expected[1] = BINDING_DST;
        expected[2] = VALIDATOR_DST;
        AtelierPolicyManager m = AtelierPolicyManager(MANAGER_DST);
        _sameList(m.getPolicies(WRAP_EUR, TRANSFER), expected, "fact 2: old reception wEURX list, transfer");
        _sameList(m.getPolicies(WRAP_EUR, TRANSFER_FROM), expected, "fact 2: old reception wEURX list, transferFrom");
    }

    // ── fact 3: the old source wEURX ─────────────────────────────────────────────────────────────────

    function test_Fact3_OldSourceWeurx_HasFivePolicies_SanctionsThenVleiLast() public {
        selectSepolia();
        AtelierPolicyManager m = AtelierPolicyManager(MANAGER_SRC);
        address[] memory expected = _list5(REQUIRED_SRC, BINDING_SRC, VALIDATOR_SRC, ZK_POLICY_SRC, VLEI_POLICY_SRC);
        bytes4[2] memory selectors = [TRANSFER, TRANSFER_FROM];
        for (uint256 k; k < 2; ++k) {
            address[] memory got = m.getPolicies(WRAP_SRC, selectors[k]);
            assertEq(got.length, 5, "fact 3: the old source wEURX has five policies");
            assertEq(got[3], ZK_POLICY_SRC, "fact 3: the sanctions policy 0xE01A is fourth");
            assertEq(got[4], VLEI_POLICY_SRC, "fact 3: the vLEI policy 0x76D6 is last");
            _sameList(got, expected, "fact 3: old source wEURX list");
        }
    }

    // ── fact 4: both sanctions policies list only SAN01 ──────────────────────────────────────────────

    function test_Fact4_SepoliaSanctionsPolicy_ListsOnlySAN01() public {
        selectSepolia();
        _onlySan01(ZK_POLICY_SRC, WRAP_SRC, SANCTIONS_ROOTS_SRC, "fact 4, Sepolia");
    }

    function test_Fact4_ArbitrumSanctionsPolicy_ListsOnlySAN01() public {
        selectArbitrum();
        _onlySan01(ZK_POLICY_DST, WRAP_SGD, SANCTIONS_ROOTS_DST, "fact 4, Arbitrum Sepolia");
    }

    // ── fact 5: one signer S ─────────────────────────────────────────────────────────────────────────

    function test_Fact5_Sepolia_ReusedOwnersWrapperAndGateRelayer_AreS() public {
        selectSepolia();
        _ownedByS(MANAGER_SRC, "MANAGER_SRC");
        _ownedByS(REQUIRED_SRC, "required checks policy (Sepolia)");
        _ownedByS(BINDING_SRC, "binding policy (Sepolia)");
        _ownedByS(VALIDATOR_SRC, "validator policy (Sepolia)");
        _ownedByS(ZK_POLICY_SRC, "ZK_POLICY_SRC");
        _ownedByS(SEAL_SRC, "SEAL_SRC");
        _ownedByS(IDENTITY_REGISTRY_SRC, "IDS_SRC");
        _ownedByS(KYB_REGISTRY_SRC, "CREDS_SRC");
        _ownedByS(WRAP_SRC, "old source wEURX");
        assertEq(BeneficiaryMirrorGate(BENEFICIARY_GATE).relayer(), S, "fact 5: the gate's relayer is S");
    }

    function test_Fact5_Arbitrum_ReusedOwnersWrappersAndComposerRoles_AreS() public {
        selectArbitrum();
        _ownedByS(MANAGER_DST, "MANAGER_DST");
        _ownedByS(REQUIRED_DST, "required checks policy (Arbitrum)");
        _ownedByS(BINDING_DST, "binding policy (Arbitrum)");
        _ownedByS(VALIDATOR_DST, "validator policy (Arbitrum)");
        _ownedByS(ZK_POLICY_DST, "ZK_POLICY_DST");
        _ownedByS(SEAL_DST, "SEAL_DST");
        _ownedByS(IDENTITY_REGISTRY_DST, "IDS_DST");
        _ownedByS(KYB_REGISTRY_DST, "CREDS_DST");
        _ownedByS(WRAP_SGD, "old wSGDX");
        _ownedByS(WRAP_EUR, "old reception wEURX");
        ArrivalComposerFX c = ArrivalComposerFX(COMPOSER_ARBITRUM_FX);
        assertEq(c.operator(), S, "fact 5: the composer's operator is S");
        assertEq(c.complianceAdmin(), S, "fact 5: the composer's complianceAdmin is S");
    }

    /// The plan lists both old vLEI policies under S. At the pinned blocks their owner is another account (the owner
    /// recorded in deployments/6565.json): VleiAttestationPolicy, unlike the other reused contracts, has
    /// transferOwnership. Nothing in the redeploy may therefore write to an old vLEI policy with S.
    function test_Fact5_OldVleiPolicies_AreOwnedByOneAccountThatIsNotS() public {
        selectSepolia();
        address src = IOwnedFork(VLEI_POLICY_SRC).owner();
        selectArbitrum();
        address dst = IOwnedFork(VLEI_POLICY_DST).owner();
        assertEq(src, VLEI_POLICIES_OWNER, "fact 5: owner of the old Sepolia vLEI policy");
        assertEq(dst, VLEI_POLICIES_OWNER, "fact 5: owner of the old Arbitrum vLEI policy");
        assertTrue(src != S, "fact 5: the old vLEI policies are not owned by S");
    }

    // ── fact 6: the old adapters are held by a contract ──────────────────────────────────────────────

    function test_Fact6_OldSourceAdapter_OwnerAndDelegateAreAContract() public {
        selectSepolia();
        _heldByTheSafe(SRC_ADAPTER_FX, "SRC_ADAPTER_FX");
    }

    function test_Fact6_OldArrivalAdapter_OwnerAndDelegateAreAContract() public {
        selectArbitrum();
        _heldByTheSafe(RECV_ADAPTER_EUR, "RECV_ADAPTER_EUR");
    }

    // ── failure paths: a missing variable, a pruned state ────────────────────────────────────────────

    function test_ForkAt_MissingRpcVariable_RevertsNamingIt() public {
        assertEq(bytes(vm.envOr("PC_RPC_999999999", string(""))).length, 0, "precondition: PC_RPC_999999999 is unset");
        string memory reason = _forkAtRevert(UNSET_CHAIN, 1);
        _contains(reason, "PC_RPC_999999999", "the refusal names the variable");
        _contains(vm.toLowercase(reason), "required", "the refusal says the variable is required");
    }

    /// R2b-5d (review M7): this file's external callForkAt answers the test contract itself only, as ForkBase's
    /// forkAtFrom does: another caller is refused, with a reason, before PC_RPC_999999999 is read.
    function test_CallForkAt_RefusesAnotherCaller_BeforeReadingTheVariable() public {
        assertEq(bytes(vm.envOr("PC_RPC_999999999", string(""))).length, 0, "precondition: PC_RPC_999999999 is unset");
        vm.prank(makeAddr("r2b5d a contract on a fork that calls callForkAt back"));
        try this.callForkAt(UNSET_CHAIN, 1) returns (uint256) {
            revert("callForkAt called by another address than the test contract forked");
        } catch (bytes memory data) {
            assertGt(data.length, 0, "the refusal of another caller carries a reason");
            string memory reason = _reason(data);
            assertFalse(
                vm.contains(vm.toLowercase(reason), "required"),
                string.concat("another caller is refused before the variable is read, not for the unset variable: ", reason)
            );
        }
    }

    function test_ForkAt_PrunedSepoliaState_RevertsNamingTheChain() public {
        string memory reason = _forkAtRevert(SEPOLIA, 1);
        _contains(reason, "11155111", "the refusal names the chain");
        _contains(vm.toLowercase(reason), "pruned", "the refusal says the state is pruned");
    }

    function test_ForkAt_PrunedArbitrumState_RevertsNamingTheChain() public {
        string memory reason = _forkAtRevert(ARBITRUM_SEPOLIA, 1);
        _contains(reason, "421614", "the refusal names the chain");
        _contains(vm.toLowercase(reason), "pruned", "the refusal says the state is pruned");
    }

    // ── the comparison helpers ───────────────────────────────────────────────────────────────────────

    function test_AssertSameList_AcceptsAnEqualList() public {
        address[] memory a = _list5(REQUIRED_DST, BINDING_DST, VALIDATOR_DST, ZK_POLICY_DST, VLEI_POLICY_DST);
        address[] memory b = _list5(REQUIRED_DST, BINDING_DST, VALIDATOR_DST, ZK_POLICY_DST, VLEI_POLICY_DST);
        this.callAssertSameList(a, b, "equal lists");
        this.callAssertSameList(new address[](0), new address[](0), "two empty lists");
    }

    function test_AssertSameList_RefusesAnotherOrderAnotherLengthOrAnEmptyList() public {
        address[] memory model = _list5(REQUIRED_DST, BINDING_DST, VALIDATOR_DST, ZK_POLICY_DST, VLEI_POLICY_DST);
        address[] memory swapped = _list5(REQUIRED_DST, BINDING_DST, VALIDATOR_DST, VLEI_POLICY_DST, ZK_POLICY_DST);
        address[] memory prefix = new address[](3);
        prefix[0] = REQUIRED_DST;
        prefix[1] = BINDING_DST;
        prefix[2] = VALIDATOR_DST;
        _listRefused(swapped, model, "LIST-SWAPPED");
        _listRefused(prefix, model, "LIST-PREFIX");
        _listRefused(model, prefix, "LIST-LONGER");
        _listRefused(new address[](0), model, "LIST-EMPTY");
    }

    function test_AssertSameConfig_AcceptsEqual_RefusesOneChangedField() public {
        bytes memory model = abi.encode(true, uint32(3600), uint32(120), true);
        this.callAssertSameConfig(model, abi.encode(true, uint32(3600), uint32(120), true), "equal configs");
        try this.callAssertSameConfig(abi.encode(true, uint32(3600), uint32(121), true), model, "CONFIG-SKEW") {
            revert("assertSameConfig accepted a configuration with another skew");
        } catch (bytes memory data) {
            _contains(_reason(data), "CONFIG-SKEW", "the refusal names what was compared");
        }
        try this.callAssertSameConfig(bytes(""), model, "CONFIG-EMPTY") {
            revert("assertSameConfig accepted an empty configuration");
        } catch (bytes memory data) {
            _contains(_reason(data), "CONFIG-EMPTY", "the refusal names what was compared");
        }
    }

    // ── external entry points, so that a revert can be caught ────────────────────────────────────────

    /// It answers this test contract only, checked before PC_RPC_<chainId> is read, as ForkBase's forkAtFrom does
    /// (R2b-5d, review M7): a contract the fork holds could otherwise call it back and make the test open a fork.
    function callForkAt(uint256 chainId, uint256 blockNumber) external returns (uint256) {
        if (msg.sender != address(this)) {
            revert("callForkAt answers the test contract itself only: another caller is refused");
        }
        return forkAt(chainId, blockNumber);
    }

    function callPredecessor(uint256 chainId, string calldata name) external view returns (address) {
        return predecessor(chainId, name);
    }

    function callAssertSameList(address[] calldata actual, address[] calldata expected, string calldata what)
        external
    {
        assertSameList(actual, expected, what);
    }

    function callAssertSameConfig(bytes calldata actual, bytes calldata expected, string calldata what) external {
        assertSameConfig(actual, expected, what);
    }

    // ── private helpers ──────────────────────────────────────────────────────────────────────────────

    function _list5(address a, address b, address c, address d, address e) private pure returns (address[] memory l) {
        l = new address[](5);
        l[0] = a;
        l[1] = b;
        l[2] = c;
        l[3] = d;
        l[4] = e;
    }

    /// Compares element by element here, independently of ForkBase's helper, then through it.
    function _sameList(address[] memory got, address[] memory expected, string memory what) private {
        assertEq(got.length, expected.length, string.concat(what, ": length"));
        for (uint256 i; i < expected.length; ++i) {
            assertEq(got[i], expected[i], string.concat(what, ": position ", vm.toString(i)));
        }
        this.callAssertSameList(got, expected, what);
    }

    function _onlySan01(address policy, address wrapper, address roots, string memory what) private view {
        AtelierZkSanctionsWrapperPolicy.ListCfg[] memory lists = AtelierZkSanctionsWrapperPolicy(policy).listsOf(wrapper);
        assertEq(lists.length, 1, string.concat(what, ": exactly one list"));
        assertEq(lists[0].label, "SAN01", string.concat(what, ": the list is SAN01"));
        assertEq(lists[0].listId, keccak256("demo-sanctions-v1"), string.concat(what, ": listId"));
        assertEq(address(lists[0].roots), roots, string.concat(what, ": root registry"));
    }

    function _ownedByS(address target, string memory what) private view {
        assertEq(IOwnedFork(target).owner(), S, string.concat("fact 5: owner of ", what, " is S"));
    }

    function _heldByTheSafe(address adapter, string memory what) private view {
        address owner_ = IOwnedFork(adapter).owner();
        address delegate_ = IEndpointDelegates(ENDPOINT).delegates(adapter);
        assertGt(owner_.code.length, 0, string.concat("fact 6: the owner of ", what, " is a contract"));
        assertGt(delegate_.code.length, 0, string.concat("fact 6: the delegate of ", what, " is a contract"));
        assertEq(owner_, TEST_SAFE, string.concat("fact 6: the owner of ", what, " is the test Safe"));
        assertEq(delegate_, TEST_SAFE, string.concat("fact 6: the delegate of ", what, " is the test Safe"));
        assertTrue(owner_ != S, string.concat("fact 6: the owner of ", what, " is not S"));
    }

    function _forkAtRevert(uint256 chainId, uint256 blockNumber) private returns (string memory) {
        try this.callForkAt(chainId, blockNumber) returns (uint256) {
            revert(string.concat("forkAt(", vm.toString(chainId), ", ", vm.toString(blockNumber), ") did not revert"));
        } catch (bytes memory data) {
            return _reason(data);
        }
    }

    function _listRefused(address[] memory actual, address[] memory expected, string memory label) private {
        try this.callAssertSameList(actual, expected, label) {
            revert(string.concat("assertSameList accepted two different lists (", label, ")"));
        } catch (bytes memory data) {
            _contains(_reason(data), label, "the refusal names what was compared");
        }
    }

    /// The text of a revert: Error(string) and forge's CheatcodeError(string) (a failed assertion) decoded, anything
    /// else printed as hex.
    function _reason(bytes memory data) private pure returns (string memory) {
        bytes4 selector = data.length >= 4 ? bytes4(data) : bytes4(0);
        if (data.length >= 68 && (selector == bytes4(0x08c379a0) || selector == bytes4(0xeeaa9e6f))) {
            bytes memory body = new bytes(data.length - 4);
            for (uint256 i; i < body.length; ++i) {
                body[i] = data[i + 4];
            }
            return abi.decode(body, (string));
        }
        return vm.toString(data);
    }

    function _contains(string memory haystack, string memory needle, string memory what) private pure {
        assertTrue(vm.contains(haystack, needle), string.concat(what, ": expected \"", needle, "\" in \"", haystack, "\""));
    }
}
