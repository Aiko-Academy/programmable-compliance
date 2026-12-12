// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {VmSafe} from "forge-std/Vm.sol";
import {ForkBase} from "./ForkBase.sol";
import {AtelierIds, AtelierCreds} from "../AtelierPolicies.sol";

/// @notice The script under test, reached through its artifact so that this file compiles before the script exists.
interface IReplaceIdentity {
    function run() external;
}

interface IRegistryOwner {
    function owner() external view returns (address);
}

/// @notice What both test contracts below share: the party of each chain, read from the committed files, the KYB
///         credential slot of AtelierCreds, and the decoding of a revert.
///
///         The script test-layerzero/ReplaceIdentity.s.sol (contract ReplaceIdentity, function run()) is expected to:
///         - choose the party by block.chainid: fi-fr-payeur on 11155111, fi-sg1-beneficiaire on 421614, and refuse
///           any other chain;
///         - read the demo LEI from vlei/sorties/parties/<party>.json `.lei` and the wallet from
///           vlei/sorties/liaisons/<party>-<chainId>.json `.statement.address`, whose `.statement.chainId` is the chain;
///         - read four environment variables, all required, no default: SIGNER (the previous deployer S),
///           ACCOUNT (the tracker's party address), IDENTITY_REGISTRY (the pin's IDS_SRC or IDS_DST) and
///           KYB_REGISTRY (the pin's CREDS_SRC or CREDS_DST);
///         - refuse, before any write and with a readable reason, a wallet other than ACCOUNT (the reason names
///           ACCOUNT), a SIGNER that is not the owner() of both registries (the reason names SIGNER), another chain
///           (the reason says "chain"), an old credential whose exists byte is not 1, and old data in long form;
///         - broadcast as SIGNER (vm.startBroadcast(vm.envAddress("SIGNER")): a test cannot prank and broadcast at
///           once) and write, each only if it has not already happened, in this order (lead's ruling, round 2):
///           1. KYB_REGISTRY.registerCredential(ccidOf(demo), keccak256("KYB"), expiresAt, data), expiresAt and data
///              copied from the old ccid's credential in storage;
///           2. KYB_REGISTRY.registerCredential(oldCcid, keccak256("KYB"), 1, ""), oldCcid read through
///              getIdentity(wallet), still the old identity;
///           3. IDENTITY_REGISTRY.registerIdentity(wallet, demo), last: AtelierIds has no events, so once the identity
///              is overwritten the old ccid can no longer be read. An interruption after write 1 or write 2 is
///              finished by a rerun from chain state alone, and an identity already equal to ccidOf(demo) means all
///              three writes are done: the rerun makes no call.
///
///         Why one test drives the script: forge runs test functions in parallel in one process, and vm.setEnv
///         changes that process's environment, so two tests that set ACCOUNT to different values race (measured on
///         forge 1.8.5: four of five parallel tests read another test's value). Fork runs therefore use --threads 1
///         (lead's ruling W1), and, so that the file holds without it, every scenario that sets ACCOUNT,
///         IDENTITY_REGISTRY or KYB_REGISTRY runs in test_Run_OnBothChains, in sequence, and each run of the script is
///         followed by a check that fails loudly if a variable this file set was changed meanwhile. SIGNER is only
///         ever set to S, the value every redeploy test sets; a SIGNER that is not the owner is simulated by mocking
///         the registry's owner(), never by changing SIGNER under another test.
///
///         Run: FOUNDRY_PROFILE=lz PC_RPC_11155111=<archive RPC> PC_RPC_421614=<archive RPC>
///              forge test --threads 1 --match-path 'test-layerzero/fork/ReplaceIdentity.t.sol'
abstract contract ReplaceIdentityShared is ForkBase {
    string internal constant SCRIPT_ARTIFACT = "ReplaceIdentity.s.sol:ReplaceIdentity";
    string internal constant PRIVATE_TRACKER = "test-layerzero/deployments-leg/fx-corridor.json";
    string internal constant PUBLIC_TRACKER = "deployments/fx-corridor.json";
    string internal constant BINDINGS = "vlei/sorties/liaisons";

    /// The credential type of the plan, keccak256("KYB") = 0x360d29e5...18c5 (cast keccak KYB).
    bytes32 internal constant KYB = keccak256("KYB");

    struct Party {
        uint256 chainId;
        string name;
        address identityRegistry;
        address kybRegistry;
        address wallet;
        address trackerAccount;
        address otherPartyAccount;
        string lei;
    }

    /// The party of a chain: registries from the pin, wallet from the binding file, LEI from the party file, ACCOUNT
    /// and the other chain's party from the private tracker.
    function _party(uint256 chainId) internal view returns (Party memory p) {
        p.chainId = chainId;
        string memory tracker = vm.readFile(PRIVATE_TRACKER);
        if (chainId == SEPOLIA) {
            p.name = "fi-fr-payeur";
            p.identityRegistry = predecessor(SEPOLIA, "IDS_SRC");
            p.kybRegistry = predecessor(SEPOLIA, "CREDS_SRC");
            p.trackerAccount = vm.parseJsonAddress(tracker, ".parties.adresses.payeur");
            p.otherPartyAccount = vm.parseJsonAddress(tracker, ".parties.adresses.beneficiaire");
        } else if (chainId == ARBITRUM_SEPOLIA) {
            p.name = "fi-sg1-beneficiaire";
            p.identityRegistry = predecessor(ARBITRUM_SEPOLIA, "IDS_DST");
            p.kybRegistry = predecessor(ARBITRUM_SEPOLIA, "CREDS_DST");
            p.trackerAccount = vm.parseJsonAddress(tracker, ".parties.adresses.beneficiaire");
            p.otherPartyAccount = vm.parseJsonAddress(tracker, ".parties.adresses.payeur");
        } else {
            revert(string.concat("no party for chain ", vm.toString(chainId)));
        }
        string memory binding =
            vm.readFile(string.concat(BINDINGS, "/", p.name, "-", vm.toString(chainId), ".json"));
        assertEq(vm.parseJsonUint(binding, ".statement.chainId"), chainId, string.concat(p.name, ": binding chainId"));
        p.wallet = vm.parseJsonAddress(binding, ".statement.address");
        p.lei = vm.parseJsonString(vm.readFile(string.concat("vlei/sorties/parties/", p.name, ".json")), ".lei");
    }

    function _demo(Party memory p) internal pure returns (bytes20) {
        return bytes20(bytes(p.lei));
    }

    function _chainName(uint256 chainId) internal pure returns (string memory) {
        return chainId == SEPOLIA ? "Sepolia" : "Arbitrum Sepolia";
    }

    /// The first word of _credentials[ccid][typeId] in AtelierCreds (its only state variable, slot 0).
    function _kybSlot(bytes32 ccid) internal pure returns (bytes32) {
        return keccak256(abi.encode(KYB, keccak256(abi.encode(ccid, uint256(0)))));
    }

    function _word0(address kyb, bytes32 ccid) internal view returns (uint256) {
        return uint256(vm.load(kyb, _kybSlot(ccid)));
    }

    function _word1(address kyb, bytes32 ccid) internal view returns (uint256) {
        return uint256(vm.load(kyb, bytes32(uint256(_kybSlot(ccid)) + 1)));
    }

    /// Byte 0 of word 0: `exists`.
    function _existsByte(uint256 word0) internal pure returns (uint8) {
        return uint8(word0);
    }

    /// Bytes 1 to 5 of word 0: `expiresAt`.
    function _expiry(uint256 word0) internal pure returns (uint40) {
        return uint40(word0 >> 8);
    }

    /// The data of a short `bytes` (fewer than 32 bytes): left aligned, the low byte holds twice the length.
    function _shortData(uint256 word1) internal pure returns (bytes memory out) {
        require(word1 & 1 == 0, "the data word is in long form");
        uint256 length = (word1 & 0xff) / 2;
        out = new bytes(length);
        for (uint256 i; i < length; ++i) {
            out[i] = bytes32(word1)[i];
        }
    }

    /// The text of a revert: Error(string) and forge's CheatcodeError(string) decoded, anything else printed as hex.
    function _reason(bytes memory data) internal pure returns (string memory) {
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

    function _contains(string memory haystack, string memory needle, string memory what) internal pure {
        assertTrue(vm.contains(haystack, needle), string.concat(what, ": expected \"", needle, "\" in \"", haystack, "\""));
    }

    function _lacks(string memory haystack, string memory needle, string memory what) internal pure {
        assertFalse(vm.contains(haystack, needle), string.concat(what, ": \"", needle, "\" must not be in \"", haystack, "\""));
    }
}

/// @notice ForkBase's refusals (R2b-4 ledger) and the facts the script reads from files. No fork is made here: setUp
///         is empty, and each test that needs an RPC sets a variable no other test reads.
contract ForkAtRefusalsAndPartyFilesTest is ReplaceIdentityShared {
    /// Chain ids no test forks: each test sets its own PC_RPC_<id>, so no two tests share a variable.
    /// (PredecessorFacts keeps PC_RPC_999999999 unset: it is not used here.)
    uint256 internal constant ANOTHER_CHAIN_ASKED = 999999997;
    uint256 internal constant UNREACHABLE_CHAIN = 999999998;

    function setUp() public override {}

    function callForkAt(uint256 chainId, uint256 blockNumber) external returns (uint256) {
        return forkAt(chainId, blockNumber);
    }

    function _forkAtRevert(uint256 chainId, uint256 blockNumber) private returns (string memory) {
        try this.callForkAt(chainId, blockNumber) returns (uint256) {
            revert(string.concat("forkAt(", vm.toString(chainId), ", ", vm.toString(blockNumber), ") did not revert"));
        } catch (bytes memory data) {
            return _reason(data);
        }
    }

    function _arbitrumRpc() private view returns (string memory url) {
        url = vm.envOr("PC_RPC_421614", string(""));
        assertGt(bytes(url).length, 0, "PC_RPC_421614 is required: an archive RPC of Arbitrum Sepolia");
    }

    /// An RPC that answers another eth_chainId than the chain asked is refused, and the refusal says which chain it
    /// serves. The RPC is the Arbitrum Sepolia one (chain 421614) given for a chain id that no test forks.
    function test_ForkAt_RefusesAnRpcOfAnotherChain_NamingTheChainItServes() public {
        string memory url = _arbitrumRpc();
        string memory variable = string.concat("PC_RPC_", vm.toString(ANOTHER_CHAIN_ASKED));
        vm.setEnv(variable, url);
        string memory reason = _forkAtRevert(ANOTHER_CHAIN_ASKED, SEPOLIA_FORK_BLOCK);
        _contains(reason, "421614", "the refusal names the chain the RPC serves");
        _contains(reason, variable, "the refusal names the variable");
        _lacks(reason, url, "the refusal never carries the URL");
        _lacks(reason, "://", "the refusal never carries a URL");
    }

    /// An RPC that cannot be reached gets ForkBase's own message: the variable, never the URL (a keyed provider
    /// carries its key in the path or the query).
    function test_ForkAt_UnreachableRpc_NamesTheVariable_NeverTheUrl() public {
        string memory pathMarker = string.concat("r2b5", "PathMarker");
        string memory queryMarker = string.concat("r2b5", "QueryMarker");
        string memory url = string.concat("http://127.0.0.1:1/v2/", pathMarker, "?q=", queryMarker);
        string memory variable = string.concat("PC_RPC_", vm.toString(UNREACHABLE_CHAIN));
        vm.setEnv(variable, url);
        string memory reason = _forkAtRevert(UNREACHABLE_CHAIN, SEPOLIA_FORK_BLOCK);
        _contains(reason, variable, "the refusal names the variable");
        _lacks(reason, url, "the refusal never carries the URL");
        _lacks(reason, pathMarker, "the refusal never carries the URL path");
        _lacks(reason, queryMarker, "the refusal never carries the URL query");
        _lacks(reason, "://", "the refusal never carries a URL");
    }

    /// An RPC of the right chain that refuses the fork (a block it does not have) gets ForkBase's own message too.
    function test_ForkAt_ForkRefusedByTheRpc_NamesTheVariable_NeverTheUrl() public {
        string memory url = _arbitrumRpc();
        string memory reason = _forkAtRevert(ARBITRUM_SEPOLIA, 999_999_999_999);
        _contains(reason, "PC_RPC_421614", "the refusal names the variable");
        _lacks(reason, url, "the refusal never carries the URL");
        _lacks(reason, "://", "the refusal never carries a URL");
    }

    /// The files the script reads: a 20-character LEI of capitals and digits for each party, a binding on the party's
    /// chain, and the tracker's party (ACCOUNT) equal to the binding's wallet.
    function test_PartyFiles_GiveA20CharacterLei_AndTheTrackersPartyIsTheBindingsWallet() public view {
        uint256[2] memory chains = [SEPOLIA, ARBITRUM_SEPOLIA];
        for (uint256 c; c < 2; ++c) {
            Party memory p = _party(chains[c]);
            bytes memory lei = bytes(p.lei);
            assertEq(lei.length, 20, string.concat(p.name, ": the LEI has 20 characters"));
            for (uint256 i; i < lei.length; ++i) {
                bool capital = lei[i] >= "A" && lei[i] <= "Z";
                bool digit = lei[i] >= "0" && lei[i] <= "9";
                assertTrue(capital || digit, string.concat(p.name, ": LEI character ", vm.toString(i)));
            }
            assertEq(p.trackerAccount, p.wallet, string.concat(p.name, ": the tracker's party is the binding's wallet"));
            assertTrue(p.otherPartyAccount != p.wallet, string.concat(p.name, ": the other party is another wallet"));
        }
    }

    /// The layout the copy reads, proved on a local AtelierCreds with known values: byte 0 of word 0 is `exists`,
    /// bytes 1 to 5 the expiry, word 1 the short data; an absent credential reads as zero.
    function test_StorageLayout_OfALocalKybRegistry_IsTheOneTheCopyReads() public {
        AtelierCreds local = new AtelierCreds();
        bytes32 ccid = keccak256("r2b5 local ccid");
        local.registerCredential(ccid, KYB, uint40(0x0102030405), hex"abcd");
        uint256 word0 = _word0(address(local), ccid);
        assertEq(_existsByte(word0), 1, "exists byte");
        assertEq(_expiry(word0), uint40(0x0102030405), "expiry bytes 1 to 5");
        assertEq(word0, 0x010203040501, "word 0 holds nothing else");
        assertEq(_shortData(_word1(address(local), ccid)), hex"abcd", "word 1: short data");
        assertEq(_word1(address(local), ccid), uint256(bytes32(hex"abcd")) | 4, "word 1: data then twice the length");
        assertEq(_word0(address(local), keccak256("none")), 0, "an absent credential reads as zero");
    }
}

/// @notice The identity entries of the two demo wallets moved to the demo LEIs, on forks of both chains at the pinned
///         blocks (plan R2b-5, runbook steps identity-source and identity-dest).
contract ReplaceIdentityForkTest is ReplaceIdentityShared {
    struct Write {
        address target;
        address caller;
        bytes data;
        bool reverted;
    }

    struct RunResult {
        bool ok;
        bool readable;
        string reason;
        Write[] writes;
    }

    /// The value this file last gave ACCOUNT: checked after every run of the script (lead's ruling W1).
    string internal accountSet;

    struct Old {
        bytes32 ccid;
        uint256 word0;
        uint256 word1;
        uint40 expiry;
        bytes data;
    }

    // ── facts before the run, one test per chain (no environment is set) ──────────────────────────────

    function test_Sepolia_Before_TheWalletIsUnderAnotherCcid_WithAValidKybCredential() public {
        selectSepolia();
        _before(_party(SEPOLIA));
    }

    function test_Arbitrum_Before_TheWalletIsUnderAnotherCcid_WithAValidKybCredential() public {
        selectArbitrum();
        _before(_party(ARBITRUM_SEPOLIA));
    }

    function test_Sepolia_StorageControl_ExistsByteIsOneForTheOldCcid_ZeroForNone() public {
        selectSepolia();
        _storageControl(_party(SEPOLIA));
    }

    function test_Arbitrum_StorageControl_ExistsByteIsOneForTheOldCcid_ZeroForNone() public {
        selectArbitrum();
        _storageControl(_party(ARBITRUM_SEPOLIA));
    }

    /// Plan section 7: AtelierIds cannot be enumerated, so invalidating the old credential would cut any other wallet
    /// under the same ccid. Every address recorded in both trackers and in the binding files is probed.
    function test_Sepolia_NoOtherRecordedAddressMapsToTheOldCcid() public {
        selectSepolia();
        _noOtherUnderTheOldCcid(_party(SEPOLIA));
    }

    function test_Arbitrum_NoOtherRecordedAddressMapsToTheOldCcid() public {
        selectArbitrum();
        _noOtherUnderTheOldCcid(_party(ARBITRUM_SEPOLIA));
    }

    // ── the script, driven the way run-step will (see the note on ReplaceIdentityShared) ────────────────

    /// On Sepolia, then on Arbitrum Sepolia: every refusal leaves no write; a first run makes exactly the three writes,
    /// in the ruled order (demo credential, old credential invalidated, identity), signed by S; a run after write 1
    /// makes exactly writes 2 and 3, a run after write 2 exactly write 3; once the identity equals ccidOf(demo) a rerun
    /// makes no call.
    function test_Run_OnBothChains_RefusesBeforeAnyWrite_ReplacesInOrder_ResumesAndRerunsWithoutACall() public {
        _scenarios(SEPOLIA);
        _scenarios(ARBITRUM_SEPOLIA);
    }

    function _scenarios(uint256 chainId) private {
        if (chainId == SEPOLIA) selectSepolia();
        else selectArbitrum();
        Party memory p = _party(chainId);
        IReplaceIdentity script = _script();
        Old memory old = _readOld(p);
        _setEnvironment(p, p.trackerAccount);

        _refusals(script, p, old);
        _resumeAfterTheFirstWrite(script, p, old);
        _resumeAfterTheSecondWrite(script, p, old);
        _firstRunThenRerun(script, p, old);
    }

    function _refusals(IReplaceIdentity script, Party memory p, Old memory old) private {
        string memory chain = _chainName(p.chainId);
        uint256 snap = vm.snapshotState();

        // ACCOUNT is another wallet: the other chain's party, from the same tracker
        _setAccount(vm.toString(p.otherPartyAccount));
        _refused(script, p, old, string.concat(chain, ": another ACCOUNT"), "ACCOUNT");
        // ACCOUNT is missing
        _setAccount("");
        _refused(script, p, old, string.concat(chain, ": ACCOUNT missing"), "ACCOUNT");
        _setAccount(vm.toString(p.trackerAccount));

        // SIGNER is not the identity registry's owner, then not the KYB registry's owner
        address stranger = address(uint160(uint256(keccak256("r2b5 another owner"))));
        vm.mockCall(p.identityRegistry, abi.encodeWithSelector(IRegistryOwner.owner.selector), abi.encode(stranger));
        _refused(script, p, old, string.concat(chain, ": SIGNER is not IDENTITY_REGISTRY.owner()"), "SIGNER");
        vm.clearMockedCalls();
        vm.mockCall(p.kybRegistry, abi.encodeWithSelector(IRegistryOwner.owner.selector), abi.encode(stranger));
        _refused(script, p, old, string.concat(chain, ": SIGNER is not KYB_REGISTRY.owner()"), "SIGNER");
        vm.clearMockedCalls();

        // another chain
        vm.chainId(1);
        _refused(script, p, old, string.concat(chain, ": run on chain 1"), "chain");
        vm.chainId(p.chainId);

        // the old credential's exists byte is 0 (word 0 cleared)
        vm.store(p.kybRegistry, _kybSlot(old.ccid), bytes32(0));
        _refused(script, p, old, string.concat(chain, ": no old credential"), "");
        vm.revertToState(snap);
        snap = vm.snapshotState();

        // the old credential's data is in long form (40 bytes, written by S through the registry)
        vm.prank(S);
        AtelierCreds(p.kybRegistry).registerCredential(old.ccid, KYB, old.expiry, new bytes(40));
        _refused(script, p, old, string.concat(chain, ": old data in long form"), "");
        vm.revertToState(snap);

        assertEq(AtelierIds(p.identityRegistry).getIdentity(p.wallet), old.ccid, string.concat(chain, ": restored"));
        assertEq(_word0(p.kybRegistry, old.ccid), old.word0, string.concat(chain, ": restored word 0"));
        assertEq(_word1(p.kybRegistry, old.ccid), old.word1, string.concat(chain, ": restored word 1"));
    }

    function _resumeAfterTheFirstWrite(IReplaceIdentity script, Party memory p, Old memory old) private {
        string memory chain = _chainName(p.chainId);
        uint256 snap = vm.snapshotState();
        bytes32 demoCcid = AtelierIds(p.identityRegistry).ccidOf(_demo(p));

        // a first broadcast stopped after write 1
        vm.prank(S);
        AtelierCreds(p.kybRegistry).registerCredential(demoCcid, KYB, old.expiry, old.data);

        RunResult memory r = _run(script, p);
        assertTrue(r.ok, string.concat(chain, ": the run after write 1 succeeds; it reverted with: ", r.reason));
        assertEq(r.writes.length, 2, string.concat(chain, ": the run after write 1 makes exactly writes 2 and 3"));
        _expectWrite(r.writes[0], p.kybRegistry, _invalidateCall(old), string.concat(chain, ": after write 1, write 2"));
        _expectWrite(r.writes[1], p.identityRegistry, _identityCall(p), string.concat(chain, ": after write 1, write 3"));
        _after(p, old, demoCcid, string.concat(chain, " (after write 1)"));
        vm.revertToState(snap);
    }

    function _resumeAfterTheSecondWrite(IReplaceIdentity script, Party memory p, Old memory old) private {
        string memory chain = _chainName(p.chainId);
        uint256 snap = vm.snapshotState();
        bytes32 demoCcid = AtelierIds(p.identityRegistry).ccidOf(_demo(p));

        // a first broadcast stopped after write 2: the old credential already reads (exists 1, expiresAt 1, "")
        vm.startPrank(S);
        AtelierCreds(p.kybRegistry).registerCredential(demoCcid, KYB, old.expiry, old.data);
        AtelierCreds(p.kybRegistry).registerCredential(old.ccid, KYB, uint40(1), bytes(""));
        vm.stopPrank();
        assertEq(AtelierIds(p.identityRegistry).getIdentity(p.wallet), old.ccid, string.concat(chain, ": still the old identity"));

        RunResult memory r = _run(script, p);
        assertTrue(r.ok, string.concat(chain, ": the run after write 2 succeeds; it reverted with: ", r.reason));
        assertEq(r.writes.length, 1, string.concat(chain, ": the run after write 2 makes exactly write 3"));
        _expectWrite(r.writes[0], p.identityRegistry, _identityCall(p), string.concat(chain, ": after write 2, write 3"));
        _after(p, old, demoCcid, string.concat(chain, " (after write 2)"));
        vm.revertToState(snap);
    }

    function _firstRunThenRerun(IReplaceIdentity script, Party memory p, Old memory old) private {
        string memory chain = _chainName(p.chainId);
        bytes32 demoCcid = AtelierIds(p.identityRegistry).ccidOf(_demo(p));
        assertTrue(
            AtelierIds(p.identityRegistry).getIdentity(p.wallet) != demoCcid,
            string.concat(chain, ": before the run, getIdentity differs from ccidOf(demo)")
        );

        RunResult memory r = _run(script, p);
        assertTrue(r.ok, string.concat(chain, ": the run succeeds; it reverted with: ", r.reason));
        assertEq(r.writes.length, 3, string.concat(chain, ": the run makes exactly three writes"));
        _expectWrite(
            r.writes[0],
            p.kybRegistry,
            abi.encodeCall(AtelierCreds.registerCredential, (demoCcid, KYB, old.expiry, old.data)),
            string.concat(chain, ": write 1, the demo credential with the old expiry and data")
        );
        _expectWrite(r.writes[1], p.kybRegistry, _invalidateCall(old), string.concat(chain, ": write 2, the old one expired"));
        _expectWrite(r.writes[2], p.identityRegistry, _identityCall(p), string.concat(chain, ": write 3, the identity"));
        _after(p, old, demoCcid, chain);

        RunResult memory again = _run(script, p);
        assertTrue(again.ok, string.concat(chain, ": the rerun succeeds; it reverted with: ", again.reason));
        assertEq(again.writes.length, 0, string.concat(chain, ": the identity equals ccidOf(demo): the rerun makes no call"));
        _after(p, old, demoCcid, string.concat(chain, " (rerun)"));
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────────────

    function _script() private returns (IReplaceIdentity) {
        bool present;
        try vm.getCode(SCRIPT_ARTIFACT) returns (bytes memory code) {
            present = code.length > 0;
        } catch {}
        assertTrue(present, "the script test-layerzero/ReplaceIdentity.s.sol (contract ReplaceIdentity) is absent");
        return IReplaceIdentity(vm.deployCode(SCRIPT_ARTIFACT));
    }

    function _setEnvironment(Party memory p, address account) private {
        vm.setEnv("SIGNER", vm.toString(S));
        _setAccount(vm.toString(account));
        vm.setEnv("IDENTITY_REGISTRY", vm.toString(p.identityRegistry));
        vm.setEnv("KYB_REGISTRY", vm.toString(p.kybRegistry));
    }

    function _setAccount(string memory value) private {
        accountSet = value;
        vm.setEnv("ACCOUNT", value);
    }

    /// Fails loudly when a variable this file set was changed during a run: another test of the same forge process
    /// wrote it (run fork tests with --threads 1, lead's ruling W1).
    function _environmentHolds(Party memory p) private view {
        string memory note = " changed during the run: another test of this forge process set it (use --threads 1)";
        assertEq(vm.envOr("SIGNER", string("")), vm.toString(S), string.concat("SIGNER", note));
        assertEq(vm.envOr("ACCOUNT", string("")), accountSet, string.concat("ACCOUNT", note));
        assertEq(vm.envOr("IDENTITY_REGISTRY", string("")), vm.toString(p.identityRegistry), string.concat("IDENTITY_REGISTRY", note));
        assertEq(vm.envOr("KYB_REGISTRY", string("")), vm.toString(p.kybRegistry), string.concat("KYB_REGISTRY", note));
    }

    function _readOld(Party memory p) private view returns (Old memory old) {
        old.ccid = AtelierIds(p.identityRegistry).getIdentity(p.wallet);
        old.word0 = _word0(p.kybRegistry, old.ccid);
        old.word1 = _word1(p.kybRegistry, old.ccid);
        old.expiry = _expiry(old.word0);
        old.data = _shortData(old.word1);
    }

    /// Runs the script once and returns whether it succeeded, its revert reason, whether that reason is readable
    /// (Error(string) or forge's CheatcodeError(string), not a panic or a bare custom error) and, in order, every call
    /// it made to a write function of the two registries, reverted ones included.
    function _run(IReplaceIdentity script, Party memory p) private returns (RunResult memory r) {
        vm.startStateDiffRecording();
        try script.run() {
            r.ok = true;
        } catch (bytes memory data) {
            bytes4 selector = data.length >= 4 ? bytes4(data) : bytes4(0);
            r.readable = data.length >= 68 && (selector == bytes4(0x08c379a0) || selector == bytes4(0xeeaa9e6f));
            r.reason = _reason(data);
        }
        VmSafe.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        _environmentHolds(p);
        uint256 n;
        for (uint256 i; i < accesses.length; ++i) {
            if (_isWrite(accesses[i], p)) ++n;
        }
        r.writes = new Write[](n);
        n = 0;
        for (uint256 i; i < accesses.length; ++i) {
            if (!_isWrite(accesses[i], p)) continue;
            r.writes[n++] = Write(accesses[i].account, accesses[i].accessor, accesses[i].data, accesses[i].reverted);
        }
    }

    function _isWrite(VmSafe.AccountAccess memory a, Party memory p) private pure returns (bool) {
        if (a.kind != VmSafe.AccountAccessKind.Call) return false;
        if (a.account != p.identityRegistry && a.account != p.kybRegistry) return false;
        if (a.data.length < 4) return false;
        bytes4 selector = bytes4(a.data);
        return selector == AtelierIds.registerIdentity.selector || selector == AtelierCreds.registerCredential.selector;
    }

    function _refused(IReplaceIdentity script, Party memory p, Old memory old, string memory what, string memory named)
        private
    {
        RunResult memory r = _run(script, p);
        assertFalse(r.ok, string.concat(what, ": the run must be refused"));
        assertEq(r.writes.length, 0, string.concat(what, ": refused before any write"));
        assertTrue(r.readable, string.concat(what, ": the revert gives a readable reason, not ", r.reason));
        if (bytes(named).length > 0) _contains(vm.toLowercase(r.reason), vm.toLowercase(named), what);
        assertEq(AtelierIds(p.identityRegistry).getIdentity(p.wallet), old.ccid, string.concat(what, ": identity unchanged"));
    }

    function _identityCall(Party memory p) private pure returns (bytes memory) {
        return abi.encodeCall(AtelierIds.registerIdentity, (p.wallet, _demo(p)));
    }

    function _invalidateCall(Old memory old) private pure returns (bytes memory) {
        return abi.encodeCall(AtelierCreds.registerCredential, (old.ccid, KYB, uint40(1), bytes("")));
    }

    function _expectWrite(Write memory w, address target, bytes memory data, string memory what) private view {
        assertEq(w.target, target, string.concat(what, ": registry"));
        assertEq(w.data, data, string.concat(what, ": call"));
        assertEq(w.caller, S, string.concat(what, ": signed by S"));
        assertFalse(w.reverted, string.concat(what, ": not reverted"));
    }

    /// The state after a run: the wallet under ccidOf(demo); the demo credential a copy of the old one, word for word,
    /// valid until the old expiry; the old one invalid.
    function _after(Party memory p, Old memory old, bytes32 demoCcid, string memory what) private {
        AtelierIds ids = AtelierIds(p.identityRegistry);
        AtelierCreds kyb = AtelierCreds(p.kybRegistry);
        assertEq(ids.getIdentity(p.wallet), demoCcid, string.concat(what, ": getIdentity equals ccidOf(demo)"));
        assertTrue(kyb.isValid(demoCcid, KYB), string.concat(what, ": the demo credential is valid"));
        assertFalse(kyb.isValid(old.ccid, KYB), string.concat(what, ": the old credential is invalid"));
        assertEq(_word0(p.kybRegistry, demoCcid), old.word0, string.concat(what, ": demo word 0 copies the old one"));
        assertEq(_word1(p.kybRegistry, demoCcid), old.word1, string.concat(what, ": demo word 1 copies the old one"));
        uint256 now_ = vm.getBlockTimestamp();
        vm.warp(uint256(old.expiry) - 1);
        assertTrue(kyb.isValid(demoCcid, KYB), string.concat(what, ": the demo credential is valid before the old expiry"));
        vm.warp(old.expiry);
        assertFalse(kyb.isValid(demoCcid, KYB), string.concat(what, ": the demo credential expires with the old one"));
        vm.warp(now_);
    }

    function _before(Party memory p) private {
        string memory chain = _chainName(p.chainId);
        AtelierIds ids = AtelierIds(p.identityRegistry);
        AtelierCreds kyb = AtelierCreds(p.kybRegistry);
        bytes32 oldCcid = ids.getIdentity(p.wallet);
        bytes32 demoCcid = ids.ccidOf(_demo(p));
        assertTrue(oldCcid != bytes32(0), string.concat(chain, ": the wallet has an identity"));
        assertTrue(oldCcid != demoCcid, string.concat(chain, ": getIdentity differs from ccidOf(demo)"));
        assertTrue(kyb.isValid(oldCcid, KYB), string.concat(chain, ": the old KYB credential is valid"));
        assertFalse(kyb.isValid(demoCcid, KYB), string.concat(chain, ": no valid KYB credential under the demo LEI yet"));
        assertEq(IRegistryOwner(p.identityRegistry).owner(), S, string.concat(chain, ": S owns the identity registry"));
        assertEq(IRegistryOwner(p.kybRegistry).owner(), S, string.concat(chain, ": S owns the KYB registry"));
        // the expiry decoded from storage is the one the registry applies
        uint40 expiry = _expiry(_word0(p.kybRegistry, oldCcid));
        assertGt(uint256(expiry), block.timestamp, string.concat(chain, ": the old expiry is in the future"));
        uint256 now_ = vm.getBlockTimestamp();
        vm.warp(uint256(expiry) - 1);
        assertTrue(kyb.isValid(oldCcid, KYB), string.concat(chain, ": valid one second before the decoded expiry"));
        vm.warp(expiry);
        assertFalse(kyb.isValid(oldCcid, KYB), string.concat(chain, ": invalid at the decoded expiry"));
        vm.warp(now_);
    }

    function _storageControl(Party memory p) private view {
        string memory chain = _chainName(p.chainId);
        bytes32 oldCcid = AtelierIds(p.identityRegistry).getIdentity(p.wallet);
        assertEq(_existsByte(_word0(p.kybRegistry, oldCcid)), 1, string.concat(chain, ": exists byte of the old ccid"));
        assertEq(_word1(p.kybRegistry, oldCcid) & 1, 0, string.concat(chain, ": the old data is in short form"));
        assertEq(_existsByte(_word0(p.kybRegistry, keccak256("none"))), 0, string.concat(chain, ": exists byte of none"));
        assertEq(_word0(p.kybRegistry, keccak256("none")), 0, string.concat(chain, ": no credential under none"));
    }

    function _noOtherUnderTheOldCcid(Party memory p) private view {
        string memory chain = _chainName(p.chainId);
        AtelierIds ids = AtelierIds(p.identityRegistry);
        bytes32 oldCcid = ids.getIdentity(p.wallet);
        address[] memory recorded = _recordedAddresses();
        assertGt(recorded.length, 50, string.concat(chain, ": the scan finds the trackers' addresses"));
        bool walletSeen;
        for (uint256 i; i < recorded.length; ++i) {
            if (recorded[i] == p.wallet) {
                walletSeen = true;
                continue;
            }
            assertTrue(
                ids.getIdentity(recorded[i]) != oldCcid,
                string.concat(chain, ": ", vm.toString(recorded[i]), " is under the old ccid too")
            );
        }
        assertTrue(walletSeen, string.concat(chain, ": the scan finds the party's own wallet (witness)"));
    }

    /// Every address written in either tracker (0x and exactly 40 hex digits, anywhere in the text, notes included)
    /// and every binding file's wallet, each once.
    function _recordedAddresses() private view returns (address[] memory out) {
        address[] memory found = new address[](1024);
        uint256 n;
        string[2] memory trackers = [PRIVATE_TRACKER, PUBLIC_TRACKER];
        for (uint256 f; f < 2; ++f) {
            string[] memory pieces = vm.split(vm.readFile(trackers[f]), "0x");
            for (uint256 i = 1; i < pieces.length; ++i) {
                (bool isAddress, address a) = _leadingAddress(bytes(pieces[i]));
                if (isAddress) n = _addOnce(found, n, a);
            }
        }
        VmSafe.DirEntry[] memory entries = vm.readDir(BINDINGS);
        for (uint256 i; i < entries.length; ++i) {
            if (entries[i].isDir || !vm.contains(entries[i].path, ".json")) continue;
            n = _addOnce(found, n, vm.parseJsonAddress(vm.readFile(entries[i].path), ".statement.address"));
        }
        out = new address[](n);
        for (uint256 i; i < n; ++i) {
            out[i] = found[i];
        }
    }

    function _addOnce(address[] memory found, uint256 n, address a) private pure returns (uint256) {
        for (uint256 i; i < n; ++i) {
            if (found[i] == a) return n;
        }
        found[n] = a;
        return n + 1;
    }

    function _leadingAddress(bytes memory b) private pure returns (bool, address) {
        if (b.length < 40) return (false, address(0));
        uint160 value;
        for (uint256 i; i < 40; ++i) {
            uint8 digit = _hexDigit(b[i]);
            if (digit == 16) return (false, address(0));
            value = value * 16 + digit;
        }
        if (b.length > 40 && _hexDigit(b[40]) != 16) return (false, address(0));
        return (true, address(value));
    }

    function _hexDigit(bytes1 c) private pure returns (uint8) {
        if (c >= "0" && c <= "9") return uint8(c) - 48;
        if (c >= "a" && c <= "f") return uint8(c) - 87;
        if (c >= "A" && c <= "F") return uint8(c) - 55;
        return 16;
    }
}
