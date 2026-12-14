// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PolicyWrapperOZ4} from "./PolicyWrapperOZ4.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";
import {AtelierPolicyManager, AtelierRequiredChecksPolicy, AtelierEnvelopeBindingPolicy} from "./AtelierPolicies.sol";

/// @title RedeployBase
/// @notice The steps both sides of the corridor redeploy share: wrapper(), gate(), admit(), and the adapter's CREATE.
///         Each chain's script (RedeployDest.s.sol, RedeploySource.s.sol) names its chain and adds its own steps.
///
///         test-layerzero/run-step.mjs is the only way a step reaches forge. It hands every value through the
///         environment: SIGNER (the derived address of the key it holds), the predecessors read from the pin (MODEL_*),
///         the successors already recorded (NEW_*), and literal values (COUNT). Every other value is read on the model,
///         through its getters; nothing has a default. Each variable is read only after vm.envExists (a value that is
///         not valid UTF-8 reads as unset, never quoted by forge's error), as text, then parsed in plain Solidity: an
///         address 0x and 40 hex digits, COUNT decimal digits. A refusal names the variable, never its value: forge
///         prints the argument of any non-env cheatcode in a failed run's trace, and its env parse errors quote a value
///         with an escaped character.
///
///         The rules every step follows:
///         - it runs on its script's chain only, and SIGNER must be the on-chain owner of what it writes and of the
///           manager the model is plugged into;
///         - every check runs before the broadcast, and a refusal reverts with a reason, before any write;
///         - a step that deploys sends one CREATE and nothing else, then prints one line `POSE <POSE_NAME>=<address>`,
///           the form update-tracker-set reads;
///         - a configuration step sends only what differs from the model, and nothing on a replay;
///         - no policy is ever taken out of a list: the reused managers also serve the live generation.
abstract contract RedeployBase is Script {
    bytes4 internal constant SEL_TRANSFER = 0xa9059cbb; // transfer(address,uint256)
    bytes4 internal constant SEL_TRANSFER_FROM = 0x23b872dd; // transferFrom(address,address,uint256)

    /// The policies gate() copies, each recognised by a getter only it carries.
    enum Kind {
        None,
        RequiredChecks, // requiredChecks(address): the codes are copied
        Binding, // binding(address) and isRange(address): the configuration and the mode are copied
        Validator // seal(): nothing to copy
    }

    /// One policy of the model's first COUNT, with the configuration read on the model.
    struct Copy {
        address policy;
        Kind kind;
        string[] codes;
        AtelierEnvelopeBindingPolicy.Config binding;
        bool range;
    }

    /// The function running, for the refusals.
    string private _fn;

    /// The chain the script writes on, and its name in the refusals.
    function _chainId() internal pure virtual returns (uint256);

    function _scriptName() internal pure virtual returns (string memory);

    // ── wrapper(): MODEL_WRAP, POSE_NAME ─────────────────────────────────────────────────────────────────────────────

    /// @notice Deploys a copy of the model wrapper: the same underlying, name, symbol and decimals, owned by SIGNER, with
    ///         no manager (gate() plugs it in).
    function wrapper() external {
        address signer = _begin("wrapper");
        address model = _envContract("MODEL_WRAP");
        string memory poseName = _envPoseName();
        _requireOwner(signer, _managerOf(model, "MODEL_WRAP"), "the model's manager");
        _requireOwner(signer, model, "MODEL_WRAP");
        PolicyWrapperOZ4 m = PolicyWrapperOZ4(model);
        IERC20 underlying = IERC20(m.underlying());
        string memory name_ = m.name();
        string memory symbol_ = m.symbol();
        uint8 decimals_ = m.decimals();

        vm.startBroadcast(signer);
        PolicyWrapperOZ4 w = new PolicyWrapperOZ4(underlying, name_, symbol_, decimals_);
        vm.stopBroadcast();

        _pose(poseName, address(w));
    }

    // ── gate(): MODEL_WRAP, NEW_WRAP, COUNT ──────────────────────────────────────────────────────────────────────────

    /// @notice Gives NEW_WRAP the model's first COUNT policies, for transfer and transferFrom, on the model's manager:
    ///         copies the configuration of each policy (required checks; binding and its mode, refusing a disabled
    ///         one; the validator needs nothing), appends each missing policy with the model's parameter names, then,
    ///         last, plugs NEW_WRAP into that manager if it has none.
    /// @dev    COUNT must be the number of policies gate() copies at the head of the model's lists (required checks,
    ///         binding, validator). A lower COUNT would leave one of them out of the new wrapper without a word, a
    ///         higher one names a policy gate() does not copy: both are refused.
    ///
    ///         The manager is shared with the live generation and appends without a duplicate check, so the lists are
    ///         read first: each of NEW_WRAP's lists must be a prefix of the model's first COUNT (same policy, same
    ///         parameter names, at each position), and only the positions after it are appended. A list that is not
    ///         such a prefix is refused, whatever it holds: gate() appends only, it never takes a policy out. A replay
    ///         therefore sends nothing, and a broadcast stopped midway is completed by a rerun.
    ///
    ///         The plug is the signer's last transaction. Configuring and appending need no attachment, and a wrapper
    ///         with no manager refuses every transfer: a broadcast stopped midway leaves NEW_WRAP closed, never open
    ///         with a part of its policies, and the rerun that finds the lists complete only plugs it in.
    function gate() external {
        address signer = _begin("gate");
        address model = _envContract("MODEL_WRAP");
        address target = _envContract("NEW_WRAP");
        uint256 count = _envCount("COUNT");
        if (target == model) revert(_why("NEW_WRAP is MODEL_WRAP: gate() configures a new wrapper, never the model"));
        AtelierPolicyManager manager = AtelierPolicyManager(_managerOf(model, "MODEL_WRAP"));
        _requireOwner(signer, address(manager), "the model's manager");
        _requireOwner(signer, target, "NEW_WRAP");
        if (_readAddress(target, "underlying()", "NEW_WRAP") != PolicyWrapperOZ4(model).underlying()) {
            revert(_why("NEW_WRAP's underlying() is not the model's"));
        }
        address plugged = _readAddress(target, "policyManager()", "NEW_WRAP");
        if (plugged != address(0) && plugged != address(manager)) {
            revert(
                _why(
                    string.concat(
                        "NEW_WRAP is plugged into the manager ",
                        vm.toString(plugged),
                        ", not the model's ",
                        vm.toString(address(manager))
                    )
                )
            );
        }
        bool attach = plugged == address(0);
        if (attach && manager.isAttached(target)) {
            revert(_why("NEW_WRAP has no manager but is already attached to the model's: read it before replaying"));
        }

        _requireCount(manager, model, count);
        Copy[] memory copies = _modelHead(manager, model, signer, count);
        uint256 fromTransfer = _listed(manager, model, target, SEL_TRANSFER, count);
        uint256 fromTransferFrom = _listed(manager, model, target, SEL_TRANSFER_FROM, count);
        bool[] memory differs = new bool[](copies.length);
        bool work = attach || fromTransfer < count || fromTransferFrom < count;
        for (uint256 i; i < copies.length; ++i) {
            differs[i] = _differs(copies[i], target);
            work = work || differs[i];
        }

        if (work) {
            vm.startBroadcast(signer);
            for (uint256 i; i < copies.length; ++i) {
                if (differs[i]) _configure(copies[i], target);
            }
            _append(manager, model, target, SEL_TRANSFER, fromTransfer, count);
            _append(manager, model, target, SEL_TRANSFER_FROM, fromTransferFrom, count);
            // last: until this transaction NEW_WRAP has no manager and refuses every transfer
            if (attach) PolicyWrapperOZ4(target).setPolicyManager(address(manager));
            vm.stopBroadcast();
        } else {
            console2.log("gate(): NEW_WRAP already holds the model's first policies and configuration; nothing sent");
        }

        // read back (the simulated state): both lists are the model's first COUNT, every configuration the model's
        if (PolicyWrapperOZ4(target).policyManager() != address(manager)) revert(_why("read back: NEW_WRAP's manager"));
        if (
            _listed(manager, model, target, SEL_TRANSFER, count) != count
                || _listed(manager, model, target, SEL_TRANSFER_FROM, count) != count
        ) revert(_why("read back: NEW_WRAP's lists are not the model's first COUNT"));
        for (uint256 i; i < copies.length; ++i) {
            if (_differs(copies[i], target)) revert(_why("read back: a configuration differs from the model's"));
        }
    }

    // ── admit(): ADAPTER, COMPOSER ───────────────────────────────────────────────────────────────────────────────────

    /// @notice Admits COMPOSER on ADAPTER (setComposer), if it is not admitted yet. COMPOSER must name ADAPTER as its
    ///         adapter(): a composer built for another adapter is refused.
    function admit() external {
        address signer = _begin("admit");
        address adapter_ = _envContract("ADAPTER");
        address composer_ = _envContract("COMPOSER");
        _requireOwner(signer, adapter_, "ADAPTER");
        address bound = _readAddress(composer_, "adapter()", "COMPOSER");
        if (bound != adapter_) {
            revert(_why(string.concat("COMPOSER's adapter() is ", vm.toString(bound), ", not ADAPTER ", vm.toString(adapter_))));
        }
        if (ComplianceOFTAdapter(adapter_).composers(composer_)) {
            console2.log("admit(): COMPOSER is already admitted on ADAPTER; nothing sent");
            return;
        }

        vm.startBroadcast(signer);
        ComplianceOFTAdapter(adapter_).setComposer(composer_, true);
        vm.stopBroadcast();

        if (!ComplianceOFTAdapter(adapter_).composers(composer_)) revert(_why("read back: COMPOSER is not admitted"));
    }

    // ── the adapter's CREATE: MODEL_ADAPTER, NEW_WRAP, POSE_NAME (each chain's adapter() calls it) ──────────────────────

    /// @dev Deploys `new ComplianceOFTAdapter(NEW_WRAP, model.endpoint(), SIGNER)`: owned by SIGNER, SIGNER its endpoint
    ///      delegate, no peer, no composer (later steps set them). NEW_WRAP must hold the model's underlying, and must
    ///      already be what gate() leaves, against the model adapter's wrapper (_requireGated): the adapter keeps its
    ///      wrapper for good, and no later step proves that wrapper gated.
    function _adapter() internal {
        address signer = _begin("adapter");
        address model = _envContract("MODEL_ADAPTER");
        address newWrap = _envContract("NEW_WRAP");
        string memory poseName = _envPoseName();
        address modelWrap = _readAddress(model, "policyWrapper()", "MODEL_ADAPTER");
        if (newWrap == modelWrap) revert(_why("NEW_WRAP is the model adapter's wrapper"));
        address manager = _managerOf(modelWrap, "the model adapter's wrapper");
        _requireOwner(signer, manager, "the model's manager");
        _requireGated(signer, manager, modelWrap, newWrap, "NEW_WRAP");
        address underlying = _readAddress(model, "underlyingToken()", "MODEL_ADAPTER");
        address newUnderlying = _readAddress(newWrap, "underlying()", "NEW_WRAP");
        if (newUnderlying != underlying) {
            revert(
                _why(
                    string.concat(
                        "NEW_WRAP's underlying() is ",
                        vm.toString(newUnderlying),
                        ", not the model adapter's underlyingToken() ",
                        vm.toString(underlying)
                    )
                )
            );
        }
        address endpoint = _readAddress(model, "endpoint()", "MODEL_ADAPTER");

        vm.startBroadcast(signer);
        ComplianceOFTAdapter a = new ComplianceOFTAdapter(newWrap, endpoint, signer);
        vm.stopBroadcast();

        _pose(poseName, address(a));
    }

    // ── gate()'s parts ───────────────────────────────────────────────────────────────────────────────────────────────

    /// Refuses unless `count` is, for both selectors, the number of policies gate() copies at the head of the model's
    /// list: its longest prefix of recognised policies, all of them and no other.
    function _requireCount(AtelierPolicyManager manager, address model, uint256 count) private view {
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];
        for (uint256 k; k < 2; ++k) {
            address[] memory list = manager.getPolicies(model, sels[k]);
            uint256 head;
            while (head < list.length && _kindOf(list[head], model) != Kind.None) {
                ++head;
            }
            if (count != head) {
                revert(
                    _why(
                        string.concat(
                            "COUNT ",
                            vm.toString(count),
                            " must be ",
                            vm.toString(head),
                            ": the model's ",
                            _selName(sels[k]),
                            " list of ",
                            vm.toString(list.length),
                            " starts with ",
                            vm.toString(head),
                            " policies gate() copies (required checks, binding, validator); it copies them all, and no other"
                        )
                    )
                );
            }
        }
    }

    /// The distinct policies of the model's first `count`, for both selectors, recognised, owned by `signer`, with
    /// their configuration read on the model.
    function _modelHead(AtelierPolicyManager manager, address model, address signer, uint256 count)
        private
        view
        returns (Copy[] memory copies)
    {
        Copy[] memory found = new Copy[](2 * count);
        uint256 n;
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];
        for (uint256 k; k < 2; ++k) {
            address[] memory list = manager.getPolicies(model, sels[k]);
            if (count > list.length) {
                revert(
                    _why(
                        string.concat(
                            "COUNT ",
                            vm.toString(count),
                            " is beyond the model's ",
                            _selName(sels[k]),
                            " list of ",
                            vm.toString(list.length)
                        )
                    )
                );
            }
            for (uint256 i; i < count; ++i) {
                bool seen;
                for (uint256 j; j < n && !seen; ++j) {
                    seen = found[j].policy == list[i];
                }
                if (!seen) found[n++] = _readCopy(list[i], model, signer, string.concat(_selName(sels[k]), " ", vm.toString(i)));
            }
        }
        copies = new Copy[](n);
        for (uint256 i; i < n; ++i) {
            copies[i] = found[i];
        }
    }

    function _readCopy(address policy, address model, address signer, string memory where)
        private
        view
        returns (Copy memory c)
    {
        c.policy = policy;
        c.kind = _kindOf(policy, model);
        if (c.kind == Kind.None) {
            revert(
                _why(
                    string.concat(
                        "the model's policy at ",
                        where,
                        ", ",
                        vm.toString(policy),
                        ", is not one gate() copies (required checks, binding, validator)"
                    )
                )
            );
        }
        _requireOwner(signer, policy, string.concat("the model's policy at ", where));
        if (c.kind == Kind.RequiredChecks) {
            c.codes = AtelierRequiredChecksPolicy(policy).requiredChecks(model);
        } else if (c.kind == Kind.Binding) {
            c.binding = AtelierEnvelopeBindingPolicy(policy).binding(model);
            if (!c.binding.enabled) {
                revert(_why(string.concat("the model's binding at ", where, " is disabled: nothing to copy")));
            }
            c.range = AtelierEnvelopeBindingPolicy(policy).isRange(model);
        }
    }

    function _kindOf(address policy, address model) private view returns (Kind) {
        if (_answers(policy, abi.encodeWithSignature("requiredChecks(address)", model))) return Kind.RequiredChecks;
        if (
            _answers(policy, abi.encodeWithSignature("binding(address)", model))
                && _answers(policy, abi.encodeWithSignature("isRange(address)", model))
        ) return Kind.Binding;
        if (_answers(policy, abi.encodeWithSignature("seal()"))) return Kind.Validator;
        return Kind.None;
    }

    /// Whether the configuration `target` holds on the policy differs from the model's.
    function _differs(Copy memory c, address target) private view returns (bool) {
        if (c.kind == Kind.RequiredChecks) {
            string[] memory held = AtelierRequiredChecksPolicy(c.policy).requiredChecks(target);
            return keccak256(abi.encode(held)) != keccak256(abi.encode(c.codes));
        }
        if (c.kind == Kind.Binding) {
            AtelierEnvelopeBindingPolicy b = AtelierEnvelopeBindingPolicy(c.policy);
            return keccak256(abi.encode(b.binding(target))) != keccak256(abi.encode(c.binding))
                || b.isRange(target) != c.range;
        }
        return false;
    }

    function _configure(Copy memory c, address target) private {
        if (c.kind == Kind.RequiredChecks) {
            AtelierRequiredChecksPolicy(c.policy).setRequiredChecks(target, c.codes);
        } else if (c.kind == Kind.Binding) {
            AtelierEnvelopeBindingPolicy b = AtelierEnvelopeBindingPolicy(c.policy);
            if (c.range) b.setRangeBinding(target, c.binding.ttl, c.binding.skew, c.binding.singleUse);
            else b.setBinding(target, c.binding.ttl, c.binding.skew, c.binding.singleUse);
        }
    }

    /// The length of NEW_WRAP's list for `sel`, once it is proved a prefix of the model's first `count`.
    function _listed(AtelierPolicyManager manager, address model, address target, bytes4 sel, uint256 count)
        private
        view
        returns (uint256 n)
    {
        n = _prefix(manager, model, target, sel, "NEW_WRAP");
        if (n > count) {
            revert(
                _why(
                    string.concat(
                        "NEW_WRAP's ",
                        _selName(sel),
                        " list holds ",
                        vm.toString(n),
                        " policies, more than COUNT ",
                        vm.toString(count),
                        ": not a prefix of the model's first COUNT"
                    )
                )
            );
        }
    }

    /// The length of `target`'s list for `sel` on `manager`, once it is proved a prefix of `model`'s list there: the
    /// same policy, with the same parameter names, at each position. `what` names the variable `target` comes from.
    function _prefix(AtelierPolicyManager manager, address model, address target, bytes4 sel, string memory what)
        private
        view
        returns (uint256)
    {
        address[] memory held = manager.getPolicies(target, sel);
        address[] memory want = manager.getPolicies(model, sel);
        if (held.length > want.length) {
            revert(
                _why(
                    string.concat(
                        what,
                        "'s ",
                        _selName(sel),
                        " list holds ",
                        vm.toString(held.length),
                        " policies, more than the model's ",
                        vm.toString(want.length),
                        ": not a prefix of the model's list"
                    )
                )
            );
        }
        for (uint256 i; i < held.length; ++i) {
            if (held[i] != want[i]) {
                revert(
                    _why(
                        string.concat(
                            what,
                            "'s ",
                            _selName(sel),
                            " list holds ",
                            vm.toString(held[i]),
                            " at position ",
                            vm.toString(i),
                            " where the model has ",
                            vm.toString(want[i]),
                            ": not a prefix of the model's list, and gate() only appends"
                        )
                    )
                );
            }
            bytes32[] memory names = manager.getPolicyParameterNames(target, sel, held[i]);
            if (keccak256(abi.encode(names)) != keccak256(abi.encode(manager.getPolicyParameterNames(model, sel, want[i]))))
            {
                revert(
                    _why(
                        string.concat(
                            what,
                            "'s ",
                            _selName(sel),
                            " list, position ",
                            vm.toString(i),
                            ": the parameter names are not the model's"
                        )
                    )
                );
            }
        }
        return held.length;
    }

    /// Refuses unless `target`, the variable `what`, is a wrapper gate() has finished for SIGNER on `manager`, the
    /// model's: its owner() is SIGNER, its policyManager() is `manager`, and its list there, for transfer and for
    /// transferFrom, is not empty and is a prefix of `model`'s (same policy, same parameter names, at each position).
    /// What a wrapper lists on a manager it is not plugged into screens nothing; an empty list screens nothing either.
    function _requireGated(address signer, address manager, address model, address target, string memory what)
        internal
        view
    {
        _requireOwner(signer, target, what);
        address plugged = _readAddress(target, "policyManager()", what);
        if (plugged != manager) {
            revert(
                _why(
                    string.concat(
                        what,
                        "'s policyManager() is ",
                        vm.toString(plugged),
                        ", not the model's manager ",
                        vm.toString(manager)
                    )
                )
            );
        }
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];
        for (uint256 k; k < 2; ++k) {
            if (_prefix(AtelierPolicyManager(manager), model, target, sels[k], what) == 0) {
                revert(
                    _why(
                        string.concat(
                            what,
                            "'s ",
                            _selName(sels[k]),
                            " list on the model's manager is empty: gate() has not run on it"
                        )
                    )
                );
            }
        }
    }

    function _append(AtelierPolicyManager manager, address model, address target, bytes4 sel, uint256 from, uint256 count)
        private
    {
        address[] memory want = manager.getPolicies(model, sel);
        for (uint256 i = from; i < count; ++i) {
            manager.addPolicy(target, sel, want[i], manager.getPolicyParameterNames(model, sel, want[i]));
        }
    }

    function _selName(bytes4 sel) private pure returns (string memory) {
        return sel == SEL_TRANSFER ? "transfer" : "transferFrom";
    }

    // ── shared checks and reads ──────────────────────────────────────────────────────────────────────────────────────

    /// Starts a step: its name for the refusals, its chain, and SIGNER.
    function _begin(string memory fn) internal returns (address signer) {
        _fn = fn;
        if (block.chainid != _chainId()) {
            revert(
                _why(
                    string.concat(
                        "chain ", vm.toString(_chainId()), " is required, this is chain ", vm.toString(block.chainid)
                    )
                )
            );
        }
        signer = _envAddress("SIGNER");
    }

    /// A reason, prefixed with the script and the function.
    function _why(string memory reason) internal view returns (string memory) {
        return string.concat(_scriptName(), ".", _fn, "(): ", reason);
    }

    /// A required address variable: set, 0x and 40 hex digits, not zero.
    function _envAddress(string memory name) internal view returns (address a) {
        bytes memory text = bytes(_envValue(name));
        if (text.length == 0) revert(_why(string.concat(name, " is required: an address, with no default")));
        (bool ok, uint256 v) = _hexDigits(text, 40);
        if (!ok) {
            revert(_why(string.concat(name, " is not an address (0x and 40 hex digits; its value is not printed)")));
        }
        a = address(uint160(v));
        if (a == address(0)) revert(_why(string.concat(name, " is the zero address")));
    }

    /// A required address variable that holds code on this chain.
    function _envContract(string memory name) internal view returns (address a) {
        a = _envAddress(name);
        if (a.code.length == 0) {
            revert(_why(string.concat(name, " ", vm.toString(a), " has no code on chain ", vm.toString(block.chainid))));
        }
    }

    /// A required whole number, decimal digits, at least 1.
    function _envCount(string memory name) internal view returns (uint256 n) {
        bytes memory text = bytes(_envValue(name));
        if (text.length == 0) revert(_why(string.concat(name, " is required: a whole number, with no default")));
        bool ok;
        (ok, n) = _decimalDigits(text);
        if (!ok) {
            revert(_why(string.concat(name, " is not a whole number (decimal digits; its value is not printed)")));
        }
        if (n == 0) revert(_why(string.concat(name, " is 0")));
    }

    /// POSE_NAME: the successor name the step records, upper case letters, digits and _, starting with a letter (the
    /// only form update-tracker-set reads).
    function _envPoseName() internal view returns (string memory name) {
        if (!vm.envExists("POSE_NAME")) revert(_why("POSE_NAME is required: the successor name, with no default"));
        name = vm.envString("POSE_NAME");
        bytes memory b = bytes(name);
        if (b.length == 0) revert(_why("POSE_NAME is empty"));
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            bool letter = c >= "A" && c <= "Z";
            if (!(letter || (i > 0 && (c == "_" || (c >= "0" && c <= "9"))))) {
                revert(_why("POSE_NAME: upper case letters, digits and _, starting with a letter"));
            }
        }
    }

    /// The text of variable `name`, "" when unset. vm.envExists comes first: it reads a value that is not valid UTF-8
    /// as unset, where vm.envString's error would quote it.
    function _envValue(string memory name) internal view returns (string memory text) {
        if (vm.envExists(name)) text = vm.envString(name);
    }

    /// `b` read as 0x and exactly `digits` hex digits (either case), in plain Solidity.
    function _hexDigits(bytes memory b, uint256 digits) internal pure returns (bool ok, uint256 v) {
        if (b.length != digits + 2 || b[0] != "0" || b[1] != "x") return (false, 0);
        for (uint256 i = 2; i < b.length; ++i) {
            uint8 c = uint8(b[i]);
            uint8 d;
            if (c >= 48 && c <= 57) d = c - 48;
            else if (c >= 97 && c <= 102) d = c - 87;
            else if (c >= 65 && c <= 70) d = c - 55;
            else return (false, 0);
            v = (v << 4) | d;
        }
        ok = true;
    }

    /// `b` read as a decimal number, in plain Solidity: digits only, at least one, no overflow.
    function _decimalDigits(bytes memory b) internal pure returns (bool ok, uint256 v) {
        if (b.length == 0) return (false, 0);
        for (uint256 i; i < b.length; ++i) {
            uint8 c = uint8(b[i]);
            if (c < 48 || c > 57) return (false, 0);
            uint256 d = c - 48;
            if (v > (type(uint256).max - d) / 10) return (false, 0);
            v = v * 10 + d;
        }
        ok = true;
    }

    /// `text` cut at each `separator`, in plain Solidity: one part more than it holds separators, empty parts kept.
    function _cut(bytes memory text, bytes1 separator) internal pure returns (bytes[] memory parts) {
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

    /// The manager `wrap` is plugged into: set, and with code.
    function _managerOf(address wrap, string memory what) internal view returns (address manager) {
        manager = _readAddress(wrap, "policyManager()", what);
        if (manager.code.length == 0) {
            revert(_why(string.concat(what, " has no manager with code (policyManager() is ", vm.toString(manager), ")")));
        }
    }

    /// Refuses unless `target.owner()` is `signer`.
    function _requireOwner(address signer, address target, string memory what) internal view {
        _requireRole(signer, target, "owner()", what);
    }

    /// Refuses unless the address `target` answers to `getter` is `signer`.
    function _requireRole(address signer, address target, string memory getter, string memory what) internal view {
        address holder = _readAddress(target, getter, what);
        if (holder != signer) {
            revert(
                _why(
                    string.concat(
                        "SIGNER ",
                        vm.toString(signer),
                        " is not the ",
                        getter,
                        " of ",
                        what,
                        " ",
                        vm.toString(target),
                        ", which is ",
                        vm.toString(holder)
                    )
                )
            );
        }
    }

    /// The address a getter without argument answers; refuses, naming it, when it does not answer one.
    function _readAddress(address target, string memory getter, string memory what) internal view returns (address) {
        return abi.decode(_read(target, abi.encodeWithSignature(getter), getter, what), (address));
    }

    /// The return data of a read of `target`; refuses, naming the getter, when the read fails or returns less than a word.
    function _read(address target, bytes memory data, string memory getter, string memory what)
        internal
        view
        returns (bytes memory ret)
    {
        bool ok;
        (ok, ret) = target.staticcall(data);
        if (!ok || ret.length < 32) {
            revert(_why(string.concat(what, " ", vm.toString(target), " does not answer ", getter)));
        }
    }

    function _answers(address target, bytes memory data) private view returns (bool) {
        (bool ok, bytes memory ret) = target.staticcall(data);
        return ok && ret.length >= 32;
    }

    /// The line update-tracker-set reads: `POSE <name>=<address>`.
    function _pose(string memory name, address a) internal pure {
        console2.log(string.concat("POSE ", name, "=", vm.toString(a)));
    }
}
