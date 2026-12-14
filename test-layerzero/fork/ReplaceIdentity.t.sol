// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Script} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {ForkBase} from "./ForkBase.sol";
import {AtelierIds, AtelierCreds} from "../AtelierPolicies.sol";

/// @notice The script under test, reached through its artifact so that this file compiles whatever the script holds.
interface IReplaceIdentity {
    function run() external;
}

interface IRegistryOwner {
    function owner() external view returns (address);
}

/// @notice ForkBase's code alone, with nothing of a test around it: the bytecode the envOr reading scans.
contract ForkBaseAlone is ForkBase {}

/// @notice A bare forge-std Test and a bare forge-std Script: controls of the envOr reading (neither calls envOr).
contract BareTest is Test {}

contract BareScript is Script {}

/// @notice What both test contracts below share: the party of each chain, read from the committed files, the KYB
///         credential slot of AtelierCreds, the decoding of a revert, a substring search in plain Solidity and the
///         reading of compiled code.
///
///         The script test-layerzero/ReplaceIdentity.s.sol (contract ReplaceIdentity, function run()) is expected to:
///         - choose the party by block.chainid: fi-fr-payeur on 11155111, fi-sg1-beneficiaire on 421614, and refuse
///           any other chain;
///         - read the demo LEI from vlei/sorties/parties/<party>.json `.lei` and the wallet from
///           vlei/sorties/liaisons/<party>-<chainId>.json `.statement.address`, whose `.statement.chainId` is the chain;
///         - read four environment variables, all required, no default, never through vm.envOr (an unset variable is
///           told apart from an empty one with vm.envExists): SIGNER (the previous deployer S), ACCOUNT (the
///           tracker's party address), IDENTITY_REGISTRY (the pin's IDS_SRC or IDS_DST) and KYB_REGISTRY (the pin's
///           CREDS_SRC or CREDS_DST). An unset or empty variable is refused with a reason that names it and says it
///           is required;
///         - refuse, before any write and with a readable reason: a wallet other than ACCOUNT (the reason names
///           ACCOUNT), a SIGNER that is not the owner() of both registries (the reason names SIGNER), another chain
///           (the reason says "chain"), a registry address with no code (the reason names the variable and says
///           "code"), a wallet with no identity (the reason says "no identity"), an old credential whose exists byte
///           is not 1, old data in long form, an old credential already invalidated while ccidOf(demo) holds none
///           (the reason says "invalidated"), and a credential under ccidOf(demo) that is not a word-for-word copy of
///           the old one (the reason says "not a copy");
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
///         ForkBase (test-layerzero/fork/ForkBase.sol) is expected to expose, callable from outside (public),
///         forkAtFrom(uint256 chainId, uint256 blockNumber, string variable) returns (uint256 forkId): forkAt with
///         the RPC read from the environment variable `variable` instead of PC_RPC_<chainId>, every refusal naming
///         `variable` and never its value. This file reaches it by its signature, so that it compiles before the
///         function exists, and so that no RPC URL is ever handed to a cheatcode that forge prints (vm.setEnv,
///         vm.contains print their inputs at -vvv; forge redacts the values that vm.envString, vm.envExists, vm.rpc
///         and vm.createFork see). ForkBase reads no variable through vm.envOr either.
///
///         The RPC URL rule of this file (security ledger L1): a PC_RPC_ value is read with vm.envString only, never
///         passed to a cheatcode or to an external call, searched with _has (plain Solidity) and never echoed in a
///         failure message. Witness: run this file at -vvvv with a marker in each PC_RPC_ URL's query string (the
///         keyless gateways ignore it) and count the marker in forge's whole output: 0.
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
            p.trackerAccount = vm.parseJsonAddress(tracker, ".parties.addresses.payer");
            p.otherPartyAccount = vm.parseJsonAddress(tracker, ".parties.addresses.beneficiary");
        } else if (chainId == ARBITRUM_SEPOLIA) {
            p.name = "fi-sg1-beneficiaire";
            p.identityRegistry = predecessor(ARBITRUM_SEPOLIA, "IDS_DST");
            p.kybRegistry = predecessor(ARBITRUM_SEPOLIA, "CREDS_DST");
            p.trackerAccount = vm.parseJsonAddress(tracker, ".parties.addresses.beneficiary");
            p.otherPartyAccount = vm.parseJsonAddress(tracker, ".parties.addresses.payer");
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

    /// Whether `needle` occurs in `haystack`, searched in plain Solidity: no cheatcode sees either string, so a trace
    /// never prints them.
    function _has(string memory haystack, string memory needle) internal pure returns (bool) {
        bytes memory h = bytes(haystack);
        bytes memory n = bytes(needle);
        if (n.length == 0) return true;
        if (n.length > h.length) return false;
        for (uint256 i; i + n.length <= h.length; ++i) {
            uint256 j;
            while (j < n.length && h[i + j] == n[j]) {
                ++j;
            }
            if (j == n.length) return true;
        }
        return false;
    }

    /// Fails unless `needle` is in `haystack`; the message shows both. Never call it with an RPC URL.
    function _contains(string memory haystack, string memory needle, string memory what) internal pure {
        assertTrue(_has(haystack, needle), string.concat(what, ": expected \"", needle, "\" in \"", haystack, "\""));
    }

    /// Fails if `needle` is in `haystack`; the message shows neither (the needle may be an RPC URL).
    function _lacksQuietly(string memory haystack, string memory needle, string memory what) internal pure {
        assertFalse(_has(haystack, needle), what);
    }

    /// Whether a variable is set in this process's environment, and its value ("" when unset), never through envOr.
    function _envNow(string memory name) internal view returns (bool set, string memory value) {
        set = vm.envExists(name);
        if (set) value = vm.envString(name);
    }

    /// The RPC URL in `variable`, required. The value stays in this contract: see the URL rule above.
    function _rpcUrl(string memory variable) internal view returns (string memory url) {
        bool set;
        (set, url) = _envNow(variable);
        assertTrue(set, string.concat(variable, " is required: an archive RPC of its chain"));
        assertGt(bytes(url).length, 0, string.concat(variable, " is empty: an archive RPC of its chain is required"));
    }

    /// The selectors of every vm.envOr overload of forge-std's Vm.sol.
    function _envOrSelectors() internal pure returns (bytes4[] memory sels) {
        string[14] memory signatures = [
            "envOr(string,bool)",
            "envOr(string,uint256)",
            "envOr(string,int256)",
            "envOr(string,address)",
            "envOr(string,bytes32)",
            "envOr(string,string)",
            "envOr(string,bytes)",
            "envOr(string,string,bool[])",
            "envOr(string,string,uint256[])",
            "envOr(string,string,int256[])",
            "envOr(string,string,address[])",
            "envOr(string,string,bytes32[])",
            "envOr(string,string,string[])",
            "envOr(string,string,bytes[])"
        ];
        sels = new bytes4[](signatures.length);
        for (uint256 i; i < signatures.length; ++i) {
            sels[i] = bytes4(keccak256(bytes(signatures[i])));
        }
    }

    function _one(string memory signature) internal pure returns (bytes4[] memory sels) {
        sels = new bytes4[](1);
        sels[0] = bytes4(keccak256(bytes(signature)));
    }

    /// Whether `code` holds one of `sels` as four consecutive bytes (a selector pushed for a call), and which.
    function _holdsAny(bytes memory code, bytes4[] memory sels) internal pure returns (bool, bytes4) {
        uint256 n = code.length;
        for (uint256 i; i + 4 <= n; ++i) {
            bytes4 at;
            assembly {
                at := and(mload(add(add(code, 32), i)), 0xffffffff00000000000000000000000000000000000000000000000000000000)
            }
            for (uint256 s; s < sels.length; ++s) {
                if (at == sels[s]) return (true, at);
            }
        }
        return (false, bytes4(0));
    }

    /// The script's creation code, from its artifact.
    function _scriptCode() internal view returns (bytes memory code) {
        try vm.getCode(SCRIPT_ARTIFACT) returns (bytes memory got) {
            code = got;
        } catch {}
        assertGt(code.length, 0, "the script test-layerzero/ReplaceIdentity.s.sol (contract ReplaceIdentity) is absent");
    }
}

