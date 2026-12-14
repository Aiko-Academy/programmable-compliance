// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {IPolicyManager, IExtractor} from "../contracts/interfaces/IPolicyManager.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";

/// @notice The identity registries, as seen by the identity policy. The pack's REAL registries
///         (`contracts/identity/`) are in OZ5 (`Ownable(initialOwner)`) and do not compile under the profile's OZ4
///         remapping (measured on 11/10, error 2973); this workshop twin keeps only the view that
///         the policy reads from them, and the workshop sets correct identities in it.
interface IAtelierIdentity {
    function getIdentity(address account) external view returns (bytes32);
}

interface IAtelierCredential {
    function validate(bytes32 ccid, bytes32 credentialTypeId) external view returns (bool);
}

/// @dev An underlying identity store for the workshop: two tables, keyed by LEI like the real registry
///      (keccak256 of the LEI), with expiry like it. Not a production contract.
contract AtelierIds {
    /// @dev Closed on 2026-10-18: before, any address could register an identity for itself (the twin's
    ///      registry had no access control). Now the deployer only, like the pack's identity registry.
    address public immutable owner = msg.sender;
    error NotRegistryOwner(address caller);

    mapping(address => bytes32) private _ccid;

    function ccidOf(bytes20 lei) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(lei));
    }

    function registerIdentity(address account, bytes20 lei) external returns (bytes32 ccid) {
        if (msg.sender != owner) revert NotRegistryOwner(msg.sender);
        ccid = ccidOf(lei);
        _ccid[account] = ccid;
    }

    function getIdentity(address account) external view returns (bytes32) {
        return _ccid[account];
    }
}

contract AtelierCreds {
    address public immutable owner = msg.sender; // closed on 2026-10-18, see AtelierIds
    error NotRegistryOwner(address caller);

    struct Credential {
        bool exists;
        uint40 expiresAt;
        bytes data;
    }

    mapping(bytes32 ccid => mapping(bytes32 typeId => Credential)) private _credentials;

    function registerCredential(bytes32 ccid, bytes32 credentialTypeId, uint40 expiresAt, bytes calldata payload)
        external
    {
        if (msg.sender != owner) revert NotRegistryOwner(msg.sender);
        _credentials[ccid][credentialTypeId] = Credential(true, expiresAt, payload);
    }

    function isValid(bytes32 ccid, bytes32 credentialTypeId) public view returns (bool) {
        Credential storage c = _credentials[ccid][credentialTypeId];
        if (!c.exists) return false;
        if (c.expiresAt != 0 && c.expiresAt <= block.timestamp) return false;
        return true;
    }

    function validate(bytes32 ccid, bytes32 credentialTypeId) external view returns (bool) {
        return isValid(ccid, credentialTypeId);
    }
}

