// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBase} from "./ForkBase.sol";
import {AtelierPolicyManager} from "../AtelierPolicies.sol";
import {AtelierZkSanctionsWrapperPolicy} from "../AtelierZkSanctionsWrapperPolicy.sol";
import {SanctionsRootRegistry} from "../SanctionsRootRegistry.sol";
import {PolicyWrapperOZ4} from "../PolicyWrapperOZ4.sol";
import {ComplianceOFTAdapter} from "../ComplianceOFTAdapter.sol";
import {ReturnReceiver} from "../ReturnReceiver.sol";

/// The script under test, driven by its signature the way test-layerzero/run-step.mjs drives it.
interface ICopySanctionsWrapper {
    function run() external;
}

interface IEndpointOf {
    function endpoint() external view returns (address);
}

/// The getters through which a conduit names its wrapper: policyWrapper() on an adapter, wrapper() on a return
/// receiver, wrapperSgd() on the arrival composer.
interface IConduitGetters {
    function policyWrapper() external view returns (address);
    function wrapper() external view returns (address);
    function wrapperSgd() external view returns (address);
}

/// A stand-in for the new composer on Arbitrum Sepolia: code at an address and the getter through which a composer
/// names its delivery wrapper (wrapperSgd(), as ArrivalComposerFX). R2b-6 writes the composer step in parallel.
contract NewComposerStandIn {
    address public immutable wrapperSgd;

    constructor(address wrapperSgd_) {
        wrapperSgd = wrapperSgd_;
    }
}

