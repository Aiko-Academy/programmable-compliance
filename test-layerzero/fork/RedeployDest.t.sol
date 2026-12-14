// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBase} from "./ForkBase.sol";
import {PolicyWrapperOZ4} from "../PolicyWrapperOZ4.sol";
import {AtelierPolicyManager, AtelierRequiredChecksPolicy, AtelierEnvelopeBindingPolicy} from "../AtelierPolicies.sol";
import {ComplianceOFTAdapter} from "../ComplianceOFTAdapter.sol";
import {ArrivalComposerFX} from "../ArrivalComposerFX.sol";

/// The six functions of test-layerzero/RedeployDest.s.sol (contract RedeployDest, built on test-layerzero/RedeployBase.sol)
/// as test-layerzero/run-step.mjs calls them: `forge script test-layerzero/RedeployDest.s.sol:RedeployDest --sig
/// '<function>()' --sender <S>`, every value in the environment.
interface IRedeployDest {
    function wrapper() external;
    function gate() external;
    function admit() external;
    function adapter() external;
    function composer() external;
    function reserve() external;
}

/// PoseDurcie.composeur(): the 2026-10-18 path, every value from the environment through envOr (negative control).
interface IPoseDurcieComposer {
    function composeur() external;
}

interface IEndpointDelegatesDest {
    function delegates(address oapp) external view returns (address);
}

interface IOpenMintToken {
    function mint(address to, uint256 amount) external;
    function balanceOf(address account) external view returns (uint256);
}

/// A policy the model never lists: installs and uninstalls without a word.
contract ForeignPolicy {
    function onInstall(bytes4) external {}
    function onUninstall(bytes4) external {}
}

/// Answers owner() and underlying() as a wrapper of S would, and decimals() so that an adapter can be built over it;
/// nothing else is right: no policyManager(), no list on any manager.
contract WrapperImpostor {
    address public immutable owner;
    address public immutable underlying;
    uint8 public constant decimals = 18;

    constructor(address owner_, address underlying_) {
        owner = owner_;
        underlying = underlying_;
    }
}

/// Answers underlyingToken() as an adapter of that token would, and nothing else: no policyWrapper(), no owner(), no
/// manager behind it (R2b-6b).
contract UnderlyingTokenOnly {
    address public immutable underlyingToken;

    constructor(address token) {
        underlyingToken = token;
    }
}

