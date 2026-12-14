// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Vm, VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBase} from "./ForkBase.sol";
import {PolicyWrapperOZ4} from "../PolicyWrapperOZ4.sol";
import {AtelierPolicyManager, AtelierRequiredChecksPolicy, AtelierEnvelopeBindingPolicy} from "../AtelierPolicies.sol";
import {ComplianceOFTAdapter} from "../ComplianceOFTAdapter.sol";
import {ReturnReceiver} from "../ReturnReceiver.sol";
import {BeneficiaryMirrorGate} from "../BeneficiaryMirrorGate.sol";

/// The nine functions of test-layerzero/RedeploySource.s.sol (contract RedeploySource, built on
/// test-layerzero/RedeployBase.sol) as test-layerzero/run-step.mjs calls them: `forge script
/// test-layerzero/RedeploySource.s.sol:RedeploySource --sig '<function>()' --sender <S>`, every value in the
/// environment.
interface IRedeploySource {
    function wrapper() external;
    function gate() external;
    function admit() external;
    function adapter() external;
    function returnReceiver() external;
    function mirrorGate() external;
    function mirrorKeys() external;
    function beneficiaryGate() external;
    function bind() external;
}

interface IEndpointDelegatesSource {
    function delegates(address oapp) external view returns (address);
}

/// The getters of the arrival composer (test-layerzero/ArrivalComposerFX.sol) that tie it to the source side.
interface IArrivalComposerReads {
    function returnReceiver() external view returns (address);
    function adapter() external view returns (address);
    function wrapperSgd() external view returns (address);
}

/// Etched at forge's console address for the time of a run: keeps, in the environment, every line a script prints
/// with console.log(string) that starts with `POSE `, the lines update-tracker-set reads. forge prints the line as
/// usual; a cheatcode call changes no state, so it is allowed under the staticcall console.log makes.
contract PoseLineRecorder {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    string private constant LINES = "REDEPLOY_SOURCE_TEST_POSE_LINES";

    fallback() external {
        if (msg.data.length < 4 || bytes4(msg.data[:4]) != bytes4(keccak256("log(string)"))) return;
        string memory text = abi.decode(msg.data[4:], (string));
        bytes memory b = bytes(text);
        if (b.length < 5 || b[0] != "P" || b[1] != "O" || b[2] != "S" || b[3] != "E" || b[4] != " ") return;
        string memory seen = vm.envOr(LINES, string(""));
        vm.setEnv(LINES, bytes(seen).length == 0 ? text : string.concat(seen, "|", text));
    }
}

/// A policy the model never lists: installs and uninstalls without a word.
contract SourceForeignPolicy {
    function onInstall(bytes4) external {}
    function onUninstall(bytes4) external {}
}

/// Answers owner() and underlying() as a wrapper of S would, and decimals() so that an adapter can be built over it;
/// nothing else is right: no policyManager(), no list on any manager.
contract SourceWrapperImpostor {
    address public immutable owner;
    address public immutable underlying;
    uint8 public constant decimals = 18;

    constructor(address owner_, address underlying_) {
        owner = owner_;
        underlying = underlying_;
    }
}

/// The impostor plus the one thing it lacks for gate(): policyManager(), set by its owner.
contract SourceWrapperDouble is SourceWrapperImpostor {
    address public policyManager;

    constructor(address owner_, address underlying_) SourceWrapperImpostor(owner_, underlying_) {}

    function setPolicyManager(address manager) external {
        require(msg.sender == owner, "SourceWrapperDouble: not the owner");
        policyManager = manager;
    }
}

