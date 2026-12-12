// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {AtelierPolicyManager} from "./AtelierPolicies.sol";
import {VleiAttestationPolicy} from "./VleiAttestationPolicy.sol";

/// @title PoseVlei
/// @notice Installs the vLEI policy on a corridor wrapper: deployment, verifier, configuration, installation at the end of the
///         list (after requirements, binding, validator and sanctions) on `transfer` and `transferFrom`. Reversible action:
///         `retirer()` takes it out of the list. The deployer (`msg.sender`) owns the manager and the policy;
///         no multisig action is required. One chain per call. Simulate first (`--sender`), then `--broadcast`.
///         Sepolia: `--legacy --gas-estimate-multiplier 900`; Arbitrum: without `--legacy`.
///
///         Env of `poser()`: MANAGER, WRAP, SIDE (0 = from, the source; 1 = to, the arrival), ROLE_MASK (bit 1 << role: OOR = 2,
///         ECR = 4, agent = 8), MAX_AGE (seconds), ROOT_AID (keccak256 of the AID of the pinned root), TERMS_HASH (fingerprint of the reliance
///         terms document), ALLOCATION (1 to 4), DISPUTE_REF (fingerprint of the dispute reference), VLEI_VERIFIER (address
///         of the attester, never its key), CONDUIT (optional: an infrastructure address that is not screened).
///
///         The redeploy under a new root, run by test-layerzero/run-step.mjs, one broadcast per function, both
///         broadcasting as SIGNER (Sepolia and Arbitrum Sepolia only):
///         - `deployPolicy()`: one CREATE, `new VleiAttestationPolicy(<manager of NEW_WRAP>, SIGNER)`, then
///           `POSE VLEI_POLICY=<address>`. It configures nothing.
///         - `configurePolicy()`: the model's configuration (MODEL_POLICY.configOf(MODEL_WRAP), enabled) set on NEW_POLICY
///           for NEW_WRAP with the root replaced by keccak256 of the rootAid of vlei/sorties/config-verificateur.json,
///           refused if it equals the model's; each VERIFIERS entry registered; each CONDUITS pair mapped; NEW_POLICY
///           appended last on `transfer` and `transferFrom` with the model's parameter names, only while NEW_WRAP's list
///           is MODEL_WRAP's up to that position. It sends only what differs: a rerun sends nothing.
///         Both take NEW_WRAP only as MODEL_WRAP's twin: its underlying(), name(), symbol() and decimals() answer
///         MODEL_WRAP's bytes and its owner() is SIGNER. Another wrapper on the same manager (the live reception wrapper
///         is one) would otherwise receive the new policy. `configurePolicy()` takes a CONDUITS pair only when the old
///         address names MODEL_WRAP through a conduit getter (policyWrapper() on an adapter, wrapper() on a return
///         receiver, wrapperSgd() on the arrival composer) and the new one names NEW_WRAP through that same getter; an
///         old address is named in one pair only.
///         `configurePolicy()` takes NEW_POLICY only when it is not MODEL_POLICY, SIGNER created it (a CREATE address of
///         SIGNER) and its runtime code, without the CBOR metadata trace the compiler appends, is MODEL_POLICY's without
///         its trace: anyone can deploy a contract that answers owner() SIGNER and policyManager() the manager, and once
///         appended its run() would decide every transfer of NEW_WRAP; a genuine policy another account created could
///         hold a verifier or a conduit it planted before handing the policy to SIGNER.
///         Both refuse a SIGNER that holds code (an EIP-7702 delegation designator or a contract's code): its address
///         would then run code that others may call, not only sign with its key.
///         The model wrapper and the old policy are only read: the old policy belongs to another account. Every value
///         comes from a getter or from the root file. The policyManager() of MODEL_WRAP, NEW_WRAP and MODEL_POLICY is
///         read by its signature with a static call: no answer, or a word wider than an address, is refused naming the
///         variable. Each refusal reverts before any write and names what it refused, never the text of a variable:
///         every variable, `poser()`'s and `retirer()`'s included, is read only after vm.envExists (a value that is not
///         valid UTF-8 reads as unset), as text, and parsed in plain Solidity before any other cheatcode sees it (an
///         address 0x and 40 hex digits, a fingerprint 0x and 64, a number decimal digits or 0x and up to 64 hex
///         digits); VERIFIERS and CONDUITS are split and each part checked the same way.
///
///         Env of both: SIGNER (the owner of the manager, the address that signs), MODEL_WRAP (the predecessor wrapper),
///         MODEL_POLICY (the predecessor vLEI policy, last in MODEL_WRAP's lists), NEW_WRAP (the successor wrapper:
///         MODEL_WRAP's twin, owned by SIGNER, on the model's manager). Env of `configurePolicy()` also: NEW_POLICY
///         (created and owned by SIGNER, on the same manager, MODEL_POLICY's code at another address), VERIFIERS
///         (addresses joined by commas, each a verifier of MODEL_POLICY; empty is refused), CONDUITS (`old:new` address
///         pairs joined by commas, each old a conduit of MODEL_POLICY for MODEL_WRAP, each new its successor for
///         NEW_WRAP; empty maps nothing).
contract PoseVlei is Script {
    bytes4 private constant SEL_TRANSFER = 0xa9059cbb;
    bytes4 private constant SEL_TRANSFER_FROM = 0x23b872dd;
    uint256 private constant SEPOLIA = 11155111;
    uint256 private constant ARBITRUM_SEPOLIA = 421614;
    /// The verifier configuration of the re-issued test ecosystem: its rootAid is the root the new policy pins.
    string private constant ROOT_FILE = "vlei/sorties/config-verificateur.json";

    /// The redeploy's inputs, checked by `_model()`.
    struct Model {
        address signer;
        address modelWrap;
        address modelPolicy;
        address newWrap;
        AtelierPolicyManager manager; // the manager of MODEL_WRAP, of MODEL_POLICY and of NEW_WRAP
    }

    /// What `configurePolicy()` sends: only what differs from the chain.
    struct Plan {
        address signer;
        address newWrap;
        VleiAttestationPolicy policy;
        AtelierPolicyManager manager;
        address[] verifiers; // to register
        address[] conduits; // to set for NEW_WRAP
        bool config; // whether setConfig is sent
        VleiAttestationPolicy.Config c; // the model's configuration with the new root
        bool[2] append; // transfer, transferFrom
        bytes32[][2] names; // the model's parameter names, per selector
        uint256 writes;
    }

    function poser() external {
        AtelierPolicyManager mgr = AtelierPolicyManager(_address("MANAGER"));
        address wrap = _address("WRAP");
        uint8 side = uint8(_number("SIDE"));
        uint8 roleMask = uint8(_number("ROLE_MASK"));
        uint32 maxAge = uint32(_number("MAX_AGE"));
        bytes32 root = _fingerprint("ROOT_AID");
        bytes32 termsHash = _fingerprint("TERMS_HASH");
        uint8 allocation = uint8(_number("ALLOCATION"));
        bytes32 disputeRef = _fingerprint("DISPUTE_REF");
        address verifier = _address("VLEI_VERIFIER");
        address conduit; // optional: unset or empty, no conduit
        if (bytes(_text("CONDUIT")).length != 0) conduit = _address("CONDUIT");

        bytes32[] memory leg = new bytes32[](3);
        leg[0] = keccak256("from");
        leg[1] = keccak256("to");
        leg[2] = keccak256("amount");
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];

        vm.startBroadcast();
        VleiAttestationPolicy pol = new VleiAttestationPolicy(address(mgr), msg.sender);
        pol.setVerifier(verifier, true);
        pol.setConfig(wrap, side, maxAge, roleMask, root, termsHash, allocation, disputeRef);
        if (conduit != address(0)) pol.setConduit(wrap, conduit, true);
        for (uint256 i; i < 2; ++i) {
            mgr.addPolicy(wrap, sels[i], address(pol), leg);
        }
        vm.stopBroadcast();
        console2.log(string.concat("POSE VleiAttestationPolicy=", vm.toString(address(pol))));
    }

    /// @notice Takes the policy out of the wrapper's list (both selectors). Env: MANAGER, WRAP, POLICY.
    function retirer() external {
        AtelierPolicyManager mgr = AtelierPolicyManager(_address("MANAGER"));
        address wrap = _address("WRAP");
        address pol = _address("POLICY");
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];
        vm.startBroadcast();
        for (uint256 i; i < 2; ++i) {
            mgr.removePolicy(wrap, sels[i], pol);
        }
        vm.stopBroadcast();
        console2.log(string.concat("REMOVED VleiAttestationPolicy=", vm.toString(pol)));
    }

    /// @notice Creates the successor vLEI policy on the model's manager, owned by SIGNER. One broadcast, one CREATE.
    function deployPolicy() external {
        Model memory m = _model();
        vm.startBroadcast(m.signer);
        VleiAttestationPolicy pol = new VleiAttestationPolicy(address(m.manager), m.signer);
        vm.stopBroadcast();
        console2.log(string.concat("POSE VLEI_POLICY=", vm.toString(address(pol))));
    }

    /// @notice Sets NEW_POLICY for NEW_WRAP as the model is set, under the new root, then appends it. One broadcast,
    ///         holding only what differs from the chain.
    function configurePolicy() external {
        Plan memory p = _plan();
        if (p.writes == 0) {
            console2.log("configurePolicy: NEW_POLICY already holds the model's configuration and its place, nothing to send");
            return;
        }
        vm.startBroadcast(p.signer);
        for (uint256 i; i < p.verifiers.length; ++i) {
            p.policy.setVerifier(p.verifiers[i], true);
        }
        if (p.config) {
            VleiAttestationPolicy.Config memory c = p.c;
            p.policy.setConfig(p.newWrap, c.side, c.maxAge, c.roleMask, c.rootAid, c.termsHash, c.allocation, c.disputeRef);
        }
        for (uint256 i; i < p.conduits.length; ++i) {
            p.policy.setConduit(p.newWrap, p.conduits[i], true);
        }
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];
        for (uint256 k; k < 2; ++k) {
            if (p.append[k]) p.manager.addPolicy(p.newWrap, sels[k], address(p.policy), p.names[k]);
        }
        vm.stopBroadcast();
        console2.log(string.concat("configurePolicy: ", vm.toString(p.writes), " transaction(s) from SIGNER in this broadcast"));
    }

    // ── the redeploy's checks: static reads only, every refusal before any write ─────────────────────────────

    /// The chain, SIGNER, the model and NEW_WRAP: SIGNER holds no code, MODEL_POLICY is last in MODEL_WRAP's lists, the
    /// three share one manager, SIGNER owns it, and NEW_WRAP is MODEL_WRAP's twin, owned by SIGNER.
    function _model() internal view returns (Model memory m) {
        if (block.chainid != SEPOLIA && block.chainid != ARBITRUM_SEPOLIA) {
            revert(string.concat("PoseVlei: chain ", vm.toString(block.chainid), " is outside the corridor (11155111, 421614)"));
        }
        m.signer = _address("SIGNER");
        uint256 held = m.signer.code.length;
        if (held != 0) {
            revert(
                string.concat(
                    "PoseVlei: SIGNER ", vm.toString(m.signer), " holds code (", vm.toString(held), " bytes: an EIP-7702 delegation or a contract's code); it must be an account without code"
                )
            );
        }
        m.modelWrap = _contract("MODEL_WRAP");
        m.modelPolicy = _contract("MODEL_POLICY");
        m.newWrap = _contract("NEW_WRAP");
        if (m.newWrap == m.modelWrap) revert("PoseVlei: NEW_WRAP is MODEL_WRAP");

        address manager = _manager(m.modelWrap, "MODEL_WRAP");
        if (manager == address(0)) revert("PoseVlei: MODEL_WRAP has no manager");
        m.manager = AtelierPolicyManager(manager);
        address newManager = _manager(m.newWrap, "NEW_WRAP");
        if (newManager == address(0)) revert("PoseVlei: NEW_WRAP has no manager");
        if (newManager != manager) {
            revert(
                string.concat(
                    "PoseVlei: NEW_WRAP's manager ", vm.toString(newManager), " is not MODEL_WRAP's manager ", vm.toString(manager)
                )
            );
        }
        _isLast(m, SEL_TRANSFER, "transfer");
        _isLast(m, SEL_TRANSFER_FROM, "transferFrom");
        if (_manager(m.modelPolicy, "MODEL_POLICY") != manager) {
            revert("PoseVlei: MODEL_POLICY's manager is not MODEL_WRAP's manager");
        }
        address managerOwner = m.manager.owner();
        if (managerOwner != m.signer) {
            revert(
                string.concat(
                    "PoseVlei: SIGNER ", vm.toString(m.signer), " is not the owner of the manager (", vm.toString(managerOwner), ")"
                )
            );
        }
        _twin(m);
    }

    /// NEW_WRAP must be MODEL_WRAP's twin, owned by SIGNER: its underlying(), name(), symbol() and decimals() answer
    /// MODEL_WRAP's bytes. Another wrapper on the same manager (the live reception wrapper is one) passes every other
    /// check and would receive the new policy.
    function _twin(Model memory m) internal view {
        string[4] memory getters = ["underlying()", "name()", "symbol()", "decimals()"];
        for (uint256 i; i < getters.length; ++i) {
            bytes memory query = abi.encodeWithSignature(getters[i]);
            (bool modelOk, bytes memory modelAnswer) = m.modelWrap.staticcall(query);
            if (!modelOk) revert(string.concat("PoseVlei: MODEL_WRAP answers no ", getters[i]));
            (bool ok, bytes memory answer) = m.newWrap.staticcall(query);
            if (!ok || keccak256(answer) != keccak256(modelAnswer)) {
                revert(
                    string.concat(
                        "PoseVlei: NEW_WRAP ", vm.toString(m.newWrap), " is not MODEL_WRAP's twin: its ", getters[i], " differs from MODEL_WRAP's"
                    )
                );
            }
        }
        (bool answered, address newOwner) = _addressAnswer(m.newWrap, "owner()");
        if (!answered) revert(string.concat("PoseVlei: NEW_WRAP ", vm.toString(m.newWrap), " answers no owner()"));
        if (newOwner != m.signer) {
            revert(
                string.concat(
                    "PoseVlei: SIGNER ", vm.toString(m.signer), " is not the owner of NEW_WRAP ", vm.toString(m.newWrap), " (owner ", vm.toString(newOwner), ")"
                )
            );
        }
    }

    /// MODEL_POLICY must be the last entry of MODEL_WRAP's list for `sel`.
    function _isLast(Model memory m, bytes4 sel, string memory selName) internal view {
        address[] memory list = m.manager.getPolicies(m.modelWrap, sel);
        if (list.length == 0 || list[list.length - 1] != m.modelPolicy) {
            revert(
                string.concat(
                    "PoseVlei: MODEL_POLICY ", vm.toString(m.modelPolicy), " is not the last entry of MODEL_WRAP's ", selName, " list"
                )
            );
        }
    }

    /// What configurePolicy() sends, once every input has passed.
    function _plan() internal view returns (Plan memory p) {
        Model memory m = _model();
        p.signer = m.signer;
        p.newWrap = m.newWrap;
        p.manager = m.manager;
        p.policy = VleiAttestationPolicy(_contract("NEW_POLICY"));
        if (address(p.policy) == m.modelPolicy) revert("PoseVlei: NEW_POLICY is MODEL_POLICY");
        _createdBySigner(address(p.policy), m.signer);
        (bool answered, address newPolicyManager) = _addressAnswer(address(p.policy), "policyManager()");
        if (!answered) revert(string.concat("PoseVlei: NEW_POLICY ", vm.toString(address(p.policy)), " answers no policyManager()"));
        if (newPolicyManager != address(m.manager)) revert("PoseVlei: NEW_POLICY's manager is not NEW_WRAP's manager");
        address policyOwner;
        (answered, policyOwner) = _addressAnswer(address(p.policy), "owner()");
        if (!answered) revert(string.concat("PoseVlei: NEW_POLICY ", vm.toString(address(p.policy)), " answers no owner()"));
        if (policyOwner != m.signer) {
            revert(
                string.concat("PoseVlei: SIGNER ", vm.toString(m.signer), " does not own NEW_POLICY (owner ", vm.toString(policyOwner), ")")
            );
        }
        _modelCode(address(p.policy), m.modelPolicy);

        VleiAttestationPolicy model = VleiAttestationPolicy(m.modelPolicy);
        p.c = model.configOf(m.modelWrap);
        if (!p.c.enabled) revert("PoseVlei: MODEL_POLICY's configuration for MODEL_WRAP is disabled: nothing to copy");
        bytes32 root = _fileRoot();
        if (root == p.c.rootAid) {
            revert(string.concat("PoseVlei: the root of ", ROOT_FILE, " equals MODEL_POLICY's root: the redeploy needs a new root"));
        }
        p.c.rootAid = root;
        p.config = keccak256(abi.encode(p.policy.configOf(m.newWrap))) != keccak256(abi.encode(p.c));

        p.verifiers = _verifiers(model, p.policy);
        p.conduits = _conduits(m, model, p.policy);
        (p.append[0], p.names[0]) = _slot(m, address(p.policy), SEL_TRANSFER, "transfer");
        (p.append[1], p.names[1]) = _slot(m, address(p.policy), SEL_TRANSFER_FROM, "transferFrom");

        p.writes = p.verifiers.length + p.conduits.length;
        if (p.config) ++p.writes;
        if (p.append[0]) ++p.writes;
        if (p.append[1]) ++p.writes;
    }

    /// NEW_POLICY must be a contract SIGNER created: the CREATE address of SIGNER at one of the nonces it has used, 0
    /// included. A contract another account created, then seeded with its own verifier or a conduit and handed to
    /// SIGNER, answers and carries what a genuine policy does: only its creator tells it apart.
    function _createdBySigner(address policy, address signer) internal view {
        uint256 nonce = vm.getNonce(signer);
        for (uint256 n; n < nonce; ++n) {
            if (vm.computeCreateAddress(signer, n) == policy) return;
        }
        revert(
            string.concat(
                "PoseVlei: NEW_POLICY ", vm.toString(policy), " is not a contract SIGNER ", vm.toString(signer), " created (no CREATE address of SIGNER below its nonce ", vm.toString(nonce), ")"
            )
        );
    }

    /// NEW_POLICY must carry MODEL_POLICY's runtime code, both read without the CBOR metadata trace the compiler appends
    /// (the hash of the compiler's metadata, sources included: there alone this tree's build differs from the
    /// predecessors'). Answers do not tie an address to the model: a look-alike, a proxy, an older version or the
    /// policy with one function more answers owner() and policyManager() as the genuine policy does.
    function _modelCode(address policy, address model) internal view {
        (bool traced, bytes32 code) = _codeWithoutMetadata(policy);
        (bool modelTraced, bytes32 modelCode) = _codeWithoutMetadata(model);
        if (!traced || !modelTraced || code != modelCode) {
            revert(
                string.concat(
                    "PoseVlei: NEW_POLICY ", vm.toString(policy), " does not carry MODEL_POLICY's code (both read without their metadata trace)"
                )
            );
        }
    }

    /// keccak256 of the runtime code at `a` without its CBOR metadata trace, whose length the last two bytes give. A
    /// code shorter than the trace it announces has none: `traced` is then false.
    function _codeWithoutMetadata(address a) internal view returns (bool traced, bytes32 hash) {
        bytes memory code = a.code;
        uint256 n = code.length;
        if (n < 2) return (false, bytes32(0));
        uint256 trace = ((uint256(uint8(code[n - 2])) << 8) | uint256(uint8(code[n - 1]))) + 2;
        if (trace > n) return (false, bytes32(0));
        uint256 length = n - trace;
        assembly ("memory-safe") {
            hash := keccak256(add(code, 32), length)
        }
        traced = true;
    }

    /// keccak256 of the rootAid string of ROOT_FILE.
    function _fileRoot() internal view returns (bytes32) {
        string memory aid = vm.parseJsonString(vm.readFile(ROOT_FILE), ".rootAid");
        if (bytes(aid).length == 0) revert(string.concat("PoseVlei: ", ROOT_FILE, " has an empty rootAid"));
        return keccak256(bytes(aid));
    }

    /// VERIFIERS, each a verifier of the model; returns those NEW_POLICY does not hold yet.
    function _verifiers(VleiAttestationPolicy model, VleiAttestationPolicy policy)
        internal
        view
        returns (address[] memory missing)
    {
        string memory raw = _text("VERIFIERS");
        if (bytes(raw).length == 0) {
            revert("PoseVlei: VERIFIERS is empty: a vLEI policy with no verifier refuses every transfer");
        }
        bytes[] memory parts = _split(bytes(raw), ",");
        address[] memory all = new address[](parts.length);
        uint256 n;
        for (uint256 i; i < parts.length; ++i) {
            address v = _parse("VERIFIERS", parts[i], "the entry", i);
            if (!model.isVerifier(v)) {
                revert(string.concat("PoseVlei: VERIFIERS: ", vm.toString(v), " is not a verifier of MODEL_POLICY"));
            }
            _unique("VERIFIERS", all, i, v);
            all[i] = v;
            if (!policy.isVerifier(v)) ++n;
        }
        missing = new address[](n);
        n = 0;
        for (uint256 i; i < all.length; ++i) {
            if (!policy.isVerifier(all[i])) missing[n++] = all[i];
        }
    }

    /// CONDUITS, `old:new` pairs, each old a conduit of the model for MODEL_WRAP, named in one pair only, and each new
    /// a contract that succeeds it for NEW_WRAP (see `_successor`); returns the new ones NEW_POLICY does not hold yet
    /// for NEW_WRAP. Empty maps nothing.
    function _conduits(Model memory m, VleiAttestationPolicy model, VleiAttestationPolicy policy)
        internal
        view
        returns (address[] memory missing)
    {
        if (!vm.envExists("CONDUITS")) {
            revert("PoseVlei: CONDUITS is required: old:new address pairs joined by commas, possibly empty");
        }
        string memory raw = vm.envString("CONDUITS");
        if (bytes(raw).length == 0) return new address[](0);
        bytes[] memory pairs = _split(bytes(raw), ",");
        address[] memory olds = new address[](pairs.length);
        address[] memory all = new address[](pairs.length);
        uint256 n;
        for (uint256 i; i < pairs.length; ++i) {
            bytes[] memory pair = _split(pairs[i], ":");
            if (pair.length != 2) {
                revert(
                    string.concat("PoseVlei: CONDUITS: the pair at position ", vm.toString(i), " is not an old:new address pair")
                );
            }
            address old = _parse("CONDUITS", pair[0], "the old address of the pair", i);
            address next = _parse("CONDUITS", pair[1], "the new address of the pair", i);
            if (!model.isConduit(m.modelWrap, old)) {
                revert(
                    string.concat("PoseVlei: CONDUITS: ", vm.toString(old), " is not a conduit of MODEL_POLICY for MODEL_WRAP")
                );
            }
            _unique("CONDUITS", olds, i, old);
            olds[i] = old;
            if (next == old) revert(string.concat("PoseVlei: CONDUITS: ", vm.toString(old), " is mapped to itself"));
            if (next.code.length == 0) {
                revert(string.concat("PoseVlei: CONDUITS: the new conduit ", vm.toString(next), " has no code on this chain"));
            }
            _successor(m, old, next);
            _unique("CONDUITS", all, i, next);
            all[i] = next;
            if (!policy.isConduit(m.newWrap, next)) ++n;
        }
        missing = new address[](n);
        n = 0;
        for (uint256 i; i < all.length; ++i) {
            if (!policy.isConduit(m.newWrap, all[i])) missing[n++] = all[i];
        }
    }

    /// One CONDUITS pair: `old` must name MODEL_WRAP through a conduit getter (policyWrapper() on an adapter, wrapper()
    /// on a return receiver, wrapperSgd() on the arrival composer), and `next` must name NEW_WRAP through each getter
    /// by which `old` names MODEL_WRAP. Nothing else ties a new address to the conduit it replaces.
    function _successor(Model memory m, address old, address next) internal view {
        string[3] memory getters = ["policyWrapper()", "wrapper()", "wrapperSgd()"];
        bool named;
        for (uint256 g; g < getters.length; ++g) {
            if (!_names(old, getters[g], m.modelWrap)) continue;
            named = true;
            if (!_names(next, getters[g], m.newWrap)) {
                revert(
                    string.concat(
                        "PoseVlei: CONDUITS: the new conduit ", vm.toString(next), ", the successor of ", vm.toString(old), ", does not name NEW_WRAP through ", getters[g]
                    )
                );
            }
        }
        if (!named) {
            revert(
                string.concat(
                    "PoseVlei: CONDUITS: ", vm.toString(old), " names MODEL_WRAP through none of policyWrapper(), wrapper(), wrapperSgd()"
                )
            );
        }
    }

    /// Whether NEW_POLICY must be appended to NEW_WRAP's list for `sel`, and the model's parameter names. That list must
    /// be MODEL_WRAP's up to MODEL_POLICY's position (NEW_POLICY is then appended), or that followed by NEW_POLICY with
    /// the model's names (nothing is sent). Anything else is refused.
    function _slot(Model memory m, address policy, bytes4 sel, string memory selName)
        internal
        view
        returns (bool append, bytes32[] memory names)
    {
        address[] memory model = m.manager.getPolicies(m.modelWrap, sel);
        address[] memory list = m.manager.getPolicies(m.newWrap, sel);
        uint256 at = model.length - 1; // MODEL_POLICY's position: last, checked by _model()
        bool done = list.length == model.length && list[at] == policy;
        if (!done && list.length != at) {
            revert(
                string.concat(
                    "PoseVlei: NEW_WRAP's ",
                    selName,
                    " list holds ",
                    vm.toString(list.length),
                    " policies; NEW_POLICY goes at position ",
                    vm.toString(at),
                    ", after MODEL_WRAP's first ",
                    vm.toString(at)
                )
            );
        }
        for (uint256 i; i < at; ++i) {
            if (list[i] != model[i]) {
                revert(
                    string.concat("PoseVlei: NEW_WRAP's ", selName, " list differs from MODEL_WRAP's at index ", vm.toString(i))
                );
            }
        }
        names = m.manager.getPolicyParameterNames(m.modelWrap, sel, m.modelPolicy);
        if (done) {
            bytes32[] memory have = m.manager.getPolicyParameterNames(m.newWrap, sel, policy);
            if (keccak256(abi.encode(have)) != keccak256(abi.encode(names))) {
                revert(string.concat("PoseVlei: NEW_POLICY sits last in NEW_WRAP's ", selName, " list with other parameter names than the model's"));
            }
        }
        append = !done;
    }

    /// The text of variable `name`, "" when unset. vm.envExists comes first: it reads a value that is not valid UTF-8
    /// as unset, where vm.envString's error would quote it.
    function _text(string memory name) internal view returns (string memory raw) {
        if (vm.envExists(name)) raw = vm.envString(name);
    }

    /// The text of variable `name`, required: unset or empty, it is refused naming it.
    function _required(string memory name) internal view returns (bytes memory raw) {
        raw = bytes(_text(name));
        if (raw.length == 0) revert(string.concat("PoseVlei: ", name, " is required"));
    }

    /// The address in variable `name`, required, 0x and 40 hex digits read in plain Solidity: forge prints the argument
    /// of any non-env cheatcode in a failed run's trace, and its env parse errors quote a value with an escaped
    /// character (a trailing carriage return); vm.envAddress also took 40 hex digits without 0x. A refusal names the
    /// variable only.
    function _address(string memory name) internal view returns (address) {
        (bool ok, uint256 v) = _hexValue(_required(name), 40, 40);
        if (!ok) revert(string.concat("PoseVlei: ", name, " is not an address (0x and 40 hex digits)"));
        return address(uint160(v));
    }

    /// The fingerprint in variable `name`, required, 0x and 64 hex digits read in plain Solidity.
    function _fingerprint(string memory name) internal view returns (bytes32) {
        (bool ok, uint256 v) = _hexValue(_required(name), 64, 64);
        if (!ok) revert(string.concat("PoseVlei: ", name, " is not a fingerprint (0x and 64 hex digits)"));
        return bytes32(v);
    }

    /// The whole number in variable `name`, required: decimal digits, or 0x and 1 to 64 hex digits, read in plain
    /// Solidity.
    function _number(string memory name) internal view returns (uint256 v) {
        bytes memory raw = _required(name);
        bool ok;
        if (raw.length > 1 && raw[0] == "0" && raw[1] == "x") {
            (ok, v) = _hexValue(raw, 1, 64);
        } else {
            ok = true;
            for (uint256 i; ok && i < raw.length; ++i) {
                uint8 c = uint8(raw[i]);
                ok = c >= 0x30 && c <= 0x39 && v <= (type(uint256).max - (c - 0x30)) / 10;
                if (ok) v = v * 10 + (c - 0x30);
            }
        }
        if (!ok) {
            revert(string.concat("PoseVlei: ", name, " is not a whole number (decimal digits, or 0x and hex digits)"));
        }
    }

    /// `raw` read as 0x and `min` to `max` hex digits (either case), in plain Solidity.
    function _hexValue(bytes memory raw, uint256 min, uint256 max) internal pure returns (bool ok, uint256 v) {
        ok = raw.length >= min + 2 && raw.length <= max + 2 && raw[0] == "0" && raw[1] == "x";
        for (uint256 i = 2; ok && i < raw.length; ++i) {
            uint8 c = uint8(raw[i]);
            uint8 digit;
            if (c >= 0x30 && c <= 0x39) digit = c - 0x30; // 0-9
            else if (c >= 0x61 && c <= 0x66) digit = c - 0x57; // a-f
            else if (c >= 0x41 && c <= 0x46) digit = c - 0x37; // A-F
            else ok = false;
            v = (v << 4) | digit;
        }
        if (!ok) v = 0;
    }

    /// The address in variable `name`, required, with code on this chain.
    function _contract(string memory name) internal view returns (address a) {
        a = _address(name);
        if (a.code.length == 0) {
            revert(string.concat("PoseVlei: ", name, " ", vm.toString(a), " has no code on chain ", vm.toString(block.chainid)));
        }
    }

    /// The manager `a` (variable `name`) answers through policyManager(), read by `_addressAnswer`: a missing getter, a
    /// revert, or a word wider than an address is refused, naming the variable.
    function _manager(address a, string memory name) internal view returns (address manager) {
        bool answered;
        (answered, manager) = _addressAnswer(a, "policyManager()");
        if (!answered) {
            revert(string.concat("PoseVlei: ", name, " ", vm.toString(a), " answers no manager address through policyManager()"));
        }
    }

    /// Whether `target` answers `getter` with `wrap`; a missing getter, a revert or another answer is a no.
    function _names(address target, string memory getter, address wrap) internal view returns (bool) {
        (bool answered, address value) = _addressAnswer(target, getter);
        return answered && value == wrap;
    }

    /// The address `target` answers to `getter`, read by a static call that tolerates a missing getter.
    function _addressAnswer(address target, string memory getter) internal view returns (bool answered, address value) {
        (bool ok, bytes memory data) = target.staticcall(abi.encodeWithSignature(getter));
        if (!ok || data.length != 32) return (false, address(0));
        uint256 word = abi.decode(data, (uint256));
        if (word >> 160 != 0) return (false, address(0));
        return (true, address(uint160(word)));
    }

    /// The address `raw` spells, 0x and 40 hex digits, read in plain Solidity; anything else is refused naming the
    /// variable `name`, the `part` and its position, never the text.
    function _parse(string memory name, bytes memory raw, string memory part, uint256 position)
        internal
        pure
        returns (address)
    {
        bool ok = raw.length == 42 && raw[0] == "0" && raw[1] == "x";
        uint160 v;
        for (uint256 i = 2; ok && i < 42; ++i) {
            uint8 c = uint8(raw[i]);
            uint8 digit;
            if (c >= 0x30 && c <= 0x39) digit = c - 0x30; // 0-9
            else if (c >= 0x61 && c <= 0x66) digit = c - 0x57; // a-f
            else if (c >= 0x41 && c <= 0x46) digit = c - 0x37; // A-F
            else ok = false;
            v = (v << 4) | digit;
        }
        if (!ok) {
            revert(
                string.concat(
                    "PoseVlei: ", name, ": ", part, " at position ", vm.toString(position), " is not an address (0x and 40 hex digits)"
                )
            );
        }
        return address(v);
    }

    /// `text` cut at each `separator`, in plain Solidity: one part more than it holds separators.
    function _split(bytes memory text, bytes1 separator) internal pure returns (bytes[] memory parts) {
        uint256 count = 1;
        for (uint256 i; i < text.length; ++i) {
            if (text[i] == separator) ++count;
        }
        parts = new bytes[](count);
        uint256 start;
        uint256 k;
        for (uint256 i; i <= text.length; ++i) {
            if (i < text.length && text[i] != separator) continue;
            bytes memory part = new bytes(i - start);
            for (uint256 j; j < part.length; ++j) {
                part[j] = text[start + j];
            }
            parts[k++] = part;
            start = i + 1;
        }
    }

    /// Refuses `a` if it is among the first `count` entries of `seen`.
    function _unique(string memory name, address[] memory seen, uint256 count, address a) internal pure {
        for (uint256 j; j < count; ++j) {
            if (seen[j] == a) revert(string.concat("PoseVlei: ", name, " names ", vm.toString(a), " twice"));
        }
    }
}
