// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Vm, VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBase} from "./ForkBase.sol";
import {AtelierPolicyManager} from "../AtelierPolicies.sol";
import {PolicyWrapperOZ4} from "../PolicyWrapperOZ4.sol";
import {VleiAttestationPolicy} from "../VleiAttestationPolicy.sol";
import {PoseVlei} from "../PoseVlei.s.sol";

/// Version 1 of the vLEI policy (deployments/fx-corridor.json generation.vlei.replaces): its configuration has five
/// fields, without the reliance terms (its configOf answers 5 words at the pinned block).
interface IVleiPolicyV1 {
    struct ConfigV1 {
        bool enabled;
        uint8 side;
        uint32 maxAge;
        uint8 roleMask;
        bytes32 rootAid;
    }

    function configOf(address subject) external view returns (ConfigV1 memory);
}

/// A contract placed at tx.origin, so that a script that broadcasts without an argument (poser, retirer) runs with
/// msg.sender equal to its broadcaster, as it does under `forge script --sender`.
contract OriginForwarder {
    function forward(address target, bytes calldata data) external returns (bool ok, bytes memory ret) {
        (ok, ret) = target.call(data);
    }
}

/// @notice R2b-9: the vLEI policy redeployed under the new test root, on forks of Arbitrum Sepolia (side to, the
///         delivery wSGDX) and Ethereum Sepolia (side from, the source wEURX, with the return receiver's conduit mapped)
///         at the blocks pinned in ForkBase.
///
///         The unit under test is PoseVlei.s.sol (its published name is kept until U2.EN), driven the way
///         test-layerzero/run-step.mjs drives it: each function by its signature, the environment set by name.
///         - deployPolicy(): one broadcast, one CREATE: `new VleiAttestationPolicy(<manager of NEW_WRAP>, SIGNER)`,
///           then `POSE VLEI_POLICY=<address>`.
///         - configurePolicy(): copies the model's configuration (c = MODEL_POLICY.configOf(MODEL_WRAP), enabled) onto
///           NEW_POLICY for NEW_WRAP with rootAid = keccak256 of vlei/sorties/config-verificateur.json's rootAid,
///           refused if it equals the model's root; setVerifier for each VERIFIERS entry the model holds; each CONDUITS
///           pair (old:new) mapped where the old one is a conduit of the model; NEW_POLICY appended last on transfer and
///           transferFrom with the model's parameter names, only while NEW_WRAP's list is the model's list up to that
///           position. It sets only what differs: a rerun makes no call. It never calls the model: the two old vLEI
///           policies are owned by another account than S (PredecessorFacts fact 5), so no step writes to them.
///         - poser() and retirer() keep their behaviour (controls, green today).
///
///         The environment these tests fix (names and forms; the step rows in the report map each to the pin):
///           SIGNER        the address that signs; both functions broadcast as SIGNER (vm.startBroadcast(SIGNER)):
///                         a test cannot make a no-argument broadcast sign as S, since a prank and a broadcast exclude
///                         each other. It must equal the on-chain owner the function writes to.
///           MODEL_WRAP    the predecessor wrapper (WRAP_SGD, WRAP_SRC)
///           MODEL_POLICY  the predecessor vLEI policy (VLEI_POLICY_DST, VLEI_POLICY_SRC): the last of MODEL_WRAP's list
///           NEW_WRAP      the successor wrapper
///           NEW_POLICY    the successor vLEI policy (configurePolicy only; deployPolicy finds it unset, as run-step
///                         leaves it before the CREATE)
///           VERIFIERS     the discovered verifiers, comma-separated addresses; empty is refused, naming VERIFIERS
///                         (a vLEI policy with no verifier refuses every transfer; lead's ruling, 2026-12-12)
///           CONDUITS      the discovered conduits, comma-separated `old:new` address pairs; empty is accepted
///                         (the Arbitrum model has none)
///         A refusal is a revert whose reason names what was refused (a variable, an address, the chain id, a word of
///         the rule), made before any write: no call but static reads, no storage write, no CREATE, reverted ones
///         included. An empty revert, or a reverted write's own error, is not a refusal.
///
///         Stand-ins (R2b-6, R2b-7 and R2b-8 are written in parallel, so the tests build their outputs on the fork):
///         - the new wrapper: `new PolicyWrapperOZ4(model.underlying(), model.name(), model.symbol(), model.decimals())`
///           created by S, setPolicyManager(the pinned manager), then the model's first four policies (required checks,
///           binding, validator, sanctions) appended on both selectors with the model's parameter names, as R2b-6's
///           gate() (COUNT 3) and R2b-8's sanctions copy leave it. Their per-subject configurations are not copied:
///           configurePolicy reads none of them.
///         - the new vLEI policy, in the configurePolicy tests: `new VleiAttestationPolicy(<pinned manager>, S)`, as
///           deployPolicy builds it, so that a configurePolicy test fails on configurePolicy only.
///         - the new return receiver (Sepolia): an address given code, standing for R2b-7's returnReceiver().
///
///         Every expected value is a literal from an independent source: deployments/fx-corridor.json (generation.vlei:
///         pinned root, verifier, max age, role masks, reliance terms), PredecessorFacts.t.sol (addresses), cast keccak
///         (the new root, the parameter names), and reads of the predecessors at the pinned blocks.
///
///         Run, one test at a time: vm.setEnv writes the process environment, which forge's parallel tests share.
///           FOUNDRY_PROFILE=lz PC_RPC_11155111=<archive RPC> PC_RPC_421614=<archive RPC> \
///             forge test --threads 1 --match-path 'test-layerzero/fork/VleiPolicyRedeploy.t.sol'
///         A test whose variables change under it says so and asks for --threads 1 (alias -j 1).
contract VleiPolicyRedeployTest is ForkBase {
    // ── literals ─────────────────────────────────────────────────────────────────────────────────────

    // S, the previous deployer: deployments/560048.json "owner" (PredecessorFacts).
    address internal constant PREVIOUS_DEPLOYER = 0x0012b89181499aA91ddc868828bf6025977A08f0;
    // The owner of both old vLEI policies at the pinned blocks (deployments/6565.json "owner", PredecessorFacts fact 5).
    address internal constant VLEI_POLICIES_OWNER = 0xbb935A36950eaD33d83561F39D9A200139B60868;
    // deployments/fx-corridor.json generation.vlei.verifier; the only VerifierSet of either old policy (replayed
    // 2026-12-12 from the creation blocks 11975961 and 322017949 to the pinned blocks).
    address internal constant VERIFIER = 0x87aa85fc706B9DFe39482787edc4450dCd9C0CD6;

    // The old root: deployments/fx-corridor.json generation.vlei.pinned_root_aid and pinned_root_keccak256.
    string internal constant OLD_ROOT_AID = "EN1XCUaHSyD1jyL2KE_CaSw5teI2KHtQqE_8f-X8P-vQ";
    bytes32 internal constant OLD_ROOT = 0x91e842c42d075f74474f4d818c6204664c073141712a384ecc9555ea9472b686;
    // The new root: vlei/sorties/config-verificateur.json .rootAid (commit b1c6e85, the re-issued test ecosystem);
    // its keccak256 computed by `cast keccak EE5Cp9A0qLhGiRnD8E1xwkudKZKMLzhyzwnHmp7Zgkpu`.
    string internal constant NEW_ROOT_AID = "EE5Cp9A0qLhGiRnD8E1xwkudKZKMLzhyzwnHmp7Zgkpu";
    bytes32 internal constant NEW_ROOT = 0x3d0238ef27d11a67ff6840af41ffd281c905dda57e6f9509292092887a1b09b9;
    string internal constant ROOT_FILE = "vlei/sorties/config-verificateur.json";
    string internal constant PUBLIC_TRACKER = "deployments/fx-corridor.json";

    // deployments/fx-corridor.json generation.vlei: max_age_seconds, role masks, reliance_terms.
    uint32 internal constant MAX_AGE = 3600;
    uint8 internal constant ROLE_MASK_SOURCE = 10; // OOR and agent under mandate
    uint8 internal constant ROLE_MASK_DESTINATION = 6; // OOR and ECR
    uint8 internal constant SIDE_FROM = 0;
    uint8 internal constant SIDE_TO = 1;
    bytes32 internal constant TERMS_HASH = 0xf0d0eeff51175590b4e985e4386fd5a8003f8cb597244e3e4206d4e717bfa71f;
    uint8 internal constant ALLOCATION = 1;
    bytes32 internal constant DISPUTE_REF = 0x88ea7df5eceeafe877dbbe7de2753f280ae89396fb34e11a004ea1f459d6664d;

    // The parameter names of the vLEI entries: `cast keccak from`, `cast keccak to`, `cast keccak amount`.
    bytes32 internal constant NAME_FROM = 0x45a915e4d060149eb4365960e6a7a45f334393093061116b197e3240065ff2d8;
    bytes32 internal constant NAME_TO = 0x1b56e27094b67facb247d55c7c05912fc4cbffd28f63f412fcdd194991f8db48;
    bytes32 internal constant NAME_AMOUNT = 0x89c4783cb6cc307f98e95f2d5d5d8647bdb3d4bdd087209374f187b38e098895;

    bytes4 internal constant TRANSFER = 0xa9059cbb;
    bytes4 internal constant TRANSFER_FROM = 0x23b872dd;
    uint256 internal constant CONFIG_SLOT = 1; // VleiAttestationPolicy._cfg (forge inspect ... storageLayout)

    // Sepolia (PredecessorFacts, from the trackers' source.contracts).
    address internal constant WRAP_SRC = 0x738DE4A03a18891e07Ff001323cA4d150d4B2C84;
    address internal constant VLEI_POLICY_SRC = 0x76D62740b6109b7F45249053aa70d51eF83D5280;
    address internal constant MANAGER_SRC = 0x9b4Abe496A3F387d2D7723915844C9bEF96C7a26;
    address internal constant REQUIRED_SRC = 0x650139Ae7041EB5f1ecaE9FfeA9fEDab6f4cCaeC;
    address internal constant BINDING_SRC = 0xB00C6179b72B5D47FaB2B0839d16c122F08E3627;
    address internal constant VALIDATOR_SRC = 0x6fC68FcA0f9FcAe4fCd3D2C36b5D05323EeF85f4;
    address internal constant ZK_POLICY_SRC = 0xE01A715f3C9bF529f50d93561ec9Ac369fe53376;
    address internal constant RETURN_RECEIVER = 0xf17029e6129C3dAc1DE2663f3e8761ef45FE6Cc4;
    address internal constant SRC_ADAPTER_FX = 0x6ad8F75cfef4BA21499106acE487c3273902eD91;
    // Version 1 of the Sepolia vLEI policy: deployments/fx-corridor.json generation.vlei.replaces, out of the lists
    // since 2026-10-23, yet still configured for the source wEURX at the pinned block.
    address internal constant VLEI_V1_SRC = 0x7F2f0E02eE528B991fF527ceACBFef767BEbb237;

    // Arbitrum Sepolia (PredecessorFacts, from the trackers' destination.contracts).
    address internal constant WRAP_SGD = 0xd8b0f8795141a0B2736BeF452726A39d55638f40;
    address internal constant VLEI_POLICY_DST = 0x4172b03746B6C480278AD0394B2a9790181C8b78;
    address internal constant MANAGER_DST = 0x21AD6DC26A2F727A7b329cEB1279Ffe64e2AC269;
    address internal constant REQUIRED_DST = 0x125EbDCF73B39a8fb28DC49024d34083FC9eC9f3;
    address internal constant BINDING_DST = 0x481f3a553F5481553A6a8dA1D5708A4c91f9aD78;
    address internal constant VALIDATOR_DST = 0x73f7587bed5c0988dBA9513e61CACa2016edD98e;
    address internal constant ZK_POLICY_DST = 0xF06E68B2ba0596b6b5aceaf14A73e2df46D51057;
    address internal constant COMPOSER_ARBITRUM_FX = 0x36145Dd3E3b8f5dFa4b4044B1d80Ee5c5b9f356a;

    /// One corridor side, as the step on that chain sees it.
    struct Leg {
        string label;
        uint256 chainId;
        address modelWrap;
        address modelPolicy;
        address manager;
        address[4] head; // the model's first four policies: required checks, binding, validator, sanctions
        uint8 side;
        uint8 roleMask;
    }

    /// What one call of the script left: its outcome, S's nonce delta, the CREATEs, the state diff.
    struct Run {
        bool ok;
        string reason;
        uint256 txs;
        Vm.AccountAccess[] diff;
    }

    PoseVlei internal script;
    string[] private envNames;
    string[] private envValues;

    function setUp() public override {
        super.setUp();
        script = new PoseVlei();
        vm.makePersistent(address(script));
    }

    // ═════════════════════════════════════════ Arbitrum Sepolia: side to, the delivery wSGDX ═════════════════════════

    // ── controls, green today ────────────────────────────────────────────────────────────────────────

    function test_Arbitrum_Control_OldPolicyHoldsTheConventionRoot_AndIsNotOwnedByS() public {
        _controlOldPolicy(_arbitrum());
        assertEq(VleiAttestationPolicy(VLEI_POLICY_DST).isConduit(WRAP_SGD, COMPOSER_ARBITRUM_FX), false,
            "control: the composer is not a conduit of the old Arbitrum policy (nothing to map on this side)");
    }

    function test_Arbitrum_Control_PredecessorIsThisTreesPolicyBuiltUnderProfileLz() public {
        _controlSameBuild(_arbitrum());
    }

    function test_Arbitrum_Control_PoserAndRetirerKeepTheirBehaviour() public {
        _arbitrum();
        _controlPoserRetirer();
    }

    // ── deployPolicy ─────────────────────────────────────────────────────────────────────────────────

    function test_Arbitrum_Deploy_CreatesOnePolicyOwnedBySOnTheNewWrappersManager() public {
        _deployCreatesOnePolicy(_arbitrum());
    }

    function test_Arbitrum_Deploy_RefusesAWrongSigner() public {
        Leg memory l = _arbitrum();
        _deployEnv(l, _newWrapper(l, 4));
        _env("SIGNER", vm.toString(makeAddr("a signer that is not S")));
        _refused("deployPolicy()", _words("signer"), "deployPolicy with SIGNER not the manager's owner");
    }

    function test_Arbitrum_Deploy_RefusesAMissingNewWrap() public {
        Leg memory l = _arbitrum();
        _deployEnv(l, _newWrapper(l, 4));
        _env("NEW_WRAP", "");
        _refused("deployPolicy()", _words("NEW_WRAP"), "deployPolicy with NEW_WRAP unset");
    }

    function test_Arbitrum_Deploy_RefusesANewWrapperWithoutManager() public {
        Leg memory l = _arbitrum();
        vm.prank(S);
        address bare = address(new PolicyWrapperOZ4(IERC20(PolicyWrapperOZ4(l.modelWrap).underlying()), "w", "w", 18));
        assertEq(PolicyWrapperOZ4(bare).policyManager(), address(0), "precondition: the wrapper has no manager");
        _deployEnv(l, bare);
        _refused("deployPolicy()", _words("manager"), "deployPolicy for a wrapper with no manager");
    }

    function test_Arbitrum_Deploy_RefusesANewWrapperOnAnotherManager() public {
        Leg memory l = _arbitrum();
        vm.startPrank(S);
        AtelierPolicyManager other = new AtelierPolicyManager(S, false);
        address w = address(new PolicyWrapperOZ4(IERC20(PolicyWrapperOZ4(l.modelWrap).underlying()), "w", "w", 18));
        PolicyWrapperOZ4(w).setPolicyManager(address(other));
        vm.stopPrank();
        assertEq(other.owner(), S, "precondition: S owns the other manager, so only the model comparison can refuse");
        _deployEnv(l, w);
        _refused("deployPolicy()", _words("manager"), "deployPolicy for a wrapper attached to another manager than the model's");
    }

    function test_Arbitrum_Deploy_RefusesAChainOutsideTheCorridor() public {
        Leg memory l = _arbitrum();
        _deployEnv(l, _newWrapper(l, 4));
        vm.chainId(31337);
        _refused("deployPolicy()", _words("31337"), "deployPolicy on chain 31337");
    }

    // ── configurePolicy ──────────────────────────────────────────────────────────────────────────────

    function test_Arbitrum_Configure_ConfigEqualsTheModelsExceptTheRoot() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        _mustSucceed(_call("configurePolicy()"), "configurePolicy()");
        _configEqualsModelExceptRoot(l, w, p);
    }

    function test_Arbitrum_Configure_RootIsKeccakOfTheFilesAid_NotTheOldRoot() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        _mustSucceed(_call("configurePolicy()"), "configurePolicy()");
        _rootIsTheFilesAid(w, p);
    }

    function test_Arbitrum_Configure_ListsAreComplete() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        _mustSucceed(_call("configurePolicy()"), "configurePolicy()");
        _listsComplete(l, w, p);
    }

    function test_Arbitrum_Configure_CopiesTheModelsVerifier() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        _mustSucceed(_call("configurePolicy()"), "configurePolicy()");
        assertTrue(VleiAttestationPolicy(p).isVerifier(VERIFIER), "the model's verifier is registered on the new policy");
        assertEq(VleiAttestationPolicy(p).isConduit(w, COMPOSER_ARBITRUM_FX), false, "no conduit is set on the Arbitrum side");
    }

    function test_Arbitrum_Configure_NeverCallsTheOldPolicy_OldGenerationUnchanged() public {
        _neverCallsTheModel(_arbitrum());
    }

    function test_Arbitrum_Configure_RerunMakesNoCall() public {
        _rerunMakesNoCall(_arbitrum());
    }

    function test_Arbitrum_Configure_ResumesAfterAStopBetweenTheTwoSelectors() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        // A first broadcast stopped after its transfer append: what that run had written, with the expected values.
        vm.startPrank(S);
        VleiAttestationPolicy(p).setVerifier(VERIFIER, true);
        VleiAttestationPolicy(p).setConfig(w, SIDE_TO, MAX_AGE, ROLE_MASK_DESTINATION, NEW_ROOT, TERMS_HASH, ALLOCATION, DISPUTE_REF);
        AtelierPolicyManager(l.manager).addPolicy(w, TRANSFER, p, _legNames());
        vm.stopPrank();
        assertEq(AtelierPolicyManager(l.manager).getPolicies(w, TRANSFER).length, 5, "precondition: transfer already carries the policy");
        assertEq(AtelierPolicyManager(l.manager).getPolicies(w, TRANSFER_FROM).length, 4, "precondition: transferFrom does not");

        Run memory r = _call("configurePolicy()");
        _mustSucceed(r, "configurePolicy() after a stop between the selectors");
        assertEq(r.txs, 1, "only the missing transferFrom append is sent (one transaction from SIGNER)");
        _listsComplete(l, w, p);
    }

    function test_Arbitrum_Configure_RefusesAVerifierTheModelDoesNotHold() public {
        Leg memory l = _arbitrum();
        _readyToConfigure(l);
        address stranger = makeAddr("a verifier the model does not hold");
        assertEq(VleiAttestationPolicy(l.modelPolicy).isVerifier(stranger), false, "precondition: the model does not hold it");
        _env("VERIFIERS", string.concat(vm.toString(VERIFIER), ",", vm.toString(stranger)));
        _refused("configurePolicy()", _words(vm.toString(stranger)), "configurePolicy with a verifier the model does not hold");
    }

    /// Lead's ruling (2026-12-12): a vLEI policy with no verifier refuses every transfer, so an empty discovery is
    /// refused before any write, naming VERIFIERS.
    function test_Arbitrum_Configure_RefusesAnEmptyVerifiers() public {
        Leg memory l = _arbitrum();
        _readyToConfigure(l);
        assertTrue(VleiAttestationPolicy(l.modelPolicy).isVerifier(VERIFIER), "precondition: the model holds a verifier");
        _env("VERIFIERS", "");
        _env("CONDUITS", "");
        _refused("configurePolicy()", _words("VERIFIERS"), "configurePolicy with VERIFIERS empty");
    }

    /// The accepted control beside it: the same environment with the model's verifier, CONDUITS still empty (the
    /// Arbitrum model has no conduit), is accepted.
    function test_Arbitrum_Configure_AcceptsAnEmptyConduits_WithTheModelsVerifier() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        _env("VERIFIERS", vm.toString(VERIFIER));
        _env("CONDUITS", "");
        _mustSucceed(_call("configurePolicy()"), "configurePolicy() with one verifier and CONDUITS empty");
        assertTrue(VleiAttestationPolicy(p).isVerifier(VERIFIER), "the model's verifier is registered on the new policy");
        assertTrue(VleiAttestationPolicy(p).configOf(w).enabled, "the new configuration is enabled");
        _listsComplete(l, w, p);
    }

    function test_Arbitrum_Configure_RefusesARootEqualToTheOldRoot() public {
        Leg memory l = _arbitrum();
        _readyToConfigure(l);
        // The model's root made equal to the file's: the old root and the new one no longer differ.
        bytes32 rootSlot = bytes32(uint256(_configBase(l.modelWrap)) + 1);
        assertEq(vm.load(l.modelPolicy, rootSlot), OLD_ROOT, "precondition: the root slot of the model's configuration");
        vm.store(l.modelPolicy, rootSlot, NEW_ROOT);
        assertEq(VleiAttestationPolicy(l.modelPolicy).configOf(l.modelWrap).rootAid, NEW_ROOT, "precondition: the model's root is the file's");
        _refused("configurePolicy()", _words("root"), "configurePolicy when the file's root equals the model's");
    }

    function test_Arbitrum_Configure_RefusesADisabledModelConfig() public {
        Leg memory l = _arbitrum();
        _readyToConfigure(l);
        bytes32 base = _configBase(l.modelWrap);
        uint256 word0 = uint256(vm.load(l.modelPolicy, base));
        assertEq(word0 & 0xff, 1, "precondition: the enabled byte of the model's configuration");
        vm.store(l.modelPolicy, base, bytes32(word0 & ~uint256(0xff)));
        assertEq(VleiAttestationPolicy(l.modelPolicy).configOf(l.modelWrap).enabled, false, "precondition: the model's configuration is disabled");
        _refused("configurePolicy()", _words("enabled", "disabled"), "configurePolicy from a disabled model configuration");
    }

    function test_Arbitrum_Configure_RefusesAListWithoutTheSanctionsPolicy() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 3);
        _configureEnv(l, w, _newPolicy(l));
        _refusedLeavingTheList(l, w, 3, "configurePolicy before the sanctions policy is appended");
    }

    function test_Arbitrum_Configure_RefusesTheModelsOrderSwapped() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 0);
        address[4] memory swapped = [l.head[1], l.head[0], l.head[2], l.head[3]];
        _append(l, w, swapped, 4);
        _configureEnv(l, w, _newPolicy(l));
        _refusedLeavingTheList(l, w, 4, "configurePolicy on a list in another order than the model's");
    }

    function test_Arbitrum_Configure_RefusesTheOldPolicyInTheNewList() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 4);
        address[4] memory old = [l.modelPolicy, address(0), address(0), address(0)];
        _append(l, w, old, 1);
        _configureEnv(l, w, _newPolicy(l));
        _refusedLeavingTheList(l, w, 5, "configurePolicy on a list that already ends with the old vLEI policy");
    }

    function test_Arbitrum_Configure_RefusesAWrongSigner() public {
        Leg memory l = _arbitrum();
        _readyToConfigure(l);
        _env("SIGNER", vm.toString(makeAddr("a signer that is not S")));
        _refused("configurePolicy()", _words("signer"), "configurePolicy with SIGNER not the owner");
    }

    function test_Arbitrum_Configure_RefusesANewPolicyNotOwnedBySigner() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 4);
        address foreign = address(new VleiAttestationPolicy(l.manager, makeAddr("another owner")));
        _configureEnv(l, w, foreign);
        _refused("configurePolicy()", _words("signer"), "configurePolicy on a new policy SIGNER does not own");
    }

    function test_Arbitrum_Configure_RefusesAMissingNewPolicy() public {
        Leg memory l = _arbitrum();
        _readyToConfigure(l);
        _env("NEW_POLICY", "");
        _refused("configurePolicy()", _words("NEW_POLICY"), "configurePolicy with NEW_POLICY unset");
    }

    function test_Arbitrum_Configure_RefusesAChainOutsideTheCorridor() public {
        Leg memory l = _arbitrum();
        _readyToConfigure(l);
        vm.chainId(31337);
        _refused("configurePolicy()", _words("31337"), "configurePolicy on chain 31337");
    }

    // ═════════════════════════════════════════ Ethereum Sepolia: side from, the source wEURX ═════════════════════════

    // ── controls, green today ────────────────────────────────────────────────────────────────────────

    function test_Sepolia_Control_KeccakOfTheOldAidIsThePublicTrackersRoot() public {
        assertEq(keccak256(bytes(OLD_ROOT_AID)), OLD_ROOT, "convention: keccak256 of the old AID string is the recorded root");
        string memory tracker = vm.readFile(PUBLIC_TRACKER);
        assertEq(vm.parseJsonString(tracker, ".generation.vlei.pinned_root_aid"), OLD_ROOT_AID, "the public tracker's pinned_root_aid");
        assertEq(vm.parseJsonBytes32(tracker, ".generation.vlei.pinned_root_keccak256"), OLD_ROOT, "the public tracker's pinned_root_keccak256");
        _controlOldPolicy(_sepolia());
    }

    function test_Sepolia_Control_TheRootFileHoldsTheReissuedAid() public view {
        string memory aid = vm.parseJsonString(vm.readFile(ROOT_FILE), ".rootAid");
        assertEq(aid, NEW_ROOT_AID, "vlei/sorties/config-verificateur.json .rootAid is the re-issued test root");
        assertEq(keccak256(bytes(NEW_ROOT_AID)), NEW_ROOT, "keccak256 of the new AID (cast keccak)");
        assertTrue(NEW_ROOT != OLD_ROOT, "the new root differs from the old one");
    }

    function test_Sepolia_Control_PredecessorIsThisTreesPolicyBuiltUnderProfileLz() public {
        _controlSameBuild(_sepolia());
    }

    function test_Sepolia_Control_PoserAndRetirerKeepTheirBehaviour() public {
        _sepolia();
        _controlPoserRetirer();
    }

    // ── deployPolicy ─────────────────────────────────────────────────────────────────────────────────

    function test_Sepolia_Deploy_CreatesOnePolicyOwnedBySOnTheNewWrappersManager() public {
        _deployCreatesOnePolicy(_sepolia());
    }

    function test_Sepolia_Deploy_RefusesTheArbitrumStepsEnvironment() public {
        Leg memory a = _arbitrum();
        address w = _newWrapper(a, 4);
        Leg memory s = _sepolia();
        assertEq(a.modelWrap.code.length, 0, "precondition: the Arbitrum model wrapper has no code on Sepolia");
        assertEq(a.modelPolicy.code.length, 0, "precondition: the Arbitrum model policy has no code on Sepolia");
        assertEq(w.code.length, 0, "precondition: the Arbitrum stand-in wrapper has no code on Sepolia");
        _deployEnv(a, w);
        _refused("deployPolicy()", _wrongChainWords(s), "deployPolicy with the Arbitrum step's environment on Sepolia");
    }

    // ── configurePolicy ──────────────────────────────────────────────────────────────────────────────

    function test_Sepolia_Configure_ConfigEqualsTheModelsExceptTheRoot() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        _mustSucceed(_call("configurePolicy()"), "configurePolicy()");
        _configEqualsModelExceptRoot(l, w, p);
    }

    function test_Sepolia_Configure_RootIsKeccakOfTheFilesAid_NotTheOldRoot() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        _mustSucceed(_call("configurePolicy()"), "configurePolicy()");
        _rootIsTheFilesAid(w, p);
    }

    function test_Sepolia_Configure_ListsAreComplete() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        _mustSucceed(_call("configurePolicy()"), "configurePolicy()");
        _listsComplete(l, w, p);
    }

    function test_Sepolia_Configure_MapsTheReturnReceiversConduit_AndCopiesTheVerifier() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        address rr = _standInReturnReceiver();
        _mustSucceed(_call("configurePolicy()"), "configurePolicy()");
        VleiAttestationPolicy pol = VleiAttestationPolicy(p);
        assertTrue(pol.isConduit(w, rr), "the new return receiver is a conduit of the new wrapper");
        assertEq(pol.isConduit(w, RETURN_RECEIVER), false, "the old return receiver is not carried over: it is mapped");
        assertEq(pol.isConduit(w, SRC_ADAPTER_FX), false, "no other conduit is set");
        assertTrue(pol.isVerifier(VERIFIER), "the model's verifier is registered on the new policy");
    }

    function test_Sepolia_Configure_NeverCallsTheOldPolicy_OldGenerationUnchanged() public {
        _neverCallsTheModel(_sepolia());
    }

    function test_Sepolia_Configure_RerunMakesNoCall() public {
        _rerunMakesNoCall(_sepolia());
    }

    function test_Sepolia_Configure_RefusesAConduitTheModelDoesNotHold() public {
        Leg memory l = _sepolia();
        _readyToConfigure(l);
        assertEq(VleiAttestationPolicy(l.modelPolicy).isConduit(l.modelWrap, SRC_ADAPTER_FX), false, "precondition: not a conduit of the model");
        _env("CONDUITS", string.concat(vm.toString(SRC_ADAPTER_FX), ":", vm.toString(_standInReturnReceiver())));
        _refused("configurePolicy()", _words(vm.toString(SRC_ADAPTER_FX)), "configurePolicy with a pair whose old address is not a conduit");
    }

    function test_Sepolia_Configure_RefusesAVerifierTheModelDoesNotHold() public {
        Leg memory l = _sepolia();
        _readyToConfigure(l);
        address stranger = makeAddr("a verifier the model does not hold");
        assertEq(VleiAttestationPolicy(l.modelPolicy).isVerifier(stranger), false, "precondition: the model does not hold it");
        _env("VERIFIERS", vm.toString(stranger));
        _refused("configurePolicy()", _words(vm.toString(stranger)), "configurePolicy with a verifier the model does not hold");
    }

    /// Lead's ruling (2026-12-12): an empty VERIFIERS is refused before any write, naming VERIFIERS.
    function test_Sepolia_Configure_RefusesAnEmptyVerifiers() public {
        Leg memory l = _sepolia();
        _readyToConfigure(l);
        assertTrue(VleiAttestationPolicy(l.modelPolicy).isVerifier(VERIFIER), "precondition: the model holds a verifier");
        _env("VERIFIERS", "");
        _refused("configurePolicy()", _words("VERIFIERS"), "configurePolicy with VERIFIERS empty");
    }

    /// The accepted control beside it: the same environment (the return receiver's pair in CONDUITS) with the model's
    /// verifier is accepted.
    function test_Sepolia_Configure_AcceptsTheSameEnvironmentWithTheModelsVerifier() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        _env("VERIFIERS", vm.toString(VERIFIER));
        _mustSucceed(_call("configurePolicy()"), "configurePolicy() with one verifier");
        assertTrue(VleiAttestationPolicy(p).isVerifier(VERIFIER), "the model's verifier is registered on the new policy");
        assertTrue(VleiAttestationPolicy(p).isConduit(w, _standInReturnReceiver()), "the return receiver's pair is mapped");
        _listsComplete(l, w, p);
    }

    function test_Sepolia_Configure_RefusesAModelPolicyOutsideTheModelsList() public {
        Leg memory l = _sepolia();
        _readyToConfigure(l);
        // The trap is real: version 1 is still configured for the source wEURX, with the old root, and still holds
        // the verifier; only its absence from the model's list tells it from the model. Its configOf has another shape.
        IVleiPolicyV1.ConfigV1 memory c = IVleiPolicyV1(VLEI_V1_SRC).configOf(l.modelWrap);
        assertTrue(c.enabled, "precondition: version 1 still holds an enabled configuration for the model wrapper");
        assertEq(c.rootAid, OLD_ROOT, "precondition: version 1's root is the old root");
        assertTrue(VleiAttestationPolicy(VLEI_V1_SRC).isVerifier(VERIFIER), "precondition: version 1 holds the verifier");
        address[] memory list = AtelierPolicyManager(l.manager).getPolicies(l.modelWrap, TRANSFER);
        for (uint256 i; i < list.length; ++i) {
            assertTrue(list[i] != VLEI_V1_SRC, "precondition: version 1 is not in the model wrapper's list");
        }
        _env("MODEL_POLICY", vm.toString(VLEI_V1_SRC));
        _refused("configurePolicy()", _words("MODEL_POLICY", vm.toString(VLEI_V1_SRC)), "configurePolicy from a model policy outside the model's list");
    }

    function test_Sepolia_Configure_RefusesAWrongSigner() public {
        Leg memory l = _sepolia();
        _readyToConfigure(l);
        _env("SIGNER", vm.toString(makeAddr("a signer that is not S")));
        _refused("configurePolicy()", _words("signer"), "configurePolicy with SIGNER not the owner");
    }

    function test_Sepolia_Configure_RefusesTheArbitrumStepsEnvironment() public {
        Leg memory a = _arbitrum();
        address w = _newWrapper(a, 4);
        address p = _newPolicy(a);
        Leg memory s = _sepolia();
        assertEq(a.modelWrap.code.length, 0, "precondition: the Arbitrum model wrapper has no code on Sepolia");
        assertEq(a.modelPolicy.code.length, 0, "precondition: the Arbitrum model policy has no code on Sepolia");
        assertEq(w.code.length, 0, "precondition: the Arbitrum stand-in wrapper has no code on Sepolia");
        assertEq(p.code.length, 0, "precondition: the Arbitrum stand-in policy has no code on Sepolia");
        _configureEnv(a, w, p);
        _refused("configurePolicy()", _wrongChainWords(s), "configurePolicy with the Arbitrum step's environment on Sepolia");
    }

    // ═════════════════════════════════════════ shared bodies ═════════════════════════════════════════════════════════

    function _controlOldPolicy(Leg memory l) internal view {
        VleiAttestationPolicy old = VleiAttestationPolicy(l.modelPolicy);
        assertEq(old.configOf(l.modelWrap).rootAid, OLD_ROOT, string.concat("control, ", l.label, ": the old policy's root is the recorded one"));
        assertEq(old.owner(), VLEI_POLICIES_OWNER, string.concat("control, ", l.label, ": the old policy's owner"));
        assertTrue(old.owner() != S, string.concat("control, ", l.label, ": the old policy is not owned by S"));
        assertEq(S, PREVIOUS_DEPLOYER, "control: S is the previous deployer");
        assertTrue(old.isVerifier(VERIFIER), string.concat("control, ", l.label, ": the old policy holds the recorded verifier"));
        assertEq(old.policyManager(), l.manager, string.concat("control, ", l.label, ": the old policy's manager is the pinned one"));
        address[] memory list = AtelierPolicyManager(l.manager).getPolicies(l.modelWrap, TRANSFER);
        assertEq(list.length, 5, string.concat("control, ", l.label, ": the model's list holds five policies"));
        assertEq(list[4], l.modelPolicy, string.concat("control, ", l.label, ": the old vLEI policy is last"));
        if (l.chainId == SEPOLIA) {
            assertTrue(old.isConduit(WRAP_SRC, RETURN_RECEIVER), "control, Sepolia: the return receiver is a conduit of the old policy");
        }
    }

    function _controlSameBuild(Leg memory l) internal {
        VleiAttestationPolicy fresh = new VleiAttestationPolicy(l.manager, S);
        assertEq(
            keccak256(_withoutMetadata(address(fresh).code)),
            keccak256(_withoutMetadata(l.modelPolicy.code)),
            string.concat("control, ", l.label, ": this tree's VleiAttestationPolicy under profile lz has the predecessor's runtime code")
        );
    }

    function _controlPoserRetirer() internal {
        address origin = tx.origin;
        vm.etch(origin, type(OriginForwarder).runtimeCode);
        AtelierPolicyManager mgr = new AtelierPolicyManager(origin, false);
        address wrap = makeAddr("poser wrapper");
        address conduit = makeAddr("poser conduit");
        _env("MANAGER", vm.toString(address(mgr)));
        _env("WRAP", vm.toString(wrap));
        _env("SIDE", "1");
        _env("ROLE_MASK", "6");
        _env("MAX_AGE", "3600");
        _env("ROOT_AID", vm.toString(NEW_ROOT));
        _env("TERMS_HASH", vm.toString(TERMS_HASH));
        _env("ALLOCATION", "1");
        _env("DISPUTE_REF", vm.toString(DISPUTE_REF));
        _env("VLEI_VERIFIER", vm.toString(VERIFIER));
        _env("CONDUIT", vm.toString(conduit));

        (bool ok, bytes memory ret) = OriginForwarder(origin).forward(address(script), abi.encodeWithSignature("poser()"));
        _endBroadcast();
        _envUnchanged("poser()");
        assertTrue(ok, string.concat("poser() reverted: ", _reason(ret)));

        address[] memory t = mgr.getPolicies(wrap, TRANSFER);
        assertEq(t.length, 1, "poser: one policy on transfer");
        address pol = t[0];
        address[] memory only = new address[](1);
        only[0] = pol;
        assertSameList(mgr.getPolicies(wrap, TRANSFER_FROM), only, "poser: the same policy on transferFrom");
        assertEq(mgr.getPolicyParameterNames(wrap, TRANSFER, pol), _legNames(), "poser: parameter names on transfer");
        assertEq(mgr.getPolicyParameterNames(wrap, TRANSFER_FROM, pol), _legNames(), "poser: parameter names on transferFrom");
        VleiAttestationPolicy p = VleiAttestationPolicy(pol);
        assertEq(p.owner(), origin, "poser: the broadcaster owns the policy");
        assertEq(p.policyManager(), address(mgr), "poser: the policy's manager is MANAGER");
        VleiAttestationPolicy.Config memory c = p.configOf(wrap);
        assertTrue(c.enabled, "poser: enabled");
        assertEq(c.side, SIDE_TO, "poser: SIDE");
        assertEq(c.maxAge, MAX_AGE, "poser: MAX_AGE");
        assertEq(c.roleMask, ROLE_MASK_DESTINATION, "poser: ROLE_MASK");
        assertEq(c.rootAid, NEW_ROOT, "poser: ROOT_AID");
        assertEq(c.termsHash, TERMS_HASH, "poser: TERMS_HASH");
        assertEq(c.allocation, ALLOCATION, "poser: ALLOCATION");
        assertEq(c.disputeRef, DISPUTE_REF, "poser: DISPUTE_REF");
        assertTrue(p.isVerifier(VERIFIER), "poser: VLEI_VERIFIER registered");
        assertTrue(p.isConduit(wrap, conduit), "poser: CONDUIT set");

        _env("POLICY", vm.toString(pol));
        (ok, ret) = OriginForwarder(origin).forward(address(script), abi.encodeWithSignature("retirer()"));
        _endBroadcast();
        _envUnchanged("retirer()");
        assertTrue(ok, string.concat("retirer() reverted: ", _reason(ret)));
        assertEq(mgr.getPolicies(wrap, TRANSFER).length, 0, "retirer: transfer list empty");
        assertEq(mgr.getPolicies(wrap, TRANSFER_FROM).length, 0, "retirer: transferFrom list empty");
    }

    function _deployCreatesOnePolicy(Leg memory l) internal {
        address w = _newWrapper(l, 4);
        _deployEnv(l, w);
        address predicted = vm.computeCreateAddress(S, vm.getNonce(S));
        assertEq(predicted.code.length, 0, "precondition: nothing at S's next CREATE address");

        Run memory r = _call("deployPolicy()");
        _mustSucceed(r, "deployPolicy()");
        assertEq(r.txs, 1, string.concat(l.label, ": deployPolicy sends one transaction from SIGNER"));
        assertEq(_creates(r.diff), 1, string.concat(l.label, ": deployPolicy creates one contract"));
        assertGt(predicted.code.length, 0, string.concat(l.label, ": the policy sits at S's CREATE address"));
        VleiAttestationPolicy p = VleiAttestationPolicy(predicted);
        assertEq(p.owner(), PREVIOUS_DEPLOYER, string.concat(l.label, ": the new policy is owned by S"));
        assertEq(p.policyManager(), l.manager, string.concat(l.label, ": the new policy's manager is the pinned manager"));
        assertEq(p.policyManager(), VleiAttestationPolicy(l.modelPolicy).policyManager(), string.concat(l.label, ": the same manager as the model"));
        assertEq(
            keccak256(_withoutMetadata(predicted.code)),
            keccak256(_withoutMetadata(l.modelPolicy.code)),
            string.concat(l.label, ": the new policy has the predecessor's runtime code")
        );
        assertEq(p.configOf(w).enabled, false, string.concat(l.label, ": deployPolicy configures nothing"));
        _noCallTo(r.diff, l.modelPolicy, "deployPolicy and the old vLEI policy");
    }

    function _configEqualsModelExceptRoot(Leg memory l, address w, address p) internal view {
        VleiAttestationPolicy.Config memory got = VleiAttestationPolicy(p).configOf(w);
        VleiAttestationPolicy.Config memory model = VleiAttestationPolicy(l.modelPolicy).configOf(l.modelWrap);
        assertTrue(got.enabled, string.concat(l.label, ": the new configuration is enabled"));
        assertEq(got.side, l.side, string.concat(l.label, ": side"));
        assertEq(got.maxAge, MAX_AGE, string.concat(l.label, ": maxAge"));
        assertEq(got.roleMask, l.roleMask, string.concat(l.label, ": roleMask"));
        assertEq(got.termsHash, TERMS_HASH, string.concat(l.label, ": termsHash"));
        assertEq(got.allocation, ALLOCATION, string.concat(l.label, ": allocation"));
        assertEq(got.disputeRef, DISPUTE_REF, string.concat(l.label, ": disputeRef"));
        assertTrue(got.rootAid != model.rootAid, string.concat(l.label, ": the root is not the model's"));
        got.rootAid = bytes32(0);
        model.rootAid = bytes32(0);
        assertSameConfig(abi.encode(got), abi.encode(model), string.concat(l.label, ": configuration equals the model's except the root"));
    }

    function _rootIsTheFilesAid(address w, address p) internal view {
        bytes32 root = VleiAttestationPolicy(p).configOf(w).rootAid;
        assertEq(root, NEW_ROOT, "the new root is keccak256 of the re-issued AID");
        assertEq(root, keccak256(bytes(vm.parseJsonString(vm.readFile(ROOT_FILE), ".rootAid"))), "the new root is keccak256 of the file's rootAid");
        assertTrue(root != OLD_ROOT, "the new root differs from the old root");
    }

    function _listsComplete(Leg memory l, address w, address p) internal view {
        address[] memory expected = new address[](5);
        for (uint256 i; i < 4; ++i) {
            expected[i] = l.head[i];
        }
        expected[4] = p;
        AtelierPolicyManager m = AtelierPolicyManager(l.manager);
        assertSameList(m.getPolicies(w, TRANSFER), expected, string.concat(l.label, ": the new list on transfer is the model's with the new vLEI policy last"));
        assertSameList(m.getPolicies(w, TRANSFER_FROM), expected, string.concat(l.label, ": the new list on transferFrom is the model's with the new vLEI policy last"));
        assertEq(m.getPolicyParameterNames(w, TRANSFER, p), _legNames(), string.concat(l.label, ": parameter names on transfer"));
        assertEq(m.getPolicyParameterNames(w, TRANSFER_FROM, p), _legNames(), string.concat(l.label, ": parameter names on transferFrom"));
        assertEq(
            m.getPolicyParameterNames(w, TRANSFER, p),
            m.getPolicyParameterNames(l.modelWrap, TRANSFER, l.modelPolicy),
            string.concat(l.label, ": the model's parameter names")
        );
    }

    function _neverCallsTheModel(Leg memory l) internal {
        (address w, address p) = _readyToConfigure(l);
        VleiAttestationPolicy old = VleiAttestationPolicy(l.modelPolicy);
        AtelierPolicyManager m = AtelierPolicyManager(l.manager);
        bytes memory configBefore = abi.encode(old.configOf(l.modelWrap));
        address[] memory listBefore = m.getPolicies(l.modelWrap, TRANSFER);
        address[] memory listFromBefore = m.getPolicies(l.modelWrap, TRANSFER_FROM);
        bool conduitBefore = old.isConduit(l.modelWrap, RETURN_RECEIVER);

        Run memory r = _call("configurePolicy()");
        _mustSucceed(r, "configurePolicy()");
        _noCallTo(r.diff, l.modelPolicy, string.concat(l.label, ": configurePolicy and the old vLEI policy"));
        _noCallTo(r.diff, l.modelWrap, string.concat(l.label, ": configurePolicy and the old wrapper"));
        assertEq(_creates(r.diff), 0, string.concat(l.label, ": configurePolicy creates nothing"));
        assertSameConfig(abi.encode(old.configOf(l.modelWrap)), configBefore, string.concat(l.label, ": the old configuration is unchanged"));
        assertSameList(m.getPolicies(l.modelWrap, TRANSFER), listBefore, string.concat(l.label, ": the old list on transfer is unchanged"));
        assertSameList(m.getPolicies(l.modelWrap, TRANSFER_FROM), listFromBefore, string.concat(l.label, ": the old list on transferFrom is unchanged"));
        assertEq(old.isConduit(l.modelWrap, RETURN_RECEIVER), conduitBefore, string.concat(l.label, ": the old conduit is unchanged"));
        assertEq(old.owner(), VLEI_POLICIES_OWNER, string.concat(l.label, ": the old owner is unchanged"));
        assertTrue(old.isVerifier(VERIFIER), string.concat(l.label, ": the old verifier is unchanged"));
        assertEq(VleiAttestationPolicy(p).owner(), S, string.concat(l.label, ": the new policy stays S's"));
        assertTrue(VleiAttestationPolicy(p).configOf(w).enabled, string.concat(l.label, ": the new policy was written instead"));
    }

    function _rerunMakesNoCall(Leg memory l) internal {
        (address w, address p) = _readyToConfigure(l);
        _mustSucceed(_call("configurePolicy()"), "configurePolicy(), first run");
        vm.recordLogs();
        Run memory r = _call("configurePolicy()");
        _mustSucceed(r, "configurePolicy(), rerun");
        assertEq(r.txs, 0, string.concat(l.label, ": a rerun sends no transaction"));
        assertEq(vm.getRecordedLogs().length, 0, string.concat(l.label, ": a rerun emits no event"));
        _listsComplete(l, w, p);
    }

    // ═════════════════════════════════════════ fixtures ══════════════════════════════════════════════════════════════

    function _arbitrum() internal returns (Leg memory l) {
        selectArbitrum();
        l.label = "Arbitrum Sepolia";
        l.chainId = ARBITRUM_SEPOLIA;
        l.modelWrap = WRAP_SGD;
        l.modelPolicy = VLEI_POLICY_DST;
        l.manager = MANAGER_DST;
        l.head = [REQUIRED_DST, BINDING_DST, VALIDATOR_DST, ZK_POLICY_DST];
        l.side = SIDE_TO;
        l.roleMask = ROLE_MASK_DESTINATION;
    }

    function _sepolia() internal returns (Leg memory l) {
        selectSepolia();
        l.label = "Sepolia";
        l.chainId = SEPOLIA;
        l.modelWrap = WRAP_SRC;
        l.modelPolicy = VLEI_POLICY_SRC;
        l.manager = MANAGER_SRC;
        l.head = [REQUIRED_SRC, BINDING_SRC, VALIDATOR_SRC, ZK_POLICY_SRC];
        l.side = SIDE_FROM;
        l.roleMask = ROLE_MASK_SOURCE;
    }

    /// The stand-in for R2b-6's wrapper() and gate() and R2b-8's sanctions append: created by S from the model's
    /// getters, attached to the pinned manager, carrying the model's first `count` policies.
    function _newWrapper(Leg memory l, uint256 count) internal returns (address w) {
        PolicyWrapperOZ4 model = PolicyWrapperOZ4(l.modelWrap);
        vm.startPrank(S);
        w = address(new PolicyWrapperOZ4(IERC20(model.underlying()), model.name(), model.symbol(), model.decimals()));
        PolicyWrapperOZ4(w).setPolicyManager(l.manager);
        vm.stopPrank();
        _append(l, w, l.head, count);
    }

    function _append(Leg memory l, address w, address[4] memory policies, uint256 count) internal {
        AtelierPolicyManager m = AtelierPolicyManager(l.manager);
        bytes4[2] memory sels = [TRANSFER, TRANSFER_FROM];
        vm.startPrank(S);
        for (uint256 k; k < 2; ++k) {
            for (uint256 i; i < count; ++i) {
                m.addPolicy(w, sels[k], policies[i], m.getPolicyParameterNames(l.modelWrap, sels[k], policies[i]));
            }
        }
        vm.stopPrank();
    }

    /// The stand-in for deployPolicy's output in the configurePolicy tests.
    function _newPolicy(Leg memory l) internal returns (address) {
        return address(new VleiAttestationPolicy(l.manager, S));
    }

    /// The stand-in for R2b-7's returnReceiver(): the same address in every call of one test.
    function _standInReturnReceiver() internal returns (address rr) {
        rr = makeAddr("stand-in new return receiver");
        if (rr.code.length == 0) vm.etch(rr, hex"00");
    }

    function _readyToConfigure(Leg memory l) internal returns (address w, address p) {
        w = _newWrapper(l, 4);
        p = _newPolicy(l);
        _configureEnv(l, w, p);
    }

    function _deployEnv(Leg memory l, address newWrap) internal {
        _env("SIGNER", vm.toString(S));
        _env("MODEL_WRAP", vm.toString(l.modelWrap));
        _env("MODEL_POLICY", vm.toString(l.modelPolicy));
        _env("NEW_WRAP", vm.toString(newWrap));
        _env("NEW_POLICY", "");
        _env("VERIFIERS", vm.toString(VERIFIER));
        _env("CONDUITS", "");
    }

    function _configureEnv(Leg memory l, address newWrap, address newPolicy) internal {
        _deployEnv(l, newWrap);
        _env("NEW_POLICY", vm.toString(newPolicy));
        if (l.chainId == SEPOLIA) {
            _env("CONDUITS", string.concat(vm.toString(RETURN_RECEIVER), ":", vm.toString(_standInReturnReceiver())));
        }
    }

    // ═════════════════════════════════════════ running the script ════════════════════════════════════════════════════

    /// Calls the script's function by its signature, as `forge script --sig` does, and records what it did.
    function _call(string memory sig) internal returns (Run memory r) {
        uint256 nonceBefore = vm.getNonce(S);
        vm.startStateDiffRecording();
        (bool ok, bytes memory ret) = address(script).call(abi.encodeWithSignature(sig));
        r.diff = vm.stopAndReturnStateDiff();
        _endBroadcast();
        _envUnchanged(sig);
        r.ok = ok;
        r.reason = ok ? "" : _reason(ret);
        r.txs = vm.getNonce(S) - nonceBefore;
    }

    function _mustSucceed(Run memory r, string memory what) internal pure {
        assertTrue(r.ok, string.concat(what, " reverted: ", r.reason));
    }

    /// Requires a refusal whose reason names one of `words` (case-insensitive), made before any write: no call but
    /// static reads, no storage write and no CREATE, even reverted ones, reached any contract.
    function _refused(string memory sig, string[] memory words, string memory what) internal returns (Run memory r) {
        r = _call(sig);
        assertFalse(r.ok, string.concat(what, ": accepted, expected a refusal"));
        string memory low = vm.toLowercase(r.reason);
        string memory wanted;
        bool named;
        for (uint256 i; i < words.length && !named; ++i) {
            named = vm.contains(low, vm.toLowercase(words[i]));
            wanted = string.concat(wanted, i == 0 ? "" : " or ", "\"", words[i], "\"");
        }
        assertTrue(named, string.concat(what, ": the refusal must name ", wanted, "; got: ", r.reason));
        _nothingWritten(r.diff, what);
    }

    /// The refusal came before any write: the recorded accesses hold static reads only (the script's own frame and
    /// the cheatcodes aside), reverted ones included.
    function _nothingWritten(Vm.AccountAccess[] memory diff, string memory what) internal view {
        for (uint256 i; i < diff.length; ++i) {
            Vm.AccountAccess memory a = diff[i];
            if (a.account == address(script) || a.account == address(vm)) continue;
            bool call_ = a.kind == VmSafe.AccountAccessKind.Call || a.kind == VmSafe.AccountAccessKind.DelegateCall
                || a.kind == VmSafe.AccountAccessKind.CallCode;
            assertFalse(call_, string.concat(what, ": refused after a call to ", vm.toString(a.account), " with ", vm.toString(a.data)));
            assertFalse(a.kind == VmSafe.AccountAccessKind.Create, string.concat(what, ": refused after creating ", vm.toString(a.account)));
            for (uint256 j; j < a.storageAccesses.length; ++j) {
                if (a.storageAccesses[j].isWrite && a.storageAccesses[j].account != address(script)) {
                    assertTrue(false, string.concat(what, ": refused after a storage write on ", vm.toString(a.storageAccesses[j].account)));
                }
            }
        }
    }

    function _refusedLeavingTheList(Leg memory l, address w, uint256 length, string memory what) internal {
        _refused("configurePolicy()", _words("position", "prefix", "list", "index"), what);
        AtelierPolicyManager m = AtelierPolicyManager(l.manager);
        assertEq(m.getPolicies(w, TRANSFER).length, length, string.concat(what, ": the transfer list is left as it was"));
        assertEq(m.getPolicies(w, TRANSFER_FROM).length, length, string.concat(what, ": the transferFrom list is left as it was"));
    }

    /// A broadcast left open by a reverted call would make the test's next calls broadcasts: close it.
    function _endBroadcast() internal {
        try vm.stopBroadcast() {} catch {}
    }

    function _wrongChainWords(Leg memory here) internal pure returns (string[] memory w) {
        w = new string[](5);
        w[0] = vm.toString(here.chainId);
        w[1] = "MODEL_WRAP";
        w[2] = "MODEL_POLICY";
        w[3] = "NEW_WRAP";
        w[4] = "NEW_POLICY";
    }

    // ═════════════════════════════════════════ the environment ═══════════════════════════════════════════════════════

    function _env(string memory name, string memory value) internal {
        vm.setEnv(name, value);
        for (uint256 i; i < envNames.length; ++i) {
            if (keccak256(bytes(envNames[i])) == keccak256(bytes(name))) {
                envValues[i] = value;
                return;
            }
        }
        envNames.push(name);
        envValues.push(value);
    }

    /// Every variable this test set still holds its value: forge runs tests in parallel threads of one process.
    function _envUnchanged(string memory during) internal view {
        for (uint256 i; i < envNames.length; ++i) {
            string memory now_ = vm.envOr(envNames[i], string("<unset>"));
            if (keccak256(bytes(now_)) != keccak256(bytes(envValues[i]))) {
                revert(string.concat(
                    "the environment variable ", envNames[i], " changed during ", during,
                    ": another test set it at the same time; run this file with forge test --threads 1"
                ));
            }
        }
    }

    // ═════════════════════════════════════════ reading what happened ═════════════════════════════════════════════════

    function _creates(Vm.AccountAccess[] memory diff) internal pure returns (uint256 n) {
        for (uint256 i; i < diff.length; ++i) {
            if (diff[i].kind == VmSafe.AccountAccessKind.Create && !diff[i].reverted) ++n;
        }
    }

    /// Fails if anything but a static read reached `target`, or if any of its storage was written.
    function _noCallTo(Vm.AccountAccess[] memory diff, address target, string memory what) internal pure {
        for (uint256 i; i < diff.length; ++i) {
            Vm.AccountAccess memory a = diff[i];
            if (a.account == target) {
                bool call_ = a.kind == VmSafe.AccountAccessKind.Call || a.kind == VmSafe.AccountAccessKind.DelegateCall
                    || a.kind == VmSafe.AccountAccessKind.CallCode;
                assertFalse(call_, string.concat(what, ": a call, not a static read, reached ", vm.toString(target), " with ", vm.toString(a.data)));
            }
            for (uint256 j; j < a.storageAccesses.length; ++j) {
                if (a.storageAccesses[j].account == target && a.storageAccesses[j].isWrite) {
                    assertTrue(false, string.concat(what, ": a storage write on ", vm.toString(target)));
                }
            }
        }
    }

    function _configBase(address subject) internal pure returns (bytes32) {
        return keccak256(abi.encode(subject, CONFIG_SLOT));
    }

    function _legNames() internal pure returns (bytes32[] memory n) {
        n = new bytes32[](3);
        n[0] = NAME_FROM;
        n[1] = NAME_TO;
        n[2] = NAME_AMOUNT;
    }

    function _words(string memory a) internal pure returns (string[] memory w) {
        w = new string[](1);
        w[0] = a;
    }

    function _words(string memory a, string memory b) internal pure returns (string[] memory w) {
        w = new string[](2);
        w[0] = a;
        w[1] = b;
    }

    function _words(string memory a, string memory b, string memory c, string memory d)
        internal
        pure
        returns (string[] memory w)
    {
        w = new string[](4);
        w[0] = a;
        w[1] = b;
        w[2] = c;
        w[3] = d;
    }

    /// The runtime code without its CBOR metadata trace (the last two bytes give its length).
    function _withoutMetadata(bytes memory code) internal pure returns (bytes memory out) {
        uint256 n = code.length;
        require(n >= 2, "no runtime code");
        uint256 meta = (uint256(uint8(code[n - 2])) << 8) | uint256(uint8(code[n - 1]));
        require(meta + 2 <= n, "no CBOR metadata trace");
        out = new bytes(n - meta - 2);
        for (uint256 i; i < out.length; ++i) {
            out[i] = code[i];
        }
    }

    /// The text of a revert: Error(string) and forge's CheatcodeError(string) decoded, an empty revert said so,
    /// anything else (a custom error) printed as hex.
    function _reason(bytes memory data) internal pure returns (string memory) {
        if (data.length == 0) return "<empty revert data>";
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
}