/// @notice ForkBase's refusals (R2b-4 ledger, R2b-5 carried findings), the reading of the compiled code for envOr,
///         and the facts the script reads from files. setUp is empty: a test that needs an RPC reads it, or sets a
///         variable no other test reads.
contract ForkAtRefusalsAndPartyFilesTest is ReplaceIdentityShared {
    /// Chain ids no test forks, each with its own PC_RPC_<id> (PredecessorFacts keeps PC_RPC_999999999 unset).
    uint256 internal constant ANOTHER_CHAIN_ASKED = 999999997;
    uint256 internal constant UNREACHABLE_CHAIN = 999999998;
    uint256 internal constant EMPTY_VARIABLE_CHAIN = 999999996;
    uint256 internal constant UNSET_VARIABLE_CHAIN = 999999995;

    /// A variable name no test and no shell sets.
    string internal constant UNSET_RPC_VARIABLE = "R2B5B_RPC_NEVER_SET";

    /// The block before the one where the pinned Arbitrum manager (MANAGER_DST) first holds code: eth_getCode there
    /// answers "0x" (measured 2026-12-12 by bisection on eth_getCode through the keyless gateway: code from block
    /// 320260498, the deployment of 2026-10-18).
    uint256 internal constant ARBITRUM_BLOCK_BEFORE_THE_MANAGER = 320260497;

    string internal constant FORK_AT_FROM = "forkAtFrom(uint256,uint256,string)";

    function setUp() public override {}

    /// External, so that a revert of forkAt can be caught; it answers this test contract only, checked before
    /// PC_RPC_<chainId> is read, as ForkBase's forkAtFrom does (R2b-5d, review M7): a contract the fork holds could
    /// otherwise call it back and make the test open a fork.
    function callForkAt(uint256 chainId, uint256 blockNumber) external returns (uint256) {
        if (msg.sender != address(this)) {
            revert("callForkAt answers the test contract itself only: another caller is refused");
        }
        return forkAt(chainId, blockNumber);
    }

    function _forkAtRevert(uint256 chainId, uint256 blockNumber) private returns (string memory) {
        try this.callForkAt(chainId, blockNumber) returns (uint256) {
            revert(string.concat("forkAt(", vm.toString(chainId), ", ", vm.toString(blockNumber), ") did not revert"));
        } catch (bytes memory data) {
            return _reason(data);
        }
    }

    /// ForkBase's forkAtFrom, called by its signature: the arguments are the chain, the block and a variable name,
    /// never a URL. Before ForkBase has it, the call reverts with no data.
    function _forkAtFrom(uint256 chainId, uint256 blockNumber, string memory variable)
        private
        returns (bool ok, bytes memory data)
    {
        (ok, data) = address(this).call(abi.encodeWithSignature(FORK_AT_FROM, chainId, blockNumber, variable));
    }

    function _forkAtFromRevert(uint256 chainId, uint256 blockNumber, string memory variable)
        private
        returns (string memory)
    {
        (bool ok, bytes memory data) = _forkAtFrom(chainId, blockNumber, variable);
        assertFalse(ok, string.concat("forkAtFrom(", vm.toString(chainId), ", ", variable, ") must be refused"));
        assertGt(
            data.length,
            0,
            "ForkBase has no forkAtFrom(uint256 chainId, uint256 blockNumber, string variable) callable from outside"
        );
        return _reason(data);
    }

    // --- item 1: the RPC URL kept out of cheatcodes; forkAtFrom ---------------------------------------------

    /// An RPC that answers another eth_chainId than the chain asked is refused, and the refusal says which chain it
    /// serves. The Arbitrum Sepolia RPC (PC_RPC_421614) is given for a chain id that no test forks, through
    /// forkAtFrom: the URL is never handed to vm.setEnv.
    function test_ForkAtFrom_RefusesAnRpcOfAnotherChain_NamingTheChainItServes_NeverTheUrl() public {
        string memory url = _rpcUrl("PC_RPC_421614");
        string memory reason = _forkAtFromRevert(ANOTHER_CHAIN_ASKED, SEPOLIA_FORK_BLOCK, "PC_RPC_421614");
        _contains(reason, "PC_RPC_421614", "the refusal names the variable it read");
        _contains(vm.replace(reason, "PC_RPC_421614", ""), "421614", "the refusal names the chain the RPC serves");
        _contains(reason, vm.toString(ANOTHER_CHAIN_ASKED), "the refusal names the chain asked");
        _lacksQuietly(reason, url, "the refusal never carries the URL");
        _lacksQuietly(reason, "://", "the refusal never carries a URL");
    }

    /// forkAtFrom reads the variable it is given, not PC_RPC_<chainId>: an unset one is refused naming it, although
    /// PC_RPC_421614 is set.
    function test_ForkAtFrom_ReadsTheVariableItIsGiven_AnUnsetOneIsRefusedNamingIt() public {
        _rpcUrl("PC_RPC_421614");
        assertFalse(vm.envExists(UNSET_RPC_VARIABLE), string.concat("precondition: ", UNSET_RPC_VARIABLE, " is unset"));
        string memory reason = _forkAtFromRevert(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK, UNSET_RPC_VARIABLE);
        _contains(reason, UNSET_RPC_VARIABLE, "the refusal names the variable it was given");
        _contains(reason, "required", "the refusal says the variable is required");
    }

    /// forkAtFrom on the chain of its variable forks that chain at the block, with the pinned manager's code.
    function test_ForkAtFrom_ForksTheChainOfItsVariable_AtTheBlock() public {
        (bool ok, bytes memory data) = _forkAtFrom(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK, "PC_RPC_421614");
        assertTrue(
            ok && data.length == 32,
            string.concat("forkAtFrom(421614, the pinned block, PC_RPC_421614) forks; it reverted with: ", _reason(data))
        );
        vm.selectFork(abi.decode(data, (uint256)));
        assertEq(block.chainid, ARBITRUM_SEPOLIA, "the fork is of chain 421614");
        assertGt(predecessor(ARBITRUM_SEPOLIA, "MANAGER_DST").code.length, 0, "the pinned manager has code on the fork");
    }

    /// An RPC that cannot be reached gets ForkBase's own message: the variable, never the URL (a keyed provider
    /// carries its key in the path or the query). The URL here is a literal of this file, not a PC_RPC_ value.
    function test_ForkAt_UnreachableRpc_NamesTheVariable_NeverTheUrl() public {
        string memory pathMarker = string.concat("r2b5", "PathMarker");
        string memory queryMarker = string.concat("r2b5", "QueryMarker");
        string memory url = string.concat("http://127.0.0.1:1/v2/", pathMarker, "?q=", queryMarker);
        string memory variable = string.concat("PC_RPC_", vm.toString(UNREACHABLE_CHAIN));
        vm.setEnv(variable, url);
        string memory reason = _forkAtRevert(UNREACHABLE_CHAIN, SEPOLIA_FORK_BLOCK);
        _contains(reason, variable, "the refusal names the variable");
        _lacksQuietly(reason, url, "the refusal never carries the URL");
        _lacksQuietly(reason, pathMarker, "the refusal never carries the URL path");
        _lacksQuietly(reason, queryMarker, "the refusal never carries the URL query");
        _lacksQuietly(reason, "://", "the refusal never carries a URL");
    }

    /// An RPC of the right chain that refuses the fork (a block it does not have) gets ForkBase's own message too.
    function test_ForkAt_ForkRefusedByTheRpc_NamesTheVariable_NeverTheUrl() public {
        string memory url = _rpcUrl("PC_RPC_421614");
        string memory reason = _forkAtRevert(ARBITRUM_SEPOLIA, 999_999_999_999);
        _contains(reason, "PC_RPC_421614", "the refusal names the variable");
        _lacksQuietly(reason, url, "the refusal never carries the URL");
        _lacksQuietly(reason, "://", "the refusal never carries a URL");
    }

    // --- item 3: no envOr; an unset or empty variable is refused naming it -----------------------------------

    function test_ForkAt_EmptyVariable_IsRefusedAsRequired_NamingIt() public {
        string memory variable = string.concat("PC_RPC_", vm.toString(EMPTY_VARIABLE_CHAIN));
        vm.setEnv(variable, "");
        string memory reason = _forkAtRevert(EMPTY_VARIABLE_CHAIN, SEPOLIA_FORK_BLOCK);
        _contains(reason, variable, "the refusal names the empty variable");
        _contains(reason, "required", "the refusal says the variable is required");
    }

    function test_ForkAt_UnsetVariable_IsRefusedAsRequired_NamingIt() public {
        string memory variable = string.concat("PC_RPC_", vm.toString(UNSET_VARIABLE_CHAIN));
        assertFalse(vm.envExists(variable), string.concat("precondition: ", variable, " is unset"));
        string memory reason = _forkAtRevert(UNSET_VARIABLE_CHAIN, SEPOLIA_FORK_BLOCK);
        _contains(reason, variable, "the refusal names the unset variable");
        _contains(reason, "required", "the refusal says the variable is required");
    }

    /// The wave's rule "never envOr", read on what forge compiles: the script's creation code carries the selector
    /// of no vm.envOr overload.
    function test_NoEnvOr_InTheCompiledReplaceIdentityScript() public view {
        (bool found, bytes4 which) = _holdsAny(_scriptCode(), _envOrSelectors());
        assertFalse(
            found,
            string.concat(
                "test-layerzero/ReplaceIdentity.s.sol calls vm.envOr (selector ",
                vm.toString(abi.encodePacked(which)),
                "): read with vm.envExists and vm.envString"
            )
        );
    }

    /// The same reading on ForkBase's code alone.
    function test_NoEnvOr_InTheCompiledForkBase() public pure {
        (bool found, bytes4 which) = _holdsAny(type(ForkBaseAlone).creationCode, _envOrSelectors());
        assertFalse(
            found,
            string.concat(
                "test-layerzero/fork/ForkBase.sol calls vm.envOr (selector ",
                vm.toString(abi.encodePacked(which)),
                "): read with vm.envExists and vm.envString"
            )
        );
    }

    /// Control, passes today: the reading finds a cheatcode each code does call (vm.readFile in the script,
    /// vm.createFork in ForkBase), and no envOr in a bare forge-std Test or Script, so a finding is the code's own.
    function test_Control_TheBytecodeReading_FindsTheCheatcodesCalled_AndNoEnvOrInABareTestOrScript() public view {
        (bool readFile,) = _holdsAny(_scriptCode(), _one("readFile(string)"));
        assertTrue(readFile, "the reading finds vm.readFile in the script's code");
        (bool createFork,) = _holdsAny(type(ForkBaseAlone).creationCode, _one("createFork(string,uint256)"));
        assertTrue(createFork, "the reading finds vm.createFork in ForkBase's code");
        (bool inTest,) = _holdsAny(type(BareTest).creationCode, _envOrSelectors());
        assertFalse(inTest, "a bare forge-std Test carries no envOr selector");
        (bool inScript,) = _holdsAny(type(BareScript).creationCode, _envOrSelectors());
        assertFalse(inScript, "a bare forge-std Script carries no envOr selector");
    }

    // --- item 4: an RPC that answers is not a rate limit ------------------------------------------------------

    /// Control, passes today: an RPC that answers eth_getCode with no code at the pinned manager (a block before its
    /// deployment) is refused for the missing code, naming the variable, and never as a rate limit. (A 429 on
    /// eth_getCode, measured on 2026-12-12 with a local stub RPC, is reported as pruned state by today's ForkBase;
    /// a forge test cannot start such a stub, so the 429 case itself is not in this file.)
    function test_ForkAt_AnRpcWithNoCodeAtTheManager_IsRefusedForTheMissingCode_NotAsARateLimit() public {
        _rpcUrl("PC_RPC_421614");
        string memory reason = vm.toLowercase(_forkAtRevert(ARBITRUM_SEPOLIA, ARBITRUM_BLOCK_BEFORE_THE_MANAGER));
        _contains(reason, "pc_rpc_421614", "the refusal names the variable");
        _contains(reason, "no code", "the refusal says the manager has no code at that block");
        _lacksQuietly(reason, "rate limit", "an RPC that answered is not reported as a rate limit");
        _lacksQuietly(reason, "429", "an RPC that answered is not reported as a 429");
    }

    // --- R2b-5c item 2: the RPC value checked by its form before any cheatcode sees it ----------------------
    // forge redacts the URL argument of vm.rpc and vm.createFork only when it starts with "http" or "ws" in lower
    // case, and its "invalid rpc url" error repeats the whole value (measured on forge 1.8.5: "HTTPS://..." and a bare
    // value are each printed twice at -vvvv). ForkBase therefore takes a value only when it starts with "https://", or
    // is plain http to a loopback host: "http://127.0.0.1", "http://localhost" or "http://[::1]". Anything else is
    // refused in plain Solidity, naming the variable, before any request (security C2 of R2b-5b). Each value below is
    // a literal of this file, in a variable of its own that no other test reads. What forge prints is witnessed by
    // test-layerzero/fork/fork-base-rpc.forge.test.mjs.

    /// A value of another form is refused before any request: the refusal names the variable and the form expected
    /// (https), and is not the refusal of an RPC that did not answer, which it never asked.
    function test_ForkAtFrom_RefusesByItsForm_AValueNeitherHttpsNorLoopbackHttp_BeforeAnyRequest() public {
        string[6] memory values = [
            "HTTPS://127.0.0.1:1/", // the scheme in capitals
            "r2b5cNotAUrl", // not a URL
            " https://127.0.0.1:1/", // a leading space
            "http://0.0.0.0:1/", // plain http to a host that is not a loopback name
            "HTTP://127.0.0.1:1/", // plain http in capitals
            "ws://127.0.0.1:1/" // another scheme
        ];
        for (uint256 i; i < values.length; ++i) {
            _refusedByItsForm(string.concat("R2B5C_RPC_FORM_", vm.toString(i)), values[i]);
        }
    }

    /// The loopback rule is about the host, not the first characters of the value: a longer host name that starts
    /// with a loopback name, and a loopback name given as the user part (before the at sign, with or without a
    /// password after a colon), name another host and are refused.
    function test_ForkAtFrom_RefusesByItsForm_AnHttpValueWhoseHostOnlyStartsLikeALoopback() public {
        string[5] memory values = [
            "http://127.0.0.1@0.0.0.0:1/",
            "http://localhost@0.0.0.0:1/",
            "http://127.0.0.1:1@0.0.0.0:1/",
            "http://127.0.0.1.r2b5c.invalid:1/",
            "http://localhost.r2b5c.invalid:1/"
        ];
        for (uint256 i; i < values.length; ++i) {
            _refusedByItsForm(string.concat("R2B5C_RPC_HOST_", vm.toString(i)), values[i]);
        }
    }

    /// Accepted control, passes today: https:// and the three loopback http forms pass the form and reach the RPC.
    /// Nothing listens on port 1, so each is refused as an RPC that did not answer eth_chainId, never by its form.
    function test_ForkAtFrom_AcceptsHttpsAndTheThreeLoopbackHttpForms_TheRpcIsAsked() public {
        string[4] memory values =
            ["https://127.0.0.1:1/", "http://127.0.0.1:1", "http://localhost:1/", "http://[::1]:1/"];
        for (uint256 i; i < values.length; ++i) {
            string memory variable = string.concat("R2B5C_RPC_ACCEPTED_", vm.toString(i));
            vm.setEnv(variable, values[i]);
            string memory reason = _forkAtFromRevert(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK, variable);
            _contains(reason, variable, string.concat(values[i], ": the refusal names the variable"));
            _contains(
                reason, "eth_chainId", string.concat(values[i], ": accepted by its form, the RPC is asked eth_chainId")
            );
        }
    }

    // --- R2b-5d item 4: the https authority parsed as the http one is; a port bounded; no "@", space or "$" -----
    // Measured on forge 1.8.5 before this unit (2026-12-12): each https value below passes today's form check, which
    // takes "https://" and anything after it, and is refused only once asked, as an RPC that did not answer
    // eth_chainId; a loopback http value with a port above 65535 too. forge replaces "${NAME}" inside an http value
    // with the value of another variable before it sends the request (measured with a local stub: the path it
    // received held the other variable's value). The authority of an https value is held to the rule of the http one:
    // a host of letters, digits, dots and hyphens, or a bracketed literal; an optional port of 1 to 5 digits up to
    // 65535; no "@", no space, no "$". Each value is refused by its form before any request, naming the variable.
    // What forge prints of each is witnessed by test-layerzero/fork/fork-base-rpc.forge.test.mjs.

    /// An https value whose authority is not a host and an optional port is refused by its form, before any request.
    function test_ForkAtFrom_RefusesByItsForm_AnHttpsValueWhoseAuthorityIsNotAHostAndAPort() public {
        string[15] memory values = [
            "https://127.0.0.1:65536/", // a port above 65535
            "https://127.0.0.1:99999/", // a port above 65535
            "https://127.0.0.1:123456/", // a port of six digits
            "https://127.0.0.1:/", // a colon and no port
            "https://127.0.0.1:v2/r2b5d", // a colon typed for a slash: letters where the port goes
            "https://user:r2b5d@127.0.0.1:1/", // a user and a password before an at sign
            "https://user@", // a user, an at sign, and no host
            "https://127.0.0.1 r2b5d:1/", // a space inside the authority
            "https:///", // no host
            "https://", // nothing after the scheme
            "https://[::1/", // a bracket never closed
            "https://[::1]@0.0.0.0:1/", // a bracketed host followed by an at sign
            "https://a_b.r2b5d.invalid:1/", // an underscore in the host
            "https://127.0.0.1:1/${R2B5D_NEVER_SET}", // a "$" placeholder in the path
            "https://${R2B5D_NEVER_SET}:1/" // a "$" placeholder as the host
        ];
        for (uint256 i; i < values.length; ++i) {
            _refusedByItsForm(string.concat("R2B5D_RPC_HTTPS_", vm.toString(i)), values[i]);
        }
    }

    /// A loopback http value is held to the same port bound (1 to 5 digits, up to 65535) and to the same "$" rule.
    function test_ForkAtFrom_RefusesByItsForm_ALoopbackHttpValueWithAPortAbove65535OrADollarSign() public {
        string[4] memory values = [
            "http://127.0.0.1:65536/",
            "http://localhost:99999/",
            "http://[::1]:123456/",
            "http://127.0.0.1:1/${R2B5D_NEVER_SET}"
        ];
        for (uint256 i; i < values.length; ++i) {
            _refusedByItsForm(string.concat("R2B5D_RPC_LOOPBACK_", vm.toString(i)), values[i]);
        }
    }

    /// Review M5, passes today: a bracketed loopback host followed by an at sign, by a port and an at sign, or by a
    /// longer name, names another host and is refused by its form. A check that stops at "[::1]" would accept them.
    function test_ForkAtFrom_RefusesByItsForm_ABracketedLoopbackHostFollowedByMore() public {
        string[3] memory values =
            ["http://[::1]@0.0.0.0:1/", "http://[::1]:1@0.0.0.0:1/", "http://[::1].r2b5d.invalid:1/"];
        for (uint256 i; i < values.length; ++i) {
            _refusedByItsForm(string.concat("R2B5D_RPC_BRACKET_", vm.toString(i)), values[i]);
        }
    }

    /// Accepted control, passes today: https values with a host and a port up to 65535, a bracketed literal, a path
    /// and a query, and a loopback http value on port 65535, each pass the form and reach the RPC (nothing listens on
    /// those ports: each is refused as an RPC that did not answer eth_chainId, never by its form).
    function test_ForkAtFrom_AcceptsHttpsWithAHostAPortUpTo65535APathAndAQuery_TheRpcIsAsked() public {
        string[6] memory values = [
            "https://127.0.0.1:65535/",
            "https://[::1]:1/",
            "https://localhost:1/v2/r2b5d?k=v",
            "https://localhost:1",
            "https://127.0.0.1:1?k=v",
            "http://127.0.0.1:65535/"
        ];
        for (uint256 i; i < values.length; ++i) {
            string memory variable = string.concat("R2B5D_RPC_ACCEPTED_", vm.toString(i));
            vm.setEnv(variable, values[i]);
            string memory reason = _forkAtFromRevert(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK, variable);
            _contains(reason, variable, string.concat(values[i], ": the refusal names the variable"));
            _contains(
                reason, "eth_chainId", string.concat(values[i], ": accepted by its form, the RPC is asked eth_chainId")
            );
        }
    }

    function _refusedByItsForm(string memory variable, string memory value) private {
        vm.setEnv(variable, value);
        string memory reason = _forkAtFromRevert(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK, variable);
        string memory what = string.concat("\"", value, "\" in ", variable);
        _contains(reason, variable, string.concat(what, ": the refusal names the variable"));
        string memory lower = vm.toLowercase(reason);
        assertFalse(
            _has(lower, "did not answer") || _has(lower, "unreachable"),
            string.concat(what, ": refused by its form before any request, not as an RPC that did not answer: ", reason)
        );
        _contains(lower, "https", string.concat(what, ": the refusal says the form expected"));
    }

    // --- R2b-5c item 3: forkAtFrom answers the test contract only --------------------------------------------
    // forkAtFrom is public so that a test reaches it by its name; a contract the fork holds could then call it back
    // and make the test contract read any variable and open any fork (security Q1 of R2b-5b).

    /// A caller other than the test contract is refused, with a reason, where the test contract's own call forks.
    function test_ForkAtFrom_RefusesACallerOtherThanTheTestContract_TheTestContractItselfForks() public {
        _rpcUrl("PC_RPC_421614");
        address outsider = makeAddr("r2b5c a contract on a fork that calls forkAtFrom back");
        vm.prank(outsider);
        (bool ok, bytes memory data) = _forkAtFrom(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK, "PC_RPC_421614");
        assertFalse(ok, "forkAtFrom called by another address than the test contract is refused");
        assertGt(data.length, 0, "the refusal of another caller carries a reason");

        (ok, data) = _forkAtFrom(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK, "PC_RPC_421614");
        assertTrue(
            ok && data.length == 32,
            string.concat("accepted control: the test contract's own call forks; it reverted with: ", _reason(data))
        );
    }

    /// The caller is refused before the variable is read: another caller naming an unset variable gets the refusal of
    /// its call, not the refusal of a missing variable.
    function test_ForkAtFrom_RefusesAnotherCaller_BeforeReadingTheVariable() public {
        assertFalse(vm.envExists(UNSET_RPC_VARIABLE), string.concat("precondition: ", UNSET_RPC_VARIABLE, " is unset"));
        vm.prank(makeAddr("r2b5c a contract on a fork that calls forkAtFrom back"));
        (bool ok, bytes memory data) = _forkAtFrom(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK, UNSET_RPC_VARIABLE);
        assertFalse(ok, "forkAtFrom called by another address is refused");
        assertGt(data.length, 0, "the refusal of another caller carries a reason");
        string memory reason = _reason(data);
        assertFalse(
            _has(reason, "required"),
            string.concat("another caller is refused before the variable is read, not for the unset variable: ", reason)
        );
    }

    /// R2b-5d (review M7): this file's external callForkAt answers the test contract itself only, as forkAtFrom does:
    /// another caller is refused, with a reason, before PC_RPC_<chainId> is read; the test contract's own call still
    /// reads it (accepted control: an unset variable is refused as required).
    function test_CallForkAt_RefusesAnotherCaller_BeforeReadingTheVariable() public {
        string memory variable = string.concat("PC_RPC_", vm.toString(UNSET_VARIABLE_CHAIN));
        assertFalse(vm.envExists(variable), string.concat("precondition: ", variable, " is unset"));
        vm.prank(makeAddr("r2b5d a contract on a fork that calls callForkAt back"));
        try this.callForkAt(UNSET_VARIABLE_CHAIN, 1) returns (uint256) {
            revert("callForkAt called by another address than the test contract forked");
        } catch (bytes memory data) {
            assertGt(data.length, 0, "the refusal of another caller carries a reason");
            string memory reason = _reason(data);
            assertFalse(
                _has(vm.toLowercase(reason), "required"),
                string.concat("another caller is refused before the variable is read, not for the unset variable: ", reason)
            );
        }
        string memory own = _forkAtRevert(UNSET_VARIABLE_CHAIN, 1);
        _contains(own, variable, "accepted control: the test contract's own call reads the variable");
        _contains(vm.toLowercase(own), "required", "accepted control: the unset variable is refused as required");
    }

    // --- the files the script reads, and the storage layout the copy reads ----------------------------------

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

    /// The layout the no-identity case writes, proved on a local AtelierIds: _ccid[account] at keccak(account, 0).
    function test_StorageLayout_OfALocalIdentityRegistry_IsTheOneTheNoIdentityCaseClears() public {
        AtelierIds local = new AtelierIds();
        address account = address(uint160(uint256(keccak256("r2b5b local account"))));
        bytes20 lei = bytes20(keccak256("r2b5b local identity"));
        local.registerIdentity(account, lei);
        bytes32 slot = keccak256(abi.encode(account, uint256(0)));
        assertEq(vm.load(address(local), slot), keccak256(abi.encodePacked(lei)), "_ccid[account] at keccak(account, 0)");
        vm.store(address(local), slot, bytes32(0));
        assertEq(local.getIdentity(account), bytes32(0), "clearing the slot leaves the account with no identity");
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

    struct Old {
        bytes32 ccid;
        uint256 word0;
        uint256 word1;
        uint40 expiry;
        bytes data;
    }

    /// The values this file last gave the script's variables, checked after every run of the script (lead's ruling
    /// W1). SIGNER is always S. KYB_REGISTRY is left unset for the first run of test_Run (kybUnset).
    string internal accountSet;
    string internal identitySet;
    string internal kybSet;
    bool internal kybUnset;

    // --- facts before the run, one test per chain (no environment is set) -----------------------------------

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

    // --- the script, driven the way run-step will (see the note on ReplaceIdentityShared) -------------------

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
        if (chainId == SEPOLIA) _unsetKybRegistry(script, p, old);
        _setEnvironment(p, p.trackerAccount);

        _refusals(script, p, old);
        _stateRefusals(script, p, old);
        _resumeAfterTheFirstWrite(script, p, old);
        _resumeAfterTheSecondWrite(script, p, old);
        _firstRunThenRerun(script, p, old);
    }

    /// Item 3: KYB_REGISTRY unset (never set in this process before test_Run) is refused, naming it, as required.
    function _unsetKybRegistry(IReplaceIdentity script, Party memory p, Old memory old) private {
        assertFalse(
            vm.envExists("KYB_REGISTRY"),
            "precondition: KYB_REGISTRY is unset when test_Run starts (no test sets it before; unset it in the shell)"
        );
        kybUnset = true;
        vm.setEnv("SIGNER", vm.toString(S));
        _setAccount(vm.toString(p.trackerAccount));
        _setIdentityRegistry(vm.toString(p.identityRegistry));
        string memory reason = _refused(script, p, old, "Sepolia: KYB_REGISTRY unset", "KYB_REGISTRY");
        _contains(reason, "required", "Sepolia: KYB_REGISTRY unset: the refusal says the variable is required");
    }

    /// Refusals of the environment, the signer and the chain.
    function _refusals(IReplaceIdentity script, Party memory p, Old memory old) private {
        string memory chain = _chainName(p.chainId);
        string memory reason;

        // ACCOUNT is another wallet: the other chain's party, from the same tracker
        _setAccount(vm.toString(p.otherPartyAccount));
        _refused(script, p, old, string.concat(chain, ": another ACCOUNT"), "ACCOUNT");
        // ACCOUNT is empty
        _setAccount("");
        reason = _refused(script, p, old, string.concat(chain, ": ACCOUNT empty"), "ACCOUNT");
        _contains(reason, "required", string.concat(chain, ": ACCOUNT empty: the refusal says it is required"));
        _setAccount(vm.toString(p.trackerAccount));

        // item 3: IDENTITY_REGISTRY is empty
        _setIdentityRegistry("");
        reason = _refused(script, p, old, string.concat(chain, ": IDENTITY_REGISTRY empty"), "IDENTITY_REGISTRY");
        _contains(reason, "required", string.concat(chain, ": IDENTITY_REGISTRY empty: the refusal says it is required"));

        // item 2 (ReplaceIdentity.s.sol _registry): a registry address with no code on this chain
        address nothing = address(uint160(uint256(keccak256("r2b5b an address with no code"))));
        assertEq(nothing.code.length, 0, string.concat(chain, ": precondition: the address holds no code"));
        _setIdentityRegistry(vm.toString(nothing));
        reason = _refused(script, p, old, string.concat(chain, ": IDENTITY_REGISTRY holds no code"), "IDENTITY_REGISTRY");
        _contains(reason, "code", string.concat(chain, ": IDENTITY_REGISTRY holds no code: the refusal says so"));
        _setIdentityRegistry(vm.toString(p.identityRegistry));
        _setKybRegistry(vm.toString(nothing));
        reason = _refused(script, p, old, string.concat(chain, ": KYB_REGISTRY holds no code"), "KYB_REGISTRY");
        _contains(reason, "code", string.concat(chain, ": KYB_REGISTRY holds no code: the refusal says so"));
        _setKybRegistry(vm.toString(p.kybRegistry));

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
    }

    /// Refusals of the registries' state, each from a snapshot it reverts to.
    function _stateRefusals(IReplaceIdentity script, Party memory p, Old memory old) private {
        string memory chain = _chainName(p.chainId);
        bytes32 demoCcid = AtelierIds(p.identityRegistry).ccidOf(_demo(p));
        assertEq(_word0(p.kybRegistry, demoCcid), 0, string.concat(chain, ": precondition: ccidOf(demo) holds no KYB"));
        uint256 snap = vm.snapshotState();

        // item 2 (_readCredentials, first require): the wallet has no identity (its _ccid slot cleared)
        bytes32 idSlot = keccak256(abi.encode(p.wallet, uint256(0)));
        assertEq(vm.load(p.identityRegistry, idSlot), old.ccid, string.concat(chain, ": the wallet's _ccid slot"));
        vm.store(p.identityRegistry, idSlot, bytes32(0));
        assertEq(AtelierIds(p.identityRegistry).getIdentity(p.wallet), bytes32(0), string.concat(chain, ": cleared"));
        _refused(script, p, old, string.concat(chain, ": the wallet has no identity"), "no identity");
        vm.revertToState(snap);
        snap = vm.snapshotState();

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
        snap = vm.snapshotState();

        // item 2: the old credential already invalidated (expiresAt 1, empty data) while ccidOf(demo) holds none:
        // the copy's source is lost
        vm.prank(S);
        AtelierCreds(p.kybRegistry).registerCredential(old.ccid, KYB, uint40(1), bytes(""));
        _refused(script, p, old, string.concat(chain, ": old invalidated, no demo credential"), "invalidated");
        vm.revertToState(snap);
        snap = vm.snapshotState();

        // item 2 (the copy comparison): ccidOf(demo) holds a KYB credential with another expiry
        vm.prank(S);
        AtelierCreds(p.kybRegistry).registerCredential(demoCcid, KYB, old.expiry + 1, old.data);
        _refused(script, p, old, string.concat(chain, ": demo credential with another expiry"), "not a copy");
        vm.revertToState(snap);
        snap = vm.snapshotState();

        // item 2 (the copy comparison): ccidOf(demo) holds a KYB credential with other data
        vm.prank(S);
        AtelierCreds(p.kybRegistry).registerCredential(demoCcid, KYB, old.expiry, bytes.concat(old.data, hex"01"));
        _refused(script, p, old, string.concat(chain, ": demo credential with other data"), "not a copy");
        vm.revertToState(snap);

        assertEq(AtelierIds(p.identityRegistry).getIdentity(p.wallet), old.ccid, string.concat(chain, ": restored"));
        assertEq(_word0(p.kybRegistry, old.ccid), old.word0, string.concat(chain, ": restored word 0"));
        assertEq(_word1(p.kybRegistry, old.ccid), old.word1, string.concat(chain, ": restored word 1"));
        assertEq(_word0(p.kybRegistry, demoCcid), 0, string.concat(chain, ": restored, ccidOf(demo) holds no KYB"));
    }

    function _resumeAfterTheFirstWrite(IReplaceIdentity script, Party memory p, Old memory old) private {
        string memory chain = _chainName(p.chainId);
        uint256 snap = vm.snapshotState();
        bytes32 demoCcid = AtelierIds(p.identityRegistry).ccidOf(_demo(p));

        // a first broadcast stopped after write 1
        vm.prank(S);
        AtelierCreds(p.kybRegistry).registerCredential(demoCcid, KYB, old.expiry, old.data);

        RunResult memory r = _run(script);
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

        RunResult memory r = _run(script);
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

        RunResult memory r = _run(script);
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

        RunResult memory again = _run(script);
        assertTrue(again.ok, string.concat(chain, ": the rerun succeeds; it reverted with: ", again.reason));
        assertEq(again.writes.length, 0, string.concat(chain, ": the identity equals ccidOf(demo): the rerun makes no call"));
        _after(p, old, demoCcid, string.concat(chain, " (rerun)"));
    }

    // --- helpers -----------------------------------------------------------------------------------------------

    function _script() private returns (IReplaceIdentity) {
        _scriptCode();
        return IReplaceIdentity(vm.deployCode(SCRIPT_ARTIFACT));
    }

    function _setEnvironment(Party memory p, address account) private {
        vm.setEnv("SIGNER", vm.toString(S));
        _setAccount(vm.toString(account));
        _setIdentityRegistry(vm.toString(p.identityRegistry));
        _setKybRegistry(vm.toString(p.kybRegistry));
    }

    function _setAccount(string memory value) private {
        accountSet = value;
        vm.setEnv("ACCOUNT", value);
    }

    function _setIdentityRegistry(string memory value) private {
        identitySet = value;
        vm.setEnv("IDENTITY_REGISTRY", value);
    }

    function _setKybRegistry(string memory value) private {
        kybSet = value;
        kybUnset = false;
        vm.setEnv("KYB_REGISTRY", value);
    }

    /// Fails loudly when a variable this file set was changed during a run: another test of the same forge process
    /// wrote it (run fork tests with --threads 1, lead's ruling W1).
    function _environmentHolds() private view {
        _variableHolds("SIGNER", true, vm.toString(S));
        _variableHolds("ACCOUNT", true, accountSet);
        _variableHolds("IDENTITY_REGISTRY", true, identitySet);
        _variableHolds("KYB_REGISTRY", !kybUnset, kybSet);
    }

    function _variableHolds(string memory name, bool set, string memory value) private view {
        string memory note = " changed during the run: another test of this forge process set it (use --threads 1)";
        (bool isSet, string memory now_) = _envNow(name);
        assertEq(isSet, set, string.concat(name, note));
        if (set) assertEq(now_, value, string.concat(name, note));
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
    /// it made to registerIdentity or registerCredential, on any address, reverted ones included.
    function _run(IReplaceIdentity script) private returns (RunResult memory r) {
        vm.startStateDiffRecording();
        try script.run() {
            r.ok = true;
        } catch (bytes memory data) {
            bytes4 selector = data.length >= 4 ? bytes4(data) : bytes4(0);
            r.readable = data.length >= 68 && (selector == bytes4(0x08c379a0) || selector == bytes4(0xeeaa9e6f));
            r.reason = _reason(data);
        }
        VmSafe.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        _environmentHolds();
        uint256 n;
        for (uint256 i; i < accesses.length; ++i) {
            if (_isWrite(accesses[i])) ++n;
        }
        r.writes = new Write[](n);
        n = 0;
        for (uint256 i; i < accesses.length; ++i) {
            if (!_isWrite(accesses[i])) continue;
            r.writes[n++] = Write(accesses[i].account, accesses[i].accessor, accesses[i].data, accesses[i].reverted);
        }
    }

    function _isWrite(VmSafe.AccountAccess memory a) private pure returns (bool) {
        if (a.kind != VmSafe.AccountAccessKind.Call) return false;
        if (a.data.length < 4) return false;
        bytes4 selector = bytes4(a.data);
        return selector == AtelierIds.registerIdentity.selector || selector == AtelierCreds.registerCredential.selector;
    }

    /// Runs the script and requires a refusal before any write, with a readable reason that contains `named` (case
    /// ignored), the wallet's identity unchanged. Returns the reason in lower case.
    function _refused(IReplaceIdentity script, Party memory p, Old memory, string memory what, string memory named)
        private
        returns (string memory reason)
    {
        bytes32 identityBefore = AtelierIds(p.identityRegistry).getIdentity(p.wallet);
        RunResult memory r = _run(script);
        assertFalse(r.ok, string.concat(what, ": the run must be refused"));
        assertEq(r.writes.length, 0, string.concat(what, ": refused before any write"));
        assertTrue(r.readable, string.concat(what, ": the revert gives a readable reason, not ", r.reason));
        reason = vm.toLowercase(r.reason);
        if (bytes(named).length > 0) _contains(reason, vm.toLowercase(named), what);
        assertEq(
            AtelierIds(p.identityRegistry).getIdentity(p.wallet), identityBefore, string.concat(what, ": identity unchanged")
        );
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
            if (entries[i].isDir || !_has(entries[i].path, ".json")) continue;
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
