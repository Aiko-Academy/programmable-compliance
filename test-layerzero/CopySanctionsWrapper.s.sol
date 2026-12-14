// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";

interface ICopyManager {
    function owner() external view returns (address);
    function getPolicies(address target, bytes4 selector) external view returns (address[] memory);
    function getPolicyParameterNames(address target, bytes4 selector, address policy)
        external
        view
        returns (bytes32[] memory);
    function addPolicy(address target, bytes4 selector, address policy, bytes32[] calldata parameterNames) external;
}

/// The surface of AtelierZkSanctionsWrapperPolicy this script reads and writes (the root registry as its address).
interface ICopySanctionsPolicy {
    struct ListCfg {
        address roots;
        bytes32 listId;
        uint32 maxRootAge;
        string label;
    }

    struct Config {
        bool enabled;
        bool rangeMode;
    }

    function owner() external view returns (address);
    function policyManager() external view returns (address);
    function configOf(address subject) external view returns (Config memory);
    function listsOf(address subject) external view returns (ListCfg[] memory);
    function isConduit(address subject, address account) external view returns (bool);
    function setConfig(address subject, bool rangeMode) external;
    function setConduit(address subject, address account, bool conduit) external;
    function addList(address subject, address roots, bytes32 listId, uint32 maxRootAge, string calldata label) external;
}

