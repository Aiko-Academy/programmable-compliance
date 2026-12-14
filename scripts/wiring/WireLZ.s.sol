// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {OptionsBuilder} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oapp/libs/OptionsBuilder.sol";

// The types and interfaces below are declared HERE, identical to the upstream ABI, so that nothing is imported
// from the plumbing layer under a source-available licence (UlnBase, SendLibBase, IMessageLibManager). Same rule
// as ComplianceOFTAdapter: the permissive (oapp) layer is imported, the plumbing is called by address.
struct UlnConfig {
    uint64 confirmations;
    uint8 requiredDVNCount;
    uint8 optionalDVNCount;
    uint8 optionalDVNThreshold;
    address[] requiredDVNs;
    address[] optionalDVNs;
}

struct ExecutorConfig {
    uint32 maxMessageSize;
    address executor;
}

struct SetConfigParam {
    uint32 eid;
    uint32 configType;
    bytes config;
}

struct EnforcedOptionParam {
    uint32 eid;
    uint16 msgType;
    bytes options;
}

interface ILzEndpointWiring {
    function setSendLibrary(address oapp, uint32 eid, address lib) external;
    function getSendLibrary(address sender, uint32 eid) external view returns (address);
    function isDefaultSendLibrary(address sender, uint32 eid) external view returns (bool);
    function setReceiveLibrary(address oapp, uint32 eid, address lib, uint256 gracePeriod) external;
    function getReceiveLibrary(address receiver, uint32 eid) external view returns (address lib, bool isDefault);
    function setConfig(address oapp, address lib, SetConfigParam[] calldata params) external;
    function delegates(address oapp) external view returns (address);
    function eid() external view returns (uint32);
}

interface ILzSendLibRaw {
    function getAppUlnConfig(address oapp, uint32 remoteEid) external view returns (UlnConfig memory);
    function executorConfigs(address oapp, uint32 remoteEid) external view returns (uint32, address);
}

interface ILzReceiveLibRaw {
    function getAppUlnConfig(address oapp, uint32 remoteEid) external view returns (UlnConfig memory);
}

interface IOAppWiring {
    function owner() external view returns (address);
    function setDelegate(address delegate) external;
    function transferOwnership(address newOwner) external;
    function setPeer(uint32 eid, bytes32 peer) external;
    function peers(uint32 eid) external view returns (bytes32);
    function setEnforcedOptions(EnforcedOptionParam[] calldata params) external;
    function enforcedOptions(uint32 eid, uint16 msgType) external view returns (bytes memory);
}