/// @notice R2b-8: the sanctions wrapper policy of the model wrapper copied onto the new wrapper, on forks of Ethereum
///         Sepolia (step src-sanctions, model wEURX 0x738D, policy 0xE01A, conduits the adapter and the return
///         receiver) and Arbitrum Sepolia (step dest-sanctions, model wSGDX 0xd8b0, policy 0xF06E, conduit the
///         composer, run after the composer exists: plan F4).
///
///         The script under test: test-layerzero/CopySanctionsWrapper.s.sol, contract CopySanctionsWrapper, function
///         run(), deployed here by vm.deployCode and called by its signature. It reads, from the environment:
///         - SIGNER: the address that signs; it must be the policy's owner(), and run() broadcasts as SIGNER
///           (vm.startBroadcast(SIGNER)): no test here pranks around the script;
///         - MODEL_WRAP: the old wrapper (the pin's predecessor WRAP_SRC or WRAP_SGD);
///         - NEW_WRAP: the new wrapper (the pin's successor of the same name);
///         - CONDUITS: the conduit pairs from the discovery file, `<old>:<new>` joined by commas, for example
///           `0xOld1:0xNew1,0xOld2:0xNew2`.
///         It must (plan R2b-8): take the policy as the element of the model's list recognised by listsOf(); require
///         the policy's owner to be SIGNER and its manager to be the wrappers' manager; call setConfig only while the
///         policy is not enabled for NEW_WRAP (setConfig clears the lists); call addList in the model's order, resuming
///         at the longest equal prefix; for each pair require isConduit(model, old), then set isConduit(new, mapped)
///         unless already set; append the policy on transfer and transferFrom only while the new list equals the
///         model's list up to that position. A refusal is a revert with a reason, and a rerun makes no call.
///         Lead's rulings (round 2): an empty CONDUITS, and a pair whose new address equals its old address, are
///         refused before any write, the reason naming CONDUITS or the address.
///
///         The new wrapper on the fork is deployed by this test as the redeploy would (R2b-6 is written in parallel):
///         `new PolicyWrapperOZ4(model.underlying(), model.name(), model.symbol(), model.decimals())` by S, attached to
///         the model's manager, with the model's first three policies appended on both selectors with the model's
///         parameter names (the list part of gate(); the three policies' settings are not copied, the sanctions copy
///         reads none of them). The Sepolia conduits are a real adapter and return receiver deployed by S as the
///         redeploy would; the Arbitrum composer is a stand-in with code whose wrapperSgd() names NEW_WRAP
///         (NewComposerStandIn).
///
///         Review round (lead, 2026-12-12): NEW_WRAP must be the model's twin, its underlying(), name(), symbol() and
///         decimals() equal to the model's and its owner() equal to SIGNER; each pair's new address must name NEW_WRAP
///         through the getter by which the old address names MODEL_WRAP (policyWrapper() on an adapter, wrapper() on a
///         return receiver, wrapperSgd() on the composer), and an old address naming MODEL_WRAP through none of them
///         is refused; MODEL_WRAP equal to NEW_WRAP, a SIGNER that does not own the manager and an address repeated
///         across pairs are refused. Every refusal comes before any write.
///
///         Expected values are literals: the trackers' addresses (as in PredecessorFacts.t.sol) and the values read
///         by cast at the pinned blocks on 2026-12-12 (Sepolia config enabled and exact mode, Arbitrum enabled and
///         range mode; one list SAN01, listId keccak256("demo-sanctions-v1"), maximum root age 7 days; parameter
///         names keccak256 of "from", "to", "amount").
///
///         vm.setEnv writes the process environment, which forge shares between tests run in parallel: this file runs
///         with --threads 1, and a test that finds the environment changed by another test fails and says so.
///
///         Run: FOUNDRY_PROFILE=lz PC_RPC_11155111=<archive RPC> PC_RPC_421614=<archive RPC>
///              forge test --match-path 'test-layerzero/fork/CopySanctionsWrapper.t.sol' --threads 1
contract CopySanctionsWrapperTest is ForkBase {
    string internal constant SCRIPT = "CopySanctionsWrapper.s.sol:CopySanctionsWrapper";
    // The variable each run sets to its own token; another value after the run means a parallel test wrote the
    // environment in between.
    string internal constant HOLDER = "COPY_SANCTIONS_WRAPPER_TEST_HOLDER";
    string internal constant SERIAL =
        "another test changed the process environment during this run: run this file with --threads 1";

    bytes4 internal constant TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 internal constant TRANSFER_FROM = 0x23b872dd; // transferFrom(address,address,uint256)

    // The list both models carry (PredecessorFacts fact 4, cast at the pinned blocks).
    bytes32 internal constant SAN01_LIST_ID = keccak256("demo-sanctions-v1");
    uint32 internal constant SAN01_MAX_ROOT_AGE = 7 days; // 604800, the root's maximum age (sanctions-roots.mjs)
    // A second list this test adds to a model on the fork only, to give it a prefix to resume from.
    bytes32 internal constant SECOND_LIST_ID = keccak256("fixture-second-list");
    uint32 internal constant SECOND_MAX_ROOT_AGE = 1 days;

    // Sepolia, from the trackers.
    address internal constant WRAP_SRC = 0x738DE4A03a18891e07Ff001323cA4d150d4B2C84;
    address internal constant SRC_ADAPTER_FX = 0x6ad8F75cfef4BA21499106acE487c3273902eD91;
    address internal constant RETURN_RECEIVER = 0xf17029e6129C3dAc1DE2663f3e8761ef45FE6Cc4;
    address internal constant BENEFICIARY_GATE = 0xE833f363AbB0f601eA3d0Fcbb871C1cC589f236B;
    address internal constant MANAGER_SRC = 0x9b4Abe496A3F387d2D7723915844C9bEF96C7a26;
    address internal constant ZK_POLICY_SRC = 0xE01A715f3C9bF529f50d93561ec9Ac369fe53376;
    address internal constant REQUIRED_SRC = 0x650139Ae7041EB5f1ecaE9FfeA9fEDab6f4cCaeC;
    address internal constant BINDING_SRC = 0xB00C6179b72B5D47FaB2B0839d16c122F08E3627;
    address internal constant VALIDATOR_SRC = 0x6fC68FcA0f9FcAe4fCd3D2C36b5D05323EeF85f4;
    address internal constant VLEI_POLICY_SRC = 0x76D62740b6109b7F45249053aa70d51eF83D5280;
    address internal constant SANCTIONS_ROOTS_SRC = 0xf3E3218B2E7d17d84F02537C80F57578253CbfBC;

    // Arbitrum Sepolia, from the trackers.
    address internal constant WRAP_SGD = 0xd8b0f8795141a0B2736BeF452726A39d55638f40;
    address internal constant WRAP_EUR = 0x85711D76479fcB145Fa98de4322CA361b129BAe0;
    address internal constant RECV_ADAPTER_EUR = 0xbC2060BE78E637E16cD09a856dF2eE2534A59a80;
    address internal constant COMPOSER_ARBITRUM_FX = 0x36145Dd3E3b8f5dFa4b4044B1d80Ee5c5b9f356a;
    address internal constant MANAGER_DST = 0x21AD6DC26A2F727A7b329cEB1279Ffe64e2AC269;
    address internal constant ZK_POLICY_DST = 0xF06E68B2ba0596b6b5aceaf14A73e2df46D51057;
    address internal constant REQUIRED_DST = 0x125EbDCF73B39a8fb28DC49024d34083FC9eC9f3;
    address internal constant BINDING_DST = 0x481f3a553F5481553A6a8dA1D5708A4c91f9aD78;
    address internal constant VALIDATOR_DST = 0x73f7587bed5c0988dBA9513e61CACa2016edD98e;
    address internal constant VLEI_POLICY_DST = 0x4172b03746B6C480278AD0394B2a9790181C8b78;
    address internal constant SANCTIONS_ROOTS_DST = 0x68A4a9172e4858BA8cF2fb714EcEB7CEf1528C44;
    address internal constant EURX_ARBITRUM = 0x939731bADd5c55070f563CD0a5293e835586C91F;
    address internal constant SGDX_ARBITRUM = 0x48660bD73791264D1cED1b3451e313a85d58c15b;

    // Storage slots read with cast at the pinned blocks: the sanctions policy's owner, the manager's _owner.
    bytes32 internal constant POLICY_OWNER_SLOT = bytes32(uint256(0));
    bytes32 internal constant MANAGER_OWNER_SLOT = bytes32(uint256(5));

    // The wrapper getters a NEW_WRAP must share with its model (review finding 1).
    string internal constant GETTERS = "underlying,name,symbol,decimals";

    /// One chain's case: the model, its policy and manager, the new wrapper, and the conduit pairs.
    struct Case {
        address model;
        address policy;
        address manager;
        address newWrap;
        bool rangeMode;
        address roots;
        address[] olds;
        address[] news;
    }

    /// The environment of one run, each value as the variable's text ("" for a variable left empty).
    struct Env {
        string signer;
        string model;
        string newWrap;
        string conduits;
    }

    // ── controls: the facts this file relies on, true today ──────────────────────────────────────────

    function test_Control_SepoliaModel_PolicyConduitsAndANonConduit() public {
        selectSepolia();
        AtelierZkSanctionsWrapperPolicy p = AtelierZkSanctionsWrapperPolicy(ZK_POLICY_SRC);
        assertEq(predecessor(SEPOLIA, "WRAP_SRC"), WRAP_SRC, "the pin's WRAP_SRC");
        assertEq(p.owner(), S, "the Sepolia sanctions policy is owned by S");
        assertEq(p.policyManager(), MANAGER_SRC, "the Sepolia sanctions policy's manager");
        assertEq(PolicyWrapperOZ4(WRAP_SRC).policyManager(), MANAGER_SRC, "the model's manager");
        AtelierZkSanctionsWrapperPolicy.Config memory c = p.configOf(WRAP_SRC);
        assertTrue(c.enabled && !c.rangeMode, "the Sepolia model is enabled in exact mode");
        assertTrue(p.isConduit(WRAP_SRC, SRC_ADAPTER_FX), "the old adapter is a conduit of the model");
        assertTrue(p.isConduit(WRAP_SRC, RETURN_RECEIVER), "the old return receiver is a conduit of the model");
        assertFalse(p.isConduit(WRAP_SRC, BENEFICIARY_GATE), "the beneficiary gate is not a conduit of the model");
    }

    function test_Control_ArbitrumModel_PolicyConduitAndANonConduit() public {
        selectArbitrum();
        AtelierZkSanctionsWrapperPolicy p = AtelierZkSanctionsWrapperPolicy(ZK_POLICY_DST);
        assertEq(predecessor(ARBITRUM_SEPOLIA, "WRAP_SGD"), WRAP_SGD, "the pin's WRAP_SGD");
        assertEq(p.owner(), S, "the Arbitrum sanctions policy is owned by S");
        assertEq(p.policyManager(), MANAGER_DST, "the Arbitrum sanctions policy's manager");
        AtelierZkSanctionsWrapperPolicy.Config memory c = p.configOf(WRAP_SGD);
        assertTrue(c.enabled && c.rangeMode, "the Arbitrum model is enabled in range mode");
        assertTrue(p.isConduit(WRAP_SGD, COMPOSER_ARBITRUM_FX), "the old composer is a conduit of the model");
        assertFalse(p.isConduit(WRAP_SGD, RECV_ADAPTER_EUR), "the old arrival adapter is not a conduit of the model");
        assertEq(
            AtelierPolicyManager(MANAGER_DST).getPolicies(WRAP_EUR, TRANSFER).length,
            3,
            "the reception wrapper carries 3 policies"
        );
        assertEq(WRAP_SRC.code.length, 0, "the Sepolia model has no code on Arbitrum Sepolia");
    }

    // ── Sepolia: step src-sanctions ──────────────────────────────────────────────────────────────────

    function test_Sepolia_Run_CopiesConfigListsConduitsAndAppendsTheFourthPolicy() public {
        Case memory k = _sepolia();
        _expectFirstRunCalls(k);
        _runOk(_env(k));
        _assertCopied(k);
    }

    function test_Sepolia_Rerun_MakesNoCall() public {
        Case memory k = _sepolia();
        _runOk(_env(k));
        _assertNoCallOnRerun(_env(k), "Sepolia");
        _assertCopied(k);
    }

    function test_Sepolia_PairWhoseOldAddressIsNotAConduitOfTheModel_IsRefused() public {
        Case memory k = _sepolia();
        address mapped = _composerStandIn(k.newWrap);
        Env memory e = _env(k);
        e.conduits = string.concat(e.conduits, ",", _pair(BENEFICIARY_GATE, mapped));
        string memory reason = _refusedBeforeAnyWrite(e, "a pair whose old address is not a conduit of the model");
        _containsAddress(reason, BENEFICIARY_GATE, "the refusal names the old address");
    }

    function test_Sepolia_EnabledPolicy_SetConfigIsNeverCalled() public {
        Case memory k = _sepolia();
        // a stopped earlier run: enabled in the model's mode, the list added, nothing else
        vm.startPrank(S);
        _policy(k).setConfig(k.newWrap, k.rangeMode);
        _policy(k).addList(k.newWrap, SanctionsRootRegistry(k.roots), SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01");
        vm.stopPrank();
        vm.expectCall(k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.setConfig.selector), 0);
        vm.expectCall(k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.addList.selector), 0);
        _runOk(_env(k));
        _assertCopied(k);
    }

    function test_Sepolia_StoppedRun_ResumesOnlyTheMissingConduitAndAppend() public {
        Case memory k = _sepolia();
        bytes32[] memory names = _paramNames();
        // a stopped earlier run: configured, listed, the first conduit set, appended on transfer only
        vm.startPrank(S);
        _policy(k).setConfig(k.newWrap, k.rangeMode);
        _policy(k).addList(k.newWrap, SanctionsRootRegistry(k.roots), SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01");
        _policy(k).setConduit(k.newWrap, k.news[0], true);
        AtelierPolicyManager(k.manager).addPolicy(k.newWrap, TRANSFER, k.policy, names);
        vm.stopPrank();
        vm.expectCall(
            k.policy, abi.encodeCall(AtelierZkSanctionsWrapperPolicy.setConduit, (k.newWrap, k.news[0], true)), 0
        );
        vm.expectCall(
            k.policy, abi.encodeCall(AtelierZkSanctionsWrapperPolicy.setConduit, (k.newWrap, k.news[1], true)), 1
        );
        vm.expectCall(
            k.manager, abi.encodeWithSelector(AtelierPolicyManager.addPolicy.selector, k.newWrap, TRANSFER), 0
        );
        vm.expectCall(
            k.manager, abi.encodeWithSelector(AtelierPolicyManager.addPolicyAt.selector, k.newWrap, TRANSFER), 0
        );
        _runOk(_env(k));
        _assertCopied(k);
    }

    function test_Sepolia_AddList_ResumesAtTheLongestEqualPrefix() public {
        Case memory k = _sepolia();
        _giveTheModelASecondList(k);
        vm.startPrank(S);
        _policy(k).setConfig(k.newWrap, k.rangeMode);
        _policy(k).addList(k.newWrap, SanctionsRootRegistry(k.roots), SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01");
        vm.stopPrank();
        vm.expectCall(k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.setConfig.selector), 0);
        vm.expectCall(k.policy, _addListCall(k, SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01"), 0);
        vm.expectCall(k.policy, _addListCall(k, SECOND_LIST_ID, SECOND_MAX_ROOT_AGE, "FIX02"), 1);
        _runOk(_env(k));
        _assertSameLists(k, 2);
    }

    function test_Sepolia_NewListsThatAreNotAPrefixOfTheModels_AreRefused() public {
        Case memory k = _sepolia();
        vm.startPrank(S);
        _policy(k).setConfig(k.newWrap, k.rangeMode);
        _policy(k).addList(k.newWrap, SanctionsRootRegistry(k.roots), SECOND_LIST_ID, SECOND_MAX_ROOT_AGE, "FIX02");
        vm.stopPrank();
        string memory reason = _refusedBeforeAnyWrite(_env(k), "a new list that is not a prefix of the model's lists");
        _containsAny(reason, "list,prefix,position", "the refusal names the list");
    }

    function test_Sepolia_EnabledInAnotherModeThanTheModel_IsRefused() public {
        Case memory k = _sepolia();
        vm.prank(S);
        _policy(k).setConfig(k.newWrap, !k.rangeMode);
        string memory reason = _refusedBeforeAnyWrite(_env(k), "a new wrapper enabled in another mode than the model");
        _containsAny(reason, "mode,config", "the refusal names the configuration");
    }

    function test_Sepolia_SignerThatIsNotThePolicyOwner_IsRefused() public {
        Case memory k = _sepolia();
        Env memory e = _env(k);
        e.signer = vm.toString(makeAddr("not the sanctions policy owner"));
        string memory reason = _refusedBeforeAnyWrite(e, "a SIGNER that is not the policy's owner");
        _containsAny(reason, "signer", "the refusal names SIGNER");
    }

    function test_Sepolia_NewWrapperUnderAnotherManager_IsRefused() public {
        Case memory k = _sepolia();
        PolicyWrapperOZ4 model = PolicyWrapperOZ4(k.model);
        vm.startPrank(S);
        AtelierPolicyManager other = new AtelierPolicyManager(S, false);
        PolicyWrapperOZ4 w =
            new PolicyWrapperOZ4(IERC20(model.underlying()), model.name(), model.symbol(), model.decimals());
        w.setPolicyManager(address(other));
        vm.stopPrank();
        k.newWrap = address(w);
        _deployConduits(k);
        string memory reason = _refusedBeforeAnyWrite(_env(k), "a new wrapper whose manager is not the policy's");
        _containsAny(reason, "manager", "the refusal names the manager");
    }

    function test_Sepolia_NewPolicyListThatIsNotTheModelsFirstThree_IsRefused() public {
        Case memory k = _sepolia();
        address[] memory two = new address[](2);
        two[0] = REQUIRED_SRC;
        two[1] = BINDING_SRC;
        k.newWrap = _newWrapper(k.model, k.manager, two);
        _deployConduits(k);
        string memory reason =
            _refusedBeforeAnyWrite(_env(k), "a new wrapper holding two of the model's first three policies");
        _containsAny(reason, "list,prefix,position", "the refusal names the list (two policies)");

        k = _sepolia();
        address[] memory swapped = new address[](3);
        swapped[0] = BINDING_SRC;
        swapped[1] = REQUIRED_SRC;
        swapped[2] = VALIDATOR_SRC;
        k.newWrap = _newWrapper(k.model, k.manager, swapped);
        _deployConduits(k);
        reason = _refusedBeforeAnyWrite(_env(k), "a new wrapper whose list starts with another policy");
        _containsAny(reason, "list,prefix,position", "the refusal names the list (another head)");
    }

    function test_Sepolia_EmptyVariable_IsRefusedNamingIt() public {
        Case memory k = _sepolia();
        Env memory e = _env(k);
        e.signer = "";
        _containsAny(_refusedBeforeAnyWrite(e, "SIGNER empty"), "SIGNER", "the refusal names SIGNER");
        e = _env(k);
        e.model = "";
        _containsAny(_refusedBeforeAnyWrite(e, "MODEL_WRAP empty"), "MODEL_WRAP", "the refusal names MODEL_WRAP");
        e = _env(k);
        e.newWrap = "";
        _containsAny(_refusedBeforeAnyWrite(e, "NEW_WRAP empty"), "NEW_WRAP", "the refusal names NEW_WRAP");
    }

    /// R2b-5c item 1: the refusal names CONDUITS and never quotes a part that is not an address (it was quoted until
    /// R2b-5c): such a part is raw text of the variable, which must not reach forge's output.
    function test_Sepolia_MalformedConduitPair_IsRefused() public {
        Case memory k = _sepolia();
        Env memory e = _env(k);
        e.conduits = vm.toString(SRC_ADAPTER_FX);
        string memory reason = _refusedBeforeAnyWrite(e, "a pair with no new address");
        _containsAny(reason, "CONDUITS", "the refusal of a pair with no new address names CONDUITS");
        e.conduits = string.concat(vm.toString(SRC_ADAPTER_FX), ":0x1234");
        reason = _refusedBeforeAnyWrite(e, "a pair whose new address is not an address");
        _containsAny(reason, "CONDUITS", "the refusal of a pair whose new address is not an address names CONDUITS");
        assertFalse(
            vm.contains(reason, "0x1234"),
            string.concat("the refusal does not quote the text that is not an address: ", reason)
        );
    }

    /// Lead's ruling (round 2): an empty CONDUITS is refused, before any write, naming CONDUITS. Both models have
    /// conduits; an empty list would leave the new wrapper screening its own adapter.
    function test_Sepolia_EmptyConduits_IsRefusedNamingIt_TheDiscoveredPairsAreAccepted() public {
        Case memory k = _sepolia();
        Env memory e = _env(k);
        e.conduits = "";
        string memory reason = _refusedBeforeAnyWrite(e, "an empty CONDUITS");
        _containsAny(reason, "CONDUITS", "the refusal names CONDUITS");
        // accepted control: the same case with the two discovered pairs
        _runOk(_env(k));
        _assertCopied(k);
    }

    /// Lead's ruling (round 2): a pair whose new address equals its old address is refused, before any write, naming
    /// the address. The old receiver is a conduit of the model and has code, so only the mapping is wrong.
    function test_Sepolia_PairMappingAnAddressToItself_IsRefused_TheMappedPairIsAccepted() public {
        Case memory k = _sepolia();
        assertGt(RETURN_RECEIVER.code.length, 0, "precondition: the old return receiver has code");
        Env memory e = _env(k);
        e.conduits = string.concat(_pair(k.olds[0], k.news[0]), ",", _pair(RETURN_RECEIVER, RETURN_RECEIVER));
        string memory reason = _refusedBeforeAnyWrite(e, "a pair whose new address equals its old address");
        _containsAddress(reason, RETURN_RECEIVER, "the refusal names the address mapped to itself");
        // accepted control: the same pairs, the receiver mapped to the new one
        _runOk(_env(k));
        _assertCopied(k);
    }

    // ── Arbitrum Sepolia: step dest-sanctions, after the composer (F4) ──────────────────────────────

    function test_Arbitrum_Run_CopiesConfigListsConduitAndAppendsTheFourthPolicy() public {
        Case memory k = _arbitrum();
        _expectFirstRunCalls(k);
        _runOk(_env(k));
        _assertCopied(k);
    }

    function test_Arbitrum_Rerun_MakesNoCall() public {
        Case memory k = _arbitrum();
        _runOk(_env(k));
        _assertNoCallOnRerun(_env(k), "Arbitrum Sepolia");
        _assertCopied(k);
    }

    function test_Arbitrum_PairWhoseOldAddressIsNotAConduitOfTheModel_IsRefused() public {
        Case memory k = _arbitrum();
        address mapped = _composerStandIn(k.newWrap);
        Env memory e = _env(k);
        e.conduits = string.concat(e.conduits, ",", _pair(RECV_ADAPTER_EUR, mapped));
        string memory reason = _refusedBeforeAnyWrite(e, "a pair whose old address is not a conduit of the model");
        _containsAddress(reason, RECV_ADAPTER_EUR, "the refusal names the old address");
    }

    function test_Arbitrum_ConduitWithNoCode_TheComposerNotYetDeployed_IsRefused() public {
        Case memory k = _arbitrum();
        // the address the composer will have: S's next creation, not made yet
        address predicted = vm.computeCreateAddress(S, vm.getNonce(S));
        assertEq(predicted.code.length, 0, "precondition: no code at the composer's future address");
        Env memory e = _env(k);
        e.conduits = _pair(COMPOSER_ARBITRUM_FX, predicted);
        string memory reason = _refusedBeforeAnyWrite(e, "a conduit with no code");
        _containsAddress(reason, predicted, "the refusal names the address with no code");
    }

    function test_Arbitrum_EnabledPolicy_SetConfigIsNeverCalled() public {
        Case memory k = _arbitrum();
        vm.startPrank(S);
        _policy(k).setConfig(k.newWrap, k.rangeMode);
        _policy(k).addList(k.newWrap, SanctionsRootRegistry(k.roots), SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01");
        vm.stopPrank();
        vm.expectCall(k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.setConfig.selector), 0);
        vm.expectCall(k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.addList.selector), 0);
        _runOk(_env(k));
        _assertCopied(k);
    }

    function test_Arbitrum_AddList_ResumesAtTheLongestEqualPrefix() public {
        Case memory k = _arbitrum();
        _giveTheModelASecondList(k);
        vm.startPrank(S);
        _policy(k).setConfig(k.newWrap, k.rangeMode);
        _policy(k).addList(k.newWrap, SanctionsRootRegistry(k.roots), SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01");
        vm.stopPrank();
        vm.expectCall(k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.setConfig.selector), 0);
        vm.expectCall(k.policy, _addListCall(k, SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01"), 0);
        vm.expectCall(k.policy, _addListCall(k, SECOND_LIST_ID, SECOND_MAX_ROOT_AGE, "FIX02"), 1);
        _runOk(_env(k));
        _assertSameLists(k, 2);
    }

    function test_Arbitrum_TwoListModel_FromNothing_CopiesBothInTheModelsOrder() public {
        Case memory k = _arbitrum();
        _giveTheModelASecondList(k);
        vm.expectCall(k.policy, _addListCall(k, SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01"), 1);
        vm.expectCall(k.policy, _addListCall(k, SECOND_LIST_ID, SECOND_MAX_ROOT_AGE, "FIX02"), 1);
        _runOk(_env(k));
        _assertSameLists(k, 2);
        AtelierZkSanctionsWrapperPolicy.ListCfg[] memory got = _policy(k).listsOf(k.newWrap);
        assertEq(got[0].label, "SAN01", "the model's first list comes first");
        assertEq(got[1].label, "FIX02", "the model's second list comes second");
    }

    function test_Arbitrum_ModelWithoutASanctionsPolicy_IsRefused() public {
        Case memory k = _arbitrum();
        // the reception wrapper carries required, binding and validator only (PredecessorFacts fact 2)
        k.model = WRAP_EUR;
        k.newWrap =
            _newWrapper(WRAP_EUR, MANAGER_DST, AtelierPolicyManager(MANAGER_DST).getPolicies(WRAP_EUR, TRANSFER));
        _deployConduits(k);
        string memory reason = _refusedBeforeAnyWrite(_env(k), "a model whose list holds no sanctions policy");
        _containsAny(reason, "sanctions,listsof", "the refusal says no sanctions policy was found");
    }

    function test_Arbitrum_SepoliaEnvironmentOnArbitrum_IsRefused() public {
        Case memory k = _arbitrum();
        Env memory e = _env(k);
        e.model = vm.toString(WRAP_SRC);
        e.conduits = _pair(SRC_ADAPTER_FX, k.news[0]);
        string memory reason = _refusedBeforeAnyWrite(e, "the Sepolia model on the Arbitrum Sepolia fork");
        _containsAny(reason, "MODEL_WRAP", "the refusal names MODEL_WRAP");
        _containsAddress(reason, WRAP_SRC, "the refusal names the Sepolia model's address");
    }

    /// Lead's ruling (round 2): an empty CONDUITS is refused, before any write, naming CONDUITS.
    function test_Arbitrum_EmptyConduits_IsRefusedNamingIt_TheDiscoveredPairIsAccepted() public {
        Case memory k = _arbitrum();
        Env memory e = _env(k);
        e.conduits = "";
        string memory reason = _refusedBeforeAnyWrite(e, "an empty CONDUITS");
        _containsAny(reason, "CONDUITS", "the refusal names CONDUITS");
        // accepted control: the same case with the discovered pair
        _runOk(_env(k));
        _assertCopied(k);
    }

    /// Lead's ruling (round 2): a pair whose new address equals its old address is refused, before any write, naming
    /// the address. The old composer is a conduit of the model and has code, so only the mapping is wrong.
    function test_Arbitrum_PairMappingAnAddressToItself_IsRefused_TheMappedPairIsAccepted() public {
        Case memory k = _arbitrum();
        assertGt(COMPOSER_ARBITRUM_FX.code.length, 0, "precondition: the old composer has code");
        Env memory e = _env(k);
        e.conduits = _pair(COMPOSER_ARBITRUM_FX, COMPOSER_ARBITRUM_FX);
        string memory reason = _refusedBeforeAnyWrite(e, "a pair whose new address equals its old address");
        _containsAddress(reason, COMPOSER_ARBITRUM_FX, "the refusal names the address mapped to itself");
        // accepted control: the old composer mapped to the new one
        _runOk(_env(k));
        _assertCopied(k);
    }

    // ── review round: NEW_WRAP tied to the model (finding 1) ───────────────────────────────────────────

    /// Review finding 1: NEW_WRAP's underlying(), name(), symbol() and decimals() equal the model's and its owner() is
    /// SIGNER, before any write. The live reception wrapper sits on the model's manager with the model's first three
    /// policies (measured at Arbitrum Sepolia block 337075136): no other check stops a copy onto it.
    function test_Arbitrum_NewWrapIsTheLiveReceptionWrapper_IsRefused_TheRedeployedCopyIsAccepted() public {
        Case memory k = _arbitrum();
        PolicyWrapperOZ4 live = PolicyWrapperOZ4(WRAP_EUR);
        assertEq(live.policyManager(), MANAGER_DST, "precondition: WRAP_EUR is on the model's manager");
        assertEq(live.owner(), S, "precondition: WRAP_EUR is owned by S");
        assertEq(live.underlying(), EURX_ARBITRUM, "precondition: WRAP_EUR wraps EURX");
        assertEq(PolicyWrapperOZ4(k.model).underlying(), SGDX_ARBITRUM, "precondition: the model wraps SGDX");
        string memory reason =
            _refusedBeforeAnyWrite(_env(_withNewWrap(k, WRAP_EUR)), "the live reception wrapper WRAP_EUR as NEW_WRAP");
        _containsAny(reason, GETTERS, "the refusal names a getter that differs from the model's");
        _acceptedControl(k);
    }

    function test_Arbitrum_NewWrapOverEurxAsDestWrapEurBuildsIt_IsRefused_TheRedeployedCopyIsAccepted() public {
        Case memory k = _arbitrum();
        address eur =
            _newWrapper(WRAP_EUR, MANAGER_DST, AtelierPolicyManager(MANAGER_DST).getPolicies(WRAP_EUR, TRANSFER));
        assertEq(PolicyWrapperOZ4(eur).underlying(), EURX_ARBITRUM, "fixture: the new reception wrapper wraps EURX");
        string memory reason = _refusedBeforeAnyWrite(_env(_withNewWrap(k, eur)), "a new wrapper over EURX as NEW_WRAP");
        _containsAny(reason, GETTERS, "the refusal names a getter that differs from the model's");
        _acceptedControl(k);
    }

    function test_Arbitrum_NewWrapOverSgdxOwnedByAnotherAccount_IsRefused_TheRedeployedCopyIsAccepted() public {
        Case memory k = _arbitrum();
        address other = makeAddr("another deployer");
        address w = _newWrapperBy(other, k.model, k.manager, _firstThree(k));
        assertEq(PolicyWrapperOZ4(w).owner(), other, "fixture: the wrapper is owned by another account");
        assertEq(PolicyWrapperOZ4(w).underlying(), SGDX_ARBITRUM, "fixture: the wrapper wraps SGDX");
        string memory reason =
            _refusedBeforeAnyWrite(_env(_withNewWrap(k, w)), "a NEW_WRAP owned by another account than SIGNER");
        _containsAny(reason, "owner", "the refusal names the owner");
        _containsAny(reason, string.concat("NEW_WRAP,", _hex(w)), "the refusal names NEW_WRAP");
        _acceptedControl(k);
    }

    function test_Arbitrum_NewWrapDifferingFromTheModelInOneGetter_IsRefusedNamingIt() public {
        Case memory k = _arbitrum();
        PolicyWrapperOZ4 m = PolicyWrapperOZ4(k.model);
        _oneGetterOff(k, EURX_ARBITRUM, m.name(), m.symbol(), m.decimals(), "underlying");
        _oneGetterOff(k, m.underlying(), "Policy Wrapper wSGDX two", m.symbol(), m.decimals(), "name");
        _oneGetterOff(k, m.underlying(), m.name(), "wSGDY", m.decimals(), "symbol");
        _oneGetterOff(k, m.underlying(), m.name(), m.symbol(), 6, "decimals");
        _acceptedControl(k);
    }

    /// A NEW_WRAP built by S like the model except for `getter`, refused before any write, the reason naming `getter`.
    function _oneGetterOff(
        Case memory k,
        address underlying_,
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        string memory getter
    ) private {
        address w = _deployWrapper(S, underlying_, name_, symbol_, decimals_, k.manager);
        _appendPolicies(w, k.model, k.manager, _firstThree(k));
        string memory reason = _refusedBeforeAnyWrite(
            _env(_withNewWrap(k, w)), string.concat("a NEW_WRAP whose ", getter, " differs from the model's")
        );
        _containsAny(reason, getter, string.concat("the refusal names ", getter));
    }

    // ── review round: each conduit's successor names NEW_WRAP (finding 2) ──────────────────────────────

    /// Review finding 2: a successor must name NEW_WRAP through the getter by which its old address names MODEL_WRAP
    /// (policyWrapper() on an adapter, wrapper() on a return receiver), before any write.
    function test_Sepolia_ConduitSuccessorNamingAnotherWrapper_IsRefused_TheMappedPairsAreAccepted() public {
        Case memory k = _sepolia();
        assertEq(IConduitGetters(SRC_ADAPTER_FX).policyWrapper(), k.model, "precondition: the old adapter's getter");
        assertEq(IConduitGetters(RETURN_RECEIVER).wrapper(), k.model, "precondition: the old receiver's getter");
        address endpoint = IEndpointOf(SRC_ADAPTER_FX).endpoint();
        vm.startPrank(S);
        address adapterOverModel = address(new ComplianceOFTAdapter(k.model, endpoint, S));
        address receiverOverModel = address(new ReturnReceiver(endpoint, k.news[0], k.model));
        vm.stopPrank();
        Env memory e = _env(k);
        e.conduits = string.concat(_pair(SRC_ADAPTER_FX, adapterOverModel), ",", _pair(RETURN_RECEIVER, k.news[1]));
        _containsAddress(
            _refusedBeforeAnyWrite(e, "an adapter successor whose policyWrapper() is the model"),
            adapterOverModel,
            "the refusal names the adapter successor"
        );
        e.conduits = string.concat(_pair(SRC_ADAPTER_FX, k.news[0]), ",", _pair(RETURN_RECEIVER, receiverOverModel));
        _containsAddress(
            _refusedBeforeAnyWrite(e, "a receiver successor whose wrapper() is the model"),
            receiverOverModel,
            "the refusal names the receiver successor"
        );
        // the two successors swapped: each names NEW_WRAP, but not through its old address's getter
        e.conduits = string.concat(_pair(SRC_ADAPTER_FX, k.news[1]), ",", _pair(RETURN_RECEIVER, k.news[0]));
        _containsAny(
            _refusedBeforeAnyWrite(e, "the two successors swapped"),
            string.concat(_hex(k.news[0]), ",", _hex(k.news[1])),
            "the refusal names a swapped successor"
        );
        _acceptedControl(k);
    }

    function test_Sepolia_OldConduitNamingTheModelThroughNoGetter_IsRefused_TheMappedPairsAreAccepted() public {
        Case memory k = _sepolia();
        assertGt(BENEFICIARY_GATE.code.length, 0, "precondition: the beneficiary gate has code");
        assertFalse(
            _namesThroughAGetter(BENEFICIARY_GATE, k.model), "precondition: the gate names the model through no getter"
        );
        // on the fork only: S declares the gate a conduit of the model, so that only the getter rule can refuse it
        vm.prank(S);
        _policy(k).setConduit(k.model, BENEFICIARY_GATE, true);
        Env memory e = _env(k);
        e.conduits = string.concat(e.conduits, ",", _pair(BENEFICIARY_GATE, _composerStandIn(k.newWrap)));
        string memory reason = _refusedBeforeAnyWrite(e, "an old conduit that names the model through no getter");
        _containsAddress(reason, BENEFICIARY_GATE, "the refusal names the old address");
        _acceptedControl(k);
    }

    function test_Arbitrum_ComposerSuccessorWhoseWrapperSgdIsNotNewWrap_IsRefused_NamingNewWrapIsAccepted() public {
        Case memory k = _arbitrum();
        assertEq(IConduitGetters(COMPOSER_ARBITRUM_FX).wrapperSgd(), k.model, "precondition: the old composer's getter");
        assertEq(IConduitGetters(k.news[0]).wrapperSgd(), k.newWrap, "fixture: the stand-in names NEW_WRAP");
        address[2] memory wrong = [_composerStandIn(k.model), _composerStandIn(WRAP_EUR)];
        for (uint256 i; i < 2; ++i) {
            Env memory e = _env(k);
            e.conduits = _pair(COMPOSER_ARBITRUM_FX, wrong[i]);
            _containsAddress(
                _refusedBeforeAnyWrite(e, "a composer successor whose wrapperSgd() is not NEW_WRAP"),
                wrong[i],
                "the refusal names the composer successor"
            );
        }
        _acceptedControl(k);
    }

    // ── review round: refusals present in the script and untested until now (minor) ─────────────────

    /// MODEL_WRAP equal to NEW_WRAP. The successor names the model through policyWrapper(), so without this refusal a
    /// run would write a conduit onto the live model.
    function test_Sepolia_NewWrapEqualToModelWrap_IsRefused_TheRedeployedCopyIsAccepted() public {
        Case memory k = _sepolia();
        address endpoint = IEndpointOf(SRC_ADAPTER_FX).endpoint();
        vm.prank(S);
        address adapterOverModel = address(new ComplianceOFTAdapter(k.model, endpoint, S));
        Env memory e = _env(k);
        e.newWrap = e.model;
        e.conduits = _pair(SRC_ADAPTER_FX, adapterOverModel);
        string memory reason = _refusedBeforeAnyWrite(e, "NEW_WRAP equal to MODEL_WRAP");
        _containsAny(reason, "MODEL_WRAP", "the refusal names MODEL_WRAP");
        _containsAny(reason, "NEW_WRAP", "the refusal names NEW_WRAP");
        _acceptedControl(k);
    }

    /// SIGNER owns the sanctions policy and NEW_WRAP but not the manager (owners set on the fork only).
    function test_Arbitrum_SignerOwningThePolicyButNotTheManager_IsRefused_OwningBothIsAccepted() public {
        Case memory k = _arbitrum();
        address x = makeAddr("owner of the policy only");
        vm.store(k.policy, POLICY_OWNER_SLOT, bytes32(uint256(uint160(x))));
        assertEq(_policy(k).owner(), x, "fixture: X owns the sanctions policy");
        assertEq(AtelierPolicyManager(k.manager).owner(), S, "fixture: S still owns the manager");
        Case memory kx = _withNewWrap(k, _newWrapperBy(x, k.model, k.manager, _firstThree(k)));
        Env memory e = _env(kx);
        e.signer = vm.toString(x);
        string memory reason = _refusedBeforeAnyWrite(e, "a SIGNER that owns the policy but not the manager");
        _containsAny(reason, "manager", "the refusal names the manager");
        // accepted control: X owns the manager too
        vm.store(k.manager, MANAGER_OWNER_SLOT, bytes32(uint256(uint160(x))));
        assertEq(AtelierPolicyManager(k.manager).owner(), x, "fixture: X owns the manager");
        _runOk(e);
        _assertCopied(kx);
    }

    function test_Sepolia_AddressRepeatedAcrossPairs_IsRefused_TheDiscoveredPairsAreAccepted() public {
        Case memory k = _sepolia();
        Env memory e = _env(k);
        e.conduits = string.concat(_pair(k.olds[0], k.news[0]), ",", e.conduits);
        _containsAddress(
            _refusedBeforeAnyWrite(e, "the same pair twice"), k.olds[0], "the refusal names the repeated address"
        );
        address endpoint = IEndpointOf(SRC_ADAPTER_FX).endpoint();
        vm.prank(S);
        address secondAdapter = address(new ComplianceOFTAdapter(k.newWrap, endpoint, S));
        e = _env(k);
        e.conduits = string.concat(e.conduits, ",", _pair(k.olds[0], secondAdapter));
        _containsAddress(
            _refusedBeforeAnyWrite(e, "one old address mapped to two successors"),
            k.olds[0],
            "the refusal names the repeated address"
        );
        _acceptedControl(k);
    }

    // ── R2b-5c item 1: a part of CONDUITS is checked in plain Solidity, 0x and 40 hex digits ────────────────
    // forge prints the argument of vm.parseAddress and vm.split in the trace of a failed run, and its parse error
    // quotes it (measured on forge 1.8.5: a marker in a pair printed up to 9 times at -vvvv). Each part is checked in
    // plain Solidity before any cheatcode sees it; what forge prints is witnessed by
    // test-layerzero/script-values.forge.test.mjs. vm.parseAddress accepts 40 hex digits without 0x (measured): the
    // check in plain Solidity does not.

    /// A part written without 0x is refused before any write, naming CONDUITS, on either side of its pair; the same
    /// pairs written with 0x (as vm.toString gives them, in mixed case) are accepted and the copy completes.
    function test_Sepolia_ConduitPartWithout0x_IsRefusedNamingConduits_TheSamePairsWith0xAreAccepted() public {
        Case memory k = _sepolia();
        Env memory e = _env(k);
        e.conduits = string.concat(_hex(k.olds[0]), ":", vm.toString(k.news[0]), ",", _pair(k.olds[1], k.news[1]));
        string memory reason = _refusedBeforeAnyWrite(e, "an old address written without 0x");
        _containsAny(reason, "CONDUITS", "the refusal of an old address without 0x names CONDUITS");
        e.conduits = string.concat(_pair(k.olds[0], k.news[0]), ",", vm.toString(k.olds[1]), ":", _hex(k.news[1]));
        reason = _refusedBeforeAnyWrite(e, "a new address written without 0x");
        _containsAny(reason, "CONDUITS", "the refusal of a new address without 0x names CONDUITS");
        _acceptedControl(k);
    }

    // ── R2b-5c item 5: the policyManager() reads of MODEL_WRAP and NEW_WRAP tolerate no answer ─────────────

    function test_Sepolia_ModelWrapThatAnswersNoManager_IsRefusedNamingItAndTheManager() public {
        _refusesAWrapThatAnswersNoManager(_sepolia(), true);
    }

    function test_Sepolia_NewWrapThatAnswersNoManager_IsRefusedNamingItAndTheManager() public {
        _refusesAWrapThatAnswersNoManager(_sepolia(), false);
    }

    function test_Arbitrum_ModelWrapThatAnswersNoManager_IsRefusedNamingItAndTheManager() public {
        _refusesAWrapThatAnswersNoManager(_arbitrum(), true);
    }

    function test_Arbitrum_NewWrapThatAnswersNoManager_IsRefusedNamingItAndTheManager() public {
        _refusesAWrapThatAnswersNoManager(_arbitrum(), false);
    }

    /// MODEL_WRAP (`model`) or NEW_WRAP whose policyManager() answers no manager address: a revert with no data (a
    /// wrapper without the getter), then a word wider than an address whose low 160 bits are the model's manager (a
    /// read that keeps the low bits would take it for the right manager). Each is refused before any write, the reason
    /// naming the variable and the manager; with the answers restored the copy runs (accepted control).
    function _refusesAWrapThatAnswersNoManager(Case memory k, bool model) private {
        address wrap = model ? k.model : k.newWrap;
        string memory variable = model ? "MODEL_WRAP" : "NEW_WRAP";
        bytes memory getter = abi.encodeWithSignature("policyManager()");
        assertEq(PolicyWrapperOZ4(wrap).policyManager(), k.manager, string.concat("fixture: ", variable, "'s manager"));

        vm.mockCallRevert(wrap, getter, "");
        (bool ok,) = wrap.staticcall(getter);
        assertFalse(ok, string.concat("fixture: ", variable, "'s policyManager() reverts"));
        string memory what = string.concat("a ", variable, " whose policyManager() reverts with no data");
        string memory reason = _refusedBeforeAnyWrite(_env(k), what);
        _containsAny(reason, variable, string.concat(what, ": the refusal names ", variable));
        _containsAny(reason, "manager", string.concat(what, ": the refusal names the manager"));
        vm.clearMockedCalls();

        uint256 wide = (uint256(1) << 160) | uint256(uint160(k.manager));
        vm.mockCall(wrap, getter, abi.encode(wide));
        bytes memory answer;
        (ok, answer) = wrap.staticcall(getter);
        assertTrue(ok && answer.length == 32 && abi.decode(answer, (uint256)) == wide, "fixture: the wide answer");
        what = string.concat("a ", variable, " whose policyManager() answers a word wider than an address");
        reason = _refusedBeforeAnyWrite(_env(k), what);
        _containsAny(reason, variable, string.concat(what, ": the refusal names ", variable));
        _containsAny(reason, "manager", string.concat(what, ": the refusal names the manager"));
        vm.clearMockedCalls();

        _acceptedControl(k);
    }

    // ── R2b-5d: the policy's policyManager() through the tolerant reader; a short answer; singles without 0x ──────

    /// Review M3: the sanctions policy's policyManager() was read by a typed call (measured 2026-12-12: a revert with
    /// no data, a word wider than an address and a 20-byte answer each made run() revert with no reason). It is read
    /// like the wrappers' managers: each of the three answers is refused before any write, the reason naming the policy
    /// and the manager; with the answer restored the copy runs (accepted control).
    function test_Sepolia_SanctionsPolicyThatAnswersNoManagerAddress_IsRefusedNamingItAndTheManager() public {
        Case memory k = _sepolia();
        bytes memory getter = abi.encodeWithSignature("policyManager()");
        assertEq(_policy(k).policyManager(), k.manager, "fixture: the sanctions policy's manager");

        vm.mockCallRevert(k.policy, getter, "");
        (bool ok, bytes memory answer) = k.policy.staticcall(getter);
        assertFalse(ok, "fixture: the policy's policyManager() reverts");
        _refusedNamingThePolicysManager(k, "a sanctions policy whose policyManager() reverts with no data");
        vm.clearMockedCalls();

        uint256 wide = (uint256(1) << 160) | uint256(uint160(k.manager));
        vm.mockCall(k.policy, getter, abi.encode(wide));
        (ok, answer) = k.policy.staticcall(getter);
        assertTrue(ok && answer.length == 32 && abi.decode(answer, (uint256)) == wide, "fixture: the wide answer");
        _refusedNamingThePolicysManager(k, "a sanctions policy whose policyManager() answers a word wider than an address");
        vm.clearMockedCalls();

        vm.mockCall(k.policy, getter, abi.encodePacked(k.manager));
        (ok, answer) = k.policy.staticcall(getter);
        assertTrue(ok && answer.length == 20, "fixture: a 20-byte answer");
        _refusedNamingThePolicysManager(k, "a sanctions policy whose policyManager() answers 20 bytes");
        vm.clearMockedCalls();

        _acceptedControl(k);
    }

    function _refusedNamingThePolicysManager(Case memory k, string memory what) private {
        string memory reason = _refusedBeforeAnyWrite(_env(k), what);
        _containsAny(reason, "policy", string.concat(what, ": the refusal names the policy"));
        _containsAny(reason, "manager", string.concat(what, ": the refusal names the manager"));
    }

    /// Review M6, passes today: MODEL_WRAP or NEW_WRAP whose policyManager() answers 20 bytes (the manager's address
    /// unpadded) is refused before any write, the reason naming the variable and the manager; a reader that decoded
    /// the short answer would revert with no reason.
    function test_Sepolia_WrapThatAnswersAShortManagerWord_IsRefusedNamingItAndTheManager() public {
        Case memory k = _sepolia();
        bytes memory getter = abi.encodeWithSignature("policyManager()");
        for (uint256 i; i < 2; ++i) {
            address wrap = i == 0 ? k.model : k.newWrap;
            string memory variable = i == 0 ? "MODEL_WRAP" : "NEW_WRAP";
            vm.mockCall(wrap, getter, abi.encodePacked(k.manager));
            (bool ok, bytes memory answer) = wrap.staticcall(getter);
            assertTrue(ok && answer.length == 20, string.concat("fixture: ", variable, " answers 20 bytes"));
            string memory what = string.concat("a ", variable, " whose policyManager() answers 20 bytes");
            string memory reason = _refusedBeforeAnyWrite(_env(k), what);
            _containsAny(reason, variable, string.concat(what, ": the refusal names ", variable));
            _containsAny(reason, "manager", string.concat(what, ": the refusal names the manager"));
            vm.clearMockedCalls();
        }
        _acceptedControl(k);
    }

    /// R2b-5d item 3: a single address is parsed in plain Solidity, as the CONDUITS parts are, so 40 hex digits without
    /// 0x are refused (vm.envAddress accepted them, measured 2026-12-12). SIGNER, MODEL_WRAP and NEW_WRAP, each written
    /// without 0x in turn, are refused before any write, naming the variable; written with 0x the copy runs.
    function test_Sepolia_SingleAddressWrittenWithout0x_IsRefusedNamingIt_TheSameWith0xIsAccepted() public {
        Case memory k = _sepolia();
        string[3] memory names = ["SIGNER", "MODEL_WRAP", "NEW_WRAP"];
        for (uint256 i; i < names.length; ++i) {
            Env memory e = _env(k);
            if (i == 0) e.signer = _hex(S);
            else if (i == 1) e.model = _hex(k.model);
            else e.newWrap = _hex(k.newWrap);
            string memory what = string.concat(names[i], " written as 40 hex digits without 0x");
            string memory reason = _refusedBeforeAnyWrite(e, what);
            _containsAny(reason, names[i], string.concat(what, ": the refusal names ", names[i]));
        }
        _acceptedControl(k);
    }

    // ── the cases ────────────────────────────────────────────────────────────────────────────────────

    function _sepolia() private returns (Case memory k) {
        selectSepolia();
        k.model = predecessor(SEPOLIA, "WRAP_SRC");
        k.policy = ZK_POLICY_SRC;
        k.manager = predecessor(SEPOLIA, "MANAGER_SRC");
        k.rangeMode = false;
        k.roots = SANCTIONS_ROOTS_SRC;
        k.newWrap = _newWrapper(k.model, k.manager, _firstThree(k));
        _deployConduits(k);
    }

    function _arbitrum() private returns (Case memory k) {
        selectArbitrum();
        k.model = predecessor(ARBITRUM_SEPOLIA, "WRAP_SGD");
        k.policy = ZK_POLICY_DST;
        k.manager = predecessor(ARBITRUM_SEPOLIA, "MANAGER_DST");
        k.rangeMode = true;
        k.roots = SANCTIONS_ROOTS_DST;
        k.newWrap = _newWrapper(k.model, k.manager, _firstThree(k));
        _deployConduits(k);
    }

    /// The successors of the model's conduits, deployed by S for `k.newWrap` as the redeploy would: on Sepolia an
    /// adapter and a return receiver over it, on Arbitrum Sepolia a composer stand-in whose wrapperSgd() names it.
    function _deployConduits(Case memory k) private {
        if (k.policy == ZK_POLICY_SRC) {
            address endpoint = IEndpointOf(SRC_ADAPTER_FX).endpoint();
            vm.startPrank(S);
            address adapter = address(new ComplianceOFTAdapter(k.newWrap, endpoint, S));
            address receiver = address(new ReturnReceiver(endpoint, adapter, k.newWrap));
            vm.stopPrank();
            k.olds = new address[](2);
            k.news = new address[](2);
            (k.olds[0], k.news[0]) = (SRC_ADAPTER_FX, adapter);
            (k.olds[1], k.news[1]) = (RETURN_RECEIVER, receiver);
        } else {
            k.olds = new address[](1);
            k.news = new address[](1);
            (k.olds[0], k.news[0]) = (COMPOSER_ARBITRUM_FX, _composerStandIn(k.newWrap));
        }
    }

    function _composerStandIn(address wrapperSgd_) private returns (address standIn) {
        vm.prank(S);
        standIn = address(new NewComposerStandIn(wrapperSgd_));
    }

    /// The same case with another NEW_WRAP, and conduit successors that name it.
    function _withNewWrap(Case memory k, address newWrap) private returns (Case memory c) {
        c.model = k.model;
        c.policy = k.policy;
        c.manager = k.manager;
        c.rangeMode = k.rangeMode;
        c.roots = k.roots;
        c.newWrap = newWrap;
        _deployConduits(c);
    }

    /// The accepted control beside a refusal: the case as the redeploy builds it runs, and the copy is complete.
    function _acceptedControl(Case memory k) private {
        _runOk(_env(k));
        _assertCopied(k);
    }

    /// The model's first three policies, checked against the trackers' literals.
    function _firstThree(Case memory k) private view returns (address[] memory three) {
        address[] memory model = AtelierPolicyManager(k.manager).getPolicies(k.model, TRANSFER);
        three = new address[](3);
        for (uint256 i; i < 3; ++i) {
            three[i] = model[i];
        }
        address[] memory expected = _expectedFour(k);
        for (uint256 i; i < 3; ++i) {
            assertEq(three[i], expected[i], "fixture: the model's first three policies");
        }
    }

    /// A new wrapper deployed by S as the redeploy's wrapper() would, attached to `manager`, carrying `policies` in
    /// that order on both selectors with the model's parameter names (the list part of gate()).
    function _newWrapper(address modelWrap, address manager, address[] memory policies) private returns (address) {
        return _newWrapperBy(S, modelWrap, manager, policies);
    }

    /// The same, deployed (and so owned) by `deployer`, which attaches it; S, the manager's owner, appends the policies.
    function _newWrapperBy(address deployer, address modelWrap, address manager, address[] memory policies)
        private
        returns (address w)
    {
        PolicyWrapperOZ4 model = PolicyWrapperOZ4(modelWrap);
        w = _deployWrapper(deployer, model.underlying(), model.name(), model.symbol(), model.decimals(), manager);
        _appendPolicies(w, modelWrap, manager, policies);
    }

    function _deployWrapper(
        address deployer,
        address underlying_,
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        address manager
    ) private returns (address w) {
        vm.startPrank(deployer);
        w = address(new PolicyWrapperOZ4(IERC20(underlying_), name_, symbol_, decimals_));
        PolicyWrapperOZ4(w).setPolicyManager(manager);
        vm.stopPrank();
    }

    function _appendPolicies(address w, address modelWrap, address manager, address[] memory policies) private {
        AtelierPolicyManager m = AtelierPolicyManager(manager);
        bytes4[2] memory selectors = [TRANSFER, TRANSFER_FROM];
        vm.startPrank(S);
        for (uint256 s; s < 2; ++s) {
            for (uint256 i; i < policies.length; ++i) {
                m.addPolicy(
                    w, selectors[s], policies[i], m.getPolicyParameterNames(modelWrap, selectors[s], policies[i])
                );
            }
        }
        vm.stopPrank();
    }

    /// On the fork only: S adds a second list to the model, so that a new wrapper holding the first has a prefix.
    function _giveTheModelASecondList(Case memory k) private {
        vm.prank(S);
        _policy(k).addList(k.model, SanctionsRootRegistry(k.roots), SECOND_LIST_ID, SECOND_MAX_ROOT_AGE, "FIX02");
        assertEq(_policy(k).listsOf(k.model).length, 2, "fixture: the model holds two lists");
    }

    function _env(Case memory k) private view returns (Env memory e) {
        e.signer = vm.toString(S);
        e.model = vm.toString(k.model);
        e.newWrap = vm.toString(k.newWrap);
        e.conduits = "";
        for (uint256 i; i < k.olds.length; ++i) {
            e.conduits =
                i == 0 ? _pair(k.olds[i], k.news[i]) : string.concat(e.conduits, ",", _pair(k.olds[i], k.news[i]));
        }
    }

    function _pair(address old, address mapped) private pure returns (string memory) {
        return string.concat(vm.toString(old), ":", vm.toString(mapped));
    }

    // ── running the script ───────────────────────────────────────────────────────────────────────────

    /// A fresh instance of the script, as each forge run makes one. Fails the test, naming the artifact, while the
    /// script does not exist. Forge then also reports that profile lz may not read out-lz: that is its fallback for an
    /// artifact it did not build. Once the script exists, vm.deployCode takes it from the build and needs no
    /// permission: foundry.toml does not change.
    function _script() private returns (address script) {
        try vm.deployCode(SCRIPT) returns (address deployed) {
            script = deployed;
        } catch (bytes memory err) {
            revert(
                string.concat(SCRIPT, " cannot be deployed, the script under test does not exist yet: ", _reason(err))
            );
        }
    }

    function _setEnv(Env memory e) private returns (string memory token) {
        token = string.concat(vm.toString(msg.sig), " on ", vm.toString(block.chainid));
        vm.setEnv(HOLDER, token);
        vm.setEnv("SIGNER", e.signer);
        vm.setEnv("MODEL_WRAP", e.model);
        vm.setEnv("NEW_WRAP", e.newWrap);
        vm.setEnv("CONDUITS", e.conduits);
    }

    function _run(Env memory e) private returns (bool ok, string memory reason) {
        address script = _script();
        string memory token = _setEnv(e);
        try ICopySanctionsWrapper(script).run() {
            ok = true;
        } catch (bytes memory err) {
            reason = _reason(err);
        }
        assertEq(vm.envString(HOLDER), token, SERIAL);
    }

    function _runOk(Env memory e) private {
        (bool ok, string memory reason) = _run(e);
        assertTrue(ok, string.concat("run() reverted: ", reason));
    }

    /// A rerun calls no contract (only reads, by staticcall) and creates none: in a broadcast, a call is a transaction.
    function _assertNoCallOnRerun(Env memory e, string memory chain) private {
        (bool ok, string memory reason, uint256 calls, string memory first) = _recordRun(e);
        assertTrue(ok, string.concat(chain, ": the rerun reverted: ", reason));
        assertEq(calls, 0, string.concat(chain, ": calls or creations made by the rerun", first));
    }

    /// The reason of a run that must be refused before any write: fails if run() returns, and fails if the run made a
    /// call or a creation before its revert (forge records the accesses of a reverted call too).
    function _refusedBeforeAnyWrite(Env memory e, string memory what) private returns (string memory reason) {
        bool ok;
        uint256 calls;
        string memory first;
        (ok, reason, calls, first) = _recordRun(e);
        assertFalse(ok, string.concat("run() accepted ", what));
        assertEq(calls, 0, string.concat("the refusal of ", what, " comes after a call or a creation", first));
    }

    /// One run of a fresh script, its state diff recorded: whether it returned, its revert reason, and the calls and
    /// creations it made outside the script, the cheatcode address and the console (the first one described).
    function _recordRun(Env memory e)
        private
        returns (bool ok, string memory reason, uint256 calls, string memory first)
    {
        address script = _script();
        string memory token = _setEnv(e);
        vm.startStateDiffRecording();
        try ICopySanctionsWrapper(script).run() {
            ok = true;
        } catch (bytes memory err) {
            reason = _reason(err);
        }
        VmSafe.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        assertEq(vm.envString(HOLDER), token, SERIAL);
        for (uint256 i; i < accesses.length; ++i) {
            VmSafe.AccountAccess memory a = accesses[i];
            if (a.account == script || a.account == address(vm) || a.account == CONSOLE) continue;
            bool writes = a.kind == VmSafe.AccountAccessKind.Call || a.kind == VmSafe.AccountAccessKind.CallCode
                || a.kind == VmSafe.AccountAccessKind.DelegateCall || a.kind == VmSafe.AccountAccessKind.Create
                || a.kind == VmSafe.AccountAccessKind.SelfDestruct;
            if (!writes) continue;
            if (calls == 0) {
                first =
                    string.concat(" (first: kind ", vm.toString(uint256(a.kind)), " to ", vm.toString(a.account), ")");
            }
            ++calls;
        }
    }

    /// The calls a first run makes, and the ones it never makes.
    function _expectFirstRunCalls(Case memory k) private {
        vm.expectCall(k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.setConfig.selector), 1);
        vm.expectCall(k.policy, abi.encodeCall(AtelierZkSanctionsWrapperPolicy.setConfig, (k.newWrap, k.rangeMode)), 1);
        vm.expectCall(k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.addList.selector), 1);
        vm.expectCall(k.policy, _addListCall(k, SAN01_LIST_ID, SAN01_MAX_ROOT_AGE, "SAN01"), 1);
        vm.expectCall(
            k.policy, abi.encodeWithSelector(AtelierZkSanctionsWrapperPolicy.setConduit.selector), uint64(k.olds.length)
        );
        for (uint256 i; i < k.olds.length; ++i) {
            vm.expectCall(
                k.policy, abi.encodeCall(AtelierZkSanctionsWrapperPolicy.setConduit, (k.newWrap, k.news[i], true)), 1
            );
        }
        vm.expectCall(k.manager, abi.encodeWithSelector(AtelierPolicyManager.removePolicy.selector), 0);
    }

    function _addListCall(Case memory k, bytes32 listId, uint32 maxRootAge, string memory label)
        private
        pure
        returns (bytes memory)
    {
        return abi.encodeCall(
            AtelierZkSanctionsWrapperPolicy.addList,
            (k.newWrap, SanctionsRootRegistry(k.roots), listId, maxRootAge, label)
        );
    }

    // ── what a completed copy looks like ─────────────────────────────────────────────────────────────

    function _assertCopied(Case memory k) private view {
        AtelierZkSanctionsWrapperPolicy p = _policy(k);

        // configOf: the model's, and the literal measured at the pinned block
        AtelierZkSanctionsWrapperPolicy.Config memory c = p.configOf(k.newWrap);
        assertTrue(c.enabled, "configOf: the new wrapper is enabled");
        assertEq(c.rangeMode, k.rangeMode, "configOf: the model's mode");
        assertSameConfig(abi.encode(c), abi.encode(p.configOf(k.model)), "configOf equals the model's");

        // listsOf: one list, SAN01, as on the model
        AtelierZkSanctionsWrapperPolicy.ListCfg[] memory lists = p.listsOf(k.newWrap);
        assertEq(lists.length, 1, "listsOf: one list");
        assertEq(address(lists[0].roots), k.roots, "listsOf: the root registry");
        assertEq(lists[0].listId, SAN01_LIST_ID, "listsOf: the list id");
        assertEq(lists[0].maxRootAge, SAN01_MAX_ROOT_AGE, "listsOf: the maximum root age");
        assertEq(lists[0].label, "SAN01", "listsOf: the label");
        _assertSameLists(k, 1);

        // conduits: each new address is a conduit of the new wrapper; the old one is not
        for (uint256 i; i < k.olds.length; ++i) {
            assertTrue(p.isConduit(k.newWrap, k.news[i]), string.concat("conduit mapped: ", vm.toString(k.news[i])));
            assertFalse(
                p.isConduit(k.newWrap, k.olds[i]),
                string.concat("old conduit not carried over: ", vm.toString(k.olds[i]))
            );
            assertTrue(p.isConduit(k.model, k.olds[i]), "the model keeps its conduit");
        }

        // the list holds 4 policies on both selectors: the model's first four, the sanctions policy last
        _assertFourPolicies(k, TRANSFER, "transfer");
        _assertFourPolicies(k, TRANSFER_FROM, "transferFrom");

        // the model is unchanged
        assertGe(p.listsOf(k.model).length, 1, "the model keeps its lists");
        assertEq(p.listsOf(k.model)[0].label, "SAN01", "the model's first list is still SAN01");
    }

    /// The new wrapper's list on `selector`: the model's first four (the trackers' literals), the model's own list
    /// unchanged, and the sanctions policy's parameter names keccak256 of "from", "to", "amount".
    function _assertFourPolicies(Case memory k, bytes4 selector, string memory sel) private view {
        AtelierPolicyManager m = AtelierPolicyManager(k.manager);
        address[] memory four = _expectedFour(k);
        address[] memory got = m.getPolicies(k.newWrap, selector);
        assertEq(got.length, 4, string.concat("the new list holds 4 policies, ", sel));
        for (uint256 i; i < 4; ++i) {
            assertEq(got[i], four[i], string.concat("new list position ", vm.toString(i), ", ", sel));
        }
        address[] memory model = m.getPolicies(k.model, selector);
        assertEq(model.length, 5, string.concat("the model keeps its five policies, ", sel));
        address[] memory modelFour = new address[](4);
        for (uint256 i; i < 4; ++i) {
            modelFour[i] = model[i];
        }
        assertSameList(got, modelFour, string.concat("the new list equals the model's first four, ", sel));
        bytes32[] memory names = m.getPolicyParameterNames(k.newWrap, selector, k.policy);
        bytes32[] memory expected = _paramNames();
        assertEq(names.length, 3, string.concat("the sanctions policy's parameter names, ", sel));
        for (uint256 i; i < 3; ++i) {
            assertEq(names[i], expected[i], string.concat("parameter name ", vm.toString(i), ", ", sel));
        }
    }

    /// listsOf(new) equals listsOf(model) as encoded bytes, with `n` lists.
    function _assertSameLists(Case memory k, uint256 n) private view {
        AtelierZkSanctionsWrapperPolicy p = _policy(k);
        assertEq(p.listsOf(k.newWrap).length, n, "listsOf: the model's number of lists");
        assertSameConfig(abi.encode(p.listsOf(k.newWrap)), abi.encode(p.listsOf(k.model)), "listsOf equals the model's");
    }

    function _expectedFour(Case memory k) private pure returns (address[] memory four) {
        four = new address[](4);
        if (k.policy == ZK_POLICY_SRC) {
            (four[0], four[1], four[2], four[3]) = (REQUIRED_SRC, BINDING_SRC, VALIDATOR_SRC, ZK_POLICY_SRC);
        } else {
            (four[0], four[1], four[2], four[3]) = (REQUIRED_DST, BINDING_DST, VALIDATOR_DST, ZK_POLICY_DST);
        }
    }

    function _paramNames() private pure returns (bytes32[] memory names) {
        names = new bytes32[](3);
        names[0] = keccak256("from");
        names[1] = keccak256("to");
        names[2] = keccak256("amount");
    }

    function _policy(Case memory k) private pure returns (AtelierZkSanctionsWrapperPolicy) {
        return AtelierZkSanctionsWrapperPolicy(k.policy);
    }

    // ── reasons ──────────────────────────────────────────────────────────────────────────────────────

    /// The text of a revert: Error(string) and forge's CheatcodeError(string) decoded, anything else as hex (a custom
    /// error's address arguments then appear in lower case).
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

    /// Passes when the reason, in lower case, holds one of the comma-separated words, in lower case.
    function _containsAny(string memory reason, string memory words, string memory what) private pure {
        string memory lower = vm.toLowercase(reason);
        string[] memory list = vm.split(words, ",");
        for (uint256 i; i < list.length; ++i) {
            if (vm.contains(lower, vm.toLowercase(list[i]))) return;
        }
        revert(string.concat(what, ": expected one of \"", words, "\" in \"", reason, "\""));
    }

    /// Passes when the reason holds the address's 40 hex digits, in any case (a string or a custom error's argument).
    function _containsAddress(string memory reason, address a, string memory what) private pure {
        assertTrue(
            vm.contains(vm.toLowercase(reason), _hex(a)),
            string.concat(what, ": expected ", vm.toString(a), " in \"", reason, "\"")
        );
    }

    /// The address's 40 hex digits in lower case, without 0x.
    function _hex(address a) private pure returns (string memory) {
        return vm.replace(vm.toLowercase(vm.toString(a)), "0x", "");
    }

    /// Whether `a` answers one of the three conduit getters with `wrap`.
    function _namesThroughAGetter(address a, address wrap) private view returns (bool) {
        bytes4[3] memory getters = [
            IConduitGetters.policyWrapper.selector,
            IConduitGetters.wrapper.selector,
            IConduitGetters.wrapperSgd.selector
        ];
        for (uint256 i; i < 3; ++i) {
            (bool ok, bytes memory data) = a.staticcall(abi.encodeWithSelector(getters[i]));
            if (ok && data.length == 32 && abi.decode(data, (address)) == wrap) return true;
        }
        return false;
    }
}