/// @title AtelierPolicyManager
/// @notice The SESSION twin of the pack's PolicyManager, under the OZ4 remapping. SAME contract as the CI and the
///         pack in its mechanics, read side by side on 11/10: same `Payload{selector,sender,data,context}`,
///         same refusal reasons (`PolicyRunRejected` / `PolicyRunError`, same fields), same order
///         (`Allowed` stops the chain, `Continue` passes, an empty list follows the default rule), same
///         `attach()` attachment guard. What it omits: the version, the label, the digest, the
///         scope, the activation (`setActive`); the witness does not exercise them, and a twin lies less when
///         it says what it omits. The surface that the SECOND leg (the Orchestrator) will exercise will be set up
///         here, reviewed, not guessed.
contract AtelierPolicyManager is IPolicyManager {
    bool private _defaultAllow;
    mapping(address target => bool) private _attached;
    mapping(bytes4 selector => address) private _extractor;
    mapping(address target => mapping(bytes4 selector => address[])) private _policies;
    mapping(address target => mapping(bytes4 selector => mapping(address policy => bytes32[]))) private _parameterNames;
    address private _owner;

    modifier onlyOwner() {
        require(msg.sender == _owner, "atelier: not owner");
        _;
    }

    constructor(address initialOwner, bool defaultAllow) {
        _owner = initialOwner;
        _defaultAllow = defaultAllow;
    }

    function owner() external view returns (address) { return _owner; }

    function attach() external {
        if (_attached[msg.sender]) revert TargetAlreadyAttached(msg.sender);
        _attached[msg.sender] = true;
        emit TargetAttached(msg.sender);
    }

    function detach() external {
        if (!_attached[msg.sender]) revert TargetNotAttached(msg.sender);
        delete _attached[msg.sender];
        emit TargetDetached(msg.sender);
    }

    function setExtractor(bytes4 selector, address extractor) external onlyOwner {
        _extractor[selector] = extractor;
        emit ExtractorSet(selector, extractor);
    }

    function getExtractor(bytes4 selector) external view returns (address) { return _extractor[selector]; }

    function addPolicy(address target, bytes4 selector, address policy, bytes32[] calldata parameterNames)
        external onlyOwner
    {
        _add(target, selector, policy, parameterNames, _policies[target][selector].length);
    }

    function addPolicyAt(
        address target,
        bytes4 selector,
        address policy,
        bytes32[] calldata parameterNames,
        uint256 position
    ) external onlyOwner {
        require(position <= _policies[target][selector].length, "atelier: position beyond the list");
        _add(target, selector, policy, parameterNames, position);
    }

    function removePolicy(address target, bytes4 selector, address policy) external onlyOwner {
        address[] storage list = _policies[target][selector];
        uint256 n = list.length;
        for (uint256 i; i < n; ++i) {
            if (list[i] != policy) continue;
            for (uint256 j = i; j + 1 < n; ++j) list[j] = list[j + 1];
            list.pop();
            delete _parameterNames[target][selector][policy];
            IPolicy(policy).onUninstall(selector);
            emit PolicyRemoved(target, selector, policy);
            return;
        }
        revert InvalidConfiguration("policy not in the list");
    }

    function getPolicies(address target, bytes4 selector) external view returns (address[] memory) {
        return _policies[target][selector];
    }

    function getPolicyParameterNames(address target, bytes4 selector, address policy)
        external view returns (bytes32[] memory)
    { return _parameterNames[target][selector][policy]; }

    function policyVersion(address target) external pure returns (uint64) { return 1; }
    function policyVersionLabel(address) external pure returns (string memory) { return "atelier"; }
    function labelPolicyVersion(address, string calldata) external pure {}
    function policyDescriptor(address, bytes4) external pure returns (bytes32) { return bytes32(0); }
    function setActive(address, bytes4, bool) external pure {}
    function isActive(address, bytes4) external pure returns (bool) { return true; }
    function scopeOf(address) external pure returns (bytes4[] memory) { return new bytes4[](0); }
    function setDefaultAllow(bool) external pure {}

    /// @dev The workshop does NOT carry the per-TARGET rule (an extension of the real manager, read at lines 164
    ///      and 267): the three functions below keep the interface CONTRACT without imitating the
    ///      table. This twin has only one rule, GLOBAL, set in the constructor.
    function setTargetDefaultAllow(address, bool, bool) external pure {}
    function getTargetDefaultAllow(address) external pure returns (bool, bool) { return (false, false); }
    function isAttached(address target) external view returns (bool) { return _attached[target]; }

    /// @dev The evaluation WITHOUT writes (read contracts/PolicyManager.sol line 172, word for word:
    ///      the SAME chain traversal, without `postRun`). The witness does not use it yet; the interface
    ///      requires it, and a piece that does not fulfil its contract must not pretend to.
    function check(Payload calldata payload) external view {
        address target = msg.sender;
        if (!_attached[target]) revert TargetNotAttached(target);
        address[] memory list = _policies[target][payload.selector];
        if (list.length == 0) {
            // the workshop does NOT carry the per-selector suspension (a rule of the real manager that the
            // witness need not imitate here): only the empty chain falls back to the default.
            _defaultRule(target);
            return;
        }
        Parameter[] memory extracted = _extract(payload);
        for (uint256 i; i < list.length; ++i) {
            bytes[] memory values = _values(target, payload.selector, list[i], extracted);
            try IPolicy(list[i]).run(payload.sender, target, payload.selector, values, payload.context) returns (
                IPolicy.PolicyResult r
            ) {
                if (r == IPolicy.PolicyResult.Allowed) return;
            } catch (bytes memory err) {
                _refuse(payload.selector, list[i], err);
            }
        }
        _defaultRule(target);
    }

    // ── run: the same semantics as the real manager, read side by side ──
    function run(Payload calldata payload) external {
        address target = msg.sender;
        if (!_attached[target]) revert TargetNotAttached(target);
        address[] memory list = _policies[target][payload.selector];
        if (list.length == 0) {
            _defaultRule(target);
            emit PolicyRunComplete(payload.sender, target, payload.selector, 1);
            return;
        }
        Parameter[] memory extracted = _extract(payload);
        for (uint256 i; i < list.length; ++i) {
            address policy = list[i];
            bytes[] memory values = _values(target, payload.selector, policy, extracted);
            try IPolicy(policy).run(payload.sender, target, payload.selector, values, payload.context) returns (
                IPolicy.PolicyResult r
            ) {
                try IPolicy(policy).postRun(payload.sender, target, payload.selector, values, payload.context) {}
                catch (bytes memory err) {
                    revert PolicyPostRunError(payload.selector, policy, err);
                }
                if (r == IPolicy.PolicyResult.Allowed) {
                    emit PolicyRunComplete(payload.sender, target, payload.selector, 1);
                    return;
                }
            } catch (bytes memory err) {
                _refuse(payload.selector, policy, err);
            }
        }
        _defaultRule(target);
        emit PolicyRunComplete(payload.sender, target, payload.selector, 1);
    }

    // ── internal (the same shape as the real manager) ──
    function _add(address target, bytes4 selector, address policy, bytes32[] calldata parameterNames, uint256 position)
        private
    {
        require(policy != address(0), "atelier: zero policy");
        address[] storage list = _policies[target][selector];
        list.push(policy);
        for (uint256 j = list.length - 1; j > position; --j) list[j] = list[j - 1];
        list[position] = policy;
        _parameterNames[target][selector][policy] = parameterNames;
        IPolicy(policy).onInstall(selector);
        emit PolicyAdded(target, selector, policy, position);
    }

    function _defaultRule(address) private view {
        // the default RULE, word for word from the real manager (contracts/PolicyManager.sol line 266):
        // a refusal that NAMES (PolicyRunRejected, the interface's error), never a local reason.
        if (!_defaultAllow) {
            revert PolicyRunRejected(bytes4(0), address(0), "no policy allowed the action and default is reject");
        }
    }

    function _extract(Payload calldata payload) private view returns (Parameter[] memory extracted) {
        address extractor = _extractor[payload.selector];
        if (extractor == address(0)) return extracted;
        try IExtractor(extractor).extract(payload) returns (Parameter[] memory p) {
            extracted = p;
        } catch (bytes memory err) {
            revert ExtractorError(payload.selector, extractor, err);
        }
    }

    function _values(address target, bytes4 selector, address policy, Parameter[] memory extracted)
        private view returns (bytes[] memory values)
    {
        bytes32[] storage names = _parameterNames[target][selector][policy];
        uint256 n = names.length;
        values = new bytes[](n);
        if (n == 0) return values;
        uint256 found;
        for (uint256 i; i < extracted.length; ++i) {
            for (uint256 j; j < n; ++j) {
                if (extracted[i].name == names[j]) {
                    values[j] = extracted[i].value;
                    ++found;
                    break;
                }
            }
            if (found == n) return values;
        }
        revert InvalidConfiguration("missing policy parameters");
    }

    function _refuse(bytes4 selector, address policy, bytes memory err) private pure {
        // the REAL manager's loop, word for word (contracts/PolicyManager.sol line 304): calldata
        // slices do not work on a memory copy, so the head is read by hand.
        if (err.length >= 4 && bytes4(err) == IPolicy.PolicyRejected.selector) {
            bytes memory data = new bytes(err.length - 4);
            for (uint256 i = 4; i < err.length; ++i) {
                data[i - 4] = err[i];
            }
            revert PolicyRunRejected(selector, policy, abi.decode(data, (string)));
        }
        revert PolicyRunError(selector, policy, err);
    }
}

