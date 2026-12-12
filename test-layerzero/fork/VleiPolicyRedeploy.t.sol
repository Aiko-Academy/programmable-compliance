// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Vm, VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBase} from "./ForkBase.sol";
import {AtelierPolicyManager} from "../AtelierPolicies.sol";
import {PolicyWrapperOZ4} from "../PolicyWrapperOZ4.sol";
import {VleiAttestationPolicy} from "../VleiAttestationPolicy.sol";
import {ComplianceOFTAdapter} from "../ComplianceOFTAdapter.sol";
import {ReturnReceiver} from "../ReturnReceiver.sol";
import {PoseVlei} from "../PoseVlei.s.sol";
import {IPolicy} from "../../contracts/interfaces/IPolicy.sol";

/// The getters through which a conduit names its wrapper: policyWrapper() on an adapter, wrapper() on a return
/// receiver, wrapperSgd() on the arrival composer.
interface IVleiConduitGetters {
    function policyWrapper() external view returns (address);
    function wrapper() external view returns (address);
    function wrapperSgd() external view returns (address);
    function endpoint() external view returns (address);
}

/// A stand-in for a new arrival composer on Arbitrum Sepolia: code at an address and the getter through which a
/// composer names its delivery wrapper (wrapperSgd(), as ArrivalComposerFX).
contract ArrivalComposerStandIn {
    address public immutable wrapperSgd;

    constructor(address wrapperSgd_) {
        wrapperSgd = wrapperSgd_;
    }
}

/// A stand-in for one contract given as the successor of both an adapter and a return receiver: it answers
/// policyWrapper() and wrapper() with the same wrapper.
contract AdapterAndReceiverStandIn {
    address public immutable policyWrapper;
    address public immutable wrapper;

    constructor(address wrapper_) {
        policyWrapper = wrapper_;
        wrapper = wrapper_;
    }
}

/// A look-alike of the vLEI policy that anyone can deploy: it answers owner() and policyManager() as the genuine
/// policy does and takes every write configurePolicy sends, but its run() allows every transfer and its onUninstall()
/// reverts, so that once appended it decides every transfer of the wrapper and can never leave that manager's list.
contract VleiPolicyLookAlike is IPolicy {
    address public owner;
    address public immutable policyManager;
    mapping(address subject => VleiAttestationPolicy.Config) private _cfg;
    mapping(address verifier => bool) public isVerifier;
    mapping(address subject => mapping(address account => bool)) public isConduit;

    constructor(address manager, address owner_) {
        policyManager = manager;
        owner = owner_;
    }

    function configOf(address subject) external view returns (VleiAttestationPolicy.Config memory) {
        return _cfg[subject];
    }

    function setConfig(
        address subject,
        uint8 side,
        uint32 maxAge,
        uint8 roleMask,
        bytes32 rootAid,
        bytes32 termsHash,
        uint8 allocation,
        bytes32 disputeRef
    ) external {
        _cfg[subject] = VleiAttestationPolicy.Config(
            true, side, maxAge, roleMask, rootAid, termsHash, allocation, disputeRef
        );
    }

    function setVerifier(address verifier, bool active) external {
        isVerifier[verifier] = active;
    }

    function setConduit(address subject, address account, bool conduit) external {
        isConduit[subject][account] = conduit;
    }

    function onInstall(bytes4) external {}

    function onUninstall(bytes4) external pure {
        revert("look-alike: never leaves the list");
    }

    function run(address, address, bytes4, bytes[] calldata, bytes calldata) external pure returns (PolicyResult) {
        return PolicyResult.Allowed;
    }

    function postRun(address, address, bytes4, bytes[] calldata, bytes calldata) external {}

    function supportsInterface(bytes4) external pure returns (bool) {
        return true;
    }
}

/// The genuine vLEI policy with one function more: every answer configurePolicy reads is the genuine policy's, yet
/// anyone can take its ownership, and with it its configuration, its verifiers and its conduits.
contract VleiPolicyWithOneFunctionMore is VleiAttestationPolicy {
    constructor(address manager, address owner_) VleiAttestationPolicy(manager, owner_) {}

    function seize() external {
        owner = msg.sender;
    }
}

