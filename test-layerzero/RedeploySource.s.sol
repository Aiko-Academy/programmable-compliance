// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {console2} from "forge-std/Script.sol";
import {RedeployBase} from "./RedeployBase.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";
import {ReturnReceiver} from "./ReturnReceiver.sol";
import {BeneficiaryMirrorGate} from "./BeneficiaryMirrorGate.sol";

/// @title RedeploySource
/// @notice The source side of the corridor redeploy, on Ethereum Sepolia (11155111), one broadcast per function, run
///         by test-layerzero/run-step.mjs:
///         `forge script test-layerzero/RedeploySource.s.sol:RedeploySource --sig '<function>()' --sender <SIGNER>`.
///
///         | step                | function          | variables (besides SIGNER)                                     |
///         |---------------------|-------------------|----------------------------------------------------------------|
///         | src-wrap            | wrapper()         | MODEL_WRAP, POSE_NAME                                          |
///         | src-gate            | gate()            | MODEL_WRAP, NEW_WRAP, COUNT                                    |
///         | src-adapter         | adapter()         | MODEL_ADAPTER, NEW_WRAP, POSE_NAME                             |
///         | src-receiver        | returnReceiver()  | MODEL_RETURN_RECEIVER, NEW_ADAPTER, NEW_WRAP, POSE_NAME        |
///         | src-admit-receiver  | admit()           | ADAPTER, COMPOSER                                              |
///         | src-mirror-gate     | mirrorGate()      | MODEL_BENEFICIARY_GATE, NEW_WRAP_SGD, POSE_NAME                |
///         | src-mirror-keys     | mirrorKeys()      | MODEL_BENEFICIARY_GATE, NEW_BENEFICIARY_GATE, KEYS, THRESHOLDS |
///         | src-gate-on-adapter | beneficiaryGate() | NEW_ADAPTER, NEW_BENEFICIARY_GATE, NEW_WRAP_SGD                |
///         | src-bind            | bind()            | MODEL_RETURN_RECEIVER, NEW_RETURN_RECEIVER, NEW_ADAPTER,       |
///         |                     |                   | NEW_WRAP, NEW_COMPOSER                                         |
///
///         KEYS: `<orgId>:<key>` pairs joined by commas (orgId 0x and 64 hex digits, key an address), at least one.
///         THRESHOLDS: `<orgId>:<n>` pairs joined by commas (n a decimal number), set and possibly empty.
///         NEW_WRAP_SGD and NEW_COMPOSER are Arbitrum Sepolia addresses: this script never asks for their code.
///
///         wrapper(), gate() and admit() are RedeployBase's. The rules of every step are written there.
contract RedeploySource is RedeployBase {
    /// BeneficiaryMirrorGate keeps its check codes in a private string[] at slot 2: the length there, the elements at
    /// keccak256(2) + i.
    uint256 private constant CODES_SLOT = 2;
    /// The most codes a model may hold (it holds three): a longer slot 2 is no gate's, and is refused before anything
    /// is allocated for it.
    uint256 private constant MAX_CODES = 16;

    /// One KEYS pair.
    struct Key {
        bytes32 org;
        address key;
    }

    /// One THRESHOLDS pair.
    struct Threshold {
        bytes32 org;
        uint256 n;
    }

    function _chainId() internal pure override returns (uint256) {
        return 11155111;
    }

    function _scriptName() internal pure override returns (string memory) {
        return "RedeploySource";
    }

    // ── adapter(): MODEL_ADAPTER, NEW_WRAP, POSE_NAME ────────────────────────────────────────────────────────────────

    /// @notice The source adapter: a new ComplianceOFTAdapter over the new source wEURX (RedeployBase._adapter), its
    ///         POSE name SRC_ADAPTER_FX.
    function adapter() external {
        _adapter();
    }

    // ── returnReceiver(): MODEL_RETURN_RECEIVER, NEW_ADAPTER, NEW_WRAP, POSE_NAME ────────────────────────────────────

    /// @notice Deploys `new ReturnReceiver(model.endpoint(), NEW_ADAPTER, NEW_WRAP)`: owned by SIGNER (its deployer),
    ///         who must be the model receiver's owner(), and not bound (bind() binds it, once). NEW_ADAPTER must be
    ///         SIGNER's adapter over NEW_WRAP, and NEW_WRAP not the model receiver's wrapper(): the receiver keeps both
    ///         for good.
    function returnReceiver() external {
        address signer = _begin("returnReceiver");
        address model = _envContract("MODEL_RETURN_RECEIVER");
        address newAdapter = _envContract("NEW_ADAPTER");
        address newWrap = _envContract("NEW_WRAP");
        string memory poseName = _envPoseName();
        _requireOwner(signer, model, "MODEL_RETURN_RECEIVER");
        _requireOwner(signer, newAdapter, "NEW_ADAPTER");
        address endpoint = _readAddress(model, "endpoint()", "MODEL_RETURN_RECEIVER");
        if (newWrap == _readAddress(model, "wrapper()", "MODEL_RETURN_RECEIVER")) {
            revert(_why("NEW_WRAP is the model receiver's wrapper(): the new receiver pays in the new wEURX"));
        }
        address wrapped = _readAddress(newAdapter, "policyWrapper()", "NEW_ADAPTER");
        if (wrapped != newWrap) {
            revert(
                _why(
                    string.concat(
                        "NEW_ADAPTER's policyWrapper() is ",
                        vm.toString(wrapped),
                        ", not NEW_WRAP ",
                        vm.toString(newWrap)
                    )
                )
            );
        }

        vm.startBroadcast(signer);
        ReturnReceiver r = new ReturnReceiver(endpoint, newAdapter, newWrap);
        vm.stopBroadcast();

        _pose(poseName, address(r));
    }

    // ── mirrorGate(): MODEL_BENEFICIARY_GATE, NEW_WRAP_SGD, POSE_NAME ────────────────────────────────────────────────

    /// @notice Deploys a new beneficiary gate: every parameter is the model's getter except arrivalWrapper, which is
    ///         NEW_WRAP_SGD (the new wSGDX on Arbitrum Sepolia); the check codes are the model's, read in its storage
    ///         (they have no getter). The model's relayer() must be SIGNER: the new gate's relayer is the model's, and
    ///         mirrorKeys() sends as SIGNER. No key is copied here (mirrorKeys() does it).
    function mirrorGate() external {
        address signer = _begin("mirrorGate");
        address model = _envContract("MODEL_BENEFICIARY_GATE");
        address newWrapSgd = _envAddress("NEW_WRAP_SGD");
        string memory poseName = _envPoseName();
        _requireRole(signer, model, "relayer()", "MODEL_BENEFICIARY_GATE");
        address arrival = _readAddress(model, "arrivalWrapper()", "MODEL_BENEFICIARY_GATE");
        if (newWrapSgd == arrival) {
            revert(_why("NEW_WRAP_SGD is the model's arrivalWrapper(): the new gate binds proofs to the new wSGDX"));
        }
        BeneficiaryMirrorGate m = BeneficiaryMirrorGate(model);
        BeneficiaryMirrorGate.Params memory p = BeneficiaryMirrorGate.Params({
            relayer: m.relayer(),
            foreignChainId: m.foreignChainId(),
            arrivalSeal: m.arrivalSeal(),
            arrivalWrapper: newWrapSgd,
            ttl: m.ttl(),
            skew: m.skew(),
            transitMargin: m.transitMargin(),
            quoteLen: m.quoteLen()
        });
        string[] memory codes = _modelCodes(model);

        vm.startBroadcast(signer);
        BeneficiaryMirrorGate g = new BeneficiaryMirrorGate(p, codes);
        vm.stopBroadcast();

        // read back (the simulated state): the codes' storage is the model's, word for word
        if (vm.load(address(g), bytes32(CODES_SLOT)) != vm.load(model, bytes32(CODES_SLOT))) {
            revert(_why("read back: the new gate's number of codes is not the model's"));
        }
        uint256 base = uint256(keccak256(abi.encode(CODES_SLOT)));
        for (uint256 i; i < codes.length; ++i) {
            if (vm.load(address(g), bytes32(base + i)) != vm.load(model, bytes32(base + i))) {
                revert(_why(string.concat("read back: the new gate's code ", vm.toString(i), " is not the model's")));
            }
        }

        _pose(poseName, address(g));
    }

    // ── mirrorKeys(): MODEL_BENEFICIARY_GATE, NEW_BENEFICIARY_GATE, KEYS, THRESHOLDS ─────────────────────────────────

    /// @notice Copies onto NEW_BENEFICIARY_GATE the keys and thresholds the discovery found on the model: each KEYS
    ///         pair must be active on the model, each THRESHOLDS pair equal to the model's, and an organisation of KEYS
    ///         whose model threshold is not 0 must appear in THRESHOLDS. Only what the new gate lacks is sent, the
    ///         thresholds first (a gate holding a threshold and not yet its keys refuses, never accepts); a replay
    ///         sends nothing. The model receives nothing.
    function mirrorKeys() external {
        address signer = _begin("mirrorKeys");
        address model = _envContract("MODEL_BENEFICIARY_GATE");
        address target = _envContract("NEW_BENEFICIARY_GATE");
        string memory keysText = _envText("KEYS");
        if (bytes(keysText).length == 0) revert(_why("KEYS is empty: at least one <orgId>:<key> pair"));
        string memory thresholdsText = _envText("THRESHOLDS");
        if (target == model) {
            revert(_why("NEW_BENEFICIARY_GATE is MODEL_BENEFICIARY_GATE: mirrorKeys() copies onto a new gate"));
        }
        _requireRole(signer, target, "relayer()", "NEW_BENEFICIARY_GATE");
        Key[] memory keys = _parseKeys(keysText);
        Threshold[] memory thresholds = _parseThresholds(thresholdsText);
        _requireTheModels(BeneficiaryMirrorGate(model), keys, thresholds);

        BeneficiaryMirrorGate g = BeneficiaryMirrorGate(target);
        if (_missing(g, keys, thresholds)) {
            vm.startBroadcast(signer);
            for (uint256 i; i < thresholds.length; ++i) {
                if (g.thresholdOf(thresholds[i].org) != thresholds[i].n) {
                    g.mirrorThreshold(thresholds[i].org, thresholds[i].n);
                }
            }
            for (uint256 i; i < keys.length; ++i) {
                if (!g.keyActive(keys[i].org, keys[i].key)) g.mirrorKey(keys[i].org, keys[i].key, true);
            }
            vm.stopBroadcast();
        } else {
            console2.log("mirrorKeys(): NEW_BENEFICIARY_GATE already holds every pair; nothing sent");
        }

        if (_missing(g, keys, thresholds)) revert(_why("read back: NEW_BENEFICIARY_GATE lacks a pair"));
    }

    // ── beneficiaryGate(): NEW_ADAPTER, NEW_BENEFICIARY_GATE, NEW_WRAP_SGD ───────────────────────────────────────────

    /// @notice Sets NEW_BENEFICIARY_GATE on NEW_ADAPTER (setBeneficiaryGate), if the adapter holds another. The gate's
    ///         relayer() must be SIGNER, as mirrorKeys() requires: the gate's constructor is open, and a gate another
    ///         account relays holds that account's keys. Its arrivalWrapper() must be NEW_WRAP_SGD: a gate checking
    ///         proofs bound to another wrapper is refused.
    function beneficiaryGate() external {
        address signer = _begin("beneficiaryGate");
        address adapter_ = _envContract("NEW_ADAPTER");
        address gate_ = _envContract("NEW_BENEFICIARY_GATE");
        address newWrapSgd = _envAddress("NEW_WRAP_SGD");
        _requireOwner(signer, adapter_, "NEW_ADAPTER");
        _requireRole(signer, gate_, "relayer()", "NEW_BENEFICIARY_GATE");
        address arrival = _readAddress(gate_, "arrivalWrapper()", "NEW_BENEFICIARY_GATE");
        if (arrival != newWrapSgd) {
            revert(
                _why(
                    string.concat(
                        "NEW_BENEFICIARY_GATE's arrivalWrapper() is ",
                        vm.toString(arrival),
                        ", not NEW_WRAP_SGD ",
                        vm.toString(newWrapSgd)
                    )
                )
            );
        }
        if (ComplianceOFTAdapter(adapter_).beneficiaryGate() == gate_) {
            console2.log("beneficiaryGate(): NEW_ADAPTER already holds NEW_BENEFICIARY_GATE; nothing sent");
            return;
        }

        vm.startBroadcast(signer);
        ComplianceOFTAdapter(adapter_).setBeneficiaryGate(gate_);
        vm.stopBroadcast();

        if (ComplianceOFTAdapter(adapter_).beneficiaryGate() != gate_) revert(_why("read back: NEW_ADAPTER's gate"));
    }

    // ── bind(): MODEL_RETURN_RECEIVER, NEW_RETURN_RECEIVER, NEW_ADAPTER, NEW_WRAP, NEW_COMPOSER ──────────────────────

    /// @notice Binds NEW_COMPOSER on NEW_RETURN_RECEIVER (bindComposer). The binding is set once and cannot be undone:
    ///         a wrong composer means a new receiver, its admission, new conduits and a new composer (plan section 5).
    ///         On Sepolia this checks its own side only: NEW_RETURN_RECEIVER is SIGNER's, not bound yet, built over
    ///         NEW_ADAPTER and NEW_WRAP; MODEL_RETURN_RECEIVER is another receiver, SIGNER's (as returnReceiver()
    ///         requires); NEW_COMPOSER is not zero and not the model's trustedComposer(). These checks do not prove the
    ///         model is the old generation's bound receiver: an unbound receiver of SIGNER answers a zero
    ///         trustedComposer() and passes them. run-step takes MODEL_RETURN_RECEIVER from the pin. NEW_COMPOSER lives
    ///         on Arbitrum Sepolia: its code is never asked for here, so its side there (returnReceiver(), adapter(),
    ///         the reception adapter's composers(), wrapperSgd()) must be read before this step. A rerun is refused:
    ///         the receiver is bound.
    function bind() external {
        address signer = _begin("bind");
        address model = _envContract("MODEL_RETURN_RECEIVER");
        address receiver = _envContract("NEW_RETURN_RECEIVER");
        address newAdapter = _envContract("NEW_ADAPTER");
        address newWrap = _envContract("NEW_WRAP");
        address composer = _envAddress("NEW_COMPOSER");
        _requireOwner(signer, receiver, "NEW_RETURN_RECEIVER");
        address bound = _readAddress(receiver, "trustedComposer()", "NEW_RETURN_RECEIVER");
        if (bound != address(0)) {
            revert(
                _why(
                    string.concat(
                        "NEW_RETURN_RECEIVER is already bound to ",
                        vm.toString(bound),
                        ": the binding is set once and cannot be undone"
                    )
                )
            );
        }
        address over = _readAddress(receiver, "adapter()", "NEW_RETURN_RECEIVER");
        if (over != newAdapter) {
            revert(
                _why(
                    string.concat(
                        "NEW_RETURN_RECEIVER's adapter() is ",
                        vm.toString(over),
                        ", not NEW_ADAPTER ",
                        vm.toString(newAdapter)
                    )
                )
            );
        }
        over = _readAddress(receiver, "wrapper()", "NEW_RETURN_RECEIVER");
        if (over != newWrap) {
            revert(
                _why(
                    string.concat(
                        "NEW_RETURN_RECEIVER's wrapper() is ",
                        vm.toString(over),
                        ", not NEW_WRAP ",
                        vm.toString(newWrap)
                    )
                )
            );
        }
        // the model is another receiver than the one being bound, and SIGNER's; its trustedComposer() stands for the
        // old composer (a getter: run-step takes the model from the pin)
        if (model == receiver) {
            revert(_why("MODEL_RETURN_RECEIVER is NEW_RETURN_RECEIVER: the model is the old generation's receiver"));
        }
        _requireOwner(signer, model, "MODEL_RETURN_RECEIVER");
        if (composer == _readAddress(model, "trustedComposer()", "MODEL_RETURN_RECEIVER")) {
            revert(_why("NEW_COMPOSER is the model receiver's trustedComposer(), the old composer"));
        }

        vm.startBroadcast(signer);
        ReturnReceiver(receiver).bindComposer(composer);
        vm.stopBroadcast();

        if (ReturnReceiver(receiver).trustedComposer() != composer) {
            revert(_why("read back: NEW_RETURN_RECEIVER's trustedComposer()"));
        }
    }

    // ── mirrorGate()'s parts ─────────────────────────────────────────────────────────────────────────────────────────

    /// The model's check codes, read in its storage: the length at slot 2, bounded before anything is allocated, then
    /// each element at keccak256(2) + i, a short string (its bytes, then twice its length in the last byte). A long
    /// string (the low bit of the element set) is stored elsewhere: it is refused.
    function _modelCodes(address model) private view returns (string[] memory codes) {
        uint256 n = uint256(vm.load(model, bytes32(CODES_SLOT)));
        if (n > MAX_CODES) {
            revert(
                _why(
                    string.concat(
                        "MODEL_BENEFICIARY_GATE's slot 2 holds ",
                        vm.toString(n),
                        ", more than ",
                        vm.toString(MAX_CODES),
                        " codes: not a gate's check codes"
                    )
                )
            );
        }
        uint256 base = uint256(keccak256(abi.encode(CODES_SLOT)));
        codes = new string[](n);
        for (uint256 i; i < n; ++i) {
            bytes32 word = vm.load(model, bytes32(base + i));
            uint256 last = uint256(word) & 0xff;
            if (last & 1 == 1 || last > 62) {
                revert(
                    _why(
                        string.concat(
                            "MODEL_BENEFICIARY_GATE's code ",
                            vm.toString(i),
                            " is not a short string (32 bytes or more): only short strings are copied"
                        )
                    )
                );
            }
            bytes memory text = new bytes(last / 2);
            for (uint256 j; j < text.length; ++j) {
                text[j] = word[j];
            }
            codes[i] = string(text);
        }
    }

    // ── mirrorKeys()'s parts ─────────────────────────────────────────────────────────────────────────────────────────

    /// Refuses unless every pair is the model's: each key active, each threshold equal, and every organisation of
    /// KEYS whose model threshold is not 0 named in THRESHOLDS.
    function _requireTheModels(BeneficiaryMirrorGate m, Key[] memory keys, Threshold[] memory thresholds)
        private
        view
    {
        for (uint256 i; i < keys.length; ++i) {
            if (!m.keyActive(keys[i].org, keys[i].key)) {
                revert(
                    _why(
                        string.concat(
                            "KEYS pair ",
                            vm.toString(i),
                            ": the model does not hold key ",
                            vm.toString(keys[i].key),
                            " for organisation ",
                            vm.toString(keys[i].org)
                        )
                    )
                );
            }
        }
        for (uint256 i; i < thresholds.length; ++i) {
            uint256 held = m.thresholdOf(thresholds[i].org);
            if (held != thresholds[i].n) {
                revert(
                    _why(
                        string.concat(
                            "THRESHOLDS pair ",
                            vm.toString(i),
                            ": the model's threshold for organisation ",
                            vm.toString(thresholds[i].org),
                            " is ",
                            vm.toString(held),
                            ", not ",
                            vm.toString(thresholds[i].n)
                        )
                    )
                );
            }
        }
        for (uint256 i; i < keys.length; ++i) {
            uint256 held = m.thresholdOf(keys[i].org);
            if (held == 0) continue;
            bool named;
            for (uint256 j; j < thresholds.length && !named; ++j) {
                named = thresholds[j].org == keys[i].org;
            }
            if (!named) {
                revert(
                    _why(
                        string.concat(
                            "THRESHOLDS does not name organisation ",
                            vm.toString(keys[i].org),
                            " of KEYS, whose threshold on the model is ",
                            vm.toString(held)
                        )
                    )
                );
            }
        }
    }

    /// Whether the new gate lacks one of the pairs.
    function _missing(BeneficiaryMirrorGate g, Key[] memory keys, Threshold[] memory thresholds)
        private
        view
        returns (bool)
    {
        for (uint256 i; i < thresholds.length; ++i) {
            if (g.thresholdOf(thresholds[i].org) != thresholds[i].n) return true;
        }
        for (uint256 i; i < keys.length; ++i) {
            if (!g.keyActive(keys[i].org, keys[i].key)) return true;
        }
        return false;
    }

    function _parseKeys(string memory text) private view returns (Key[] memory keys) {
        string[] memory pairs = vm.split(text, ",");
        keys = new Key[](pairs.length);
        for (uint256 i; i < pairs.length; ++i) {
            string[] memory parts = vm.split(pairs[i], ":");
            bool ok = parts.length == 2;
            uint256 org;
            uint256 key;
            if (ok) (ok, org) = _hex(parts[0], 64);
            if (ok) (ok, key) = _hex(parts[1], 40);
            if (!ok) {
                revert(
                    _why(
                        string.concat(
                            "KEYS pair ",
                            vm.toString(i),
                            " \"",
                            pairs[i],
                            "\" is not <orgId>:<key> (0x and 64 hex digits, then 0x and 40 hex digits)"
                        )
                    )
                );
            }
            keys[i] = Key({org: bytes32(org), key: address(uint160(key))});
        }
    }

    function _parseThresholds(string memory text) private view returns (Threshold[] memory thresholds) {
        if (bytes(text).length == 0) return thresholds;
        string[] memory pairs = vm.split(text, ",");
        thresholds = new Threshold[](pairs.length);
        for (uint256 i; i < pairs.length; ++i) {
            string[] memory parts = vm.split(pairs[i], ":");
            bool ok = parts.length == 2;
            uint256 org;
            uint256 n;
            if (ok) (ok, org) = _hex(parts[0], 64);
            if (ok) (ok, n) = _decimal(parts[1]);
            if (!ok) {
                revert(
                    _why(
                        string.concat(
                            "THRESHOLDS pair ",
                            vm.toString(i),
                            " \"",
                            pairs[i],
                            "\" is not <orgId>:<n> (0x and 64 hex digits, then a decimal number)"
                        )
                    )
                );
            }
            thresholds[i] = Threshold({org: bytes32(org), n: n});
        }
    }

    /// `s` read as 0x and exactly `digits` hex digits (either case).
    function _hex(string memory s, uint256 digits) private pure returns (bool ok, uint256 v) {
        bytes memory b = bytes(s);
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

    /// `s` read as a decimal number: digits only, at least one, no overflow.
    function _decimal(string memory s) private pure returns (bool ok, uint256 v) {
        bytes memory b = bytes(s);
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

    /// A required text variable: set, possibly empty (the caller decides what an empty value means).
    function _envText(string memory name) private view returns (string memory text) {
        try vm.envString(name) returns (string memory value) {
            text = value;
        } catch {
            revert(_why(string.concat(name, " is required: a list of pairs, with no default")));
        }
    }
}
