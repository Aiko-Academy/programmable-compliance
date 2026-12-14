// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "./SanctionsRootRegistry.sol";
import {IZkVerifierLite} from "./AtelierZkSanctionsPolicy.sol";

/// @dev OBSOLETE (2026-10-18): replaced by `AtelierZkSanctionsWrapperPolicy`, the wrapper's UNIVERSAL policy, which screens the from
///      and the to of the gated transfer, except the rail's conduits, and requires neither a composer declaration nor a guard on the adapter.
///      Kept until the code that calls it is removed. Do not install.
/// @title AtelierZkSanctionsArrivalPolicy
/// @notice Zero-knowledge proof screening of BOTH economic parties (orderer, beneficiary), verified
///         by the Policy Wrapper of the ARRIVAL chain, on the transfer made by the Onchain FX Provider (the composer):
///         wrapperSgd.transfer(beneficiary, amount). Same pattern as the source leg (`AtelierZkSanctionsPolicy`), adapted to
///         three facts specific to the arrival:
///
///           1. The `from` of the transfer is the composer, not the payer. The orderer is in no parameter: the
///              composer DECLARES it through `stageOriginator`, a call reserved to it, with the value read in the composed message
///              authenticated by LayerZero, never in the free payload. The policy applies only to that transfer
///              (`from == composer`); any other wSGDX transfer falls under the wrapper's other policies.
///           2. The delivered amount comes from a pool: it is known only within the [min, max] range of the arrival attestation
///              (`policyRef = min << 128 | max`, the convention of `AtelierEnvelopeBindingPolicy`). The binding commits to the
///              range, not an exact amount: keccak256(subject, uetr, orderer, beneficiary, min, max, chainid).
///              The circuit does not change: the binding is an opaque public input.
///           3. Several LISTS: SAN01, the public list, and SAN02, the PRIVATE list held by the beneficiary's
///              institution (its own root registry, its own publisher; the list itself does not leave the
///              institution, only its root is published). For each configured list, one proof per party.
///
///         Public inputs of each proof: [root of the list read from the registry, binding, 1 (address), party identifier].
///         The proofs are `kind = 2` items of the SAME item array as the attestation, in order: for each
///         configured list, first the orderer, then the beneficiary. Status: SETUP AND DEMONSTRATION LISTS.
///
///         Pre-check before the transaction: `runFor` returns the same verdict as `run` without requiring a transaction, for an
///         eth_call by the sender before sending.
contract AtelierZkSanctionsArrivalPolicy is IPolicy {
    error NotOwner();
    error Unauthorized();
    error NotComposer();

    uint8 public constant KIND_ZK = 2;
    /// @dev Check code of the ZK proof items. Distinct from "sanctions-screening", reserved to the SIGNED attestation of the
    ///      private list: a proof item must never be able to pass for it.
    bytes32 public constant ZK_CODE = keccak256("sanctions-zkp-public");
    uint256 public constant MAX_LISTS = 4;
    uint256 private constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    struct ListCfg {
        SanctionsRootRegistry roots;
        bytes32 listId;
        uint32 maxRootAge;
        string label; // "SAN01", "SAN02": names the failed check
    }

    struct Config {
        bool enabled;
        address composer;
    }

    /// @dev Everything a check shares, grouped so as not to overflow the stack (via_ir = false).
    struct Leg {
        address subject;
        address originator;
        address beneficiary;
        bytes16 uetr;
        uint256 binding;
    }

    address public owner;
    address public immutable policyManager;
    IZkVerifierLite public immutable verifier;
    mapping(address subject => Config) private _cfg;
    mapping(address subject => ListCfg[]) private _lists;
    mapping(address subject => address) public stagedOriginator;
    mapping(bytes32 nullifier => bool) public consumed;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyPolicyManager() {
        if (msg.sender != policyManager) revert Unauthorized();
        _;
    }

    constructor(address manager, address initialOwner, IZkVerifierLite verifier_) {
        policyManager = manager;
        owner = initialOwner;
        verifier = verifier_;
    }

    /// @notice Sets the subject (the wSGDX wrapper) and the composer whose transfer is screened. Clears the lists.
    function setConfig(address subject, address composer) external onlyOwner {
        require(composer != address(0), "zk-sanctions-arrival: zero composer");
        _cfg[subject] = Config(true, composer);
        delete _lists[subject];
    }

    /// @notice Changes the composer (redeployment) without touching the lists. Clears the pending declaration.
    function setComposer(address subject, address composer) external onlyOwner {
        require(_cfg[subject].enabled && composer != address(0), "zk-sanctions-arrival: bad composer");
        _cfg[subject].composer = composer;
        delete stagedOriginator[subject];
    }

    function addList(address subject, SanctionsRootRegistry roots, bytes32 listId, uint32 maxRootAge, string calldata label)
        external
        onlyOwner
    {
        require(_cfg[subject].enabled, "zk-sanctions-arrival: not configured");
        require(maxRootAge > 0 && address(roots) != address(0), "zk-sanctions-arrival: bad list");
        require(_lists[subject].length < MAX_LISTS, "zk-sanctions-arrival: too many lists");
        _lists[subject].push(ListCfg(roots, listId, maxRootAge, label));
    }

    function listsOf(address subject) external view returns (ListCfg[] memory) {
        return _lists[subject];
    }

    function configOf(address subject) external view returns (Config memory) {
        return _cfg[subject];
    }

    /// @notice The composer declares the orderer of the transfer it is about to make. Value read from the authenticated composed message.
    function stageOriginator(address subject, address originator) external {
        if (msg.sender != _cfg[subject].composer) revert NotComposer();
        stagedOriginator[subject] = originator;
    }

    function rangeBindingOf(
        address subject,
        bytes16 uetr,
        address originator,
        address beneficiary,
        uint256 minAmount,
        uint256 maxAmount
    ) public view returns (uint256) {
        return uint256(keccak256(abi.encode(subject, uetr, originator, beneficiary, minAmount, maxAmount, block.chainid))) % FIELD;
    }

    function onInstall(bytes4) external view onlyPolicyManager {}
    function onUninstall(bytes4) external view onlyPolicyManager {}

    function postRun(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external
        onlyPolicyManager
    {
        Config memory c = _cfg[subject];
        if (!c.enabled || abi.decode(parameters[0], (address)) != c.composer) return;
        _consume(subject, abi.decode(parameters[1], (address)), context);
    }

    function _consume(address subject, address beneficiary, bytes calldata context) private {
        (, bytes16 uetr) = _range(abi.decode(context, (ComplianceTypes.AttestationItem[])));
        address originator = stagedOriginator[subject];
        consumed[_nullifier(subject, uetr, originator, beneficiary)] = true;
        delete stagedOriginator[subject];
    }

    function run(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external
        view
        returns (PolicyResult)
    {
        Config memory c = _cfg[subject];
        if (!c.enabled) return PolicyResult.Continue;
        if (parameters.length < 3) revert PolicyRejected("ZkSanctionsArrivalPolicy: expected parameters (from,to,amount)");
        if (abi.decode(parameters[0], (address)) != c.composer) return PolicyResult.Continue; // outside the scope of this policy
        address originator = stagedOriginator[subject];
        if (originator == address(0)) revert PolicyRejected("ZkSanctionsArrivalPolicy: originator not declared by the provider");
        return _screen(subject, originator, abi.decode(parameters[1], (address)), abi.decode(parameters[2], (uint256)), context);
    }

    /// @notice The same verdict as `run`, with no transaction and no declared state: the sender's pre-check before sending.
    function runFor(address subject, address originator, address beneficiary, uint256 amount, bytes calldata context)
        external
        view
        returns (PolicyResult)
    {
        if (!_cfg[subject].enabled) return PolicyResult.Continue;
        return _screen(subject, originator, beneficiary, amount, context);
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7;
    }

    // ── internal ────────────────────────────────────────────────────────────────────────────────────

    function _screen(address subject, address originator, address beneficiary, uint256 amount, bytes calldata context)
        private
        view
        returns (PolicyResult)
    {
        ListCfg[] storage lists = _lists[subject];
        if (lists.length == 0) revert PolicyRejected("ZkSanctionsArrivalPolicy: no list configured");
        if (context.length == 0) revert PolicyRejected("ZkSanctionsArrivalPolicy: no sanctions proof supplied");
        ComplianceTypes.AttestationItem[] memory items = abi.decode(context, (ComplianceTypes.AttestationItem[]));
        Leg memory g = _leg(subject, originator, beneficiary, amount, items);

        uint256 k; // index of the next proof item
        for (uint256 i; i < lists.length; ++i) {
            k = _screenList(items, k, lists[i], g);
        }
        return PolicyResult.Continue;
    }

    /// @dev One list: the root, then the orderer's proof and the beneficiary's. Returns the next index.
    function _screenList(ComplianceTypes.AttestationItem[] memory items, uint256 k, ListCfg storage l, Leg memory g)
        private
        view
        returns (uint256)
    {
        _checkRoot(l);
        bytes32 root = l.roots.current(l.listId).root;
        (ComplianceTypes.AttestationItem memory a, uint256 k1) = _nextZk(items, k);
        (ComplianceTypes.AttestationItem memory b, uint256 k2) = _nextZk(items, k1);
        _verifyParty(a, root, g, g.originator, l.label);
        _verifyParty(b, root, g, g.beneficiary, l.label);
        return k2;
    }

    function _leg(
        address subject,
        address originator,
        address beneficiary,
        uint256 amount,
        ComplianceTypes.AttestationItem[] memory items
    ) private view returns (Leg memory g) {
        (uint256 ref, bytes16 uetr) = _range(items);
        uint256 lo = ref >> 128;
        uint256 hi = ref & type(uint128).max;
        if (lo > hi) revert PolicyRejected("ZkSanctionsArrivalPolicy: attested range is inverted");
        if (amount < lo || amount > hi) revert PolicyRejected("ZkSanctionsArrivalPolicy: amount outside the attested range");
        if (consumed[_nullifier(subject, uetr, originator, beneficiary)]) {
            revert PolicyRejected("ZkSanctionsArrivalPolicy: proof already used");
        }
        g = Leg(subject, originator, beneficiary, uetr, rangeBindingOf(subject, uetr, originator, beneficiary, lo, hi));
    }

    function _checkRoot(ListCfg storage l) private view {
        SanctionsRootRegistry.Root memory r = l.roots.current(l.listId);
        if (r.publishedAt == 0) {
            revert PolicyRejected(string.concat("ZkSanctionsArrivalPolicy: ", l.label, " no sanctions root published"));
        }
        if (block.timestamp > uint256(r.publishedAt) + l.maxRootAge) {
            revert PolicyRejected(string.concat("ZkSanctionsArrivalPolicy: ", l.label, " sanctions root is stale"));
        }
    }

    function _verifyParty(
        ComplianceTypes.AttestationItem memory it,
        bytes32 root,
        Leg memory g,
        address party,
        string memory label
    ) private view {
        uint256[] memory pub = new uint256[](4);
        pub[0] = uint256(root) % FIELD;
        pub[1] = g.binding;
        pub[2] = 1; // address
        pub[3] = uint256(uint160(party));
        if (!verifier.verify(_proof(it), pub)) {
            revert PolicyRejected(string.concat("ZkSanctionsArrivalPolicy: ", label, " sanctions proof is not valid for this transfer"));
        }
    }

    /// @dev The range and the uetr of the FIRST attestation (an item that is not a ZK proof), the same one the
    ///      range binding policy verifies.
    function _range(ComplianceTypes.AttestationItem[] memory items) private pure returns (uint256 ref, bytes16 uetr) {
        for (uint256 i; i < items.length; ++i) {
            if (items[i].kind == KIND_ZK) continue;
            return (uint256(items[i].sig.policyRef), items[i].sig.uetr);
        }
        revert PolicyRejected("ZkSanctionsArrivalPolicy: no range attestation supplied");
    }

    function _nextZk(ComplianceTypes.AttestationItem[] memory items, uint256 from)
        private
        pure
        returns (ComplianceTypes.AttestationItem memory it, uint256 next)
    {
        for (uint256 i = from; i < items.length; ++i) {
            if (items[i].kind == KIND_ZK && keccak256(bytes(items[i].sig.checkCode)) == ZK_CODE) return (items[i], i + 1);
        }
        revert PolicyRejected("ZkSanctionsArrivalPolicy: no sanctions proof supplied");
    }

    function _nullifier(address subject, bytes16 uetr, address originator, address beneficiary) private pure returns (bytes32) {
        return keccak256(abi.encode("zk-sanctions-arrival", subject, uetr, originator, beneficiary));
    }

    function _proof(ComplianceTypes.AttestationItem memory it) private pure returns (bytes memory) {
        return abi.encode(
            uint256(it.orgId),
            uint256(it.sig.canonicalDataHash),
            uint256(it.sig.policyRef),
            it.sig.timestamp,
            uint256(it.r),
            uint256(it.s),
            uint256(it.qx),
            uint256(it.qy)
        );
    }
}