/// @title AtelierRequiredChecksPolicy / AtelierEnvelopeBindingPolicy / AtelierIdentityGatedPolicy
/// @notice The pack's first three policies, workshop TWINS under the OZ4 remapping for the one measured
///         reason: their `run` does not change by a word (the body is copied from the real file, read at the
///         source), their STRUCTURES are those of `ComplianceTypes` (the context decodes the same way),
///         their REASONS are the pack's. What is twinned: `onlyPolicyEngine` becomes a
///         simple comparison (the real manager is OZ5; the workshop is faithful to it in the step, not in the
///         library). The binding `commitment`, the expected order, the refusal: word for word.
contract AtelierRequiredChecksPolicy {
    enum PolicyResult { None, Allowed, Continue }
    error PolicyRejected(string reason);

    mapping(address => bytes32[]) private _required;
    mapping(address => string[]) private _requiredCodes;
    address public owner;
    address public immutable policyEngine;

    struct Sig {
        bytes16 uetr;
        string checkCode;
        bool verdict;
        bytes32 canonicalDataHash;
        bytes32 policyRef;
        uint256 timestamp;
    }

    struct Item {
        uint8 kind;
        bytes32 orgId;
        Sig sig;
        bytes32 r;
        bytes32 s;
        bytes32 qx;
        bytes32 qy;
    }

    modifier onlyOwner() { require(msg.sender == owner, "atelier: not owner"); _; }
    modifier onlyPolicyEngine() { require(msg.sender == policyEngine, "atelier: not engine"); _; }

    constructor(address engine, address initialOwner) {
        require(engine != address(0) && initialOwner != address(0), "required-checks: zero arg");
        policyEngine = engine;
        owner = initialOwner;
    }

    function setRequiredChecks(address target, string[] calldata codes) external onlyOwner {
        delete _required[target];
        delete _requiredCodes[target];
        for (uint256 i; i < codes.length; ++i) {
            _required[target].push(keccak256(bytes(codes[i])));
            _requiredCodes[target].push(codes[i]);
        }
    }

    function requiredChecks(address target) external view returns (string[] memory) { return _requiredCodes[target]; }

    function onInstall(bytes4) external view onlyPolicyEngine {}
    function onUninstall(bytes4) external view onlyPolicyEngine {}
    // solhint-disable-next-line no-empty-blocks
    function postRun(address, address, bytes4, bytes[] calldata, bytes calldata) external {}

    function run(address, address subject, bytes4, bytes[] calldata, bytes calldata context)
        external view returns (PolicyResult)
    {
        bytes32[] storage req = _required[subject];
        if (req.length == 0) return PolicyResult.Continue;
        if (context.length == 0) revert PolicyRejected("RequiredChecksPolicy: no compliance checks supplied");
        Item[] memory items = abi.decode(context, (Item[]));
        for (uint256 i; i < req.length; ++i) {
            bool found = false;
            for (uint256 j; j < items.length; ++j) {
                // A `kind = 2` item is a ZK proof, NOT signed: it never stands in for a required signed check.
                if (items[j].kind != 2 && items[j].sig.verdict && keccak256(bytes(items[j].sig.checkCode)) == req[i]) {
                    found = true;
                    break;
                }
            }
            if (!found) {
                revert PolicyRejected(string.concat("RequiredChecksPolicy: missing required check ", _requiredCodes[subject][i]));
            }
        }
        return PolicyResult.Continue;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) { return interfaceId == 0x01ffc9a7; }
}