/// An upgradeable proxy (EIP-1967 slots) over a genuine vLEI policy: every answer is the genuine policy's (the owner in
/// the proxy's own slot 0, where the policy keeps it; the manager in the implementation's code), yet the code at the
/// address is the proxy's, and its administrator can point it at other code once configurePolicy has appended it.
contract VleiPolicyProxy {
    // bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1) and (..."eip1967.proxy.admin") - 1, EIP-1967.
    bytes32 private constant IMPLEMENTATION_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;
    bytes32 private constant ADMIN_SLOT = 0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103;

    constructor(address implementation, address owner_, address admin) {
        assembly {
            sstore(IMPLEMENTATION_SLOT, implementation)
            sstore(ADMIN_SLOT, admin)
            sstore(0, owner_)
        }
    }

    function upgradeTo(address implementation) external {
        address admin;
        assembly {
            admin := sload(ADMIN_SLOT)
        }
        require(msg.sender == admin, "proxy: not the administrator");
        assembly {
            sstore(IMPLEMENTATION_SLOT, implementation)
        }
    }

    fallback() external {
        assembly {
            let implementation := sload(IMPLEMENTATION_SLOT)
            calldatacopy(0, 0, calldatasize())
            let ok := delegatecall(gas(), implementation, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            switch ok
            case 0 { revert(0, returndatasize()) }
            default { return(0, returndatasize()) }
        }
    }
}

/// A contract that answers policyManager() and nothing else: no owner().
contract PolicyManagerOnlyStandIn {
    address public immutable policyManager;

    constructor(address manager) {
        policyManager = manager;
    }
}

/// A contract whose every call reverts with a reason of its own: given as NEW_POLICY, any call that reaches it (owner(),
/// policyManager(), configOf() and every other) ends in this reason or in a refusal of the getter it did not answer.
contract NewPolicyTripwire {
    fallback() external {
        revert("tripwire: a call reached NEW_POLICY");
    }
}

/// A wrapper or a policy whose policyManager() answers a word wider than an address: its low 160 bits are a manager's
/// address, its high bits are not zero. A typed read reverts on it with empty data; a tolerant read takes it for no
/// answer. As a policy, a manager can append it (onInstall) and take it out (onUninstall).
contract WideManagerWordStandIn {
    uint256 public immutable policyManager;

    constructor(address manager) {
        policyManager = (uint256(1) << 160) | uint256(uint160(manager));
    }

    function onInstall(bytes4) external {}

    function onUninstall(bytes4) external {}
}

/// A policy without a policyManager() getter: a manager can append it (onInstall) and take it out (onUninstall); any
/// other call reverts with empty data.
contract PolicyWithoutManagerGetter {
    function onInstall(bytes4) external {}

    function onUninstall(bytes4) external {}
}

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
///         - the new return receiver (Sepolia): a ReturnReceiver over a ComplianceOFTAdapter for the new wrapper, both
///           deployed by S as R2b-7's adapter() and returnReceiver() deploy them, so that its wrapper() answers the new
///           wrapper.
///         - the new composer (Arbitrum Sepolia, where a test declares the old one a conduit): ArrivalComposerStandIn.
///
///         R2b-9b, the two rules CopySanctionsWrapper.s.sol carries:
///         - in deployPolicy() and in configurePolicy(), NEW_WRAP is the model's twin: its underlying(), name(),
///           symbol() and decimals() answer MODEL_WRAP's bytes and its owner() is SIGNER. The live reception wrapper
///           sits on the model's manager and is owned by S (Arbitrum Sepolia, read at the pinned block): no other
///           check tells it from the successor. The refusal names the getter that differs (underlying, name(),
///           symbol, decimals; `name()` with its parentheses, since other refusals say "names") or the owner, and
///           NEW_WRAP.
///         - in configurePolicy(), which alone reads CONDUITS, for each pair: the new address answers NEW_WRAP
///           through each getter by which the old address answers MODEL_WRAP (policyWrapper(), wrapper(),
///           wrapperSgd()); an old address that answers MODEL_WRAP through none of the three is refused, naming it; a
///           new address that answers another wrapper, or none, is refused, naming it. An old address named in two
///           pairs is refused, naming it; so is a new address given to two different old conduits.
///         Each of these refusals has its accepted control in the same test: the step as the redeploy runs it.
///         Where the pinned state would let another rule refuse first, the test builds, on the fork only, the state
///         in which only the rule under test can refuse, and says so.
///         Three older refusals stay told apart from the two rules, which refuse the same input: a SIGNER that owns
///         NEW_WRAP but not the manager is refused naming the manager; a conduit mapped to itself is refused saying
///         "itself"; a new conduit without code is refused saying "no code".
///
///         R2b-9c, NEW_POLICY tied to the model by its code, in configurePolicy() (which alone reads NEW_POLICY);
///         every refusal comes before any write and names NEW_POLICY:
///         - NEW_POLICY's runtime code without its CBOR metadata equals MODEL_POLICY's without its metadata. The policy
///           deployPolicy() creates passes on both chains: this tree's build differs from the predecessors in the
///           metadata trace only (its IPFS hash; `cast code` at the pinned blocks against `forge inspect`, 2026-12-12),
///           so a comparison of the whole code would refuse it. Refused: a look-alike that answers owner() S and
///           policyManager() the manager (its run() allows every transfer and its onUninstall() reverts, so once
///           appended it could never leave the shared manager), the genuine policy with one function more, a proxy
///           over the genuine policy, version 1 of the Sepolia policy handed to S on the fork, the genuine code with
///           another EIP-712 name hash (the same length), the genuine code followed by a metadata length larger than
///           itself, and one byte of code. Each is a CREATE of S (version 1 is one: S's nonce 271 on Sepolia, `cast
///           compute-address`), the etched codes replacing on the fork the code of a policy S created, so that the
///           round-2 rule P1 below passes and only the code rule can refuse them.
///         - NEW_POLICY equal to MODEL_POLICY is refused by its own rule, whose reason names both variables. At the
///           pinned blocks the owner check refuses it as well (the old policies belong to another account), so the
///           reason must name MODEL_POLICY; on the fork only, once the old policies' owner hands the model to S, that
///           rule alone stands between configurePolicy() and writes to the old policy.
///         A proxy's answers come through a delegate call made inside a static call, which cannot write: that test
///         allows those delegate calls to the implementation, and nothing else.
///
///         R2b-9c round 2 (lead's rulings P1 and P2), in configurePolicy(), each refusal before any write and naming
///         NEW_POLICY:
///         - P1: NEW_POLICY is a CREATE address of SIGNER, vm.computeCreateAddress(SIGNER, n) for some n below SIGNER's
///           nonce, checked before any configOf. P1 proves who sent the CREATE, not who owned the policy at birth: a
///           CREATE of SIGNER made for another owner, seeded by it and handed back, would pass; configurePolicy must
///           be given the pin's successor, which update-tracker-set records only from SIGNER's deployPolicy
///           transactions. Refused: (a) the genuine code
///           created by another account, seeded with its own verifier and a conduit for NEW_WRAP, then handed to S by
///           transferOwnership; (b) the model's
///           runtime code, byte for byte, etched at an address S did not create, its owner slot set to S and an
///           isVerifier slot set. Both pass every round-1 rule.
///         - P2: the owner() read tolerates no answer, as the policyManager() read does: (c) a CREATE of S that answers
///           policyManager() and no owner() is refused, the reason naming NEW_POLICY and the owner.
///         So every policy these tests accept is a CREATE of its SIGNER: _newPolicy creates under a prank of S, as
///         deployPolicy() does. Three older tests change their setup: the policy owned by another account and the
///         policy built on another manager are created by S, so that only their own rule refuses them; the SIGNER that
///         owns the twin but not the manager creates its policy itself, so that its accepted control passes P1.
///         R2b-9d, the findings the R2b-9b and R2b-9c reviews carried:
///         - P1 runs before any call into NEW_POLICY (the script holds it today; these tests pin it): a NEW_POLICY that
///           SIGNER did not create is refused by P1, the reason naming NEW_POLICY and its creation, and no call of any
///           kind, static reads included, reached it. Two such contracts, each created by another account: one whose
///           every call reverts (NewPolicyTripwire), and the genuine policy made for S from birth, which answers
///           owner(), policyManager() and configOf() as the policy deployPolicy() creates.
///         - SIGNER holds no code: a SIGNER carrying an EIP-7702 delegation designator (0xef0100 followed by an
///           address) or a contract's code is refused by deployPolicy() and by configurePolicy() before any write, the
///           reason naming SIGNER and its code (or the delegation). S holds no code at the pinned blocks (eth_getCode
///           answers 0x on both chains, read 2026-12-12); the code is etched on the fork only, after every fixture S
///           creates, and cleared for the accepted controls.
///         - The policyManager() reads of MODEL_WRAP, NEW_WRAP and MODEL_POLICY go through the tolerant reader that
///           NEW_POLICY's read already uses: a contract without the getter, and one whose answer is wider than an
///           address, are refused before any write by deployPolicy() and by configurePolicy(), the reason naming the
///           variable and the manager. A typed read ends both in a revert with empty data. The contracts without the
///           getter are the model wrapper's underlying token (read on chain: its policyManager() reverts with empty
///           data) and, for MODEL_POLICY, a policy stand-in. MODEL_POLICY must be last in MODEL_WRAP's lists before
///           its manager is read: on the fork only, S appends each MODEL_POLICY stand-in last to the model wrapper's
///           two lists, so that only that read can refuse it, then takes it out for the accepted control.
///         One refusal of the script has no test here: an empty rootAid in the root file. The script reads a fixed
///         path that profile lz opens for reading only, and forge answers a file read before any mock.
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
    // VleiAttestationPolicy.owner and .isVerifier (forge inspect ... storageLayout, 2026-12-12: slots 0 and 2).
    bytes32 internal constant POLICY_OWNER_SLOT = bytes32(uint256(0));
    uint256 internal constant IS_VERIFIER_SLOT = 2;
    // AtelierPolicyManager._owner: slot 5 holds S on both managers (cast storage at the pinned blocks, 2026-12-12).
    bytes32 internal constant MANAGER_OWNER_SLOT = bytes32(uint256(5));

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
    // The live reception wrapper and the two underlyings (PredecessorFacts; read by cast at the pinned block on
    // 2026-12-12: WRAP_EUR is owned by S, on MANAGER_DST, over EURX, named "Policy Wrapper wEURX", symbol "wEURX").
    address internal constant WRAP_EUR = 0x85711D76479fcB145Fa98de4322CA361b129BAe0;
    address internal constant EURX_ARBITRUM = 0x939731bADd5c55070f563CD0a5293e835586C91F;
    address internal constant SGDX_ARBITRUM = 0x48660bD73791264D1cED1b3451e313a85d58c15b;

    // Sepolia (PredecessorFacts): the LayerZero endpoint of the source adapter, and the beneficiary gate, a contract
    // of the source side that answers none of the three conduit getters (read by cast at the pinned block).
    address internal constant ENDPOINT_SEPOLIA = 0x6EDCE65403992e310A62460808c4b910D972f10f;
    address internal constant BENEFICIARY_GATE = 0xE833f363AbB0f601eA3d0Fcbb871C1cC589f236B;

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
    // The new adapter and the new return receiver this test deployed for a wrapper, one of each per wrapper.
    mapping(address wrapper => address) private adapterOf;
    mapping(address wrapper => address) private receiverOf;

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

    /// The wrapper is the model's twin (the model's getters, created by S) left without a manager, so that only the
    /// missing manager can refuse it.
    function test_Arbitrum_Deploy_RefusesANewWrapperWithoutManager() public {
        Leg memory l = _arbitrum();
        address bare = _twinWithManager(l, address(0));
        assertEq(PolicyWrapperOZ4(bare).policyManager(), address(0), "precondition: the wrapper has no manager");
        _deployEnv(l, bare);
        _refused("deployPolicy()", _words("manager"), "deployPolicy for a wrapper with no manager");
    }

    /// The wrapper is the model's twin attached to another manager, so that only its manager can refuse it.
    function test_Arbitrum_Deploy_RefusesANewWrapperOnAnotherManager() public {
        Leg memory l = _arbitrum();
        vm.prank(S);
        AtelierPolicyManager other = new AtelierPolicyManager(S, false);
        address w = _twinWithManager(l, address(other));
        assertEq(PolicyWrapperOZ4(w).policyManager(), address(other), "precondition: the wrapper is attached to the other manager");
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

    /// Created by S (round 2: a CREATE of SIGNER) for another owner, so that only the owner check can refuse it.
    function test_Arbitrum_Configure_RefusesANewPolicyNotOwnedBySigner() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 4);
        address anotherOwner = makeAddr("another owner");
        vm.prank(S);
        address foreign = address(new VleiAttestationPolicy(l.manager, anotherOwner));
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
        address rr = _newReturnReceiver(w);
        assertEq(IVleiConduitGetters(rr).wrapper(), w, "fixture: the new return receiver names the new wrapper");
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
        (address w,) = _readyToConfigure(l);
        assertEq(VleiAttestationPolicy(l.modelPolicy).isConduit(l.modelWrap, SRC_ADAPTER_FX), false, "precondition: not a conduit of the model");
        // The pair names the old adapter and its own successor (the new adapter): only the old side is wrong.
        _env("CONDUITS", _pair(SRC_ADAPTER_FX, _newAdapter(w)));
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
        assertTrue(VleiAttestationPolicy(p).isConduit(w, _newReturnReceiver(w)), "the return receiver's pair is mapped");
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

    // ═════════════════════════════════════════ R2b-9b: NEW_WRAP is the model's twin ══════════════════════════════════

    // ── Arbitrum Sepolia, deployPolicy ───────────────────────────────────────────────────────────────

    /// The live reception wrapper as it stands at the pinned block: on the model's manager and owned by S. Only its
    /// getters tell it from the delivery wrapper's successor.
    function test_Arbitrum_Deploy_RefusesTheLiveReceptionWrapperAsNewWrap() public {
        Leg memory l = _arbitrum();
        _liveReceptionWrapperFacts(l);
        _deployEnv(l, WRAP_EUR);
        _refusedNotTheTwin("deployPolicy()", WRAP_EUR, "deployPolicy with the live reception wrapper as NEW_WRAP");
        _deployAccepted(l, _newWrapper(l, 4));
    }

    /// The reverse: the reception wrapper as the model (given a vLEI policy on the fork only, see _receptionModel),
    /// the live delivery wrapper as NEW_WRAP.
    function test_Arbitrum_Deploy_RefusesTheLiveDeliveryWrapperAgainstTheReceptionModel() public {
        Leg memory r = _receptionModel();
        _deployEnv(r, WRAP_SGD);
        _refusedNotTheTwin(
            "deployPolicy()", WRAP_SGD, "deployPolicy with the live delivery wrapper as NEW_WRAP of the reception model"
        );
        _deployAccepted(r, _receptionTwin(r));
    }

    /// A new wrapper over EURX, as the reception wrapper's redeploy builds it, given as the delivery wrapper's successor.
    function test_Arbitrum_Deploy_RefusesANewWrapperOverAnotherUnderlying() public {
        Leg memory l = _arbitrum();
        assertEq(PolicyWrapperOZ4(l.modelWrap).underlying(), SGDX_ARBITRUM, "precondition: the model wraps SGDX");
        address eur = _wrapperBy(l, S, EURX_ARBITRUM, "Policy Wrapper wEURX", "wEURX", 18, 4);
        _deployEnv(l, eur);
        _refusedNotTheTwin("deployPolicy()", eur, "deployPolicy with a new wrapper over EURX as NEW_WRAP");
        _deployAccepted(l, _newWrapper(l, 4));
    }

    function test_Arbitrum_Deploy_RefusesATwinOwnedByAnotherAccount() public {
        Leg memory l = _arbitrum();
        address w = _twinOwnedByAnotherAccount(l);
        _deployEnv(l, w);
        _refusedNotOwnedBySigner("deployPolicy()", w, "deployPolicy with a twin owned by another account than SIGNER");
        _deployAccepted(l, _newWrapper(l, 4));
    }

    function test_Arbitrum_Deploy_RefusesEachGetterDifferingInTurn() public {
        Leg memory l = _arbitrum();
        _eachGetterInTurn(l, "deployPolicy()", EURX_ARBITRUM);
        _deployAccepted(l, _newWrapper(l, 4));
    }

    // ── Arbitrum Sepolia, configurePolicy ────────────────────────────────────────────────────────────

    /// At the pinned block the live reception wrapper holds the model's first three policies, so the list rule would
    /// refuse it. On the fork only, S appends the sanctions policy to it: its list is then the model's first four,
    /// the state in which only the twin rule can refuse it.
    function test_Arbitrum_Configure_RefusesTheLiveReceptionWrapperAsNewWrap() public {
        Leg memory l = _arbitrum();
        _liveReceptionWrapperFacts(l);
        address[4] memory fourth = [l.head[3], address(0), address(0), address(0)];
        _append(l, WRAP_EUR, fourth, 1);
        address p = _newPolicy(l);
        _configureEnv(l, WRAP_EUR, p);
        _refusedNotTheTwin("configurePolicy()", WRAP_EUR, "configurePolicy with the live reception wrapper as NEW_WRAP");
        assertEq(
            AtelierPolicyManager(l.manager).getPolicies(WRAP_EUR, TRANSFER).length,
            4,
            "the live reception wrapper's list is left as it was"
        );
        _configureAccepted(l, _newWrapper(l, 4), p);
    }

    /// The reverse: the reception wrapper as the model, its list the live delivery wrapper's five followed by its own
    /// vLEI policy (fork only, see _receptionModel), so that only the twin rule can refuse the live delivery wrapper.
    function test_Arbitrum_Configure_RefusesTheLiveDeliveryWrapperAgainstTheReceptionModel() public {
        Leg memory r = _receptionModel();
        AtelierPolicyManager m = AtelierPolicyManager(r.manager);
        address p = _newPolicy(r);
        _configureEnv(r, WRAP_SGD, p);
        _refusedNotTheTwin(
            "configurePolicy()", WRAP_SGD, "configurePolicy with the live delivery wrapper as NEW_WRAP of the reception model"
        );
        assertEq(m.getPolicies(WRAP_SGD, TRANSFER).length, 5, "the live delivery wrapper's list is left as it was");
        _configureAcceptedOnTheReceptionModel(r, _receptionTwin(r), p);
        assertEq(m.getPolicies(WRAP_SGD, TRANSFER).length, 5, "accepted control: the live delivery wrapper's list is unchanged");
    }

    function test_Arbitrum_Configure_RefusesANewWrapperOverAnotherUnderlying() public {
        Leg memory l = _arbitrum();
        assertEq(PolicyWrapperOZ4(l.modelWrap).underlying(), SGDX_ARBITRUM, "precondition: the model wraps SGDX");
        // Over EURX, as the reception wrapper's redeploy builds it, yet carrying the model's first four policies, so
        // that only the twin rule can refuse it.
        address eur = _wrapperBy(l, S, EURX_ARBITRUM, "Policy Wrapper wEURX", "wEURX", 18, 4);
        address p = _newPolicy(l);
        _configureEnv(l, eur, p);
        _refusedNotTheTwin("configurePolicy()", eur, "configurePolicy with a new wrapper over EURX as NEW_WRAP");
        _configureAccepted(l, _newWrapper(l, 4), p);
    }

    function test_Arbitrum_Configure_RefusesATwinOwnedByAnotherAccount() public {
        Leg memory l = _arbitrum();
        address w = _twinOwnedByAnotherAccount(l);
        address p = _newPolicy(l);
        _configureEnv(l, w, p);
        _refusedNotOwnedBySigner("configurePolicy()", w, "configurePolicy with a twin owned by another account than SIGNER");
        _configureAccepted(l, _newWrapper(l, 4), p);
    }

    function test_Arbitrum_Configure_RefusesEachGetterDifferingInTurn() public {
        Leg memory l = _arbitrum();
        _eachGetterInTurn(l, "configurePolicy()", EURX_ARBITRUM);
        _configureAccepted(l, _newWrapper(l, 4), _newPolicy(l));
    }

    // ── Ethereum Sepolia, deployPolicy and configurePolicy ───────────────────────────────────────────

    function test_Sepolia_Deploy_RefusesATwinOwnedByAnotherAccount() public {
        Leg memory l = _sepolia();
        address w = _twinOwnedByAnotherAccount(l);
        _deployEnv(l, w);
        _refusedNotOwnedBySigner("deployPolicy()", w, "deployPolicy with a twin owned by another account than SIGNER");
        _deployAccepted(l, _newWrapper(l, 4));
    }

    function test_Sepolia_Deploy_RefusesEachGetterDifferingInTurn() public {
        Leg memory l = _sepolia();
        _eachGetterInTurn(l, "deployPolicy()", makeAddr("another underlying"));
        _deployAccepted(l, _newWrapper(l, 4));
    }

    function test_Sepolia_Configure_RefusesATwinOwnedByAnotherAccount() public {
        Leg memory l = _sepolia();
        address w = _twinOwnedByAnotherAccount(l);
        address p = _newPolicy(l);
        _configureEnv(l, w, p);
        _refusedNotOwnedBySigner("configurePolicy()", w, "configurePolicy with a twin owned by another account than SIGNER");
        _configureAccepted(l, _newWrapper(l, 4), p);
    }

    function test_Sepolia_Configure_RefusesEachGetterDifferingInTurn() public {
        Leg memory l = _sepolia();
        _eachGetterInTurn(l, "configurePolicy()", makeAddr("another underlying"));
        _configureAccepted(l, _newWrapper(l, 4), _newPolicy(l));
    }

    // ═════════════════════════════════════════ R2b-9b: each new conduit names NEW_WRAP ═══════════════════════════════

    /// The model's one conduit, the return receiver, names the model through wrapper(): its successor must answer
    /// NEW_WRAP there.
    function test_Sepolia_Configure_RefusesAReceiverSuccessorThatDoesNotNameNewWrap() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        assertEq(
            IVleiConduitGetters(RETURN_RECEIVER).wrapper(),
            l.modelWrap,
            "precondition: the old return receiver names the model through wrapper()"
        );
        address[3] memory wrong;
        wrong[0] = _returnReceiverOver(SRC_ADAPTER_FX, l.modelWrap);
        wrong[1] = _newReturnReceiver(_newWrapper(l, 4));
        wrong[2] = makeAddr("code that answers no getter");
        vm.etch(wrong[2], hex"00");
        string[3] memory what = [
            "configurePolicy with a receiver successor whose wrapper() is the model",
            "configurePolicy with a receiver successor whose wrapper() is another new wrapper",
            "configurePolicy with a successor that has code and answers no wrapper()"
        ];
        for (uint256 i; i < 3; ++i) {
            _env("CONDUITS", _pair(RETURN_RECEIVER, wrong[i]));
            _refused("configurePolicy()", _words(vm.toString(wrong[i])), what[i]);
        }
        _configureAccepted(l, w, p);
        for (uint256 i; i < 3; ++i) {
            assertFalse(VleiAttestationPolicy(p).isConduit(w, wrong[i]), "accepted control: no refused successor is a conduit");
        }
    }

    /// On the fork only, the old policy's owner declares the old adapter a conduit of the model: an adapter names its
    /// wrapper through policyWrapper().
    function test_Sepolia_Configure_RefusesAnAdapterSuccessorThatDoesNotNameNewWrap() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        _declareModelConduit(l, SRC_ADAPTER_FX);
        assertEq(
            IVleiConduitGetters(SRC_ADAPTER_FX).policyWrapper(),
            l.modelWrap,
            "precondition: the old adapter names the model through policyWrapper()"
        );
        address adapter = _newAdapter(w);
        address rr = _newReturnReceiver(w);
        vm.prank(S);
        address overModel = address(new ComplianceOFTAdapter(l.modelWrap, ENDPOINT_SEPOLIA, S));

        _env("CONDUITS", string.concat(_pair(RETURN_RECEIVER, rr), ",", _pair(SRC_ADAPTER_FX, overModel)));
        _refused(
            "configurePolicy()",
            _words(vm.toString(overModel)),
            "configurePolicy with an adapter successor whose policyWrapper() is the model"
        );
        // The two successors swapped: each names NEW_WRAP, but not through the getter of the old address it replaces.
        _env("CONDUITS", string.concat(_pair(RETURN_RECEIVER, adapter), ",", _pair(SRC_ADAPTER_FX, rr)));
        _refused(
            "configurePolicy()", _words(vm.toString(adapter), vm.toString(rr)), "configurePolicy with the two successors swapped"
        );

        // Accepted control: each old conduit mapped to its own successor.
        _env("CONDUITS", string.concat(_pair(RETURN_RECEIVER, rr), ",", _pair(SRC_ADAPTER_FX, adapter)));
        _mustSucceed(_call("configurePolicy()"), "accepted control: configurePolicy() with both conduits mapped");
        VleiAttestationPolicy pol = VleiAttestationPolicy(p);
        assertTrue(pol.isConduit(w, rr), "accepted control: the new return receiver is a conduit of the new wrapper");
        assertTrue(pol.isConduit(w, adapter), "accepted control: the new adapter is a conduit of the new wrapper");
        assertFalse(pol.isConduit(w, overModel), "accepted control: the refused successor is not a conduit");
        _listsComplete(l, w, p);
    }

    /// On the fork only, the old policy's owner declares the beneficiary gate a conduit of the model: the gate has
    /// code and answers none of the three getters, so nothing ties a successor to it.
    function test_Sepolia_Configure_RefusesAnOldConduitThatNamesTheModelThroughNoGetter() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        assertGt(BENEFICIARY_GATE.code.length, 0, "precondition: the beneficiary gate has code");
        assertFalse(
            _namesThroughAGetter(BENEFICIARY_GATE, l.modelWrap),
            "precondition: the gate names the model through none of the three getters"
        );
        _declareModelConduit(l, BENEFICIARY_GATE);
        // Its pair maps it to a contract that names NEW_WRAP (through wrapperSgd()): only the old side can refuse.
        address next = _composerStandIn(w);
        _env("CONDUITS", string.concat(_pair(RETURN_RECEIVER, _newReturnReceiver(w)), ",", _pair(BENEFICIARY_GATE, next)));
        _refused(
            "configurePolicy()",
            _words(vm.toString(BENEFICIARY_GATE)),
            "configurePolicy with an old conduit that names the model through no getter"
        );
        _configureAccepted(l, w, p);
        assertFalse(VleiAttestationPolicy(p).isConduit(w, next), "accepted control: the refused pair's successor is not a conduit");
    }

    /// On the fork only, the old policy's owner declares the old composer a conduit of the model (it is none at the
    /// pinned block): a composer names its delivery wrapper through wrapperSgd().
    function test_Arbitrum_Configure_RefusesAComposerSuccessorThatDoesNotNameNewWrap() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        _declareModelConduit(l, COMPOSER_ARBITRUM_FX);
        assertEq(
            IVleiConduitGetters(COMPOSER_ARBITRUM_FX).wrapperSgd(),
            l.modelWrap,
            "precondition: the old composer names the model through wrapperSgd()"
        );
        address[2] memory wrong = [_composerStandIn(l.modelWrap), _composerStandIn(WRAP_EUR)];
        string[2] memory what = [
            "configurePolicy with a composer successor whose wrapperSgd() is the model",
            "configurePolicy with a composer successor whose wrapperSgd() is the live reception wrapper"
        ];
        for (uint256 i; i < 2; ++i) {
            _env("CONDUITS", _pair(COMPOSER_ARBITRUM_FX, wrong[i]));
            _refused("configurePolicy()", _words(vm.toString(wrong[i])), what[i]);
        }

        // Accepted control: the successor whose wrapperSgd() is NEW_WRAP.
        address next = _composerStandIn(w);
        _env("CONDUITS", _pair(COMPOSER_ARBITRUM_FX, next));
        _mustSucceed(_call("configurePolicy()"), "accepted control: configurePolicy() with the composer mapped");
        assertTrue(VleiAttestationPolicy(p).isConduit(w, next), "accepted control: the new composer is a conduit of the new wrapper");
        assertFalse(VleiAttestationPolicy(p).isConduit(w, wrong[0]), "accepted control: a refused successor is not a conduit");
        _listsComplete(l, w, p);
    }

    /// One old conduit named in two pairs: both successors name NEW_WRAP through wrapper(), so only the repetition of
    /// the old address can refuse them.
    function test_Sepolia_Configure_RefusesAnOldConduitMappedToTwoSuccessors() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        address first = _newReturnReceiver(w);
        address second = _returnReceiverOver(_newAdapter(w), w);
        assertTrue(first != second, "fixture: two return receivers");
        assertEq(IVleiConduitGetters(second).wrapper(), w, "fixture: the second one names the new wrapper too");
        _env("CONDUITS", string.concat(_pair(RETURN_RECEIVER, first), ",", _pair(RETURN_RECEIVER, second)));
        _refused(
            "configurePolicy()",
            _words(vm.toString(RETURN_RECEIVER)),
            "configurePolicy with one old conduit mapped to two successors"
        );
        _configureAccepted(l, w, p);
        assertFalse(VleiAttestationPolicy(p).isConduit(w, second), "accepted control: one successor per old conduit");
    }

    // ═════════════════════════════════════════ R2b-9b: refusals the script held without a test ═══════════════════════

    /// S owns the model wrapper, and a wrapper is its own twin: only the comparison of the two addresses can refuse
    /// it. In configurePolicy the list rule would refuse the pinned model as NEW_WRAP too (its list ends with the old
    /// policy, which SIGNER does not own), so that half runs on the reception model of the fork (see _receptionModel),
    /// whose own vLEI policy S owns: with that wrapper as MODEL_WRAP and NEW_WRAP and that policy as MODEL_POLICY and
    /// NEW_POLICY every other rule passes, and the model's own configuration would be rewritten under the new root.
    function test_Arbitrum_DeployAndConfigure_RefuseNewWrapEqualToModelWrap() public {
        Leg memory l = _arbitrum();
        assertEq(PolicyWrapperOZ4(l.modelWrap).owner(), S, "precondition: S owns the model wrapper");
        string memory what = "deployPolicy with NEW_WRAP equal to MODEL_WRAP";
        _deployEnv(l, l.modelWrap);
        Run memory run = _refused("deployPolicy()", _words("MODEL_WRAP"), what);
        _names(run.reason, _words("NEW_WRAP"), what);
        _deployAccepted(l, _newWrapper(l, 4));

        Leg memory r = _receptionModel();
        what = "configurePolicy with NEW_WRAP equal to MODEL_WRAP and NEW_POLICY equal to MODEL_POLICY";
        _configureEnv(r, r.modelWrap, r.modelPolicy);
        run = _refused("configurePolicy()", _words("MODEL_WRAP"), what);
        _names(run.reason, _words("NEW_WRAP"), what);
        assertEq(
            VleiAttestationPolicy(r.modelPolicy).configOf(r.modelWrap).rootAid, OLD_ROOT, "the model's configuration keeps its root"
        );
        _configureAcceptedOnTheReceptionModel(r, _receptionTwin(r), _newPolicy(r));
    }

    /// A vLEI policy's manager is immutable, and the manager's addPolicy calls the policy's onInstall, which only its
    /// own manager may call: no policy of this tree can sit in another manager's list. To reach the refusal the test
    /// makes the model policy answer another manager for this one getter (vm.mockCall), then clears it.
    function test_Arbitrum_DeployAndConfigure_RefuseAModelPolicyThatAnswersAnotherManager() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        address other = address(new AtelierPolicyManager(S, false));
        vm.mockCall(l.modelPolicy, abi.encodeWithSignature("policyManager()"), abi.encode(other));
        assertEq(VleiAttestationPolicy(l.modelPolicy).policyManager(), other, "fixture: the model policy answers another manager");
        string memory what = "a model policy whose manager is not the model wrapper's";
        _deployEnv(l, w);
        Run memory r = _refused("deployPolicy()", _words("MODEL_POLICY"), what);
        _names(r.reason, _words("manager"), what);
        _configureEnv(l, w, p);
        r = _refused("configurePolicy()", _words("MODEL_POLICY"), what);
        _names(r.reason, _words("manager"), what);
        vm.clearMockedCalls();
        _deployAccepted(l, w);
        _configureAccepted(l, w, p);
    }

    /// SIGNER created and owns the new policy, so that only its manager can refuse it.
    function test_Arbitrum_Configure_RefusesANewPolicyBuiltOnAnotherManager() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 4);
        address other = address(new AtelierPolicyManager(S, false));
        vm.prank(S);
        address foreign = address(new VleiAttestationPolicy(other, S));
        assertEq(VleiAttestationPolicy(foreign).owner(), S, "precondition: SIGNER owns the new policy");
        string memory what = "configurePolicy with a new policy built on another manager";
        _configureEnv(l, w, foreign);
        Run memory r = _refused("configurePolicy()", _words("NEW_POLICY"), what);
        _names(r.reason, _words("manager"), what);
        _configureAccepted(l, w, _newPolicy(l));
    }

    function test_Arbitrum_Configure_RefusesAVerifierNamedTwice() public {
        Leg memory l = _arbitrum();
        (address w, address p) = _readyToConfigure(l);
        string memory what = "configurePolicy with one verifier named twice in VERIFIERS";
        _env("VERIFIERS", string.concat(vm.toString(VERIFIER), ",", vm.toString(VERIFIER)));
        Run memory r = _refused("configurePolicy()", _words("VERIFIERS"), what);
        _names(r.reason, _words(vm.toString(VERIFIER)), what);
        _configureAccepted(l, w, p);
    }

    /// The old return receiver is a conduit of the model and has code: only the mapping onto itself is wrong. The
    /// getter rule refuses the same pair too (the old receiver does not name NEW_WRAP), naming the same address: the
    /// reason must say what is wrong, "itself".
    function test_Sepolia_Configure_RefusesAConduitMappedToItself() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        assertGt(RETURN_RECEIVER.code.length, 0, "precondition: the old return receiver has code");
        string memory what = "configurePolicy with a conduit mapped to itself";
        _env("CONDUITS", _pair(RETURN_RECEIVER, RETURN_RECEIVER));
        Run memory r = _refused("configurePolicy()", _words(vm.toString(RETURN_RECEIVER)), what);
        _names(r.reason, _words("itself"), what);
        _configureAccepted(l, w, p);
        assertFalse(VleiAttestationPolicy(p).isConduit(w, RETURN_RECEIVER), "accepted control: the old receiver is not carried over");
    }

    /// The getter rule refuses an address without code too (it answers no getter), naming the same address: the
    /// reason must say what is wrong, "no code", so that a step run before its conduit exists reads its cause.
    function test_Sepolia_Configure_RefusesANewConduitWithoutCode() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        // The address the new return receiver would have: S's next creation, not made.
        address predicted = vm.computeCreateAddress(S, vm.getNonce(S));
        assertEq(predicted.code.length, 0, "precondition: no code at S's next CREATE address");
        string memory what = "configurePolicy with a new conduit that has no code";
        _env("CONDUITS", _pair(RETURN_RECEIVER, predicted));
        Run memory r = _refused("configurePolicy()", _words(vm.toString(predicted)), what);
        _names(r.reason, _words("no code"), what);
        _configureAccepted(l, w, p);
        assertFalse(VleiAttestationPolicy(p).isConduit(w, predicted), "accepted control: the address without code is not a conduit");
    }

    function test_Sepolia_Configure_RefusesTheSamePairTwice() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        address rr = _newReturnReceiver(w);
        _env("CONDUITS", string.concat(_pair(RETURN_RECEIVER, rr), ",", _pair(RETURN_RECEIVER, rr)));
        _refused(
            "configurePolicy()", _words(vm.toString(RETURN_RECEIVER), vm.toString(rr)), "configurePolicy with the same pair twice"
        );
        _configureAccepted(l, w, p);
    }

    /// Two old conduits mapped to one successor. The same pair twice (above) is refused for its old address first; here
    /// the old addresses differ. On the fork only, the old policy's owner declares the old adapter a conduit of the
    /// model beside the return receiver, and the successor is a stand-in that answers NEW_WRAP through both
    /// policyWrapper() and wrapper(): every other rule passes, so that only the repetition of the new address can
    /// refuse the second pair.
    function test_Sepolia_Configure_RefusesTwoOldConduitsMappedToOneSuccessor() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        _declareModelConduit(l, SRC_ADAPTER_FX);
        assertEq(
            IVleiConduitGetters(SRC_ADAPTER_FX).policyWrapper(), l.modelWrap, "precondition: the old adapter names the model"
        );
        assertEq(IVleiConduitGetters(RETURN_RECEIVER).wrapper(), l.modelWrap, "precondition: the old receiver names the model");
        vm.prank(S);
        address both = address(new AdapterAndReceiverStandIn(w));
        assertEq(IVleiConduitGetters(both).policyWrapper(), w, "fixture: the successor names NEW_WRAP through policyWrapper()");
        assertEq(IVleiConduitGetters(both).wrapper(), w, "fixture: the successor names NEW_WRAP through wrapper()");
        _env("CONDUITS", string.concat(_pair(RETURN_RECEIVER, both), ",", _pair(SRC_ADAPTER_FX, both)));
        _refused("configurePolicy()", _words(vm.toString(both)), "configurePolicy with two old conduits mapped to one successor");

        // Accepted control: each old conduit mapped to its own successor.
        address rr = _newReturnReceiver(w);
        address adapter = _newAdapter(w);
        _env("CONDUITS", string.concat(_pair(RETURN_RECEIVER, rr), ",", _pair(SRC_ADAPTER_FX, adapter)));
        _mustSucceed(_call("configurePolicy()"), "accepted control: configurePolicy() with one successor per old conduit");
        VleiAttestationPolicy pol = VleiAttestationPolicy(p);
        assertTrue(pol.isConduit(w, rr), "accepted control: the new return receiver is a conduit of the new wrapper");
        assertTrue(pol.isConduit(w, adapter), "accepted control: the new adapter is a conduit of the new wrapper");
        assertFalse(pol.isConduit(w, both), "accepted control: the refused successor is not a conduit");
        _listsComplete(l, w, p);
    }

    /// SIGNER owns NEW_WRAP and, for configurePolicy, NEW_POLICY, but not the manager: the twin rule and the policy's
    /// owner accept it, so that only the manager's owner can refuse it, and the reason must name the manager. (A SIGNER
    /// that owns nothing, as in the RefusesAWrongSigner tests, is refused for the wrapper's owner as well.)
    function test_Arbitrum_DeployAndConfigure_RefuseASignerThatOwnsTheTwinButNotTheManager() public {
        Leg memory l = _arbitrum();
        address x = makeAddr("owner of the twin, not of the manager");
        // Round 2: the accepted control needs NEW_POLICY to be a CREATE of its SIGNER, x. It is x's first CREATE (nonce
        // 0), made before the twin: a CREATE at nonce 0 counts as one.
        vm.prank(x);
        address p = address(new VleiAttestationPolicy(l.manager, x));
        assertEq(p, vm.computeCreateAddress(x, 0), "fixture: NEW_POLICY is x's CREATE at nonce 0");
        address w = _twinOwnedBy(l, x);
        assertEq(AtelierPolicyManager(l.manager).owner(), S, "precondition: S owns the manager, not the signer");
        assertEq(vm.load(l.manager, MANAGER_OWNER_SLOT), bytes32(uint256(uint160(S))), "precondition: the manager's owner slot");

        string memory what = "deployPolicy with a SIGNER that owns NEW_WRAP but not the manager";
        _deployEnv(l, w);
        _env("SIGNER", vm.toString(x));
        Run memory r = _refused("deployPolicy()", _words("manager"), what);
        _names(r.reason, _words("SIGNER", vm.toString(x)), what);
        what = "configurePolicy with a SIGNER that owns NEW_WRAP and NEW_POLICY but not the manager";
        _configureEnv(l, w, p);
        _env("SIGNER", vm.toString(x));
        r = _refused("configurePolicy()", _words("manager"), what);
        _names(r.reason, _words("SIGNER", vm.toString(x)), what);

        // Accepted control: on the fork only, the same signer owns the manager too; the same environments are accepted.
        vm.store(l.manager, MANAGER_OWNER_SLOT, bytes32(uint256(uint160(x))));
        assertEq(AtelierPolicyManager(l.manager).owner(), x, "fixture: the signer owns the manager");
        _deployEnv(l, w);
        _env("SIGNER", vm.toString(x));
        address predicted = vm.computeCreateAddress(x, vm.getNonce(x));
        r = _call("deployPolicy()");
        _mustSucceed(r, "accepted control: deployPolicy() signed by the owner of the twin and of the manager");
        assertEq(_creates(r.diff), 1, "accepted control: deployPolicy creates one contract");
        assertEq(VleiAttestationPolicy(predicted).owner(), x, "accepted control: the new policy is owned by the signer");
        _configureEnv(l, w, p);
        _env("SIGNER", vm.toString(x));
        _mustSucceed(_call("configurePolicy()"), "accepted control: configurePolicy() signed by the owner of all three");
        assertEq(VleiAttestationPolicy(p).configOf(w).rootAid, NEW_ROOT, "accepted control: the new root");
        assertTrue(VleiAttestationPolicy(p).isVerifier(VERIFIER), "accepted control: the model's verifier");
        _listsComplete(l, w, p);
    }

    /// NEW_POLICY already last in NEW_WRAP's lists, as a stopped run leaves it, but with `from` and `to` swapped in
    /// its parameter names: on both selectors, then on transferFrom only.
    function test_Arbitrum_Configure_RefusesANewPolicyAlreadyLastWithOtherParameterNames() public {
        Leg memory l = _arbitrum();
        bytes32[] memory other = new bytes32[](3);
        (other[0], other[1], other[2]) = (NAME_TO, NAME_FROM, NAME_AMOUNT);

        (address w, address p) = _readyToConfigure(l);
        _appendLast(l, w, p, other, other);
        _refused(
            "configurePolicy()", _words("parameter"), "configurePolicy with NEW_POLICY last under other parameter names on both selectors"
        );

        (w, p) = _readyToConfigure(l);
        _appendLast(l, w, p, _legNames(), other);
        _refused(
            "configurePolicy()", _words("parameter"), "configurePolicy with NEW_POLICY last under other parameter names on transferFrom"
        );

        // Accepted control: last on both selectors with the model's names; only the verifier and the configuration
        // are sent.
        (w, p) = _readyToConfigure(l);
        _appendLast(l, w, p, _legNames(), _legNames());
        Run memory r = _call("configurePolicy()");
        _mustSucceed(r, "accepted control: configurePolicy() with NEW_POLICY already last under the model's names");
        assertEq(r.txs, 2, "accepted control: setVerifier and setConfig, no append");
        _listsComplete(l, w, p);
    }

    // ═════════════════════════════════════════ R2b-9c: NEW_POLICY carries the model's code ═══════════════════════════

    // ── accepted controls: the policy deployPolicy() creates ─────────────────────────────────────────

    function test_Arbitrum_DeployThenConfigure_AcceptsThePolicyDeployPolicyCreated() public {
        _deployThenConfigure(_arbitrum());
    }

    function test_Sepolia_DeployThenConfigure_AcceptsThePolicyDeployPolicyCreated() public {
        _deployThenConfigure(_sepolia());
    }

    // ── refused: a NEW_POLICY whose code is not the model's ──────────────────────────────────────────

    function test_Arbitrum_Configure_RefusesALookAlikeThatAnswersOwnerAndManager() public {
        _refusesALookAlike(_arbitrum());
    }

    function test_Sepolia_Configure_RefusesALookAlikeThatAnswersOwnerAndManager() public {
        _refusesALookAlike(_sepolia());
    }

    /// Created by S, so that P1 passes and only the code rule can refuse it.
    function test_Arbitrum_Configure_RefusesTheGenuinePolicyWithOneFunctionMore() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 4);
        vm.prank(S);
        address p = address(new VleiPolicyWithOneFunctionMore(l.manager, S));
        _answersAsTheGenuinePolicy(l, p);
        assertTrue(p.code.length > l.modelPolicy.code.length, "precondition: its code is longer than the model's");
        _refusedAsNewPolicy(l, w, p, "configurePolicy with the genuine policy plus one function as NEW_POLICY");
        _configureAccepted(l, w, _newPolicy(l));
    }

    /// The proxy's implementation is a genuine policy on the model's manager: given itself as NEW_POLICY, it is
    /// accepted (the control); behind the proxy it is not. S creates the proxy, administered by another account, so
    /// that P1 passes and only the code rule can refuse it.
    function test_Sepolia_Configure_RefusesAProxyOverTheGenuinePolicy() public {
        Leg memory l = _sepolia();
        address w = _newWrapper(l, 4);
        address implementation = _newPolicy(l);
        address admin = makeAddr("the proxy's administrator");
        vm.prank(S);
        address proxy = address(new VleiPolicyProxy(implementation, S, admin));
        _answersAsTheGenuinePolicy(l, proxy);

        string memory what = "configurePolicy with a proxy over the genuine policy as NEW_POLICY";
        _configureEnv(l, w, proxy);
        Run memory r = _call("configurePolicy()");
        assertFalse(r.ok, string.concat(what, ": accepted, expected a refusal"));
        _names(r.reason, _words("NEW_POLICY"), what);
        _nothingWritten(_withoutStaticDelegationTo(r.diff, implementation, what), what);
        _listsLeftAsTheModelsFirstFour(l, w, what);

        _configureAccepted(l, w, implementation);
    }

    /// Version 1 of the Sepolia policy (generation.vlei.replaces), a real contract on the model's manager and a CREATE
    /// of S, so P1 passes for it. On the fork only, its owner hands it to S: it then answers owner() S and
    /// policyManager() the manager, and only the code rule can refuse it.
    function test_Sepolia_Configure_RefusesVersionOneOfThePolicyHandedToS() public {
        Leg memory l = _sepolia();
        address w = _newWrapper(l, 4);
        // `cast compute-address --nonce 271 0x0012b89181499aA91ddc868828bf6025977A08f0` (S's nonce is 331 at the pin).
        assertEq(vm.computeCreateAddress(S, 271), VLEI_V1_SRC, "precondition: version 1 is S's CREATE at nonce 271");
        VleiAttestationPolicy v1 = VleiAttestationPolicy(VLEI_V1_SRC);
        assertEq(v1.owner(), VLEI_POLICIES_OWNER, "precondition: version 1 belongs to the old policies' owner");
        vm.prank(VLEI_POLICIES_OWNER);
        v1.transferOwnership(S);
        _answersAsTheGenuinePolicy(l, VLEI_V1_SRC);
        _refusedAsNewPolicy(l, w, VLEI_V1_SRC, "configurePolicy with version 1 of the policy as NEW_POLICY");
        _configureAccepted(l, w, _newPolicy(l));
    }

    /// The genuine code, byte for byte but for the EIP-712 name hash (keccak256 of "VleiAttestationPolicy") replaced:
    /// the same length, every answer configurePolicy reads the genuine policy's, yet it checks attestations signed for
    /// another domain.
    function test_Sepolia_Configure_RefusesTheGenuineCodeWithAnotherSigningDomain() public {
        Leg memory l = _sepolia();
        address w = _newWrapper(l, 4);
        address genuine = _newPolicy(l);
        bytes memory code = genuine.code;
        uint256 replaced = _replaceWord(code, keccak256("VleiAttestationPolicy"), keccak256("AnotherPolicy"));
        assertGt(replaced, 0, "fixture: the genuine code holds the EIP-712 name hash");
        // On the fork only, the code of a policy S created is replaced: P1 passes, only the code rule can refuse it.
        address p = _newPolicy(l);
        vm.etch(p, code);
        _answersAsTheGenuinePolicy(l, p);
        assertEq(p.code.length, genuine.code.length, "precondition: the same length as the genuine code");
        assertEq(
            VleiAttestationPolicy(genuine).domainSeparator(),
            _eip712Domain("VleiAttestationPolicy", genuine),
            "precondition: the genuine policy signs under the domain named VleiAttestationPolicy"
        );
        assertEq(
            VleiAttestationPolicy(p).domainSeparator(),
            _eip712Domain("AnotherPolicy", p),
            "precondition: the tampered code signs under another domain"
        );
        _refusedAsNewPolicy(l, w, p, "configurePolicy with the genuine code under another signing domain as NEW_POLICY");
        _configureAccepted(l, w, genuine);
    }

    /// The genuine code followed by the two bytes 0xffff: its trace announces 65535 bytes of metadata, more than the
    /// code holds. The two bytes are never reached, so every answer is the genuine policy's.
    function test_Arbitrum_Configure_RefusesACodeWhoseMetadataLengthExceedsIt() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 4);
        address genuine = _newPolicy(l);
        bytes memory code = bytes.concat(genuine.code, hex"ffff");
        assertGt(0xffff, code.length, "precondition: the announced metadata is longer than the code");
        // On the fork only, the code of a policy S created is replaced: P1 passes, only the code rule can refuse it.
        address p = _newPolicy(l);
        vm.etch(p, code);
        _answersAsTheGenuinePolicy(l, p);
        _refusedAsNewPolicy(l, w, p, "configurePolicy with a code whose metadata length exceeds it as NEW_POLICY");
        _configureAccepted(l, w, genuine);
    }

    /// The smallest code there is, one byte (STOP): it answers no getter, and its refusal still names NEW_POLICY. On
    /// the fork only, it replaces the code of a policy S created, so that P1 passes.
    function test_Arbitrum_Configure_RefusesANewPolicyWithOneByteOfCode() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 4);
        address p = _newPolicy(l);
        vm.etch(p, hex"00");
        assertEq(p.code.length, 1, "fixture: one byte of code");
        _refusedAsNewPolicy(l, w, p, "configurePolicy with one byte of code as NEW_POLICY");
        _configureAccepted(l, w, _newPolicy(l));
    }

    // ── refused: NEW_POLICY equal to MODEL_POLICY, by its own rule ───────────────────────────────────

    /// At the pinned block the owner check refuses it too (the old policy belongs to another account): the reason
    /// must be the equality rule's, naming both variables.
    function test_Arbitrum_Configure_RefusesNewPolicyEqualToModelPolicy() public {
        Leg memory l = _arbitrum();
        address w = _newWrapper(l, 4);
        assertEq(
            VleiAttestationPolicy(l.modelPolicy).owner(), VLEI_POLICIES_OWNER, "precondition: S does not own the model"
        );
        string memory what = "configurePolicy with NEW_POLICY equal to MODEL_POLICY";
        _configureEnv(l, w, l.modelPolicy);
        Run memory r = _refused("configurePolicy()", _words("NEW_POLICY"), what);
        _names(r.reason, _words("MODEL_POLICY"), what);
        _configureAccepted(l, w, _newPolicy(l));
    }

    function test_Arbitrum_Configure_RefusesNewPolicyEqualToModelPolicy_OnceSOwnsIt() public {
        _refusesTheModelOnceSOwnsIt(_arbitrum());
    }

    function test_Sepolia_Configure_RefusesNewPolicyEqualToModelPolicy_OnceSOwnsIt() public {
        _refusesTheModelOnceSOwnsIt(_sepolia());
    }

    // ═════════════════════════════════════════ R2b-9c round 2: NEW_POLICY is a policy SIGNER created ════════════════

    // ── P1: (a) the genuine code, created by another account, seeded, handed to S ───────────────────

    function test_Arbitrum_Configure_RefusesAGenuinePolicyAnotherAccountCreatedSeededAndHandedToS() public {
        _refusesASeededPolicyHandedToS(_arbitrum());
    }

    function test_Sepolia_Configure_RefusesAGenuinePolicyAnotherAccountCreatedSeededAndHandedToS() public {
        _refusesASeededPolicyHandedToS(_sepolia());
    }

    // ── P1: (b) the model's code at an address S did not create ──────────────────────────────────────

    function test_Arbitrum_Configure_RefusesTheModelsCodeAtAnAddressSDidNotCreate() public {
        _refusesTheModelsCodeAtAnAddressSDidNotCreate(_arbitrum());
    }

    function test_Sepolia_Configure_RefusesTheModelsCodeAtAnAddressSDidNotCreate() public {
        _refusesTheModelsCodeAtAnAddressSDidNotCreate(_sepolia());
    }

    // ── P2: (c) a NEW_POLICY that answers no owner() ─────────────────────────────────────────────────

    /// A CREATE of S that answers policyManager() with the model's manager and has no owner(): P1 passes, and only the
    /// owner() read can refuse it. The reason names NEW_POLICY and the owner.
    function test_Arbitrum_Configure_RefusesANewPolicyThatAnswersNoOwner() public {
        Leg memory l = _arbitrum();
        (address w, address genuine) = _readyToConfigure(l);
        address expected = vm.computeCreateAddress(S, vm.getNonce(S));
        vm.prank(S);
        address p = address(new PolicyManagerOnlyStandIn(l.manager));
        assertEq(p, expected, "fixture: a CREATE of S");
        assertEq(VleiAttestationPolicy(p).policyManager(), l.manager, "precondition: it answers the model's manager");
        (bool answered,) = p.staticcall(abi.encodeWithSignature("owner()"));
        assertFalse(answered, "precondition: it answers no owner()");
        string memory what = "configurePolicy with a NEW_POLICY that answers no owner()";
        _configureEnv(l, w, p);
        Run memory r = _refused("configurePolicy()", _words("NEW_POLICY"), what);
        _names(r.reason, _words("owner"), what);
        _listsLeftAsTheModelsFirstFour(l, w, what);
        _configureAccepted(l, w, genuine);
    }

    // ═════════════════════════════════════════ R2b-9d: the carried findings ═══════════════════════════════════════════

    // ── P1 before any call into NEW_POLICY (held today, pinned here) ────────────────────────────────

    function test_Arbitrum_Configure_P1RefusesATripwireSDidNotCreateBeforeAnyCallIntoIt() public {
        _p1BeforeAnyCallIntoNewPolicy(_arbitrum(), true);
    }

    function test_Sepolia_Configure_P1RefusesATripwireSDidNotCreateBeforeAnyCallIntoIt() public {
        _p1BeforeAnyCallIntoNewPolicy(_sepolia(), true);
    }

    function test_Arbitrum_Configure_P1RefusesTheGenuinePolicyAnotherAccountMadeForSBeforeAnyCallIntoIt() public {
        _p1BeforeAnyCallIntoNewPolicy(_arbitrum(), false);
    }

    function test_Sepolia_Configure_P1RefusesTheGenuinePolicyAnotherAccountMadeForSBeforeAnyCallIntoIt() public {
        _p1BeforeAnyCallIntoNewPolicy(_sepolia(), false);
    }

    // ── SIGNER holds no code: no EIP-7702 delegation, no contract ───────────────────────────────────

    function test_Arbitrum_DeployAndConfigure_RefuseASignerHoldingCode() public {
        _refusesASignerHoldingCode(_arbitrum());
    }

    function test_Sepolia_DeployAndConfigure_RefuseASignerHoldingCode() public {
        _refusesASignerHoldingCode(_sepolia());
    }

    // ── the policyManager() reads of MODEL_WRAP, NEW_WRAP and MODEL_POLICY tolerate no answer ──────────

    function test_Arbitrum_DeployAndConfigure_RefuseAModelWrapThatAnswersNoManager() public {
        _refusesAWrapThatAnswersNoManager(_arbitrum(), "MODEL_WRAP");
    }

    function test_Sepolia_DeployAndConfigure_RefuseAModelWrapThatAnswersNoManager() public {
        _refusesAWrapThatAnswersNoManager(_sepolia(), "MODEL_WRAP");
    }

    function test_Arbitrum_DeployAndConfigure_RefuseANewWrapThatAnswersNoManager() public {
        _refusesAWrapThatAnswersNoManager(_arbitrum(), "NEW_WRAP");
    }

    function test_Sepolia_DeployAndConfigure_RefuseANewWrapThatAnswersNoManager() public {
        _refusesAWrapThatAnswersNoManager(_sepolia(), "NEW_WRAP");
    }

    function test_Arbitrum_DeployAndConfigure_RefuseAModelPolicyThatAnswersNoManager() public {
        _refusesAModelPolicyThatAnswersNoManager(_arbitrum());
    }

    function test_Sepolia_DeployAndConfigure_RefuseAModelPolicyThatAnswersNoManager() public {
        _refusesAModelPolicyThatAnswersNoManager(_sepolia());
    }

    // ── R2b-5c item 1: each part of VERIFIERS and CONDUITS is checked in plain Solidity, 0x and 40 hex digits ──────
    // forge prints the argument of vm.parseAddress and vm.split in the trace of a failed run (measured on forge 1.8.5:
    // a marker in VERIFIERS printed 5 times, in a CONDUITS pair 7 times at -vvvv). Each part is checked in plain
    // Solidity before any cheatcode sees it; what forge prints is witnessed by
    // test-layerzero/script-values.forge.test.mjs. vm.parseAddress accepts 40 hex digits without 0x (measured): the
    // check in plain Solidity does not.

    /// The model's verifier written without 0x is refused before any write, naming VERIFIERS; written with 0x it is
    /// accepted (accepted control).
    function test_Sepolia_Configure_RefusesAVerifiersEntryWithout0x_NamingVerifiers() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        assertTrue(
            VleiAttestationPolicy(l.modelPolicy).isVerifier(VERIFIER), "precondition: the model holds the verifier"
        );
        _env("VERIFIERS", _digits(VERIFIER));
        string memory what = "configurePolicy with the model's verifier written without 0x";
        _refused("configurePolicy()", _words("VERIFIERS"), what);
        _configureAccepted(l, w, p);
    }

    /// The return receiver's pair with either address written without 0x is refused before any write, naming
    /// CONDUITS; written with 0x it is accepted (accepted control).
    function test_Sepolia_Configure_RefusesAConduitsPartWithout0x_NamingConduits() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        address rr = _newReturnReceiver(w);
        string memory what = "configurePolicy with the old address of a CONDUITS pair written without 0x";
        _env("CONDUITS", string.concat(_digits(RETURN_RECEIVER), ":", vm.toString(rr)));
        _refused("configurePolicy()", _words("CONDUITS"), what);
        what = "configurePolicy with the new address of a CONDUITS pair written without 0x";
        _env("CONDUITS", string.concat(vm.toString(RETURN_RECEIVER), ":", _digits(rr)));
        _refused("configurePolicy()", _words("CONDUITS"), what);
        _configureAccepted(l, w, p);
    }

    /// R2b-5d item 3: a single address is parsed in plain Solidity, as the parts of VERIFIERS and CONDUITS are, so 40 hex
    /// digits without 0x are refused (vm.envAddress accepted them, measured 2026-12-12). SIGNER, MODEL_WRAP,
    /// MODEL_POLICY and NEW_WRAP for deployPolicy(), then NEW_POLICY for configurePolicy(), each written without 0x in
    /// turn, are refused before any write, naming the variable; written with 0x, configurePolicy() is accepted.
    function test_Sepolia_DeployAndConfigure_RefuseASingleAddressWrittenWithout0x_NamingIt() public {
        Leg memory l = _sepolia();
        (address w, address p) = _readyToConfigure(l);
        string[4] memory names = ["SIGNER", "MODEL_WRAP", "MODEL_POLICY", "NEW_WRAP"];
        address[4] memory values = [S, l.modelWrap, l.modelPolicy, w];
        for (uint256 i; i < names.length; ++i) {
            _env(names[i], _digits(values[i]));
            _refused(
                "deployPolicy()", _words(names[i]), string.concat("deployPolicy with ", names[i], " written without 0x")
            );
            _env(names[i], vm.toString(values[i]));
        }
        _env("NEW_POLICY", _digits(p));
        _refused("configurePolicy()", _words("NEW_POLICY"), "configurePolicy with NEW_POLICY written without 0x");
        _env("NEW_POLICY", vm.toString(p));
        _configureAccepted(l, w, p);
    }

    /// The 40 hex digits of `a`, in lower case, without 0x.
    function _digits(address a) internal pure returns (string memory) {
        return vm.replace(vm.toLowercase(vm.toString(a)), "0x", "");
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

    // ── R2b-9b: shared bodies ────────────────────────────────────────────────────────────────────────

    /// What the pinned block holds for the live reception wrapper: all that the script compared before R2b-9b.
    function _liveReceptionWrapperFacts(Leg memory l) internal view {
        PolicyWrapperOZ4 live = PolicyWrapperOZ4(WRAP_EUR);
        assertEq(live.policyManager(), l.manager, "precondition: the live reception wrapper is on the model's manager");
        assertEq(live.owner(), S, "precondition: the live reception wrapper is owned by S");
        assertEq(live.underlying(), EURX_ARBITRUM, "precondition: the live reception wrapper wraps EURX");
        assertEq(PolicyWrapperOZ4(WRAP_SGD).underlying(), SGDX_ARBITRUM, "precondition: the delivery wrapper wraps SGDX");
        assertEq(PolicyWrapperOZ4(WRAP_SGD).owner(), S, "precondition: the delivery wrapper is owned by S");
        address[] memory three = new address[](3);
        (three[0], three[1], three[2]) = (REQUIRED_DST, BINDING_DST, VALIDATOR_DST);
        assertSameList(
            AtelierPolicyManager(l.manager).getPolicies(WRAP_EUR, TRANSFER),
            three,
            "precondition: the live reception wrapper holds the model's first three policies"
        );
    }

    /// On the fork only: the reception wrapper made a model a step could name. After its three policies S appends
    /// the delivery wrapper's sanctions and vLEI policies, then a vLEI policy of its own (owned by S, configured as
    /// the delivery side is, holding the verifier). Its list is then the live delivery wrapper's five followed by
    /// that policy: the state in which only the twin rule can refuse the live delivery wrapper as NEW_WRAP.
    function _receptionModel() internal returns (Leg memory r) {
        r = _arbitrum();
        _liveReceptionWrapperFacts(r);
        AtelierPolicyManager m = AtelierPolicyManager(r.manager);
        address own = address(new VleiAttestationPolicy(r.manager, S));
        address[4] memory tail = [ZK_POLICY_DST, VLEI_POLICY_DST, address(0), address(0)];
        _append(r, WRAP_EUR, tail, 2);
        bytes32[] memory names = _legNames();
        vm.startPrank(S);
        VleiAttestationPolicy(own).setVerifier(VERIFIER, true);
        VleiAttestationPolicy(own).setConfig(
            WRAP_EUR, SIDE_TO, MAX_AGE, ROLE_MASK_DESTINATION, OLD_ROOT, TERMS_HASH, ALLOCATION, DISPUTE_REF
        );
        m.addPolicy(WRAP_EUR, TRANSFER, own, names);
        m.addPolicy(WRAP_EUR, TRANSFER_FROM, own, names);
        vm.stopPrank();
        address[] memory expected = new address[](6);
        (expected[0], expected[1], expected[2]) = (REQUIRED_DST, BINDING_DST, VALIDATOR_DST);
        (expected[3], expected[4], expected[5]) = (ZK_POLICY_DST, VLEI_POLICY_DST, own);
        assertSameList(m.getPolicies(WRAP_EUR, TRANSFER), expected, "fixture: the reception model's list on transfer");
        assertSameList(m.getPolicies(WRAP_EUR, TRANSFER_FROM), expected, "fixture: the reception model's list on transferFrom");
        r.label = "Arbitrum Sepolia, the reception wrapper as the model";
        r.modelWrap = WRAP_EUR;
        r.modelPolicy = own;
    }

    /// The reception model's twin: created by S from that model's getters, carrying its first five policies.
    function _receptionTwin(Leg memory r) internal returns (address w) {
        w = _newWrapper(r, 4);
        address[4] memory fifth = [VLEI_POLICY_DST, address(0), address(0), address(0)];
        _append(r, w, fifth, 1);
        assertEq(PolicyWrapperOZ4(w).underlying(), EURX_ARBITRUM, "fixture: the reception model's twin wraps EURX");
        assertEq(PolicyWrapperOZ4(w).owner(), S, "fixture: the reception model's twin is owned by S");
    }

    /// The accepted control on the reception model: configurePolicy for its twin leaves `p` configured under the new
    /// root, last after that model's first five policies.
    function _configureAcceptedOnTheReceptionModel(Leg memory r, address twin, address p) internal {
        AtelierPolicyManager m = AtelierPolicyManager(r.manager);
        _configureEnv(r, twin, p);
        _mustSucceed(_call("configurePolicy()"), "accepted control: configurePolicy() for the reception model's twin");
        address[] memory expected = new address[](6);
        (expected[0], expected[1], expected[2]) = (REQUIRED_DST, BINDING_DST, VALIDATOR_DST);
        (expected[3], expected[4], expected[5]) = (ZK_POLICY_DST, VLEI_POLICY_DST, p);
        assertSameList(m.getPolicies(twin, TRANSFER), expected, "accepted control: the twin's list on transfer");
        assertSameList(m.getPolicies(twin, TRANSFER_FROM), expected, "accepted control: the twin's list on transferFrom");
        assertEq(VleiAttestationPolicy(p).configOf(twin).rootAid, NEW_ROOT, "accepted control: the new root");
        assertTrue(VleiAttestationPolicy(p).isVerifier(VERIFIER), "accepted control: the model's verifier");
    }

    /// The model's twin in every getter, created by another account than S (its owner), on the model's manager, with
    /// the model's first four policies.
    function _twinOwnedByAnotherAccount(Leg memory l) internal returns (address w) {
        w = _twinOwnedBy(l, makeAddr("another deployer"));
    }

    /// The same, `other` being the account that creates it and so owns it.
    function _twinOwnedBy(Leg memory l, address other) internal returns (address w) {
        PolicyWrapperOZ4 model = PolicyWrapperOZ4(l.modelWrap);
        assertTrue(other != S, "fixture: another account than S");
        w = _wrapperBy(l, other, model.underlying(), model.name(), model.symbol(), model.decimals(), 4);
        assertEq(PolicyWrapperOZ4(w).owner(), other, "fixture: the twin is owned by another account than S");
        assertEq(PolicyWrapperOZ4(w).policyManager(), l.manager, "fixture: the twin is on the model's manager");
    }

    /// Four wrappers created by S on the model's manager with the model's first four policies, each differing from
    /// the model in one getter: each is refused, the reason naming that getter.
    function _eachGetterInTurn(Leg memory l, string memory sig, address anotherUnderlying) internal {
        PolicyWrapperOZ4 m = PolicyWrapperOZ4(l.modelWrap);
        (address u, string memory n, string memory s, uint8 d) = (m.underlying(), m.name(), m.symbol(), m.decimals());
        assertEq(d, 18, "precondition: the model has 18 decimals");
        assertTrue(u != anotherUnderlying, "precondition: the other underlying is not the model's");
        _oneGetterOff(l, sig, _wrapperBy(l, S, anotherUnderlying, n, s, d, 4), "underlying");
        _oneGetterOff(l, sig, _wrapperBy(l, S, u, string.concat(n, " two"), s, d, 4), "name()");
        _oneGetterOff(l, sig, _wrapperBy(l, S, u, n, string.concat(s, "2"), d, 4), "symbol");
        _oneGetterOff(l, sig, _wrapperBy(l, S, u, n, s, 6, 4), "decimals");
    }

    function _oneGetterOff(Leg memory l, string memory sig, address w, string memory getter) internal {
        if (_isConfigure(sig)) _configureEnv(l, w, _newPolicy(l));
        else _deployEnv(l, w);
        string memory what = string.concat(sig, " with a NEW_WRAP whose ", getter, " differs from the model's");
        Run memory r = _refused(sig, _words(getter), what);
        _names(r.reason, _words("NEW_WRAP", vm.toString(w)), what);
    }

    /// A refusal that names a getter in which NEW_WRAP differs from the model, and NEW_WRAP (the variable or `w`).
    function _refusedNotTheTwin(string memory sig, address w, string memory what) internal {
        Run memory r = _refused(sig, _words("underlying", "name()", "symbol", "decimals"), what);
        _names(r.reason, _words("NEW_WRAP", vm.toString(w)), what);
    }

    /// A refusal that names the owner, and NEW_WRAP (the variable or `w`).
    function _refusedNotOwnedBySigner(string memory sig, address w, string memory what) internal {
        Run memory r = _refused(sig, _words("owner"), what);
        _names(r.reason, _words("NEW_WRAP", vm.toString(w)), what);
    }

    /// The accepted control beside a deployPolicy refusal: the step as the redeploy runs it, with `w` as NEW_WRAP,
    /// creates one policy owned by S on the model's manager.
    function _deployAccepted(Leg memory l, address w) internal {
        _deployEnv(l, w);
        address predicted = vm.computeCreateAddress(S, vm.getNonce(S));
        Run memory r = _call("deployPolicy()");
        _mustSucceed(r, string.concat(l.label, ", accepted control: deployPolicy()"));
        assertEq(_creates(r.diff), 1, string.concat(l.label, ", accepted control: deployPolicy creates one contract"));
        assertEq(
            VleiAttestationPolicy(predicted).owner(), PREVIOUS_DEPLOYER, string.concat(l.label, ", accepted control: owned by S")
        );
        assertEq(
            VleiAttestationPolicy(predicted).policyManager(), l.manager, string.concat(l.label, ", accepted control: on the model's manager")
        );
    }

    /// The accepted control beside a configurePolicy refusal: the step as the redeploy runs it, for `w` and `p`,
    /// leaves the new policy configured under the new root, holding the verifier, last in the new wrapper's lists.
    function _configureAccepted(Leg memory l, address w, address p) internal {
        _configureEnv(l, w, p);
        _mustSucceed(_call("configurePolicy()"), string.concat(l.label, ", accepted control: configurePolicy()"));
        VleiAttestationPolicy pol = VleiAttestationPolicy(p);
        assertTrue(pol.configOf(w).enabled, string.concat(l.label, ", accepted control: the new configuration is enabled"));
        assertEq(pol.configOf(w).rootAid, NEW_ROOT, string.concat(l.label, ", accepted control: the new root"));
        assertTrue(pol.isVerifier(VERIFIER), string.concat(l.label, ", accepted control: the model's verifier"));
        if (l.chainId == SEPOLIA) {
            assertTrue(
                pol.isConduit(w, _newReturnReceiver(w)), string.concat(l.label, ", accepted control: the return receiver's pair is mapped")
            );
        }
        _listsComplete(l, w, p);
    }

    /// On the fork only: the old policy's owner (another account than S) declares `account` a conduit of the model,
    /// so that only the getter rule can refuse its pair.
    function _declareModelConduit(Leg memory l, address account) internal {
        VleiAttestationPolicy old = VleiAttestationPolicy(l.modelPolicy);
        assertEq(old.isConduit(l.modelWrap, account), false, "precondition: not a conduit of the model at the pinned block");
        vm.prank(VLEI_POLICIES_OWNER);
        old.setConduit(l.modelWrap, account, true);
        assertTrue(old.isConduit(l.modelWrap, account), "fixture: declared a conduit of the model on the fork");
    }

    /// What a stopped run leaves: `p` last in `w`'s lists, under the given parameter names.
    function _appendLast(Leg memory l, address w, address p, bytes32[] memory onTransfer, bytes32[] memory onTransferFrom)
        internal
    {
        AtelierPolicyManager m = AtelierPolicyManager(l.manager);
        vm.startPrank(S);
        m.addPolicy(w, TRANSFER, p, onTransfer);
        m.addPolicy(w, TRANSFER_FROM, p, onTransferFrom);
        vm.stopPrank();
    }

    /// Whether `a` answers one of the three conduit getters with `wrap`.
    function _namesThroughAGetter(address a, address wrap) internal view returns (bool) {
        bytes4[3] memory getters = [
            IVleiConduitGetters.policyWrapper.selector,
            IVleiConduitGetters.wrapper.selector,
            IVleiConduitGetters.wrapperSgd.selector
        ];
        for (uint256 i; i < 3; ++i) {
            (bool ok, bytes memory data) = a.staticcall(abi.encodeWithSelector(getters[i]));
            if (ok && data.length == 32 && abi.decode(data, (address)) == wrap) return true;
        }
        return false;
    }

    function _isConfigure(string memory sig) internal pure returns (bool) {
        return keccak256(bytes(sig)) == keccak256("configurePolicy()");
    }

    // ── R2b-9c: shared bodies ────────────────────────────────────────────────────────────────────────

    /// The two steps as the redeploy runs them: deployPolicy() creates the policy, configurePolicy() takes that
    /// address as NEW_POLICY and is accepted. The created code differs from the model's in its metadata trace only.
    function _deployThenConfigure(Leg memory l) internal {
        address w = _newWrapper(l, 4);
        _deployEnv(l, w);
        address created = vm.computeCreateAddress(S, vm.getNonce(S));
        Run memory r = _call("deployPolicy()");
        _mustSucceed(r, string.concat(l.label, ": deployPolicy()"));
        assertEq(_creates(r.diff), 1, string.concat(l.label, ": deployPolicy creates one contract"));
        assertGt(created.code.length, 0, string.concat(l.label, ": the policy sits at S's CREATE address"));
        assertTrue(
            keccak256(created.code) != keccak256(l.modelPolicy.code),
            string.concat(l.label, ": precondition: the created code differs from the model's, in its metadata trace")
        );
        assertEq(
            keccak256(_withoutMetadata(created.code)),
            keccak256(_withoutMetadata(l.modelPolicy.code)),
            string.concat(l.label, ": precondition: without their metadata the two codes are equal")
        );
        _configureAccepted(l, w, created);
    }

    /// A look-alike naming S its owner and the model's manager its manager. Anyone can deploy one; here S creates it,
    /// so that P1 passes and only the code rule can refuse it (one deployed by another account fails P1 as well).
    function _refusesALookAlike(Leg memory l) internal {
        address w = _newWrapper(l, 4);
        vm.prank(S);
        address lookAlike = address(new VleiPolicyLookAlike(l.manager, S));
        _answersAsTheGenuinePolicy(l, lookAlike);
        vm.prank(l.manager);
        vm.expectRevert(bytes("look-alike: never leaves the list"));
        IPolicy(lookAlike).onUninstall(TRANSFER);
        _refusedAsNewPolicy(
            l, w, lookAlike, "configurePolicy with a look-alike that answers owner() S and policyManager() the manager"
        );
        _configureAccepted(l, w, _newPolicy(l));
    }

    /// On the fork only, the old policies' owner hands the model to S: with NEW_POLICY equal to MODEL_POLICY every
    /// other rule then passes, and today's script writes the new configuration and the append to the old policy.
    function _refusesTheModelOnceSOwnsIt(Leg memory l) internal {
        address w = _newWrapper(l, 4);
        VleiAttestationPolicy old = VleiAttestationPolicy(l.modelPolicy);
        assertEq(old.owner(), VLEI_POLICIES_OWNER, "precondition: the model belongs to the old policies' owner");
        vm.prank(VLEI_POLICIES_OWNER);
        old.transferOwnership(S);
        _answersAsTheGenuinePolicy(l, l.modelPolicy);
        string memory what = "configurePolicy with NEW_POLICY equal to MODEL_POLICY, once S owns the model";
        _configureEnv(l, w, l.modelPolicy);
        Run memory r = _refused("configurePolicy()", _words("NEW_POLICY"), what);
        _names(r.reason, _words("MODEL_POLICY"), what);
        assertFalse(
            old.configOf(w).enabled, string.concat(what, ": the old policy holds no configuration for NEW_WRAP")
        );
        _listsLeftAsTheModelsFirstFour(l, w, what);
        _configureAccepted(l, w, _newPolicy(l));
    }

    /// (a) The genuine code (this tree's build, on the model's manager) created by another account, which registers its
    /// own verifier and a conduit for NEW_WRAP, then hands the policy to S with the one-step transferOwnership. Every
    /// round-1 rule passes (not the model, the model's manager, owner S, the model's code), and a write would keep the
    /// planted entries: a planted verifier signs attestations accepted for NEW_WRAP, a planted conduit lets a wallet
    /// through unchecked. Only P1 can refuse it.
    function _refusesASeededPolicyHandedToS(Leg memory l) internal {
        (address w, address genuine) = _readyToConfigure(l);
        address other = makeAddr("another deployer");
        address plantedVerifier = makeAddr("a verifier the other deployer planted");
        address plantedConduit = makeAddr("a wallet the other deployer planted as a conduit");
        address expected = vm.computeCreateAddress(other, vm.getNonce(other));
        vm.startPrank(other);
        VleiAttestationPolicy seeded = new VleiAttestationPolicy(l.manager, other);
        seeded.setVerifier(plantedVerifier, true);
        seeded.setConduit(w, plantedConduit, true);
        seeded.transferOwnership(S);
        vm.stopPrank();
        address p = address(seeded);
        assertEq(p, expected, "fixture: a CREATE of the other deployer");
        assertEq(
            keccak256(_withoutMetadata(p.code)),
            keccak256(_withoutMetadata(l.modelPolicy.code)),
            "precondition: the model's code without metadata"
        );
        _answersAsTheGenuinePolicy(l, p);
        assertTrue(seeded.isVerifier(plantedVerifier), "precondition: the planted verifier");
        assertTrue(seeded.isConduit(w, plantedConduit), "precondition: the planted conduit for NEW_WRAP");
        _refusedAsNewPolicy(
            l, w, p, "configurePolicy with a genuine policy another account created, seeded and handed to S"
        );
        _configureAccepted(l, w, genuine);
    }

    /// (b) MODEL_POLICY's runtime code, byte for byte, etched on the fork at an address S did not create, its owner
    /// slot set to S and an isVerifier slot set. Every round-1 rule passes; only P1 can refuse it.
    function _refusesTheModelsCodeAtAnAddressSDidNotCreate(Leg memory l) internal {
        (address w, address genuine) = _readyToConfigure(l);
        address planted = makeAddr("a verifier planted in storage");
        address p = makeAddr("the model's code at an address S did not create");
        vm.etch(p, l.modelPolicy.code);
        vm.store(p, POLICY_OWNER_SLOT, bytes32(uint256(uint160(S))));
        vm.store(p, keccak256(abi.encode(planted, IS_VERIFIER_SLOT)), bytes32(uint256(1)));
        assertEq(
            keccak256(p.code), keccak256(l.modelPolicy.code), "precondition: byte for byte the model's runtime code"
        );
        _answersAsTheGenuinePolicy(l, p);
        assertTrue(VleiAttestationPolicy(p).isVerifier(planted), "fixture: the planted verifier");
        _refusedAsNewPolicy(l, w, p, "configurePolicy with the model's code at an address S did not create");
        _configureAccepted(l, w, genuine);
    }

    /// The two answers today's script reads from NEW_POLICY: owner() S and policyManager() the model's manager.
    function _answersAsTheGenuinePolicy(Leg memory l, address p) internal view {
        assertEq(VleiAttestationPolicy(p).owner(), S, "precondition: NEW_POLICY answers owner() S");
        assertEq(
            VleiAttestationPolicy(p).policyManager(), l.manager, "precondition: NEW_POLICY answers the model's manager"
        );
    }

    /// configurePolicy() with `p` as NEW_POLICY for the twin `w` is refused before any write, naming NEW_POLICY.
    function _refusedAsNewPolicy(Leg memory l, address w, address p, string memory what) internal {
        _configureEnv(l, w, p);
        _refused("configurePolicy()", _words("NEW_POLICY"), what);
        _listsLeftAsTheModelsFirstFour(l, w, what);
    }

    function _listsLeftAsTheModelsFirstFour(Leg memory l, address w, string memory what) internal view {
        AtelierPolicyManager m = AtelierPolicyManager(l.manager);
        assertEq(
            m.getPolicies(w, TRANSFER).length, 4, string.concat(what, ": NEW_WRAP's transfer list is left as it was")
        );
        assertEq(
            m.getPolicies(w, TRANSFER_FROM).length,
            4,
            string.concat(what, ": NEW_WRAP's transferFrom list is left as it was")
        );
    }

    /// The accesses without the delegate calls to `implementation`, each required to write nothing. A proxy answers a
    /// static call through such a delegate call, made inside the static call: it cannot write.
    function _withoutStaticDelegationTo(Vm.AccountAccess[] memory diff, address implementation, string memory what)
        internal
        pure
        returns (Vm.AccountAccess[] memory kept)
    {
        kept = new Vm.AccountAccess[](diff.length);
        uint256 n;
        for (uint256 i; i < diff.length; ++i) {
            Vm.AccountAccess memory a = diff[i];
            if (a.kind == VmSafe.AccountAccessKind.DelegateCall && a.account == implementation) {
                for (uint256 j; j < a.storageAccesses.length; ++j) {
                    assertFalse(a.storageAccesses[j].isWrite, string.concat(what, ": a write through the proxy"));
                }
                continue;
            }
            kept[n++] = a;
        }
        assembly {
            mstore(kept, n)
        }
    }

    /// Replaces each 32-byte occurrence of `from` in `code` by `to`, in place; returns the count.
    function _replaceWord(bytes memory code, bytes32 from, bytes32 to) internal pure returns (uint256 n) {
        for (uint256 i; i + 32 <= code.length; ++i) {
            bytes32 word;
            assembly {
                word := mload(add(add(code, 32), i))
            }
            if (word == from) {
                assembly {
                    mstore(add(add(code, 32), i), to)
                }
                ++n;
            }
        }
    }

    /// The EIP-712 domain separator of a contract named `name`, version "2", on this chain, at `verifying` (EIP-712).
    function _eip712Domain(string memory name, address verifying) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256("2"),
                block.chainid,
                verifying
            )
        );
    }

    // ── R2b-9d: shared bodies ────────────────────────────────────────────────────────────────────────

    /// A NEW_POLICY created by another account than S, so that P1 refuses it: one whose every call reverts (`tripwire`),
    /// or the genuine policy made for S from birth (owner S, the model's manager, the model's code), which answers every
    /// read as the policy deployPolicy() creates. The refusal names NEW_POLICY and its creation (P1's rule), and no call
    /// of any kind, static reads included, reached NEW_POLICY.
    function _p1BeforeAnyCallIntoNewPolicy(Leg memory l, bool tripwire) internal {
        (address w, address genuine) = _readyToConfigure(l);
        address other = makeAddr("another deployer");
        assertTrue(other != S, "fixture: another account than S");
        address p = vm.computeCreateAddress(other, vm.getNonce(other));
        string memory what;
        if (tripwire) {
            vm.prank(other);
            assertEq(address(new NewPolicyTripwire()), p, "fixture: the tripwire is a CREATE of the other account");
            (bool answered,) = p.staticcall(abi.encodeWithSignature("policyManager()"));
            assertFalse(answered, "precondition: every call into the tripwire reverts");
            what = "configurePolicy with a NEW_POLICY another account created, every call into it reverting";
        } else {
            vm.prank(other);
            assertEq(
                address(new VleiAttestationPolicy(l.manager, S)), p, "fixture: the genuine policy is a CREATE of the other account"
            );
            _answersAsTheGenuinePolicy(l, p);
            assertEq(
                keccak256(_withoutMetadata(p.code)),
                keccak256(_withoutMetadata(l.modelPolicy.code)),
                "precondition: the model's code without metadata"
            );
            what = "configurePolicy with the genuine policy another account created for S";
        }

        _configureEnv(l, w, p);
        Run memory r = _refused("configurePolicy()", _words("NEW_POLICY"), what);
        _names(r.reason, _words("create"), what);
        _noCallOfAnyKindTo(r.diff, p, what);
        _listsLeftAsTheModelsFirstFour(l, w, what);
        _configureAccepted(l, w, genuine);
    }

    /// SIGNER, on the fork only, holds an EIP-7702 delegation designator, then a contract's runtime code: each is refused
    /// by deployPolicy() and by configurePolicy() before any write, the reason naming SIGNER and its code. Every fixture
    /// S creates is made first, and the code is cleared for the accepted controls.
    function _refusesASignerHoldingCode(Leg memory l) internal {
        assertEq(S.code.length, 0, string.concat(l.label, ": precondition: S holds no code at the pinned block"));
        (address w, address p) = _readyToConfigure(l);

        bytes[2] memory codes;
        codes[0] = bytes.concat(hex"ef0100", bytes20(makeAddr("a delegate SIGNER signed for")));
        codes[1] = type(OriginForwarder).runtimeCode;
        string[2] memory held = ["an EIP-7702 delegation designator", "a contract's runtime code"];
        assertEq(codes[0].length, 23, "fixture: a delegation designator is 0xef0100 and 20 bytes");

        for (uint256 i; i < 2; ++i) {
            vm.etch(S, codes[i]);
            assertEq(keccak256(S.code), keccak256(codes[i]), string.concat("fixture: SIGNER holds ", held[i]));

            string memory what = string.concat("deployPolicy with a SIGNER that holds ", held[i]);
            _deployEnv(l, w);
            Run memory r = _refused("deployPolicy()", _words("SIGNER"), what);
            _names(r.reason, _words("code", "delegat"), what);

            what = string.concat("configurePolicy with a SIGNER that holds ", held[i]);
            _configureEnv(l, w, p);
            r = _refused("configurePolicy()", _words("SIGNER"), what);
            _names(r.reason, _words("code", "delegat"), what);
            _listsLeftAsTheModelsFirstFour(l, w, what);
        }

        vm.etch(S, "");
        assertEq(S.code.length, 0, "accepted control: SIGNER holds no code again");
        _deployAccepted(l, w);
        _configureAccepted(l, w, p);
    }

    /// `variable` (MODEL_WRAP or NEW_WRAP) given a contract that answers no manager address through policyManager():
    /// the model wrapper's underlying token, which has no such getter, then a stand-in whose answer is wider than an
    /// address (its low 160 bits the model's manager). Each is refused by deployPolicy() and by configurePolicy()
    /// before any write, the reason naming the variable and the manager.
    function _refusesAWrapThatAnswersNoManager(Leg memory l, string memory variable) internal {
        (address w, address p) = _readyToConfigure(l);
        address[2] memory given;
        given[0] = PolicyWrapperOZ4(l.modelWrap).underlying();
        given[1] = address(new WideManagerWordStandIn(l.manager));
        string[2] memory shape = [
            "the model wrapper's underlying token, which has no policyManager()",
            "a contract whose policyManager() answer is wider than an address"
        ];
        assertGt(given[0].code.length, 0, "precondition: the underlying token has code");
        _answersNoManagerAddress(given[0], l.manager, false, "the underlying token");
        _answersNoManagerAddress(given[1], l.manager, true, "the wide-answer stand-in");

        for (uint256 i; i < 2; ++i) {
            string memory what = string.concat("deployPolicy with ", variable, " ", shape[i]);
            _deployEnv(l, w);
            _env(variable, vm.toString(given[i]));
            Run memory r = _refused("deployPolicy()", _words(variable), what);
            _names(r.reason, _words("manager"), what);

            what = string.concat("configurePolicy with ", variable, " ", shape[i]);
            _configureEnv(l, w, p);
            _env(variable, vm.toString(given[i]));
            r = _refused("configurePolicy()", _words(variable), what);
            _names(r.reason, _words("manager"), what);
            _listsLeftAsTheModelsFirstFour(l, w, what);
        }
        _deployAccepted(l, w);
        _configureAccepted(l, w, p);
    }

    /// MODEL_POLICY given a policy that answers no manager address through policyManager(): one without the getter, then
    /// one whose answer is wider than an address. On the fork only, S appends each last to the model wrapper's two
    /// lists, so that the list rule passes and only the manager read can refuse it; each is refused by deployPolicy()
    /// and by configurePolicy() before any write, the reason naming MODEL_POLICY and the manager, then taken out.
    function _refusesAModelPolicyThatAnswersNoManager(Leg memory l) internal {
        (address w, address p) = _readyToConfigure(l);
        AtelierPolicyManager m = AtelierPolicyManager(l.manager);
        address[2] memory given;
        vm.startPrank(S);
        given[0] = address(new PolicyWithoutManagerGetter());
        given[1] = address(new WideManagerWordStandIn(l.manager));
        vm.stopPrank();
        string[2] memory shape = ["a policy without policyManager()", "a policy whose policyManager() answer is wider than an address"];
        _answersNoManagerAddress(given[0], l.manager, false, "the policy without the getter");
        _answersNoManagerAddress(given[1], l.manager, true, "the wide-answer policy");

        for (uint256 i; i < 2; ++i) {
            _appendLast(l, l.modelWrap, given[i], _legNames(), _legNames());
            address[] memory t = m.getPolicies(l.modelWrap, TRANSFER);
            address[] memory tf = m.getPolicies(l.modelWrap, TRANSFER_FROM);
            assertEq(t.length, 6, "fixture: the model wrapper's transfer list holds six policies");
            assertEq(t[5], given[i], "fixture: the stand-in is last in the model wrapper's transfer list");
            assertEq(tf[tf.length - 1], given[i], "fixture: the stand-in is last in the model wrapper's transferFrom list");

            string memory what = string.concat("deployPolicy with MODEL_POLICY ", shape[i]);
            _deployEnv(l, w);
            _env("MODEL_POLICY", vm.toString(given[i]));
            Run memory r = _refused("deployPolicy()", _words("MODEL_POLICY"), what);
            _names(r.reason, _words("manager"), what);

            what = string.concat("configurePolicy with MODEL_POLICY ", shape[i]);
            _configureEnv(l, w, p);
            _env("MODEL_POLICY", vm.toString(given[i]));
            r = _refused("configurePolicy()", _words("MODEL_POLICY"), what);
            _names(r.reason, _words("manager"), what);
            _listsLeftAsTheModelsFirstFour(l, w, what);

            vm.startPrank(S);
            m.removePolicy(l.modelWrap, TRANSFER, given[i]);
            m.removePolicy(l.modelWrap, TRANSFER_FROM, given[i]);
            vm.stopPrank();
            assertEq(m.getPolicies(l.modelWrap, TRANSFER)[4], l.modelPolicy, "fixture: the model policy is last again");
        }
        _deployAccepted(l, w);
        _configureAccepted(l, w, p);
    }

    /// `a` answers no manager address through policyManager(): either no answer at all (a revert, or not 32 bytes), or
    /// (`wide`) a 32-byte word whose low 160 bits are `manager` and whose high bits are not zero.
    function _answersNoManagerAddress(address a, address manager, bool wide, string memory what) internal view {
        (bool ok, bytes memory data) = a.staticcall(abi.encodeWithSignature("policyManager()"));
        if (!wide) {
            assertTrue(!ok || data.length != 32, string.concat("precondition: ", what, " answers no policyManager()"));
            return;
        }
        assertTrue(ok && data.length == 32, string.concat("precondition: ", what, " answers one word"));
        uint256 word = abi.decode(data, (uint256));
        assertEq(address(uint160(word)), manager, string.concat("precondition: ", what, "'s low 160 bits are the manager"));
        assertGt(word >> 160, 0, string.concat("precondition: ", what, "'s high bits are not zero"));
    }

    /// Fails if a call of any kind, a static read included, reached `target`.
    function _noCallOfAnyKindTo(Vm.AccountAccess[] memory diff, address target, string memory what) internal pure {
        for (uint256 i; i < diff.length; ++i) {
            Vm.AccountAccess memory a = diff[i];
            if (a.account != target) continue;
            bool call_ = a.kind == VmSafe.AccountAccessKind.Call || a.kind == VmSafe.AccountAccessKind.StaticCall
                || a.kind == VmSafe.AccountAccessKind.DelegateCall || a.kind == VmSafe.AccountAccessKind.CallCode;
            assertFalse(
                call_, string.concat(what, ": a call reached NEW_POLICY ", vm.toString(target), " before P1, with ", vm.toString(a.data))
            );
        }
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
    /// getters, attached to the pinned manager, carrying the model's first `count` policies. It is the model's twin.
    function _newWrapper(Leg memory l, uint256 count) internal returns (address w) {
        PolicyWrapperOZ4 model = PolicyWrapperOZ4(l.modelWrap);
        w = _wrapperBy(l, S, model.underlying(), model.name(), model.symbol(), model.decimals(), count);
    }

    /// A wrapper created by `deployer`, its owner, with the given getters, attached to the pinned manager; S, the
    /// manager's owner, appends the model's first `count` policies.
    function _wrapperBy(
        Leg memory l,
        address deployer,
        address underlying_,
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        uint256 count
    ) internal returns (address w) {
        vm.startPrank(deployer);
        w = address(new PolicyWrapperOZ4(IERC20(underlying_), name_, symbol_, decimals_));
        PolicyWrapperOZ4(w).setPolicyManager(l.manager);
        vm.stopPrank();
        _append(l, w, l.head, count);
    }

    /// The model's twin created by S and attached to `manager` (left without one when it is the zero address), with
    /// no policy: what a manager refusal needs, nothing else differing from the model.
    function _twinWithManager(Leg memory l, address manager) internal returns (address w) {
        PolicyWrapperOZ4 model = PolicyWrapperOZ4(l.modelWrap);
        vm.startPrank(S);
        w = address(new PolicyWrapperOZ4(IERC20(model.underlying()), model.name(), model.symbol(), model.decimals()));
        if (manager != address(0)) PolicyWrapperOZ4(w).setPolicyManager(manager);
        vm.stopPrank();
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

    /// The stand-in for deployPolicy's output in the configurePolicy tests: a CREATE of S (SIGNER), owned by S from
    /// its constructor, as deployPolicy() makes it.
    function _newPolicy(Leg memory l) internal returns (address p) {
        address expected = vm.computeCreateAddress(S, vm.getNonce(S));
        vm.prank(S);
        p = address(new VleiAttestationPolicy(l.manager, S));
        assertEq(p, expected, "fixture: _newPolicy is a CREATE of S");
    }

    /// The stand-in for R2b-7's adapter(): a ComplianceOFTAdapter over `w` deployed by S on Sepolia, the same one in
    /// every call for `w`. Its policyWrapper() answers `w`.
    function _newAdapter(address w) internal returns (address a) {
        a = adapterOf[w];
        if (a != address(0)) return a;
        assertEq(IVleiConduitGetters(SRC_ADAPTER_FX).endpoint(), ENDPOINT_SEPOLIA, "fixture: the old adapter's endpoint");
        vm.prank(S);
        a = address(new ComplianceOFTAdapter(w, ENDPOINT_SEPOLIA, S));
        adapterOf[w] = a;
    }

    /// The stand-in for R2b-7's returnReceiver(): a ReturnReceiver over `w` and its new adapter, deployed by S on
    /// Sepolia, the same one in every call for `w`. Its wrapper() answers `w`.
    function _newReturnReceiver(address w) internal returns (address rr) {
        rr = receiverOf[w];
        if (rr != address(0)) return rr;
        rr = _returnReceiverOver(_newAdapter(w), w);
        receiverOf[w] = rr;
    }

    /// One more ReturnReceiver deployed by S: its wrapper() answers `wrapper_`.
    function _returnReceiverOver(address adapter, address wrapper_) internal returns (address rr) {
        vm.prank(S);
        rr = address(new ReturnReceiver(ENDPOINT_SEPOLIA, adapter, wrapper_));
    }

    /// A stand-in composer deployed by S: its wrapperSgd() answers `wrapperSgd_`.
    function _composerStandIn(address wrapperSgd_) internal returns (address c) {
        vm.prank(S);
        c = address(new ArrivalComposerStandIn(wrapperSgd_));
    }

    function _pair(address old, address next) internal pure returns (string memory) {
        return string.concat(vm.toString(old), ":", vm.toString(next));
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
            _env("CONDUITS", _pair(RETURN_RECEIVER, _newReturnReceiver(newWrap)));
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
        _names(r.reason, words, what);
        _nothingWritten(r.diff, what);
    }

    /// The reason names one of `words` (case-insensitive).
    function _names(string memory reason, string[] memory words, string memory what) internal pure {
        string memory low = vm.toLowercase(reason);
        string memory wanted;
        bool named;
        for (uint256 i; i < words.length; ++i) {
            named = named || vm.contains(low, vm.toLowercase(words[i]));
            wanted = string.concat(wanted, i == 0 ? "" : " or ", "\"", words[i], "\"");
        }
        assertTrue(named, string.concat(what, ": the refusal must name ", wanted, "; got: ", reason));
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