/// @notice Red tests of R2b-6, the destination redeploy (plan section 3 "R2b-6", section 4, section 5 second point),
///         on a fork of Arbitrum Sepolia at the block pinned in ForkBase. Each expected value is a literal read on
///         2026-12-12 at that block or copied from the trackers (the same literals as PredecessorFacts.t.sol), or the
///         model's own getter where the plan says "copied from the model".
///
///         What these tests ask of the script (they drive it as run-step will):
///         - RedeployDest.s.sol holds contract RedeployDest with wrapper(), gate(), admit(), adapter(), composer() and
///           reserve(), each taking every value from the environment and the chain, never envOr;
///         - SIGNER is the signer's address; each function requires block.chainid 421614 and SIGNER equal to the
///           on-chain owner it writes for, and broadcasts as SIGNER (vm.startBroadcast(SIGNER)): in a test the
///           default sender is not S, and forge refuses a broadcast under a prank;
///         - the variables, per function (run-step hands them, from the pin, the successors already recorded and the
///           discovery):
///             wrapper():  MODEL_WRAP, POSE_NAME
///             gate():     MODEL_WRAP, NEW_WRAP, COUNT
///             adapter():  MODEL_ADAPTER, NEW_WRAP, POSE_NAME
///             composer(): MODEL_COMPOSER, MODEL_RECV, NEW_ADAPTER, NEW_WRAP_EUR, NEW_WRAP_SGD, NEW_RETURN_RECEIVER, POSE_NAME
///             admit():    ADAPTER, COMPOSER
///             reserve():  MODEL_ADAPTER, NEW_ADAPTER
///         - a wrong signer, a wrong chain and a missing variable are refused before the broadcast sends anything;
///           wrapper(), adapter() and composer() send exactly one CREATE and nothing else; gate(), admit() and
///           reserve() create nothing, set only what differs, and send nothing on a replay; no removePolicy, ever.
///         - lead's ruling (2026-12-12, round 3): gate() refuses a new list longer than COUNT, so a replay of
///           dest-gate-sgd after the sanctions copy refuses with no write (fail closed);
///         - R2b-6 round 2 (lead, 2026-12-12):
///             composer() ties NEW_WRAP_SGD and NEW_WRAP_EUR to the model before baking them into the immutable
///             composer: each one's owner() is SIGNER, its policyManager() is the model's manager (the manager of the
///             model's wrapperEur()), and on both selectors its list on that manager is non-empty, a prefix of the model
///             wrapper's list (the model composer's wrapperSgd() or wrapperEur()), with the same parameter names; a
///             refusal names the variable and comes before any write;
///             gate() configures and appends first and plugs NEW_WRAP into the manager last, so a run stopped before
///             the plug leaves a wrapper whose transfers revert (PolicyManagerNotSet): fail closed;
///             COUNT must equal the model's longest prefix of policies gate() recognises (3 for both models): COUNT 1
///             or 2 is refused, naming COUNT, before any write.
///         - R2b-6b (2026-12-12), the guards the reviews of R2b-6 and R2b-7 found no test for, pinned (green on the
///           reviewed scripts, each killed by a mutant that disables its line): composer() refuses NEW_WRAP_SGD equal
///           to the model's wrapperSgd() and NEW_RETURN_RECEIVER equal to the model's returnReceiver(); gate() refuses
///           a NEW_WRAP another account owns and one over another underlying; adapter() refuses a model adapter on a
///           manager SIGNER does not own. And one new behaviour: reserve() anchors MODEL_ADAPTER as adapter() does,
///           SIGNER owning the manager of the model adapter's wrapper; a model adapter on another manager, over a
///           wrapper plugged into none, or a contract answering underlyingToken() alone is refused, the reason naming
///           MODEL_ADAPTER (the model adapter itself need not be SIGNER's: the live one is the test Safe's).
///
///         A broadcast's transactions are counted as forge would send them: the CALLs and CREATEs whose caller is S in
///         the state diff of the run (reads and the constructors' own calls are not S's transactions).
///
///         The tests share the process environment (vm.setEnv): forge runs test functions in parallel, so run them
///         on one thread. A test that sees the environment change under it fails and says so.
///
///         Run: FOUNDRY_PROFILE=lz PC_RPC_11155111=<archive RPC> PC_RPC_421614=<archive RPC>
///              forge test --match-path 'test-layerzero/fork/RedeployDest.t.sol' --threads 1
contract RedeployDestTest is ForkBase {
    string internal constant SCRIPT = "RedeployDest.s.sol:RedeployDest";
    string internal constant POSE_DURCIE = "PoseDurcie.s.sol:PoseDurcie";
    string internal constant LEASE = "REDEPLOY_DEST_TEST_LEASE";

    // S: the previous deployer (deployments/560048.json "owner"), and the test Safe holding the old adapters.
    address internal constant PREVIOUS_DEPLOYER = 0x0012b89181499aA91ddc868828bf6025977A08f0;
    address internal constant TEST_SAFE = 0x1C3467fa81202766C949433b1131f2f3eA41B8B7;
    // LayerZero EndpointV2, same address on both chains (trackers, "lzEndpointV2"); Ethereum Sepolia's endpoint id.
    address internal constant ENDPOINT = 0x6EDCE65403992e310A62460808c4b910D972f10f;
    uint32 internal constant SEPOLIA_EID = 40161;

    // Arbitrum Sepolia, the predecessors and the reused contracts (trackers' destination.contracts).
    address internal constant WRAP_SGD = 0xd8b0f8795141a0B2736BeF452726A39d55638f40;
    address internal constant WRAP_EUR = 0x85711D76479fcB145Fa98de4322CA361b129BAe0;
    address internal constant RECV_ADAPTER_EUR = 0xbC2060BE78E637E16cD09a856dF2eE2534A59a80;
    address internal constant COMPOSER_ARBITRUM_FX = 0x36145Dd3E3b8f5dFa4b4044B1d80Ee5c5b9f356a;
    address internal constant VLEI_POLICY_DST = 0x4172b03746B6C480278AD0394B2a9790181C8b78;
    address internal constant MANAGER_DST = 0x21AD6DC26A2F727A7b329cEB1279Ffe64e2AC269;
    address internal constant ZK_POLICY_DST = 0xF06E68B2ba0596b6b5aceaf14A73e2df46D51057;
    address internal constant EURX_ARBITRUM = 0x939731bADd5c55070f563CD0a5293e835586C91F;
    address internal constant SGDX_ARBITRUM = 0x48660bD73791264D1cED1b3451e313a85d58c15b;
    address internal constant REQUIRED_DST = 0x125EbDCF73B39a8fb28DC49024d34083FC9eC9f3;
    address internal constant BINDING_DST = 0x481f3a553F5481553A6a8dA1D5708A4c91f9aD78;
    address internal constant VALIDATOR_DST = 0x73f7587bed5c0988dBA9513e61CACa2016edD98e;

    // The model composer's values, read on 2026-12-12 at Arbitrum Sepolia block 337075136.
    address internal constant MODEL_ROUTER = 0x101F443B4d1b059569D643917553c771E1b9663E;
    address internal constant MODEL_USD = 0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0;
    address internal constant MODEL_RETURN_RECEIVER = 0xf17029e6129C3dAc1DE2663f3e8761ef45FE6Cc4;
    // The EURX reserve RECV_ADAPTER_EUR held at that block: 1,000 EURX.
    uint256 internal constant MODEL_RESERVE = 1_000 ether;

    // Ethereum Sepolia, for the wrong-chain tests (trackers' source.contracts).
    address internal constant WRAP_SRC = 0x738DE4A03a18891e07Ff001323cA4d150d4B2C84;
    address internal constant SRC_ADAPTER_FX = 0x6ad8F75cfef4BA21499106acE487c3273902eD91;
    address internal constant EURX_SEPOLIA = 0x9731D7b334612e71cf79D3bD37b5e94499cBa818;

    bytes4 internal constant TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 internal constant TRANSFER_FROM = 0x23b872dd; // transferFrom(address,address,uint256)
    bytes4 internal constant REMOVE_POLICY = 0x1dea3a26; // removePolicy(address,bytes4,address)
    bytes4 internal constant ADD_POLICY = 0x324616cd; // addPolicy(address,bytes4,address,bytes32[])
    bytes4 internal constant ADD_POLICY_AT = 0xce5b24ba; // addPolicyAt(address,bytes4,address,bytes32[],uint256)
    bytes4 internal constant SET_COMPOSER = 0xe77b36b7; // setComposer(address,bool)
    bytes4 internal constant SET_POLICY_MANAGER = 0xadde41e1; // setPolicyManager(address)
    bytes32 internal constant POLICY_ADDED = keccak256("PolicyAdded(address,bytes4,address,uint256)");
    bytes32 internal constant COMPOSER_SET = keccak256("ComposerSet(address,bool)");

    // The getters the composer's constructor fills, in the order the differences are listed.
    string internal constant MAPPED = "adapter wrapperEur wrapperSgd returnReceiver";

    /// What a run of one script function sent, as forge would broadcast it.
    struct Run {
        bool ok;
        string reason;
        uint256 creates; // CREATEs whose caller is S
        uint256 calls; // CALLs whose caller is S
        address created; // the last contract S created
        uint256 appends; // addPolicy or addPolicyAt among S's calls
        uint256 removes; // removePolicy calls on the reused manager, whoever the caller
        uint256 logs; // events emitted
        uint256 policyAdded; // PolicyAdded events
        uint256 composerSet; // ComposerSet events
        address[16] targets; // the targets of S's calls, in order
        bytes4[16] selectors; // and their selectors
    }

    /// A new destination generation, built in the test (the setup of the steps that read successors).
    struct Gen {
        address wrapSgd;
        address wrapEur;
        address adapter;
        address composer;
        address returnReceiver;
    }

    uint256 private leaseCount;
    string private lease;

    function setUp() public override {
        super.setUp();
        assertEq(SET_COMPOSER, bytes4(keccak256("setComposer(address,bool)")), "selector of setComposer");
        assertEq(SET_POLICY_MANAGER, bytes4(keccak256("setPolicyManager(address)")), "selector of setPolicyManager");
        assertEq(REMOVE_POLICY, bytes4(keccak256("removePolicy(address,bytes4,address)")), "selector of removePolicy");
        assertEq(ADD_POLICY, bytes4(keccak256("addPolicy(address,bytes4,address,bytes32[])")), "selector of addPolicy");
        assertEq(
            ADD_POLICY_AT, bytes4(keccak256("addPolicyAt(address,bytes4,address,bytes32[],uint256)")), "selector of addPolicyAt"
        );
        assertEq(S, PREVIOUS_DEPLOYER, "S, read as the source manager's owner()");
    }

    // ═══ wrapper() ═══════════════════════════════════════════════════════════════════════════════════

    function test_Wrapper_Sgd_OneCreateBySAtItsNonce_CopiesTheModel() public {
        selectArbitrum();
        address script = _script();
        uint64 nonce = vm.getNonce(S);
        _envWrapper(S, WRAP_SGD, "WRAP_SGD");
        Run memory r = _run(script, IRedeployDest.wrapper.selector);
        _succeeded(r, "wrapper(), wSGDX");
        _oneCreateOnly(r, "wrapper(), wSGDX");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the wrapper is S's CREATE at S's nonce");
        _isTheModelsCopy(r.created, WRAP_SGD, SGDX_ARBITRUM, "Policy Wrapper wSGDX", "wSGDX");
        assertEq(PolicyWrapperOZ4(r.created).policyManager(), address(0), "no manager yet (gate() sets it)");
    }

    function test_Wrapper_Eur_OneCreateBySAtItsNonce_CopiesTheModel() public {
        selectArbitrum();
        address script = _script();
        uint64 nonce = vm.getNonce(S);
        _envWrapper(S, WRAP_EUR, "WRAP_EUR");
        Run memory r = _run(script, IRedeployDest.wrapper.selector);
        _succeeded(r, "wrapper(), reception wEURX");
        _oneCreateOnly(r, "wrapper(), reception wEURX");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the wrapper is S's CREATE at S's nonce");
        _isTheModelsCopy(r.created, WRAP_EUR, EURX_ARBITRUM, "Policy Wrapper wEURX", "wEURX");
        assertEq(PolicyWrapperOZ4(r.created).policyManager(), address(0), "no manager yet (gate() sets it)");
    }

    function test_Wrapper_WrongSigner_RefusedBeforeAnyWrite() public {
        selectArbitrum();
        address script = _script();
        _envWrapper(makeAddr("not the owner"), WRAP_SGD, "WRAP_SGD");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.wrapper.selector), "wrapper() with a SIGNER that owns nothing");
    }

    function test_Wrapper_MissingOrAbsurdVariable_RefusedBeforeAnyWrite() public {
        selectArbitrum();
        address script = _script();
        _envWrapper(S, WRAP_SGD, "WRAP_SGD");
        vm.setEnv("MODEL_WRAP", "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.wrapper.selector), "wrapper() with MODEL_WRAP empty");
        _envWrapper(S, WRAP_SGD, "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.wrapper.selector), "wrapper() with POSE_NAME empty");
        _envWrapper(S, makeAddr("no contract here"), "WRAP_SGD");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.wrapper.selector), "wrapper() with a MODEL_WRAP without code");
    }

    function test_Wrapper_OnSepolia_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        _envWrapper(S, WRAP_SRC, "WRAP_SGD");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.wrapper.selector), "RedeployDest.wrapper() on chain 11155111");
    }

    // ═══ gate() ══════════════════════════════════════════════════════════════════════════════════════

    function test_Gate_Sgd_CopiesTheModelsFirstThreePolicies() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        bytes32 old = _oldGeneration();
        _envGate(S, WRAP_SGD, w, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _succeeded(r, "gate(), wSGDX, COUNT 3");
        assertEq(r.creates, 0, "gate() creates nothing");
        assertEq(r.removes, 0, "gate() calls no removePolicy on the reused manager");
        assertEq(r.policyAdded, 6, "gate() appends three policies for each of the two selectors");
        _onlyGateTargets(r, w);
        assertEq(PolicyWrapperOZ4(w).policyManager(), MANAGER_DST, "the new wSGDX's manager is the reused manager");
        _listIs(w, _three(), "new wSGDX");
        _listIsTheModelsFirst(w, WRAP_SGD, 3, "new wSGDX");
        _configIsTheModels(w, WRAP_SGD, true, "new wSGDX");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
    }

    function test_Gate_Eur_CopiesTheModelsWholeList() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_EUR);
        bytes32 old = _oldGeneration();
        _envGate(S, WRAP_EUR, w, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _succeeded(r, "gate(), reception wEURX, COUNT 3");
        assertEq(r.creates, 0, "gate() creates nothing");
        assertEq(r.removes, 0, "gate() calls no removePolicy on the reused manager");
        assertEq(r.policyAdded, 6, "gate() appends three policies for each of the two selectors");
        _onlyGateTargets(r, w);
        assertEq(PolicyWrapperOZ4(w).policyManager(), MANAGER_DST, "the new wEURX's manager is the reused manager");
        _listIs(w, _three(), "new reception wEURX");
        _listIsTheModelsFirst(w, WRAP_EUR, 3, "new reception wEURX");
        _sameList(_policies(w, TRANSFER), _policies(WRAP_EUR, TRANSFER), "new reception wEURX: the model's whole list");
        _configIsTheModels(w, WRAP_EUR, false, "new reception wEURX");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
    }

    function test_Gate_Replay_MakesNoCall() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        _envGate(S, WRAP_SGD, w, 3);
        _succeeded(_run(script, IRedeployDest.gate.selector), "first gate()");
        _envGate(S, WRAP_SGD, w, 3);
        Run memory again = _run(script, IRedeployDest.gate.selector);
        _succeeded(again, "second gate()");
        _sendsNothing(again, "second gate()");
        _listIs(w, _three(), "new wSGDX after a replay");
    }

    /// A broadcast stopped after its first transaction (plan F10): the rerun completes the list, and doubles nothing.
    function test_Gate_InterruptedRun_IsCompletedWithoutDuplicates() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        bytes32[] memory none;
        vm.startPrank(S);
        PolicyWrapperOZ4(w).setPolicyManager(MANAGER_DST);
        AtelierPolicyManager(MANAGER_DST).addPolicy(w, TRANSFER, REQUIRED_DST, none);
        vm.stopPrank();
        _envGate(S, WRAP_SGD, w, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _succeeded(r, "gate() after an interrupted run");
        assertEq(r.removes, 0, "no removePolicy");
        assertEq(r.policyAdded, 5, "gate() appends only the five missing entries");
        _listIs(w, _three(), "new wSGDX completed");
        _configIsTheModels(w, WRAP_SGD, true, "new wSGDX completed");
    }

    function test_Gate_ForeignPolicyAtTheHead_RefusedAndAppendsNothing() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        address foreign = address(new ForeignPolicy());
        _seedList(w, TRANSFER, foreign);
        _envGate(S, WRAP_SGD, w, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _refusedAppendingNothing(r, "gate() over a list headed by a foreign policy");
        assertEq(_policies(w, TRANSFER).length, 1, "the transfer list keeps its one entry");
        assertEq(_policies(w, TRANSFER)[0], foreign, "the transfer list is untouched");
        assertEq(_policies(w, TRANSFER_FROM).length, 0, "the transferFrom list stays empty");
    }

    function test_Gate_ModelPolicyOutOfOrder_RefusedAndAppendsNothing() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        _seedList(w, TRANSFER_FROM, BINDING_DST);
        _envGate(S, WRAP_SGD, w, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _refusedAppendingNothing(r, "gate() over a list headed by the model's second policy");
        assertEq(_policies(w, TRANSFER_FROM).length, 1, "the transferFrom list keeps its one entry");
        assertEq(_policies(w, TRANSFER).length, 0, "the transfer list stays empty");
    }

    function test_Gate_ForeignPolicyAfterAPrefix_RefusedAndAppendsNothing() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        address foreign = address(new ForeignPolicy());
        _seedList(w, TRANSFER, REQUIRED_DST);
        bytes32[] memory none;
        vm.prank(S);
        AtelierPolicyManager(MANAGER_DST).addPolicy(w, TRANSFER, foreign, none);
        _envGate(S, WRAP_SGD, w, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _refusedAppendingNothing(r, "gate() over [required, foreign]");
        assertEq(_policies(w, TRANSFER).length, 2, "the transfer list keeps its two entries");
        assertEq(_policies(w, TRANSFER_FROM).length, 0, "the transferFrom list stays empty");
    }

    /// The model given as the new wrapper: its list of five is no prefix of its first three. Nothing of the old
    /// generation is written.
    function test_Gate_TheModelAsTheNewWrapper_RefusedAndUntouched() public {
        selectArbitrum();
        address script = _script();
        bytes32 old = _oldGeneration();
        _envGate(S, WRAP_SGD, WRAP_SGD, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _refusedAppendingNothing(r, "gate() with NEW_WRAP equal to MODEL_WRAP");
        assertEq(r.calls, 0, "no transaction towards the old generation");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
    }

    /// The fourth policy of wSGDX is the sanctions policy, whose configuration gate() does not copy (R2b-8 does); six
    /// is beyond the model's five.
    function test_Gate_CountBeyondTheRecognisedPolicies_Refused() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        _envGate(S, WRAP_SGD, w, 4);
        _refusedAppendingNothing(_run(script, IRedeployDest.gate.selector), "gate() with COUNT 4 (the sanctions policy)");
        _envGate(S, WRAP_SGD, w, 6);
        _refusedAppendingNothing(_run(script, IRedeployDest.gate.selector), "gate() with COUNT 6 (the model has five)");
        assertEq(_policies(w, TRANSFER).length, 0, "nothing appended for transfer");
        assertEq(_policies(w, TRANSFER_FROM).length, 0, "nothing appended for transferFrom");
    }

    /// Lead's ruling (round 2, Q5): COUNT must equal the model's longest prefix of policies gate() recognises, three for
    /// both models (required checks, binding, validator; wSGDX's fourth is the sanctions policy). A lower COUNT would
    /// silently leave the validator, or the binding, out of the new wrapper. COUNT 1 and 2 are refused before any write,
    /// the reason naming COUNT; COUNT 3 is then accepted on the same wrapper.
    function test_Gate_CountBelowTheRecognisedPrefix_RefusedNamingCount_ThenThreeAccepted() public {
        selectArbitrum();
        address script = _script();
        address[2] memory models = [WRAP_SGD, WRAP_EUR];
        string[2] memory labels = ["wSGDX", "reception wEURX"];
        for (uint256 k; k < 2; ++k) {
            address w = _newWrapper(models[k]);
            for (uint256 count = 1; count < 3; ++count) {
                string memory what = string.concat("gate(), ", labels[k], ", COUNT ", vm.toString(count));
                _envGate(S, models[k], w, count);
                Run memory r = _run(script, IRedeployDest.gate.selector);
                _refusedBeforeAnyWrite(r, what);
                _contains(r.reason, "COUNT", string.concat(what, ": the refusal names COUNT"));
                assertEq(PolicyWrapperOZ4(w).policyManager(), address(0), string.concat(what, ": NEW_WRAP not plugged in"));
                assertEq(_policies(w, TRANSFER).length, 0, string.concat(what, ": nothing appended for transfer"));
                assertEq(_policies(w, TRANSFER_FROM).length, 0, string.concat(what, ": nothing appended for transferFrom"));
            }
            _envGate(S, models[k], w, 3);
            _succeeded(_run(script, IRedeployDest.gate.selector), string.concat("gate(), ", labels[k], ", COUNT 3"));
            _listIs(w, _three(), string.concat(labels[k], " after COUNT 3"));
        }
    }

    /// Lead's ruling (round 2, Q4): gate() configures and appends first and plugs NEW_WRAP into the manager last
    /// (addPolicy needs no attachment), so a broadcast stopped midway leaves a wrapper with no manager, whose transfers
    /// revert: a half-done gate stays fail closed. Observed in the order of S's transactions in the run's state diff,
    /// the order forge broadcasts them in: exactly one setPolicyManager, towards NEW_WRAP, and it is S's last
    /// transaction; the two configurations and the six appends all come before it.
    function test_Gate_PlugsTheWrapperIntoTheManagerLast() public {
        selectArbitrum();
        address script = _script();
        address[2] memory models = [WRAP_SGD, WRAP_EUR];
        string[2] memory labels = ["gate(), wSGDX", "gate(), reception wEURX"];
        for (uint256 k; k < 2; ++k) {
            address w = _newWrapper(models[k]);
            _envGate(S, models[k], w, 3);
            Run memory r = _run(script, IRedeployDest.gate.selector);
            _succeeded(r, labels[k]);
            assertGt(r.calls, 0, string.concat(labels[k], ": a first run sends transactions"));
            assertLe(r.calls, 16, string.concat(labels[k], ": every transaction recorded in order"));
            assertEq(r.appends, 6, string.concat(labels[k], ": six appends"));
            uint256 plugs;
            uint256 plugAt;
            uint256 lastOther;
            for (uint256 i; i < r.calls; ++i) {
                if (r.selectors[i] == SET_POLICY_MANAGER) {
                    ++plugs;
                    plugAt = i;
                    assertEq(r.targets[i], w, string.concat(labels[k], ": setPolicyManager is sent to NEW_WRAP"));
                } else {
                    lastOther = i;
                }
            }
            assertEq(plugs, 1, string.concat(labels[k], ": one setPolicyManager"));
            assertGt(
                plugAt,
                lastOther,
                string.concat(labels[k], ": setPolicyManager comes after every configuration and append")
            );
            assertEq(plugAt, r.calls - 1, string.concat(labels[k], ": setPolicyManager is S's last transaction"));
            assertEq(PolicyWrapperOZ4(w).policyManager(), MANAGER_DST, string.concat(labels[k], ": plugged in at the end"));
            _listIs(w, _three(), labels[k]);
        }
    }

    /// Control beside the ruling above (holds whatever the order): the state a run stopped just before the plug
    /// leaves (both configurations copied, both lists the model's first three, no manager) is fail closed, the new
    /// wrapper's transfer reverting with PolicyManagerNotSet; a rerun completes it with one transaction, the plug,
    /// and appends nothing.
    function test_Gate_RunStoppedBeforeThePlug_IsFailClosed_AndARerunOnlyPlugsIn() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        _copyTheModelsConfig(w, WRAP_SGD);
        _appendTheModels(w, WRAP_SGD, TRANSFER, 3);
        _appendTheModels(w, WRAP_SGD, TRANSFER_FROM, 3);
        assertEq(PolicyWrapperOZ4(w).policyManager(), address(0), "precondition: no manager yet");
        vm.expectRevert(PolicyWrapperOZ4.PolicyManagerNotSet.selector);
        PolicyWrapperOZ4(w).transfer(makeAddr("anyone"), 0);

        _envGate(S, WRAP_SGD, w, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _succeeded(r, "gate() after a run stopped before the plug");
        assertEq(r.creates, 0, "no CREATE");
        assertEq(r.calls, 1, "one transaction");
        assertEq(r.targets[0], w, "towards NEW_WRAP");
        assertEq(r.selectors[0], SET_POLICY_MANAGER, "setPolicyManager");
        assertEq(r.policyAdded, 0, "nothing appended");
        assertEq(PolicyWrapperOZ4(w).policyManager(), MANAGER_DST, "plugged into the reused manager");
        _listIs(w, _three(), "new wSGDX completed by the plug");
        _configIsTheModels(w, WRAP_SGD, true, "new wSGDX completed by the plug");
        _envGate(S, WRAP_SGD, w, 3);
        _sendsNothing(_run(script, IRedeployDest.gate.selector), "gate() once plugged in");
    }

    /// The parameter-names half of the prefix rule: [required checks, binding appended without its three names] holds
    /// the model's policies in the model's order, but the binding would read no parameter. Refused before any write,
    /// nothing appended, the entry left as it is.
    function test_Gate_PrefixWithTheBindingsNamesMissing_RefusedAndAppendsNothing() public {
        selectArbitrum();
        address script = _script();
        assertEq(_names(WRAP_SGD, TRANSFER, BINDING_DST).length, 3, "precondition: the model's binding reads three parameters");
        address w = _newWrapper(WRAP_SGD);
        bytes32[] memory required = _names(WRAP_SGD, TRANSFER, REQUIRED_DST);
        bytes32[] memory none;
        vm.startPrank(S);
        PolicyWrapperOZ4(w).setPolicyManager(MANAGER_DST);
        AtelierPolicyManager(MANAGER_DST).addPolicy(w, TRANSFER, REQUIRED_DST, required);
        AtelierPolicyManager(MANAGER_DST).addPolicy(w, TRANSFER, BINDING_DST, none);
        vm.stopPrank();
        _envGate(S, WRAP_SGD, w, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _refusedAppendingNothing(r, "gate() over [required, binding without its names]");
        assertEq(r.calls, 0, "refused before any transaction");
        assertEq(_policies(w, TRANSFER).length, 2, "the transfer list keeps its two entries");
        assertEq(_names(w, TRANSFER, BINDING_DST).length, 0, "the binding's entry is left as it is");
        assertEq(_policies(w, TRANSFER_FROM).length, 0, "the transferFrom list stays empty");
    }

    /// Lead's ruling (round 1, round 3): a new list longer than COUNT is refused with no write. [the model's three,
    /// ZK_POLICY_DST] is what a replay of dest-gate-sgd meets after dest-sanctions (runbook step 21): the model's first
    /// four, a prefix of the model's list, yet longer than COUNT 3. Seeded twice: as that step leaves it (every
    /// configuration copied), then with no configuration copied, where a gate() that let the length through would send
    /// the configuration before any later check refused.
    function test_Gate_ListLongerThanCount_RefusedWithNoWrite() public {
        selectArbitrum();
        address script = _script();
        assertEq(_policies(WRAP_SGD, TRANSFER)[3], ZK_POLICY_DST, "precondition: the model's fourth policy is ZK_POLICY_DST");
        string[2] memory labels =
            ["gate() over the model's first four, configured", "gate() over the model's first four, not configured"];
        for (uint256 k; k < 2; ++k) {
            address w = _newWrapper(WRAP_SGD);
            if (k == 0) _copyTheModelsConfig(w, WRAP_SGD);
            _appendTheModels(w, WRAP_SGD, TRANSFER, 4);
            _appendTheModels(w, WRAP_SGD, TRANSFER_FROM, 4);
            vm.prank(S);
            PolicyWrapperOZ4(w).setPolicyManager(MANAGER_DST);
            _envGate(S, WRAP_SGD, w, 3);
            Run memory r = _run(script, IRedeployDest.gate.selector);
            _refusedBeforeAnyWrite(r, labels[k]);
            assertEq(r.removes, 0, string.concat(labels[k], ": no removePolicy"));
            assertEq(_policies(w, TRANSFER).length, 4, string.concat(labels[k], ": the transfer list keeps its four"));
            assertEq(_policies(w, TRANSFER_FROM).length, 4, string.concat(labels[k], ": the transferFrom list keeps its four"));
        }
    }

    function test_Gate_DisabledModelBinding_Refused() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        vm.prank(S);
        AtelierEnvelopeBindingPolicy(BINDING_DST).clearBinding(WRAP_SGD);
        _envGate(S, WRAP_SGD, w, 3);
        _refusedAppendingNothing(_run(script, IRedeployDest.gate.selector), "gate() from a model whose binding is disabled");
        assertEq(_policies(w, TRANSFER).length, 0, "nothing appended for transfer");
    }

    /// A new wrapper already plugged into another manager: policies added to the reused manager would never run.
    function test_Gate_NewWrapperOnAnotherManager_Refused() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        address other = address(new AtelierPolicyManager(S, true));
        vm.prank(S);
        PolicyWrapperOZ4(w).setPolicyManager(other);
        _envGate(S, WRAP_SGD, w, 3);
        _refusedAppendingNothing(_run(script, IRedeployDest.gate.selector), "gate() on a wrapper plugged into another manager");
        assertEq(PolicyWrapperOZ4(w).policyManager(), other, "the wrapper's manager is untouched");
    }

    function test_Gate_WrongSigner_RefusedBeforeAnyWrite() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        _envGate(makeAddr("not the owner"), WRAP_SGD, w, 3);
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.gate.selector), "gate() with a SIGNER that owns nothing");
    }

    function test_Gate_MissingCount_RefusedBeforeAnyWrite() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_SGD);
        _envGate(S, WRAP_SGD, w, 3);
        vm.setEnv("COUNT", "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.gate.selector), "gate() with COUNT empty");
    }

    function test_Gate_OnSepolia_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        address w = _newWrapper(WRAP_SRC);
        _envGate(S, WRAP_SRC, w, 3);
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.gate.selector), "RedeployDest.gate() on chain 11155111");
    }

    // ── R2b-6b: gate()'s preconditions on NEW_WRAP, pinned (green on the reviewed script) ─────────────────────

    /// R2b-6b, pinned: gate() requires SIGNER to own NEW_WRAP (RedeployBase.gate(), the owner check on NEW_WRAP); the
    /// wrong-signer test stops earlier, at the manager. A wrapper with the model's values that another account deployed,
    /// every other input right (S, the model wSGDX, COUNT 3): first never plugged in, then plugged by its owner into the
    /// model's manager. Each refused before any write (no configuration, no append), the reason naming NEW_WRAP and its
    /// owner. Without the check the first run would configure and append for a wrapper S cannot plug in, and the second
    /// would finish the gating of a wrapper another account controls. Control: S's copy is gated.
    function test_Gate_NewWrapAnotherAccountOwns_RefusedNamingNewWrap() public {
        selectArbitrum();
        address script = _script();
        address other = makeAddr("another deployer");
        address unplugged = _newWrapperBy(other, WRAP_SGD);
        address plugged = _newWrapperBy(other, WRAP_SGD);
        _plugAsOwner(plugged, MANAGER_DST);
        assertEq(PolicyWrapperOZ4(plugged).policyManager(), MANAGER_DST, "precondition: plugged into the model's manager");
        address[2] memory wraps = [unplugged, plugged];
        string[2] memory labels = [
            "gate() over a wSGDX copy another account owns, not plugged in",
            "gate() over a wSGDX copy another account owns, plugged into the model's manager"
        ];
        for (uint256 k; k < 2; ++k) {
            assertEq(PolicyWrapperOZ4(wraps[k]).owner(), other, string.concat(labels[k], ": precondition: another owner"));
            assertEq(PolicyWrapperOZ4(wraps[k]).underlying(), SGDX_ARBITRUM, string.concat(labels[k], ": precondition: SGDX"));
            _envGate(S, WRAP_SGD, wraps[k], 3);
            Run memory r = _run(script, IRedeployDest.gate.selector);
            _refusedBeforeAnyWrite(r, labels[k]);
            _contains(r.reason, "NEW_WRAP", string.concat(labels[k], ": the refusal names NEW_WRAP"));
            _contains(r.reason, "owner", string.concat(labels[k], ": the refusal is about its owner"));
            assertEq(_policies(wraps[k], TRANSFER).length, 0, string.concat(labels[k], ": nothing appended for transfer"));
            assertEq(_policies(wraps[k], TRANSFER_FROM).length, 0, string.concat(labels[k], ": nothing appended for transferFrom"));
            assertEq(
                AtelierRequiredChecksPolicy(REQUIRED_DST).requiredChecks(wraps[k]).length,
                0,
                string.concat(labels[k], ": no configuration copied")
            );
        }
        address own = _newWrapper(WRAP_SGD);
        _envGate(S, WRAP_SGD, own, 3);
        _succeeded(_run(script, IRedeployDest.gate.selector), "control: gate() over S's wSGDX copy");
        _listIs(own, _three(), "control: S's wSGDX copy");
    }

    /// R2b-6b, pinned: gate() requires NEW_WRAP to hold the model's underlying (RedeployBase.gate(), the underlying
    /// check); nothing else in gate() reads it. A wrapper of S, every other input right (S, the model wSGDX, COUNT 3):
    /// the reception wEURX copy (the two NEW_WRAP values of the destination swapped), then a copy with the wSGDX names
    /// over a token neither model holds. Each refused before any write, the reason naming NEW_WRAP and the underlying.
    /// Without the check both would be gated as wSGDX. Control: the wSGDX copy is gated.
    function test_Gate_NewWrapOverAnotherUnderlying_RefusedNamingNewWrap() public {
        selectArbitrum();
        address script = _script();
        address eur = _newWrapper(WRAP_EUR);
        vm.prank(S);
        address otherToken =
            address(new PolicyWrapperOZ4(IERC20(makeAddr("a token neither model holds")), "Policy Wrapper wSGDX", "wSGDX", 18));
        address[2] memory wraps = [eur, otherToken];
        string[2] memory labels = [
            "gate() from the wSGDX model over the reception wEURX copy",
            "gate() from the wSGDX model over a wSGDX of another token"
        ];
        for (uint256 k; k < 2; ++k) {
            assertEq(PolicyWrapperOZ4(wraps[k]).owner(), S, string.concat(labels[k], ": precondition: S's"));
            assertTrue(PolicyWrapperOZ4(wraps[k]).underlying() != SGDX_ARBITRUM, string.concat(labels[k], ": precondition: not SGDX"));
            _envGate(S, WRAP_SGD, wraps[k], 3);
            Run memory r = _run(script, IRedeployDest.gate.selector);
            _refusedBeforeAnyWrite(r, labels[k]);
            _contains(r.reason, "NEW_WRAP", string.concat(labels[k], ": the refusal names NEW_WRAP"));
            _contains(r.reason, "underlying", string.concat(labels[k], ": the refusal is about its underlying"));
            assertEq(PolicyWrapperOZ4(wraps[k]).policyManager(), address(0), string.concat(labels[k], ": not plugged in"));
            assertEq(_policies(wraps[k], TRANSFER).length, 0, string.concat(labels[k], ": nothing appended for transfer"));
            assertEq(_policies(wraps[k], TRANSFER_FROM).length, 0, string.concat(labels[k], ": nothing appended for transferFrom"));
        }
        address sgd = _newWrapper(WRAP_SGD);
        _envGate(S, WRAP_SGD, sgd, 3);
        _succeeded(_run(script, IRedeployDest.gate.selector), "control: gate() over the wSGDX copy");
        _listIs(sgd, _three(), "control: the wSGDX copy");
    }

    // ═══ adapter() ═══════════════════════════════════════════════════════════════════════════════════

    /// NEW_WRAP is gated first, as the runbook orders it (dest-gate-eur, step 6, before dest-adapter, step 7):
    /// adapter() requires it (R2b-7, carried item A; the refusals of an ungated NEW_WRAP are in
    /// fork/RedeploySource.t.sol).
    function test_Adapter_OneCreate_BornOwnedBySWithSAsDelegate_NoPeerNoComposer() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_EUR);
        _gateLikeTheModel(w, WRAP_EUR, 3);
        uint64 nonce = vm.getNonce(S);
        _envAdapter(S, RECV_ADAPTER_EUR, w, "RECV_ADAPTER_EUR");
        Run memory r = _run(script, IRedeployDest.adapter.selector);
        _succeeded(r, "adapter()");
        _oneCreateOnly(r, "adapter()");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the adapter is S's CREATE at S's nonce");
        ComplianceOFTAdapter a = ComplianceOFTAdapter(r.created);
        assertEq(a.owner(), S, "the new adapter is born owned by S");
        assertEq(IEndpointDelegatesDest(ENDPOINT).delegates(r.created), S, "S is the new adapter's endpoint delegate");
        assertEq(address(a.endpoint()), ENDPOINT, "endpoint");
        assertEq(address(a.endpoint()), address(ComplianceOFTAdapter(RECV_ADAPTER_EUR).endpoint()), "endpoint, the model's");
        assertEq(a.policyWrapper(), w, "the new adapter wraps NEW_WRAP");
        assertEq(a.token(), w, "token() is NEW_WRAP");
        assertEq(a.underlyingToken(), EURX_ARBITRUM, "the reserve is EURX");
        assertEq(a.underlyingToken(), ComplianceOFTAdapter(RECV_ADAPTER_EUR).underlyingToken(), "the model's underlying");
        assertEq(a.peers(SEPOLIA_EID), bytes32(0), "no peer yet (WireLZ sets it)");
        assertEq(a.beneficiaryGate(), address(0), "no beneficiary gate on the arrival side");
        assertFalse(a.composers(COMPOSER_ARBITRUM_FX), "the old composer is not admitted");
        assertEq(ComplianceOFTAdapter(RECV_ADAPTER_EUR).owner(), TEST_SAFE, "the old adapter stays the test Safe's");
        assertEq(IEndpointDelegatesDest(ENDPOINT).delegates(RECV_ADAPTER_EUR), TEST_SAFE, "the old delegate stays the Safe");
    }

    /// The wSGDX copy is gated (the model's first three, the same policies and names as the reception wEURX's list):
    /// its underlying is the one thing adapter() can refuse.
    function test_Adapter_WrapperOfAnotherUnderlying_Refused() public {
        selectArbitrum();
        address script = _script();
        address sgd = _newWrapper(WRAP_SGD);
        _gateLikeTheModel(sgd, WRAP_SGD, 3);
        _envAdapter(S, RECV_ADAPTER_EUR, sgd, "RECV_ADAPTER_EUR");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.adapter.selector), "adapter() over a wSGDX for a EURX model");
    }

    /// NEW_WRAP is gated: the signer, then the missing variable, is the one fault of each run.
    function test_Adapter_WrongSignerOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectArbitrum();
        address script = _script();
        address w = _newWrapper(WRAP_EUR);
        _gateLikeTheModel(w, WRAP_EUR, 3);
        _envAdapter(makeAddr("not the owner"), RECV_ADAPTER_EUR, w, "RECV_ADAPTER_EUR");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.adapter.selector), "adapter() with a SIGNER that owns nothing");
        _envAdapter(S, RECV_ADAPTER_EUR, w, "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.adapter.selector), "adapter() with POSE_NAME empty");
        _envAdapter(S, RECV_ADAPTER_EUR, w, "RECV_ADAPTER_EUR");
        vm.setEnv("NEW_WRAP", "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.adapter.selector), "adapter() with NEW_WRAP empty");
    }

    function test_Adapter_OnSepolia_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        address w = _newWrapper(WRAP_SRC);
        _envAdapter(S, SRC_ADAPTER_FX, w, "RECV_ADAPTER_EUR");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.adapter.selector), "RedeployDest.adapter() on chain 11155111");
    }

    /// R2b-6b, pinned: adapter() requires SIGNER to own the manager the model adapter's wrapper is plugged into
    /// (RedeployBase._adapter(), the owner check on "the model's manager"). The wrong-signer test does not isolate it:
    /// that signer owns NEW_WRAP neither, and the gated check refuses it too. Here every other check holds: a model
    /// adapter of the corridor's shape on a manager another account owns, and a NEW_WRAP of S over EURX, plugged into
    /// that manager and listed there like the model's wrapper (the same policy, the same names, both selectors). Refused
    /// before any write, the reason naming SIGNER and the manager. Without the check the new adapter would keep for good
    /// a wrapper screened by a manager another account writes. Control: the same fixture on a manager S owns, one CREATE.
    /// (Of _adapter()'s other checks: NEW_WRAP equal to the model adapter's wrapper, NEW_WRAP not gated and another
    /// underlying are each pinned already, in fork/RedeploySource.t.sol and here; the code check on the model's manager
    /// is followed by this owner read, which refuses every manager without code too, so it has no behaviour of its own
    /// to pin.)
    function test_Adapter_ModelAdapterOnAManagerSignerDoesNotOwn_RefusedNamingTheManager() public {
        selectArbitrum();
        address script = _script();
        address[2] memory managerOwners = [makeAddr("another manager's owner"), S];
        for (uint256 k; k < 2; ++k) {
            ModelOnAManager memory m = _modelAdapterOnAManagerOf(managerOwners[k]);
            address w = _newWrapper(WRAP_EUR);
            _listOn(m.manager, managerOwners[k], w, m.policy);
            _plugAsOwner(w, m.manager);
            assertEq(ComplianceOFTAdapter(m.adapter).policyWrapper(), m.wrap, "precondition: the model adapter wraps m.wrap");
            assertEq(PolicyWrapperOZ4(m.wrap).policyManager(), m.manager, "precondition: m.wrap is plugged into m.manager");
            assertEq(ComplianceOFTAdapter(m.adapter).underlyingToken(), EURX_ARBITRUM, "precondition: EURX beneath");
            _envAdapter(S, m.adapter, w, "RECV_ADAPTER_EUR");
            Run memory r = _run(script, IRedeployDest.adapter.selector);
            if (k == 0) {
                string memory what = "adapter() from a model adapter on a manager another account owns";
                _refusedBeforeAnyWrite(r, what);
                _contains(r.reason, "SIGNER", string.concat(what, ": the refusal names SIGNER"));
                _contains(r.reason, "manager", string.concat(what, ": the refusal is about the model's manager"));
            } else {
                _succeeded(r, "control: adapter() from the same model adapter on a manager S owns");
                _oneCreateOnly(r, "control: adapter() from the same model adapter on a manager S owns");
                assertEq(ComplianceOFTAdapter(r.created).policyWrapper(), w, "control: the new adapter wraps NEW_WRAP");
            }
        }
    }

    // ═══ composer() ══════════════════════════════════════════════════════════════════════════════════

    /// The environment also carries every name PoseDurcie.composeur() reads, with values the model does not hold: a
    /// composer() that took one of them instead of the model's getter differs from the model.
    function test_Composer_OneCreate_EveryGetterIsTheModelsExceptTheFourMapped() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        _poisonPoseDurcieNames();
        uint64 nonce = vm.getNonce(S);
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        Run memory r = _run(script, IRedeployDest.composer.selector);
        _succeeded(r, "composer()");
        _oneCreateOnly(r, "composer()");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the composer is S's CREATE at S's nonce");
        assertEq(_composerDiffs(r.created, COMPOSER_ARBITRUM_FX), MAPPED, "the getters that differ from the model's");
        ArrivalComposerFX c = ArrivalComposerFX(r.created);
        assertEq(address(c.adapter()), g.adapter, "adapter: NEW_ADAPTER");
        assertEq(address(c.wrapperEur()), g.wrapEur, "wrapperEur: NEW_WRAP_EUR");
        assertEq(address(c.wrapperSgd()), g.wrapSgd, "wrapperSgd: NEW_WRAP_SGD");
        assertEq(c.returnReceiver(), g.returnReceiver, "returnReceiver: NEW_RETURN_RECEIVER");
        _modelComposerLiterals(r.created);
        assertFalse(ComplianceOFTAdapter(g.adapter).composers(r.created), "composer() does not admit (admit() does)");
    }

    /// MODEL_RECV stays the model composer's adapter(), RECV_ADAPTER_EUR, whose owner (the test Safe) withdraws the
    /// model composer's admission on the fork: the refusal must come from the composers() check, and its reason says so.
    function test_Composer_ModelNotAdmittedByModelRecv_Refused() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        assertTrue(ComplianceOFTAdapter(RECV_ADAPTER_EUR).composers(COMPOSER_ARBITRUM_FX), "precondition: the model is admitted");
        vm.prank(TEST_SAFE);
        ComplianceOFTAdapter(RECV_ADAPTER_EUR).setComposer(COMPOSER_ARBITRUM_FX, false);
        assertFalse(ComplianceOFTAdapter(RECV_ADAPTER_EUR).composers(COMPOSER_ARBITRUM_FX), "the Safe withdrew the admission");
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        Run memory r = _run(script, IRedeployDest.composer.selector);
        _refusedBeforeAnyWrite(r, "composer() with a MODEL_RECV that does not admit the model");
        _contains(r.reason, "composers", "the refusal is the composers() check's");
    }

    function test_Composer_SwappedWrappers_Refused() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        _setAddress("NEW_WRAP_EUR", g.wrapSgd);
        _setAddress("NEW_WRAP_SGD", g.wrapEur);
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.composer.selector), "composer() with the two wrappers swapped");
    }

    function test_Composer_WrongSignerOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        _envComposer(makeAddr("not the owner"), g, "COMPOSER_ARBITRUM_FX");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.composer.selector), "composer() with a SIGNER that owns nothing");
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        vm.setEnv("NEW_RETURN_RECEIVER", "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.composer.selector), "composer() with NEW_RETURN_RECEIVER empty");
        _envComposer(S, g, "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.composer.selector), "composer() with POSE_NAME empty");
    }

    // ── round 2, F1: composer() ties NEW_WRAP_SGD and NEW_WRAP_EUR to the model before the CREATE ───────────────

    /// F1: a copy made by wrapper() and never gated holds the model's underlying and is S's, yet has no manager and
    /// no list: the immutable composer would move wSGDX that no policy screens. Refused before any write, naming
    /// NEW_WRAP_SGD.
    function test_Composer_NewWrapSgdAnUngatedCopyMadeByWrapper_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        _envWrapper(S, WRAP_SGD, "WRAP_SGD");
        Run memory made = _run(script, IRedeployDest.wrapper.selector);
        _succeeded(made, "wrapper(), the wSGDX copy left ungated");
        g.wrapSgd = made.created;
        assertEq(PolicyWrapperOZ4(g.wrapSgd).owner(), S, "precondition: the copy is S's");
        assertEq(PolicyWrapperOZ4(g.wrapSgd).underlying(), SGDX_ARBITRUM, "precondition: the copy holds SGDX");
        _composerRefusedNaming(script, g, "NEW_WRAP_SGD", "composer() over an ungated wSGDX made by wrapper()");
    }

    /// F1, the same for NEW_WRAP_EUR (NEW_ADAPTER built over that copy, so that only the wrapper is wrong).
    function test_Composer_NewWrapEurAnUngatedCopyMadeByWrapper_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        _envWrapper(S, WRAP_EUR, "WRAP_EUR");
        Run memory made = _run(script, IRedeployDest.wrapper.selector);
        _succeeded(made, "wrapper(), the reception wEURX copy left ungated");
        g.wrapEur = made.created;
        g.adapter = _adapterOver(g.wrapEur);
        assertEq(PolicyWrapperOZ4(g.wrapEur).owner(), S, "precondition: the copy is S's");
        assertEq(PolicyWrapperOZ4(g.wrapEur).underlying(), EURX_ARBITRUM, "precondition: the copy holds EURX");
        _composerRefusedNaming(script, g, "NEW_WRAP_EUR", "composer() over an ungated wEURX made by wrapper()");
    }

    /// F1: a contract answering underlying() = SGDX and owner() = S, and nothing else right (no policyManager(), no
    /// list): what round 1 checked is all it gets right. Refused before any write, naming NEW_WRAP_SGD.
    function test_Composer_NewWrapSgdAnsweringOnlyUnderlyingAndOwner_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        g.wrapSgd = address(new WrapperImpostor(S, SGDX_ARBITRUM));
        _composerRefusedNaming(script, g, "NEW_WRAP_SGD", "composer() over a contract answering only underlying and owner");
    }

    /// F1, the same for NEW_WRAP_EUR: underlying() = EURX and owner() = S (NEW_ADAPTER built over it).
    function test_Composer_NewWrapEurAnsweringOnlyUnderlyingAndOwner_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        g.wrapEur = address(new WrapperImpostor(S, EURX_ARBITRUM));
        g.adapter = _adapterOver(g.wrapEur);
        _composerRefusedNaming(script, g, "NEW_WRAP_EUR", "composer() over a contract answering only underlying and owner");
    }

    /// F1, owner(): a wrapper gated exactly like the model's, on the model's manager, but deployed (so owned) by another
    /// account, which could pause, restrict or freeze the corridor's tokens. Refused for each of the two variables.
    function test_Composer_GatedWrapperNotOwnedBySigner_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        address other = makeAddr("another deployer");
        Gen memory g = _newGatedGeneration();
        g.wrapSgd = _newWrapperBy(other, WRAP_SGD);
        _gateLikeTheModel(g.wrapSgd, WRAP_SGD, 3);
        _composerRefusedNaming(script, g, "NEW_WRAP_SGD", "composer() over a gated wSGDX another account owns");

        Gen memory h = _newGatedGeneration();
        h.wrapEur = _newWrapperBy(other, WRAP_EUR);
        _gateLikeTheModel(h.wrapEur, WRAP_EUR, 3);
        h.adapter = _adapterOver(h.wrapEur);
        _composerRefusedNaming(script, h, "NEW_WRAP_EUR", "composer() over a gated wEURX another account owns");
    }

    /// F1, policyManager(): a wrapper of S plugged into another manager (whose default allows), while the model's
    /// manager lists the model's three for it (addPolicy needs no attachment): its transfers would be screened by the
    /// other manager, never by those lists. A check that read the lists alone would pass it. Refused for each variable.
    function test_Composer_WrapperPluggedIntoAnotherManager_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        address otherManager = address(new AtelierPolicyManager(S, true));
        Gen memory g = _newGatedGeneration();
        g.wrapSgd = _listedButPluggedInto(WRAP_SGD, otherManager);
        _composerRefusedNaming(script, g, "NEW_WRAP_SGD", "composer() over a wSGDX plugged into another manager");

        Gen memory h = _newGatedGeneration();
        h.wrapEur = _listedButPluggedInto(WRAP_EUR, otherManager);
        h.adapter = _adapterOver(h.wrapEur);
        _composerRefusedNaming(script, h, "NEW_WRAP_EUR", "composer() over a wEURX plugged into another manager");
    }

    /// F1, both selectors: a wrapper gated for transfer only, whose transferFrom (what the adapter and the composer
    /// call) runs no policy; and a wrapper gated for transferFrom only. Refused for each variable.
    function test_Composer_WrapperGatedOnOneSelectorOnly_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        g.wrapSgd = _newWrapper(WRAP_SGD);
        _copyTheModelsConfig(g.wrapSgd, WRAP_SGD);
        _appendTheModels(g.wrapSgd, WRAP_SGD, TRANSFER, 3);
        _plugAsOwner(g.wrapSgd, MANAGER_DST);
        _composerRefusedNaming(script, g, "NEW_WRAP_SGD", "composer() over a wSGDX gated for transfer only");

        Gen memory h = _newGatedGeneration();
        h.wrapEur = _newWrapper(WRAP_EUR);
        _copyTheModelsConfig(h.wrapEur, WRAP_EUR);
        _appendTheModels(h.wrapEur, WRAP_EUR, TRANSFER_FROM, 3);
        _plugAsOwner(h.wrapEur, MANAGER_DST);
        h.adapter = _adapterOver(h.wrapEur);
        _composerRefusedNaming(script, h, "NEW_WRAP_EUR", "composer() over a wEURX gated for transferFrom only");
    }

    /// F1, prefix: [required checks, binding, a foreign policy] on both selectors starts as the model's list, then holds
    /// a policy the model never lists. Refused for each variable.
    function test_Composer_WrapperListNotAPrefixOfTheModels_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        address foreign = address(new ForeignPolicy());
        Gen memory g = _newGatedGeneration();
        g.wrapSgd = _twoOfTheModelsThen(WRAP_SGD, foreign);
        _composerRefusedNaming(script, g, "NEW_WRAP_SGD", "composer() over a wSGDX listing [required, binding, foreign]");

        Gen memory h = _newGatedGeneration();
        h.wrapEur = _twoOfTheModelsThen(WRAP_EUR, foreign);
        h.adapter = _adapterOver(h.wrapEur);
        _composerRefusedNaming(script, h, "NEW_WRAP_EUR", "composer() over a wEURX listing [required, binding, foreign]");
    }

    /// F1, parameter names: [required checks, binding appended without its three names] on both selectors holds the
    /// model's policies in the model's order, but the binding would read no parameter. Refused for each variable.
    function test_Composer_WrapperListWithoutTheModelsParameterNames_RefusedNamingIt() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        g.wrapSgd = _withANamelessBinding(WRAP_SGD);
        _composerRefusedNaming(script, g, "NEW_WRAP_SGD", "composer() over a wSGDX whose binding has no names");

        Gen memory h = _newGatedGeneration();
        h.wrapEur = _withANamelessBinding(WRAP_EUR);
        h.adapter = _adapterOver(h.wrapEur);
        _composerRefusedNaming(script, h, "NEW_WRAP_EUR", "composer() over a wEURX whose binding has no names");
    }

    /// Control beside F1 (passes on the round-1 script): the rule is "a prefix of the model wrapper's list", not "the
    /// model's first three". A wSGDX holding the model's first four (the sanctions policy, as dest-sanctions appends it
    /// at runbook step 21) is accepted: one CREATE, only the four mapped getters differ.
    function test_Composer_NewWrapSgdHoldingTheModelsFirstFour_Accepted() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(false);
        _gateLikeTheModel(g.wrapSgd, WRAP_SGD, 4);
        _gateLikeTheModel(g.wrapEur, WRAP_EUR, 3);
        assertEq(_policies(g.wrapSgd, TRANSFER)[3], ZK_POLICY_DST, "precondition: the fourth is ZK_POLICY_DST");
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        Run memory r = _run(script, IRedeployDest.composer.selector);
        _succeeded(r, "composer() over a wSGDX holding the model's first four");
        _oneCreateOnly(r, "composer() over a wSGDX holding the model's first four");
        assertEq(_composerDiffs(r.created, COMPOSER_ARBITRUM_FX), MAPPED, "the getters that differ from the model's");
        assertEq(address(ArrivalComposerFX(r.created).wrapperSgd()), g.wrapSgd, "wrapperSgd: NEW_WRAP_SGD");
    }

    // ── R2b-6b: the two mapped values a model value would pass, pinned (green on the reviewed script) ─────────

    /// R2b-6b, pinned: NEW_WRAP_SGD equal to the model composer's wrapperSgd(), the old wSGDX, passes every other check
    /// composer() makes of it (S's, plugged into the model's manager, its list a prefix of itself, SGDX beneath): only
    /// RedeployDest's "NEW_WRAP_SGD is the model's wrapperSgd()" line refuses it. Refused before any write, naming
    /// NEW_WRAP_SGD; without the line the new composer would deliver through the old wSGDX for good. Control: the new
    /// gated wSGDX, every other value the same, is accepted.
    function test_Composer_NewWrapSgdTheModelsOwnWrapperSgd_RefusedNamingIt_TheNewOneAccepted() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        assertEq(address(ArrivalComposerFX(COMPOSER_ARBITRUM_FX).wrapperSgd()), WRAP_SGD, "precondition: the model's wrapperSgd()");
        assertEq(PolicyWrapperOZ4(WRAP_SGD).owner(), S, "precondition: the old wSGDX is S's");
        assertEq(PolicyWrapperOZ4(WRAP_SGD).policyManager(), MANAGER_DST, "precondition: the old wSGDX is on the model's manager");
        assertEq(PolicyWrapperOZ4(WRAP_SGD).underlying(), SGDX_ARBITRUM, "precondition: the old wSGDX holds SGDX");
        address fresh = g.wrapSgd;
        g.wrapSgd = WRAP_SGD;
        _composerRefusedNaming(script, g, "NEW_WRAP_SGD", "composer() with NEW_WRAP_SGD the model's own wrapperSgd()");
        g.wrapSgd = fresh;
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        Run memory r = _run(script, IRedeployDest.composer.selector);
        _succeeded(r, "control: composer() over the new gated wSGDX");
        _oneCreateOnly(r, "control: composer() over the new gated wSGDX");
        assertEq(address(ArrivalComposerFX(r.created).wrapperSgd()), fresh, "control: wrapperSgd is NEW_WRAP_SGD");
    }

    /// R2b-6b, pinned: NEW_RETURN_RECEIVER lives on Sepolia, so composer() cannot read it on Arbitrum Sepolia: the line
    /// refusing the model composer's own returnReceiver() (the old receiver) is the only check on it. Refused before
    /// any write, naming NEW_RETURN_RECEIVER; without the line the old receiver would be baked into the new composer
    /// for good. Control: a new receiver address, every other value the same, is accepted.
    function test_Composer_NewReturnReceiverTheModelsOwn_RefusedNamingIt_ANewOneAccepted() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGatedGeneration();
        assertEq(
            ArrivalComposerFX(COMPOSER_ARBITRUM_FX).returnReceiver(),
            MODEL_RETURN_RECEIVER,
            "precondition: the model composer's returnReceiver() is the old receiver"
        );
        address fresh = g.returnReceiver;
        g.returnReceiver = MODEL_RETURN_RECEIVER;
        _composerRefusedNaming(
            script, g, "NEW_RETURN_RECEIVER", "composer() with NEW_RETURN_RECEIVER the model's own returnReceiver()"
        );
        g.returnReceiver = fresh;
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        Run memory r = _run(script, IRedeployDest.composer.selector);
        _succeeded(r, "control: composer() with a new return receiver");
        _oneCreateOnly(r, "control: composer() with a new return receiver");
        assertEq(ArrivalComposerFX(r.created).returnReceiver(), fresh, "control: returnReceiver is NEW_RETURN_RECEIVER");
    }

    /// The plan's negative control assumed the model has a quote signer. Measured at the pinned block, it has none:
    /// composeur() with QUOTE_SIGNER unset therefore matches the model on quoteSigner. This fact passes today.
    function test_ControlFact_ModelHasNoQuoteSigner_SoComposeurWithQuoteSignerUnsetMatchesIt() public {
        selectArbitrum();
        assertEq(ArrivalComposerFX(COMPOSER_ARBITRUM_FX).quoteSigner(), address(0), "the model composer's quoteSigner");
        address built = _poseDurcieComposer("");
        assertEq(_composerDiffs(built, COMPOSER_ARBITRUM_FX), MAPPED, "composeur(), QUOTE_SIGNER unset: the differences");
    }

    /// Negative control, passes today: a composer built from the environment by PoseDurcie.composeur() takes what the
    /// environment holds; with a QUOTE_SIGNER set, the getter comparison names quoteSigner, and only it.
    function test_NegativeControl_ComposeurWithAQuoteSigner_DiffersOnQuoteSignerOnly() public {
        selectArbitrum();
        address quoteSigner = makeAddr("a quote signer the model does not have");
        address built = _poseDurcieComposer(vm.toString(quoteSigner));
        assertEq(ArrivalComposerFX(built).quoteSigner(), quoteSigner, "composeur() took QUOTE_SIGNER");
        assertEq(
            _composerDiffs(built, COMPOSER_ARBITRUM_FX),
            string.concat(MAPPED, " quoteSigner"),
            "composeur(), QUOTE_SIGNER set: the differences"
        );
    }

    // ═══ admit() ═════════════════════════════════════════════════════════════════════════════════════

    function test_Admit_OneCallAdmitsTheComposer_ThenReplayMakesNoCall() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(true);
        _envAdmit(S, g.adapter, g.composer);
        Run memory r = _run(script, IRedeployDest.admit.selector);
        _succeeded(r, "admit()");
        assertEq(r.creates, 0, "admit() creates nothing");
        assertEq(r.calls, 1, "admit() sends one transaction");
        assertEq(r.targets[0], g.adapter, "towards the new adapter");
        assertEq(r.selectors[0], SET_COMPOSER, "setComposer");
        assertEq(r.composerSet, 1, "one ComposerSet event");
        assertTrue(ComplianceOFTAdapter(g.adapter).composers(g.composer), "the new composer is admitted");
        _envAdmit(S, g.adapter, g.composer);
        Run memory again = _run(script, IRedeployDest.admit.selector);
        _succeeded(again, "second admit()");
        _sendsNothing(again, "second admit()");
    }

    function test_Admit_ComposerOfAnotherAdapter_Refused() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(true);
        _envAdmit(S, g.adapter, COMPOSER_ARBITRUM_FX);
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.admit.selector), "admit() of the old composer on the new adapter");
        assertFalse(ComplianceOFTAdapter(g.adapter).composers(COMPOSER_ARBITRUM_FX), "the old composer is not admitted");
    }

    function test_Admit_WrongSignerOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(true);
        _envAdmit(makeAddr("not the owner"), g.adapter, g.composer);
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.admit.selector), "admit() with a SIGNER that owns nothing");
        _envAdmit(S, g.adapter, g.composer);
        vm.setEnv("COMPOSER", "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.admit.selector), "admit() with COMPOSER empty");
    }

    // ═══ reserve() ═══════════════════════════════════════════════════════════════════════════════════

    function test_Reserve_MintsTheModelAdaptersBalance_ThenReplayMakesNoCall() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(false);
        assertEq(_eurx(RECV_ADAPTER_EUR), MODEL_RESERVE, "precondition: the model adapter holds 1,000 EURX");
        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        Run memory r = _run(script, IRedeployDest.reserve.selector);
        _succeeded(r, "reserve()");
        assertEq(r.creates, 0, "reserve() creates nothing");
        assertEq(r.calls, 1, "reserve() sends one transaction");
        assertEq(_eurx(g.adapter), MODEL_RESERVE, "the new adapter holds the model adapter's 1,000 EURX");
        assertEq(_eurx(RECV_ADAPTER_EUR), MODEL_RESERVE, "the model adapter's reserve is unchanged");
        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        Run memory again = _run(script, IRedeployDest.reserve.selector);
        _succeeded(again, "second reserve()");
        _sendsNothing(again, "second reserve()");
        assertEq(_eurx(g.adapter), MODEL_RESERVE, "the reserve is not minted twice");
    }

    function test_Reserve_MintsOnlyWhatIsMissing() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(false);
        IOpenMintToken(EURX_ARBITRUM).mint(g.adapter, 250 ether);
        uint256 supply = IERC20(EURX_ARBITRUM).totalSupply();
        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        Run memory r = _run(script, IRedeployDest.reserve.selector);
        _succeeded(r, "reserve() over a partial reserve");
        assertEq(_eurx(g.adapter), MODEL_RESERVE, "the new adapter holds 1,000 EURX");
        assertEq(IERC20(EURX_ARBITRUM).totalSupply() - supply, 750 ether, "750 EURX minted, not 1,000");
    }

    /// Lead's ruling (round 2): a new adapter holding more than the model adapter is refused, the reason naming both
    /// balances in base units (vm.toString of each). 1,250 EURX against 1,000, then one base unit over.
    function test_Reserve_NewAdapterHoldingMoreThanTheModel_RefusedNamingBothBalances() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(false);
        IOpenMintToken(EURX_ARBITRUM).mint(g.adapter, 1_250 ether);
        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        Run memory r = _run(script, IRedeployDest.reserve.selector);
        _refusedBeforeAnyWrite(r, "reserve() over a new adapter holding 1,250 EURX");
        _contains(r.reason, "1000000000000000000000", "the refusal names the model adapter's balance");
        _contains(r.reason, "1250000000000000000000", "the refusal names the new adapter's balance");
        assertEq(_eurx(g.adapter), 1_250 ether, "nothing minted, nothing moved");

        Gen memory h = _newGeneration(false);
        IOpenMintToken(EURX_ARBITRUM).mint(h.adapter, MODEL_RESERVE + 1);
        _envReserve(S, RECV_ADAPTER_EUR, h.adapter);
        _refusedBeforeAnyWrite(
            _run(script, IRedeployDest.reserve.selector), "reserve() over a new adapter holding one base unit more"
        );
        assertEq(_eurx(h.adapter), MODEL_RESERVE + 1, "nothing minted for one base unit over");
    }

    /// Control beside the refusal: a new adapter already holding exactly the model's balance is complete, not over.
    function test_Reserve_NewAdapterHoldingExactlyTheModelsBalance_SendsNothing() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(false);
        IOpenMintToken(EURX_ARBITRUM).mint(g.adapter, MODEL_RESERVE);
        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        _sendsNothing(_run(script, IRedeployDest.reserve.selector), "reserve() over a reserve already equal to the model's");
        assertEq(_eurx(g.adapter), MODEL_RESERVE, "the reserve is unchanged");
    }

    function test_Reserve_WrongSignerOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(false);
        _envReserve(makeAddr("not the owner"), RECV_ADAPTER_EUR, g.adapter);
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.reserve.selector), "reserve() with a SIGNER that owns nothing");
        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        vm.setEnv("NEW_ADAPTER", "");
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.reserve.selector), "reserve() with NEW_ADAPTER empty");
        assertEq(_eurx(g.adapter), 0, "nothing minted");
    }

    function test_Reserve_OnSepolia_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        address w = _newWrapper(WRAP_SRC);
        vm.prank(S);
        address a = address(new ComplianceOFTAdapter(w, ENDPOINT, S));
        _envReserve(S, SRC_ADAPTER_FX, a);
        _refusedBeforeAnyWrite(_run(script, IRedeployDest.reserve.selector), "RedeployDest.reserve() on chain 11155111");
    }

    // ── R2b-6b: reserve() anchors MODEL_ADAPTER as adapter() does ─────────────────────────────────────────────

    /// R2b-6b (red on the reviewed script, which asks MODEL_ADAPTER for code only): SIGNER must own the manager of the
    /// model adapter's wrapper, as adapter() requires, so that what S mints is never chosen by the getters of an
    /// unanchored contract. A model adapter of the corridor's shape on a manager another account owns, holding 5 EURX;
    /// then an adapter over a wrapper plugged into no manager, holding 6 EURX. Each refused before any write, the reason
    /// naming MODEL_ADAPTER; nothing minted. Control: the same fixture on a manager S owns is accepted, minting its
    /// 5 EURX: the anchor is the manager, not the model adapter itself (the live one is the test Safe's).
    function test_Reserve_ModelAdapterNotOnAManagerSignerOwns_RefusedNamingModelAdapter() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(false);

        ModelOnAManager memory foreign = _modelAdapterOnAManagerOf(makeAddr("another manager's owner"));
        IOpenMintToken(EURX_ARBITRUM).mint(foreign.adapter, 5 ether);
        address unplugged = _adapterOver(_newWrapperBy(makeAddr("the model adapter's deployer"), WRAP_EUR));
        assertEq(PolicyWrapperOZ4(ComplianceOFTAdapter(unplugged).policyWrapper()).policyManager(), address(0), "precondition: no manager");
        IOpenMintToken(EURX_ARBITRUM).mint(unplugged, 6 ether);

        address[2] memory models = [foreign.adapter, unplugged];
        string[2] memory labels = [
            "reserve() from a model adapter on a manager another account owns",
            "reserve() from a model adapter over a wrapper plugged into no manager"
        ];
        for (uint256 k; k < 2; ++k) {
            assertEq(ComplianceOFTAdapter(models[k]).underlyingToken(), EURX_ARBITRUM, string.concat(labels[k], ": precondition: EURX"));
            assertGt(_eurx(models[k]), 0, string.concat(labels[k], ": precondition: it holds EURX"));
            _envReserve(S, models[k], g.adapter);
            Run memory r = _run(script, IRedeployDest.reserve.selector);
            _refusedBeforeAnyWrite(r, labels[k]);
            _contains(r.reason, "MODEL_ADAPTER", string.concat(labels[k], ": the refusal names MODEL_ADAPTER"));
            assertEq(_eurx(g.adapter), 0, string.concat(labels[k], ": nothing minted to NEW_ADAPTER"));
        }

        ModelOnAManager memory own = _modelAdapterOnAManagerOf(S);
        IOpenMintToken(EURX_ARBITRUM).mint(own.adapter, 5 ether);
        _envReserve(S, own.adapter, g.adapter);
        Run memory c = _run(script, IRedeployDest.reserve.selector);
        _succeeded(c, "control: reserve() from the same model adapter on a manager S owns");
        assertEq(c.calls, 1, "control: one transaction");
        assertEq(c.targets[0], EURX_ARBITRUM, "control: towards EURX");
        assertEq(_eurx(g.adapter), 5 ether, "control: NEW_ADAPTER holds the model adapter's 5 EURX");
    }

    /// R2b-6b (red on the reviewed script): a contract answering underlyingToken() = EURX and nothing else (no
    /// policyWrapper(), no manager behind it), holding 7 EURX, is no model adapter. Refused before any write, the reason
    /// naming MODEL_ADAPTER; nothing minted. Control: the live model adapter, minting its 1,000 EURX.
    function test_Reserve_ModelAdapterAnsweringOnlyUnderlyingToken_RefusedNamingModelAdapter() public {
        selectArbitrum();
        address script = _script();
        Gen memory g = _newGeneration(false);
        address fake = address(new UnderlyingTokenOnly(EURX_ARBITRUM));
        IOpenMintToken(EURX_ARBITRUM).mint(fake, 7 ether);
        (bool answers,) = fake.staticcall(abi.encodeWithSignature("policyWrapper()"));
        assertFalse(answers, "precondition: it answers no policyWrapper()");
        _envReserve(S, fake, g.adapter);
        Run memory r = _run(script, IRedeployDest.reserve.selector);
        string memory what = "reserve() from a contract answering underlyingToken() alone";
        _refusedBeforeAnyWrite(r, what);
        _contains(r.reason, "MODEL_ADAPTER", string.concat(what, ": the refusal names MODEL_ADAPTER"));
        assertEq(_eurx(g.adapter), 0, string.concat(what, ": nothing minted to NEW_ADAPTER"));

        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        Run memory c = _run(script, IRedeployDest.reserve.selector);
        _succeeded(c, "control: reserve() from the live model adapter");
        assertEq(_eurx(g.adapter), MODEL_RESERVE, "control: NEW_ADAPTER holds the model adapter's 1,000 EURX");
    }

    // ═══ the destination steps in runbook order (plan section 6, steps 3 to 7, 19, 20, 22) ═════════

    function test_DestinationSteps_InRunbookOrder_OneCreatePerBroadcast_OldGenerationUnchanged() public {
        selectArbitrum();
        address script = _script();
        bytes32 old = _oldGeneration();
        Gen memory g;

        _envWrapper(S, WRAP_SGD, "WRAP_SGD");
        g.wrapSgd = _createStep(script, IRedeployDest.wrapper.selector, "dest-wrap-sgd");
        _envWrapper(S, WRAP_EUR, "WRAP_EUR");
        g.wrapEur = _createStep(script, IRedeployDest.wrapper.selector, "dest-wrap-eur");

        _envGate(S, WRAP_SGD, g.wrapSgd, 3);
        Run memory r = _run(script, IRedeployDest.gate.selector);
        _configStep(r, "dest-gate-sgd");
        _onlyGateTargets(r, g.wrapSgd);
        _envGate(S, WRAP_EUR, g.wrapEur, 3);
        r = _run(script, IRedeployDest.gate.selector);
        _configStep(r, "dest-gate-eur");
        _onlyGateTargets(r, g.wrapEur);

        _envAdapter(S, RECV_ADAPTER_EUR, g.wrapEur, "RECV_ADAPTER_EUR");
        g.adapter = _createStep(script, IRedeployDest.adapter.selector, "dest-adapter");

        g.returnReceiver = makeAddr("the new return receiver on Sepolia");
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        g.composer = _createStep(script, IRedeployDest.composer.selector, "dest-composer");

        _envAdmit(S, g.adapter, g.composer);
        r = _run(script, IRedeployDest.admit.selector);
        _configStep(r, "dest-admit-composer");
        assertEq(r.calls, 1, "dest-admit-composer: one transaction");
        assertEq(r.targets[0], g.adapter, "dest-admit-composer: towards the new adapter");

        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        r = _run(script, IRedeployDest.reserve.selector);
        _configStep(r, "dest-reserve");
        assertEq(r.calls, 1, "dest-reserve: one transaction");
        assertEq(r.targets[0], EURX_ARBITRUM, "dest-reserve: towards EURX");

        // the readbacks of the runbook
        _isTheModelsCopy(g.wrapSgd, WRAP_SGD, SGDX_ARBITRUM, "Policy Wrapper wSGDX", "wSGDX");
        _isTheModelsCopy(g.wrapEur, WRAP_EUR, EURX_ARBITRUM, "Policy Wrapper wEURX", "wEURX");
        assertEq(PolicyWrapperOZ4(g.wrapSgd).policyManager(), MANAGER_DST, "new wSGDX: the reused manager");
        assertEq(PolicyWrapperOZ4(g.wrapEur).policyManager(), MANAGER_DST, "new reception wEURX: the reused manager");
        _listIs(g.wrapSgd, _three(), "new wSGDX");
        _listIs(g.wrapEur, _three(), "new reception wEURX");
        assertEq(ComplianceOFTAdapter(g.adapter).owner(), S, "new adapter: owner S");
        assertEq(IEndpointDelegatesDest(ENDPOINT).delegates(g.adapter), S, "new adapter: delegate S");
        assertEq(_composerDiffs(g.composer, COMPOSER_ARBITRUM_FX), MAPPED, "new composer: the getters that differ");
        assertTrue(ComplianceOFTAdapter(g.adapter).composers(g.composer), "new composer admitted");
        assertEq(_eurx(g.adapter), MODEL_RESERVE, "new reserve");

        // a second pass of the configuration steps sends nothing
        _envGate(S, WRAP_SGD, g.wrapSgd, 3);
        _sendsNothing(_run(script, IRedeployDest.gate.selector), "dest-gate-sgd again");
        _envGate(S, WRAP_EUR, g.wrapEur, 3);
        _sendsNothing(_run(script, IRedeployDest.gate.selector), "dest-gate-eur again");
        _envAdmit(S, g.adapter, g.composer);
        _sendsNothing(_run(script, IRedeployDest.admit.selector), "dest-admit-composer again");
        _envReserve(S, RECV_ADAPTER_EUR, g.adapter);
        _sendsNothing(_run(script, IRedeployDest.reserve.selector), "dest-reserve again");

        assertEq(_oldGeneration(), old, "the old generation is unchanged after the destination steps");
    }

    // ═══ the environment ═════════════════════════════════════════════════════════════════════════════

    function _envWrapper(address signer, address model, string memory poseName) internal {
        _begin();
        _setAddress("SIGNER", signer);
        _setAddress("MODEL_WRAP", model);
        vm.setEnv("POSE_NAME", poseName);
    }

    function _envGate(address signer, address model, address newWrap, uint256 count) internal {
        _begin();
        _setAddress("SIGNER", signer);
        _setAddress("MODEL_WRAP", model);
        _setAddress("NEW_WRAP", newWrap);
        vm.setEnv("COUNT", vm.toString(count));
    }

    function _envAdapter(address signer, address modelAdapter, address newWrap, string memory poseName) internal {
        _begin();
        _setAddress("SIGNER", signer);
        _setAddress("MODEL_ADAPTER", modelAdapter);
        _setAddress("NEW_WRAP", newWrap);
        vm.setEnv("POSE_NAME", poseName);
    }

    function _envComposer(address signer, Gen memory g, string memory poseName) internal {
        _begin();
        _setAddress("SIGNER", signer);
        _setAddress("MODEL_COMPOSER", COMPOSER_ARBITRUM_FX);
        _setAddress("MODEL_RECV", RECV_ADAPTER_EUR);
        _setAddress("NEW_ADAPTER", g.adapter);
        _setAddress("NEW_WRAP_EUR", g.wrapEur);
        _setAddress("NEW_WRAP_SGD", g.wrapSgd);
        _setAddress("NEW_RETURN_RECEIVER", g.returnReceiver);
        vm.setEnv("POSE_NAME", poseName);
    }

    function _envAdmit(address signer, address adapter_, address composer_) internal {
        _begin();
        _setAddress("SIGNER", signer);
        _setAddress("ADAPTER", adapter_);
        _setAddress("COMPOSER", composer_);
    }

    function _envReserve(address signer, address modelAdapter, address newAdapter) internal {
        _begin();
        _setAddress("SIGNER", signer);
        _setAddress("MODEL_ADAPTER", modelAdapter);
        _setAddress("NEW_ADAPTER", newAdapter);
    }

    /// Every name PoseDurcie.composeur() reads, set to a value the model does not hold.
    function _poisonPoseDurcieNames() internal {
        address poison = makeAddr("a value the model does not hold");
        string[10] memory addresses = [
            "QUOTE_SIGNER",
            "RETURN_OPERATOR",
            "SURPLUS_SINK",
            "COMPLIANCE_ADMIN",
            "USDX_ARBITRUM",
            "SWAP_ROUTER",
            "LZ_ENDPOINT_V2",
            "EURX_ARBITRUM",
            "SGDX_ARBITRUM",
            "RETURN_RECEIVER"
        ];
        for (uint256 i; i < addresses.length; ++i) {
            _setAddress(addresses[i], poison);
        }
        string[7] memory numbers = [
            "POOL_FEE",
            "POOL_FEE_EUR_USD",
            "POOL_FEE_USD_SGD",
            "MAX_DEVIATION_BPS",
            "RESCUE_DELAY",
            "MIN_RETURN_RECEIVE_GAS",
            "MIN_RETURN_COMPOSE_GAS"
        ];
        for (uint256 i; i < numbers.length; ++i) {
            vm.setEnv(numbers[i], "7");
        }
    }

    function _setAddress(string memory name, address value) internal {
        vm.setEnv(name, vm.toString(value));
    }

    /// Marks the environment as this test's: forge runs test functions in parallel and they share it.
    function _begin() internal {
        lease = string.concat(vm.toString(msg.sig), "-", vm.toString(++leaseCount));
        vm.setEnv(LEASE, lease);
    }

    function _checkLease() internal view {
        if (keccak256(bytes(vm.envOr(LEASE, string("")))) != keccak256(bytes(lease))) {
            revert("another test changed the environment during this one: run forge test with --threads 1");
        }
    }

    // ═══ running a script function ═══════════════════════════════════════════════════════════════════

    /// The script under test, deployed on the selected fork. Absent, the test fails naming it.
    function _script() internal returns (address script) {
        try vm.deployCode(SCRIPT) returns (address deployed) {
            script = deployed;
        } catch (bytes memory err) {
            revert(
                string.concat(
                    "no compiled ",
                    SCRIPT,
                    ": test-layerzero/RedeployDest.s.sol with contract RedeployDest is required (forge: ",
                    _reason(err),
                    ")"
                )
            );
        }
    }

    function _run(address script, bytes4 fn) internal returns (Run memory r) {
        vm.recordLogs();
        vm.startStateDiffRecording();
        (bool ok, bytes memory ret) = script.call(abi.encodeWithSelector(fn));
        VmSafe.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        VmSafe.Log[] memory logs = vm.getRecordedLogs();
        _checkLease();
        r.ok = ok;
        if (!ok) r.reason = _reason(ret);
        for (uint256 i; i < accesses.length; ++i) {
            _count(r, accesses[i]);
        }
        r.logs = logs.length;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length == 0) continue;
            if (logs[i].topics[0] == POLICY_ADDED) ++r.policyAdded;
            if (logs[i].topics[0] == COMPOSER_SET) ++r.composerSet;
        }
    }

    function _count(Run memory r, VmSafe.AccountAccess memory x) private view {
        bool isCall = x.kind == VmSafe.AccountAccessKind.Call;
        if (isCall && x.account == MANAGER_DST && _selector(x.data) == REMOVE_POLICY) ++r.removes;
        if (x.accessor != S) return;
        if (x.kind == VmSafe.AccountAccessKind.Create) {
            ++r.creates;
            r.created = x.account;
        } else if (isCall) {
            bytes4 sel = _selector(x.data);
            if (r.calls < 16) {
                r.targets[r.calls] = x.account;
                r.selectors[r.calls] = sel;
            }
            ++r.calls;
            if (sel == ADD_POLICY || sel == ADD_POLICY_AT) ++r.appends;
        }
    }

    function _createStep(address script, bytes4 fn, string memory step) internal returns (address) {
        uint64 nonce = vm.getNonce(S);
        Run memory r = _run(script, fn);
        _succeeded(r, step);
        _oneCreateOnly(r, step);
        assertEq(r.created, vm.computeCreateAddress(S, nonce), string.concat(step, ": S's CREATE at S's nonce"));
        assertEq(r.removes, 0, string.concat(step, ": no removePolicy"));
        return r.created;
    }

    function _configStep(Run memory r, string memory step) internal pure {
        _succeeded(r, step);
        assertEq(r.creates, 0, string.concat(step, ": creates nothing"));
        assertEq(r.removes, 0, string.concat(step, ": no removePolicy"));
        assertGt(r.calls, 0, string.concat(step, ": the first run sends its configuration"));
    }

    // ═══ what a run must show ════════════════════════════════════════════════════════════════════════

    function _succeeded(Run memory r, string memory what) internal pure {
        if (!r.ok) revert(string.concat(what, " reverted: ", r.reason));
    }

    function _oneCreateOnly(Run memory r, string memory what) internal pure {
        assertEq(r.creates, 1, string.concat(what, ": one CREATE per broadcast"));
        assertEq(r.calls, 0, string.concat(what, ": no other transaction in the broadcast"));
        assertEq(r.removes, 0, string.concat(what, ": no removePolicy"));
    }

    function _sendsNothing(Run memory r, string memory what) internal pure {
        _succeeded(r, what);
        assertEq(r.creates, 0, string.concat(what, ": no CREATE"));
        assertEq(r.calls, 0, string.concat(what, ": no transaction"));
        assertEq(r.logs, 0, string.concat(what, ": no event"));
    }

    function _refusedBeforeAnyWrite(Run memory r, string memory what) internal pure {
        assertFalse(r.ok, string.concat(what, ": must revert"));
        assertEq(r.creates, 0, string.concat(what, ": refused before any CREATE"));
        assertEq(r.calls, 0, string.concat(what, ": refused before any transaction"));
        assertGt(bytes(r.reason).length, 0, string.concat(what, ": the revert gives a reason"));
    }

    function _refusedAppendingNothing(Run memory r, string memory what) internal pure {
        assertFalse(r.ok, string.concat(what, ": must revert"));
        assertEq(r.creates, 0, string.concat(what, ": no CREATE"));
        assertEq(r.appends, 0, string.concat(what, ": appends nothing"));
        assertEq(r.removes, 0, string.concat(what, ": no removePolicy"));
        assertGt(bytes(r.reason).length, 0, string.concat(what, ": the revert gives a reason"));
    }

    /// composer() over the generation `g` is refused before any write, the reason naming `variable`.
    function _composerRefusedNaming(address script, Gen memory g, string memory variable, string memory what) internal {
        _envComposer(S, g, "COMPOSER_ARBITRUM_FX");
        Run memory r = _run(script, IRedeployDest.composer.selector);
        _refusedBeforeAnyWrite(r, what);
        _contains(r.reason, variable, string.concat(what, ": the refusal names ", variable));
    }

    /// gate() writes only the new wrapper, and the reused manager, required checks and binding policies for it.
    function _onlyGateTargets(Run memory r, address newWrap) internal pure {
        for (uint256 i; i < r.calls && i < 16; ++i) {
            address t = r.targets[i];
            bool allowed = t == newWrap || t == MANAGER_DST || t == REQUIRED_DST || t == BINDING_DST;
            assertTrue(allowed, string.concat("gate(): a transaction towards ", vm.toString(t)));
            if (t == MANAGER_DST) {
                bytes4 s = r.selectors[i];
                assertTrue(s == ADD_POLICY || s == ADD_POLICY_AT, "gate(): the manager is only appended to");
            }
        }
    }

    function _isTheModelsCopy(
        address w,
        address model,
        address underlying,
        string memory name_,
        string memory symbol_
    ) internal view {
        PolicyWrapperOZ4 n = PolicyWrapperOZ4(w);
        PolicyWrapperOZ4 m = PolicyWrapperOZ4(model);
        assertGt(w.code.length, 0, "the new wrapper has code");
        assertTrue(w != model, "the new wrapper is not the model");
        assertEq(n.owner(), S, "the new wrapper's owner is S");
        assertEq(n.underlying(), underlying, "underlying");
        assertEq(n.underlying(), m.underlying(), "underlying, the model's");
        assertEq(n.name(), name_, "name");
        assertEq(n.name(), m.name(), "name, the model's");
        assertEq(n.symbol(), symbol_, "symbol");
        assertEq(n.symbol(), m.symbol(), "symbol, the model's");
        assertEq(n.decimals(), 18, "decimals");
        assertEq(n.decimals(), m.decimals(), "decimals, the model's");
        assertFalse(n.paused(), "not paused");
        assertEq(n.totalSupply(), 0, "no supply");
    }

    function _listIs(address w, address[] memory expected, string memory what) internal view {
        _sameList(_policies(w, TRANSFER), expected, string.concat(what, ", transfer"));
        _sameList(_policies(w, TRANSFER_FROM), expected, string.concat(what, ", transferFrom"));
    }

    function _listIsTheModelsFirst(address w, address model, uint256 count, string memory what) internal view {
        bytes4[2] memory sels = [TRANSFER, TRANSFER_FROM];
        AtelierPolicyManager m = AtelierPolicyManager(MANAGER_DST);
        for (uint256 k; k < 2; ++k) {
            address[] memory got = m.getPolicies(w, sels[k]);
            address[] memory all = m.getPolicies(model, sels[k]);
            assertEq(got.length, count, string.concat(what, ": length"));
            for (uint256 i; i < count; ++i) {
                assertEq(got[i], all[i], string.concat(what, ": position ", vm.toString(i), " is the model's"));
                assertEq(
                    keccak256(abi.encode(m.getPolicyParameterNames(w, sels[k], got[i]))),
                    keccak256(abi.encode(m.getPolicyParameterNames(model, sels[k], all[i]))),
                    string.concat(what, ": parameter names at position ", vm.toString(i))
                );
            }
            bytes32[] memory leg = m.getPolicyParameterNames(w, sels[k], BINDING_DST);
            assertEq(leg.length, 3, string.concat(what, ": the binding reads three parameters"));
            assertEq(leg[0], keccak256("from"), string.concat(what, ": parameter from"));
            assertEq(leg[1], keccak256("to"), string.concat(what, ": parameter to"));
            assertEq(leg[2], keccak256("amount"), string.concat(what, ": parameter amount"));
        }
    }

    function _configIsTheModels(address w, address model, bool range, string memory what) internal view {
        AtelierRequiredChecksPolicy req = AtelierRequiredChecksPolicy(REQUIRED_DST);
        string[] memory codes = req.requiredChecks(w);
        assertEq(codes.length, 3, string.concat(what, ": three required checks"));
        assertEq(codes[0], "customer-due-diligence", string.concat(what, ": check 0"));
        assertEq(codes[1], "sanctions-screening", string.concat(what, ": check 1"));
        assertEq(codes[2], "transaction-threshold", string.concat(what, ": check 2"));
        assertEq(
            keccak256(abi.encode(codes)),
            keccak256(abi.encode(req.requiredChecks(model))),
            string.concat(what, ": the model's required checks")
        );
        AtelierEnvelopeBindingPolicy b = AtelierEnvelopeBindingPolicy(BINDING_DST);
        AtelierEnvelopeBindingPolicy.Config memory c = b.binding(w);
        assertTrue(c.enabled, string.concat(what, ": binding enabled"));
        assertEq(c.ttl, 3600, string.concat(what, ": binding ttl"));
        assertEq(c.skew, 300, string.concat(what, ": binding skew"));
        assertTrue(c.singleUse, string.concat(what, ": binding single use"));
        assertSameConfig(abi.encode(c), abi.encode(b.binding(model)), string.concat(what, ": the model's binding"));
        assertEq(b.isRange(w), range, string.concat(what, ": isRange"));
        assertEq(b.isRange(w), b.isRange(model), string.concat(what, ": the model's isRange"));
    }

    function _modelComposerLiterals(address c) internal view {
        ArrivalComposerFX x = ArrivalComposerFX(c);
        assertEq(address(x.endpoint()), ENDPOINT, "endpoint");
        assertEq(address(x.eurToken()), EURX_ARBITRUM, "eurToken");
        assertEq(address(x.sgdToken()), SGDX_ARBITRUM, "sgdToken");
        assertEq(address(x.router()), MODEL_ROUTER, "router");
        assertEq(uint256(x.poolFee()), 100, "poolFee");
        assertEq(address(x.usdToken()), MODEL_USD, "usdToken");
        assertEq(uint256(x.feeEurUsd()), 100, "feeEurUsd");
        assertEq(uint256(x.feeUsdSgd()), 100, "feeUsdSgd");
        assertEq(x.operator(), S, "operator");
        assertEq(x.surplusSink(), S, "surplusSink");
        assertEq(x.quoteSigner(), address(0), "quoteSigner");
        assertEq(uint256(x.maxDeviationBps()), 100, "maxDeviationBps");
        assertEq(x.complianceAdmin(), S, "complianceAdmin");
        assertEq(uint256(x.rescueDelay()), 3600, "rescueDelay");
        assertEq(uint256(x.minReturnReceiveGas()), 1_380_000, "minReturnReceiveGas");
        assertEq(uint256(x.minReturnComposeGas()), 7_000_000, "minReturnComposeGas");
    }

    // ═══ the composer's getters ══════════════════════════════════════════════════════════════════════

    /// The names of the constructor-filled getters on which `a` and `b` differ, space separated, in a fixed order.
    function _composerDiffs(address a, address b) internal view returns (string memory diffs) {
        string[20] memory getters = [
            "endpoint",
            "adapter",
            "wrapperEur",
            "wrapperSgd",
            "eurToken",
            "sgdToken",
            "router",
            "poolFee",
            "usdToken",
            "feeEurUsd",
            "feeUsdSgd",
            "returnReceiver",
            "operator",
            "surplusSink",
            "quoteSigner",
            "maxDeviationBps",
            "complianceAdmin",
            "rescueDelay",
            "minReturnReceiveGas",
            "minReturnComposeGas"
        ];
        for (uint256 i; i < getters.length; ++i) {
            bytes memory call = abi.encodeWithSignature(string.concat(getters[i], "()"));
            (bool okA, bytes memory va) = a.staticcall(call);
            (bool okB, bytes memory vb) = b.staticcall(call);
            assertTrue(okA && okB, string.concat("the getter ", getters[i], "() answers on both composers"));
            if (keccak256(va) == keccak256(vb)) continue;
            diffs = bytes(diffs).length == 0 ? getters[i] : string.concat(diffs, " ", getters[i]);
        }
    }

    /// A composer built by PoseDurcie.composeur() on the fork, every other value its environment's set to the model's.
    /// composeur() broadcasts as forge's default sender and admits the composer on RECV_ADAPTER_EUR, so that adapter is
    /// a stand-in the default sender owns.
    function _poseDurcieComposer(string memory quoteSigner) internal returns (address built) {
        Gen memory g = _newGeneration(false);
        vm.prank(DEFAULT_SENDER);
        address standIn = address(new ComplianceOFTAdapter(g.wrapEur, ENDPOINT, DEFAULT_SENDER));
        address pose = vm.deployCode(POSE_DURCIE);
        _begin();
        _setAddress("USDX_ARBITRUM", MODEL_USD);
        vm.setEnv("POOL_FEE_EUR_USD", "100");
        vm.setEnv("POOL_FEE_USD_SGD", "100");
        _setAddress("RETURN_RECEIVER", g.returnReceiver);
        _setAddress("RETURN_OPERATOR", S);
        _setAddress("SURPLUS_SINK", S);
        vm.setEnv("QUOTE_SIGNER", quoteSigner);
        vm.setEnv("MAX_DEVIATION_BPS", "100");
        _setAddress("COMPLIANCE_ADMIN", S);
        vm.setEnv("RESCUE_DELAY", "3600");
        vm.setEnv("MIN_RETURN_RECEIVE_GAS", "1380000");
        vm.setEnv("MIN_RETURN_COMPOSE_GAS", "7000000");
        _setAddress("RECV_ADAPTER_EUR", standIn);
        _setAddress("WRAP_EUR", g.wrapEur);
        _setAddress("WRAP_DST", g.wrapSgd);
        _setAddress("LZ_ENDPOINT_V2", ENDPOINT);
        _setAddress("EURX_ARBITRUM", EURX_ARBITRUM);
        _setAddress("SGDX_ARBITRUM", SGDX_ARBITRUM);
        _setAddress("SWAP_ROUTER", MODEL_ROUTER);
        vm.setEnv("POOL_FEE", "100");
        uint64 nonce = vm.getNonce(DEFAULT_SENDER);
        IPoseDurcieComposer(pose).composeur();
        _checkLease();
        built = vm.computeCreateAddress(DEFAULT_SENDER, nonce);
        assertGt(built.code.length, 0, "composeur() created its composer");
        assertTrue(ComplianceOFTAdapter(standIn).composers(built), "composeur() admitted it on the stand-in");
    }

    // ═══ fixtures ════════════════════════════════════════════════════════════════════════════════════

    /// A wrapper with the model's values, created by S, outside the script (the setup of a later step).
    function _newWrapper(address model) internal returns (address) {
        return _newWrapperBy(S, model);
    }

    /// The same CREATE wrapper() sends, by `deployer` (the wrapper's owner is its deployer).
    function _newWrapperBy(address deployer, address model) internal returns (address) {
        PolicyWrapperOZ4 m = PolicyWrapperOZ4(model);
        address underlying = m.underlying();
        string memory name_ = m.name();
        string memory symbol_ = m.symbol();
        uint8 decimals_ = m.decimals();
        vm.prank(deployer);
        return address(new PolicyWrapperOZ4(IERC20(underlying), name_, symbol_, decimals_));
    }

    /// A new generation whose wrappers are not gated yet (the state before runbook steps 5 and 6).
    function _newGeneration(bool withComposer) internal returns (Gen memory g) {
        g.wrapSgd = _newWrapper(WRAP_SGD);
        g.wrapEur = _newWrapper(WRAP_EUR);
        g.adapter = _adapterOver(g.wrapEur);
        g.returnReceiver = makeAddr("the new return receiver on Sepolia");
        if (withComposer) g.composer = _newComposer(g);
    }

    /// A new generation whose two wrappers hold what gate() gives them (the model's configuration, the model's first
    /// three on both selectors, plugged into the reused manager): the state composer() meets at runbook step 19.
    function _newGatedGeneration() internal returns (Gen memory g) {
        g = _newGeneration(false);
        _gateLikeTheModel(g.wrapSgd, WRAP_SGD, 3);
        _gateLikeTheModel(g.wrapEur, WRAP_EUR, 3);
    }

    /// A new adapter over `wrapEur`, owned by S, S its endpoint delegate (what adapter() deploys).
    function _adapterOver(address wrapEur) internal returns (address) {
        vm.prank(S);
        return address(new ComplianceOFTAdapter(wrapEur, ENDPOINT, S));
    }

    /// What gate() leaves, written outside the script: the model's configuration copied and the model's first `n`
    /// policies appended on both selectors with the model's parameter names (as S, the policies' and the manager's
    /// owner), then `w` plugged into the reused manager by its owner.
    function _gateLikeTheModel(address w, address model, uint256 n) internal {
        _copyTheModelsConfig(w, model);
        _appendTheModels(w, model, TRANSFER, n);
        _appendTheModels(w, model, TRANSFER_FROM, n);
        _plugAsOwner(w, MANAGER_DST);
    }

    /// The model's required checks and binding (with its mode) copied onto `w`, as S.
    function _copyTheModelsConfig(address w, address model) internal {
        AtelierEnvelopeBindingPolicy b = AtelierEnvelopeBindingPolicy(BINDING_DST);
        AtelierEnvelopeBindingPolicy.Config memory c = b.binding(model);
        bool range = b.isRange(model);
        string[] memory codes = AtelierRequiredChecksPolicy(REQUIRED_DST).requiredChecks(model);
        vm.startPrank(S);
        AtelierRequiredChecksPolicy(REQUIRED_DST).setRequiredChecks(w, codes);
        if (range) b.setRangeBinding(w, c.ttl, c.skew, c.singleUse);
        else b.setBinding(w, c.ttl, c.skew, c.singleUse);
        vm.stopPrank();
    }

    /// The model's first `n` policies for `selector` appended to `w`'s list, with the model's parameter names, as S.
    function _appendTheModels(address w, address model, bytes4 selector, uint256 n) internal {
        address[] memory list = _policies(model, selector);
        for (uint256 i; i < n; ++i) {
            bytes32[] memory names = _names(model, selector, list[i]);
            vm.prank(S);
            AtelierPolicyManager(MANAGER_DST).addPolicy(w, selector, list[i], names);
        }
    }

    /// `w` plugged into `manager` by its owner.
    function _plugAsOwner(address w, address manager) internal {
        address owner_ = PolicyWrapperOZ4(w).owner();
        vm.prank(owner_);
        PolicyWrapperOZ4(w).setPolicyManager(manager);
    }

    /// A wrapper of S, configured and listed like the model on the reused manager, but plugged into `manager`.
    function _listedButPluggedInto(address model, address manager) internal returns (address w) {
        w = _newWrapper(model);
        _copyTheModelsConfig(w, model);
        _appendTheModels(w, model, TRANSFER, 3);
        _appendTheModels(w, model, TRANSFER_FROM, 3);
        _plugAsOwner(w, manager);
    }

    /// A wrapper of S listing, on both selectors, the model's first two then `policy`, plugged into the reused manager.
    function _twoOfTheModelsThen(address model, address policy) internal returns (address w) {
        w = _newWrapper(model);
        _copyTheModelsConfig(w, model);
        bytes32[] memory none;
        bytes4[2] memory sels = [TRANSFER, TRANSFER_FROM];
        for (uint256 k; k < 2; ++k) {
            _appendTheModels(w, model, sels[k], 2);
            vm.prank(S);
            AtelierPolicyManager(MANAGER_DST).addPolicy(w, sels[k], policy, none);
        }
        _plugAsOwner(w, MANAGER_DST);
    }

    /// A wrapper of S listing, on both selectors, the required checks (the model's names) then the binding with no
    /// parameter names, plugged into the reused manager.
    function _withANamelessBinding(address model) internal returns (address w) {
        assertEq(_policies(model, TRANSFER)[1], BINDING_DST, "precondition: the model's second policy is the binding");
        assertEq(_names(model, TRANSFER, BINDING_DST).length, 3, "precondition: the model's binding reads three parameters");
        w = _newWrapper(model);
        _copyTheModelsConfig(w, model);
        bytes32[] memory none;
        bytes4[2] memory sels = [TRANSFER, TRANSFER_FROM];
        for (uint256 k; k < 2; ++k) {
            _appendTheModels(w, model, sels[k], 1);
            vm.prank(S);
            AtelierPolicyManager(MANAGER_DST).addPolicy(w, sels[k], BINDING_DST, none);
        }
        _plugAsOwner(w, MANAGER_DST);
    }

    function _newComposer(Gen memory g) internal returns (address) {
        ArrivalComposerFX.PivotConfig memory pivot =
            ArrivalComposerFX.PivotConfig({usd: MODEL_USD, feeEurUsd: 100, feeUsdSgd: 100});
        ArrivalComposerFX.ReturnConfig memory ret =
            ArrivalComposerFX.ReturnConfig({returnReceiver: g.returnReceiver, operator: S, surplusSink: S});
        ArrivalComposerFX.GuardConfig memory guard = ArrivalComposerFX.GuardConfig({
            quoteSigner: address(0),
            maxDeviationBps: 100,
            complianceAdmin: S,
            rescueDelay: 3600,
            minReturnReceiveGas: 1_380_000,
            minReturnComposeGas: 7_000_000
        });
        vm.prank(S);
        return address(
            new ArrivalComposerFX(
                ENDPOINT, g.adapter, g.wrapEur, g.wrapSgd, EURX_ARBITRUM, SGDX_ARBITRUM, MODEL_ROUTER, 100, pivot, ret, guard
            )
        );
    }

    /// A model adapter of the corridor's shape, built on the fork (R2b-6b): a manager of `managerOwner`, a copy of the
    /// reception wEURX (over EURX) plugged into it, one policy listed for that wrapper on both selectors, and a
    /// ComplianceOFTAdapter over that wrapper. The wrapper and the adapter are an account's of their own (the live
    /// model adapter is not S's either): from one fixture to the next only the manager's owner changes.
    struct ModelOnAManager {
        address manager;
        address policy;
        address wrap;
        address adapter;
    }

    function _modelAdapterOnAManagerOf(address managerOwner) internal returns (ModelOnAManager memory m) {
        address deployer = makeAddr("the model adapter's deployer");
        m.policy = address(new ForeignPolicy());
        m.manager = address(new AtelierPolicyManager(managerOwner, true));
        m.wrap = _newWrapperBy(deployer, WRAP_EUR);
        _listOn(m.manager, managerOwner, m.wrap, m.policy);
        _plugAsOwner(m.wrap, m.manager);
        vm.prank(deployer);
        m.adapter = address(new ComplianceOFTAdapter(m.wrap, ENDPOINT, deployer));
    }

    /// `policy` appended for `w` on both selectors of `manager`, with no parameter name, by the manager's owner.
    function _listOn(address manager, address managerOwner, address w, address policy) internal {
        bytes32[] memory none;
        vm.startPrank(managerOwner);
        AtelierPolicyManager(manager).addPolicy(w, TRANSFER, policy, none);
        AtelierPolicyManager(manager).addPolicy(w, TRANSFER_FROM, policy, none);
        vm.stopPrank();
    }

    /// Plugs `w` into the reused manager and puts `policy` at the head of one of its lists, as S.
    function _seedList(address w, bytes4 selector, address policy) internal {
        bytes32[] memory none;
        vm.startPrank(S);
        PolicyWrapperOZ4(w).setPolicyManager(MANAGER_DST);
        AtelierPolicyManager(MANAGER_DST).addPolicy(w, selector, policy, none);
        vm.stopPrank();
    }

    function _three() internal pure returns (address[] memory l) {
        l = new address[](3);
        l[0] = REQUIRED_DST;
        l[1] = BINDING_DST;
        l[2] = VALIDATOR_DST;
    }

    function _policies(address w, bytes4 selector) internal view returns (address[] memory) {
        return AtelierPolicyManager(MANAGER_DST).getPolicies(w, selector);
    }

    function _names(address w, bytes4 selector, address policy) internal view returns (bytes32[] memory) {
        return AtelierPolicyManager(MANAGER_DST).getPolicyParameterNames(w, selector, policy);
    }

    function _sameList(address[] memory got, address[] memory expected, string memory what) internal pure {
        assertEq(got.length, expected.length, string.concat(what, ": length"));
        for (uint256 i; i < expected.length; ++i) {
            assertEq(got[i], expected[i], string.concat(what, ": position ", vm.toString(i)));
        }
        assertSameList(got, expected, what);
    }

    function _eurx(address who) internal view returns (uint256) {
        return IOpenMintToken(EURX_ARBITRUM).balanceOf(who);
    }

    /// One digest of what the destination's old generation holds: lists, configurations, managers, the old adapter's
    /// control, admissions and reserve.
    function _oldGeneration() internal view returns (bytes32 h) {
        AtelierPolicyManager m = AtelierPolicyManager(MANAGER_DST);
        address[2] memory wraps = [WRAP_SGD, WRAP_EUR];
        for (uint256 i; i < 2; ++i) {
            h = keccak256(abi.encode(h, m.getPolicies(wraps[i], TRANSFER), m.getPolicies(wraps[i], TRANSFER_FROM)));
            h = keccak256(abi.encode(h, AtelierRequiredChecksPolicy(REQUIRED_DST).requiredChecks(wraps[i])));
            h = keccak256(abi.encode(h, AtelierEnvelopeBindingPolicy(BINDING_DST).binding(wraps[i])));
            h = keccak256(abi.encode(h, AtelierEnvelopeBindingPolicy(BINDING_DST).isRange(wraps[i])));
            h = keccak256(abi.encode(h, PolicyWrapperOZ4(wraps[i]).policyManager(), PolicyWrapperOZ4(wraps[i]).paused()));
        }
        ComplianceOFTAdapter a = ComplianceOFTAdapter(RECV_ADAPTER_EUR);
        h = keccak256(abi.encode(h, a.owner(), IEndpointDelegatesDest(ENDPOINT).delegates(RECV_ADAPTER_EUR)));
        h = keccak256(abi.encode(h, a.composers(COMPOSER_ARBITRUM_FX), _eurx(RECV_ADAPTER_EUR)));
    }

    // ═══ decoding ════════════════════════════════════════════════════════════════════════════════════

    function _contains(string memory haystack, string memory needle, string memory what) private pure {
        assertTrue(vm.contains(haystack, needle), string.concat(what, ": expected \"", needle, "\" in \"", haystack, "\""));
    }

    function _selector(bytes memory data) private pure returns (bytes4 s) {
        if (data.length >= 4) s = bytes4(data);
    }

    /// The text of a revert: Error(string) and forge's CheatcodeError(string) decoded, anything else as hex.
    function _reason(bytes memory data) private pure returns (string memory) {
        bytes4 selector = _selector(data);
        if (data.length >= 68 && (selector == bytes4(0x08c379a0) || selector == bytes4(0xeeaa9e6f))) {
            bytes memory body = new bytes(data.length - 4);
            for (uint256 i; i < body.length; ++i) {
                body[i] = data[i + 4];
            }
            return abi.decode(body, (string));
        }
        return data.length == 0 ? "" : vm.toString(data);
    }
}