contract AtelierEnvelopeBindingPolicy {
    enum PolicyResult { None, Allowed, Continue }
    error PolicyRejected(string reason);
    error BadConfig(string what);

    struct Sig {
        bytes16 uetr;
        string checkCode;
        bool verdict;
        bytes32 canonicalDataHash;
        bytes32 policyRef;
        uint256 timestamp;
    }

    struct Item {
        uint8 kind;
        bytes32 orgId;
        Sig sig;
        bytes32 r;
        bytes32 s;
        bytes32 qx;
        bytes32 qy;
    }

    struct Config {
        bool enabled;
        uint32 ttl;
        uint32 skew;
        bool singleUse;
    }

    bytes32 public constant BINDING_DOMAIN = keccak256("LegBinding/v2");
    /// @dev Workshop extension (work package 3, 2026-10-18), ABSENT from the pack: binding to an amount RANGE.
    ///      Compliance judges the parties, the asset and a value bound, not the exact market result.
    ///      The signed `policyRef` carries (min << 128 | max); the transfer amount must be within [min, max].
    bytes32 public constant BINDING_RANGE_DOMAIN = keccak256("LegBinding/range/v1");

    address public owner;
    address public immutable policyEngine;
    mapping(address target => Config) private _cfg;
    mapping(address target => bool) private _range;
    mapping(bytes32 nullifier => bool) private _consumed;

    modifier onlyOwner() { require(msg.sender == owner, "atelier: not owner"); _; }
    modifier onlyPolicyEngine() { require(msg.sender == policyEngine, "atelier: not engine"); _; }

    constructor(address engine, address initialOwner) {
        require(engine != address(0) && initialOwner != address(0), "leg-binding: zero arg");
        policyEngine = engine;
        owner = initialOwner;
    }

    function setBinding(address target, uint32 ttl, uint32 skew, bool singleUse) external onlyOwner {
        _setBinding(target, ttl, skew, singleUse);
        _range[target] = false;
    }

    function _setBinding(address target, uint32 ttl, uint32 skew, bool singleUse) private {
        if (target == address(0)) revert BadConfig("zero target");
        if (ttl == 0) revert BadConfig("ttl 0 would refuse every proof");
        if (skew > 300) revert BadConfig("skew > 300s");
        _cfg[target] = Config(true, ttl, skew, singleUse);
    }

    /// @notice Same setting as `setBinding`, in RANGE mode: the attestation is bound to (min, max) of the
    ///         amount, not to the exact amount. Replay is refused by (uetr, from, to), whatever the amount.
    function setRangeBinding(address target, uint32 ttl, uint32 skew, bool singleUse) external onlyOwner {
        _setBinding(target, ttl, skew, singleUse);
        _range[target] = true;
    }

    function isRange(address target) external view returns (bool) { return _range[target]; }

    /// @notice The fingerprint the signer binds in range mode, and the value of `policyRef` to sign.
    function rangeRef(uint128 minAmount, uint128 maxAmount) external pure returns (bytes32) {
        return bytes32((uint256(minAmount) << 128) | uint256(maxAmount));
    }

    function rangeCommitment(
        bytes16 uetr,
        address from,
        address to,
        bytes32 policyRef,
        address asset,
        string calldata checkCode
    ) external pure returns (bytes32) {
        return keccak256(abi.encode(BINDING_RANGE_DOMAIN, uetr, from, to, policyRef, asset, checkCode));
    }

    function clearBinding(address target) external onlyOwner { delete _cfg[target]; }

    function binding(address target) external view returns (Config memory) { return _cfg[target]; }

    function isConsumed(bytes32 key) external view returns (bool) { return _consumed[key]; }

    function commitment(bytes16 uetr, address from, address to, uint256 amount, address asset, string calldata checkCode)
        external pure returns (bytes32)
    {
        return keccak256(abi.encode(BINDING_DOMAIN, uetr, from, to, amount, asset, checkCode));
    }

    function nullifier(address subject, bytes16 uetr, address from, address to, uint256 amount)
        external pure returns (bytes32)
    {
        return _legNullifier(subject, uetr, from, to, amount);
    }

    function onInstall(bytes4) external view onlyPolicyEngine {}
    function onUninstall(bytes4) external view onlyPolicyEngine {}

    function postRun(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external onlyPolicyEngine
    {
        Config memory c = _cfg[subject];
        if (!c.enabled || !c.singleUse) return;
        if (parameters.length != 3) {
            revert PolicyRejected("LegBindingPolicy: expected 3 parameters (from,to,amount) - installed without its names");
        }
        _consumed[_legNullifier(
            subject,
            _uetrOf(context),
            abi.decode(parameters[0], (address)),
            abi.decode(parameters[1], (address)),
            _nullAmount(subject, parameters)
        )] = true;
    }

    /// @dev The leg fields, grouped in a single memory pointer to fit under the OZ4 remapping of the
    ///      `lz` profile (via_ir = false, a foundry.toml decision): `run` overflowed the stack at the
    ///      fingerprint comparison (Stack too deep, line 497 before the rework). The verification of an item
    ///      moves to `_verifyItem`, whose frame alone carries the `abi.encode`. The step and the refusal
    ///      reasons are the pack's, word for word.
    struct _Leg {
        bytes16 uetr;
        address from;
        address to;
        uint256 amount;
        address subject;
        uint32 skew;
        uint32 ttl;
        bool range;
    }

    function run(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external view returns (PolicyResult)
    {
        Config memory c = _cfg[subject];
        if (!c.enabled) return PolicyResult.Continue;
        if (parameters.length != 3) {
            revert PolicyRejected("LegBindingPolicy: expected 3 parameters (from,to,amount) - installed without its names");
        }
        if (context.length == 0) revert PolicyRejected("LegBindingPolicy: no compliance proof supplied");
        Item[] memory items = abi.decode(context, (Item[]));
        if (items.length == 0) revert PolicyRejected("LegBindingPolicy: empty compliance proof");

        _Leg memory g = _leg(parameters, subject, items[0].sig.uetr, c);
        g.range = _range[subject];
        for (uint256 i; i < items.length; ++i) {
            if (items[i].kind == 2) continue; // the ZK proof item (AtelierZkSanctionsPolicy) has its own policy
            _verifyItem(items[i].sig, g);
        }
        _notReplayed(c.singleUse, g);
        return PolicyResult.Continue;
    }

    /// @dev Decoding the three arguments moves to its own frame: `run` still overflowed the stack
    ///      at the nullifier call (line 509 before the rework) under the OZ4 remapping (via_ir = false). The heavy
    ///      locals (from, to, amount, uetr) no longer live in `run`, since the legacy codegen does not free
    ///      a function-scoped local before the end of the block.
    function _leg(bytes[] calldata parameters, address subject, bytes16 uetr, Config memory c)
        private pure returns (_Leg memory)
    {
        return _Leg(
            uetr,
            abi.decode(parameters[0], (address)),
            abi.decode(parameters[1], (address)),
            abi.decode(parameters[2], (uint256)),
            subject,
            c.skew,
            c.ttl,
            false
        );
    }

    function _notReplayed(bool singleUse, _Leg memory g) private view {
        if (singleUse && _consumed[_legNullifier(g.subject, g.uetr, g.from, g.to, g.range ? 0 : g.amount)]) {
            revert PolicyRejected("LegBindingPolicy: proof already used");
        }
    }

    function _verifyItem(Sig memory s, _Leg memory g) private view {
        if (s.uetr != g.uetr) revert PolicyRejected("LegBindingPolicy: items disagree on the uetr");
        if (!s.verdict) revert PolicyRejected("LegBindingPolicy: a check carries a negative verdict");
        if (s.timestamp > uint256(block.timestamp) + g.skew) revert PolicyRejected("LegBindingPolicy: proof timestamp is ahead of the block");
        if (s.timestamp + g.ttl < block.timestamp) revert PolicyRejected("LegBindingPolicy: proof is stale");
        if (g.range) {
            _verifyRange(s, g);
            return;
        }
        if (s.canonicalDataHash != keccak256(abi.encode(BINDING_DOMAIN, g.uetr, g.from, g.to, g.amount, g.subject, s.checkCode))) {
            revert PolicyRejected("LegBindingPolicy: proof is not bound to this transfer");
        }
    }

    function _nullAmount(address subject, bytes[] calldata parameters) private view returns (uint256) {
        return _range[subject] ? 0 : abi.decode(parameters[2], (uint256));
    }

    /// @dev Range mode: the fingerprint binds the parties and the signed range, the amount must fit within it.
    function _verifyRange(Sig memory s, _Leg memory g) private pure {
        if (s.canonicalDataHash != keccak256(abi.encode(BINDING_RANGE_DOMAIN, g.uetr, g.from, g.to, s.policyRef, g.subject, s.checkCode))) {
            revert PolicyRejected("LegBindingPolicy: proof is not bound to this transfer");
        }
        uint256 ref = uint256(s.policyRef);
        if (g.amount < (ref >> 128) || g.amount > (ref & type(uint128).max)) {
            revert PolicyRejected("LegBindingPolicy: amount outside the attested range");
        }
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) { return interfaceId == 0x01ffc9a7; }

    function _legNullifier(address subject, bytes16 uetr, address from, address to, uint256 amount)
        private pure returns (bytes32)
    {
        return keccak256(abi.encode(subject, uetr, from, to, amount));
    }

    function _uetrOf(bytes calldata context) private pure returns (bytes16) {
        Item[] memory items = abi.decode(context, (Item[]));
        return items[0].sig.uetr;
    }
}

contract AtelierIdentityGatedPolicy {
    enum PolicyResult { None, Allowed, Continue }
    error PolicyRejected(string reason);

    struct Config {
        bool enabled;
        bytes32 credentialType;
    }

    address public owner;
    address public immutable policyManager;
    IAtelierIdentity public immutable identityRegistry;
    IAtelierCredential public immutable credentialRegistry;

    mapping(address target => Config) private _cfg;
    mapping(address target => mapping(address account => bool)) private _exempt;

    modifier onlyOwner() { require(msg.sender == owner, "atelier: not owner"); _; }
    modifier onlyPolicyManager() { require(msg.sender == policyManager, "atelier: not manager"); _; }

    constructor(address manager, address initialOwner, IAtelierIdentity ids_, IAtelierCredential creds_) {
        require(manager != address(0) && initialOwner != address(0), "identity-gated: zero arg");
        require(address(ids_) != address(0) && address(creds_) != address(0), "identity-gated: zero registry");
        policyManager = manager;
        owner = initialOwner;
        identityRegistry = ids_;
        credentialRegistry = creds_;
    }

    function setGate(address target, bytes32 credentialType) external onlyOwner {
        _cfg[target] = Config({enabled: true, credentialType: credentialType});
    }

    function clearGate(address target) external onlyOwner { delete _cfg[target]; }

    function gate(address target) external view returns (Config memory) { return _cfg[target]; }

    function setExempt(address target, address account, bool exempt) external onlyOwner {
        _exempt[target][account] = exempt;
    }

    function isExempt(address target, address account) external view returns (bool) { return _exempt[target][account]; }

    function onInstall(bytes4) external view onlyPolicyManager {}
    function onUninstall(bytes4) external view onlyPolicyManager {}
    function postRun(address, address, bytes4, bytes[] calldata, bytes calldata) external {}

    function run(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata)
        external view returns (PolicyResult)
    {
        Config memory c = _cfg[subject];
        if (!c.enabled) return PolicyResult.Continue;
        if (parameters.length < 2) {
            revert PolicyRejected("IdentityGatedPolicy: expected parameters (from,to) - installed without its names");
        }
        _require(subject, abi.decode(parameters[0], (address)), c.credentialType, "originator");
        _require(subject, abi.decode(parameters[1], (address)), c.credentialType, "beneficiary");
        return PolicyResult.Continue;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) { return interfaceId == 0x01ffc9a7; }

    function _require(address subject, address account, bytes32 credentialType, string memory side) private view {
        if (_exempt[subject][account]) return;
        bytes32 ccid = identityRegistry.getIdentity(account);
        if (ccid == bytes32(0)) revert PolicyRejected(string.concat("IdentityGatedPolicy: ", side, " has no identity"));
        if (!credentialRegistry.validate(ccid, credentialType)) {
            revert PolicyRejected(string.concat("IdentityGatedPolicy: ", side, " has no valid credential"));
        }
    }
}