/// @title CopySanctionsWrapper
/// @notice Redeploy steps src-sanctions (Ethereum Sepolia) and dest-sanctions (Arbitrum Sepolia, after the composer):
///         the zero-knowledge sanctions policy of the model wrapper copied onto the new wrapper. The policy is
///         reused, not deployed: the script creates nothing.
///
///         Environment, each value required, never a default, each read only after vm.envExists (a value that is not
///         valid UTF-8 reads as unset) and parsed in plain Solidity, every address 0x and 40 hex digits; a refusal names
///         the variable, never its value:
///         - SIGNER: the address that signs; it must be the owner of the policy and of the manager;
///         - MODEL_WRAP: the old wrapper;
///         - NEW_WRAP: the new wrapper, attached to the model's manager;
///         - CONDUITS: the model's conduits mapped to their successors, `<old>:<new>` pairs joined by commas, each
///           address 0x and 40 hex digits. The list is split and each part checked in plain Solidity, before any
///           cheatcode sees it: a refusal names the pair's position, never its text.
///
///         What it copies, from reads on chain:
///         - NEW_WRAP must be the model's twin: underlying(), name(), symbol() and decimals() answer the model's bytes,
///           and its owner() is SIGNER. Another wrapper on the same manager (the live reception wrapper is one) would
///           otherwise receive the reused policy for good. The policyManager() of MODEL_WRAP and of NEW_WRAP is read
///           by a static call: no answer, or a word wider than an address, is refused naming the variable; the
///           policy's is read the same way, and refused naming the policy;
///         - the policy is the element of the model's transfer list that answers listsOf(); its owner must be SIGNER,
///           like the manager's, and its manager the wrappers' manager;
///         - setConfig in the model's mode, only while the policy is not enabled for NEW_WRAP (setConfig clears the
///           lists); an enabled NEW_WRAP in another mode is refused;
///         - addList in the model's order, from the longest prefix of the model's lists NEW_WRAP already holds;
///         - for each pair, the old address must be a conduit of the model that names MODEL_WRAP through a conduit
///           getter (policyWrapper() on an adapter, wrapper() on a return receiver, wrapperSgd() on the arrival
///           composer), and the new one must have code and name NEW_WRAP through that same getter; the new one is then
///           set as a conduit of NEW_WRAP unless it already is one;
///         - the policy appended on transfer and transferFrom, with the model's parameter names, only while NEW_WRAP's
///           list equals the model's list up to the policy's position.
///
///         Every check runs before the first write, and a refusal is a revert with a reason. Reads are static calls (a
///         call under a broadcast is a transaction), so a rerun on a complete copy sends nothing. No policy is ever
///         removed. Run by test-layerzero/run-step.mjs, which sets SIGNER and passes --sender with the same address.
contract CopySanctionsWrapper is Script {
    bytes4 private constant TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 private constant TRANSFER_FROM = 0x23b872dd; // transferFrom(address,address,uint256)
    string private constant NAME = "CopySanctionsWrapper: ";

    /// What a run must write, decided from reads before the first write.
    struct Plan {
        address signer;
        address model;
        address newWrap;
        ICopyManager manager;
        ICopySanctionsPolicy policy;
        address[] olds;
        address[] news;
        bool configure; // setConfig is due: the policy is not enabled for NEW_WRAP
        bool rangeMode; // the model's mode
        ICopySanctionsPolicy.ListCfg[] lists; // the model's lists
        uint256 listsHeld; // NEW_WRAP holds the model's first listsHeld lists
        bool[] conduitDue; // per pair: the new address is not yet a conduit of NEW_WRAP
        bool[2] appendDue; // per selector: transfer, transferFrom
        bytes32[][2] names; // per selector: the model's parameter names of the policy
    }

    function run() external {
        Plan memory p = _readEnvironment();
        _readWrappers(p);
        _readPolicy(p);
        _readLists(p);
        _readConduits(p);
        _readSelector(p, 0);
        _readSelector(p, 1);

        uint256 writes = _countWrites(p);
        if (writes == 0) {
            console2.log("CopySanctionsWrapper: NEW_WRAP already carries the model's sanctions copy, nothing to send");
            return;
        }
        console2.log("CopySanctionsWrapper: writes to send", writes);
        vm.startBroadcast(p.signer);
        _write(p);
        vm.stopBroadcast();
    }

    // ── reads and checks: no write happens before all of them pass ──────────────────────────────────

    function _readEnvironment() private view returns (Plan memory p) {
        p.signer = _envAddress("SIGNER");
        p.model = _envAddress("MODEL_WRAP");
        p.newWrap = _envAddress("NEW_WRAP");
        (p.olds, p.news) = _envConduits();
        if (p.model == p.newWrap) revert(string.concat(NAME, "MODEL_WRAP and NEW_WRAP are the same address"));
    }

    function _readWrappers(Plan memory p) private view {
        if (p.model.code.length == 0) {
            revert(string.concat(NAME, "MODEL_WRAP ", vm.toString(p.model), " has no code on chain ", _chain()));
        }
        if (p.newWrap.code.length == 0) {
            revert(string.concat(NAME, "NEW_WRAP ", vm.toString(p.newWrap), " has no code on chain ", _chain()));
        }
        // NEW_WRAP is the model's twin, owned by SIGNER: another wrapper on the same manager (the live reception
        // wrapper is one) would otherwise receive the reused policy for good
        string[4] memory getters = ["underlying()", "name()", "symbol()", "decimals()"];
        for (uint256 i; i < getters.length; ++i) {
            _requireSameAnswer(p.model, p.newWrap, getters[i]);
        }
        (bool answered, address newOwner) = _addressAnswer(p.newWrap, "owner()");
        if (!answered) revert(string.concat(NAME, "NEW_WRAP ", vm.toString(p.newWrap), " answers no owner()"));
        _requireOwner(p.signer, newOwner, "NEW_WRAP", p.newWrap);
        address manager = _manager(p.model, "MODEL_WRAP");
        if (manager == address(0)) revert(string.concat(NAME, "MODEL_WRAP has no policy manager"));
        address newManager = _manager(p.newWrap, "NEW_WRAP");
        if (newManager != manager) {
            revert(
                string.concat(
                    NAME,
                    "NEW_WRAP's policy manager ",
                    vm.toString(newManager),
                    " is not the model's manager ",
                    vm.toString(manager)
                )
            );
        }
        p.manager = ICopyManager(manager);
    }

    /// The policy is the one element of the model's transfer list that answers listsOf(MODEL_WRAP).
    function _readPolicy(Plan memory p) private view {
        address[] memory list = p.manager.getPolicies(p.model, TRANSFER);
        address found;
        for (uint256 i; i < list.length; ++i) {
            (bool ok, bytes memory data) = list[i].staticcall(abi.encodeCall(ICopySanctionsPolicy.listsOf, (p.model)));
            if (!ok || data.length < 64) continue;
            if (found != address(0)) {
                revert(string.concat(NAME, "two policies of the model's list answer listsOf(): ", vm.toString(found)));
            }
            found = list[i];
        }
        if (found == address(0)) {
            revert(
                string.concat(
                    NAME,
                    "no sanctions policy in the model's list: no policy answers listsOf(",
                    vm.toString(p.model),
                    ")"
                )
            );
        }
        p.policy = ICopySanctionsPolicy(found);

        (bool answered, address policyManager) = _addressAnswer(found, "policyManager()");
        if (!answered) {
            revert(
                string.concat(
                    NAME,
                    "the sanctions policy ",
                    vm.toString(found),
                    " answers no manager address through policyManager()"
                )
            );
        }
        if (policyManager != address(p.manager)) {
            revert(
                string.concat(
                    NAME,
                    "the sanctions policy's manager ",
                    vm.toString(policyManager),
                    " is not the wrappers' manager ",
                    vm.toString(address(p.manager))
                )
            );
        }
        _requireOwner(p.signer, p.policy.owner(), "the sanctions policy", found);
        _requireOwner(p.signer, p.manager.owner(), "the manager", address(p.manager));
    }

    function _readLists(Plan memory p) private view {
        ICopySanctionsPolicy.Config memory model = p.policy.configOf(p.model);
        if (!model.enabled) revert(string.concat(NAME, "the sanctions policy is not enabled for MODEL_WRAP"));
        p.rangeMode = model.rangeMode;
        p.lists = p.policy.listsOf(p.model);
        if (p.lists.length == 0) revert(string.concat(NAME, "the sanctions policy holds no list for MODEL_WRAP"));

        ICopySanctionsPolicy.Config memory current = p.policy.configOf(p.newWrap);
        if (!current.enabled) {
            p.configure = true;
            return; // setConfig clears the lists: the copy starts from the first one
        }
        if (current.rangeMode != model.rangeMode) {
            revert(
                string.concat(
                    NAME,
                    "NEW_WRAP is enabled in ",
                    _mode(current.rangeMode),
                    " mode, the model in ",
                    _mode(model.rangeMode),
                    " mode; setConfig would clear its lists"
                )
            );
        }
        ICopySanctionsPolicy.ListCfg[] memory held = p.policy.listsOf(p.newWrap);
        if (held.length > p.lists.length) {
            revert(string.concat(NAME, "NEW_WRAP holds more lists than the model: not a prefix of the model's lists"));
        }
        for (uint256 i; i < held.length; ++i) {
            if (!_sameList(held[i], p.lists[i])) {
                revert(
                    string.concat(
                        NAME,
                        "NEW_WRAP's list at position ",
                        vm.toString(i),
                        " is not the model's: not a prefix of the model's lists"
                    )
                );
            }
        }
        p.listsHeld = held.length;
    }

    function _readConduits(Plan memory p) private view {
        p.conduitDue = new bool[](p.olds.length);
        for (uint256 i; i < p.olds.length; ++i) {
            _readPair(p, p.olds[i], p.news[i]);
            p.conduitDue[i] = !p.policy.isConduit(p.newWrap, p.news[i]);
        }
    }

    /// One pair: `old` is a conduit of the model and names MODEL_WRAP through a conduit getter; `mapped` has code and
    /// names NEW_WRAP through each getter by which `old` names MODEL_WRAP.
    function _readPair(Plan memory p, address old, address mapped) private view {
        if (!p.policy.isConduit(p.model, old)) {
            revert(
                string.concat(
                    NAME, "CONDUITS: ", vm.toString(old), " is not a conduit of the model on the sanctions policy"
                )
            );
        }
        if (mapped.code.length == 0) {
            revert(
                string.concat(
                    NAME,
                    "CONDUITS: ",
                    vm.toString(mapped),
                    ", the successor of ",
                    vm.toString(old),
                    ", has no code on chain ",
                    _chain()
                )
            );
        }
        string[3] memory getters = ["policyWrapper()", "wrapper()", "wrapperSgd()"];
        bool named;
        for (uint256 g; g < getters.length; ++g) {
            if (!_names(old, getters[g], p.model)) continue;
            named = true;
            if (!_names(mapped, getters[g], p.newWrap)) {
                revert(
                    string.concat(
                        NAME,
                        "CONDUITS: ",
                        vm.toString(mapped),
                        ", the successor of ",
                        vm.toString(old),
                        ", does not name NEW_WRAP through ",
                        getters[g]
                    )
                );
            }
        }
        if (!named) {
            revert(
                string.concat(
                    NAME,
                    "CONDUITS: ",
                    vm.toString(old),
                    " names MODEL_WRAP through none of policyWrapper(), wrapper(), wrapperSgd()"
                )
            );
        }
    }

    /// The policy at its model position on selector `s`: appended when NEW_WRAP's list equals the model's up to that
    /// position, left as it is when it already sits there with the model's parameter names, refused otherwise.
    function _readSelector(Plan memory p, uint256 s) private view {
        bytes4 selector = s == 0 ? TRANSFER : TRANSFER_FROM;
        address[] memory model = p.manager.getPolicies(p.model, selector);
        address[] memory held = p.manager.getPolicies(p.newWrap, selector);
        uint256 position = _position(model, address(p.policy), selector);
        if (held.length < position) {
            revert(
                string.concat(
                    NAME,
                    "NEW_WRAP's ",
                    _selectorName(selector),
                    " list holds ",
                    vm.toString(held.length),
                    " policies, short of the model's list up to the sanctions policy's position ",
                    vm.toString(position)
                )
            );
        }
        uint256 compared = held.length > position ? position + 1 : position;
        for (uint256 i; i < compared; ++i) {
            if (held[i] != model[i]) {
                revert(
                    string.concat(
                        NAME,
                        "NEW_WRAP's ",
                        _selectorName(selector),
                        " list differs from the model's at position ",
                        vm.toString(i),
                        ": not a prefix of the model's list"
                    )
                );
            }
        }
        p.names[s] = p.manager.getPolicyParameterNames(p.model, selector, address(p.policy));
        if (held.length == position) {
            p.appendDue[s] = true;
            return;
        }
        bytes32[] memory names = p.manager.getPolicyParameterNames(p.newWrap, selector, address(p.policy));
        if (keccak256(abi.encode(names)) != keccak256(abi.encode(p.names[s]))) {
            revert(
                string.concat(
                    NAME,
                    "the sanctions policy sits on NEW_WRAP's ",
                    _selectorName(selector),
                    " list with other parameter names than the model's"
                )
            );
        }
    }

    // ── writes ───────────────────────────────────────────────────────────────────────────────────────

    function _write(Plan memory p) private {
        if (p.configure) p.policy.setConfig(p.newWrap, p.rangeMode);
        for (uint256 i = p.listsHeld; i < p.lists.length; ++i) {
            ICopySanctionsPolicy.ListCfg memory l = p.lists[i];
            p.policy.addList(p.newWrap, l.roots, l.listId, l.maxRootAge, l.label);
            console2.log("CopySanctionsWrapper: addList", l.label);
        }
        for (uint256 i; i < p.olds.length; ++i) {
            if (!p.conduitDue[i]) continue;
            p.policy.setConduit(p.newWrap, p.news[i], true);
            console2.log("CopySanctionsWrapper: conduit", p.news[i]);
        }
        for (uint256 s; s < 2; ++s) {
            if (!p.appendDue[s]) continue;
            bytes4 selector = s == 0 ? TRANSFER : TRANSFER_FROM;
            p.manager.addPolicy(p.newWrap, selector, address(p.policy), p.names[s]);
            console2.log(string.concat("CopySanctionsWrapper: policy appended on ", _selectorName(selector)));
        }
    }

    function _countWrites(Plan memory p) private pure returns (uint256 writes) {
        if (p.configure) ++writes;
        writes += p.lists.length - p.listsHeld;
        for (uint256 i; i < p.conduitDue.length; ++i) {
            if (p.conduitDue[i]) ++writes;
        }
        if (p.appendDue[0]) ++writes;
        if (p.appendDue[1]) ++writes;
    }

    // ── the environment ──────────────────────────────────────────────────────────────────────────────

    /// A required address variable, not zero. Read after vm.envExists (a value that is not valid UTF-8 reads as unset,
    /// never quoted by forge's error) and parsed in plain Solidity, 0x and 40 hex digits: vm.envAddress's parse error
    /// quotes a value with an escaped character (a trailing carriage return), and it took 40 hex digits without 0x. A
    /// refusal names the variable, never its value.
    function _envAddress(string memory name) private view returns (address value) {
        bytes memory text;
        if (vm.envExists(name)) text = bytes(vm.envString(name));
        if (text.length == 0) revert(string.concat(NAME, name, " is required: an address, with no default"));
        bool ok;
        (ok, value) = _hexAddress(text);
        if (!ok) {
            revert(string.concat(NAME, name, " is not an address (0x and 40 hex digits; its value is not printed)"));
        }
        if (value == address(0)) revert(string.concat(NAME, name, " is the zero address"));
    }

    /// CONDUITS: `<old>:<new>` pairs joined by commas, at least one; no address mapped to itself, none repeated. Read
    /// after vm.envExists, split and parsed in plain Solidity: forge prints the argument of vm.split and vm.parseAddress
    /// in a failed run's trace, and its parse error quotes it.
    function _envConduits() private view returns (address[] memory olds, address[] memory news) {
        string memory text;
        if (vm.envExists("CONDUITS")) text = vm.envString("CONDUITS");
        if (bytes(text).length == 0) {
            revert(
                string.concat(
                    NAME,
                    "CONDUITS is required: the model's conduits as old:new pairs joined by commas; without them the",
                    " new wrapper would screen its own rail"
                )
            );
        }
        bytes[] memory pairs = _split(bytes(text), ",");
        olds = new address[](pairs.length);
        news = new address[](pairs.length);
        for (uint256 i; i < pairs.length; ++i) {
            bytes[] memory parts = _split(pairs[i], ":");
            if (parts.length != 2) {
                revert(
                    string.concat(NAME, "CONDUITS: the pair at position ", vm.toString(i), " is not an old:new pair")
                );
            }
            olds[i] = _parseAddress(parts[0], i, "old");
            news[i] = _parseAddress(parts[1], i, "new");
            if (olds[i] == news[i]) {
                revert(string.concat(NAME, "CONDUITS: ", vm.toString(olds[i]), " is mapped to itself"));
            }
            for (uint256 j; j < i; ++j) {
                address repeated;
                if (olds[j] == olds[i] || news[j] == olds[i]) repeated = olds[i];
                else if (olds[j] == news[i] || news[j] == news[i]) repeated = news[i];
                else continue;
                revert(string.concat(NAME, "CONDUITS: ", vm.toString(repeated), " appears in two pairs"));
            }
        }
    }

    /// The address `text` spells, 0x and 40 hex digits, read in plain Solidity; anything else is refused naming the
    /// pair's position and side, never the text.
    function _parseAddress(bytes memory text, uint256 position, string memory side)
        private
        pure
        returns (address value)
    {
        bool ok;
        (ok, value) = _hexAddress(text);
        if (!ok) {
            revert(
                string.concat(
                    NAME,
                    "CONDUITS: the ",
                    side,
                    " address of the pair at position ",
                    vm.toString(position),
                    " is not an address (0x and 40 hex digits)"
                )
            );
        }
    }

    /// The address `text` spells, 0x and 40 hex digits (either case), read in plain Solidity; `ok` false otherwise.
    function _hexAddress(bytes memory text) private pure returns (bool ok, address value) {
        ok = text.length == 42 && text[0] == "0" && text[1] == "x";
        uint160 v;
        for (uint256 i = 2; ok && i < 42; ++i) {
            uint8 c = uint8(text[i]);
            uint8 digit;
            if (c >= 0x30 && c <= 0x39) digit = c - 0x30; // 0-9
            else if (c >= 0x61 && c <= 0x66) digit = c - 0x57; // a-f
            else if (c >= 0x41 && c <= 0x46) digit = c - 0x37; // A-F
            else ok = false;
            v = (v << 4) | digit;
        }
        if (ok) value = address(v);
    }

    /// `text` cut at each `separator`, in plain Solidity: one part more than it holds separators.
    function _split(bytes memory text, bytes1 separator) private pure returns (bytes[] memory parts) {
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

    // ── helpers ──────────────────────────────────────────────────────────────────────────────────────

    /// Refuses, naming `getter`, unless `newWrap` answers it with the same bytes as `model`.
    function _requireSameAnswer(address model, address newWrap, string memory getter) private view {
        bytes memory query = abi.encodeWithSignature(getter);
        (bool modelOk, bytes memory modelAnswer) = model.staticcall(query);
        if (!modelOk) revert(string.concat(NAME, "MODEL_WRAP answers no ", getter));
        (bool ok, bytes memory answer) = newWrap.staticcall(query);
        if (!ok || keccak256(answer) != keccak256(modelAnswer)) {
            revert(
                string.concat(
                    NAME,
                    "NEW_WRAP ",
                    vm.toString(newWrap),
                    " is not the model's twin: its ",
                    getter,
                    " differs from MODEL_WRAP's"
                )
            );
        }
    }

    /// The manager that the wrapper `wrap` (variable `name`) answers through policyManager(), read by `_addressAnswer`:
    /// no answer, or a word wider than an address, is refused naming the variable.
    function _manager(address wrap, string memory name) private view returns (address manager) {
        bool answered;
        (answered, manager) = _addressAnswer(wrap, "policyManager()");
        if (!answered) {
            revert(
                string.concat(NAME, name, " ", vm.toString(wrap), " answers no manager address through policyManager()")
            );
        }
    }

    /// Whether `target` answers `getter` with `wrap`; a missing getter, a revert or another answer is a no.
    function _names(address target, string memory getter, address wrap) private view returns (bool) {
        (bool answered, address value) = _addressAnswer(target, getter);
        return answered && value == wrap;
    }

    /// The address `target` answers to `getter`, read by a static call that tolerates a missing getter.
    function _addressAnswer(address target, string memory getter) private view returns (bool answered, address value) {
        (bool ok, bytes memory data) = target.staticcall(abi.encodeWithSignature(getter));
        if (!ok || data.length != 32) return (false, address(0));
        uint256 word = abi.decode(data, (uint256));
        if (word >> 160 != 0) return (false, address(0));
        return (true, address(uint160(word)));
    }

    function _requireOwner(address signer, address owner, string memory what, address at) private pure {
        if (owner == signer) return;
        revert(
            string.concat(
                NAME,
                "SIGNER ",
                vm.toString(signer),
                " is not the owner of ",
                what,
                " ",
                vm.toString(at),
                ", owned by ",
                vm.toString(owner)
            )
        );
    }

    function _position(address[] memory list, address policy, bytes4 selector) private pure returns (uint256) {
        for (uint256 i; i < list.length; ++i) {
            if (list[i] == policy) return i;
        }
        revert(string.concat(NAME, "the sanctions policy is not in the model's ", _selectorName(selector), " list"));
    }

    function _sameList(ICopySanctionsPolicy.ListCfg memory a, ICopySanctionsPolicy.ListCfg memory b)
        private
        pure
        returns (bool)
    {
        return a.roots == b.roots && a.listId == b.listId && a.maxRootAge == b.maxRootAge
            && keccak256(bytes(a.label)) == keccak256(bytes(b.label));
    }

    function _selectorName(bytes4 selector) private pure returns (string memory) {
        return selector == TRANSFER ? "transfer" : "transferFrom";
    }

    function _mode(bool rangeMode) private pure returns (string memory) {
        return rangeMode ? "range" : "exact";
    }

    function _chain() private view returns (string memory) {
        return vm.toString(block.chainid);
    }
}
