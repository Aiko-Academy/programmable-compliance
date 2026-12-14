// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IPolicy} from "../../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "../SanctionsRootRegistry.sol";
import {IZkVerifierLite} from "../AtelierZkSanctionsPolicy.sol";

/// @title ZkSanctionsWrapperPolicyGov (PROPOSAL, no deployment)
/// @notice COPY of AtelierZkSanctionsWrapperPolicy with `removeList` and `setMaxRootAge` added: a governance
///         proposal for the sanctions policy, benched by ZkSanctionsWrapperPolicyGov.t.sol.
/// @dev Original text:
/// @title AtelierZkSanctionsWrapperPolicy
/// @notice The zero-knowledge sanctions policy of the TOOLKIT: a single policy, installed on the Policy
///         Wrapper of any asset, on any network, behind any rail. The wrapper concentrates all
///         the control; the rail's adapters and composers carry no compliance logic.
///
///         Single rule: the policy screens the `from` and the `to` of the transfer the wrapper gates; these are the parties the
///         wrapper sees, with nothing guessed. The rail's INFRASTRUCTURE addresses (an adapter's escrow, the arrival
///         composer) are declared CONDUITS by the owner: a conduit is not a party, it is not screened; the
///         party on the other side is screened. A direct transfer between two institutions, as in the reference
///         design's example, has no conduit: two proofs. A transfer that enters a rail has only one on the source wrapper
///         side (the payer); the arrival leg has only one (the beneficiary). Each party is thus screened, once,
///         where it appears.
///
///         Two binding modes, fixed per subject:
///           - exact: the transfer amount is known in advance. Binding = keccak256(subject, uetr, from, to, amount, chainid).
///           - range: the amount comes from a market (pool) and is known only within an attested [min, max] (`policyRef = min << 128
///             | max`, the convention of `AtelierEnvelopeBindingPolicy`). Binding = keccak256(subject, uetr, from, to, min, max, chainid).
///         The circuit does not change: the binding is an opaque public input.
///
///         Public inputs of each proof: [root of the list read from the registry, binding, 1 (address), party identifier].
///         The proofs are `kind = 2` items, with code `sanctions-zkp-public`, in the SAME item array as the attestations.
///         For each configured list, in order: the proof of the `from` (if screenable), then that of the `to` (if screenable).
///         Several lists are possible (a public list, an institution's list). The SIGNED checks (CFM, private
///         list) remain signed items verified by the wrapper's other policies.
///
///         Pre-check before the transaction: `runFor` returns the same verdict as `run`, for an eth_call by the client on the chain
///         concerned before sending, with no guard contract on the rail.
///
///         Status: SETUP AND DEMONSTRATION LISTS. Exact identifiers only (addresses or LEI), no names.
contract ZkSanctionsWrapperPolicyGov is IPolicy {
    error NotOwner();
    error Unauthorized();

    uint8 public constant KIND_ZK = 2;
    uint256 public constant MAX_LISTS = 4;
    /// @dev Code of the ZK proof items. Distinct from "sanctions-screening", reserved to the SIGNED attestation of the private list.
    bytes32 public constant ZK_CODE = keccak256("sanctions-zkp-public");
    uint256 private constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    struct ListCfg {
        SanctionsRootRegistry roots;
        bytes32 listId;
        uint32 maxRootAge;
        string label; // "SAN01": names the failed check
    }

    struct Config {
        bool enabled;
        bool rangeMode;
    }

    /// @dev Everything a check shares, grouped so as not to overflow the stack (via_ir = false).
    struct Leg {
        address subject;
        address from;
        address to;
        bytes16 uetr;
        uint256 binding;
        bool screenFrom;
        bool screenTo;
    }

    address public owner;
    address public immutable policyManager;
    IZkVerifierLite public immutable verifier;
    mapping(address subject => Config) private _cfg;
    mapping(address subject => ListCfg[]) private _lists;
    mapping(address subject => mapping(address account => bool)) public isConduit;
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

    /// @notice Enables the policy for the wrapper `subject`. Clears the lists, keeps the conduits.
    function setConfig(address subject, bool rangeMode) external onlyOwner {
        _cfg[subject] = Config(true, rangeMode);
        delete _lists[subject];
    }

    /// @notice Declares (or removes) an infrastructure address of the rail: it is not a party, it is not screened.
    function setConduit(address subject, address account, bool conduit) external onlyOwner {
        isConduit[subject][account] = conduit;
    }

    function addList(address subject, SanctionsRootRegistry roots, bytes32 listId, uint32 maxRootAge, string calldata label)
        external
        onlyOwner
    {
        require(_cfg[subject].enabled, "zk-sanctions: not configured");
        require(maxRootAge > 0 && address(roots) != address(0), "zk-sanctions: bad list");
        require(_lists[subject].length < MAX_LISTS, "zk-sanctions: too many lists");
        _lists[subject].push(ListCfg(roots, listId, maxRootAge, label));
    }

    event ListRemoved(address indexed subject, uint256 index, bytes32 listId);
    event MaxRootAgeSet(address indexed subject, uint256 index, uint32 maxRootAge);

    /// @notice Removes ONE list while keeping the ORDER of the others (proofs are presented list by list, in order),
    ///         without clearing the configuration.
    function removeList(address subject, uint256 index) external onlyOwner {
        ListCfg[] storage l = _lists[subject];
        require(index < l.length, "zk-sanctions: no such list");
        bytes32 id = l[index].listId;
        for (uint256 i = index; i + 1 < l.length; i++) l[i] = l[i + 1];
        l.pop();
        emit ListRemoved(subject, index, id);
    }

    /// @notice Sets the freshness window of ONE list, without removing it or changing the order of the lists.
    function setMaxRootAge(address subject, uint256 index, uint32 maxRootAge) external onlyOwner {
        require(index < _lists[subject].length, "zk-sanctions: no such list");
        require(maxRootAge > 0, "zk-sanctions: bad list");
        _lists[subject][index].maxRootAge = maxRootAge;
        emit MaxRootAgeSet(subject, index, maxRootAge);
    }

    function listsOf(address subject) external view returns (ListCfg[] memory) {
        return _lists[subject];
    }

    function configOf(address subject) external view returns (Config memory) {
        return _cfg[subject];
    }

    function bindingOf(address subject, bytes16 uetr, address from, address to, uint256 amount) public view returns (uint256) {
        return uint256(keccak256(abi.encode(subject, uetr, from, to, amount, block.chainid))) % FIELD;
    }

    function rangeBindingOf(address subject, bytes16 uetr, address from, address to, uint256 minAmount, uint256 maxAmount)
        public
        view
        returns (uint256)
    {
        return uint256(keccak256(abi.encode(subject, uetr, from, to, minAmount, maxAmount, block.chainid))) % FIELD;
    }

    function onInstall(bytes4) external view onlyPolicyManager {}
    function onUninstall(bytes4) external view onlyPolicyManager {}

    function postRun(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external
        onlyPolicyManager
    {
        Config memory c = _cfg[subject];
        if (!c.enabled) return;
        address from = abi.decode(parameters[0], (address));
        address to = abi.decode(parameters[1], (address));
        if (isConduit[subject][from] && isConduit[subject][to]) return;
        (, bytes16 uetr) = _evidence(c, abi.decode(context, (ComplianceTypes.AttestationItem[])));
        consumed[_nullifier(subject, uetr, from, to)] = true;
    }

    function run(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external
        view
        returns (PolicyResult)
    {
        if (!_cfg[subject].enabled) return PolicyResult.Continue;
        if (parameters.length < 3) revert PolicyRejected("ZkSanctionsWrapperPolicy: expected parameters (from,to,amount)");
        return _screen(
            subject,
            abi.decode(parameters[0], (address)),
            abi.decode(parameters[1], (address)),
            abi.decode(parameters[2], (uint256)),
            context
        );
    }

    /// @notice The same verdict as `run`, without the manager: the client's pre-check before sending.
    function runFor(address subject, address from, address to, uint256 amount, bytes calldata context)
        external
        view
        returns (PolicyResult)
    {
        if (!_cfg[subject].enabled) return PolicyResult.Continue;
        return _screen(subject, from, to, amount, context);
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7;
    }

    // ── internal ────────────────────────────────────────────────────────────────────────────────────

    function _screen(address subject, address from, address to, uint256 amount, bytes calldata context)
        private
        view
        returns (PolicyResult)
    {
        bool sf = !isConduit[subject][from];
        bool st = !isConduit[subject][to];
        if (!sf && !st) return PolicyResult.Continue; // two conduits: no party to screen
        ListCfg[] storage lists = _lists[subject];
        if (lists.length == 0) revert PolicyRejected("ZkSanctionsWrapperPolicy: no list configured");
        if (context.length == 0) revert PolicyRejected("ZkSanctionsWrapperPolicy: no sanctions proof supplied");
        ComplianceTypes.AttestationItem[] memory items = abi.decode(context, (ComplianceTypes.AttestationItem[]));
        Leg memory g = _leg(subject, from, to, amount, items, sf, st);

        uint256 k; // index of the next proof item
        for (uint256 i; i < lists.length; ++i) {
            k = _screenList(items, k, lists[i], g);
        }
        return PolicyResult.Continue;
    }

    /// @dev One list: the root, then the proof of the from and that of the to, if they are due. Returns the next index.
    function _screenList(ComplianceTypes.AttestationItem[] memory items, uint256 k, ListCfg storage l, Leg memory g)
        private
        view
        returns (uint256)
    {
        _checkRoot(l);
        bytes32 root = l.roots.current(l.listId).root;
        if (g.screenFrom) {
            ComplianceTypes.AttestationItem memory a;
            (a, k) = _nextZk(items, k);
            _verifyParty(a, root, g, g.from, l.label);
        }
        if (g.screenTo) {
            ComplianceTypes.AttestationItem memory b;
            (b, k) = _nextZk(items, k);
            _verifyParty(b, root, g, g.to, l.label);
        }
        return k;
    }

    function _leg(
        address subject,
        address from,
        address to,
        uint256 amount,
        ComplianceTypes.AttestationItem[] memory items,
        bool sf,
        bool st
    ) private view returns (Leg memory g) {
        Config memory c = _cfg[subject];
        (uint256 ref, bytes16 uetr) = _evidence(c, items);
        if (consumed[_nullifier(subject, uetr, from, to)]) revert PolicyRejected("ZkSanctionsWrapperPolicy: proof already used");
        uint256 binding;
        if (c.rangeMode) {
            uint256 lo = ref >> 128;
            uint256 hi = ref & type(uint128).max;
            if (lo > hi) revert PolicyRejected("ZkSanctionsWrapperPolicy: attested range is inverted");
            if (amount < lo || amount > hi) revert PolicyRejected("ZkSanctionsWrapperPolicy: amount outside the attested range");
            binding = rangeBindingOf(subject, uetr, from, to, lo, hi);
        } else {
            binding = bindingOf(subject, uetr, from, to, amount);
        }
        g = Leg(subject, from, to, uetr, binding, sf, st);
    }

    /// @dev What identifies the transfer: in range mode, the range and the uetr of the FIRST attestation (an item that is
    ///      not a ZK proof), the same one the binding policy verifies; in exact mode, the uetr of the first proof item.
    function _evidence(Config memory c, ComplianceTypes.AttestationItem[] memory items)
        private
        pure
        returns (uint256 ref, bytes16 uetr)
    {
        for (uint256 i; i < items.length; ++i) {
            if (c.rangeMode) {
                if (items[i].kind == KIND_ZK) continue;
                return (uint256(items[i].sig.policyRef), items[i].sig.uetr);
            }
            if (items[i].kind == KIND_ZK && keccak256(bytes(items[i].sig.checkCode)) == ZK_CODE) {
                return (0, items[i].sig.uetr);
            }
        }
        revert PolicyRejected(
            c.rangeMode ? "ZkSanctionsWrapperPolicy: no range attestation supplied" : "ZkSanctionsWrapperPolicy: no sanctions proof supplied"
        );
    }

    function _checkRoot(ListCfg storage l) private view {
        SanctionsRootRegistry.Root memory r = l.roots.current(l.listId);
        if (r.publishedAt == 0) {
            revert PolicyRejected(string.concat("ZkSanctionsWrapperPolicy: ", l.label, " no sanctions root published"));
        }
        if (block.timestamp > uint256(r.publishedAt) + l.maxRootAge) {
            revert PolicyRejected(string.concat("ZkSanctionsWrapperPolicy: ", l.label, " sanctions root is stale"));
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
            revert PolicyRejected(string.concat("ZkSanctionsWrapperPolicy: ", label, " sanctions proof is not valid for this transfer"));
        }
    }

    function _nextZk(ComplianceTypes.AttestationItem[] memory items, uint256 from)
        private
        pure
        returns (ComplianceTypes.AttestationItem memory it, uint256 next)
    {
        for (uint256 i = from; i < items.length; ++i) {
            if (items[i].kind == KIND_ZK && keccak256(bytes(items[i].sig.checkCode)) == ZK_CODE) return (items[i], i + 1);
        }
        revert PolicyRejected("ZkSanctionsWrapperPolicy: no sanctions proof supplied");
    }

    function _nullifier(address subject, bytes16 uetr, address from, address to) private pure returns (bytes32) {
        return keccak256(abi.encode("zk-sanctions-wrapper", subject, uetr, from, to));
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
