// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {VmSafe} from "forge-std/Vm.sol";
import {ForkBase} from "./ForkBase.sol";
import {ComplianceOFTAdapter} from "../ComplianceOFTAdapter.sol";
import {WireLZ} from "../../scripts/wiring/WireLZ.s.sol";

/// The raw ULN configuration SendUln302 and ReceiveUln302 return (LayerZero v2 UlnConfig, declared here).
struct RawUln {
    uint64 confirmations;
    uint8 requiredDVNCount;
    uint8 optionalDVNCount;
    uint8 optionalDVNThreshold;
    address[] requiredDVNs;
    address[] optionalDVNs;
}

/// One entry of EndpointV2.setConfig's list (LayerZero v2 SetConfigParam, declared here).
struct ConfigEntry {
    uint32 eid;
    uint32 configType;
    bytes config;
}

interface IWiringEndpoint {
    function eid() external view returns (uint32);
    function delegates(address oapp) external view returns (address);
    function getSendLibrary(address sender, uint32 dstEid) external view returns (address);
    function isDefaultSendLibrary(address sender, uint32 dstEid) external view returns (bool);
    function getReceiveLibrary(address receiver, uint32 srcEid) external view returns (address lib, bool isDefault);
}

interface IWiringLibrary {
    function getAppUlnConfig(address oapp, uint32 remoteEid) external view returns (RawUln memory);
    function executorConfigs(address oapp, uint32 remoteEid) external view returns (uint32 maxMessageSize, address executor);
}

interface IWiringAdapter {
    function owner() external view returns (address);
    function peers(uint32 eid) external view returns (bytes32);
    function enforcedOptions(uint32 eid, uint16 msgType) external view returns (bytes memory);
    function setDelegate(address delegate) external;
    function transferOwnership(address newOwner) external;
    function setPeer(uint32 eid, bytes32 peer) external;
}