/// @notice Red tests of R2b-7, the source redeploy (plan section 3 "R2b-7", sections 4 and 5, section 6 steps 8 to 12,
///         14 to 16 and 23), on a fork of Ethereum Sepolia at the block pinned in ForkBase, and of the two points the
///         reviews of R2b-6 carried into the shared base (RedeployBase), on both chains. Each expected value is a
///         literal read on 2026-12-12 at the pinned blocks or copied from the trackers (the same literals as
///         PredecessorFacts.t.sol), or the model's own getter or storage word where the plan says "copied from the
///         model".
///
///         What these tests ask of the script (they drive it as run-step will):
///         - RedeploySource.s.sol holds contract RedeploySource, on RedeployBase, with wrapper(), gate(), admit(),
///           adapter(), returnReceiver(), mirrorGate(), mirrorKeys(), beneficiaryGate() and bind(), each taking every
///           value from the environment and the chain (a getter, or the model gate's storage), never envOr;
///         - SIGNER is the signer's address; each function requires block.chainid 11155111 and SIGNER equal to the
///           on-chain owner (or relayer) it writes for, and broadcasts as SIGNER (vm.startBroadcast(SIGNER));
///         - the variables, per function (run-step hands them, from the pin, the successors already recorded and the
///           discovery file), and nothing else: a test clears every other name before a run;
///             wrapper():         MODEL_WRAP, POSE_NAME
///             gate():            MODEL_WRAP, NEW_WRAP, COUNT
///             adapter():         MODEL_ADAPTER, NEW_WRAP, POSE_NAME
///             returnReceiver():  MODEL_RETURN_RECEIVER, NEW_ADAPTER, NEW_WRAP, POSE_NAME
///             admit():           ADAPTER, COMPOSER
///             mirrorGate():      MODEL_BENEFICIARY_GATE, NEW_WRAP_SGD, POSE_NAME
///             mirrorKeys():      MODEL_BENEFICIARY_GATE, NEW_BENEFICIARY_GATE, KEYS, THRESHOLDS
///             beneficiaryGate(): NEW_ADAPTER, NEW_BENEFICIARY_GATE, NEW_WRAP_SGD
///             bind():            MODEL_RETURN_RECEIVER, NEW_RETURN_RECEIVER, NEW_ADAPTER, NEW_WRAP, NEW_COMPOSER
///           KEYS: `<orgId>:<key>` pairs joined by commas, orgId a word of 64 hex digits, key an address, at least one
///           pair; THRESHOLDS: `<orgId>:<n>` pairs joined by commas, n a decimal number, set but possibly empty (the
///           model holds no threshold today). NEW_WRAP_SGD and NEW_COMPOSER are Arbitrum Sepolia addresses: they hold
///           no code on Sepolia, and the script cannot ask for any;
///         - every refusal comes before the broadcast sends anything and carries a reason that names the variable at
///           fault (the chain refusal names the chain required, 11155111);
///         - wrapper(), adapter(), returnReceiver() and mirrorGate() send exactly one CREATE and nothing else; gate(),
///           admit(), mirrorKeys() and beneficiaryGate() create nothing, set only what differs and send nothing on a
///           replay; bind() sends one transaction, once: an already-bound receiver is refused; no removePolicy, ever;
///         - mirrorGate(): the constructor's parameters are the model's getters, except arrivalWrapper = NEW_WRAP_SGD;
///           the check codes are read in the model's storage (slot 2 holds the length, the elements sit at
///           keccak(2)+i), short strings only: a long string of any length, an element no short string encodes, or
///           more than sixteen codes (the script's bound; the model holds three) is refused; model.relayer() is SIGNER;
///         - mirrorKeys(): each KEYS pair must be active on the model and each THRESHOLDS pair equal on the model; an
///           organisation of KEYS whose model threshold is not 0 must appear in THRESHOLDS; a pair written twice is
///           sent once; the model receives nothing;
///         - returnReceiver(): SIGNER owns the model receiver and NEW_ADAPTER, each on its own; NEW_ADAPTER wraps
///           NEW_WRAP, which is not the model receiver's wrapper();
///         - bind(): NEW_RETURN_RECEIVER is owned by SIGNER, its adapter() is NEW_ADAPTER, its wrapper() is NEW_WRAP,
///           its trustedComposer() is 0; NEW_COMPOSER is not zero and not the model receiver's trustedComposer(). The
///           Arbitrum side of that binding is run-step's precondition, not this script's.
///         - carried from R2b-6 (shared base, both chains):
///             A. adapter() requires NEW_WRAP to be what gate() leaves, against the model adapter's wrapper: owned by
///                SIGNER, plugged into the model's manager, on both selectors a non-empty prefix of the model wrapper's
///                list with the same parameter names. The refusal names NEW_WRAP;
///             B. gate() refuses by name a NEW_WRAP that does not answer policyManager().
///         - R2b-6b (2026-12-12), two hardenings of the irreversible bind side and one of the gate, each refused before
///           any write, the reason naming the variable at fault:
///             bind() refuses MODEL_RETURN_RECEIVER equal to NEW_RETURN_RECEIVER, and a MODEL_RETURN_RECEIVER whose
///             owner() is not SIGNER (as returnReceiver() requires), so that the old-composer check compares
///             NEW_COMPOSER with the trustedComposer() of the real model and not with that of any receiver;
///             beneficiaryGate() refuses a NEW_BENEFICIARY_GATE whose relayer() is not SIGNER (as mirrorKeys() does);
///           and, pinned (green on the reviewed script, each killed by a mutant): mirrorKeys() sends every threshold
///           before any key; mirrorGate()'s storage read-back refuses a model element whose bytes past its length are
///           not zero (a refusal on the simulated state, after the simulated CREATE: a script that reverts is never
///           broadcast).
///
///         A broadcast's transactions are counted as forge would send them: the CALLs and CREATEs whose caller is S
///         (or the SIGNER a test set) in the state diff of the run.
///
///         What a forge test cannot read under profile lz (fs_permissions, measured on forge 1.8.5) is the text of a
///         script or of the step tables: the committed names are literals here, and the envOr and removePolicy check
///         reads the compiled bytecode. A console line reaches neither the state diff nor vm.expectCall: the line
///         `POSE <name>=<address>` is read by a recorder etched at the console address for the time of a run. A step
///         that deploys prints exactly one, with its POSE_NAME and the address it created; any other run prints none.
///
///         The tests share the process environment (vm.setEnv): run them on one thread. A test that sees the
///         environment change under it fails and says so.
///
///         Run: FOUNDRY_PROFILE=lz PC_RPC_11155111=<archive RPC> PC_RPC_421614=<archive RPC>
///              forge test --match-path 'test-layerzero/fork/RedeploySource.t.sol' --threads 1
contract RedeploySourceTest is ForkBase {
    // The committed step tables: test-layerzero/run-step.mjs STEPS (src-wrap: script
    // 'test-layerzero/RedeploySource.s.sol:RedeploySource', sig 'wrapper()', creates 'WRAP_SRC') and
    // examples/corridor-fx/update-tracker-set.mjs STEPS (src-wrap, src-adapter, src-receiver, src-mirror-gate: script
    // 'RedeploySource.s.sol', fn wrapper, adapter, returnReceiver, mirrorGate; pose WRAP_SRC, SRC_ADAPTER_FX,
    // RETURN_RECEIVER, BENEFICIARY_GATE).
    string internal constant SCRIPT = "RedeploySource.s.sol:RedeploySource";
    string internal constant DEST_SCRIPT = "RedeployDest.s.sol:RedeployDest";
    string internal constant POSE_DURCIE = "PoseDurcie.s.sol:PoseDurcie";
    string internal constant LEASE = "REDEPLOY_SOURCE_TEST_LEASE";
    // The variable PoseLineRecorder keeps the POSE lines of a run in, joined by "|".
    string internal constant POSE_LINES = "REDEPLOY_SOURCE_TEST_POSE_LINES";

    // S: the previous deployer (deployments/560048.json "owner"), and the test Safe holding the old adapters.
    address internal constant PREVIOUS_DEPLOYER = 0x0012b89181499aA91ddc868828bf6025977A08f0;
    address internal constant TEST_SAFE = 0x1C3467fa81202766C949433b1131f2f3eA41B8B7;
    // LayerZero EndpointV2, same address on both chains (trackers, "lzEndpointV2"); Arbitrum Sepolia's endpoint id.
    address internal constant ENDPOINT = 0x6EDCE65403992e310A62460808c4b910D972f10f;
    uint32 internal constant ARBITRUM_EID = 40231;

    // Ethereum Sepolia, the predecessors and the reused contracts (trackers' source.contracts).
    address internal constant WRAP_SRC = 0x738DE4A03a18891e07Ff001323cA4d150d4B2C84;
    address internal constant SRC_ADAPTER_FX = 0x6ad8F75cfef4BA21499106acE487c3273902eD91;
    address internal constant RETURN_RECEIVER = 0xf17029e6129C3dAc1DE2663f3e8761ef45FE6Cc4;
    address internal constant BENEFICIARY_GATE = 0xE833f363AbB0f601eA3d0Fcbb871C1cC589f236B;
    address internal constant MANAGER_SRC = 0x9b4Abe496A3F387d2D7723915844C9bEF96C7a26;
    address internal constant ZK_POLICY_SRC = 0xE01A715f3C9bF529f50d93561ec9Ac369fe53376;
    address internal constant EURX_SEPOLIA = 0x9731D7b334612e71cf79D3bD37b5e94499cBa818;
    address internal constant REQUIRED_SRC = 0x650139Ae7041EB5f1ecaE9FfeA9fEDab6f4cCaeC;
    address internal constant BINDING_SRC = 0xB00C6179b72B5D47FaB2B0839d16c122F08E3627;
    address internal constant VALIDATOR_SRC = 0x6fC68FcA0f9FcAe4fCd3D2C36b5D05323EeF85f4;

    // Arbitrum Sepolia (trackers' destination.contracts): what the source models point to, and the destination stack
    // for the two points carried into the shared base.
    address internal constant WRAP_SGD = 0xd8b0f8795141a0B2736BeF452726A39d55638f40;
    address internal constant WRAP_EUR = 0x85711D76479fcB145Fa98de4322CA361b129BAe0;
    address internal constant RECV_ADAPTER_EUR = 0xbC2060BE78E637E16cD09a856dF2eE2534A59a80;
    address internal constant COMPOSER_ARBITRUM_FX = 0x36145Dd3E3b8f5dFa4b4044B1d80Ee5c5b9f356a;
    address internal constant SEAL_DST = 0x50656CE806dC4cC840cF1f849063a02427526FB1;
    address internal constant MANAGER_DST = 0x21AD6DC26A2F727A7b329cEB1279Ffe64e2AC269;
    address internal constant EURX_ARBITRUM = 0x939731bADd5c55070f563CD0a5293e835586C91F;
    address internal constant SGDX_ARBITRUM = 0x48660bD73791264D1cED1b3451e313a85d58c15b;
    address internal constant REQUIRED_DST = 0x125EbDCF73B39a8fb28DC49024d34083FC9eC9f3;
    address internal constant BINDING_DST = 0x481f3a553F5481553A6a8dA1D5708A4c91f9aD78;
    address internal constant VALIDATOR_DST = 0x73f7587bed5c0988dBA9513e61CACa2016edD98e;

    // The model gate's one mirrored key, read on 2026-12-12 by replaying KeyMirrored up to Sepolia block 12320970 (one
    // event, block 11939438, active; no ThresholdMirrored). The organisation is keccak256("node"), the ORG of
    // PoseDurcie.s.sol, which mirrored it.
    bytes32 internal constant MODEL_ORG = 0x7a7b069bdf427c3e6d24c2c55ccd9fe71f5d9a6088733138764bb52de1769157;
    address internal constant MODEL_MIRRORED_SIGNER = 0x1D1826627D481020cd765455b40C94918d070b82;

    // The model gate's check codes as its storage holds them at that block: slot 2 is the length, the elements sit at
    // keccak256(2) + i, each a short string (its bytes, then twice its length in the last byte).
    uint256 internal constant CODES_SLOT = 2;
    uint256 internal constant CODES_BASE = 0x405787fa12a823e0f2b7631cc41b3ba8828b3321ca811111fa75cd3aa3bb5ace;
    bytes32 internal constant CODE_WORD_0 = 0x637573746f6d65722d6475652d64696c6967656e63650000000000000000002c;
    bytes32 internal constant CODE_WORD_1 = 0x73616e6374696f6e732d73637265656e696e6700000000000000000000000026;
    bytes32 internal constant CODE_WORD_2 = 0x7472616e73616374696f6e2d7468726573686f6c64000000000000000000002a;

    bytes4 internal constant TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 internal constant TRANSFER_FROM = 0x23b872dd; // transferFrom(address,address,uint256)
    bytes4 internal constant REMOVE_POLICY = 0x1dea3a26; // removePolicy(address,bytes4,address)
    bytes4 internal constant ADD_POLICY = 0x324616cd; // addPolicy(address,bytes4,address,bytes32[])
    bytes4 internal constant ADD_POLICY_AT = 0xce5b24ba; // addPolicyAt(address,bytes4,address,bytes32[],uint256)
    bytes4 internal constant SET_COMPOSER = 0xe77b36b7; // setComposer(address,bool)
    bytes4 internal constant SET_POLICY_MANAGER = 0xadde41e1; // setPolicyManager(address)
    bytes4 internal constant BIND_COMPOSER = 0x7eb38345; // bindComposer(address)
    bytes4 internal constant SET_BENEFICIARY_GATE = 0xbcb3a7cf; // setBeneficiaryGate(address)
    bytes4 internal constant MIRROR_KEY = 0x2ad6c4c2; // mirrorKey(bytes32,address,bool)
    bytes4 internal constant MIRROR_THRESHOLD = 0xfa6bd302; // mirrorThreshold(bytes32,uint256)
    bytes32 internal constant POLICY_ADDED = keccak256("PolicyAdded(address,bytes4,address,uint256)");
    bytes32 internal constant COMPOSER_SET = keccak256("ComposerSet(address,bool)");
    bytes32 internal constant KEY_MIRRORED = keccak256("KeyMirrored(bytes32,address,bool)");
    bytes32 internal constant THRESHOLD_MIRRORED = keccak256("ThresholdMirrored(bytes32,uint256)");
    bytes32 internal constant GATE_SET = keccak256("BeneficiaryGateSet(address)");

    /// What a run of one script function sent, as forge would broadcast it.
    struct Run {
        bool ok;
        string reason;
        uint256 creates; // CREATEs whose caller is the signer
        uint256 calls; // CALLs whose caller is the signer
        address created; // the last contract the signer created
        uint256 appends; // addPolicy or addPolicyAt among the signer's calls
        uint256 removes; // removePolicy calls, whoever the caller and the target
        uint256 logs; // events emitted
        uint256 policyAdded; // PolicyAdded events
        uint256 composerSet; // ComposerSet events
        uint256 keyMirrored; // KeyMirrored events
        uint256 thresholdMirrored; // ThresholdMirrored events
        uint256 gateSet; // BeneficiaryGateSet events
        uint256 poseLines; // console lines starting with `POSE `
        string pose; // those lines, joined by "|"
        address[16] targets; // the targets of the signer's calls, in order
        bytes4[16] selectors; // and their selectors
    }

    /// The reused policy stack of one chain.
    struct Stack {
        address manager;
        address required;
        address binding;
        address validator;
    }

    /// A new source generation, built in the test (the setup of the steps that read successors).
    struct Gen {
        address wrap; // the new source wEURX, gated like the model's first three
        address adapter; // the new source adapter, over wrap
        address receiver; // the new return receiver, over adapter and wrap, not bound
        address gate; // the new beneficiary gate, for wrapSgd
        address wrapSgd; // the new wSGDX on Arbitrum Sepolia: no code on Sepolia
        address composer; // the new composer on Arbitrum Sepolia: no code on Sepolia
    }

    /// The shapes of a NEW_WRAP that is not gated like the model (_shapeRefused).
    uint256 internal constant SHAPES = 5;

    uint256 private leaseCount;
    string private lease;
    address private signerInEnv;
    bytes private recorderCode;

    function setUp() public override {
        super.setUp();
        assertEq(SET_COMPOSER, bytes4(keccak256("setComposer(address,bool)")), "selector of setComposer");
        assertEq(SET_POLICY_MANAGER, bytes4(keccak256("setPolicyManager(address)")), "selector of setPolicyManager");
        assertEq(REMOVE_POLICY, bytes4(keccak256("removePolicy(address,bytes4,address)")), "selector of removePolicy");
        assertEq(ADD_POLICY, bytes4(keccak256("addPolicy(address,bytes4,address,bytes32[])")), "selector of addPolicy");
        assertEq(
            ADD_POLICY_AT,
            bytes4(keccak256("addPolicyAt(address,bytes4,address,bytes32[],uint256)")),
            "selector of addPolicyAt"
        );
        assertEq(BIND_COMPOSER, bytes4(keccak256("bindComposer(address)")), "selector of bindComposer");
        assertEq(
            SET_BENEFICIARY_GATE, bytes4(keccak256("setBeneficiaryGate(address)")), "selector of setBeneficiaryGate"
        );
        assertEq(MIRROR_KEY, bytes4(keccak256("mirrorKey(bytes32,address,bool)")), "selector of mirrorKey");
        assertEq(MIRROR_THRESHOLD, bytes4(keccak256("mirrorThreshold(bytes32,uint256)")), "mirrorThreshold's selector");
        assertEq(
            CODES_BASE, uint256(keccak256(abi.encode(CODES_SLOT))), "the first element of a dynamic array at slot 2"
        );
        assertEq(MODEL_ORG, keccak256("node"), "the organisation of the model gate's key");
        assertEq(S, PREVIOUS_DEPLOYER, "S, read as the source manager's owner()");
        recorderCode = address(new PoseLineRecorder()).code;
    }

    // ═══ the committed names ═════════════════════════════════════════════════════════════════════════

    /// The step tables name RedeploySource.s.sol:RedeploySource and, for its four CREATE steps, wrapper(), adapter(),
    /// returnReceiver() and mirrorGate(); the five other steps of this unit call gate(), admit(), mirrorKeys(),
    /// beneficiaryGate() and bind(). The compiled contract dispatches each of the nine.
    function test_StepTables_TheCompiledScriptHoldsTheNineFunctions() public {
        selectSepolia();
        address script = _script();
        string[9] memory signatures = [
            "wrapper()",
            "gate()",
            "adapter()",
            "returnReceiver()",
            "admit()",
            "mirrorGate()",
            "mirrorKeys()",
            "beneficiaryGate()",
            "bind()"
        ];
        bytes memory code = script.code;
        for (uint256 i; i < signatures.length; ++i) {
            bytes4[] memory one = new bytes4[](1);
            one[0] = bytes4(keccak256(bytes(signatures[i])));
            (bool found,) = _holdsAny(code, one);
            assertTrue(found, string.concat(SCRIPT, " dispatches ", signatures[i]));
        }
        assertEq(
            IRedeploySource.returnReceiver.selector,
            bytes4(keccak256("returnReceiver()")),
            "src-receiver: fn returnReceiver"
        );
        assertEq(
            IRedeploySource.mirrorGate.selector, bytes4(keccak256("mirrorGate()")), "src-mirror-gate: fn mirrorGate"
        );
    }

    /// Control, passes today: the POSE names these tests hand (POSE_NAME) are the pin's successor names of chain
    /// 11155111, and the two values the source takes from the other chain have a successor name on chain 421614.
    function test_Control_ThePinHoldsTheSuccessorNamesTheSourceStepsRecord() public view {
        string memory pin = vm.readFile(PIN_FILE);
        string[] memory sepolia = vm.parseJsonKeys(pin, ".successor.11155111");
        string[] memory arbitrum = vm.parseJsonKeys(pin, ".successor.421614");
        string[4] memory created = ["WRAP_SRC", "SRC_ADAPTER_FX", "RETURN_RECEIVER", "BENEFICIARY_GATE"];
        for (uint256 i; i < created.length; ++i) {
            assertTrue(_among(sepolia, created[i]), string.concat("the pin's successors of 11155111: ", created[i]));
            assertEq(
                predecessor(SEPOLIA, created[i]) != address(0),
                true,
                string.concat("the pin holds a predecessor ", created[i])
            );
        }
        assertTrue(_among(arbitrum, "WRAP_SGD"), "the pin's successors of 421614 hold WRAP_SGD (NEW_WRAP_SGD)");
        assertTrue(
            _among(arbitrum, "COMPOSER_ARBITRUM_FX"),
            "the pin's successors of 421614 hold COMPOSER_ARBITRUM_FX (NEW_COMPOSER)"
        );
        assertEq(predecessor(SEPOLIA, "WRAP_SRC"), WRAP_SRC, "predecessor WRAP_SRC");
        assertEq(predecessor(SEPOLIA, "SRC_ADAPTER_FX"), SRC_ADAPTER_FX, "predecessor SRC_ADAPTER_FX");
        assertEq(predecessor(SEPOLIA, "RETURN_RECEIVER"), RETURN_RECEIVER, "predecessor RETURN_RECEIVER");
        assertEq(predecessor(SEPOLIA, "BENEFICIARY_GATE"), BENEFICIARY_GATE, "predecessor BENEFICIARY_GATE");
    }

    /// The plan's grep, on what forge compiles: the script's creation code (RedeployBase's included) carries the
    /// selector of no vm.envOr overload and no removePolicy.
    function test_NoEnvOrAndNoRemovePolicy_InTheCompiledSourceScript() public view {
        bytes memory code = _creationCode(SCRIPT, "test-layerzero/RedeploySource.s.sol with contract RedeploySource");
        (bool envOr, bytes4 which) = _holdsAny(code, _envOrSelectors());
        assertFalse(envOr, string.concat(SCRIPT, " calls vm.envOr (selector ", vm.toString(bytes32(which)), ")"));
        bytes4[] memory remove = new bytes4[](1);
        remove[0] = REMOVE_POLICY;
        (bool removes,) = _holdsAny(code, remove);
        assertFalse(removes, string.concat(SCRIPT, " calls removePolicy"));
    }

    /// Control, passes today: the same reading finds envOr and removePolicy where they are (PoseDurcie.s.sol, the
    /// 2026-10-18 path), and finds none in the reviewed destination script.
    function test_Control_TheBytecodeReading_FindsEnvOrAndRemovePolicyInPoseDurcie_NoneInRedeployDest() public view {
        bytes memory old = _creationCode(POSE_DURCIE, "test-layerzero/PoseDurcie.s.sol");
        (bool envOr,) = _holdsAny(old, _envOrSelectors());
        assertTrue(envOr, "PoseDurcie calls vm.envOr");
        bytes4[] memory remove = new bytes4[](1);
        remove[0] = REMOVE_POLICY;
        (bool removes,) = _holdsAny(old, remove);
        assertTrue(removes, "PoseDurcie calls removePolicy");
        bytes memory dest = _creationCode(DEST_SCRIPT, "test-layerzero/RedeployDest.s.sol");
        (envOr,) = _holdsAny(dest, _envOrSelectors());
        assertFalse(envOr, "RedeployDest calls no vm.envOr");
        (removes,) = _holdsAny(dest, remove);
        assertFalse(removes, "RedeployDest calls no removePolicy");
    }

    // ═══ wrapper() (inherited): src-wrap ═════════════════════════════════════════════════════════════

    function test_Wrapper_OneCreateBySAtItsNonce_CopiesTheModel() public {
        selectSepolia();
        address script = _script();
        bytes32 old = _oldGeneration();
        uint64 nonce = vm.getNonce(S);
        _envWrapper(S, WRAP_SRC, "WRAP_SRC");
        Run memory r = _run(script, IRedeploySource.wrapper.selector);
        _succeeded(r, "wrapper()");
        _oneCreateOnly(r, "wrapper()");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the wrapper is S's CREATE at S's nonce");
        _posed(r, "WRAP_SRC", "wrapper()");
        _isTheModelsCopy(r.created);
        assertEq(PolicyWrapperOZ4(r.created).policyManager(), address(0), "no manager yet (gate() sets it)");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
    }

    function test_Wrapper_WrongSignerOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        _envWrapper(makeAddr("not the owner"), WRAP_SRC, "WRAP_SRC");
        _refusedNaming(
            _run(script, IRedeploySource.wrapper.selector), "SIGNER", "wrapper() with a SIGNER that owns nothing"
        );
        _envWrapper(S, WRAP_SRC, "WRAP_SRC");
        _eachMissingVariableRefused(
            script, IRedeploySource.wrapper.selector, _list("SIGNER", "MODEL_WRAP", "POSE_NAME"), "wrapper()"
        );
        _envWrapper(S, makeAddr("no contract here"), "WRAP_SRC");
        _refusedNaming(
            _run(script, IRedeploySource.wrapper.selector), "MODEL_WRAP", "wrapper() with a MODEL_WRAP without code"
        );
        _envWrapper(S, WRAP_SRC, "wrap_src");
        _refusedNaming(
            _run(script, IRedeploySource.wrapper.selector),
            "POSE_NAME",
            "wrapper() with a POSE_NAME update-tracker-set cannot read"
        );
    }

    // ═══ gate() (inherited): src-gate ════════════════════════════════════════════════════════════════

    function test_Gate_CopiesTheModelsFirstThree_PlugsLast_ThenReplayMakesNoCall() public {
        selectSepolia();
        address script = _script();
        address w = _newWrapperBy(S, WRAP_SRC);
        bytes32 old = _oldGeneration();
        _envGate(S, WRAP_SRC, w, 3);
        Run memory r = _run(script, IRedeploySource.gate.selector);
        _succeeded(r, "gate(), COUNT 3");
        assertEq(r.creates, 0, "gate() creates nothing");
        assertEq(r.removes, 0, "gate() calls no removePolicy");
        assertEq(r.policyAdded, 6, "gate() appends three policies for each of the two selectors");
        assertEq(r.appends, 6, "six appends among S's transactions");
        _onlyGateTargets(r, w, _src());
        _plugIsLast(r, w, "gate()");
        _noPoseLine(r, "gate()");
        assertEq(PolicyWrapperOZ4(w).policyManager(), MANAGER_SRC, "the new wEURX's manager is the reused manager");
        _listIs(_src(), w, "new source wEURX");
        _listIsTheModelsFirst(_src(), w, WRAP_SRC, 3, "new source wEURX");
        _configIsTheModels(_src(), w, WRAP_SRC, false, "new source wEURX");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");

        _envGate(S, WRAP_SRC, w, 3);
        Run memory again = _run(script, IRedeploySource.gate.selector);
        _sendsNothing(again, "second gate()");
        _listIs(_src(), w, "new source wEURX after a replay");
    }

    /// COUNT must be the model's longest prefix of policies gate() recognises: three (required checks, binding,
    /// validator; the fourth of the source wEURX is the sanctions policy, the fifth the vLEI policy).
    function test_Gate_CountOtherThanThree_RefusedNamingCount_ThenThreeAccepted() public {
        selectSepolia();
        address script = _script();
        address w = _newWrapperBy(S, WRAP_SRC);
        uint256[5] memory counts = [uint256(1), 2, 4, 5, 6];
        for (uint256 i; i < counts.length; ++i) {
            string memory what = string.concat("gate() with COUNT ", vm.toString(counts[i]));
            _envGate(S, WRAP_SRC, w, counts[i]);
            _refusedNaming(_run(script, IRedeploySource.gate.selector), "COUNT", what);
            assertEq(PolicyWrapperOZ4(w).policyManager(), address(0), string.concat(what, ": NEW_WRAP not plugged in"));
            assertEq(
                _policies(MANAGER_SRC, w, TRANSFER).length, 0, string.concat(what, ": nothing appended for transfer")
            );
            assertEq(
                _policies(MANAGER_SRC, w, TRANSFER_FROM).length,
                0,
                string.concat(what, ": nothing appended for transferFrom")
            );
        }
        _envGate(S, WRAP_SRC, w, 3);
        _succeeded(_run(script, IRedeploySource.gate.selector), "gate() with COUNT 3");
        _listIs(_src(), w, "new source wEURX after COUNT 3");
    }

    function test_Gate_WrongSignerOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        address w = _newWrapperBy(S, WRAP_SRC);
        _envGate(makeAddr("not the owner"), WRAP_SRC, w, 3);
        _refusedNaming(_run(script, IRedeploySource.gate.selector), "SIGNER", "gate() with a SIGNER that owns nothing");
        _envGate(S, WRAP_SRC, w, 3);
        _eachMissingVariableRefused(
            script, IRedeploySource.gate.selector, _list("SIGNER", "MODEL_WRAP", "NEW_WRAP", "COUNT"), "gate()"
        );
        assertEq(_policies(MANAGER_SRC, w, TRANSFER).length, 0, "nothing appended");
    }

    // ── carried item B: gate() names a NEW_WRAP that does not answer policyManager() ─────────────────

    /// B, on the source: a contract answering owner() = S and underlying() = EURX, and no policyManager(), is refused
    /// before any write, the reason naming NEW_WRAP.
    function test_Gate_NewWrapNotAnsweringPolicyManager_RefusedNamingNewWrap() public {
        selectSepolia();
        address script = _script();
        address impostor = address(new SourceWrapperImpostor(S, EURX_SEPOLIA));
        _envGate(S, WRAP_SRC, impostor, 3);
        _refusedNaming(
            _run(script, IRedeploySource.gate.selector),
            "NEW_WRAP",
            "gate() over a contract that answers no policyManager()"
        );
        assertEq(_policies(MANAGER_SRC, impostor, TRANSFER).length, 0, "nothing appended for transfer");
        assertEq(_policies(MANAGER_SRC, impostor, TRANSFER_FROM).length, 0, "nothing appended for transferFrom");
    }

    /// B, on the destination, where the script exists: today the refusal is a bare revert, with no reason.
    function test_Gate_Dest_NewWrapNotAnsweringPolicyManager_RefusedNamingNewWrap() public {
        selectArbitrum();
        address script = _destScript();
        address impostor = address(new SourceWrapperImpostor(S, SGDX_ARBITRUM));
        _envGate(S, WRAP_SGD, impostor, 3);
        _refusedNaming(
            _run(script, IRedeploySource.gate.selector),
            "NEW_WRAP",
            "RedeployDest.gate() over a contract that answers no policyManager()"
        );
        assertEq(_policies(MANAGER_DST, impostor, TRANSFER).length, 0, "nothing appended for transfer");
        assertEq(_policies(MANAGER_DST, impostor, TRANSFER_FROM).length, 0, "nothing appended for transferFrom");
    }

    /// Control beside B, passes today: the same contract with a policyManager() its owner sets is gated like any
    /// wrapper. What B refuses is the missing getter, nothing else about the double.
    function test_Control_Gate_Dest_TheSameContractAnsweringPolicyManager_IsGated() public {
        selectArbitrum();
        address script = _destScript();
        address double = address(new SourceWrapperDouble(S, SGDX_ARBITRUM));
        _envGate(S, WRAP_SGD, double, 3);
        Run memory r = _run(script, IRedeploySource.gate.selector);
        _succeeded(r, "RedeployDest.gate() over a contract that answers policyManager()");
        assertEq(r.policyAdded, 6, "six appends");
        assertEq(SourceWrapperDouble(double).policyManager(), MANAGER_DST, "plugged into the reused manager");
        _listIs(_dst(), double, "the double");
    }

    // ═══ adapter(): src-adapter ══════════════════════════════════════════════════════════════════════

    function test_Adapter_OneCreate_BornOwnedBySWithSAsDelegate_NoPeerNoGateNoComposer() public {
        selectSepolia();
        address script = _script();
        address w = _newGatedWrapper(_src(), WRAP_SRC);
        bytes32 old = _oldGeneration();
        uint64 nonce = vm.getNonce(S);
        _envAdapter(S, SRC_ADAPTER_FX, w, "SRC_ADAPTER_FX");
        _poisonOldScriptNames();
        Run memory r = _run(script, IRedeploySource.adapter.selector);
        _succeeded(r, "adapter()");
        _oneCreateOnly(r, "adapter()");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the adapter is S's CREATE at S's nonce");
        _posed(r, "SRC_ADAPTER_FX", "adapter()");
        ComplianceOFTAdapter a = ComplianceOFTAdapter(r.created);
        assertEq(a.owner(), S, "the new adapter is born owned by S");
        assertEq(IEndpointDelegatesSource(ENDPOINT).delegates(r.created), S, "S is the new adapter's delegate");
        assertEq(address(a.endpoint()), ENDPOINT, "endpoint");
        assertEq(
            address(a.endpoint()), address(ComplianceOFTAdapter(SRC_ADAPTER_FX).endpoint()), "endpoint, the model's"
        );
        assertEq(a.policyWrapper(), w, "the new adapter wraps NEW_WRAP");
        assertEq(a.token(), w, "token() is NEW_WRAP");
        assertEq(a.underlyingToken(), EURX_SEPOLIA, "the locked underlying is EURX");
        assertEq(a.underlyingToken(), ComplianceOFTAdapter(SRC_ADAPTER_FX).underlyingToken(), "the model's underlying");
        assertEq(a.peers(ARBITRUM_EID), bytes32(0), "no peer yet (WireLZ sets it)");
        assertEq(a.beneficiaryGate(), address(0), "no beneficiary gate yet (beneficiaryGate() sets it)");
        assertFalse(a.composers(RETURN_RECEIVER), "the old return receiver is not admitted");
        assertEq(ComplianceOFTAdapter(SRC_ADAPTER_FX).owner(), TEST_SAFE, "the old adapter stays the test Safe's");
        assertEq(
            IEndpointDelegatesSource(ENDPOINT).delegates(SRC_ADAPTER_FX), TEST_SAFE, "the old delegate stays the Safe"
        );
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
    }

    /// Carried item A, on the source: nothing later proves the adapter's wrapper is gated, and the adapter keeps it
    /// for good. The copy wrapper() makes, never gated, is refused before any write, the reason naming NEW_WRAP; so
    /// is a contract that answers owner(), underlying() and decimals() only.
    function test_Adapter_UngatedNewWrap_RefusedNamingNewWrap() public {
        selectSepolia();
        address script = _script();
        _envWrapper(S, WRAP_SRC, "WRAP_SRC");
        Run memory made = _run(script, IRedeploySource.wrapper.selector);
        _succeeded(made, "wrapper(), the copy left ungated");
        assertEq(PolicyWrapperOZ4(made.created).owner(), S, "precondition: the copy is S's");
        assertEq(PolicyWrapperOZ4(made.created).underlying(), EURX_SEPOLIA, "precondition: the copy holds EURX");
        _adapterRefusedNamingNewWrap(
            script, SRC_ADAPTER_FX, made.created, "adapter() over an ungated wEURX made by wrapper()"
        );
        address impostor = address(new SourceWrapperImpostor(S, EURX_SEPOLIA));
        _adapterRefusedNamingNewWrap(
            script, SRC_ADAPTER_FX, impostor, "adapter() over a contract answering only owner and underlying"
        );
    }

    /// A, each clause on the source: plugged into another manager; gated for one selector only; a list that is not a
    /// prefix of the model wrapper's; the binding listed without the model's parameter names.
    function test_Adapter_NewWrapNotGatedLikeTheModel_RefusedNamingNewWrap() public {
        selectSepolia();
        address script = _script();
        for (uint256 shape; shape < SHAPES; ++shape) {
            _shapeRefused(script, _src(), SRC_ADAPTER_FX, WRAP_SRC, shape, "adapter()");
        }
    }

    /// Beside A: the rule is "a prefix of the model wrapper's list", not "the model's first three". A new wEURX
    /// holding the model's first four (the sanctions policy, as src-sanctions appends it at runbook step 13) is
    /// accepted: one CREATE over it.
    function test_Adapter_NewWrapHoldingTheModelsFirstFour_Accepted() public {
        selectSepolia();
        address script = _script();
        address w = _newWrapperBy(S, WRAP_SRC);
        _gateLikeTheModel(_src(), w, WRAP_SRC, 4);
        assertEq(_policies(MANAGER_SRC, w, TRANSFER)[3], ZK_POLICY_SRC, "precondition: the fourth is ZK_POLICY_SRC");
        _envAdapter(S, SRC_ADAPTER_FX, w, "SRC_ADAPTER_FX");
        Run memory r = _run(script, IRedeploySource.adapter.selector);
        _succeeded(r, "adapter() over a wEURX holding the model's first four");
        _oneCreateOnly(r, "adapter() over a wEURX holding the model's first four");
        assertEq(ComplianceOFTAdapter(r.created).policyWrapper(), w, "the new adapter wraps NEW_WRAP");
    }

    function test_Adapter_WrongSignerMissingVariableTheOldWrapperOrAnotherUnderlying_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        address w = _newGatedWrapper(_src(), WRAP_SRC);
        _envAdapter(makeAddr("not the owner"), SRC_ADAPTER_FX, w, "SRC_ADAPTER_FX");
        _refusedNaming(
            _run(script, IRedeploySource.adapter.selector), "SIGNER", "adapter() with a SIGNER that owns nothing"
        );
        _envAdapter(S, SRC_ADAPTER_FX, w, "SRC_ADAPTER_FX");
        _eachMissingVariableRefused(
            script,
            IRedeploySource.adapter.selector,
            _list("SIGNER", "MODEL_ADAPTER", "NEW_WRAP", "POSE_NAME"),
            "adapter()"
        );
        _envAdapter(S, SRC_ADAPTER_FX, WRAP_SRC, "SRC_ADAPTER_FX");
        _refusedNaming(
            _run(script, IRedeploySource.adapter.selector), "NEW_WRAP", "adapter() over the model adapter's own wrapper"
        );
        // gated like the model, S's, over a token that is not the model adapter's
        vm.prank(S);
        address other =
            address(new PolicyWrapperOZ4(IERC20(makeAddr("another token")), "Policy Wrapper wEURX", "wEURX", 18));
        _gateLikeTheModel(_src(), other, WRAP_SRC, 3);
        _envAdapter(S, SRC_ADAPTER_FX, other, "SRC_ADAPTER_FX");
        _refusedNaming(
            _run(script, IRedeploySource.adapter.selector), "NEW_WRAP", "adapter() over a wrapper of another underlying"
        );
    }

    // ── carried item A on the destination, where the script exists ───────────────────────────────────

    /// A: today RedeployDest.adapter() builds an adapter over the copy wrapper() makes, never gated.
    function test_Adapter_Dest_UngatedCopyMadeByWrapper_RefusedNamingNewWrap() public {
        selectArbitrum();
        address script = _destScript();
        _envWrapper(S, WRAP_EUR, "WRAP_EUR");
        Run memory made = _run(script, IRedeploySource.wrapper.selector);
        _succeeded(made, "RedeployDest.wrapper(), the copy left ungated");
        assertEq(PolicyWrapperOZ4(made.created).owner(), S, "precondition: the copy is S's");
        assertEq(PolicyWrapperOZ4(made.created).underlying(), EURX_ARBITRUM, "precondition: the copy holds EURX");
        _adapterRefusedNamingNewWrap(
            script, RECV_ADAPTER_EUR, made.created, "RedeployDest.adapter() over an ungated wEURX made by wrapper()"
        );
    }

    /// A: a contract answering owner() = S, underlying() = EURX and decimals(), and nothing else right.
    function test_Adapter_Dest_WrapperAnsweringOnlyOwnerAndUnderlying_RefusedNamingNewWrap() public {
        selectArbitrum();
        address script = _destScript();
        address impostor = address(new SourceWrapperImpostor(S, EURX_ARBITRUM));
        _adapterRefusedNamingNewWrap(
            script,
            RECV_ADAPTER_EUR,
            impostor,
            "RedeployDest.adapter() over a contract answering only owner and underlying"
        );
    }

    /// A, policyManager(): a wrapper of S plugged into another manager, while the model's manager lists the model's
    /// three for it: its transfers would be screened by the other manager, never by those lists.
    function test_Adapter_Dest_WrapperPluggedIntoAnotherManager_RefusedNamingNewWrap() public {
        selectArbitrum();
        _shapeRefused(_destScript(), _dst(), RECV_ADAPTER_EUR, WRAP_EUR, 0, "RedeployDest.adapter()");
    }

    /// A, both selectors: gated for transfer only, transferFrom (what the adapter calls) runs no policy.
    function test_Adapter_Dest_WrapperGatedForTransferOnly_RefusedNamingNewWrap() public {
        selectArbitrum();
        _shapeRefused(_destScript(), _dst(), RECV_ADAPTER_EUR, WRAP_EUR, 1, "RedeployDest.adapter()");
    }

    /// A, both selectors: gated for transferFrom only.
    function test_Adapter_Dest_WrapperGatedForTransferFromOnly_RefusedNamingNewWrap() public {
        selectArbitrum();
        _shapeRefused(_destScript(), _dst(), RECV_ADAPTER_EUR, WRAP_EUR, 2, "RedeployDest.adapter()");
    }

    /// A, prefix: [required checks, binding, a foreign policy] starts as the model wrapper's list, then holds a
    /// policy the model never lists.
    function test_Adapter_Dest_WrapperListingAForeignPolicy_RefusedNamingNewWrap() public {
        selectArbitrum();
        _shapeRefused(_destScript(), _dst(), RECV_ADAPTER_EUR, WRAP_EUR, 3, "RedeployDest.adapter()");
    }

    /// A, parameter names: [required checks, binding appended without its three names].
    function test_Adapter_Dest_WrapperWithANamelessBinding_RefusedNamingNewWrap() public {
        selectArbitrum();
        _shapeRefused(_destScript(), _dst(), RECV_ADAPTER_EUR, WRAP_EUR, 4, "RedeployDest.adapter()");
    }

    /// Control beside A, passes today: over a NEW_WRAP gated like the model adapter's wrapper, adapter() sends its one
    /// CREATE and prints its one POSE line (which also shows the recorder reads a line the reviewed script prints).
    function test_Control_Adapter_Dest_GatedNewWrap_Accepted() public {
        selectArbitrum();
        address script = _destScript();
        address w = _newGatedWrapper(_dst(), WRAP_EUR);
        uint64 nonce = vm.getNonce(S);
        _envAdapter(S, RECV_ADAPTER_EUR, w, "RECV_ADAPTER_EUR");
        Run memory r = _run(script, IRedeploySource.adapter.selector);
        _succeeded(r, "RedeployDest.adapter() over a gated wEURX");
        _oneCreateOnly(r, "RedeployDest.adapter() over a gated wEURX");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the adapter is S's CREATE at S's nonce");
        _posed(r, "RECV_ADAPTER_EUR", "RedeployDest.adapter() over a gated wEURX");
        assertEq(ComplianceOFTAdapter(r.created).policyWrapper(), w, "the new adapter wraps NEW_WRAP");
    }

    // ═══ returnReceiver(): src-receiver ══════════════════════════════════════════════════════════════

    function test_ReturnReceiver_OneCreate_GettersMapped_OwnedByS_NotBound() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        bytes32 old = _oldGeneration();
        uint64 nonce = vm.getNonce(S);
        _envReceiver(S, RETURN_RECEIVER, g.adapter, g.wrap, "RETURN_RECEIVER");
        _poisonOldScriptNames();
        Run memory r = _run(script, IRedeploySource.returnReceiver.selector);
        _succeeded(r, "returnReceiver()");
        _oneCreateOnly(r, "returnReceiver()");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the receiver is S's CREATE at S's nonce");
        _posed(r, "RETURN_RECEIVER", "returnReceiver()");
        ReturnReceiver rr = ReturnReceiver(r.created);
        assertEq(rr.endpoint(), ENDPOINT, "endpoint");
        assertEq(rr.endpoint(), ReturnReceiver(RETURN_RECEIVER).endpoint(), "endpoint, the model receiver's");
        assertEq(address(rr.adapter()), g.adapter, "adapter: NEW_ADAPTER");
        assertEq(address(rr.wrapper()), g.wrap, "wrapper: NEW_WRAP");
        assertEq(rr.owner(), S, "the new receiver's owner is S");
        assertEq(rr.trustedComposer(), address(0), "not bound (bind() does it, once)");
        assertFalse(
            ComplianceOFTAdapter(g.adapter).composers(r.created), "returnReceiver() does not admit (admit() does)"
        );
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
    }

    /// The two mapped values are a pair of the new generation: NEW_ADAPTER wraps NEW_WRAP, and neither is the model
    /// receiver's.
    function test_ReturnReceiver_AdapterAndWrapperThatAreNotANewPair_Refused() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        address otherWrap = _newGatedWrapper(_src(), WRAP_SRC);

        _envReceiver(S, RETURN_RECEIVER, g.wrap, g.adapter, "RETURN_RECEIVER");
        _refusedBeforeAnyWrite(
            _run(script, IRedeploySource.returnReceiver.selector),
            "returnReceiver() with the adapter and the wrapper swapped"
        );

        _envReceiver(S, RETURN_RECEIVER, _adapterOver(otherWrap), g.wrap, "RETURN_RECEIVER");
        _refusedNaming(
            _run(script, IRedeploySource.returnReceiver.selector),
            "NEW_ADAPTER",
            "returnReceiver() with a NEW_ADAPTER over another wrapper"
        );

        _envReceiver(S, RETURN_RECEIVER, SRC_ADAPTER_FX, g.wrap, "RETURN_RECEIVER");
        _refusedNaming(
            _run(script, IRedeploySource.returnReceiver.selector),
            "NEW_ADAPTER",
            "returnReceiver() over the old adapter"
        );

        // an adapter S builds over the old wEURX: a consistent pair, of the old generation
        _envReceiver(S, RETURN_RECEIVER, _adapterOver(WRAP_SRC), WRAP_SRC, "RETURN_RECEIVER");
        _refusedNaming(
            _run(script, IRedeploySource.returnReceiver.selector), "NEW_WRAP", "returnReceiver() over the old wEURX"
        );
    }

    /// SIGNER must be the model receiver's owner(): a model another account deployed, everything else as a run that
    /// is accepted (SIGNER owns NEW_ADAPTER, which wraps NEW_WRAP), is refused naming MODEL_RETURN_RECEIVER.
    function test_ReturnReceiver_AModelReceiverAnotherAccountOwns_Refused() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        address model = _receiverOver(makeAddr("another deployer"), SRC_ADAPTER_FX, WRAP_SRC);
        assertEq(ReturnReceiver(model).endpoint(), ENDPOINT, "precondition: the model's endpoint is the old one's");
        assertEq(ComplianceOFTAdapter(g.adapter).owner(), S, "precondition: SIGNER owns NEW_ADAPTER");
        assertEq(ComplianceOFTAdapter(g.adapter).policyWrapper(), g.wrap, "precondition: NEW_ADAPTER wraps NEW_WRAP");
        _envReceiver(S, model, g.adapter, g.wrap, "RETURN_RECEIVER");
        _refusedNaming(
            _run(script, IRedeploySource.returnReceiver.selector),
            "MODEL_RETURN_RECEIVER",
            "returnReceiver() from a model receiver another account owns"
        );
    }

    /// SIGNER must be NEW_ADAPTER's owner(): an adapter over NEW_WRAP that another account owns, everything else as
    /// a run that is accepted (SIGNER owns the model receiver), is refused naming NEW_ADAPTER.
    function test_ReturnReceiver_ANewAdapterAnotherAccountOwns_Refused() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        address other = makeAddr("another owner");
        vm.prank(other);
        address foreign = address(new ComplianceOFTAdapter(g.wrap, ENDPOINT, other));
        assertEq(ComplianceOFTAdapter(foreign).owner(), other, "precondition: another account owns NEW_ADAPTER");
        assertEq(ComplianceOFTAdapter(foreign).policyWrapper(), g.wrap, "precondition: NEW_ADAPTER wraps NEW_WRAP");
        assertEq(ReturnReceiver(RETURN_RECEIVER).owner(), S, "precondition: SIGNER owns the model receiver");
        _envReceiver(S, RETURN_RECEIVER, foreign, g.wrap, "RETURN_RECEIVER");
        _refusedNaming(
            _run(script, IRedeploySource.returnReceiver.selector),
            "NEW_ADAPTER",
            "returnReceiver() over an adapter another account owns"
        );
    }

    function test_ReturnReceiver_WrongSignerOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        _envReceiver(makeAddr("not the owner"), RETURN_RECEIVER, g.adapter, g.wrap, "RETURN_RECEIVER");
        _refusedNaming(
            _run(script, IRedeploySource.returnReceiver.selector),
            "SIGNER",
            "returnReceiver() with a SIGNER that owns nothing"
        );
        _envReceiver(S, RETURN_RECEIVER, g.adapter, g.wrap, "RETURN_RECEIVER");
        _eachMissingVariableRefused(
            script,
            IRedeploySource.returnReceiver.selector,
            _list("SIGNER", "MODEL_RETURN_RECEIVER", "NEW_ADAPTER", "NEW_WRAP", "POSE_NAME"),
            "returnReceiver()"
        );
        _envReceiver(S, makeAddr("no receiver here"), g.adapter, g.wrap, "RETURN_RECEIVER");
        _refusedNaming(
            _run(script, IRedeploySource.returnReceiver.selector),
            "MODEL_RETURN_RECEIVER",
            "returnReceiver() with a model without code"
        );
        _envReceiver(S, RETURN_RECEIVER, g.adapter, g.wrap, "return_receiver");
        _refusedNaming(
            _run(script, IRedeploySource.returnReceiver.selector),
            "POSE_NAME",
            "returnReceiver() with a POSE_NAME update-tracker-set cannot read"
        );
    }

    // ═══ admit() (inherited): src-admit-receiver ═════════════════════════════════════════════════════

    function test_Admit_OneCallAdmitsTheReceiver_ThenReplayMakesNoCall() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        bytes32 old = _oldGeneration();
        _envAdmit(S, g.adapter, g.receiver);
        Run memory r = _run(script, IRedeploySource.admit.selector);
        _succeeded(r, "admit()");
        assertEq(r.creates, 0, "admit() creates nothing");
        assertEq(r.calls, 1, "admit() sends one transaction");
        assertEq(r.targets[0], g.adapter, "towards the new adapter");
        assertEq(r.selectors[0], SET_COMPOSER, "setComposer");
        _noPoseLine(r, "admit()");
        assertEq(r.composerSet, 1, "one ComposerSet event");
        assertTrue(ComplianceOFTAdapter(g.adapter).composers(g.receiver), "the new receiver is admitted");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
        _envAdmit(S, g.adapter, g.receiver);
        _sendsNothing(_run(script, IRedeploySource.admit.selector), "second admit()");
    }

    function test_Admit_TheOldReceiverOrAWrongSigner_Refused() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        _envAdmit(S, g.adapter, RETURN_RECEIVER);
        _refusedNaming(
            _run(script, IRedeploySource.admit.selector), "COMPOSER", "admit() of the old receiver on the new adapter"
        );
        assertFalse(ComplianceOFTAdapter(g.adapter).composers(RETURN_RECEIVER), "the old receiver is not admitted");
        _envAdmit(makeAddr("not the owner"), g.adapter, g.receiver);
        _refusedNaming(
            _run(script, IRedeploySource.admit.selector), "SIGNER", "admit() with a SIGNER that owns nothing"
        );
        _envAdmit(S, g.adapter, g.receiver);
        _eachMissingVariableRefused(
            script, IRedeploySource.admit.selector, _list("SIGNER", "ADAPTER", "COMPOSER"), "admit()"
        );
        assertFalse(ComplianceOFTAdapter(g.adapter).composers(g.receiver), "nothing admitted by a refused run");
    }

    // ═══ mirrorGate(): src-mirror-gate ═══════════════════════════════════════════════════════════════

    /// The environment also carries every name the 2026-10-18 scripts read for this gate, with values the model does
    /// not hold: a mirrorGate() that took one of them instead of the model's getter differs from the model.
    function test_MirrorGate_OneCreate_GettersAreTheModelsExceptArrivalWrapper_CodesStorageIsTheModels() public {
        selectSepolia();
        address script = _script();
        address newWrapSgd = makeAddr("the new wSGDX on Arbitrum Sepolia");
        assertEq(newWrapSgd.code.length, 0, "precondition: NEW_WRAP_SGD holds no code on Sepolia");
        bytes32 old = _oldGeneration();
        uint64 nonce = vm.getNonce(S);
        _envMirrorGate(S, BENEFICIARY_GATE, newWrapSgd, "BENEFICIARY_GATE");
        _poisonOldScriptNames();
        Run memory r = _run(script, IRedeploySource.mirrorGate.selector);
        _succeeded(r, "mirrorGate()");
        _oneCreateOnly(r, "mirrorGate()");
        assertEq(r.created, vm.computeCreateAddress(S, nonce), "the gate is S's CREATE at S's nonce");
        _posed(r, "BENEFICIARY_GATE", "mirrorGate()");

        _gateLiterals(r.created);
        assertEq(BeneficiaryMirrorGate(r.created).arrivalWrapper(), newWrapSgd, "arrivalWrapper: NEW_WRAP_SGD");
        assertEq(_gateDiffs(r.created, BENEFICIARY_GATE), "arrivalWrapper", "the getters that differ from the model's");

        bytes32[] memory words = _codeWords(r.created);
        assertEq(words.length, 3, "codes: slot 2 holds three");
        assertEq(words[0], CODE_WORD_0, "codes: element 0 is the model's word");
        assertEq(words[1], CODE_WORD_1, "codes: element 1 is the model's word");
        assertEq(words[2], CODE_WORD_2, "codes: element 2 is the model's word");
        assertEq(_word(r.created, CODES_BASE + 3), bytes32(0), "codes: nothing after the third");
        assertEq(
            abi.encode(words), abi.encode(_codeWords(BENEFICIARY_GATE)), "codes: the model's storage, word for word"
        );

        assertFalse(
            BeneficiaryMirrorGate(r.created).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER),
            "no key yet (mirrorKeys() copies them)"
        );
        assertEq(BeneficiaryMirrorGate(r.created).thresholdOf(MODEL_ORG), 0, "no threshold yet");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
    }

    /// The plan's positive control on the new gate: its codes, decoded from storage, are the required checks of the
    /// arrival wrapper it points the proofs to, read on the Arbitrum fork.
    function test_MirrorGate_DecodedCodes_AreTheArrivalWrappersRequiredChecks() public {
        selectSepolia();
        address script = _script();
        _envMirrorGate(S, BENEFICIARY_GATE, makeAddr("the new wSGDX on Arbitrum Sepolia"), "BENEFICIARY_GATE");
        Run memory r = _run(script, IRedeploySource.mirrorGate.selector);
        _succeeded(r, "mirrorGate()");
        string[] memory codes = _decodedCodes(r.created);
        _areTheArrivalWrappersRequiredChecks(codes, "the new gate");
    }

    /// Control, passes today: the model gate's codes, decoded from storage the same way, are the three required
    /// checks of the model's arrival wrapper (the old wSGDX) on Arbitrum Sepolia.
    function test_Control_TheModelGatesDecodedCodes_AreTheArrivalWrappersRequiredChecks() public {
        selectSepolia();
        assertEq(
            BeneficiaryMirrorGate(BENEFICIARY_GATE).arrivalWrapper(),
            WRAP_SGD,
            "the model gate's arrival wrapper is the old wSGDX"
        );
        assertEq(BeneficiaryMirrorGate(BENEFICIARY_GATE).relayer(), S, "the model gate's relayer is S");
        bytes32[] memory words = _codeWords(BENEFICIARY_GATE);
        assertEq(words.length, 3, "the model's slot 2 holds three");
        assertEq(words[0], CODE_WORD_0, "the model's element 0");
        assertEq(words[1], CODE_WORD_1, "the model's element 1");
        assertEq(words[2], CODE_WORD_2, "the model's element 2");
        string[] memory codes = _decodedCodes(BENEFICIARY_GATE);
        _areTheArrivalWrappersRequiredChecks(codes, "the model gate");
    }

    /// A model built here with other parameters and codes at the edges of a short string (one byte, thirty-one bytes):
    /// every getter is the model's but arrivalWrapper, and the storage is copied word for word. A mirrorGate() that
    /// kept the 2026-10-18 literals (three codes, 421614, 3600, 300) fails here.
    function test_MirrorGate_AModelWithOtherParametersAndEdgeCodes_IsCopiedGetterByGetterAndWordByWord() public {
        selectSepolia();
        address script = _script();
        string[] memory codes = new string[](3);
        codes[0] = "a";
        codes[1] = "0123456789012345678901234567890";
        codes[2] = "transaction-threshold";
        assertEq(bytes(codes[1]).length, 31, "precondition: the longest short string");
        BeneficiaryMirrorGate.Params memory p = BeneficiaryMirrorGate.Params({
            relayer: S,
            foreignChainId: 999,
            arrivalSeal: makeAddr("another seal"),
            arrivalWrapper: makeAddr("another arrival wrapper"),
            ttl: 1234,
            skew: 56,
            transitMargin: 78,
            quoteLen: 9
        });
        address model = _newGate(p, codes);
        address newWrapSgd = makeAddr("the new wSGDX on Arbitrum Sepolia");
        _envMirrorGate(S, model, newWrapSgd, "BENEFICIARY_GATE");
        Run memory r = _run(script, IRedeploySource.mirrorGate.selector);
        _succeeded(r, "mirrorGate() from a model built in the test");
        _oneCreateOnly(r, "mirrorGate() from a model built in the test");
        BeneficiaryMirrorGate g = BeneficiaryMirrorGate(r.created);
        assertEq(g.relayer(), S, "relayer");
        assertEq(g.foreignChainId(), 999, "foreignChainId");
        assertEq(g.arrivalSeal(), p.arrivalSeal, "arrivalSeal");
        assertEq(g.arrivalWrapper(), newWrapSgd, "arrivalWrapper: NEW_WRAP_SGD");
        assertEq(uint256(g.ttl()), 1234, "ttl");
        assertEq(uint256(g.skew()), 56, "skew");
        assertEq(uint256(g.transitMargin()), 78, "transitMargin");
        assertEq(uint256(g.quoteLen()), 9, "quoteLen");
        assertEq(_gateDiffs(r.created, model), "arrivalWrapper", "the getters that differ from the model's");
        assertEq(
            abi.encode(_codeWords(r.created)),
            abi.encode(_codeWords(model)),
            "codes: the model's storage, word for word"
        );
        string[] memory got = _decodedCodes(r.created);
        assertEq(got.length, 3, "three codes");
        assertEq(got[0], "a", "code 0");
        assertEq(got[1], "0123456789012345678901234567890", "code 1");
        assertEq(got[2], "transaction-threshold", "code 2");
    }

    /// Short strings only: a code of thirty-two bytes or more is stored elsewhere (the element holds twice its length
    /// plus one). Such a model is refused before any write, the reason naming MODEL_BENEFICIARY_GATE.
    function test_MirrorGate_AModelWithALongCode_RefusedNamingTheModel() public {
        selectSepolia();
        address script = _script();
        string[2] memory longCodes = [
            "01234567890123456789012345678901",
            "a check code far longer than one storage word can hold, as no deployed gate carries one today, 0123456789"
        ];
        assertEq(bytes(longCodes[0]).length, 32, "precondition: the shortest long string");
        for (uint256 i; i < longCodes.length; ++i) {
            string[] memory codes = new string[](2);
            codes[0] = "customer-due-diligence";
            codes[1] = longCodes[i];
            address model = _newGate(_modelParams(S, WRAP_SGD), codes);
            assertEq(uint256(_word(model, CODES_BASE + 1)) & 1, 1, "precondition: the element is a long string's");
            _envMirrorGate(S, model, makeAddr("the new wSGDX on Arbitrum Sepolia"), "BENEFICIARY_GATE");
            _refusedNaming(
                _run(script, IRedeploySource.mirrorGate.selector),
                "MODEL_BENEFICIARY_GATE",
                string.concat(
                    "mirrorGate() from a model with a code of ", vm.toString(bytes(longCodes[i]).length), " bytes"
                )
            );
        }
    }

    /// A long string's element holds twice its length plus one, of which a check on the last byte sees eight bits:
    /// at 128 bytes and beyond that byte wraps, and can be one a short string carries (1 for 128 and 256 bytes, 45
    /// for 150). Only its low bit tells. Such a model is refused before any write, the reason naming
    /// MODEL_BENEFICIARY_GATE.
    function test_MirrorGate_AModelWithACodeOf128BytesOrMore_RefusedNamingTheModel() public {
        selectSepolia();
        address script = _script();
        uint256[3] memory lengths = [uint256(128), 150, 256];
        for (uint256 i; i < lengths.length; ++i) {
            string[] memory codes = new string[](2);
            codes[0] = "customer-due-diligence";
            codes[1] = _textOf(lengths[i]);
            address model = _newGate(_modelParams(S, WRAP_SGD), codes);
            uint256 last = uint8(_word(model, CODES_BASE + 1)[31]);
            assertEq(
                last,
                (2 * lengths[i] + 1) % 256,
                "precondition: the element's last byte is twice the length plus one, wrapped"
            );
            assertLe(last, 62, "precondition: that byte is one a short string could carry");
            _envMirrorGate(S, model, makeAddr("the new wSGDX on Arbitrum Sepolia"), "BENEFICIARY_GATE");
            _refusedNaming(
                _run(script, IRedeploySource.mirrorGate.selector),
                "MODEL_BENEFICIARY_GATE",
                string.concat("mirrorGate() from a model with a code of ", vm.toString(lengths[i]), " bytes")
            );
        }
    }

    /// An element no string encodes (a model that is not a gate, or a broken read): its last byte is even, as a short
    /// string's, and stands for 32 bytes, one more than a word can keep beside it. Refused before any write, the
    /// reason naming MODEL_BENEFICIARY_GATE.
    function test_MirrorGate_AModelWithAnElementNoShortStringEncodes_RefusedNamingTheModel() public {
        selectSepolia();
        address script = _script();
        address model = _newGate(_modelParams(S, WRAP_SGD), _threeCodes());
        assertEq(_word(model, CODES_BASE), CODE_WORD_0, "precondition: element 0 is the first code's word");
        bytes32 broken = (CODE_WORD_0 & ~bytes32(uint256(0xff))) | bytes32(uint256(64));
        vm.store(model, bytes32(CODES_BASE), broken);
        assertEq(uint256(uint8(_word(model, CODES_BASE)[31])), 64, "precondition: element 0 now ends with 64");
        _envMirrorGate(S, model, makeAddr("the new wSGDX on Arbitrum Sepolia"), "BENEFICIARY_GATE");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "MODEL_BENEFICIARY_GATE",
            "mirrorGate() from a model whose first element ends with 64"
        );
    }

    /// The script's bound on the number of codes is sixteen. A model with sixteen codes is copied: one CREATE, the
    /// storage word for word, each code the one the model was built with.
    function test_MirrorGate_AModelWithSixteenCodes_IsCopiedWordForWord() public {
        selectSepolia();
        address script = _script();
        string[] memory codes = _numberedCodes(16);
        address model = _newGate(_modelParams(S, WRAP_SGD), codes);
        assertEq(uint256(_word(model, CODES_SLOT)), 16, "precondition: the model's slot 2 holds sixteen");
        _envMirrorGate(S, model, makeAddr("the new wSGDX on Arbitrum Sepolia"), "BENEFICIARY_GATE");
        Run memory r = _run(script, IRedeploySource.mirrorGate.selector);
        _succeeded(r, "mirrorGate() from a model with sixteen codes");
        _oneCreateOnly(r, "mirrorGate() from a model with sixteen codes");
        _posed(r, "BENEFICIARY_GATE", "mirrorGate() from a model with sixteen codes");
        bytes32[] memory words = _codeWords(r.created);
        assertEq(words.length, 16, "codes: slot 2 holds sixteen");
        assertEq(abi.encode(words), abi.encode(_codeWords(model)), "codes: the model's storage, word for word");
        assertEq(_word(r.created, CODES_BASE + 16), bytes32(0), "codes: nothing after the sixteenth");
        string[] memory got = _decodedCodes(r.created);
        for (uint256 i; i < 16; ++i) {
            assertEq(got[i], codes[i], string.concat("code ", vm.toString(i)));
        }
        assertEq(got[0], "check-0", "the first code");
        assertEq(got[15], "check-15", "the sixteenth code");
    }

    /// One code more than the bound: a gate built with seventeen short codes is refused before any write, the reason
    /// naming MODEL_BENEFICIARY_GATE.
    function test_MirrorGate_AModelWithSeventeenCodes_RefusedNamingTheModel() public {
        selectSepolia();
        address script = _script();
        address model = _newGate(_modelParams(S, WRAP_SGD), _numberedCodes(17));
        assertEq(uint256(_word(model, CODES_SLOT)), 17, "precondition: the model's slot 2 holds seventeen");
        assertEq(uint256(_word(model, CODES_BASE + 16)) & 1, 0, "precondition: the seventeenth is a short string");
        _envMirrorGate(S, model, makeAddr("the new wSGDX on Arbitrum Sepolia"), "BENEFICIARY_GATE");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "MODEL_BENEFICIARY_GATE",
            "mirrorGate() from a model with seventeen codes"
        );
    }

    /// A slot 2 no gate can hold (a model that is not a gate, or a broken read): refused with a reason naming the
    /// model, never by running out of memory or gas.
    function test_MirrorGate_AModelWithAnAbsurdCodesLength_RefusedNamingTheModel() public {
        selectSepolia();
        address script = _script();
        address model = _newGate(_modelParams(S, WRAP_SGD), _threeCodes());
        vm.store(model, bytes32(CODES_SLOT), bytes32(type(uint256).max));
        _envMirrorGate(S, model, makeAddr("the new wSGDX on Arbitrum Sepolia"), "BENEFICIARY_GATE");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "MODEL_BENEFICIARY_GATE",
            "mirrorGate() from a model whose slot 2 is 2^256 - 1"
        );
    }

    /// The new gate's relayer is the model's, and the keys are mirrored by SIGNER: the model's relayer must be SIGNER.
    function test_MirrorGate_ModelRelayerNotSigner_Refused() public {
        selectSepolia();
        address script = _script();
        address newWrapSgd = makeAddr("the new wSGDX on Arbitrum Sepolia");
        _envMirrorGate(makeAddr("not the relayer"), BENEFICIARY_GATE, newWrapSgd, "BENEFICIARY_GATE");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "SIGNER",
            "mirrorGate() with a SIGNER that is not the model's relayer"
        );
        address model = _newGate(_modelParams(makeAddr("another relayer"), WRAP_SGD), _threeCodes());
        _envMirrorGate(S, model, newWrapSgd, "BENEFICIARY_GATE");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "MODEL_BENEFICIARY_GATE",
            "mirrorGate() from a model another account relays"
        );
    }

    function test_MirrorGate_MissingVariableOrAnArrivalWrapperThatIsNotNew_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        address newWrapSgd = makeAddr("the new wSGDX on Arbitrum Sepolia");
        _envMirrorGate(S, BENEFICIARY_GATE, newWrapSgd, "BENEFICIARY_GATE");
        _eachMissingVariableRefused(
            script,
            IRedeploySource.mirrorGate.selector,
            _list("SIGNER", "MODEL_BENEFICIARY_GATE", "NEW_WRAP_SGD", "POSE_NAME"),
            "mirrorGate()"
        );
        _envMirrorGate(S, BENEFICIARY_GATE, WRAP_SGD, "BENEFICIARY_GATE");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "NEW_WRAP_SGD",
            "mirrorGate() with the model's own arrival wrapper (the old wSGDX)"
        );
        _envMirrorGate(S, BENEFICIARY_GATE, address(0), "BENEFICIARY_GATE");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "NEW_WRAP_SGD",
            "mirrorGate() with NEW_WRAP_SGD the zero address"
        );
        _envMirrorGate(S, makeAddr("no gate here"), newWrapSgd, "BENEFICIARY_GATE");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "MODEL_BENEFICIARY_GATE",
            "mirrorGate() with a model without code"
        );
        _envMirrorGate(S, BENEFICIARY_GATE, newWrapSgd, "beneficiary_gate");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorGate.selector),
            "POSE_NAME",
            "mirrorGate() with a POSE_NAME update-tracker-set cannot read"
        );
    }

    /// R2b-6b, pinned: mirrorGate()'s read-back compares the new gate's codes storage with the model's, word for word.
    /// It is the only guard against a model element whose bytes past the code's length are not zero: the decode keeps
    /// the code's bytes alone, so the new gate would hold a clean word where the model holds another. One byte past the
    /// code is set with vm.store in the live model gate's element 0, then (element 0 clean again) in its element 2:
    /// each run reverts, the reason naming the code and the model; it prints no POSE line, sends no other transaction,
    /// and leaves no code where its CREATE would have gone. The read-back reads the simulated state, so the refusal
    /// comes after the simulated CREATE (forge never broadcasts a script that reverts): not "before any write".
    /// Control: the clean model is copied, one CREATE and its POSE line.
    function test_MirrorGate_AModelElementWithBytesPastItsLength_RefusedByTheReadBack() public {
        selectSepolia();
        address script = _script();
        address newWrapSgd = makeAddr("the new wSGDX on Arbitrum Sepolia");
        _envMirrorGate(S, BENEFICIARY_GATE, newWrapSgd, "BENEFICIARY_GATE");
        Run memory control = _run(script, IRedeploySource.mirrorGate.selector);
        _succeeded(control, "control: mirrorGate() from the clean model");
        _oneCreateOnly(control, "control: mirrorGate() from the clean model");
        _posed(control, "BENEFICIARY_GATE", "control: mirrorGate() from the clean model");

        uint256[2] memory elements = [uint256(0), 2];
        bytes32[2] memory clean = [CODE_WORD_0, CODE_WORD_2];
        uint256[2] memory lengths = [uint256(22), 21]; // customer-due-diligence, transaction-threshold
        for (uint256 k; k < 2; ++k) {
            string memory what =
                string.concat("mirrorGate() from a model whose element ", vm.toString(elements[k]), " has a byte past its code");
            bytes32 slot = bytes32(CODES_BASE + elements[k]);
            assertEq(vm.load(BENEFICIARY_GATE, slot), clean[k], string.concat(what, ": precondition: the element is clean"));
            assertEq(uint256(uint8(clean[k][31])), 2 * lengths[k], string.concat(what, ": precondition: the code's length"));
            uint256 at = lengths[k] + 3; // a byte past the code, before the length byte
            bytes32 dirty = clean[k] | bytes32(uint256(0x58) << (8 * (31 - at)));
            assertTrue(dirty != clean[k], string.concat(what, ": precondition: the byte was zero"));
            vm.store(BENEFICIARY_GATE, slot, dirty);
            address wouldBe = vm.computeCreateAddress(S, vm.getNonce(S));

            _envMirrorGate(S, BENEFICIARY_GATE, newWrapSgd, "BENEFICIARY_GATE");
            Run memory r = _run(script, IRedeploySource.mirrorGate.selector);
            assertFalse(r.ok, string.concat(what, ": must revert"));
            _contains(r.reason, string.concat("code ", vm.toString(elements[k])), string.concat(what, ": the refusal names the code"));
            _contains(vm.toLowercase(r.reason), "model", string.concat(what, ": the refusal names the model"));
            _noPoseLine(r, what);
            assertEq(r.calls, 0, string.concat(what, ": no transaction besides the CREATE"));
            assertEq(wouldBe.code.length, 0, string.concat(what, ": nothing left where the CREATE would have gone"));
            vm.store(BENEFICIARY_GATE, slot, clean[k]);
        }
    }

    // ═══ mirrorKeys(): src-mirror-keys ═══════════════════════════════════════════════════════════════

    /// What the discovery gives today: one key, no threshold. The key is written in lower case, as a JSON file may.
    function test_MirrorKeys_CopiesTheDiscoveredKey_OneTransaction_ThenReplaySendsNothing() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        bytes32 old = _oldGeneration();
        assertTrue(
            BeneficiaryMirrorGate(BENEFICIARY_GATE).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER),
            "precondition: the model holds the key"
        );
        assertEq(
            BeneficiaryMirrorGate(BENEFICIARY_GATE).thresholdOf(MODEL_ORG),
            0,
            "precondition: the model holds no threshold"
        );
        string memory keys = vm.toLowercase(_pair(MODEL_ORG, MODEL_MIRRORED_SIGNER));
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, "");
        Run memory r = _run(script, IRedeploySource.mirrorKeys.selector);
        _succeeded(r, "mirrorKeys()");
        assertEq(r.creates, 0, "mirrorKeys() creates nothing");
        assertEq(r.calls, 1, "one transaction: the one key");
        assertEq(r.targets[0], g.gate, "towards the new gate");
        assertEq(r.selectors[0], MIRROR_KEY, "mirrorKey");
        _noPoseLine(r, "mirrorKeys()");
        assertEq(r.keyMirrored, 1, "one KeyMirrored event");
        assertEq(r.thresholdMirrored, 0, "no ThresholdMirrored event");
        assertTrue(
            BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER),
            "the new gate holds the model's key"
        );
        assertEq(BeneficiaryMirrorGate(g.gate).thresholdOf(MODEL_ORG), 0, "the new gate's threshold is the model's");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, "");
        _sendsNothing(_run(script, IRedeploySource.mirrorKeys.selector), "second mirrorKeys()");
    }

    /// The plan: a key the model does not hold is refused. Alone, after a key the model holds (nothing is sent for
    /// that one either), and a key the model held and its relayer has since withdrawn.
    function test_MirrorKeys_AKeyTheModelDoesNotHold_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        address stranger = makeAddr("a key the model does not hold");
        assertFalse(
            BeneficiaryMirrorGate(BENEFICIARY_GATE).keyActive(MODEL_ORG, stranger),
            "precondition: the model does not hold it"
        );

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, _pair(MODEL_ORG, stranger), "");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector), "KEYS", "mirrorKeys() with a key the model does not hold"
        );

        _envMirrorKeys(
            S,
            BENEFICIARY_GATE,
            g.gate,
            string.concat(_pair(MODEL_ORG, MODEL_MIRRORED_SIGNER), ",", _pair(MODEL_ORG, stranger)),
            ""
        );
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "KEYS",
            "mirrorKeys() with the model's key, then one it does not hold"
        );

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, _pair(keccak256("another organisation"), MODEL_MIRRORED_SIGNER), "");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "KEYS",
            "mirrorKeys() with the model's key under another organisation"
        );

        vm.prank(S);
        BeneficiaryMirrorGate(BENEFICIARY_GATE).mirrorKey(MODEL_ORG, MODEL_MIRRORED_SIGNER, false);
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER), "");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "KEYS",
            "mirrorKeys() with a key the model's relayer withdrew"
        );

        assertFalse(
            BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "the new gate holds no key"
        );
        assertFalse(BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, stranger), "nor the stranger's");
    }

    /// Thresholds: a model given, on the fork, two keys and a threshold of 2 for the first organisation and one key
    /// for a second. Each pair is copied when it is the model's; a threshold that is not the model's is refused.
    function test_MirrorKeys_KeysAndThresholds_CopiedWhenTheModels_ThenReplaySendsNothing() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        (string memory keys, bytes32 org2, address key2, address key3) = _modelWithTwoOrganisations();
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, _threshold(MODEL_ORG, 2));
        Run memory r = _run(script, IRedeploySource.mirrorKeys.selector);
        _succeeded(r, "mirrorKeys(), three keys and one threshold");
        assertEq(r.creates, 0, "mirrorKeys() creates nothing");
        assertEq(r.calls, 4, "four transactions: three keys, one threshold");
        assertEq(r.keyMirrored, 3, "three KeyMirrored events");
        assertEq(r.thresholdMirrored, 1, "one ThresholdMirrored event");
        for (uint256 i; i < 4; ++i) {
            assertEq(r.targets[i], g.gate, "every transaction goes to the new gate");
            assertTrue(
                r.selectors[i] == MIRROR_KEY || r.selectors[i] == MIRROR_THRESHOLD, "mirrorKey or mirrorThreshold only"
            );
        }
        BeneficiaryMirrorGate n = BeneficiaryMirrorGate(g.gate);
        assertTrue(n.keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "key 1");
        assertTrue(n.keyActive(MODEL_ORG, key2), "key 2");
        assertTrue(n.keyActive(org2, key3), "key 3, second organisation");
        assertEq(n.thresholdOf(MODEL_ORG), 2, "the first organisation's threshold");
        assertEq(n.thresholdOf(org2), 0, "the second organisation has none, as on the model");

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, _threshold(MODEL_ORG, 2));
        _sendsNothing(_run(script, IRedeploySource.mirrorKeys.selector), "second mirrorKeys()");
    }

    function test_MirrorKeys_AThresholdThatIsNotTheModels_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        (string memory keys, bytes32 org2,,) = _modelWithTwoOrganisations();

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, _threshold(MODEL_ORG, 3));
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "THRESHOLDS",
            "mirrorKeys() with a threshold of 3 where the model holds 2"
        );

        _envMirrorKeys(
            S, BENEFICIARY_GATE, g.gate, keys, string.concat(_threshold(MODEL_ORG, 2), ",", _threshold(org2, 1))
        );
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "THRESHOLDS",
            "mirrorKeys() with a threshold of 1 where the model holds none"
        );

        // the model's threshold left out: the new gate would accept one signature where the model asks for two
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, "");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "THRESHOLDS",
            "mirrorKeys() without the threshold the model holds for an organisation of KEYS"
        );

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, string.concat(vm.toString(MODEL_ORG), ":two"));
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "THRESHOLDS",
            "mirrorKeys() with a threshold that is not a number"
        );

        assertFalse(BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "nothing sent: no key");
        assertEq(BeneficiaryMirrorGate(g.gate).thresholdOf(MODEL_ORG), 0, "nothing sent: no threshold");
    }

    /// A run stopped after its first transaction: the rerun sends only what is missing.
    function test_MirrorKeys_InterruptedRun_IsCompletedWithoutRepeating() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        (string memory keys,, address key2,) = _modelWithTwoOrganisations();
        vm.prank(S);
        BeneficiaryMirrorGate(g.gate).mirrorKey(MODEL_ORG, MODEL_MIRRORED_SIGNER, true);
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, _threshold(MODEL_ORG, 2));
        Run memory r = _run(script, IRedeploySource.mirrorKeys.selector);
        _succeeded(r, "mirrorKeys() after an interrupted run");
        assertEq(r.calls, 3, "three transactions: the two missing keys and the threshold");
        assertEq(r.keyMirrored, 2, "two KeyMirrored events");
        assertEq(r.thresholdMirrored, 1, "one ThresholdMirrored event");
        assertTrue(BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, key2), "key 2");
        assertEq(BeneficiaryMirrorGate(g.gate).thresholdOf(MODEL_ORG), 2, "threshold");
    }

    /// The same pair written twice in KEYS (once as the discovery writes it, once in lower case) is one key: one
    /// transaction, one KeyMirrored event, and nothing on a replay.
    function test_MirrorKeys_TheSamePairTwice_IsSentOnce() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        string memory pair = _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER);
        string memory twice = string.concat(pair, ",", vm.toLowercase(pair));
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, twice, "");
        Run memory r = _run(script, IRedeploySource.mirrorKeys.selector);
        _succeeded(r, "mirrorKeys() with the same pair twice");
        assertEq(r.creates, 0, "mirrorKeys() creates nothing");
        assertEq(r.calls, 1, "one transaction for the one key");
        assertEq(r.targets[0], g.gate, "towards the new gate");
        assertEq(r.selectors[0], MIRROR_KEY, "mirrorKey");
        assertEq(r.keyMirrored, 1, "one KeyMirrored event");
        assertEq(r.logs, 1, "no other event");
        assertTrue(
            BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "the new gate holds the key"
        );

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, twice, "");
        _sendsNothing(_run(script, IRedeploySource.mirrorKeys.selector), "the same pair twice, a second time");
    }

    function test_MirrorKeys_AListThatIsNotPairs_RefusedNamingKeys() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        string memory good = _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER);
        string[6] memory bad = [
            "nonsense",
            vm.toString(MODEL_ORG),
            string.concat(good, ":", vm.toString(MODEL_MIRRORED_SIGNER)),
            string.concat(vm.toString(MODEL_ORG), ":not-an-address"),
            string.concat("node:", vm.toString(MODEL_MIRRORED_SIGNER)),
            string.concat(good, ",")
        ];
        for (uint256 i; i < bad.length; ++i) {
            _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, bad[i], "");
            _refusedNaming(
                _run(script, IRedeploySource.mirrorKeys.selector),
                "KEYS",
                string.concat("mirrorKeys() with KEYS \"", bad[i], "\"")
            );
        }
        assertFalse(BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "nothing sent");
    }

    function test_MirrorKeys_WrongSignerWrongGateOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        string memory keys = _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER);
        _envMirrorKeys(makeAddr("not the relayer"), BENEFICIARY_GATE, g.gate, keys, "");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "SIGNER",
            "mirrorKeys() with a SIGNER that is not the relayer"
        );

        address foreign = _newGate(_modelParams(makeAddr("another relayer"), g.wrapSgd), _threeCodes());
        _envMirrorKeys(S, BENEFICIARY_GATE, foreign, keys, "");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "NEW_BENEFICIARY_GATE",
            "mirrorKeys() onto a gate another account relays"
        );

        _envMirrorKeys(S, BENEFICIARY_GATE, BENEFICIARY_GATE, keys, "");
        _refusedNaming(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "NEW_BENEFICIARY_GATE",
            "mirrorKeys() onto the model itself"
        );

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, "");
        _eachMissingVariableRefused(
            script,
            IRedeploySource.mirrorKeys.selector,
            _list("SIGNER", "MODEL_BENEFICIARY_GATE", "NEW_BENEFICIARY_GATE", "KEYS"),
            "mirrorKeys()"
        );
        assertFalse(BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "nothing sent");
    }

    /// R2b-6b, pinned: mirrorKeys() sends every threshold before any key. A broadcast interrupted after its first
    /// transactions then leaves a gate holding thresholds and no key, which accepts no proof; never keys without their
    /// threshold, which would accept one signature where the model asks for two. The model is given, on the fork, two
    /// organisations each with a threshold (2, then 1) and keys (two, then one): five transactions to the new gate, the
    /// two mirrorThreshold first, then the three mirrorKey.
    function test_MirrorKeys_SendsEveryThresholdBeforeAnyKey() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        (string memory keys, bytes32 org2,,) = _modelWithTwoOrganisations();
        vm.prank(S);
        BeneficiaryMirrorGate(BENEFICIARY_GATE).mirrorThreshold(org2, 1);
        string memory thresholds = string.concat(_threshold(MODEL_ORG, 2), ",", _threshold(org2, 1));
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, thresholds);
        Run memory r = _run(script, IRedeploySource.mirrorKeys.selector);
        _succeeded(r, "mirrorKeys(), three keys and two thresholds");
        assertEq(r.calls, 5, "five transactions: two thresholds, three keys");
        for (uint256 i; i < 5; ++i) {
            assertEq(r.targets[i], g.gate, string.concat("transaction ", vm.toString(i), " goes to the new gate"));
        }
        assertEq(r.selectors[0], MIRROR_THRESHOLD, "transaction 0 is a mirrorThreshold");
        assertEq(r.selectors[1], MIRROR_THRESHOLD, "transaction 1 is a mirrorThreshold");
        assertEq(r.selectors[2], MIRROR_KEY, "transaction 2 is a mirrorKey, after every threshold");
        assertEq(r.selectors[3], MIRROR_KEY, "transaction 3 is a mirrorKey");
        assertEq(r.selectors[4], MIRROR_KEY, "transaction 4 is a mirrorKey");
        assertEq(r.thresholdMirrored, 2, "two ThresholdMirrored events");
        assertEq(r.keyMirrored, 3, "three KeyMirrored events");
        assertEq(BeneficiaryMirrorGate(g.gate).thresholdOf(MODEL_ORG), 2, "the first organisation's threshold");
        assertEq(BeneficiaryMirrorGate(g.gate).thresholdOf(org2), 1, "the second organisation's threshold");
    }

    // ═══ R2b-5d item 1: KEYS and THRESHOLDS split and parsed in plain Solidity ═══════════════════════
    // Measured on forge 1.8.5 before this unit (2026-12-12): mirrorKeys() handed KEYS and THRESHOLDS to vm.split, whose
    // argument forge prints in a failed run's trace, and its refusal quoted the malformed pair: a 64-hex value typed in
    // a pair was printed 6 times by `forge script ... -vvvv`, in the Error line at default verbosity too (security L4,
    // review M2). The refusal of a malformed pair names the variable and the pair's position, never its text. What
    // forge prints is witnessed by test-layerzero/script-values.forge.test.mjs.

    /// A malformed pair carrying a 64-hex value (made up here, never a key) where the key or the number goes, at a
    /// position other than 0: refused before any write, the reason naming KEYS or THRESHOLDS and the position ("pair
    /// <i>" or "position <i>", counted from 0), holding neither the pair's text nor any run of eight hex digits of the
    /// value.
    function test_MirrorKeys_AMalformedPair_IsRefusedNamingTheVariableAndItsPosition_NeverItsText() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        string memory good = _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER);
        string memory typed = vm.toString(keccak256("r2b5d a 64-hex value typed where a key goes, never a key"));
        string memory withOrg = string.concat(vm.toString(MODEL_ORG), ":", typed);

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, string.concat(good, ",", good, ",", withOrg), "");
        _refusedWithoutItsText(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "KEYS",
            2,
            withOrg,
            typed,
            "mirrorKeys() with a 64-hex value in the key slot of KEYS pair 2"
        );

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, string.concat(good, ",", typed), "");
        _refusedWithoutItsText(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "KEYS",
            1,
            typed,
            typed,
            "mirrorKeys() with KEYS pair 1 a 64-hex value alone"
        );

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, good, string.concat(_threshold(MODEL_ORG, 0), ",", withOrg));
        _refusedWithoutItsText(
            _run(script, IRedeploySource.mirrorKeys.selector),
            "THRESHOLDS",
            1,
            withOrg,
            typed,
            "mirrorKeys() with a 64-hex value where the number of THRESHOLDS pair 1 goes"
        );

        assertFalse(BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "nothing sent");
    }

    /// Passes today, pins the split of the new parser to vm.split's: an empty pair (a leading or a doubled comma), a
    /// space before the organisation and an upper-case 0X are refused naming the variable; an empty part where a
    /// THRESHOLDS number goes, and a negative one, too. Accepted control: the organisation's hex digits in upper case
    /// after a lower-case 0x are read as the same pair, and the key is sent.
    function test_MirrorKeys_EmptyOrSpacedPartsAreRefused_UpperCaseDigitsAreAccepted() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        string memory good = _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER);
        string memory orgDigits = vm.replace(vm.toString(MODEL_ORG), "0x", "");
        string[4] memory keys = [
            string.concat(",", good),
            string.concat(good, ",,", good),
            string.concat(" ", good),
            string.concat("0X", orgDigits, ":", vm.toString(MODEL_MIRRORED_SIGNER))
        ];
        for (uint256 i; i < keys.length; ++i) {
            _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys[i], "");
            _refusedNaming(
                _run(script, IRedeploySource.mirrorKeys.selector),
                "KEYS",
                string.concat("mirrorKeys() with KEYS \"", keys[i], "\"")
            );
        }
        string[3] memory thresholds = [
            string.concat(",", _threshold(MODEL_ORG, 0)),
            string.concat(vm.toString(MODEL_ORG), ":"),
            string.concat(vm.toString(MODEL_ORG), ":-1")
        ];
        for (uint256 i; i < thresholds.length; ++i) {
            _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, good, thresholds[i]);
            _refusedNaming(
                _run(script, IRedeploySource.mirrorKeys.selector),
                "THRESHOLDS",
                string.concat("mirrorKeys() with THRESHOLDS \"", thresholds[i], "\"")
            );
        }
        assertFalse(BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "nothing sent");

        string memory upper =
            string.concat("0x", vm.toUppercase(orgDigits), ":", vm.toLowercase(vm.toString(MODEL_MIRRORED_SIGNER)));
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, upper, "");
        Run memory r = _run(script, IRedeploySource.mirrorKeys.selector);
        _succeeded(r, "mirrorKeys() with the organisation's digits in upper case");
        assertEq(r.calls, 1, "accepted control: one transaction, the one key");
        assertTrue(
            BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER),
            "accepted control: the new gate holds the model's key"
        );
    }

    /// The compiled script calls neither vm.split nor vm.parseAddress: its creation code (RedeployBase's included)
    /// holds neither selector. Control: the same reading finds vm.split in this test contract, which calls it.
    function test_MirrorKeys_TheCompiledSourceScriptCallsNeitherVmSplitNorVmParseAddress() public view {
        bytes4[] memory sels = new bytes4[](2);
        sels[0] = bytes4(keccak256("split(string,string)"));
        sels[1] = bytes4(keccak256("parseAddress(string)"));
        bytes4[] memory split = new bytes4[](1);
        split[0] = sels[0];
        (bool found, bytes4 which) =
            _holdsAny(_creationCode("RedeploySource.t.sol:RedeploySourceTest", "this test contract"), split);
        assertTrue(found, "control: the reading finds vm.split in this test contract, which calls it");
        bytes memory code = _creationCode(SCRIPT, "test-layerzero/RedeploySource.s.sol with contract RedeploySource");
        (found, which) = _holdsAny(code, sels);
        assertFalse(
            found,
            string.concat(SCRIPT, " calls vm.split or vm.parseAddress (selector ", vm.toString(bytes32(which)), ")")
        );
    }

    /// R2b-5d, the lead's ruling 3: RedeployBase reads the address variables of every RedeploySource and RedeployDest
    /// step after vm.envExists and parses them in plain Solidity, so 40 hex digits without 0x are refused naming the
    /// variable (vm.envAddress accepted them, measured 2026-12-12). SIGNER, MODEL_BENEFICIARY_GATE and
    /// NEW_BENEFICIARY_GATE of mirrorKeys(), each written without 0x in turn, are refused before any write; written
    /// with 0x, the key is sent (accepted control). What forge prints of these variables is witnessed by
    /// test-layerzero/script-values.forge.test.mjs, RedeployDest's through reserve() on a local chain.
    function test_MirrorKeys_AnAddressWrittenWithout0x_IsRefusedNamingIt_TheSameWith0xIsAccepted() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        string memory keys = _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER);
        string[3] memory names = ["SIGNER", "MODEL_BENEFICIARY_GATE", "NEW_BENEFICIARY_GATE"];
        address[3] memory values = [S, BENEFICIARY_GATE, g.gate];
        for (uint256 i; i < names.length; ++i) {
            _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, "");
            vm.setEnv(names[i], vm.replace(vm.toLowercase(vm.toString(values[i])), "0x", ""));
            _refusedNaming(
                _run(script, IRedeploySource.mirrorKeys.selector),
                names[i],
                string.concat("mirrorKeys() with ", names[i], " written as 40 hex digits without 0x")
            );
        }
        assertFalse(BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "nothing sent");
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, "");
        Run memory r = _run(script, IRedeploySource.mirrorKeys.selector);
        _succeeded(r, "mirrorKeys() with every address written with 0x");
        assertEq(r.calls, 1, "accepted control: one transaction, the one key");
    }

    /// Refused before any write, naming `variable` and `position`, the reason holding neither `pairText` nor any run of
    /// eight hex digits of `value` (0x and 64 hex digits).
    function _refusedWithoutItsText(
        Run memory r,
        string memory variable,
        uint256 position,
        string memory pairText,
        string memory value,
        string memory what
    ) internal pure {
        _refusedNaming(r, variable, what);
        string memory p = vm.toString(position);
        assertTrue(
            vm.contains(r.reason, string.concat("pair ", p)) || vm.contains(r.reason, string.concat("position ", p)),
            string.concat(what, ": the refusal names the position (pair ", p, " or position ", p, "): ", r.reason)
        );
        assertFalse(vm.contains(r.reason, pairText), string.concat(what, ": the refusal quotes the pair: ", r.reason));
        string memory lower = vm.toLowercase(r.reason);
        bytes memory digits = bytes(vm.toLowercase(value));
        for (uint256 i = 2; i + 8 <= digits.length; ++i) {
            bytes memory run = new bytes(8);
            for (uint256 j; j < 8; ++j) {
                run[j] = digits[i + j];
            }
            assertFalse(
                vm.contains(lower, string(run)),
                string.concat(what, ": the refusal holds a run of eight hex digits of the value: ", r.reason)
            );
        }
    }

    // ═══ beneficiaryGate(): src-gate-on-adapter ══════════════════════════════════════════════════════

    function test_BeneficiaryGate_OneCallSetsTheGateOnTheNewAdapter_ThenReplayMakesNoCall() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        bytes32 old = _oldGeneration();
        assertEq(
            ComplianceOFTAdapter(g.adapter).beneficiaryGate(), address(0), "precondition: no gate on the new adapter"
        );
        _envBeneficiaryGate(S, g.adapter, g.gate, g.wrapSgd);
        Run memory r = _run(script, IRedeploySource.beneficiaryGate.selector);
        _succeeded(r, "beneficiaryGate()");
        assertEq(r.creates, 0, "beneficiaryGate() creates nothing");
        assertEq(r.calls, 1, "one transaction");
        assertEq(r.targets[0], g.adapter, "towards the new adapter");
        assertEq(r.selectors[0], SET_BENEFICIARY_GATE, "setBeneficiaryGate");
        _noPoseLine(r, "beneficiaryGate()");
        assertEq(r.gateSet, 1, "one BeneficiaryGateSet event");
        assertEq(ComplianceOFTAdapter(g.adapter).beneficiaryGate(), g.gate, "the new adapter's gate is the new gate");
        assertEq(_oldGeneration(), old, "the old generation is unchanged");

        _envBeneficiaryGate(S, g.adapter, g.gate, g.wrapSgd);
        _sendsNothing(_run(script, IRedeploySource.beneficiaryGate.selector), "second beneficiaryGate()");
    }

    /// "If it differs": an adapter that already points to another gate is pointed to NEW_BENEFICIARY_GATE.
    function test_BeneficiaryGate_AnAdapterHoldingAnotherGate_IsPointedToTheNewOne() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        address first = _newGate(_modelParams(S, g.wrapSgd), _threeCodes());
        vm.prank(S);
        ComplianceOFTAdapter(g.adapter).setBeneficiaryGate(first);
        _envBeneficiaryGate(S, g.adapter, g.gate, g.wrapSgd);
        Run memory r = _run(script, IRedeploySource.beneficiaryGate.selector);
        _succeeded(r, "beneficiaryGate() over an adapter holding another gate");
        assertEq(r.calls, 1, "one transaction");
        assertEq(ComplianceOFTAdapter(g.adapter).beneficiaryGate(), g.gate, "the new adapter's gate is the new gate");
    }

    /// The gate must check proofs bound to the new arrival wrapper: a gate for another wrapper (the model gate, for the
    /// old wSGDX; a gate for a third address) is refused before any write.
    function test_BeneficiaryGate_AGateForAnotherArrivalWrapper_Refused() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        _envBeneficiaryGate(S, g.adapter, BENEFICIARY_GATE, g.wrapSgd);
        _refusedNaming(
            _run(script, IRedeploySource.beneficiaryGate.selector),
            "arrivalWrapper",
            "beneficiaryGate() with the model gate (for the old wSGDX)"
        );
        address third = _newGate(_modelParams(S, makeAddr("a third arrival wrapper")), _threeCodes());
        _envBeneficiaryGate(S, g.adapter, third, g.wrapSgd);
        _refusedNaming(
            _run(script, IRedeploySource.beneficiaryGate.selector),
            "arrivalWrapper",
            "beneficiaryGate() with a gate for a third wrapper"
        );
        assertEq(ComplianceOFTAdapter(g.adapter).beneficiaryGate(), address(0), "the new adapter keeps no gate");
    }

    function test_BeneficiaryGate_TheOldAdapterAWrongSignerOrAMissingVariable_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        bytes32 old = _oldGeneration();
        _envBeneficiaryGate(S, SRC_ADAPTER_FX, g.gate, g.wrapSgd);
        _refusedNaming(
            _run(script, IRedeploySource.beneficiaryGate.selector),
            "NEW_ADAPTER",
            "beneficiaryGate() on the old adapter (the test Safe's)"
        );
        assertEq(_oldGeneration(), old, "the old generation is unchanged");

        _envBeneficiaryGate(makeAddr("not the owner"), g.adapter, g.gate, g.wrapSgd);
        _refusedNaming(
            _run(script, IRedeploySource.beneficiaryGate.selector),
            "SIGNER",
            "beneficiaryGate() with a SIGNER that owns nothing"
        );

        _envBeneficiaryGate(S, g.adapter, makeAddr("no gate here"), g.wrapSgd);
        _refusedNaming(
            _run(script, IRedeploySource.beneficiaryGate.selector),
            "NEW_BENEFICIARY_GATE",
            "beneficiaryGate() with a gate without code"
        );

        _envBeneficiaryGate(S, g.adapter, g.gate, g.wrapSgd);
        _eachMissingVariableRefused(
            script,
            IRedeploySource.beneficiaryGate.selector,
            _list("SIGNER", "NEW_ADAPTER", "NEW_BENEFICIARY_GATE", "NEW_WRAP_SGD"),
            "beneficiaryGate()"
        );
        assertEq(ComplianceOFTAdapter(g.adapter).beneficiaryGate(), address(0), "the new adapter keeps no gate");
    }

    /// R2b-6b (red on the reviewed script, which reads arrivalWrapper() alone): NEW_BENEFICIARY_GATE's relayer() must
    /// be SIGNER, as mirrorKeys() requires. BeneficiaryMirrorGate's constructor is open: anyone can deploy a gate whose
    /// arrivalWrapper() is the new wSGDX, with its own relayer and so its own keys. Such a gate, deployed by another
    /// account with the model's other parameters and codes, is refused before any write, the reason naming
    /// NEW_BENEFICIARY_GATE and its relayer; the new adapter keeps no gate. Control: S's gate on the same adapter is set.
    function test_BeneficiaryGate_AGateAnotherAccountRelays_RefusedNamingIt() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        address other = makeAddr("another relayer");
        vm.prank(other);
        address foreign = address(new BeneficiaryMirrorGate(_modelParams(other, g.wrapSgd), _threeCodes()));
        assertEq(BeneficiaryMirrorGate(foreign).arrivalWrapper(), g.wrapSgd, "precondition: its arrivalWrapper() is the new wSGDX");
        assertEq(BeneficiaryMirrorGate(foreign).relayer(), other, "precondition: another account relays it");
        assertEq(ComplianceOFTAdapter(g.adapter).owner(), S, "precondition: SIGNER owns NEW_ADAPTER");

        _envBeneficiaryGate(S, g.adapter, foreign, g.wrapSgd);
        Run memory r = _run(script, IRedeploySource.beneficiaryGate.selector);
        string memory what = "beneficiaryGate() with a gate another account relays";
        _refusedNaming(r, "NEW_BENEFICIARY_GATE", what);
        _contains(r.reason, "relayer", string.concat(what, ": the refusal is about its relayer"));
        assertEq(ComplianceOFTAdapter(g.adapter).beneficiaryGate(), address(0), string.concat(what, ": the new adapter keeps no gate"));

        _envBeneficiaryGate(S, g.adapter, g.gate, g.wrapSgd);
        Run memory c = _run(script, IRedeploySource.beneficiaryGate.selector);
        _succeeded(c, "control: beneficiaryGate() with S's gate");
        assertEq(c.calls, 1, "control: one transaction");
        assertEq(ComplianceOFTAdapter(g.adapter).beneficiaryGate(), g.gate, "control: the new adapter's gate is S's");
    }

    // ═══ bind(): src-bind, the line that cannot be undone ════════════════════════════════════════════

    function test_Bind_OneTransactionBindsTheNewComposer() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        assertEq(
            g.composer.code.length,
            0,
            "precondition: NEW_COMPOSER holds no code on Sepolia (it lives on Arbitrum Sepolia)"
        );
        assertEq(
            ReturnReceiver(g.receiver).trustedComposer(), address(0), "precondition: the new receiver is not bound"
        );
        bytes32 old = _oldGeneration();
        _envBind(S, g.receiver, g);
        _poisonOldScriptNames();
        Run memory r = _run(script, IRedeploySource.bind.selector);
        _succeeded(r, "bind()");
        assertEq(r.creates, 0, "bind() creates nothing");
        assertEq(r.calls, 1, "bind() sends one transaction");
        assertEq(r.targets[0], g.receiver, "towards the new receiver");
        assertEq(r.selectors[0], BIND_COMPOSER, "bindComposer");
        _noPoseLine(r, "bind()");
        assertEq(ReturnReceiver(g.receiver).trustedComposer(), g.composer, "the new receiver trusts NEW_COMPOSER");
        assertEq(
            ReturnReceiver(RETURN_RECEIVER).trustedComposer(),
            COMPOSER_ARBITRUM_FX,
            "the old receiver still trusts the old composer"
        );
        assertEq(_oldGeneration(), old, "the old generation is unchanged");
    }

    /// The plan: binding an already-bound receiver is refused. Bound to the same composer (a replay), bound to
    /// another, and the old receiver itself: refused before any transaction, the binding left as it was.
    function test_Bind_AnAlreadyBoundReceiver_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        vm.prank(S);
        ReturnReceiver(g.receiver).bindComposer(g.composer);

        _envBind(S, g.receiver, g);
        _refusedNaming(
            _run(script, IRedeploySource.bind.selector), "NEW_RETURN_RECEIVER", "bind() again with the same composer"
        );

        Gen memory other = _copy(g);
        other.composer = makeAddr("another composer");
        _envBind(S, g.receiver, other);
        _refusedNaming(
            _run(script, IRedeploySource.bind.selector),
            "NEW_RETURN_RECEIVER",
            "bind() of a bound receiver to another composer"
        );
        assertEq(ReturnReceiver(g.receiver).trustedComposer(), g.composer, "the binding is left as it was");

        Gen memory old = _copy(g);
        old.adapter = SRC_ADAPTER_FX;
        old.wrap = WRAP_SRC;
        _envBind(S, RETURN_RECEIVER, old);
        _refusedBeforeAnyWrite(_run(script, IRedeploySource.bind.selector), "bind() of the old receiver");
        assertEq(
            ReturnReceiver(RETURN_RECEIVER).trustedComposer(),
            COMPOSER_ARBITRUM_FX,
            "the old receiver still trusts the old composer"
        );
    }

    /// The composer: never zero, never the composer of the old generation (the model receiver's trustedComposer()).
    function test_Bind_ComposerZeroOrTheOldComposer_RefusedNamingNewComposer() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        assertEq(
            ReturnReceiver(RETURN_RECEIVER).trustedComposer(),
            COMPOSER_ARBITRUM_FX,
            "precondition: the model receiver trusts the old composer"
        );

        g.composer = address(0);
        _envBind(S, g.receiver, g);
        _refusedNaming(
            _run(script, IRedeploySource.bind.selector), "NEW_COMPOSER", "bind() with NEW_COMPOSER the zero address"
        );

        g.composer = COMPOSER_ARBITRUM_FX;
        _envBind(S, g.receiver, g);
        _refusedNaming(_run(script, IRedeploySource.bind.selector), "NEW_COMPOSER", "bind() with the old composer");

        assertEq(ReturnReceiver(g.receiver).trustedComposer(), address(0), "the new receiver stays unbound");
    }

    /// The receiver is the one of this generation: SIGNER's, over NEW_ADAPTER and NEW_WRAP.
    function test_Bind_AReceiverOfAnotherOwnerAdapterOrWrapper_Refused() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();

        address foreign = _receiverOver(makeAddr("another deployer"), g.adapter, g.wrap);
        _envBind(S, foreign, g);
        _refusedNaming(
            _run(script, IRedeploySource.bind.selector),
            "NEW_RETURN_RECEIVER",
            "bind() of a receiver another account owns"
        );
        assertEq(ReturnReceiver(foreign).trustedComposer(), address(0), "it stays unbound");

        address overOldAdapter = _receiverOver(S, SRC_ADAPTER_FX, g.wrap);
        _envBind(S, overOldAdapter, g);
        _refusedNaming(
            _run(script, IRedeploySource.bind.selector),
            "NEW_ADAPTER",
            "bind() of a receiver built over the old adapter"
        );
        assertEq(ReturnReceiver(overOldAdapter).trustedComposer(), address(0), "it stays unbound");

        address overOldWrap = _receiverOver(S, g.adapter, WRAP_SRC);
        _envBind(S, overOldWrap, g);
        _refusedNaming(
            _run(script, IRedeploySource.bind.selector), "NEW_WRAP", "bind() of a receiver built over the old wEURX"
        );
        assertEq(ReturnReceiver(overOldWrap).trustedComposer(), address(0), "it stays unbound");
    }

    function test_Bind_WrongSignerOrMissingVariable_RefusedBeforeAnyWrite() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        _envBind(makeAddr("not the owner"), g.receiver, g);
        _refusedNaming(_run(script, IRedeploySource.bind.selector), "SIGNER", "bind() with a SIGNER that owns nothing");
        _envBind(S, g.receiver, g);
        _eachMissingVariableRefused(
            script,
            IRedeploySource.bind.selector,
            _list6("SIGNER", "MODEL_RETURN_RECEIVER", "NEW_RETURN_RECEIVER", "NEW_ADAPTER", "NEW_WRAP", "NEW_COMPOSER"),
            "bind()"
        );
        _envBind(S, makeAddr("no receiver here"), g);
        _refusedNaming(
            _run(script, IRedeploySource.bind.selector), "NEW_RETURN_RECEIVER", "bind() of a receiver without code"
        );
        assertEq(ReturnReceiver(g.receiver).trustedComposer(), address(0), "the new receiver stays unbound");
    }

    // ── R2b-6b: bind() ties MODEL_RETURN_RECEIVER to the model ──────────────────────────────────────────────

    /// R2b-6b (red on the reviewed script): MODEL_RETURN_RECEIVER is the receiver of the old generation, never the one
    /// being bound. Both set to the new receiver (S's, not bound, over NEW_ADAPTER and NEW_WRAP: its trustedComposer()
    /// is 0) with NEW_COMPOSER the old composer: the old-composer check compares the old composer with 0, and today the
    /// irreversible bindComposer runs. Refused before any write, the reason naming MODEL_RETURN_RECEIVER; the new
    /// receiver stays unbound. Control: the old receiver as the model and a new composer: bound.
    function test_Bind_ModelReceiverEqualToTheNewReceiver_WithTheOldComposer_RefusedNamingTheModel() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        assertEq(ReturnReceiver(g.receiver).owner(), S, "precondition: the new receiver is SIGNER's");
        assertEq(ReturnReceiver(g.receiver).trustedComposer(), address(0), "precondition: the new receiver is not bound");
        address fresh = g.composer;
        g.composer = COMPOSER_ARBITRUM_FX;
        _envBind(S, g.receiver, g);
        _setAddress("MODEL_RETURN_RECEIVER", g.receiver);
        string memory what = "bind() with MODEL_RETURN_RECEIVER the new receiver and NEW_COMPOSER the old composer";
        _refusedNaming(_run(script, IRedeploySource.bind.selector), "MODEL_RETURN_RECEIVER", what);
        assertEq(ReturnReceiver(g.receiver).trustedComposer(), address(0), string.concat(what, ": the new receiver stays unbound"));

        g.composer = fresh;
        _envBind(S, g.receiver, g);
        Run memory c = _run(script, IRedeploySource.bind.selector);
        _succeeded(c, "control: bind() from the old receiver, with a new composer");
        assertEq(c.calls, 1, "control: one transaction");
        assertEq(ReturnReceiver(g.receiver).trustedComposer(), fresh, "control: the new receiver trusts the new composer");
    }

    /// R2b-6b (red on the reviewed script): SIGNER must own MODEL_RETURN_RECEIVER, as returnReceiver() requires. A
    /// receiver another account deployed over the old adapter and the old wEURX, first never bound (trustedComposer() 0),
    /// then bound by its owner to a third composer; NEW_COMPOSER the old composer each time, so the old-composer check
    /// alone cannot refuse it. Refused before any write, the reason naming MODEL_RETURN_RECEIVER; the new receiver stays
    /// unbound. Control: the old receiver (S's) as the model and a new composer: bound.
    function test_Bind_AModelReceiverSignerDoesNotOwn_WithTheOldComposer_RefusedNamingTheModel() public {
        selectSepolia();
        address script = _script();
        Gen memory g = _newGeneration();
        address other = makeAddr("another deployer");
        address unbound = _receiverOver(other, SRC_ADAPTER_FX, WRAP_SRC);
        address bound = _receiverOver(other, SRC_ADAPTER_FX, WRAP_SRC);
        vm.prank(other);
        ReturnReceiver(bound).bindComposer(makeAddr("a third composer"));
        address[2] memory models = [unbound, bound];
        string[2] memory labels = [
            "bind() from a model receiver another account owns, never bound",
            "bind() from a model receiver another account owns, bound to a third composer"
        ];
        address fresh = g.composer;
        g.composer = COMPOSER_ARBITRUM_FX;
        for (uint256 k; k < 2; ++k) {
            assertEq(ReturnReceiver(models[k]).owner(), other, string.concat(labels[k], ": precondition: another owner"));
            assertTrue(
                ReturnReceiver(models[k]).trustedComposer() != COMPOSER_ARBITRUM_FX,
                string.concat(labels[k], ": precondition: it does not trust the old composer")
            );
            _envBind(S, g.receiver, g);
            _setAddress("MODEL_RETURN_RECEIVER", models[k]);
            _refusedNaming(_run(script, IRedeploySource.bind.selector), "MODEL_RETURN_RECEIVER", labels[k]);
            assertEq(ReturnReceiver(g.receiver).trustedComposer(), address(0), string.concat(labels[k], ": the new receiver stays unbound"));
        }

        g.composer = fresh;
        _envBind(S, g.receiver, g);
        Run memory c = _run(script, IRedeploySource.bind.selector);
        _succeeded(c, "control: bind() from the old receiver, with a new composer");
        assertEq(ReturnReceiver(g.receiver).trustedComposer(), fresh, "control: the new receiver trusts the new composer");
    }

    /// Control, passes today, on both forks: what bind() sets on Sepolia is one half of a pair. On the old generation
    /// the receiver trusts the composer, and on Arbitrum Sepolia that composer names the receiver, sits behind the
    /// reception adapter that admits it, and delivers through the wrapper the source gate binds its proofs to. These
    /// are the reads run-step makes on the new generation before src-bind (plan section 5): the script, on Sepolia,
    /// cannot make them.
    function test_Control_TheOldGenerationHoldsTheCrossChainPairBindCompletes() public {
        selectSepolia();
        address trusted = ReturnReceiver(RETURN_RECEIVER).trustedComposer();
        address arrival = BeneficiaryMirrorGate(BENEFICIARY_GATE).arrivalWrapper();
        assertEq(trusted, COMPOSER_ARBITRUM_FX, "Sepolia: the old receiver trusts the old composer");
        assertEq(trusted.code.length, 0, "Sepolia: the composer's address holds no code on this chain");
        selectArbitrum();
        IArrivalComposerReads c = IArrivalComposerReads(trusted);
        assertEq(
            c.returnReceiver(), RETURN_RECEIVER, "Arbitrum Sepolia: the composer's returnReceiver() is the receiver"
        );
        assertEq(c.adapter(), RECV_ADAPTER_EUR, "Arbitrum Sepolia: the composer's adapter() is the reception adapter");
        assertTrue(
            ComplianceOFTAdapter(RECV_ADAPTER_EUR).composers(trusted),
            "Arbitrum Sepolia: that adapter admits the composer"
        );
        assertEq(c.wrapperSgd(), WRAP_SGD, "Arbitrum Sepolia: the composer's wrapperSgd() is the wSGDX");
        assertEq(c.wrapperSgd(), arrival, "the source gate's arrivalWrapper() is the composer's wrapperSgd()");
    }

    // ═══ the chain ═══════════════════════════════════════════════════════════════════════════════════

    /// Every function, on Arbitrum Sepolia, with an environment that names contracts of that chain: refused before
    /// any write, the reason naming the chain the script requires.
    function test_EveryFunction_OnArbitrumSepolia_RefusedBeforeAnyWriteNamingTheChain() public {
        selectArbitrum();
        address script = _script();
        address w = _newGatedWrapper(_dst(), WRAP_EUR);
        address a = _adapterOver(w);
        address model = _receiverOver(S, RECV_ADAPTER_EUR, WRAP_EUR);
        address rr = _receiverOver(S, a, w);
        address modelGate = _newGate(_modelParams(S, WRAP_SGD), _threeCodes());
        address newGate = _newGate(_modelParams(S, makeAddr("a new wSGDX")), _threeCodes());
        vm.prank(S);
        BeneficiaryMirrorGate(modelGate).mirrorKey(MODEL_ORG, MODEL_MIRRORED_SIGNER, true);

        _begin(S);
        _setAddress("MODEL_WRAP", WRAP_EUR);
        _setAddress("NEW_WRAP", w);
        vm.setEnv("COUNT", "3");
        vm.setEnv("POSE_NAME", "WRAP_SRC");
        _setAddress("MODEL_ADAPTER", RECV_ADAPTER_EUR);
        _setAddress("ADAPTER", a);
        _setAddress("COMPOSER", rr);
        _setAddress("MODEL_RETURN_RECEIVER", model);
        _setAddress("NEW_RETURN_RECEIVER", rr);
        _setAddress("NEW_ADAPTER", a);
        _setAddress("MODEL_BENEFICIARY_GATE", modelGate);
        _setAddress("NEW_BENEFICIARY_GATE", newGate);
        _setAddress("NEW_WRAP_SGD", makeAddr("a new wSGDX"));
        _setAddress("NEW_COMPOSER", makeAddr("a new composer"));
        vm.setEnv("KEYS", _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER));
        vm.setEnv("THRESHOLDS", "");

        bytes4[9] memory fns = [
            IRedeploySource.wrapper.selector,
            IRedeploySource.gate.selector,
            IRedeploySource.adapter.selector,
            IRedeploySource.returnReceiver.selector,
            IRedeploySource.admit.selector,
            IRedeploySource.mirrorGate.selector,
            IRedeploySource.mirrorKeys.selector,
            IRedeploySource.beneficiaryGate.selector,
            IRedeploySource.bind.selector
        ];
        for (uint256 i; i < fns.length; ++i) {
            _refusedNaming(
                _run(script, fns[i]),
                "11155111",
                string.concat("RedeploySource, function ", vm.toString(i), ", on chain 421614")
            );
        }
        assertEq(ReturnReceiver(rr).trustedComposer(), address(0), "nothing bound on chain 421614");
    }

    // ═══ the source steps in runbook order (plan section 6, steps 8 to 12, 14 to 16, 23) ═════════════

    function test_SourceSteps_InRunbookOrder_OneCreatePerBroadcast_OldGenerationUnchanged() public {
        selectSepolia();
        address script = _script();
        bytes32 old = _oldGeneration();
        Gen memory g;
        g.wrapSgd = makeAddr("the new wSGDX on Arbitrum Sepolia");
        g.composer = makeAddr("the new composer on Arbitrum Sepolia");
        string memory keys = _pair(MODEL_ORG, MODEL_MIRRORED_SIGNER);

        _envWrapper(S, WRAP_SRC, "WRAP_SRC");
        g.wrap = _createStep(script, IRedeploySource.wrapper.selector, "src-wrap", "WRAP_SRC");

        _envGate(S, WRAP_SRC, g.wrap, 3);
        Run memory r = _run(script, IRedeploySource.gate.selector);
        _configStep(r, "src-gate");
        _onlyGateTargets(r, g.wrap, _src());

        _envAdapter(S, SRC_ADAPTER_FX, g.wrap, "SRC_ADAPTER_FX");
        g.adapter = _createStep(script, IRedeploySource.adapter.selector, "src-adapter", "SRC_ADAPTER_FX");

        _envReceiver(S, RETURN_RECEIVER, g.adapter, g.wrap, "RETURN_RECEIVER");
        g.receiver = _createStep(script, IRedeploySource.returnReceiver.selector, "src-receiver", "RETURN_RECEIVER");

        _envAdmit(S, g.adapter, g.receiver);
        r = _run(script, IRedeploySource.admit.selector);
        _configStep(r, "src-admit-receiver");
        assertEq(r.calls, 1, "src-admit-receiver: one transaction");
        assertEq(r.targets[0], g.adapter, "src-admit-receiver: towards the new adapter");

        _envMirrorGate(S, BENEFICIARY_GATE, g.wrapSgd, "BENEFICIARY_GATE");
        g.gate = _createStep(script, IRedeploySource.mirrorGate.selector, "src-mirror-gate", "BENEFICIARY_GATE");

        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, "");
        r = _run(script, IRedeploySource.mirrorKeys.selector);
        _configStep(r, "src-mirror-keys");
        assertEq(r.calls, 1, "src-mirror-keys: one transaction");
        assertEq(r.targets[0], g.gate, "src-mirror-keys: towards the new gate");

        _envBeneficiaryGate(S, g.adapter, g.gate, g.wrapSgd);
        r = _run(script, IRedeploySource.beneficiaryGate.selector);
        _configStep(r, "src-gate-on-adapter");
        assertEq(r.calls, 1, "src-gate-on-adapter: one transaction");
        assertEq(r.targets[0], g.adapter, "src-gate-on-adapter: towards the new adapter");

        _envBind(S, g.receiver, g);
        r = _run(script, IRedeploySource.bind.selector);
        _configStep(r, "src-bind");
        assertEq(r.calls, 1, "src-bind: one transaction");
        assertEq(r.targets[0], g.receiver, "src-bind: towards the new receiver");

        _runbookReadbacks(g);

        // a second pass of the configuration steps sends nothing; the binding is refused
        _envGate(S, WRAP_SRC, g.wrap, 3);
        _sendsNothing(_run(script, IRedeploySource.gate.selector), "src-gate again");
        _envAdmit(S, g.adapter, g.receiver);
        _sendsNothing(_run(script, IRedeploySource.admit.selector), "src-admit-receiver again");
        _envMirrorKeys(S, BENEFICIARY_GATE, g.gate, keys, "");
        _sendsNothing(_run(script, IRedeploySource.mirrorKeys.selector), "src-mirror-keys again");
        _envBeneficiaryGate(S, g.adapter, g.gate, g.wrapSgd);
        _sendsNothing(_run(script, IRedeploySource.beneficiaryGate.selector), "src-gate-on-adapter again");
        _envBind(S, g.receiver, g);
        _refusedNaming(_run(script, IRedeploySource.bind.selector), "NEW_RETURN_RECEIVER", "src-bind again");

        assertEq(_oldGeneration(), old, "the old generation is unchanged after the source steps");
    }

    /// The readbacks of the runbook (plan section 6) after the nine source steps.
    function _runbookReadbacks(Gen memory g) internal view {
        _isTheModelsCopy(g.wrap);
        assertEq(PolicyWrapperOZ4(g.wrap).policyManager(), MANAGER_SRC, "new wEURX: the reused manager");
        _listIs(_src(), g.wrap, "new source wEURX");
        _configIsTheModels(_src(), g.wrap, WRAP_SRC, false, "new source wEURX");
        ComplianceOFTAdapter a = ComplianceOFTAdapter(g.adapter);
        assertEq(a.owner(), S, "new adapter: owner S");
        assertEq(IEndpointDelegatesSource(ENDPOINT).delegates(g.adapter), S, "new adapter: delegate S");
        assertEq(a.policyWrapper(), g.wrap, "new adapter: over the new wEURX");
        assertEq(a.peers(ARBITRUM_EID), bytes32(0), "new adapter: no peer");
        assertTrue(a.composers(g.receiver), "new adapter: the new receiver admitted");
        assertFalse(a.composers(RETURN_RECEIVER), "new adapter: the old receiver not admitted");
        assertEq(a.beneficiaryGate(), g.gate, "new adapter: the new gate");
        ReturnReceiver rr = ReturnReceiver(g.receiver);
        assertEq(rr.owner(), S, "new receiver: owner S");
        assertEq(rr.endpoint(), ENDPOINT, "new receiver: endpoint");
        assertEq(address(rr.adapter()), g.adapter, "new receiver: adapter");
        assertEq(address(rr.wrapper()), g.wrap, "new receiver: wrapper");
        assertEq(rr.trustedComposer(), g.composer, "new receiver: bound to the new composer");
        _gateLiterals(g.gate);
        assertEq(BeneficiaryMirrorGate(g.gate).arrivalWrapper(), g.wrapSgd, "new gate: the new wSGDX");
        assertEq(
            abi.encode(_codeWords(g.gate)), abi.encode(_codeWords(BENEFICIARY_GATE)), "new gate: the model's codes"
        );
        assertTrue(
            BeneficiaryMirrorGate(g.gate).keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), "new gate: the model's key"
        );
    }

    // ═══ the environment ═════════════════════════════════════════════════════════════════════════════

    function _envWrapper(address signer, address model, string memory poseName) internal {
        _begin(signer);
        _setAddress("MODEL_WRAP", model);
        vm.setEnv("POSE_NAME", poseName);
    }

    function _envGate(address signer, address model, address newWrap, uint256 count) internal {
        _begin(signer);
        _setAddress("MODEL_WRAP", model);
        _setAddress("NEW_WRAP", newWrap);
        vm.setEnv("COUNT", vm.toString(count));
    }

    function _envAdapter(address signer, address modelAdapter, address newWrap, string memory poseName) internal {
        _begin(signer);
        _setAddress("MODEL_ADAPTER", modelAdapter);
        _setAddress("NEW_WRAP", newWrap);
        vm.setEnv("POSE_NAME", poseName);
    }

    function _envReceiver(
        address signer,
        address modelReceiver,
        address newAdapter,
        address newWrap,
        string memory poseName
    ) internal {
        _begin(signer);
        _setAddress("MODEL_RETURN_RECEIVER", modelReceiver);
        _setAddress("NEW_ADAPTER", newAdapter);
        _setAddress("NEW_WRAP", newWrap);
        vm.setEnv("POSE_NAME", poseName);
    }

    function _envAdmit(address signer, address adapter_, address composer_) internal {
        _begin(signer);
        _setAddress("ADAPTER", adapter_);
        _setAddress("COMPOSER", composer_);
    }

    function _envMirrorGate(address signer, address modelGate, address newWrapSgd, string memory poseName) internal {
        _begin(signer);
        _setAddress("MODEL_BENEFICIARY_GATE", modelGate);
        _setAddress("NEW_WRAP_SGD", newWrapSgd);
        vm.setEnv("POSE_NAME", poseName);
    }

    function _envMirrorKeys(
        address signer,
        address modelGate,
        address newGate,
        string memory keys,
        string memory thresholds
    ) internal {
        _begin(signer);
        _setAddress("MODEL_BENEFICIARY_GATE", modelGate);
        _setAddress("NEW_BENEFICIARY_GATE", newGate);
        vm.setEnv("KEYS", keys);
        vm.setEnv("THRESHOLDS", thresholds);
    }

    function _envBeneficiaryGate(address signer, address newAdapter, address newGate, address newWrapSgd) internal {
        _begin(signer);
        _setAddress("NEW_ADAPTER", newAdapter);
        _setAddress("NEW_BENEFICIARY_GATE", newGate);
        _setAddress("NEW_WRAP_SGD", newWrapSgd);
    }

    /// bind() of `receiver`, the rest from `g`; the model is the old receiver.
    function _envBind(address signer, address receiver, Gen memory g) internal {
        _begin(signer);
        _setAddress("MODEL_RETURN_RECEIVER", RETURN_RECEIVER);
        _setAddress("NEW_RETURN_RECEIVER", receiver);
        _setAddress("NEW_ADAPTER", g.adapter);
        _setAddress("NEW_WRAP", g.wrap);
        _setAddress("NEW_COMPOSER", g.composer);
    }

    /// Every name the 2026-10-18 scripts read for the source steps (PoseDurcie.s.sol adaptateur(), lier(), miroir();
    /// DeployReturnReceiver.s.sol), set to a value the models do not hold.
    function _poisonOldScriptNames() internal {
        address poison = makeAddr("a value the models do not hold");
        string[12] memory addresses = [
            "LZ_ENDPOINT_V2",
            "EURX_SEPOLIA",
            "WRAP_SRC",
            "WRAP_DST",
            "SRC_ADAPTER_FX",
            "RETURN_RECEIVER",
            "BENEFICIARY_GATE",
            "COMPOSER_ARBITRUM_FX",
            "MIRROR_RELAYER",
            "SEAL_DST",
            "NODE_DEMO_ADDRESS",
            "IDENTITY_GATED_SRC"
        ];
        for (uint256 i; i < addresses.length; ++i) {
            _setAddress(addresses[i], poison);
        }
        vm.setEnv("TRANSIT_MARGIN", "7");
        vm.setEnv("QUOTE_LEN", "7");
    }

    function _setAddress(string memory name, address value) internal {
        vm.setEnv(name, vm.toString(value));
    }

    /// Marks the environment as this test's (forge runs test functions in parallel and they share it), empties every
    /// variable a function of the script may read, and sets SIGNER: a run sees its own variables and no other.
    function _begin(address signer) internal {
        lease = string.concat(vm.toString(msg.sig), "-", vm.toString(++leaseCount));
        vm.setEnv(LEASE, lease);
        string[16] memory names = [
            "MODEL_WRAP",
            "POSE_NAME",
            "NEW_WRAP",
            "COUNT",
            "MODEL_ADAPTER",
            "ADAPTER",
            "COMPOSER",
            "MODEL_RETURN_RECEIVER",
            "NEW_RETURN_RECEIVER",
            "NEW_ADAPTER",
            "MODEL_BENEFICIARY_GATE",
            "NEW_BENEFICIARY_GATE",
            "NEW_WRAP_SGD",
            "NEW_COMPOSER",
            "KEYS",
            "THRESHOLDS"
        ];
        for (uint256 i; i < names.length; ++i) {
            vm.setEnv(names[i], "");
        }
        signerInEnv = signer;
        _setAddress("SIGNER", signer);
    }

    function _checkLease() internal view {
        if (keccak256(bytes(vm.envOr(LEASE, string("")))) != keccak256(bytes(lease))) {
            revert("another test changed the environment during this one: run forge test with --threads 1");
        }
    }

    // ═══ running a script function ═══════════════════════════════════════════════════════════════════

    /// The script under test, deployed on the selected fork. Absent, the test fails naming it.
    function _script() internal returns (address) {
        return _deploy(SCRIPT, "test-layerzero/RedeploySource.s.sol with contract RedeploySource");
    }

    /// The reviewed destination script (R2b-6), for the two points carried into the shared base.
    function _destScript() internal returns (address) {
        return _deploy(DEST_SCRIPT, "test-layerzero/RedeployDest.s.sol with contract RedeployDest");
    }

    function _deploy(string memory artifact, string memory required) private returns (address script) {
        try vm.deployCode(artifact) returns (address deployed) {
            script = deployed;
        } catch (bytes memory err) {
            revert(string.concat("no compiled ", artifact, ": ", required, " is required (forge: ", _reason(err), ")"));
        }
    }

    function _creationCode(string memory artifact, string memory required) private view returns (bytes memory code) {
        try vm.getCode(artifact) returns (bytes memory got) {
            code = got;
        } catch (bytes memory err) {
            revert(string.concat("no compiled ", artifact, ": ", required, " is required (forge: ", _reason(err), ")"));
        }
        assertGt(code.length, 0, string.concat(artifact, " has creation code"));
    }

    function _run(address script, bytes4 fn) internal returns (Run memory r) {
        vm.setEnv(POSE_LINES, "");
        vm.etch(CONSOLE, recorderCode);
        vm.allowCheatcodes(CONSOLE); // on a fork, an account calls a cheatcode only once allowed
        vm.recordLogs();
        vm.startStateDiffRecording();
        (bool ok, bytes memory ret) = script.call(abi.encodeWithSelector(fn));
        VmSafe.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        VmSafe.Log[] memory logs = vm.getRecordedLogs();
        _checkLease();
        r.ok = ok;
        if (!ok) r.reason = _reason(ret);
        r.pose = vm.envOr(POSE_LINES, string(""));
        r.poseLines = bytes(r.pose).length == 0 ? 0 : vm.split(r.pose, "|").length;
        for (uint256 i; i < accesses.length; ++i) {
            _count(r, accesses[i]);
        }
        r.logs = logs.length;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length == 0) continue;
            bytes32 topic = logs[i].topics[0];
            if (topic == POLICY_ADDED) ++r.policyAdded;
            if (topic == COMPOSER_SET) ++r.composerSet;
            if (topic == KEY_MIRRORED) ++r.keyMirrored;
            if (topic == THRESHOLD_MIRRORED) ++r.thresholdMirrored;
            if (topic == GATE_SET) ++r.gateSet;
        }
    }

    function _count(Run memory r, VmSafe.AccountAccess memory x) private view {
        bool isCall = x.kind == VmSafe.AccountAccessKind.Call;
        if (isCall && _selector(x.data) == REMOVE_POLICY) ++r.removes;
        if (x.accessor != S && x.accessor != signerInEnv) return;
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

    function _createStep(address script, bytes4 fn, string memory step, string memory poseName)
        internal
        returns (address)
    {
        uint64 nonce = vm.getNonce(S);
        Run memory r = _run(script, fn);
        _succeeded(r, step);
        _oneCreateOnly(r, step);
        assertEq(r.created, vm.computeCreateAddress(S, nonce), string.concat(step, ": S's CREATE at S's nonce"));
        _posed(r, poseName, step);
        return r.created;
    }

    function _configStep(Run memory r, string memory step) internal pure {
        _succeeded(r, step);
        assertEq(r.creates, 0, string.concat(step, ": creates nothing"));
        assertEq(r.removes, 0, string.concat(step, ": no removePolicy"));
        assertGt(r.calls, 0, string.concat(step, ": the first run sends its configuration"));
        _noPoseLine(r, step);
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
        _noPoseLine(r, what);
    }

    function _refusedBeforeAnyWrite(Run memory r, string memory what) internal pure {
        assertFalse(r.ok, string.concat(what, ": must revert"));
        assertEq(r.creates, 0, string.concat(what, ": refused before any CREATE"));
        assertEq(r.calls, 0, string.concat(what, ": refused before any transaction"));
        assertEq(r.removes, 0, string.concat(what, ": no removePolicy"));
        assertGt(bytes(r.reason).length, 0, string.concat(what, ": the revert gives a reason"));
        _noPoseLine(r, what);
    }

    /// The run printed exactly one line `POSE <name>=<address>`, in the form update-tracker-set reads (nothing before,
    /// nothing after, no space around the equal sign), the address being the contract the run created.
    function _posed(Run memory r, string memory name, string memory what) internal pure {
        assertEq(r.poseLines, 1, string.concat(what, ": one POSE line, got \"", r.pose, "\""));
        string memory head = string.concat("POSE ", name, "=");
        assertEq(
            bytes(r.pose).length,
            bytes(head).length + 42,
            string.concat(what, ": the POSE line is `", head, "` and an address, got \"", r.pose, "\"")
        );
        string[] memory parts = vm.split(r.pose, "=");
        assertEq(parts.length, 2, string.concat(what, ": one equal sign in \"", r.pose, "\""));
        assertEq(parts[0], string.concat("POSE ", name), string.concat(what, ": the POSE line carries POSE_NAME"));
        assertEq(
            vm.parseAddress(parts[1]), r.created, string.concat(what, ": the POSE line carries the address created")
        );
    }

    /// Only a step that deploys prints a POSE line.
    function _noPoseLine(Run memory r, string memory what) internal pure {
        assertEq(r.poseLines, 0, string.concat(what, ": no POSE line, got \"", r.pose, "\""));
    }

    /// Refused before any write, with a reason that names `needle` (the variable at fault, or the chain required).
    function _refusedNaming(Run memory r, string memory needle, string memory what) internal pure {
        _refusedBeforeAnyWrite(r, what);
        _contains(r.reason, needle, string.concat(what, ": the refusal names ", needle));
    }

    /// With the environment of a run that would be accepted: each variable of `names`, emptied in turn, is refused
    /// before any write, the reason naming it.
    function _eachMissingVariableRefused(address script, bytes4 fn, string[] memory names, string memory what)
        internal
    {
        for (uint256 i; i < names.length; ++i) {
            string memory kept = vm.envString(names[i]);
            vm.setEnv(names[i], "");
            _refusedNaming(_run(script, fn), names[i], string.concat(what, " with ", names[i], " empty"));
            vm.setEnv(names[i], kept);
        }
    }

    /// adapter() over `wrap` is refused before any write, the reason naming NEW_WRAP.
    function _adapterRefusedNamingNewWrap(address script, address modelAdapter, address wrap, string memory what)
        internal
    {
        _envAdapter(S, modelAdapter, wrap, modelAdapter == RECV_ADAPTER_EUR ? "RECV_ADAPTER_EUR" : "SRC_ADAPTER_FX");
        _refusedNaming(_run(script, IRedeploySource.adapter.selector), "NEW_WRAP", what);
    }

    /// Carried item A, one clause: a wrapper of S holding the model's underlying and configuration on the stack `k`,
    /// which is not what gate() leaves, is refused by adapter() before any write, the reason naming NEW_WRAP.
    ///   0: plugged into another manager, while the model's manager lists the model's three for it;
    ///   1: gated for transfer only; 2: gated for transferFrom only;
    ///   3: [required checks, binding, a foreign policy] on both selectors: not a prefix of the model wrapper's list;
    ///   4: [required checks, binding without its three parameter names] on both selectors.
    function _shapeRefused(
        address script,
        Stack memory k,
        address modelAdapter,
        address model,
        uint256 shape,
        string memory fn
    ) internal {
        address w = _newWrapperBy(S, model);
        _copyTheModelsConfig(k, w, model);
        string memory label;
        if (shape == 0) {
            _appendTheModels(k, w, model, TRANSFER, 3);
            _appendTheModels(k, w, model, TRANSFER_FROM, 3);
            _plugAsOwner(w, address(new AtelierPolicyManager(S, true)));
            label = " over a wrapper plugged into another manager";
        } else if (shape == 1) {
            _appendTheModels(k, w, model, TRANSFER, 3);
            _plugAsOwner(w, k.manager);
            label = " over a wrapper gated for transfer only";
        } else if (shape == 2) {
            _appendTheModels(k, w, model, TRANSFER_FROM, 3);
            _plugAsOwner(w, k.manager);
            label = " over a wrapper gated for transferFrom only";
        } else if (shape == 3) {
            _appendTwoThen(k, w, model, address(new SourceForeignPolicy()));
            _plugAsOwner(w, k.manager);
            label = " over a wrapper listing [required, binding, foreign]";
        } else {
            _appendWithANamelessBinding(k, w, model);
            _plugAsOwner(w, k.manager);
            label = " over a wrapper whose binding has no names";
        }
        assertEq(PolicyWrapperOZ4(w).owner(), S, "precondition: the wrapper is S's");
        _adapterRefusedNamingNewWrap(script, modelAdapter, w, string.concat(fn, label));
    }

    /// gate() writes only the new wrapper, and the reused manager, required checks and binding policies for it.
    function _onlyGateTargets(Run memory r, address newWrap, Stack memory k) internal pure {
        for (uint256 i; i < r.calls && i < 16; ++i) {
            address t = r.targets[i];
            bool allowed = t == newWrap || t == k.manager || t == k.required || t == k.binding;
            assertTrue(allowed, string.concat("gate(): a transaction towards ", vm.toString(t)));
            if (t == k.manager) {
                bytes4 s = r.selectors[i];
                assertTrue(s == ADD_POLICY || s == ADD_POLICY_AT, "gate(): the manager is only appended to");
            }
        }
    }

    /// One setPolicyManager, towards NEW_WRAP, and it is the signer's last transaction.
    function _plugIsLast(Run memory r, address w, string memory what) internal pure {
        assertGt(r.calls, 0, string.concat(what, ": a first run sends transactions"));
        assertLe(r.calls, 16, string.concat(what, ": every transaction recorded in order"));
        uint256 plugs;
        uint256 plugAt;
        for (uint256 i; i < r.calls; ++i) {
            if (r.selectors[i] == SET_POLICY_MANAGER) {
                ++plugs;
                plugAt = i;
                assertEq(r.targets[i], w, string.concat(what, ": setPolicyManager is sent to NEW_WRAP"));
            }
        }
        assertEq(plugs, 1, string.concat(what, ": one setPolicyManager"));
        assertEq(plugAt, r.calls - 1, string.concat(what, ": setPolicyManager is S's last transaction"));
    }

    /// The copy wrapper() makes of the old source wEURX.
    function _isTheModelsCopy(address w) internal view {
        PolicyWrapperOZ4 n = PolicyWrapperOZ4(w);
        PolicyWrapperOZ4 m = PolicyWrapperOZ4(WRAP_SRC);
        assertGt(w.code.length, 0, "the new wrapper has code");
        assertTrue(w != WRAP_SRC, "the new wrapper is not the model");
        assertEq(n.owner(), S, "the new wrapper's owner is S");
        assertEq(n.underlying(), EURX_SEPOLIA, "underlying");
        assertEq(n.underlying(), m.underlying(), "underlying, the model's");
        assertEq(n.name(), "Policy Wrapper wEURX", "name");
        assertEq(n.name(), m.name(), "name, the model's");
        assertEq(n.symbol(), "wEURX", "symbol");
        assertEq(n.symbol(), m.symbol(), "symbol, the model's");
        assertEq(n.decimals(), 18, "decimals");
        assertEq(n.decimals(), m.decimals(), "decimals, the model's");
        assertFalse(n.paused(), "not paused");
        assertEq(n.totalSupply(), 0, "no supply");
    }

    function _listIs(Stack memory k, address w, string memory what) internal view {
        address[] memory expected = new address[](3);
        expected[0] = k.required;
        expected[1] = k.binding;
        expected[2] = k.validator;
        _sameList(_policies(k.manager, w, TRANSFER), expected, string.concat(what, ", transfer"));
        _sameList(_policies(k.manager, w, TRANSFER_FROM), expected, string.concat(what, ", transferFrom"));
    }

    function _listIsTheModelsFirst(Stack memory k, address w, address model, uint256 count, string memory what)
        internal
        view
    {
        bytes4[2] memory sels = [TRANSFER, TRANSFER_FROM];
        AtelierPolicyManager m = AtelierPolicyManager(k.manager);
        for (uint256 s; s < 2; ++s) {
            address[] memory got = m.getPolicies(w, sels[s]);
            address[] memory all = m.getPolicies(model, sels[s]);
            assertEq(got.length, count, string.concat(what, ": length"));
            for (uint256 i; i < count; ++i) {
                assertEq(got[i], all[i], string.concat(what, ": position ", vm.toString(i), " is the model's"));
                assertEq(
                    keccak256(abi.encode(m.getPolicyParameterNames(w, sels[s], got[i]))),
                    keccak256(abi.encode(m.getPolicyParameterNames(model, sels[s], all[i]))),
                    string.concat(what, ": parameter names at position ", vm.toString(i))
                );
            }
            bytes32[] memory leg = m.getPolicyParameterNames(w, sels[s], k.binding);
            assertEq(leg.length, 3, string.concat(what, ": the binding reads three parameters"));
            assertEq(leg[0], keccak256("from"), string.concat(what, ": parameter from"));
            assertEq(leg[1], keccak256("to"), string.concat(what, ": parameter to"));
            assertEq(leg[2], keccak256("amount"), string.concat(what, ": parameter amount"));
        }
    }

    function _configIsTheModels(Stack memory k, address w, address model, bool range, string memory what)
        internal
        view
    {
        AtelierRequiredChecksPolicy req = AtelierRequiredChecksPolicy(k.required);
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
        AtelierEnvelopeBindingPolicy b = AtelierEnvelopeBindingPolicy(k.binding);
        AtelierEnvelopeBindingPolicy.Config memory c = b.binding(w);
        assertTrue(c.enabled, string.concat(what, ": binding enabled"));
        assertEq(c.ttl, 3600, string.concat(what, ": binding ttl"));
        assertEq(c.skew, 300, string.concat(what, ": binding skew"));
        assertTrue(c.singleUse, string.concat(what, ": binding single use"));
        assertSameConfig(abi.encode(c), abi.encode(b.binding(model)), string.concat(what, ": the model's binding"));
        assertEq(b.isRange(w), range, string.concat(what, ": isRange"));
        assertEq(b.isRange(w), b.isRange(model), string.concat(what, ": the model's isRange"));
    }

    /// The model gate's values, read on 2026-12-12 at Sepolia block 12320970 (arrivalWrapper aside).
    function _gateLiterals(address gate) internal view {
        BeneficiaryMirrorGate g = BeneficiaryMirrorGate(gate);
        assertEq(g.relayer(), S, "relayer");
        assertEq(g.foreignChainId(), 421614, "foreignChainId");
        assertEq(g.arrivalSeal(), SEAL_DST, "arrivalSeal");
        assertEq(uint256(g.ttl()), 3600, "ttl");
        assertEq(uint256(g.skew()), 300, "skew");
        assertEq(uint256(g.transitMargin()), 300, "transitMargin");
        assertEq(uint256(g.quoteLen()), 0, "quoteLen");
    }

    /// The names of the constructor-filled getters on which the gates `a` and `b` differ, space separated.
    function _gateDiffs(address a, address b) internal view returns (string memory diffs) {
        string[8] memory getters =
            ["relayer", "foreignChainId", "arrivalSeal", "arrivalWrapper", "ttl", "skew", "transitMargin", "quoteLen"];
        for (uint256 i; i < getters.length; ++i) {
            bytes memory call = abi.encodeWithSignature(string.concat(getters[i], "()"));
            (bool okA, bytes memory va) = a.staticcall(call);
            (bool okB, bytes memory vb) = b.staticcall(call);
            assertTrue(okA && okB, string.concat("the getter ", getters[i], "() answers on both gates"));
            if (keccak256(va) == keccak256(vb)) continue;
            diffs = bytes(diffs).length == 0 ? getters[i] : string.concat(diffs, " ", getters[i]);
        }
    }

    /// The three codes are the old wSGDX's required checks on Arbitrum Sepolia (read on that fork), and the literals.
    function _areTheArrivalWrappersRequiredChecks(string[] memory codes, string memory what) internal {
        assertEq(codes.length, 3, string.concat(what, ": three codes"));
        assertEq(codes[0], "customer-due-diligence", string.concat(what, ": code 0"));
        assertEq(codes[1], "sanctions-screening", string.concat(what, ": code 1"));
        assertEq(codes[2], "transaction-threshold", string.concat(what, ": code 2"));
        selectArbitrum();
        string[] memory arrival = AtelierRequiredChecksPolicy(REQUIRED_DST).requiredChecks(WRAP_SGD);
        selectSepolia();
        assertEq(arrival.length, 3, "the arrival wrapper requires three checks");
        for (uint256 i; i < 3; ++i) {
            assertEq(
                codes[i],
                arrival[i],
                string.concat(what, ": code ", vm.toString(i), " is the arrival wrapper's required check")
            );
        }
    }

    // ═══ the gate's storage ══════════════════════════════════════════════════════════════════════════

    function _word(address gate, uint256 slot) internal view returns (bytes32) {
        return vm.load(gate, bytes32(slot));
    }

    /// The elements of the private string[] at slot 2, as stored.
    function _codeWords(address gate) internal view returns (bytes32[] memory words) {
        uint256 n = uint256(_word(gate, CODES_SLOT));
        require(n <= 16, "test: more than sixteen codes at slot 2");
        words = new bytes32[](n);
        for (uint256 i; i < n; ++i) {
            words[i] = _word(gate, CODES_BASE + i);
        }
    }

    /// The codes, each decoded from its element: a short string keeps its bytes in the word and twice its length in
    /// the last byte.
    function _decodedCodes(address gate) internal view returns (string[] memory codes) {
        bytes32[] memory words = _codeWords(gate);
        codes = new string[](words.length);
        for (uint256 i; i < words.length; ++i) {
            uint256 last = uint8(words[i][31]);
            require(last & 1 == 0, "test: a long string at slot 2");
            bytes memory text = new bytes(last / 2);
            for (uint256 j; j < text.length; ++j) {
                text[j] = words[i][j];
            }
            codes[i] = string(text);
        }
    }

    // ═══ fixtures ════════════════════════════════════════════════════════════════════════════════════

    function _src() internal pure returns (Stack memory) {
        return Stack({manager: MANAGER_SRC, required: REQUIRED_SRC, binding: BINDING_SRC, validator: VALIDATOR_SRC});
    }

    function _dst() internal pure returns (Stack memory) {
        return Stack({manager: MANAGER_DST, required: REQUIRED_DST, binding: BINDING_DST, validator: VALIDATOR_DST});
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

    /// A wrapper of S holding what gate() gives it: the model's configuration, the model's first three on both
    /// selectors, plugged into the reused manager.
    function _newGatedWrapper(Stack memory k, address model) internal returns (address w) {
        w = _newWrapperBy(S, model);
        _gateLikeTheModel(k, w, model, 3);
    }

    function _gateLikeTheModel(Stack memory k, address w, address model, uint256 n) internal {
        _copyTheModelsConfig(k, w, model);
        _appendTheModels(k, w, model, TRANSFER, n);
        _appendTheModels(k, w, model, TRANSFER_FROM, n);
        _plugAsOwner(w, k.manager);
    }

    /// The model's required checks and binding (with its mode) copied onto `w`, as S.
    function _copyTheModelsConfig(Stack memory k, address w, address model) internal {
        AtelierEnvelopeBindingPolicy b = AtelierEnvelopeBindingPolicy(k.binding);
        AtelierEnvelopeBindingPolicy.Config memory c = b.binding(model);
        bool range = b.isRange(model);
        string[] memory codes = AtelierRequiredChecksPolicy(k.required).requiredChecks(model);
        vm.startPrank(S);
        AtelierRequiredChecksPolicy(k.required).setRequiredChecks(w, codes);
        if (range) b.setRangeBinding(w, c.ttl, c.skew, c.singleUse);
        else b.setBinding(w, c.ttl, c.skew, c.singleUse);
        vm.stopPrank();
    }

    /// The model's first `n` policies for `selector` appended to `w`'s list, with the model's parameter names, as S.
    function _appendTheModels(Stack memory k, address w, address model, bytes4 selector, uint256 n) internal {
        address[] memory list = _policies(k.manager, model, selector);
        for (uint256 i; i < n; ++i) {
            bytes32[] memory names = AtelierPolicyManager(k.manager).getPolicyParameterNames(model, selector, list[i]);
            vm.prank(S);
            AtelierPolicyManager(k.manager).addPolicy(w, selector, list[i], names);
        }
    }

    /// On both selectors: the model's first two, then `policy`.
    function _appendTwoThen(Stack memory k, address w, address model, address policy) internal {
        bytes32[] memory none;
        bytes4[2] memory sels = [TRANSFER, TRANSFER_FROM];
        for (uint256 s; s < 2; ++s) {
            _appendTheModels(k, w, model, sels[s], 2);
            vm.prank(S);
            AtelierPolicyManager(k.manager).addPolicy(w, sels[s], policy, none);
        }
    }

    /// On both selectors: the required checks with the model's names, then the binding with no parameter names.
    function _appendWithANamelessBinding(Stack memory k, address w, address model) internal {
        assertEq(
            _policies(k.manager, model, TRANSFER)[1],
            k.binding,
            "precondition: the model's second policy is the binding"
        );
        assertEq(
            AtelierPolicyManager(k.manager).getPolicyParameterNames(model, TRANSFER, k.binding).length,
            3,
            "precondition: the model's binding reads three parameters"
        );
        bytes32[] memory none;
        bytes4[2] memory sels = [TRANSFER, TRANSFER_FROM];
        for (uint256 s; s < 2; ++s) {
            _appendTheModels(k, w, model, sels[s], 1);
            vm.prank(S);
            AtelierPolicyManager(k.manager).addPolicy(w, sels[s], k.binding, none);
        }
    }

    /// `w` plugged into `manager` by its owner.
    function _plugAsOwner(address w, address manager) internal {
        address owner_ = PolicyWrapperOZ4(w).owner();
        vm.prank(owner_);
        PolicyWrapperOZ4(w).setPolicyManager(manager);
    }

    /// A new adapter over `wrap`, owned by S, S its endpoint delegate (what adapter() deploys).
    function _adapterOver(address wrap) internal returns (address) {
        vm.prank(S);
        return address(new ComplianceOFTAdapter(wrap, ENDPOINT, S));
    }

    /// A return receiver over `adapter_` and `wrap`, owned by `deployer` (what returnReceiver() deploys, by S).
    function _receiverOver(address deployer, address adapter_, address wrap) internal returns (address) {
        vm.prank(deployer);
        return address(new ReturnReceiver(ENDPOINT, adapter_, wrap));
    }

    /// The model gate's parameters, with `relayer` and `arrivalWrapper`.
    function _modelParams(address relayer, address arrivalWrapper)
        internal
        pure
        returns (BeneficiaryMirrorGate.Params memory)
    {
        return BeneficiaryMirrorGate.Params({
            relayer: relayer,
            foreignChainId: 421614,
            arrivalSeal: SEAL_DST,
            arrivalWrapper: arrivalWrapper,
            ttl: 3600,
            skew: 300,
            transitMargin: 300,
            quoteLen: 0
        });
    }

    /// `n` short codes: check-0, check-1, and so on.
    function _numberedCodes(uint256 n) internal pure returns (string[] memory codes) {
        codes = new string[](n);
        for (uint256 i; i < n; ++i) {
            codes[i] = string.concat("check-", vm.toString(i));
        }
    }

    /// A text of `n` bytes: the lower case alphabet, repeated.
    function _textOf(uint256 n) internal pure returns (string memory) {
        bytes memory text = new bytes(n);
        for (uint256 i; i < n; ++i) {
            text[i] = bytes1(uint8(97 + (i % 26)));
        }
        return string(text);
    }

    function _threeCodes() internal pure returns (string[] memory codes) {
        codes = new string[](3);
        codes[0] = "customer-due-diligence";
        codes[1] = "sanctions-screening";
        codes[2] = "transaction-threshold";
    }

    function _newGate(BeneficiaryMirrorGate.Params memory p, string[] memory codes) internal returns (address) {
        vm.prank(S);
        return address(new BeneficiaryMirrorGate(p, codes));
    }

    /// A new source generation as the steps before the one under test leave it: a gated wEURX, its adapter, its
    /// receiver (not admitted, not bound) and its gate (no key), all S's; the two Arbitrum successors are addresses
    /// with no code on Sepolia.
    function _newGeneration() internal returns (Gen memory g) {
        g.wrap = _newGatedWrapper(_src(), WRAP_SRC);
        g.adapter = _adapterOver(g.wrap);
        g.receiver = _receiverOver(S, g.adapter, g.wrap);
        g.wrapSgd = makeAddr("the new wSGDX on Arbitrum Sepolia");
        g.gate = _newGate(_modelParams(S, g.wrapSgd), _threeCodes());
        g.composer = makeAddr("the new composer on Arbitrum Sepolia");
    }

    function _copy(Gen memory g) internal pure returns (Gen memory c) {
        c = Gen({
            wrap: g.wrap,
            adapter: g.adapter,
            receiver: g.receiver,
            gate: g.gate,
            wrapSgd: g.wrapSgd,
            composer: g.composer
        });
    }

    /// Gives the model gate, on the fork and as its relayer, a second key and a threshold of 2 for its organisation,
    /// and one key for a second organisation. Returns the KEYS value naming the three pairs.
    function _modelWithTwoOrganisations()
        internal
        returns (string memory keys, bytes32 org2, address key2, address key3)
    {
        org2 = keccak256("a second organisation");
        key2 = makeAddr("a second key of the first organisation");
        key3 = makeAddr("the key of the second organisation");
        BeneficiaryMirrorGate m = BeneficiaryMirrorGate(BENEFICIARY_GATE);
        vm.startPrank(S);
        m.mirrorKey(MODEL_ORG, key2, true);
        m.mirrorThreshold(MODEL_ORG, 2);
        m.mirrorKey(org2, key3, true);
        vm.stopPrank();
        keys =
            string.concat(_pair(MODEL_ORG, MODEL_MIRRORED_SIGNER), ",", _pair(MODEL_ORG, key2), ",", _pair(org2, key3));
    }

    function _pair(bytes32 org, address key) internal pure returns (string memory) {
        return string.concat(vm.toString(org), ":", vm.toString(key));
    }

    function _threshold(bytes32 org, uint256 n) internal pure returns (string memory) {
        return string.concat(vm.toString(org), ":", vm.toString(n));
    }

    function _policies(address manager, address w, bytes4 selector) internal view returns (address[] memory) {
        return AtelierPolicyManager(manager).getPolicies(w, selector);
    }

    function _sameList(address[] memory got, address[] memory expected, string memory what) internal pure {
        assertEq(got.length, expected.length, string.concat(what, ": length"));
        for (uint256 i; i < expected.length; ++i) {
            assertEq(got[i], expected[i], string.concat(what, ": position ", vm.toString(i)));
        }
        assertSameList(got, expected, what);
    }

    function _list(string memory a, string memory b, string memory c) internal pure returns (string[] memory l) {
        l = new string[](3);
        l[0] = a;
        l[1] = b;
        l[2] = c;
    }

    function _list(string memory a, string memory b, string memory c, string memory d)
        internal
        pure
        returns (string[] memory l)
    {
        l = new string[](4);
        l[0] = a;
        l[1] = b;
        l[2] = c;
        l[3] = d;
    }

    function _list(string memory a, string memory b, string memory c, string memory d, string memory e)
        internal
        pure
        returns (string[] memory l)
    {
        l = new string[](5);
        l[0] = a;
        l[1] = b;
        l[2] = c;
        l[3] = d;
        l[4] = e;
    }

    function _list6(
        string memory a,
        string memory b,
        string memory c,
        string memory d,
        string memory e,
        string memory f
    ) internal pure returns (string[] memory l) {
        l = new string[](6);
        l[0] = a;
        l[1] = b;
        l[2] = c;
        l[3] = d;
        l[4] = e;
        l[5] = f;
    }

    function _among(string[] memory names, string memory name) internal pure returns (bool) {
        for (uint256 i; i < names.length; ++i) {
            if (keccak256(bytes(names[i])) == keccak256(bytes(name))) return true;
        }
        return false;
    }

    /// One digest of what the source's old generation holds: lists, configurations, the old wrapper's manager, the
    /// old adapter's control, admission, gate, peer and locked EURX, the old receiver's binding, the old gate's key,
    /// threshold and codes.
    function _oldGeneration() internal view returns (bytes32 h) {
        AtelierPolicyManager m = AtelierPolicyManager(MANAGER_SRC);
        h = keccak256(abi.encode(m.getPolicies(WRAP_SRC, TRANSFER), m.getPolicies(WRAP_SRC, TRANSFER_FROM)));
        h = keccak256(abi.encode(h, AtelierRequiredChecksPolicy(REQUIRED_SRC).requiredChecks(WRAP_SRC)));
        h = keccak256(abi.encode(h, AtelierEnvelopeBindingPolicy(BINDING_SRC).binding(WRAP_SRC)));
        h = keccak256(abi.encode(h, AtelierEnvelopeBindingPolicy(BINDING_SRC).isRange(WRAP_SRC)));
        h = keccak256(abi.encode(h, PolicyWrapperOZ4(WRAP_SRC).policyManager(), PolicyWrapperOZ4(WRAP_SRC).paused()));
        ComplianceOFTAdapter a = ComplianceOFTAdapter(SRC_ADAPTER_FX);
        h = keccak256(abi.encode(h, a.owner(), IEndpointDelegatesSource(ENDPOINT).delegates(SRC_ADAPTER_FX)));
        h = keccak256(abi.encode(h, a.composers(RETURN_RECEIVER), a.beneficiaryGate(), a.peers(ARBITRUM_EID)));
        h = keccak256(abi.encode(h, IERC20(EURX_SEPOLIA).balanceOf(SRC_ADAPTER_FX)));
        h = keccak256(
            abi.encode(h, ReturnReceiver(RETURN_RECEIVER).trustedComposer(), ReturnReceiver(RETURN_RECEIVER).owner())
        );
        BeneficiaryMirrorGate g = BeneficiaryMirrorGate(BENEFICIARY_GATE);
        h = keccak256(
            abi.encode(
                h, g.keyActive(MODEL_ORG, MODEL_MIRRORED_SIGNER), g.thresholdOf(MODEL_ORG), _codeWords(BENEFICIARY_GATE)
            )
        );
    }

    // ═══ reading compiled code ═══════════════════════════════════════════════════════════════════════

    /// Every overload of vm.envOr (forge-std Vm.sol).
    function _envOrSelectors() internal pure returns (bytes4[] memory sels) {
        string[14] memory signatures = [
            "envOr(string,bool)",
            "envOr(string,uint256)",
            "envOr(string,int256)",
            "envOr(string,address)",
            "envOr(string,bytes32)",
            "envOr(string,string)",
            "envOr(string,bytes)",
            "envOr(string,string,bool[])",
            "envOr(string,string,uint256[])",
            "envOr(string,string,int256[])",
            "envOr(string,string,address[])",
            "envOr(string,string,bytes32[])",
            "envOr(string,string,string[])",
            "envOr(string,string,bytes[])"
        ];
        sels = new bytes4[](signatures.length);
        for (uint256 i; i < signatures.length; ++i) {
            sels[i] = bytes4(keccak256(bytes(signatures[i])));
        }
    }

    /// Whether `code` holds one of `sels` as four consecutive bytes (a selector pushed for a call), and which.
    function _holdsAny(bytes memory code, bytes4[] memory sels) internal pure returns (bool, bytes4) {
        uint256 n = code.length;
        for (uint256 i; i + 4 <= n; ++i) {
            bytes4 at;
            assembly {
                at := and(
                    mload(add(add(code, 32), i)),
                    0xffffffff00000000000000000000000000000000000000000000000000000000
                )
            }
            for (uint256 s; s < sels.length; ++s) {
                if (at == sels[s]) return (true, at);
            }
        }
        return (false, bytes4(0));
    }

    // ═══ decoding ════════════════════════════════════════════════════════════════════════════════════

    function _contains(string memory haystack, string memory needle, string memory what) private pure {
        assertTrue(
            vm.contains(haystack, needle), string.concat(what, ": expected \"", needle, "\" in \"", haystack, "\"")
        );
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