/// @title WireLZ
/// @notice Complete wiring of a corridor adapter (peer, send and receive libraries, ULN config, executor,
///         enforced options) and its read-back from the chain. Before it, the corridor only set `setPeer` and ran
///         on the LayerZero DEFAULTS (measured on 2026-10-16: `isDefaultSendLibrary` true, empty
///         `enforcedOptions`, inherited ULN config). A default is not our security model: LayerZero can change it
///         and nothing pins it.
///
///         Two entry points, one source of truth (`_spec`):
///           - `check()`: read only. Compares the chain state with the specification and REVERTS if any
///             discrepancy remains. This is the proof to replay after every action; read the verdict from the
///             exit code, not from a log.
///           - `run()`: sets what differs, under the adapter's delegate. Without `--broadcast` it is a simulation.
///
///         What was pinned on 2026-10-16 was WHAT WAS ALREADY EFFECTIVE (2 confirmations, one required DVN = LayerZero
///         Labs, default executor, 10,000 bytes). On 2026-10-20 a second required DVN was added (`dvn2`): two verifiers
///         must confirm. Changing the DVN set again (for example to a compliance DVN) is another line of `_spec`,
///         applied by this same script.
///
///         Enforced options ADD to the caller's options (the executor sums the `lzReceive` gas and the
///         `lzCompose` gas). Once they are set, the caller sends no options: a send that repeated the same
///         amounts would count them twice.
///
///         Control surface: the owner of the adapter is also its delegate, and either can replace the DVN set or the
///         peer, which is enough to forge messages and drain the lockbox. On a testnet the deployer key holds both.
///         `check()` requires the owner to be a contract (multisig or timelock) and fails on an EOA unless
///         REQUIRE_CONTRACT_OWNER is exactly "false" (then an EOA is a warning). `handover()` moves delegate and ownership
///         to NEW_OWNER in one broadcast, and an interrupted handover is finished by running it again.
///
///         Env, required on both chains with no default (an unset or empty one is refused naming it: a default would
///         silently read the live pair): LOCAL_ADAPTER (an address that holds code on the chain being run) and
///         REMOTE_ADAPTER (never the zero address: an empty peer would read as equal to it), EXTRA_REQUIRED_DVN (the
///         second required DVN of the send and the receive ULN config, an address ON THE CHAIN BEING RUN; the zero
///         address, typed, means "no second DVN"), ENFORCED_LZRECEIVE_GAS and
///         ENFORCED_COMPOSE_GAS (at most uint128; the compose amount is applied in the Sepolia to Arbitrum direction
///         only: the return path has no composer). The FX corridor's values are 500000 and 4500000.
///         check() also requires RECEIVE_OPTIONAL_DVN_COUNT, 255 or 0: the optional DVN count it expects on the
///         RECEIVE side (255 is "explicitly none"; 0 is a receive side that inherits LayerZero's default, as the live
///         Arbitrum Sepolia adapter does). The send side is always expected at 255. run() does not read it: it always
///         writes 255 on both sides (ruled on 2026-12-12).
///         run() broadcasts as SIGNER, which must be both the adapter's owner and its endpoint delegate; handover()
///         as SIGNER, the adapter's owner, whose endpoint delegate is SIGNER or already NEW_OWNER.
///         REQUIRE_CONTRACT_OWNER and ALLOW_EOA_OWNER (flags), NEW_OWNER and HANDOVER_CONFIRM (the same address, typed
///         twice) drive the control surface. See scripts/wiring/README.md.
///
///         No refusal and no line this script prints carries the value of a variable: a refusal names the variable
///         and the form it expects. Each variable is read only after vm.envExists (a value that is not valid UTF-8
///         reads as unset, never quoted by forge's error), as text through vm.envString, whose value forge masks in the
///         trace of a failed run, then parsed in plain Solidity: an address is 0x and 40 hex digits, a gas amount
///         decimal digits, a flag exactly "true" (on) or "false", empty or unset (off), anything else refused. check()
///         reads REQUIRE_CONTRACT_OWNER strict by default, as ALLOW_EOA_OWNER is read: on unless it is exactly "false"
///         ("true", empty or unset are on), anything else refused; run()'s read-back of its own writes reads it as a
///         plain flag. No other cheatcode sees a value: forge prints the argument of any other cheatcode in a failed
///         run's trace, and its typed env reads quote a value with an escaped character (a trailing carriage return) in
///         their parse errors.
///         check() prints the values it read once all of them are well formed.
///
///         A flag that is not valid UTF-8 reads as unset: ALLOW_EOA_OWNER so off, and check()'s REQUIRE_CONTRACT_OWNER
///         so on, both the strict side. Residual: run()'s read-back reads such a REQUIRE_CONTRACT_OWNER as off, as it
///         reads an unset one; test-layerzero/run-step.mjs's rows set the flags themselves.
contract WireLZ is Script {
    using OptionsBuilder for bytes;

    uint32 internal constant CONFIG_TYPE_EXECUTOR = 1;
    uint32 internal constant CONFIG_TYPE_ULN = 2;
    uint16 internal constant MSG_SEND = 1;
    uint16 internal constant MSG_SEND_AND_CALL = 2;
    uint8 internal constant NIL_DVN_COUNT = type(uint8).max;

    struct Spec {
        string name;
        uint32 localEid;
        uint32 remoteEid;
        address endpoint;
        address sendLib;
        address recvLib;
        address executor;
        address dvn; // the required DVN on THIS chain (the same logical DVN has another address on the other chain)
        address dvn2; // second required DVN on THIS chain (EXTRA_REQUIRED_DVN overrides the default), zero for none
        address adapter;
        address remoteAdapter;
        bool enforce; // enforced options on the plain message (SEND): lzReceive
        bool compose; // and on SEND_AND_CALL (lzCompose): only where a composer waits (Sepolia to Arbitrum direction)
        uint32 maxMessageSize;
        uint64 confirmations;
    }

    uint256 internal bad;

    // ── specification: values come from the LayerZero metadata API (read on 2026-10-16) ─────────────────────────
    //   https://metadata.layerzero-api.com/v1/metadata, keys `sepolia-testnet` (EID 40161) and `arbitrum-sepolia`
    //   (EID 40231). The ULN and executor values were read ON the chain (`getConfig`) the same day and match the
    //   defaults: we pin what is effective, we do not change it. Shared endpoint v2, read back.

    function _spec() internal view returns (Spec memory s) {
        if (block.chainid == 11155111) {
            s = Spec({
                name: "Sepolia",
                localEid: 40161,
                remoteEid: 40231,
                endpoint: vm.parseAddress("0x6edce65403992e310a62460808c4b910d972f10f"),
                sendLib: vm.parseAddress("0xcc1ae8cf5d3904cef3360a9532b477529b177cce"),
                recvLib: vm.parseAddress("0xdaf00f5ee2158dd58e0d3857851c432e34a3a851"),
                executor: vm.parseAddress("0x718b92b5cb0a5552039b593faf724d182a881eda"),
                dvn: vm.parseAddress("0x8eebf8b423b73bfca51a1db4b7354aa0bfca9193"), // LayerZero Labs
                dvn2: address(0), // the three variables are read below, in a fixed order
                adapter: address(0),
                remoteAdapter: address(0),
                enforce: true,
                compose: true,
                maxMessageSize: 10000,
                confirmations: 2
            });
        } else if (block.chainid == 421614) {
            s = Spec({
                name: "Arbitrum Sepolia",
                localEid: 40231,
                remoteEid: 40161,
                endpoint: vm.parseAddress("0x6edce65403992e310a62460808c4b910d972f10f"),
                sendLib: vm.parseAddress("0x4f7cd4da19abb31b0ec98b9066b9e857b1bf9c0e"),
                recvLib: vm.parseAddress("0x75db67cdab2824970131d5aa9cecfc9f69c69636"),
                executor: vm.parseAddress("0x5df3a1cebbd9c8ba7f8df51fd632a9aef8308897"),
                dvn: vm.parseAddress("0x53f488e93b4f1b60e8e83aa374dbe1780a1ee8a8"), // LayerZero Labs
                dvn2: address(0), // the three variables are read below, in a fixed order
                adapter: address(0),
                remoteAdapter: address(0),
                enforce: true,
                compose: false,
                maxMessageSize: 10000,
                confirmations: 2
            });
        } else {
            revert(
                string.concat(
                    "WireLZ: chain ", vm.toString(block.chainid), " is outside the corridor (11155111, 421614)"
                )
            );
        }
        s.adapter = _requiredAddress("LOCAL_ADAPTER");
        // A mistyped adapter would otherwise end in a revert without a reason on the first read of it.
        require(s.adapter.code.length > 0, "WireLZ: LOCAL_ADAPTER holds no code on this chain (the adapter's address expected)");
        s.remoteAdapter = _requiredAddress("REMOTE_ADAPTER");
        // run() would set no peer for it, and check() would read an empty peer as equal to it: a fresh adapter would
        // pass for wired. Unlike EXTRA_REQUIRED_DVN, a typed zero has no meaning here.
        require(s.remoteAdapter != address(0), "WireLZ: REMOTE_ADAPTER is the zero address (the remote chain's adapter expected)");
        s.dvn2 = _requiredAddress("EXTRA_REQUIRED_DVN");
    }

    /// @param optionalCount NIL_DVN_COUNT (255) is "no optional DVN" written explicitly: it is what run() writes on
    ///        both sides. Left at 0, a side inherits any optional DVN that LayerZero adds to the default one day; check()
    ///        expects 0 on the receive side only when RECEIVE_OPTIONAL_DVN_COUNT says so (a live receive side that
    ///        inherits the default).
    function _ulnSpec(Spec memory s, uint8 optionalCount) internal pure returns (UlnConfig memory u) {
        // The ULN requires the DVN list sorted ascending and without duplicates.
        uint8 n = s.dvn2 == address(0) ? 1 : 2;
        address[] memory req = new address[](n);
        if (n == 1) {
            req[0] = s.dvn;
        } else {
            require(s.dvn2 != s.dvn, "WireLZ: EXTRA_REQUIRED_DVN equals the first DVN");
            (req[0], req[1]) = s.dvn < s.dvn2 ? (s.dvn, s.dvn2) : (s.dvn2, s.dvn);
        }
        u = UlnConfig({
            confirmations: s.confirmations,
            requiredDVNCount: n,
            optionalDVNCount: optionalCount,
            optionalDVNThreshold: 0,
            requiredDVNs: req,
            optionalDVNs: new address[](0)
        });
    }

    function _optionsSpec(uint128 lzReceiveGas, uint128 composeGas, uint16 msgType) internal pure returns (bytes memory o) {
        o = OptionsBuilder.newOptions().addExecutorLzReceiveOption(lzReceiveGas, 0);
        if (msgType == MSG_SEND_AND_CALL) o = o.addExecutorLzComposeOption(0, composeGas, 0);
    }

    function _gas() internal view returns (uint128 rcv, uint128 cmp) {
        rcv = _requiredGas("ENFORCED_LZRECEIVE_GAS");
        cmp = _requiredGas("ENFORCED_COMPOSE_GAS");
    }

    // ── variables: read as text after vm.envExists, parsed in plain Solidity ───────────────────────────────────────
    //   A required variable has no default: unset or empty, it is refused naming it. A refusal names the variable and
    //   the form it expects, never the value: a secret pasted into the wrong variable must not reach a terminal or a
    //   log. The text is handed to no cheatcode and no console2.log; it is compared and parsed here.

    /// The text of variable `name`, "" when unset. vm.envExists comes first: it reads a value that is not valid UTF-8
    /// as unset, where vm.envString's error would quote it.
    function _envText(string memory name) internal view returns (bytes memory text) {
        if (vm.envExists(name)) text = bytes(vm.envString(name));
    }

    /// The text of a required variable.
    function _required(string memory name) internal view returns (bytes memory text) {
        text = _envText(name);
        require(text.length > 0, string.concat("WireLZ: ", name, " is required (unset or empty)"));
    }

    /// A required address: 0x and 40 hex digits. The zero address is accepted here; each caller says what it means.
    function _requiredAddress(string memory name) internal view returns (address) {
        (bool ok, uint256 v) = _hexDigits(_required(name), 40);
        require(ok, string.concat("WireLZ: ", name, " is not an address (0x and 40 hex digits expected)"));
        return address(uint160(v));
    }

    // The options builder takes uint128: a larger amount would be truncated without a word, so it is refused.
    function _requiredGas(string memory name) internal view returns (uint128) {
        (bool ok, uint256 g) = _decimalDigits(_required(name));
        require(ok, string.concat("WireLZ: ", name, " is not a gas amount (decimal digits expected)"));
        require(g <= type(uint128).max, string.concat("WireLZ: ", name, " is above uint128 (a gas amount expected)"));
        return uint128(g);
    }

    // The optional DVN count check() expects on the receive side: exactly "255" or "0", nothing else.
    function _receiveOptionalCount() internal view returns (uint8) {
        bytes32 v = keccak256(_required("RECEIVE_OPTIONAL_DVN_COUNT"));
        if (v == keccak256("255")) return NIL_DVN_COUNT;
        if (v == keccak256("0")) return 0;
        revert("WireLZ: RECEIVE_OPTIONAL_DVN_COUNT must be 255 (explicitly none) or 0 (inherited default)");
    }

    /// A flag: exactly "true" is set; "false", empty or unset is not; any other text is refused naming the variable.
    function _flag(string memory name) internal view returns (bool) {
        bytes32 v = keccak256(_envText(name));
        if (v == keccak256("true")) return true;
        if (v == keccak256("false") || v == keccak256("")) return false;
        revert(string.concat("WireLZ: ", name, " must be true or false, or empty or unset (its value is not printed)"));
    }

    /// check()'s REQUIRE_CONTRACT_OWNER, with the polarity of ALLOW_EOA_OWNER: a contract owner is required unless the
    /// flag is exactly "false"; "true", empty, unset, or not valid UTF-8 (read as unset) require it; any other text is
    /// refused naming the variable, never read as "false".
    function _contractOwnerRequired() internal view returns (bool) {
        bytes32 v = keccak256(_envText("REQUIRE_CONTRACT_OWNER"));
        if (v == keccak256("false")) return false;
        if (v == keccak256("true") || v == keccak256("")) return true;
        revert(
            "WireLZ: REQUIRE_CONTRACT_OWNER must be true or false, or empty or unset (a contract owner required; its value is not printed)"
        );
    }

    /// `b` read as 0x and exactly `digits` hex digits (either case), in plain Solidity (copied from RedeployBase).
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

    /// `b` read as a decimal number, in plain Solidity: digits only, at least one, no overflow (copied from
    /// RedeployBase).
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

    // W2: run() is signed by SIGNER, which must hold the adapter (owner and endpoint delegate) before any write.
    function _signer(Spec memory s) internal view returns (address signer) {
        signer = _requiredAddress("SIGNER");
        require(signer == IOAppWiring(s.adapter).owner(), "WireLZ: SIGNER is not the adapter's owner");
        require(
            signer == ILzEndpointWiring(s.endpoint).delegates(s.adapter), "WireLZ: SIGNER is not the adapter's endpoint delegate"
        );
    }

    // ── read: one discrepancy per line, one revert at the end ────────────────────────────────────────────────────

    function check() external {
        Spec memory s = _spec();
        (uint128 g, uint128 c) = _gas();
        uint8 recvOptional = _receiveOptionalCount();
        // Every variable is well formed by now: what was read, and what is expected, is printed before the reads.
        console2.log("== WireLZ check :", s.name, "chainid", block.chainid);
        console2.log("   block", block.number);
        console2.log("   read     adapter (LOCAL_ADAPTER)                :", s.adapter);
        console2.log("   read     remote adapter (REMOTE_ADAPTER)        :", s.remoteAdapter);
        console2.log("   read     second required DVN (EXTRA_REQUIRED_DVN):", s.dvn2);
        console2.log("   read     lzReceive gas (ENFORCED_LZRECEIVE_GAS) :", uint256(g));
        console2.log("   read     lzCompose gas (ENFORCED_COMPOSE_GAS)   :", uint256(c));
        if (!s.compose) console2.log("            (no compose option on this chain: the lzCompose amount is not applied)");
        console2.log("   expect   send optional DVN count                :", uint256(NIL_DVN_COUNT));
        console2.log("   expect   receive optional DVN count             :", uint256(recvOptional));
        _checkAll(s, g, c, recvOptional, true);
        console2.log(bad == 0 ? "== CONFORMING: 0 discrepancy" : "== DISCREPANCIES (see above)");
        require(bad == 0, "WireLZ: wiring discrepancies");
    }

    function _ok(bool cond, string memory label) internal {
        if (cond) {
            console2.log("   ok     ", label);
        } else {
            console2.log("   DIFF   ", label);
            bad++;
        }
    }

    /// @param strictOwner true for check() (_contractOwnerRequired), false for run()'s read-back of its own writes
    ///        (_flag): see _checkControl.
    function _checkAll(Spec memory s, uint128 g, uint128 c, uint8 recvOptional, bool strictOwner) internal {
        ILzEndpointWiring ep = ILzEndpointWiring(s.endpoint);
        IOAppWiring app = IOAppWiring(s.adapter);

        // target witness: the endpoint answers with the expected EID, otherwise we are reading the wrong chain
        _ok(ep.eid() == s.localEid, "endpoint.eid() == expected local EID");
        _ok(ep.delegates(s.adapter) == app.owner(), "adapter delegate == adapter owner");
        _checkControl(app.owner(), strictOwner);
        if (s.dvn2 != address(0)) {
            _ok(s.dvn2.code.length > 0, "second required DVN has code on this chain");
        }

        _ok(app.peers(s.remoteEid) == bytes32(uint256(uint160(s.remoteAdapter))), "peer(remoteEid) == remote adapter");

        // send library: EXPLICIT (isDefault false) and equal to the specification
        (address rl, bool rDef) = ep.getReceiveLibrary(s.adapter, s.remoteEid);
        _ok(!ep.isDefaultSendLibrary(s.adapter, s.remoteEid), "SEND library pinned (not the default)");
        _ok(ep.getSendLibrary(s.adapter, s.remoteEid) == s.sendLib, "send library == expected sendUln302");
        _ok(!rDef, "RECEIVE library pinned (not the default)");
        _ok(rl == s.recvLib, "receive library == expected receiveUln302");

        // send config: the RAW value set by the application (getAppUlnConfig), not the effective value merged
        // with the default: only the raw value tells "pinned" from "inherited". The send side is always expected
        // at 255; the receive side at the count the caller states.
        _ulnEq(ILzSendLibRaw(s.sendLib).getAppUlnConfig(s.adapter, s.remoteEid), _ulnSpec(s, NIL_DVN_COUNT), "send ULN");
        _ulnEq(
            ILzReceiveLibRaw(s.recvLib).getAppUlnConfig(s.adapter, s.remoteEid), _ulnSpec(s, recvOptional), "receive ULN"
        );
        (uint32 mms, address exec) = ILzSendLibRaw(s.sendLib).executorConfigs(s.adapter, s.remoteEid);
        _ok(mms == s.maxMessageSize && exec == s.executor, "executor + max size pinned (raw)");

        if (s.enforce) {
            _ok(
                keccak256(app.enforcedOptions(s.remoteEid, MSG_SEND)) == keccak256(_optionsSpec(g, c, MSG_SEND)),
                "enforced options SEND (lzReceive)"
            );
            if (s.compose) {
                _ok(
                    keccak256(app.enforcedOptions(s.remoteEid, MSG_SEND_AND_CALL))
                        == keccak256(_optionsSpec(g, c, MSG_SEND_AND_CALL)),
                    "enforced options SEND_AND_CALL (lzReceive + lzCompose)"
                );
            }
        }
    }

    // The owner and the delegate can swap the DVN set or the peer, so they control the lockbox. check() requires a
    // contract owner unless REQUIRE_CONTRACT_OWNER is exactly "false" (an EOA is then a demo setting, reported as a
    // warning). run()'s read-back of its own writes, signed by SIGNER, an account, keeps the flag's plain reading: a
    // failure on an EOA owner only when REQUIRE_CONTRACT_OWNER=true (the keyed rows wire-src and wire-dest set none).
    function _checkControl(address owner_, bool strictOwner) internal {
        bool isContract = owner_.code.length > 0;
        console2.log("   owner/delegate :", owner_);
        if (strictOwner ? _contractOwnerRequired() : _flag("REQUIRE_CONTRACT_OWNER")) {
            _ok(isContract, "owner is a contract (multisig or timelock)");
        } else if (isContract) {
            console2.log("   info    owner is a contract");
        } else {
            console2.log("   WARN    owner is an EOA: acceptable on a demo, not in production");
        }
    }

    function _ulnSame(UlnConfig memory got, UlnConfig memory want) internal pure returns (bool) {
        return got.confirmations == want.confirmations && got.requiredDVNCount == want.requiredDVNCount
            && got.optionalDVNCount == want.optionalDVNCount && got.optionalDVNThreshold == want.optionalDVNThreshold
            && keccak256(abi.encode(got.requiredDVNs)) == keccak256(abi.encode(want.requiredDVNs))
            && keccak256(abi.encode(got.optionalDVNs)) == keccak256(abi.encode(want.optionalDVNs));
    }

    function _ulnEq(UlnConfig memory got, UlnConfig memory want, string memory label) internal {
        _ok(_ulnSame(got, want), label);
    }

    // ── hand over: delegate and owner to a secure address ───────────────────────────────────────────────────────

    /// @notice Moves the delegate, then the ownership, of the adapter to NEW_OWNER. The delegate goes first
    ///         because `setDelegate` is owner-only. Both are immediate: a wrong address is final, hence the
    ///         guards: NEW_OWNER must be a contract (unless ALLOW_EOA_OWNER=true), must not be the adapter, the
    ///         remote adapter or the endpoint, HANDOVER_CONFIRM must repeat it, and the move is a simulation without
    ///         --broadcast. It is signed by SIGNER, the adapter's owner. After it, `run()` must be signed by
    ///         NEW_OWNER, so the multisig has to be able to send the transactions `run()` lists.
    ///
    ///         Finished by a rerun, from chain state alone: the two moves are two transactions, so a run interrupted
    ///         after `setDelegate` is mined leaves the delegate at NEW_OWNER and the owner at SIGNER. The rerun accepts
    ///         a delegate that is SIGNER or already NEW_OWNER, skips `setDelegate` in the second case and sends
    ///         `transferOwnership` alone. Any other delegate is refused before any write. A handover already complete
    ///         (NEW_OWNER is the owner) is refused and writes nothing.
    function handover() external {
        Spec memory s = _spec();
        IOAppWiring app = IOAppWiring(s.adapter);
        ILzEndpointWiring ep = ILzEndpointWiring(s.endpoint);
        require(ep.eid() == s.localEid, "WireLZ: the endpoint does not carry the expected EID");
        address signer = _requiredAddress("SIGNER");
        address to = _requiredAddress("NEW_OWNER");
        require(_requiredAddress("HANDOVER_CONFIRM") == to, "WireLZ: HANDOVER_CONFIRM must repeat NEW_OWNER");
        require(to != address(0), "WireLZ: NEW_OWNER is the zero address");
        // An adapter that owned itself, or held by the other chain's adapter or by the endpoint, could never be
        // configured again.
        require(to != s.adapter, "WireLZ: NEW_OWNER is the adapter itself (LOCAL_ADAPTER)");
        require(to != s.remoteAdapter, "WireLZ: NEW_OWNER is the remote adapter (REMOTE_ADAPTER)");
        require(to != s.endpoint, "WireLZ: NEW_OWNER is the LayerZero endpoint");

        address owner_ = app.owner();
        require(to != owner_, "WireLZ: NEW_OWNER is already the adapter's owner (nothing to hand over)");
        require(signer == owner_, "WireLZ: SIGNER is not the adapter's owner");
        address delegate_ = ep.delegates(s.adapter);
        require(
            delegate_ == signer || delegate_ == to, "WireLZ: the adapter's endpoint delegate is neither SIGNER nor NEW_OWNER"
        );
        // Read even when NEW_OWNER holds code: a malformed flag is refused, never ignored.
        bool allowEoaOwner = _flag("ALLOW_EOA_OWNER");
        require(
            to.code.length > 0 || allowEoaOwner,
            "WireLZ: NEW_OWNER has no code on this chain (multisig or timelock expected)"
        );

        console2.log("== WireLZ handover :", s.name, "adapter", s.adapter);
        console2.log("   owner    from", owner_);
        console2.log("   delegate from", delegate_);
        console2.log("   to           ", to);
        vm.startBroadcast(signer);
        if (delegate_ != to) {
            app.setDelegate(to);
            console2.log("   set   setDelegate");
        } else {
            console2.log("   skip  setDelegate (the delegate is already NEW_OWNER: an interrupted handover is finished)");
        }
        app.transferOwnership(to);
        console2.log("   set   transferOwnership");
        vm.stopBroadcast();
        console2.log("   read back with check() in a separate command");
    }

    // ── set: only what differs ───────────────────────────────────────────────────────────────────────────────────

    /// @notice Every variable is read, and SIGNER checked against the adapter's owner and delegate, before the first
    ///         write. RECEIVE_OPTIONAL_DVN_COUNT is not read: the ULN config written is 255 on both sides. The read-back
    ///         after the writes reads REQUIRE_CONTRACT_OWNER as a plain flag (on for exactly "true" only), not with
    ///         check()'s polarity: its owner is SIGNER, an account, and the keyed rows wire-src and wire-dest set none.
    function run() external {
        Spec memory s = _spec();
        (uint128 g, uint128 c) = _gas();
        ILzEndpointWiring ep = ILzEndpointWiring(s.endpoint);
        IOAppWiring app = IOAppWiring(s.adapter);
        require(ep.eid() == s.localEid, "WireLZ: the endpoint does not carry the expected EID");
        address signer = _signer(s);
        console2.log("== WireLZ run :", s.name, "adapter", s.adapter);
        console2.log("   signer, owner and delegate :", signer);

        vm.startBroadcast(signer);

        if (app.peers(s.remoteEid) != bytes32(uint256(uint160(s.remoteAdapter)))) {
            app.setPeer(s.remoteEid, bytes32(uint256(uint160(s.remoteAdapter))));
            console2.log("   set   setPeer");
        }
        if (ep.isDefaultSendLibrary(s.adapter, s.remoteEid)) {
            ep.setSendLibrary(s.adapter, s.remoteEid, s.sendLib);
            console2.log("   set   setSendLibrary");
        }
        (, bool rDef) = ep.getReceiveLibrary(s.adapter, s.remoteEid);
        if (rDef) {
            ep.setReceiveLibrary(s.adapter, s.remoteEid, s.recvLib, 0);
            console2.log("   set   setReceiveLibrary");
        }

        _setConfig(s, ep);
        if (s.enforce) _setOptions(s, app, g, c);

        vm.stopBroadcast();

        // Without --broadcast the read-back below reads the SIMULATED state. With --broadcast it does not prove
        // the chain: the proof is a `check()` run AFTER, in a separate command.
        _checkAll(s, g, c, NIL_DVN_COUNT, false);
        console2.log(bad == 0 ? "== state after set: conforming (simulated)" : "== state after set: DISCREPANCIES");
        require(bad == 0, "WireLZ: discrepancies after set");
    }

    // setConfig and setEnforcedOptions are only set when the RAW value differs from the specification (the same
    // reads as `check()`): a `run()` replayed on a conforming wiring broadcasts nothing it does not need to. The ULN
    // config written carries 255 (explicitly no optional DVN) on both sides (ruled on 2026-12-12).
    function _setConfig(Spec memory s, ILzEndpointWiring ep) internal {
        UlnConfig memory want = _ulnSpec(s, NIL_DVN_COUNT);
        (uint32 mms, address exec) = ILzSendLibRaw(s.sendLib).executorConfigs(s.adapter, s.remoteEid);
        bool sendDiff = !_ulnSame(ILzSendLibRaw(s.sendLib).getAppUlnConfig(s.adapter, s.remoteEid), want)
            || mms != s.maxMessageSize || exec != s.executor;
        if (sendDiff) {
            SetConfigParam[] memory sendP = new SetConfigParam[](2);
            sendP[0] = SetConfigParam(
                s.remoteEid, CONFIG_TYPE_EXECUTOR, abi.encode(ExecutorConfig(s.maxMessageSize, s.executor))
            );
            sendP[1] = SetConfigParam(s.remoteEid, CONFIG_TYPE_ULN, abi.encode(want));
            ep.setConfig(s.adapter, s.sendLib, sendP);
            console2.log("   set   setConfig send (executor + ULN)");
        }
        if (!_ulnSame(ILzReceiveLibRaw(s.recvLib).getAppUlnConfig(s.adapter, s.remoteEid), want)) {
            SetConfigParam[] memory recvP = new SetConfigParam[](1);
            recvP[0] = SetConfigParam(s.remoteEid, CONFIG_TYPE_ULN, abi.encode(want));
            ep.setConfig(s.adapter, s.recvLib, recvP);
            console2.log("   set   setConfig receive (ULN)");
        }
    }

    function _setOptions(Spec memory s, IOAppWiring app, uint128 g, uint128 c) internal {
        bytes memory oSend = _optionsSpec(g, c, MSG_SEND);
        bytes memory oCall = s.compose ? _optionsSpec(g, c, MSG_SEND_AND_CALL) : bytes("");
        bool dSend = keccak256(app.enforcedOptions(s.remoteEid, MSG_SEND)) != keccak256(oSend);
        bool dCall = s.compose && keccak256(app.enforcedOptions(s.remoteEid, MSG_SEND_AND_CALL)) != keccak256(oCall);
        if (dSend || dCall) {
            // both types are set together: setEnforcedOptions overwrites the value of each type it is given.
            EnforcedOptionParam[] memory eo = new EnforcedOptionParam[](s.compose ? 2 : 1);
            eo[0] = EnforcedOptionParam(s.remoteEid, MSG_SEND, oSend);
            if (s.compose) eo[1] = EnforcedOptionParam(s.remoteEid, MSG_SEND_AND_CALL, oCall);
            app.setEnforcedOptions(eo);
            console2.log("   set   setEnforcedOptions");
        }
    }
}