/// @notice scripts/wiring/WireLZ.s.sol on forks of both chains at the pinned blocks (plan R2b-10, owner batch 19 of
///         2026-12-12, runbook phase 0 step 7 and steps wire-src, wire-dest, handover-src, handover-dest).
///
///         Readings of the contract, stated so a reviewer can contest them:
///         - LOCAL_ADAPTER, REMOTE_ADAPTER, EXTRA_REQUIRED_DVN, ENFORCED_LZRECEIVE_GAS and ENFORCED_COMPOSE_GAS are
///           required with no default, in check() and in run(): each one unset is refused with a readable reason that
///           names it and no other of the six. Round 1 tested ENFORCED_COMPOSE_GAS on Sepolia only (the Arbitrum side
///           has no compose option); it is required there too since (see round 2 below).
///         - RECEIVE_OPTIONAL_DVN_COUNT is required by check(), 255 or 0, anything else refused naming it: it is the
///           optional DVN count check() expects in the RECEIVE side's raw ULN config. The SEND side is always expected
///           at 255. Measured on 2026-12-12 (cast 1.8.5, read only): the live Sepolia adapter's receive side holds 255
///           at block 12320970; the live Arbitrum Sepolia adapter's receive side holds 0 at block 337077884 and at the
///           fork block 337075136 (it inherits LayerZero's default); both send sides hold 255.
///         - run() writes 255 on both sides whatever RECEIVE_OPTIONAL_DVN_COUNT says: no setConfig it makes carries
///           another optional count. Round 1 did not judge whether run() refuses or ignores the variable; it does not
///           read it (see round 2 below).
///         - Lead's ruling W2: run() and handover() broadcast as SIGNER (vm.startBroadcast(vm.envAddress("SIGNER"))),
///           and refuse, before any write and naming SIGNER, a SIGNER that is not both the adapter's owner() and its
///           endpoint delegate. A wrong chain is refused naming "chain". (W2 is wave-wide; the R2b-10 contract list
///           does not repeat it.)
///         - Beyond the contract, for the lead to accept or strike: a gas amount above uint128 is refused naming its
///           variable (today it is truncated to uint128 without a word, test_Check_GasAboveUint128_...); the handover
///           of runbook steps 28-29 is driven the way run-step will drive it (test_Handover_...).
///         - The record's values: deployments/fx-corridor.json, wiring.source (Sepolia) and wiring.destination
///           (Arbitrum Sepolia): the adapters, the second required DVN (the one not named "LayerZero Labs"), and
///           receiveOptionalDVNCount, 255 when absent. The gas amounts are the README's (500,000 lzReceive, 4,500,000
///           lzCompose), and the tracker's enforced option bytes are decoded by hand to witness them.
///         - "Unset" is the empty value: forge has no cheatcode that removes a variable, and vm.envOr returns its
///           default for an empty value (measured on forge 1.8.5), which is today's silent fall back to the live pair.
///
///         Round 2 (the two reviews of round 1; the rulings are restated here so a reviewer can contest a reading):
///         - No refusal carries the value of a variable. A 64-hex marker (0x and 64 hex digits, the keccak256 of a
///           sentence computed when the test runs, never a key and written nowhere) stands for a secret pasted into
///           the wrong variable: the refusal names the variable and holds no part of the marker, neither the whole
///           value nor any run of eight of its characters (a shortened or masked value is still a part of it).
///           Limit of this file: only the revert reason is judged here. A failed `forge script` also prints its trace,
///           which shows the argument of every call the script makes (a string handed to vm.parseAddress or
///           vm.parseUint is printed there; forge masks only what its env cheatcodes return), and its console lines.
///           Neither can be read from a forge test (measured on forge 1.8.5: a state diff and expectCall record no
///           cheatcode or console call, and the debug trace cheatcode needs -vvv): what forge prints needs a witness
///           that runs forge as a process.
///         - handover() is finished by a rerun from chain state. It requires SIGNER to be the adapter's owner(); it
///           accepts an endpoint delegate that is SIGNER or already NEW_OWNER, and skips setDelegate in the second
///           case: one transaction, transferOwnership. Any other delegate is refused before any write. A handover
///           already complete stays refused. run() is unchanged: owner and delegate are both SIGNER.
///         - handover() refuses a NEW_OWNER equal to the adapter itself, to REMOTE_ADAPTER or to the endpoint, beside
///           the guards of round 1 (unset, zero, already the owner, HANDOVER_CONFIRM, code unless ALLOW_EOA_OWNER).
///           Reading: such a refusal names NEW_OWNER and says what it collides with ("adapter", "remote", "endpoint").
///           REMOTE_ADAPTER is tested twice, because the remote adapter's address may or may not hold code on this
///           chain: with code placed at it, and without code under ALLOW_EOA_OWNER=true.
///         - A LOCAL_ADAPTER that holds no code is refused with a readable reason that names it, in check(), run() and
///           handover() (round 1 reverted without a reason on its first read of the adapter).
///         - Ruled since round 1: run() does not read RECEIVE_OPTIONAL_DVN_COUNT (it succeeds with the variable at 0
///           and unset), and ENFORCED_COMPOSE_GAS is required on Arbitrum Sepolia too, in check() and in run().
///         - A test's transactions are the calls to the adapter or the endpoint that neither of them made: what the
///           script broadcasts. The adapter's own call to the endpoint inside setDelegate is not one.
///
///         R2b-6b (2026-12-12, the security review's ledger line N1): a REMOTE_ADAPTER at the zero address, typed (0x
///         and forty zeros), is refused naming REMOTE_ADAPTER (and no other variable) in check(), run() and handover(),
///         before any write. Before, run() set no peer for it and check() read an empty peer as equal to it, so a
///         fresh adapter could pass for wired. The typed zero keeps its documented meaning in EXTRA_REQUIRED_DVN, "no
///         second DVN" (a control test keeps that meaning).
///
///         R2b-12e (the lead's ruling of 2026-12-13 on T218): check() requires a contract owner unless
///         REQUIRE_CONTRACT_OWNER is exactly "false" (the empty value and an unset variable are on); run()'s read-back
///         keeps today's reading. The two tests that call check() on a fresh adapter owned by S, an account, set "false"
///         for those calls, as the check rows check-wire-src and check-wire-dest do; _setEnvironment keeps the empty
///         value, so every run() of this file still runs with it.
///
///         Why environment checks: vm.setEnv writes the process environment and forge runs tests in parallel threads,
///         so fork runs use --threads 1 (lead's ruling W1), and every call of the script is followed by a check that
///         fails loudly when a variable this file set was changed meanwhile.
///
///         Run: FOUNDRY_PROFILE=lz PC_RPC_11155111=<archive RPC> PC_RPC_421614=<archive RPC>
///              forge test --threads 1 --match-path 'test-layerzero/fork/WireLZ.t.sol'
contract WireLZForkTest is ForkBase {
    string internal constant PUBLIC_TRACKER = "deployments/fx-corridor.json";

    /// The enforced gas amounts the README pins (scripts/wiring/README.md, "What is pinned").
    uint256 internal constant LZ_RECEIVE_GAS = 500_000;
    uint256 internal constant LZ_COMPOSE_GAS = 4_500_000;

    /// Read on 2026-12-12 with cast 1.8.5 (getAppUlnConfig of each live adapter on its receive library).
    uint256 internal constant MEASURED_RECEIVE_COUNT_SEPOLIA = 255;
    uint256 internal constant MEASURED_RECEIVE_COUNT_ARBITRUM = 0;
    uint8 internal constant NIL = 255;

    string internal constant SIGNER = "SIGNER";
    string internal constant LOCAL_ADAPTER = "LOCAL_ADAPTER";
    string internal constant REMOTE_ADAPTER = "REMOTE_ADAPTER";
    string internal constant EXTRA_REQUIRED_DVN = "EXTRA_REQUIRED_DVN";
    string internal constant ENFORCED_LZRECEIVE_GAS = "ENFORCED_LZRECEIVE_GAS";
    string internal constant ENFORCED_COMPOSE_GAS = "ENFORCED_COMPOSE_GAS";
    string internal constant RECEIVE_OPTIONAL_DVN_COUNT = "RECEIVE_OPTIONAL_DVN_COUNT";
    string internal constant REQUIRE_CONTRACT_OWNER = "REQUIRE_CONTRACT_OWNER";
    string internal constant NEW_OWNER = "NEW_OWNER";
    string internal constant HANDOVER_CONFIRM = "HANDOVER_CONFIRM";
    string internal constant ALLOW_EOA_OWNER = "ALLOW_EOA_OWNER";

    /// The length of a part of a value that a refusal must not carry (round 2, see _carriesNoPartOf).
    uint256 internal constant PART = 8;

    bytes4 internal constant CHECK = bytes4(keccak256("check()"));
    bytes4 internal constant RUN = bytes4(keccak256("run()"));
    bytes4 internal constant HANDOVER = bytes4(keccak256("handover()"));
    bytes4 internal constant SET_PEER = bytes4(keccak256("setPeer(uint32,bytes32)"));
    bytes4 internal constant SET_SEND_LIBRARY = bytes4(keccak256("setSendLibrary(address,uint32,address)"));
    bytes4 internal constant SET_RECEIVE_LIBRARY = bytes4(keccak256("setReceiveLibrary(address,uint32,address,uint256)"));
    bytes4 internal constant SET_CONFIG = bytes4(keccak256("setConfig(address,address,(uint32,uint32,bytes)[])"));
    bytes4 internal constant SET_ENFORCED_OPTIONS = bytes4(keccak256("setEnforcedOptions((uint32,uint16,bytes)[])"));
    bytes4 internal constant SET_DELEGATE = bytes4(keccak256("setDelegate(address)"));
    bytes4 internal constant TRANSFER_OWNERSHIP = bytes4(keccak256("transferOwnership(address)"));
    uint32 internal constant CONFIG_TYPE_ULN = 2;

    /// The record of one side, read from the public tracker, and what the test needs beside it.
    struct Side {
        uint256 chainId;
        string name;
        string key;
        address endpoint;
        uint32 eid;
        uint32 remoteEid;
        address adapter;
        address remoteAdapter;
        address sendLib;
        address recvLib;
        address executor;
        uint256 maxMessageSize;
        uint256 confirmations;
        address[] requiredDVNs;
        address secondDvn;
        bytes optSend;
        bytes optCall;
        bool recordsReceiveCount;
        uint256 receiveCount;
        uint256 measuredReceiveCount;
        address wrapper;
    }

    struct Write {
        address target;
        address caller;
        bytes data;
        bool reverted;
    }

    struct Outcome {
        bool ok;
        bool readable;
        string reason;
        Write[] writes;
    }

    /// A handover about to be made (round 2): a fresh adapter wired by run() as S, the new pair's remote adapter, the
    /// holder the handover names (the live adapter's owner, read on chain) and the script.
    struct Handover {
        Side s;
        address fresh;
        address remote;
        address holder;
        WireLZ script;
    }

    /// The values this file last gave each variable (lead's ruling W1).
    mapping(string => string) internal envSet;

    // ── check() on the live pair: the record's values report 0 (phase 0 step 7) ───────────────────────────────────

    /// On each chain, check() on the live pair with the record's values (RECEIVE_OPTIONAL_DVN_COUNT from the record,
    /// 255 when absent) reports 0 discrepancy. The record must say what the chain holds: 255 (or nothing) on Sepolia,
    /// 0 on Arbitrum Sepolia, whose receive side inherits LayerZero's default.
    function test_Check_LivePair_WithTheRecordsValues_ReportsZero_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Side memory s = _select(chains[c]);
            _witnessTheRecord(s);
            assertEq(
                s.receiveCount,
                s.measuredReceiveCount,
                string.concat(
                    s.name,
                    ": the public tracker's ",
                    s.key,
                    ".receiveOptionalDVNCount (255 when absent) is the count measured on the live receive side, ",
                    vm.toString(s.measuredReceiveCount)
                )
            );
            WireLZ script = new WireLZ();
            _setEnvironment(s, s.adapter, s.remoteAdapter, vm.toString(s.receiveCount));
            Outcome memory r = _call(script, CHECK, s, address(0));
            assertTrue(r.ok, string.concat(s.name, ": check() on the live pair with the record's values reports 0; it reverted with: ", r.reason));
            assertEq(r.writes.length, 0, string.concat(s.name, ": check() writes nothing"));
        }
    }

    /// RECEIVE_OPTIONAL_DVN_COUNT is what check() expects on the receive side, and only there: the send side is
    /// always expected at 255. Controls first (they hold today), then the receive side read from the variable.
    function test_Check_ReceiveCount_IsWhatCheckExpectsOnTheReceiveSide_TheSendSideIsAlways255() public {
        Side memory sep = _select(SEPOLIA);
        WireLZ sepScript = new WireLZ();
        Side memory arb = _select(ARBITRUM_SEPOLIA);
        WireLZ arbScript = new WireLZ();

        // controls
        selectSepolia();
        _expectCheck(sepScript, sep, "255", true, "Sepolia, RECEIVE_OPTIONAL_DVN_COUNT=255 (the chain holds 255)");
        selectArbitrum();
        _expectCheck(arbScript, arb, "255", false, "Arbitrum Sepolia, RECEIVE_OPTIONAL_DVN_COUNT=255 (the chain holds 0)");
        // the send side is always 255: the live send config answered with an optional count of 0 is a discrepancy,
        // whatever RECEIVE_OPTIONAL_DVN_COUNT says
        RawUln memory sendUln = IWiringLibrary(arb.sendLib).getAppUlnConfig(arb.adapter, arb.remoteEid);
        assertEq(uint256(sendUln.optionalDVNCount), uint256(NIL), "fixture: the live Arbitrum send side holds 255");
        sendUln.optionalDVNCount = 0;
        vm.mockCall(
            arb.sendLib,
            abi.encodeWithSelector(IWiringLibrary.getAppUlnConfig.selector, arb.adapter, arb.remoteEid),
            abi.encode(sendUln)
        );
        _expectCheck(arbScript, arb, "0", false, "Arbitrum Sepolia, send side answering 0, RECEIVE_OPTIONAL_DVN_COUNT=0");
        vm.clearMockedCalls();

        // the receive side is read from the variable
        selectSepolia();
        _expectCheck(sepScript, sep, "0", false, "Sepolia, RECEIVE_OPTIONAL_DVN_COUNT=0 (the chain holds 255)");
        selectArbitrum();
        _expectCheck(arbScript, arb, "0", true, "Arbitrum Sepolia, RECEIVE_OPTIONAL_DVN_COUNT=0 (the chain holds 0)");
    }

    // ── required variables, no default ──────────────────────────────────────────────────────────────────────────

    /// check() on the live pair: each of the six variables unset is refused with a readable reason that names it (and
    /// no other of the six), and nothing is written. Today an unset adapter silently reads the live pair.
    function test_Check_EachRequiredVariableUnset_IsRefusedNamingIt_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Side memory s = _select(chains[c]);
            WireLZ script = new WireLZ();
            _setEnvironment(s, s.adapter, s.remoteAdapter, vm.toString(s.measuredReceiveCount));
            Outcome memory control = _call(script, CHECK, s, address(0));
            assertTrue(control.ok, string.concat("fixture: ", s.name, ": check() with every variable set reports 0; it reverted with: ", control.reason));

            string[] memory names = _checkVariables(chains[c]);
            for (uint256 i; i < names.length; ++i) {
                string memory value = envSet[names[i]];
                _set(names[i], "");
                _refused(_call(script, CHECK, s, address(0)), names[i], string.concat(s.name, ": check() with ", names[i], " unset"), true);
                _set(names[i], value);
            }
        }
    }

    /// RECEIVE_OPTIONAL_DVN_COUNT other than 255 or 0 is refused naming it: 1, 254, 256 (0 once cast to uint8), 511
    /// written in hex, a word, a negative number.
    function test_Check_ReceiveCountOtherThan255Or0_IsRefusedNamingIt() public {
        Side memory s = _select(SEPOLIA);
        WireLZ script = new WireLZ();
        _setEnvironment(s, s.adapter, s.remoteAdapter, "255");
        Outcome memory control = _call(script, CHECK, s, address(0));
        assertTrue(control.ok, string.concat("fixture: check() with 255 reports 0 on Sepolia; it reverted with: ", control.reason));

        string[6] memory absurd = ["1", "254", "256", "0x1ff", "none", "-1"];
        for (uint256 i; i < absurd.length; ++i) {
            _set(RECEIVE_OPTIONAL_DVN_COUNT, absurd[i]);
            _refused(
                _call(script, CHECK, s, address(0)),
                RECEIVE_OPTIONAL_DVN_COUNT,
                string.concat("check() with RECEIVE_OPTIONAL_DVN_COUNT=", absurd[i]),
                true
            );
        }
    }

    /// Beyond the contract (for the lead): a gas amount above uint128 is refused naming its variable. Today the
    /// options builder truncates it to uint128, so 2^128 + 500,000 reads as 500,000 and check() reports 0.
    function test_Check_GasAboveUint128_IsRefusedNamingIt() public {
        Side memory s = _select(SEPOLIA);
        WireLZ script = new WireLZ();
        _setEnvironment(s, s.adapter, s.remoteAdapter, "255");
        uint256 wrap = uint256(type(uint128).max) + 1;
        _set(ENFORCED_LZRECEIVE_GAS, vm.toString(wrap + LZ_RECEIVE_GAS));
        _refused(_call(script, CHECK, s, address(0)), ENFORCED_LZRECEIVE_GAS, "check() with ENFORCED_LZRECEIVE_GAS = 2^128 + 500000", true);
        _set(ENFORCED_LZRECEIVE_GAS, vm.toString(LZ_RECEIVE_GAS));
        _set(ENFORCED_COMPOSE_GAS, vm.toString(wrap + LZ_COMPOSE_GAS));
        _refused(_call(script, CHECK, s, address(0)), ENFORCED_COMPOSE_GAS, "check() with ENFORCED_COMPOSE_GAS = 2^128 + 4500000", true);
    }

    // ── a fresh adapter: discrepancies, then run() as the delegate, then 0 ──────────────────────────────────────

    /// Control (holds today): on a fresh adapter, born owned by S with no wiring, check() reports discrepancies.
    function test_Check_FreshAdapter_ReportsDiscrepancies_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Side memory s = _select(chains[c]);
            address fresh = _freshAdapter(s);
            WireLZ script = new WireLZ();
            _setEnvironment(s, fresh, _remoteFor(s), "255");
            Outcome memory r = _call(script, CHECK, s, fresh);
            assertFalse(r.ok, string.concat(s.name, ": check() on a fresh adapter reports discrepancies"));
            _contains(vm.toLowercase(r.reason), "discrepanc", string.concat(s.name, ": the refusal is the discrepancy verdict"));
            assertEq(r.writes.length, 0, string.concat(s.name, ": check() writes nothing"));
        }
    }

    /// Runbook steps wire-src and wire-dest: run() as S, the fresh adapter's owner and delegate, sets the six steps of
    /// the wiring, every write signed by S; the chain then holds the record's values with an optional DVN count of 255
    /// on both sides; check() with RECEIVE_OPTIONAL_DVN_COUNT=255 reports 0 and with 0 reports a discrepancy; a rerun
    /// writes nothing.
    function test_Run_AsTheDelegate_OnAFreshAdapter_ThenCheckWith255ReportsZero_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Side memory s = _select(chains[c]);
            address fresh = _freshAdapter(s);
            address remote = _remoteFor(s);
            WireLZ script = new WireLZ();
            _setEnvironment(s, fresh, remote, "255");

            Outcome memory r = _call(script, RUN, s, fresh);
            assertTrue(r.ok, string.concat(s.name, ": run() as the delegate S on a fresh adapter succeeds; it reverted with: ", r.reason));
            _expectSignedByS(r, s, fresh);
            _expectWritten(r, SET_PEER, fresh, string.concat(s.name, ": setPeer"));
            _expectWritten(r, SET_SEND_LIBRARY, s.endpoint, string.concat(s.name, ": setSendLibrary"));
            _expectWritten(r, SET_RECEIVE_LIBRARY, s.endpoint, string.concat(s.name, ": setReceiveLibrary"));
            _expectWritten(r, SET_CONFIG, s.endpoint, string.concat(s.name, ": setConfig"));
            _expectWritten(r, SET_ENFORCED_OPTIONS, fresh, string.concat(s.name, ": setEnforcedOptions"));
            _expectOnly255(r, string.concat(s.name, ": run() with RECEIVE_OPTIONAL_DVN_COUNT=255"));
            _expectWiredAsRecorded(s, fresh, remote);

            // R2b-12e (T218): check() requires a contract owner unless REQUIRE_CONTRACT_OWNER is exactly "false", and the
            // fresh adapter's owner is S, an account: "false" for check() only, as check-wire-src and check-wire-dest
            // pass it; run() above and below keeps the empty value
            _set(REQUIRE_CONTRACT_OWNER, "false");
            Outcome memory zero = _call(script, CHECK, s, fresh);
            assertTrue(zero.ok, string.concat(s.name, ": after run(), check() with 255 reports 0; it reverted with: ", zero.reason));

            _set(RECEIVE_OPTIONAL_DVN_COUNT, "0");
            Outcome memory diff = _call(script, CHECK, s, fresh);
            assertFalse(diff.ok, string.concat(s.name, ": after run(), check() with RECEIVE_OPTIONAL_DVN_COUNT=0 reports the receive side's 255"));
            _set(RECEIVE_OPTIONAL_DVN_COUNT, "255");
            _set(REQUIRE_CONTRACT_OWNER, "");

            Outcome memory again = _call(script, RUN, s, fresh);
            assertTrue(again.ok, string.concat(s.name, ": a rerun of run() succeeds; it reverted with: ", again.reason));
            assertEq(again.writes.length, 0, string.concat(s.name, ": a rerun of run() on a conforming wiring writes nothing"));
        }
    }

    /// run() never writes an optional DVN count other than 255, and it does not read RECEIVE_OPTIONAL_DVN_COUNT (ruled
    /// since round 1): with the variable at 0, then unset, run() succeeds, every setConfig it makes carries 255 on its
    /// ULN entries, and the chain then holds 255 on both sides. Round 1 accepted a run() that refused 0: no longer.
    function test_Run_NeverWritesAnOptionalCountOtherThan255_WhateverTheVariableSays() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        string[2] memory counts = ["0", ""];
        for (uint256 c; c < 2; ++c) {
            for (uint256 v; v < 2; ++v) {
                Side memory s = _select(chains[c]);
                address fresh = _freshAdapter(s);
                WireLZ script = new WireLZ();
                _setEnvironment(s, fresh, _remoteFor(s), counts[v]);
                string memory what = string.concat(s.name, ": run() with RECEIVE_OPTIONAL_DVN_COUNT ", v == 0 ? "at 0" : "unset");
                Outcome memory r = _call(script, RUN, s, fresh);
                assertTrue(r.ok, string.concat(what, " succeeds, because run() does not read that variable; it reverted with: ", r.reason));
                _expectOnly255(r, what);
                _expectWritten(r, SET_CONFIG, s.endpoint, string.concat(what, ": it configured"));
                assertEq(uint256(_rawUln(s.sendLib, fresh, s).optionalDVNCount), uint256(NIL), string.concat(what, ": send side 255"));
                assertEq(uint256(_rawUln(s.recvLib, fresh, s).optionalDVNCount), uint256(NIL), string.concat(what, ": receive side 255"));
            }
        }
    }

    /// Before any write, run() refuses (with a readable reason, and no write at all): another chain (control, holds
    /// today); each required variable unset, naming it; SIGNER unset; a SIGNER that is not the adapter's owner; a
    /// SIGNER that is not the adapter's endpoint delegate (both moved on chain by S, the real way, not mocked).
    function test_Run_RefusesBeforeAnyWrite_AnotherChain_AnUnsetVariable_AWrongSigner() public {
        Side memory s = _select(SEPOLIA);
        address fresh = _freshAdapter(s);
        WireLZ script = new WireLZ();
        _setEnvironment(s, fresh, _remoteFor(s), "255");

        // control: another chain
        vm.chainId(1);
        _refused(_call(script, RUN, s, fresh), "chain", "run() on chain 1", false);
        vm.chainId(SEPOLIA);

        string[6] memory names =
            [LOCAL_ADAPTER, REMOTE_ADAPTER, EXTRA_REQUIRED_DVN, ENFORCED_LZRECEIVE_GAS, ENFORCED_COMPOSE_GAS, SIGNER];
        for (uint256 i; i < names.length; ++i) {
            string memory value = envSet[names[i]];
            _set(names[i], "");
            _refused(_call(script, RUN, s, fresh), names[i], string.concat("run() with ", names[i], " unset"), true);
            _set(names[i], value);
        }

        address stranger = address(uint160(uint256(keccak256("r2b10 another holder"))));
        uint256 snap = vm.snapshotState();
        vm.prank(S);
        IWiringAdapter(fresh).transferOwnership(stranger);
        assertEq(IWiringAdapter(fresh).owner(), stranger, "fixture: the owner moved");
        assertEq(IWiringEndpoint(s.endpoint).delegates(fresh), S, "fixture: the delegate is still S");
        _refused(_call(script, RUN, s, fresh), SIGNER, "run() with SIGNER not the adapter's owner", false);
        vm.revertToState(snap);

        snap = vm.snapshotState();
        vm.prank(S);
        IWiringAdapter(fresh).setDelegate(stranger);
        assertEq(IWiringAdapter(fresh).owner(), S, "fixture: the owner is still S");
        assertEq(IWiringEndpoint(s.endpoint).delegates(fresh), stranger, "fixture: the delegate moved");
        _refused(_call(script, RUN, s, fresh), SIGNER, "run() with SIGNER not the adapter's endpoint delegate", false);
        vm.revertToState(snap);
    }

    // ── hand-over (runbook steps 28-29; beyond the R2b-10 list, from ruling W2) ─────────────────────────────────

    /// handover() as S moves the delegate, then the ownership, of a wired fresh adapter to the live adapter's holder
    /// read on chain (the test Safe); SIGNER unset is refused before any write; afterwards check() with
    /// REQUIRE_CONTRACT_OWNER=true reports 0.
    function test_Handover_AsS_ToTheLiveAdaptersHolderReadOnChain_ThenCheckWithRequireContractOwnerReportsZero() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Side memory s = _select(chains[c]);
            address fresh = _freshAdapter(s);
            WireLZ script = new WireLZ();
            _setEnvironment(s, fresh, _remoteFor(s), "255");
            Outcome memory wired = _call(script, RUN, s, fresh);
            assertTrue(wired.ok, string.concat(s.name, ": run() as S wires the fresh adapter first; it reverted with: ", wired.reason));

            address holder = IWiringAdapter(s.adapter).owner();
            assertGt(holder.code.length, 0, string.concat("fixture: ", s.name, ": the live adapter's holder is a contract"));
            assertEq(IWiringEndpoint(s.endpoint).delegates(s.adapter), holder, string.concat("fixture: ", s.name, ": and its delegate"));
            _set(NEW_OWNER, vm.toString(holder));
            _set(HANDOVER_CONFIRM, vm.toString(holder));

            _set(SIGNER, "");
            _refused(_call(script, HANDOVER, s, fresh), SIGNER, string.concat(s.name, ": handover() with SIGNER unset"), true);
            _set(SIGNER, vm.toString(S));

            Outcome memory h = _call(script, HANDOVER, s, fresh);
            assertTrue(h.ok, string.concat(s.name, ": handover() as S succeeds; it reverted with: ", h.reason));
            _expectSignedByS(h, s, fresh);
            _expectWritten(h, SET_DELEGATE, fresh, string.concat(s.name, ": setDelegate"));
            _expectWritten(h, TRANSFER_OWNERSHIP, fresh, string.concat(s.name, ": transferOwnership"));
            assertEq(IWiringAdapter(fresh).owner(), holder, string.concat(s.name, ": the owner is the live adapter's holder"));
            assertEq(IWiringEndpoint(s.endpoint).delegates(fresh), holder, string.concat(s.name, ": the delegate is the live adapter's holder"));

            _set(REQUIRE_CONTRACT_OWNER, "true");
            Outcome memory r = _call(script, CHECK, s, fresh);
            assertTrue(r.ok, string.concat(s.name, ": check() with REQUIRE_CONTRACT_OWNER=true reports 0; it reverted with: ", r.reason));
            _set(REQUIRE_CONTRACT_OWNER, "");
        }
    }

    // ══ round 2 ═════════════════════════════════════════════════════════════════════════════════════════════════

    // ── no refusal carries the value of a variable ─────────────────────────────────────────────────────────────

    /// run() with SIGNER set to a 64-hex marker, then each other variable run() reads: refused before any write, the
    /// reason names the variable (and no other) and carries no part of the marker. In the two gas variables the marker
    /// parses as an integer above uint128. Control: the same call with every value restored is accepted.
    function test_Run_AVariableSetToA64HexMarker_IsRefusedNamingIt_WithoutItsValue() public {
        Side memory s = _select(SEPOLIA);
        address fresh = _freshAdapter(s);
        WireLZ script = new WireLZ();
        _setEnvironment(s, fresh, _remoteFor(s), "255");
        string memory marker = _marker();

        string[6] memory names =
            [SIGNER, LOCAL_ADAPTER, REMOTE_ADAPTER, EXTRA_REQUIRED_DVN, ENFORCED_LZRECEIVE_GAS, ENFORCED_COMPOSE_GAS];
        for (uint256 i; i < names.length; ++i) {
            string memory value = envSet[names[i]];
            _set(names[i], marker);
            _refusedWithoutItsValue(
                _call(script, RUN, s, fresh), names[i], marker, string.concat("run() with ", names[i], " set to a 64-hex marker")
            );
            _set(names[i], value);
        }

        Outcome memory control = _call(script, RUN, s, fresh);
        assertTrue(control.ok, string.concat("control: run() with every value restored is accepted; it reverted with: ", control.reason));
    }

    /// handover() with SIGNER set to a 64-hex marker, then LOCAL_ADAPTER, REMOTE_ADAPTER, NEW_OWNER and
    /// HANDOVER_CONFIRM: refused before any write, the reason names the variable and carries no part of the marker
    /// (NEW_OWNER and HANDOVER_CONFIRM go together, so a refusal of one may name the other). Control: the same call
    /// with every value restored hands the adapter over.
    function test_Handover_AVariableSetToA64HexMarker_IsRefusedNamingIt_WithoutItsValue() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        string memory marker = _marker();

        string[5] memory names = [SIGNER, LOCAL_ADAPTER, REMOTE_ADAPTER, NEW_OWNER, HANDOVER_CONFIRM];
        for (uint256 i; i < names.length; ++i) {
            string memory what = string.concat("handover() with ", names[i], " set to a 64-hex marker");
            string memory value = envSet[names[i]];
            _set(names[i], marker);
            Outcome memory r = _call(h.script, HANDOVER, h.s, h.fresh);
            _refused(r, names[i], what, i < 3);
            _carriesNoPartOf(r.reason, marker, what);
            _expectHeldBy(h, S, S, what);
            _set(names[i], value);
        }

        _expectHandoverAccepted(h, "control: every value restored");
    }

    /// check() with LOCAL_ADAPTER set to a 64-hex marker, then REMOTE_ADAPTER and EXTRA_REQUIRED_DVN: refused, the
    /// reason names the variable (and no other) and carries no part of the marker.
    function test_Check_AnAdapterOrADvnThatIsNotAnAddress_IsRefusedNamingIt_WithoutItsValue() public {
        (Side memory s, WireLZ script) = _liveCheck();
        string memory marker = _marker();
        string[3] memory names = [LOCAL_ADAPTER, REMOTE_ADAPTER, EXTRA_REQUIRED_DVN];
        for (uint256 i; i < names.length; ++i) {
            _refusedWithoutItsValue(
                _checkWith(script, s, names[i], marker), names[i], marker, string.concat("check() with ", names[i], " set to a 64-hex marker")
            );
        }
    }

    /// check() with ENFORCED_LZRECEIVE_GAS set to a 64-hex marker, which parses as an integer above uint128, then
    /// ENFORCED_COMPOSE_GAS: refused, the reason names the variable (and no other) and carries no part of the marker.
    function test_Check_AGasAmountAboveUint128_IsRefusedNamingIt_WithoutItsValue() public {
        (Side memory s, WireLZ script) = _liveCheck();
        string memory marker = _marker();
        assertGt(vm.parseUint(marker), uint256(type(uint128).max), "fixture: the marker parses as an integer above uint128");
        string[2] memory names = [ENFORCED_LZRECEIVE_GAS, ENFORCED_COMPOSE_GAS];
        for (uint256 i; i < names.length; ++i) {
            _refusedWithoutItsValue(
                _checkWith(script, s, names[i], marker), names[i], marker, string.concat("check() with ", names[i], " set to a 64-hex marker (above uint128)")
            );
        }
    }

    /// check() with a gas amount that is not an integer (the marker's 64 hex digits without 0x): refused, the reason
    /// names the variable (and no other) and carries no part of the value.
    function test_Check_AGasAmountThatIsNotAnInteger_IsRefusedNamingIt_WithoutItsValue() public {
        (Side memory s, WireLZ script) = _liveCheck();
        string memory digits = _markerDigits();
        string[2] memory names = [ENFORCED_LZRECEIVE_GAS, ENFORCED_COMPOSE_GAS];
        for (uint256 i; i < names.length; ++i) {
            _refusedWithoutItsValue(
                _checkWith(script, s, names[i], digits), names[i], digits, string.concat("check() with ", names[i], " set to 64 hex digits without 0x (not an integer)")
            );
        }
    }

    /// check() with RECEIVE_OPTIONAL_DVN_COUNT at 7, then at the marker, then at its digits: refused, the reason names
    /// the variable (and no other) and does not contain the value.
    function test_Check_AReceiveCountOf7_OrAMarker_IsRefusedNamingIt_WithoutItsValue() public {
        (Side memory s, WireLZ script) = _liveCheck();
        string[3] memory values = ["7", _marker(), _markerDigits()];
        for (uint256 i; i < values.length; ++i) {
            _refusedWithoutItsValue(
                _checkWith(script, s, RECEIVE_OPTIONAL_DVN_COUNT, values[i]),
                RECEIVE_OPTIONAL_DVN_COUNT,
                values[i],
                string.concat("check() with RECEIVE_OPTIONAL_DVN_COUNT=", values[i])
            );
        }
    }

    // ── an interrupted handover is finished by a rerun ─────────────────────────────────────────────────────────

    /// The interruption, made the real way on the fork: S's setDelegate is mined, its transferOwnership is not, so the
    /// endpoint delegate is already the holder and the owner is still S. handover() rerun by S finishes it with exactly
    /// one transaction, transferOwnership, signed by S; owner and delegate are then the holder; a further rerun is
    /// refused and writes nothing; check() with REQUIRE_CONTRACT_OWNER=true reports 0.
    function test_Handover_Interrupted_TheDelegateAlreadyMoved_IsFinishedByARerun_InOneTransaction_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Handover memory h = _handoverFixture(chains[c]);
            string memory n = h.s.name;
            vm.prank(S);
            IWiringAdapter(h.fresh).setDelegate(h.holder);
            _expectHeldBy(h, S, h.holder, string.concat("fixture: ", n, ": the interrupted handover"));

            Outcome memory r = _call(h.script, HANDOVER, h.s, h.fresh);
            assertTrue(
                r.ok,
                string.concat(n, ": handover() rerun by S, the delegate already NEW_OWNER and the owner still SIGNER, finishes the handover; it reverted with: ", r.reason)
            );
            Write[] memory sent = _transactions(r, h);
            assertEq(sent.length, 1, string.concat(n, ": the rerun sends exactly one transaction"));
            _expectTransaction(sent[0], TRANSFER_OWNERSHIP, h, string.concat(n, ": the rerun's transaction is transferOwnership(NEW_OWNER)"));
            assertEq(r.writes.length, 1, string.concat(n, ": no other call reaches the adapter or the endpoint (setDelegate is skipped)"));
            _expectHeldBy(h, h.holder, h.holder, string.concat(n, ": after the rerun"));

            Outcome memory again = _call(h.script, HANDOVER, h.s, h.fresh);
            assertFalse(again.ok, string.concat(n, ": a handover already complete stays refused"));
            assertEq(again.writes.length, 0, string.concat(n, ": a handover already complete writes nothing"));
            assertTrue(again.readable, string.concat(n, ": a handover already complete gives a readable reason, not ", again.reason));
            _contains(vm.toLowercase(again.reason), "owner", string.concat(n, ": a handover already complete is refused about the owner"));

            _set(REQUIRE_CONTRACT_OWNER, "true");
            Outcome memory zero = _call(h.script, CHECK, h.s, h.fresh);
            assertTrue(zero.ok, string.concat(n, ": check() with REQUIRE_CONTRACT_OWNER=true reports 0; it reverted with: ", zero.reason));
            _set(REQUIRE_CONTRACT_OWNER, "");
        }
    }

    /// The fresh path is unchanged: with owner and delegate both S, handover() sends exactly two transactions signed by
    /// S, setDelegate(NEW_OWNER) then transferOwnership(NEW_OWNER).
    function test_Handover_OnTheFreshPath_SendsSetDelegateThenTransferOwnership_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Handover memory h = _handoverFixture(chains[c]);
            string memory n = h.s.name;
            Outcome memory r = _call(h.script, HANDOVER, h.s, h.fresh);
            assertTrue(r.ok, string.concat(n, ": handover() as S succeeds; it reverted with: ", r.reason));
            Write[] memory sent = _transactions(r, h);
            assertEq(sent.length, 2, string.concat(n, ": the fresh path sends exactly two transactions"));
            _expectTransaction(sent[0], SET_DELEGATE, h, string.concat(n, ": the first transaction is setDelegate(NEW_OWNER)"));
            _expectTransaction(sent[1], TRANSFER_OWNERSHIP, h, string.concat(n, ": the second transaction is transferOwnership(NEW_OWNER)"));
            _expectHeldBy(h, h.holder, h.holder, string.concat(n, ": after the handover"));
        }
    }

    /// An endpoint delegate that is neither SIGNER nor NEW_OWNER (S moved it to another account, the real way) is
    /// refused before any write, the reason about the delegate. Control: the delegate S again, the handover is made.
    function test_Handover_ADelegateThatIsNeitherSignerNorNewOwner_IsRefusedBeforeAnyWrite() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        address stranger = _stranger();
        string memory what = "handover() with an endpoint delegate that is neither SIGNER nor NEW_OWNER";

        uint256 snap = vm.snapshotState();
        vm.prank(S);
        IWiringAdapter(h.fresh).setDelegate(stranger);
        _expectHeldBy(h, S, stranger, "fixture: the delegate moved to another account");
        _refused(_call(h.script, HANDOVER, h.s, h.fresh), "delegate", what, false);
        _expectHeldBy(h, S, stranger, what);
        vm.revertToState(snap);

        _expectHandoverAccepted(h, "control: the delegate is SIGNER again");
    }

    /// A SIGNER that is not the adapter's owner is refused before any write, the reason naming SIGNER and the owner:
    /// another account as SIGNER; S once the owner moved (the real way); the holder, in the interrupted state, where
    /// the delegate is already the holder and the owner still S. Control: owner, delegate and SIGNER all S again, the
    /// handover is made. (A variable set after a snapshot is set back before the state is reverted, so that the
    /// environment and this file's record of it agree.)
    function test_Handover_ASignerThatIsNotTheOwner_IsRefusedBeforeAnyWrite() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        address stranger = _stranger();

        _set(SIGNER, vm.toString(stranger));
        _refusedAboutTheOwner(_call(h.script, HANDOVER, h.s, h.fresh), "handover() with a SIGNER that is another account than the owner");
        _expectHeldBy(h, S, S, "after the refusal of another SIGNER");
        _set(SIGNER, vm.toString(S));

        uint256 snap = vm.snapshotState();
        vm.prank(S);
        IWiringAdapter(h.fresh).transferOwnership(stranger);
        _expectHeldBy(h, stranger, S, "fixture: the owner moved, the delegate is still S");
        _refusedAboutTheOwner(_call(h.script, HANDOVER, h.s, h.fresh), "handover() by S once the owner is another account");
        vm.revertToState(snap);

        snap = vm.snapshotState();
        vm.prank(S);
        IWiringAdapter(h.fresh).setDelegate(h.holder);
        _expectHeldBy(h, S, h.holder, "fixture: the interrupted handover");
        _set(SIGNER, vm.toString(h.holder));
        _refusedAboutTheOwner(_call(h.script, HANDOVER, h.s, h.fresh), "handover() rerun by the holder, which is the delegate and not the owner");
        _expectHeldBy(h, S, h.holder, "after the refusal of the holder as SIGNER");
        _set(SIGNER, vm.toString(S));
        vm.revertToState(snap);

        _expectHandoverAccepted(h, "control: owner, delegate and SIGNER are S again");
    }

    /// run() is unchanged: in the interrupted state (the delegate already the holder, the owner still S, NEW_OWNER set
    /// as a handover step sets it) run() refuses, before any write, a delegate that is not SIGNER. The adapter is not
    /// wired, so a run() that accepted would have to write. Control: the delegate S again, run() is accepted.
    function test_Run_StillRefusesADelegateThatIsNotSigner_EvenWhenItIsNewOwner() public {
        Side memory s = _select(SEPOLIA);
        address fresh = _freshAdapter(s);
        WireLZ script = new WireLZ();
        _setEnvironment(s, fresh, _remoteFor(s), "255");
        address holder = IWiringAdapter(s.adapter).owner();
        _set(NEW_OWNER, vm.toString(holder));
        _set(HANDOVER_CONFIRM, vm.toString(holder));
        string memory what = "run() with an endpoint delegate that is NEW_OWNER and not SIGNER";

        uint256 snap = vm.snapshotState();
        vm.prank(S);
        IWiringAdapter(fresh).setDelegate(holder);
        assertEq(IWiringAdapter(fresh).owner(), S, "fixture: the owner is still S");
        assertEq(IWiringEndpoint(s.endpoint).delegates(fresh), holder, "fixture: the delegate is the holder");
        Outcome memory r = _call(script, RUN, s, fresh);
        _refused(r, SIGNER, what, false);
        _contains(vm.toLowercase(r.reason), "delegate", what);
        vm.revertToState(snap);

        Outcome memory control = _call(script, RUN, s, fresh);
        assertTrue(control.ok, string.concat("control: with the delegate S again, run() is accepted; it reverted with: ", control.reason));
    }

    // ── NEW_OWNER: what handover() refuses ─────────────────────────────────────────────────────────────────────

    /// NEW_OWNER equal to the adapter itself (HANDOVER_CONFIRM repeating it; the adapter holds code) is refused before
    /// any write: an adapter that owned itself could never be configured again. Control: the holder is accepted.
    function test_Handover_ANewOwnerEqualToTheAdapterItself_IsRefused() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        _expectNewOwnerRefused(h, h.fresh, "adapter", "handover() with NEW_OWNER equal to the adapter itself");
        _expectHandoverAccepted(h, "control: NEW_OWNER is the holder");
    }

    /// NEW_OWNER equal to REMOTE_ADAPTER is refused before any write, when that address holds code on this chain (code
    /// is placed at it: the two adapters of a pair may share an address across chains), so that the refusal cannot be
    /// the missing code. Control: the holder is accepted.
    function test_Handover_ANewOwnerEqualToRemoteAdapter_IsRefused_WhenThatAddressHoldsCodeHere() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        vm.etch(h.remote, hex"00");
        assertGt(h.remote.code.length, 0, "fixture: the remote adapter's address holds code on this chain");
        _expectNewOwnerRefused(h, h.remote, "remote", "handover() with NEW_OWNER equal to REMOTE_ADAPTER (code at that address)");
        _expectHandoverAccepted(h, "control: NEW_OWNER is the holder");
    }

    /// NEW_OWNER equal to REMOTE_ADAPTER is refused before any write when that address holds no code on this chain and
    /// ALLOW_EOA_OWNER=true lifts the code guard: the refusal is about the remote adapter. Control: the holder.
    function test_Handover_ANewOwnerEqualToRemoteAdapter_IsRefused_EvenUnderAllowEoaOwner() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        assertEq(h.remote.code.length, 0, "fixture: the remote adapter's address holds no code on this chain");
        _set(ALLOW_EOA_OWNER, "true");
        _expectNewOwnerRefused(h, h.remote, "remote", "handover() with NEW_OWNER equal to REMOTE_ADAPTER (ALLOW_EOA_OWNER=true)");
        _set(ALLOW_EOA_OWNER, "");
        _expectHandoverAccepted(h, "control: NEW_OWNER is the holder");
    }

    /// NEW_OWNER equal to the endpoint (it holds code) is refused before any write. Control: the holder is accepted.
    function test_Handover_ANewOwnerEqualToTheEndpoint_IsRefused() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        assertGt(h.s.endpoint.code.length, 0, "fixture: the endpoint holds code");
        _expectNewOwnerRefused(h, h.s.endpoint, "endpoint", "handover() with NEW_OWNER equal to the endpoint");
        _expectHandoverAccepted(h, "control: NEW_OWNER is the holder");
    }

    /// HANDOVER_CONFIRM must repeat NEW_OWNER: unset, another address (S), the adapter, and a 64-hex marker (not an
    /// address: named, its value not printed) are each refused before any write, naming HANDOVER_CONFIRM. Control: it
    /// repeats NEW_OWNER and the handover is made.
    function test_Handover_AHandoverConfirmThatDoesNotRepeatNewOwner_IsRefused() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        string memory marker = _marker();
        string[4] memory wrong = ["", vm.toString(S), vm.toString(h.fresh), marker];
        string[4] memory label = ["unset", "another address", "the adapter", "a 64-hex marker"];
        for (uint256 i; i < wrong.length; ++i) {
            string memory what = string.concat("handover() with HANDOVER_CONFIRM ", label[i]);
            _set(HANDOVER_CONFIRM, wrong[i]);
            Outcome memory r = _call(h.script, HANDOVER, h.s, h.fresh);
            _refused(r, HANDOVER_CONFIRM, what, false);
            _carriesNoPartOf(r.reason, marker, what);
            _expectHeldBy(h, S, S, what);
        }
        _set(HANDOVER_CONFIRM, vm.toString(h.holder));
        _expectHandoverAccepted(h, "control: HANDOVER_CONFIRM repeats NEW_OWNER");
    }

    /// A NEW_OWNER without code is refused before any write while ALLOW_EOA_OWNER is unset, or false: the reason names
    /// NEW_OWNER and the missing code. Control: the same call under ALLOW_EOA_OWNER=true hands the adapter to it.
    function test_Handover_ANewOwnerWithoutCode_IsRefused_WhileAllowEoaOwnerIsUnset() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        address eoa = _stranger();
        assertEq(eoa.code.length, 0, "fixture: the account holds no code");
        _set(NEW_OWNER, vm.toString(eoa));
        _set(HANDOVER_CONFIRM, vm.toString(eoa));

        string[2] memory unset = ["", "false"];
        for (uint256 i; i < unset.length; ++i) {
            string memory what = string.concat("handover() to an account without code, ALLOW_EOA_OWNER ", i == 0 ? "unset" : "false");
            _set(ALLOW_EOA_OWNER, unset[i]);
            Outcome memory r = _call(h.script, HANDOVER, h.s, h.fresh);
            _refused(r, NEW_OWNER, what, false);
            _contains(vm.toLowercase(r.reason), "code", what);
            _expectHeldBy(h, S, S, what);
        }

        _set(ALLOW_EOA_OWNER, "true");
        Outcome memory control = _call(h.script, HANDOVER, h.s, h.fresh);
        assertTrue(control.ok, string.concat("control: under ALLOW_EOA_OWNER=true the same handover is accepted; it reverted with: ", control.reason));
        assertEq(IWiringAdapter(h.fresh).owner(), eoa, "control: the owner is the account");
        assertEq(IWiringEndpoint(h.s.endpoint).delegates(h.fresh), eoa, "control: the delegate is the account");
        _set(ALLOW_EOA_OWNER, "");
    }

    /// The guards of round 1 on NEW_OWNER, each refused before any write and naming NEW_OWNER: unset; the zero address;
    /// the current owner S. ALLOW_EOA_OWNER=true lifts the code guard, so that it cannot be the one that refuses.
    /// Control: the holder is accepted.
    function test_Handover_ANewOwnerUnset_Zero_OrAlreadyTheOwner_IsRefused() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        _set(ALLOW_EOA_OWNER, "true");
        string[3] memory wrong = ["", vm.toString(address(0)), vm.toString(S)];
        string[3] memory label = ["unset", "the zero address", "already the owner"];
        for (uint256 i; i < wrong.length; ++i) {
            string memory what = string.concat("handover() with NEW_OWNER ", label[i]);
            _set(NEW_OWNER, wrong[i]);
            _set(HANDOVER_CONFIRM, wrong[i]);
            _refused(_call(h.script, HANDOVER, h.s, h.fresh), NEW_OWNER, what, false);
            _expectHeldBy(h, S, S, what);
        }
        _set(ALLOW_EOA_OWNER, "");
        _set(NEW_OWNER, vm.toString(h.holder));
        _set(HANDOVER_CONFIRM, vm.toString(h.holder));
        _expectHandoverAccepted(h, "control: NEW_OWNER is the holder");
    }

    // ── a LOCAL_ADAPTER that holds no code ─────────────────────────────────────────────────────────────────────

    /// check() with LOCAL_ADAPTER set to an address without code, then to the zero address: refused with a readable
    /// reason that names LOCAL_ADAPTER (and no other variable). Control: the live adapter reports 0.
    function test_Check_ALocalAdapterWithoutCode_IsRefusedNamingIt_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Side memory s = _select(chains[c]);
            WireLZ script = new WireLZ();
            _setEnvironment(s, s.adapter, s.remoteAdapter, vm.toString(s.measuredReceiveCount));
            Outcome memory control = _call(script, CHECK, s, address(0));
            assertTrue(control.ok, string.concat("control: ", s.name, ": check() on the live adapter reports 0; it reverted with: ", control.reason));

            address[2] memory empty = [_noCode(), address(0)];
            for (uint256 i; i < empty.length; ++i) {
                assertEq(empty[i].code.length, 0, "fixture: the address holds no code");
                _refused(
                    _checkWith(script, s, LOCAL_ADAPTER, vm.toString(empty[i])),
                    LOCAL_ADAPTER,
                    string.concat(s.name, ": check() with LOCAL_ADAPTER at ", vm.toString(empty[i]), ", which holds no code"),
                    true
                );
            }
        }
    }

    /// run() with LOCAL_ADAPTER set to an address without code: refused before any write with a readable reason that
    /// names LOCAL_ADAPTER (and no other variable). Control: the fresh adapter is accepted.
    function test_Run_ALocalAdapterWithoutCode_IsRefusedNamingIt() public {
        Side memory s = _select(SEPOLIA);
        address fresh = _freshAdapter(s);
        WireLZ script = new WireLZ();
        _setEnvironment(s, fresh, _remoteFor(s), "255");
        assertEq(_noCode().code.length, 0, "fixture: the address holds no code");

        _set(LOCAL_ADAPTER, vm.toString(_noCode()));
        _refused(_call(script, RUN, s, fresh), LOCAL_ADAPTER, "run() with LOCAL_ADAPTER at an address that holds no code", true);
        _set(LOCAL_ADAPTER, vm.toString(fresh));

        Outcome memory control = _call(script, RUN, s, fresh);
        assertTrue(control.ok, string.concat("control: run() on the fresh adapter is accepted; it reverted with: ", control.reason));
    }

    /// handover() with LOCAL_ADAPTER set to an address without code: refused before any write with a readable reason
    /// that names LOCAL_ADAPTER (and no other variable). Control: the fresh adapter is handed over.
    function test_Handover_ALocalAdapterWithoutCode_IsRefusedNamingIt() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        assertEq(_noCode().code.length, 0, "fixture: the address holds no code");

        _set(LOCAL_ADAPTER, vm.toString(_noCode()));
        _refused(_call(h.script, HANDOVER, h.s, h.fresh), LOCAL_ADAPTER, "handover() with LOCAL_ADAPTER at an address that holds no code", true);
        _expectHeldBy(h, S, S, "after the refusal");
        _set(LOCAL_ADAPTER, vm.toString(h.fresh));

        _expectHandoverAccepted(h, "control: LOCAL_ADAPTER is the fresh adapter");
    }

    // ── ENFORCED_COMPOSE_GAS on Arbitrum Sepolia ───────────────────────────────────────────────────────────────

    /// ENFORCED_COMPOSE_GAS is required on Arbitrum Sepolia too, though no compose option is written there: unset, it
    /// is refused naming it (and no other variable) by check() on the live pair and by run() on a fresh adapter,
    /// before any write. Controls: check() with it set reports 0; run() with it set again is accepted.
    function test_ComposeGasUnset_OnArbitrumSepolia_IsRefusedNamingIt_InCheckAndInRun() public {
        Side memory s = _select(ARBITRUM_SEPOLIA);
        WireLZ script = new WireLZ();
        _setEnvironment(s, s.adapter, s.remoteAdapter, vm.toString(s.measuredReceiveCount));
        Outcome memory control = _call(script, CHECK, s, address(0));
        assertTrue(control.ok, string.concat("control: check() on the live Arbitrum Sepolia pair reports 0; it reverted with: ", control.reason));
        _refused(
            _checkWith(script, s, ENFORCED_COMPOSE_GAS, ""), ENFORCED_COMPOSE_GAS, "Arbitrum Sepolia: check() with ENFORCED_COMPOSE_GAS unset", true
        );

        address fresh = _freshAdapter(s);
        _setEnvironment(s, fresh, _remoteFor(s), "255");
        _set(ENFORCED_COMPOSE_GAS, "");
        _refused(_call(script, RUN, s, fresh), ENFORCED_COMPOSE_GAS, "Arbitrum Sepolia: run() with ENFORCED_COMPOSE_GAS unset", true);
        _set(ENFORCED_COMPOSE_GAS, vm.toString(LZ_COMPOSE_GAS));
        Outcome memory wired = _call(script, RUN, s, fresh);
        assertTrue(wired.ok, string.concat("control: Arbitrum Sepolia: run() with ENFORCED_COMPOSE_GAS set is accepted; it reverted with: ", wired.reason));
    }

    // ── R2b-6b: a REMOTE_ADAPTER at the zero address ───────────────────────────────────────────────────────────

    /// R2b-6b (red on the reviewed script): run() with REMOTE_ADAPTER at the zero address, typed, on a fresh adapter of
    /// each chain, is refused before any write with a readable reason naming REMOTE_ADAPTER (and no other variable):
    /// nothing wired, no peer. Today run() takes it, wires everything but the peer, and reads its own work back as
    /// conforming. Control: run() with the new pair's remote adapter wires the peer.
    function test_Run_AZeroRemoteAdapter_IsRefusedNamingIt_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Side memory s = _select(chains[c]);
            address fresh = _freshAdapter(s);
            WireLZ script = new WireLZ();
            _setEnvironment(s, fresh, address(0), "255");
            string memory what = string.concat(s.name, ": run() with REMOTE_ADAPTER the zero address");
            _refused(_call(script, RUN, s, fresh), REMOTE_ADAPTER, what, true);
            assertTrue(IWiringEndpoint(s.endpoint).isDefaultSendLibrary(fresh, s.remoteEid), string.concat(what, ": nothing wired"));
            assertEq(IWiringAdapter(fresh).peers(s.remoteEid), bytes32(0), string.concat(what, ": no peer"));

            address remote = _remoteFor(s);
            _set(REMOTE_ADAPTER, vm.toString(remote));
            Outcome memory control = _call(script, RUN, s, fresh);
            assertTrue(control.ok, string.concat("control: ", s.name, ": run() with the remote adapter is accepted; it reverted with: ", control.reason));
            assertEq(IWiringAdapter(fresh).peers(s.remoteEid), bytes32(uint256(uint160(remote))), string.concat("control: ", s.name, ": the peer"));
        }
    }

    /// R2b-6b (red on the reviewed script): check() with REMOTE_ADAPTER at the zero address is refused with a readable
    /// reason naming REMOTE_ADAPTER (and no other variable), even on the adapter where today it reports 0 discrepancy:
    /// one wired by run() and then left with no peer (S, its owner, sets the peer back to zero on the fork), whose empty
    /// peer reads as equal to the zero address. Control: before the peer is taken out, check() with the remote adapter
    /// run() was given reports 0.
    function test_Check_AZeroRemoteAdapter_IsRefusedNamingIt_EvenWhereThePeerIsEmpty_OnBothChains() public {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Side memory s = _select(chains[c]);
            address fresh = _freshAdapter(s);
            WireLZ script = new WireLZ();
            _setEnvironment(s, fresh, _remoteFor(s), "255");
            Outcome memory wired = _call(script, RUN, s, fresh);
            assertTrue(wired.ok, string.concat("fixture: ", s.name, ": run() wires the fresh adapter; it reverted with: ", wired.reason));
            // R2b-12e (T218): the fresh adapter's owner is S, an account: check() is told "false" (a contract owner is
            // required otherwise)
            _set(REQUIRE_CONTRACT_OWNER, "false");
            Outcome memory control = _call(script, CHECK, s, fresh);
            assertTrue(control.ok, string.concat("control: ", s.name, ": check() with the remote adapter reports 0; it reverted with: ", control.reason));

            vm.prank(S);
            IWiringAdapter(fresh).setPeer(s.remoteEid, bytes32(0));
            assertEq(IWiringAdapter(fresh).peers(s.remoteEid), bytes32(0), string.concat("fixture: ", s.name, ": the peer is empty"));
            _set(REMOTE_ADAPTER, vm.toString(address(0)));
            _refused(
                _call(script, CHECK, s, fresh),
                REMOTE_ADAPTER,
                string.concat(s.name, ": check() with REMOTE_ADAPTER the zero address, on an adapter with no peer"),
                true
            );
        }
    }

    /// R2b-6b (red on the reviewed script): handover() with REMOTE_ADAPTER at the zero address is refused before any
    /// write with a readable reason naming REMOTE_ADAPTER (and no other variable); the adapter stays S's, owner and
    /// delegate. Today handover() compares NEW_OWNER with it and hands the adapter over. Control: the remote adapter
    /// restored, the handover is made.
    function test_Handover_AZeroRemoteAdapter_IsRefusedNamingIt() public {
        Handover memory h = _handoverFixture(SEPOLIA);
        string memory what = "handover() with REMOTE_ADAPTER the zero address";
        _set(REMOTE_ADAPTER, vm.toString(address(0)));
        _refused(_call(h.script, HANDOVER, h.s, h.fresh), REMOTE_ADAPTER, what, true);
        _expectHeldBy(h, S, S, what);
        _set(REMOTE_ADAPTER, vm.toString(h.remote));
        _expectHandoverAccepted(h, "control: REMOTE_ADAPTER is the remote adapter again");
    }

    /// R2b-6b, control beyond the letter (green today): the zero refusal is REMOTE_ADAPTER's alone. A typed zero
    /// EXTRA_REQUIRED_DVN keeps its documented meaning, "no second DVN": run() on a fresh adapter accepts it and writes
    /// one required DVN, LayerZero Labs, on both sides.
    function test_Control_ATypedZeroExtraRequiredDvn_StillMeansNoSecondDvn_InRun() public {
        Side memory s = _select(SEPOLIA);
        address fresh = _freshAdapter(s);
        WireLZ script = new WireLZ();
        _setEnvironment(s, fresh, _remoteFor(s), "255");
        _set(EXTRA_REQUIRED_DVN, vm.toString(address(0)));
        Outcome memory r = _call(script, RUN, s, fresh);
        assertTrue(r.ok, string.concat("run() with EXTRA_REQUIRED_DVN the zero address is accepted; it reverted with: ", r.reason));
        assertEq(s.requiredDVNs.length, 2, "fixture: the record holds two required DVNs");
        address labs = s.requiredDVNs[0] == s.secondDvn ? s.requiredDVNs[1] : s.requiredDVNs[0];
        address[2] memory libs = [s.sendLib, s.recvLib];
        for (uint256 i; i < 2; ++i) {
            string memory side = i == 0 ? "send ULN: " : "receive ULN: ";
            RawUln memory u = _rawUln(libs[i], fresh, s);
            assertEq(uint256(u.requiredDVNCount), 1, string.concat(side, "one required DVN"));
            assertEq(u.requiredDVNs.length, 1, string.concat(side, "one required DVN listed"));
            assertEq(u.requiredDVNs[0], labs, string.concat(side, "the record's LayerZero Labs DVN"));
        }
    }

    // ── helpers ────────────────────────────────────────────────────────────────────────────────────────────────

    function _select(uint256 chainId) private returns (Side memory s) {
        if (chainId == SEPOLIA) selectSepolia();
        else selectArbitrum();
        s = _side(chainId);
    }

    /// The record of a side, read from the public tracker; the wrapper of a fresh adapter from the pin.
    function _side(uint256 chainId) private view returns (Side memory s) {
        string memory t = vm.readFile(PUBLIC_TRACKER);
        s.chainId = chainId;
        s.name = chainId == SEPOLIA ? "Sepolia" : "Arbitrum Sepolia";
        s.key = chainId == SEPOLIA ? ".wiring.source" : ".wiring.destination";
        assertEq(vm.parseJsonUint(t, _k(s, ".chainId")), chainId, string.concat("fixture: ", s.key, ".chainId"));
        s.endpoint = vm.parseJsonAddress(t, ".lzEndpointV2");
        s.eid = uint32(vm.parseJsonUint(t, _k(s, ".eid")));
        s.remoteEid = uint32(vm.parseJsonUint(t, _k(s, ".remoteEid")));
        s.adapter = vm.parseJsonAddress(t, _k(s, ".adapter"));
        s.remoteAdapter = vm.parseJsonAddress(t, _k(s, ".remoteAdapter"));
        s.sendLib = vm.parseJsonAddress(t, _k(s, ".sendLibrary"));
        s.recvLib = vm.parseJsonAddress(t, _k(s, ".receiveLibrary"));
        s.executor = vm.parseJsonAddress(t, _k(s, ".executor"));
        s.maxMessageSize = vm.parseJsonUint(t, _k(s, ".maxMessageSize"));
        s.confirmations = vm.parseJsonUint(t, _k(s, ".confirmations"));
        s.requiredDVNs = vm.parseJsonAddressArray(t, _k(s, ".requiredDVNs"));
        string[] memory dvnNames = vm.parseJsonStringArray(t, _k(s, ".requiredDVNNames"));
        assertEq(dvnNames.length, s.requiredDVNs.length, string.concat("fixture: ", s.key, ": one name per required DVN"));
        uint256 second;
        for (uint256 i; i < dvnNames.length; ++i) {
            if (keccak256(bytes(dvnNames[i])) != keccak256("LayerZero Labs")) {
                s.secondDvn = s.requiredDVNs[i];
                ++second;
            }
        }
        assertEq(second, 1, string.concat("fixture: ", s.key, ": exactly one required DVN besides LayerZero Labs"));
        s.optSend = vm.parseJsonBytes(t, _k(s, ".enforcedOptions.SEND"));
        s.optCall = vm.parseJsonBytes(t, _k(s, ".enforcedOptions.SEND_AND_CALL"));
        s.recordsReceiveCount = vm.keyExistsJson(t, _k(s, ".receiveOptionalDVNCount"));
        s.receiveCount = s.recordsReceiveCount ? vm.parseJsonUint(t, _k(s, ".receiveOptionalDVNCount")) : 255;
        s.measuredReceiveCount = chainId == SEPOLIA ? MEASURED_RECEIVE_COUNT_SEPOLIA : MEASURED_RECEIVE_COUNT_ARBITRUM;
        s.wrapper = predecessor(chainId, chainId == SEPOLIA ? "WRAP_SRC" : "WRAP_EUR");
    }

    function _k(Side memory s, string memory field) private pure returns (string memory) {
        return string.concat(s.key, field);
    }

    /// The record agrees with the pin and with the chain at the fork block, and its option bytes carry the README's
    /// gas amounts (decoded by hand: type 3 options, executor worker 1, lzReceive option 1 then lzCompose option 3).
    function _witnessTheRecord(Side memory s) private view {
        string memory pinned = s.chainId == SEPOLIA ? "SRC_ADAPTER_FX" : "RECV_ADAPTER_EUR";
        assertEq(s.adapter, predecessor(s.chainId, pinned), string.concat("fixture: ", s.name, ": the record's adapter is the pin's ", pinned));
        assertEq(uint256(IWiringEndpoint(s.endpoint).eid()), uint256(s.eid), string.concat("fixture: ", s.name, ": the endpoint's eid"));
        assertEq(
            uint256(_rawUln(s.recvLib, s.adapter, s).optionalDVNCount),
            s.measuredReceiveCount,
            string.concat("fixture: ", s.name, ": the fork holds the measured receive count")
        );
        assertEq(uint256(_rawUln(s.sendLib, s.adapter, s).optionalDVNCount), uint256(NIL), string.concat("fixture: ", s.name, ": the send side holds 255"));
        assertEq(s.optSend.length, 22, string.concat("fixture: ", s.name, ": SEND options are 22 bytes"));
        assertEq(_word(s.optSend, 0, 2), 3, "fixture: type 3 options");
        assertEq(_word(s.optSend, 2, 1), 1, "fixture: executor worker");
        assertEq(_word(s.optSend, 5, 1), 1, "fixture: lzReceive option");
        assertEq(_word(s.optSend, 6, 16), LZ_RECEIVE_GAS, string.concat("fixture: ", s.name, ": the recorded lzReceive gas"));
        if (s.chainId == SEPOLIA) {
            assertEq(s.optCall.length, 44, "fixture: Sepolia SEND_AND_CALL options are 44 bytes");
            assertEq(_word(s.optCall, 25, 1), 3, "fixture: lzCompose option");
            assertEq(_word(s.optCall, 28, 16), LZ_COMPOSE_GAS, "fixture: Sepolia: the recorded lzCompose gas");
        } else {
            assertEq(s.optCall.length, 0, "fixture: Arbitrum Sepolia has no SEND_AND_CALL option");
        }
    }

    function _word(bytes memory b, uint256 from, uint256 length) private pure returns (uint256 v) {
        for (uint256 i; i < length; ++i) {
            v = (v << 8) | uint8(b[from + i]);
        }
    }

    function _rawUln(address lib, address oapp, Side memory s) private view returns (RawUln memory) {
        return IWiringLibrary(lib).getAppUlnConfig(oapp, s.remoteEid);
    }

    /// A ComplianceOFTAdapter born as the dest-adapter and src-adapter steps make it: owner and delegate S, the
    /// predecessor wrapper, the chain's endpoint, nothing wired.
    function _freshAdapter(Side memory s) private returns (address fresh) {
        vm.prank(S);
        fresh = address(new ComplianceOFTAdapter(s.wrapper, s.endpoint, S));
        assertEq(IWiringAdapter(fresh).owner(), S, "fixture: the fresh adapter's owner is S");
        assertEq(IWiringEndpoint(s.endpoint).delegates(fresh), S, "fixture: the fresh adapter's delegate is S");
        assertTrue(IWiringEndpoint(s.endpoint).isDefaultSendLibrary(fresh, s.remoteEid), "fixture: the fresh adapter is not wired");
        assertEq(IWiringAdapter(fresh).peers(s.remoteEid), bytes32(0), "fixture: the fresh adapter has no peer");
    }

    /// The new pair's remote adapter does not exist on this chain: an address of its own.
    function _remoteFor(Side memory s) private pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked("r2b10 the new remote adapter of ", s.name)))));
    }

    function _setEnvironment(Side memory s, address local, address remote, string memory receiveCount) private {
        _set(SIGNER, vm.toString(S));
        _set(LOCAL_ADAPTER, vm.toString(local));
        _set(REMOTE_ADAPTER, vm.toString(remote));
        _set(EXTRA_REQUIRED_DVN, vm.toString(s.secondDvn));
        _set(ENFORCED_LZRECEIVE_GAS, vm.toString(LZ_RECEIVE_GAS));
        _set(ENFORCED_COMPOSE_GAS, vm.toString(LZ_COMPOSE_GAS));
        _set(RECEIVE_OPTIONAL_DVN_COUNT, receiveCount);
        _set(REQUIRE_CONTRACT_OWNER, "");
        _set(NEW_OWNER, "");
        _set(HANDOVER_CONFIRM, "");
        _set(ALLOW_EOA_OWNER, "");
    }

    function _set(string memory name, string memory value) private {
        envSet[name] = value;
        vm.setEnv(name, value);
    }

    function _names() private pure returns (string[11] memory) {
        return [
            SIGNER,
            LOCAL_ADAPTER,
            REMOTE_ADAPTER,
            EXTRA_REQUIRED_DVN,
            ENFORCED_LZRECEIVE_GAS,
            ENFORCED_COMPOSE_GAS,
            RECEIVE_OPTIONAL_DVN_COUNT,
            REQUIRE_CONTRACT_OWNER,
            NEW_OWNER,
            HANDOVER_CONFIRM,
            ALLOW_EOA_OWNER
        ];
    }

    /// The variables check() requires on a chain: the six, but ENFORCED_COMPOSE_GAS on Sepolia only.
    function _checkVariables(uint256 chainId) private pure returns (string[] memory names) {
        names = new string[](chainId == SEPOLIA ? 6 : 5);
        names[0] = LOCAL_ADAPTER;
        names[1] = REMOTE_ADAPTER;
        names[2] = EXTRA_REQUIRED_DVN;
        names[3] = ENFORCED_LZRECEIVE_GAS;
        names[4] = RECEIVE_OPTIONAL_DVN_COUNT;
        if (chainId == SEPOLIA) names[5] = ENFORCED_COMPOSE_GAS;
    }

    /// Fails loudly when a variable this file set was changed during a call: another test of the same forge process
    /// wrote it (run fork tests with --threads 1, lead's ruling W1).
    function _environmentHolds() private view {
        string[11] memory names = _names();
        for (uint256 i; i < names.length; ++i) {
            assertEq(
                vm.envOr(names[i], string("")),
                envSet[names[i]],
                string.concat(names[i], " changed during the call: another test of this forge process set it (use --threads 1)")
            );
        }
    }

    /// Calls one entry point of the script and returns whether it succeeded, its revert reason, whether that reason is
    /// readable (Error(string) or forge's CheatcodeError(string)), and every call made to the endpoint, the live adapter
    /// or `fresh`, in order (any call: the reads are static calls). A script that reverts inside its broadcast leaves
    /// forge's broadcast open, which would turn the next cheatcode into the failure: it is closed here, so that a test
    /// fails on its own assertion about the call.
    function _call(WireLZ script, bytes4 entry, Side memory s, address fresh) private returns (Outcome memory r) {
        vm.startStateDiffRecording();
        (bool ok, bytes memory data) = address(script).call(abi.encodeWithSelector(entry));
        if (!ok) {
            try vm.stopBroadcast() {} catch {}
        }
        VmSafe.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        _environmentHolds();
        r.ok = ok;
        if (!ok) {
            bytes4 selector = data.length >= 4 ? bytes4(data) : bytes4(0);
            r.readable = data.length >= 68 && (selector == bytes4(0x08c379a0) || selector == bytes4(0xeeaa9e6f));
            r.reason = _reason(data);
        }
        uint256 n;
        for (uint256 i; i < accesses.length; ++i) {
            if (_isWrite(accesses[i], s, fresh)) ++n;
        }
        r.writes = new Write[](n);
        n = 0;
        for (uint256 i; i < accesses.length; ++i) {
            if (!_isWrite(accesses[i], s, fresh)) continue;
            r.writes[n++] = Write(accesses[i].account, accesses[i].accessor, accesses[i].data, accesses[i].reverted);
        }
    }

    function _isWrite(VmSafe.AccountAccess memory a, Side memory s, address fresh) private pure returns (bool) {
        if (a.kind != VmSafe.AccountAccessKind.Call) return false;
        return a.account == s.endpoint || a.account == s.adapter || (fresh != address(0) && a.account == fresh);
    }

    function _expectCheck(WireLZ script, Side memory s, string memory receiveCount, bool zero, string memory what) private {
        _setEnvironment(s, s.adapter, s.remoteAdapter, receiveCount);
        Outcome memory r = _call(script, CHECK, s, address(0));
        if (zero) {
            assertTrue(r.ok, string.concat(what, ": check() reports 0; it reverted with: ", r.reason));
        } else {
            assertFalse(r.ok, string.concat(what, ": check() must report a discrepancy"));
            _contains(vm.toLowercase(r.reason), "discrepanc", string.concat(what, ": the refusal is the discrepancy verdict"));
        }
        assertEq(r.writes.length, 0, string.concat(what, ": check() writes nothing"));
    }

    /// A refusal before any write, readable, that names `named`; with `only`, it names no other required variable
    /// (an unset or absurd value is named alone; a signer refusal may name the adapter it compared).
    function _refused(Outcome memory r, string memory named, string memory what, bool only) private pure {
        assertFalse(r.ok, string.concat(what, ": must be refused"));
        assertEq(r.writes.length, 0, string.concat(what, ": refused before any write"));
        assertTrue(r.readable, string.concat(what, ": the revert gives a readable reason, not ", r.reason));
        _contains(vm.toLowercase(r.reason), vm.toLowercase(named), what);
        if (!only) return;
        string[7] memory required = [
            SIGNER,
            LOCAL_ADAPTER,
            REMOTE_ADAPTER,
            EXTRA_REQUIRED_DVN,
            ENFORCED_LZRECEIVE_GAS,
            ENFORCED_COMPOSE_GAS,
            RECEIVE_OPTIONAL_DVN_COUNT
        ];
        for (uint256 i; i < required.length; ++i) {
            if (keccak256(bytes(required[i])) == keccak256(bytes(named))) continue;
            _lacks(r.reason, required[i], string.concat(what, ": the refusal names only the variable at fault"));
        }
    }

    /// Every top-level write (a call to the endpoint or an adapter that the endpoint or the adapter did not make) is
    /// signed by S and did not revert.
    function _expectSignedByS(Outcome memory r, Side memory s, address fresh) private view {
        for (uint256 i; i < r.writes.length; ++i) {
            Write memory w = r.writes[i];
            if (w.caller == s.endpoint || w.caller == fresh) continue;
            assertEq(w.caller, S, "a write is signed by S");
            assertFalse(w.reverted, "a write did not revert");
        }
    }

    function _expectWritten(Outcome memory r, bytes4 selector, address target, string memory what) private pure {
        for (uint256 i; i < r.writes.length; ++i) {
            if (r.writes[i].target == target && r.writes[i].data.length >= 4 && bytes4(r.writes[i].data) == selector) return;
        }
        revert(string.concat(what, ": the call was not made"));
    }

    /// Every ULN entry of every setConfig in `r` carries an optional DVN count of 255.
    function _expectOnly255(Outcome memory r, string memory what) private pure {
        for (uint256 i; i < r.writes.length; ++i) {
            bytes memory data = r.writes[i].data;
            if (data.length < 4 || bytes4(data) != SET_CONFIG) continue;
            (,, ConfigEntry[] memory entries) = abi.decode(_args(data), (address, address, ConfigEntry[]));
            for (uint256 j; j < entries.length; ++j) {
                if (entries[j].configType != CONFIG_TYPE_ULN) continue;
                RawUln memory u = abi.decode(entries[j].config, (RawUln));
                assertEq(uint256(u.optionalDVNCount), uint256(NIL), string.concat(what, ": a setConfig writes an optional DVN count other than 255"));
            }
        }
    }

    /// The fresh adapter's wiring read on chain against the record (not against the script's own reading): the peer,
    /// both libraries pinned, both raw ULN configs (the record's confirmations and required DVNs, optional count 255,
    /// no optional DVN), the executor and its size, the enforced options' bytes.
    function _expectWiredAsRecorded(Side memory s, address fresh, address remote) private view {
        IWiringEndpoint ep = IWiringEndpoint(s.endpoint);
        string memory n = s.name;
        assertEq(IWiringAdapter(fresh).peers(s.remoteEid), bytes32(uint256(uint160(remote))), string.concat(n, ": peer"));
        assertFalse(ep.isDefaultSendLibrary(fresh, s.remoteEid), string.concat(n, ": send library pinned"));
        assertEq(ep.getSendLibrary(fresh, s.remoteEid), s.sendLib, string.concat(n, ": send library"));
        (address lib, bool isDefault) = ep.getReceiveLibrary(fresh, s.remoteEid);
        assertFalse(isDefault, string.concat(n, ": receive library pinned"));
        assertEq(lib, s.recvLib, string.concat(n, ": receive library"));
        address[2] memory libs = [s.sendLib, s.recvLib];
        for (uint256 i; i < 2; ++i) {
            string memory side = i == 0 ? ": send ULN " : ": receive ULN ";
            RawUln memory u = _rawUln(libs[i], fresh, s);
            assertEq(uint256(u.confirmations), s.confirmations, string.concat(n, side, "confirmations"));
            assertEq(uint256(u.requiredDVNCount), s.requiredDVNs.length, string.concat(n, side, "required DVN count"));
            assertEq(u.requiredDVNs, s.requiredDVNs, string.concat(n, side, "required DVNs"));
            assertEq(uint256(u.optionalDVNCount), uint256(NIL), string.concat(n, side, "optional DVN count 255 (owner batch 19)"));
            assertEq(uint256(u.optionalDVNThreshold), 0, string.concat(n, side, "optional threshold"));
            assertEq(u.optionalDVNs.length, 0, string.concat(n, side, "no optional DVN"));
        }
        (uint32 size, address executor) = IWiringLibrary(s.sendLib).executorConfigs(fresh, s.remoteEid);
        assertEq(uint256(size), s.maxMessageSize, string.concat(n, ": max message size"));
        assertEq(executor, s.executor, string.concat(n, ": executor"));
        assertEq(IWiringAdapter(fresh).enforcedOptions(s.remoteEid, 1), s.optSend, string.concat(n, ": enforced options SEND"));
        assertEq(IWiringAdapter(fresh).enforcedOptions(s.remoteEid, 2), s.optCall, string.concat(n, ": enforced options SEND_AND_CALL"));
    }

    function _args(bytes memory data) private pure returns (bytes memory out) {
        out = new bytes(data.length - 4);
        for (uint256 i; i < out.length; ++i) {
            out[i] = data[i + 4];
        }
    }

    /// The text of a revert: Error(string) and forge's CheatcodeError(string) decoded, anything else printed as hex.
    function _reason(bytes memory data) private pure returns (string memory) {
        bytes4 selector = data.length >= 4 ? bytes4(data) : bytes4(0);
        if (data.length >= 68 && (selector == bytes4(0x08c379a0) || selector == bytes4(0xeeaa9e6f))) {
            return abi.decode(_args(data), (string));
        }
        return vm.toString(data);
    }

    // ── round 2 helpers ────────────────────────────────────────────────────────────────────────────────────────

    /// A made-up 64-hex marker (0x and 64 hex digits): the keccak256 of a sentence, computed when the test runs. It
    /// stands for a secret pasted into the wrong variable. It is never a key and it is written nowhere.
    function _marker() private pure returns (string memory marker) {
        marker = vm.toString(keccak256("r2b10 round 2: a made-up marker, never a key"));
        assertEq(bytes(marker).length, 66, "fixture: the marker is 0x and 64 hex digits");
    }

    /// The marker's 64 hex digits without 0x: with a letter among them, they are not an unsigned integer.
    function _markerDigits() private pure returns (string memory digits) {
        digits = vm.replace(_marker(), "0x", "");
        bytes memory d = bytes(digits);
        assertEq(d.length, 64, "fixture: 64 hex digits");
        bool letter;
        for (uint256 i; i < d.length; ++i) {
            if (d[i] >= "a" && d[i] <= "f") letter = true;
        }
        assertTrue(letter, "fixture: the digits hold a letter, so they are not a decimal integer");
    }

    /// An account that holds nothing and no code.
    function _stranger() private pure returns (address) {
        return address(uint160(uint256(keccak256("r2b10 another holder"))));
    }

    /// An address without code, to stand for a mistyped LOCAL_ADAPTER.
    function _noCode() private pure returns (address) {
        return address(uint160(uint256(keccak256("r2b10 an address without code"))));
    }

    /// The live Sepolia pair with its record's values: check() reports 0, the accepted control of the refusals that
    /// change one variable.
    function _liveCheck() private returns (Side memory s, WireLZ script) {
        s = _select(SEPOLIA);
        script = new WireLZ();
        _setEnvironment(s, s.adapter, s.remoteAdapter, "255");
        Outcome memory control = _call(script, CHECK, s, address(0));
        assertTrue(control.ok, string.concat("control: check() on the live Sepolia pair reports 0; it reverted with: ", control.reason));
    }

    /// check() with one variable set to `value`; the variable is then restored.
    function _checkWith(WireLZ script, Side memory s, string memory name, string memory value) private returns (Outcome memory r) {
        string memory was = envSet[name];
        _set(name, value);
        r = _call(script, CHECK, s, address(0));
        _set(name, was);
    }

    /// A refusal before any write that names `named` and no other variable, and carries no part of `value`.
    function _refusedWithoutItsValue(Outcome memory r, string memory named, string memory value, string memory what) private pure {
        _refused(r, named, what, true);
        _carriesNoPartOf(r.reason, value, what);
    }

    /// No part of `value` is in `reason`: not the whole value and, for a value longer than PART characters, no run of
    /// PART of its characters (a refusal that shortened or masked the value would still carry a part of it). Case is
    /// ignored.
    function _carriesNoPartOf(string memory reason, string memory value, string memory what) private pure {
        string memory hay = vm.toLowercase(reason);
        bytes memory v = bytes(vm.toLowercase(value));
        assertFalse(vm.contains(hay, string(v)), string.concat(what, ": the refusal carries the variable's value: \"", reason, "\""));
        if (v.length <= PART) return;
        for (uint256 i; i + PART <= v.length; ++i) {
            bytes memory part = new bytes(PART);
            for (uint256 j; j < PART; ++j) {
                part[j] = v[i + j];
            }
            assertFalse(
                vm.contains(hay, string(part)),
                string.concat(what, ": the refusal carries a part of the variable's value (\"", string(part), "\"): \"", reason, "\"")
            );
        }
    }

    /// A handover about to be made on a chain: a fresh adapter wired by run() as S (owner and delegate S), and the
    /// environment of runbook steps 28 and 29, NEW_OWNER and HANDOVER_CONFIRM at the live adapter's holder read on chain.
    function _handoverFixture(uint256 chainId) private returns (Handover memory h) {
        h.s = _select(chainId);
        h.fresh = _freshAdapter(h.s);
        h.remote = _remoteFor(h.s);
        h.script = new WireLZ();
        _setEnvironment(h.s, h.fresh, h.remote, "255");
        Outcome memory wired = _call(h.script, RUN, h.s, h.fresh);
        assertTrue(wired.ok, string.concat("fixture: ", h.s.name, ": run() as S wires the fresh adapter; it reverted with: ", wired.reason));
        h.holder = IWiringAdapter(h.s.adapter).owner();
        assertGt(h.holder.code.length, 0, string.concat("fixture: ", h.s.name, ": the live adapter's holder is a contract"));
        assertTrue(h.holder != S, string.concat("fixture: ", h.s.name, ": the live adapter's holder is not S"));
        _expectHeldBy(h, S, S, string.concat("fixture: ", h.s.name, ": the fresh adapter"));
        _set(NEW_OWNER, vm.toString(h.holder));
        _set(HANDOVER_CONFIRM, vm.toString(h.holder));
    }

    /// The adapter's owner() and its delegate on the endpoint, read on chain.
    function _expectHeldBy(Handover memory h, address owner_, address delegate_, string memory what) private view {
        assertEq(IWiringAdapter(h.fresh).owner(), owner_, string.concat(what, ": the adapter's owner"));
        assertEq(IWiringEndpoint(h.s.endpoint).delegates(h.fresh), delegate_, string.concat(what, ": the adapter's endpoint delegate"));
    }

    /// The accepted control of a handover refusal: the same call, the fault undone, succeeds, every transaction signed
    /// by S, and owner and delegate are then the holder.
    function _expectHandoverAccepted(Handover memory h, string memory what) private {
        Outcome memory r = _call(h.script, HANDOVER, h.s, h.fresh);
        assertTrue(r.ok, string.concat(what, ": handover() is accepted; it reverted with: ", r.reason));
        _expectSignedByS(r, h.s, h.fresh);
        _expectHeldBy(h, h.holder, h.holder, what);
    }

    /// A refusal before any write, readable, that names SIGNER and speaks of the owner (the name NEW_OWNER set
    /// aside: a refusal about the delegate may name it, and it is not a word about the adapter's owner).
    function _refusedAboutTheOwner(Outcome memory r, string memory what) private pure {
        _refused(r, SIGNER, what, false);
        _contains(vm.replace(vm.toLowercase(r.reason), "new_owner", ""), "owner", string.concat(what, ": the refusal is about the adapter's owner"));
    }

    /// handover() with NEW_OWNER and HANDOVER_CONFIRM both at `to`: refused before any write, the reason names
    /// NEW_OWNER and says what it collides with (`role`); owner and delegate stay S. The holder is then set again.
    function _expectNewOwnerRefused(Handover memory h, address to, string memory role, string memory what) private {
        _set(NEW_OWNER, vm.toString(to));
        _set(HANDOVER_CONFIRM, vm.toString(to));
        Outcome memory r = _call(h.script, HANDOVER, h.s, h.fresh);
        _refused(r, NEW_OWNER, what, false);
        _contains(vm.toLowercase(r.reason), role, string.concat(what, ": the refusal says what NEW_OWNER collides with"));
        _expectHeldBy(h, S, S, what);
        _set(NEW_OWNER, vm.toString(h.holder));
        _set(HANDOVER_CONFIRM, vm.toString(h.holder));
    }

    /// The transactions of a call, in order: its calls to the adapter or the endpoint that neither of them made (the
    /// adapter's own call to the endpoint inside setDelegate is not a transaction).
    function _transactions(Outcome memory r, Handover memory h) private pure returns (Write[] memory sent) {
        uint256 n;
        for (uint256 i; i < r.writes.length; ++i) {
            if (_isTransaction(r.writes[i], h)) ++n;
        }
        sent = new Write[](n);
        n = 0;
        for (uint256 i; i < r.writes.length; ++i) {
            if (_isTransaction(r.writes[i], h)) sent[n++] = r.writes[i];
        }
    }

    function _isTransaction(Write memory w, Handover memory h) private pure returns (bool) {
        return w.caller != h.s.endpoint && w.caller != h.fresh && w.caller != h.s.adapter;
    }

    /// One transaction of a handover: `selector`(the holder), sent to the fresh adapter, signed by S, not reverted.
    function _expectTransaction(Write memory w, bytes4 selector, Handover memory h, string memory what) private view {
        assertEq(w.target, h.fresh, string.concat(what, ": sent to the adapter"));
        assertTrue(w.data.length == 36 && bytes4(w.data) == selector, string.concat(what, ": it is ", vm.toString(w.data)));
        assertEq(abi.decode(_args(w.data), (address)), h.holder, string.concat(what, ": its argument is the holder"));
        assertEq(w.caller, S, string.concat(what, ": signed by S"));
        assertFalse(w.reverted, string.concat(what, ": it did not revert"));
    }

    function _contains(string memory haystack, string memory needle, string memory what) private pure {
        assertTrue(vm.contains(haystack, needle), string.concat(what, ": expected \"", needle, "\" in \"", haystack, "\""));
    }

    function _lacks(string memory haystack, string memory needle, string memory what) private pure {
        assertFalse(vm.contains(haystack, needle), string.concat(what, ": \"", needle, "\" must not be in \"", haystack, "\""));
    }
}
