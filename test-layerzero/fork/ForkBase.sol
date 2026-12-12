// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AtelierPolicyManager} from "../AtelierPolicies.sol";

/// @notice The base of the redeploy fork tests: Ethereum Sepolia and Arbitrum Sepolia forked at the blocks pinned
///         below, the predecessor generation read from the committed pin, and S, the previous deployer, read on chain.
///
///         Each chain's RPC comes from PC_RPC_<chainId> (or, through forkAtFrom, from a variable named by the caller),
///         required, with no default, read with vm.envExists and vm.envString, never vm.envOr. It must serve the state
///         of the pinned block, so an archive RPC: the default public RPCs prune it. A missing or empty variable, a
///         rate-limited RPC, or a state the RPC does not serve, reverts with a sentence that says so. Its own messages
///         name the variable, never its value.
///
///         On an Arbitrum fork forge reports the L1 block as block.number: nothing here relies on block.number.
abstract contract ForkBase is Test {
    uint256 internal constant SEPOLIA = 11155111;
    uint256 internal constant ARBITRUM_SEPOLIA = 421614;

    /// The heads of both chains read on 2026-12-12 at 07:40 UTC, after the pin's pinned_at.
    uint256 internal constant SEPOLIA_FORK_BLOCK = 12320970;
    uint256 internal constant ARBITRUM_SEPOLIA_FORK_BLOCK = 337075136;

    /// The predecessor generation, written by examples/corridor-fx/update-tracker-set.mjs and committed.
    string internal constant PIN_FILE = "test-layerzero/deployments-leg/redeploy-neutral-tag.json";

    /// The previous deployer, owner of the reused contracts: the source manager's owner() on the Sepolia fork.
    address internal S;

    uint256 internal sepoliaFork;
    uint256 internal arbitrumFork;

    function setUp() public virtual {
        sepoliaFork = forkAt(SEPOLIA, SEPOLIA_FORK_BLOCK);
        arbitrumFork = forkAt(ARBITRUM_SEPOLIA, ARBITRUM_SEPOLIA_FORK_BLOCK);
        selectSepolia();
        S = AtelierPolicyManager(predecessor(SEPOLIA, "MANAGER_SRC")).owner();
    }

    /// Creates a fork of `chainId` at `blockNumber` from PC_RPC_<chainId>: forkAtFrom with that variable.
    function forkAt(uint256 chainId, uint256 blockNumber) internal returns (uint256 forkId) {
        return forkAtFrom(chainId, blockNumber, string.concat("PC_RPC_", vm.toString(chainId)));
    }

    /// Creates a fork of `chainId` at `blockNumber` from the RPC in the environment variable `variable`, then requires
    /// the RPC to serve the code of the chain's pinned manager at that block. The fork is not selected. Public, so that
    /// a test reaches it with a variable name: no call it makes from outside carries a URL.
    ///
    /// The RPC must answer eth_chainId with `chainId`. An RPC that does not answer, that refuses or fails the fork, or
    /// that answers eth_getCode with a rate limit (HTTP 429), gets this file's own message, never forge's: forge's text
    /// can carry the URL, and a keyed provider carries its key in the URL's path or query. Every refusal names
    /// `variable`, never its value.
    function forkAtFrom(uint256 chainId, uint256 blockNumber, string memory variable) public returns (uint256 forkId) {
        string memory chain = vm.toString(chainId);
        string memory url;
        if (vm.envExists(variable)) url = vm.envString(variable);
        if (bytes(url).length == 0) {
            revert(string.concat(variable, " is required: an archive RPC of chain ", chain, ", no default"));
        }

        uint256 served = _servedChainId(url, variable);
        if (served != chainId) {
            revert(
                string.concat(
                    variable, " serves chain ", vm.toString(served), ", not chain ", chain, ": give it an RPC of chain ", chain
                )
            );
        }

        try vm.createFork(url, blockNumber) returns (uint256 created) {
            forkId = created;
        } catch {
            revert(
                string.concat(
                    variable,
                    ": the RPC refused or failed the fork of chain ",
                    chain,
                    " at block ",
                    vm.toString(blockNumber),
                    " (it must be an archive RPC that serves that block; its URL is not printed)"
                )
            );
        }

        address manager = predecessor(chainId, _managerName(chainId, variable));
        string memory params = string.concat('["', vm.toString(manager), '","', _hexQuantity(blockNumber), '"]');
        bytes memory code;
        try vm.rpc(url, "eth_getCode", params) returns (bytes memory got) {
            code = got;
        } catch (bytes memory failure) {
            if (_rateLimited(failure)) {
                revert(
                    string.concat(
                        variable,
                        ": the RPC answered eth_getCode on chain ",
                        chain,
                        " with a rate limit (HTTP 429, too many requests): retry later or give it an RPC with a higher",
                        " limit (its URL is not printed)"
                    )
                );
            }
        }
        if (code.length == 0) {
            revert(
                string.concat(
                    "chain ",
                    chain,
                    ": pruned state, no code at the pinned manager ",
                    vm.toString(manager),
                    " at block ",
                    vm.toString(blockNumber),
                    " (",
                    variable,
                    " must serve that block's state, and the block must follow the deployment)"
                )
            );
        }
    }

    function selectSepolia() internal {
        vm.selectFork(sepoliaFork);
    }

    function selectArbitrum() internal {
        vm.selectFork(arbitrumFork);
    }

    /// The address under .predecessor.<chainId>.<name> of the pin file. An unknown name reverts.
    function predecessor(uint256 chainId, string memory name) internal view returns (address) {
        string memory key = string.concat(".predecessor.", vm.toString(chainId), ".", name);
        string memory pin = vm.readFile(PIN_FILE);
        if (!vm.keyExistsJson(pin, key)) revert(string.concat(PIN_FILE, " has no ", key));
        return vm.parseJsonAddress(pin, key);
    }

    /// Fails, with a message that contains `what`, unless both lists hold the same addresses in the same order.
    function assertSameList(address[] memory actual, address[] memory expected, string memory what) internal pure {
        assertEq(actual, expected, what);
    }

    /// Fails, with a message that contains `what`, unless both encoded configurations are the same bytes.
    function assertSameConfig(bytes memory actual, bytes memory expected, string memory what) internal pure {
        assertEq(actual, expected, what);
    }

    /// The chain id the RPC answers to eth_chainId. No answer, or an answer that is not a quantity, reverts with a
    /// message that names `variable` and never the URL.
    function _servedChainId(string memory url, string memory variable) private returns (uint256 served) {
        bytes memory raw;
        try vm.rpc(url, "eth_chainId", "[]") returns (bytes memory got) {
            raw = got;
        } catch {
            revert(
                string.concat(
                    variable, ": the RPC did not answer eth_chainId (unreachable or refused; its URL is not printed)"
                )
            );
        }
        if (raw.length == 0 || raw.length > 32) {
            revert(string.concat(variable, ": the RPC's eth_chainId answer is not a chain id"));
        }
        for (uint256 i; i < raw.length; ++i) {
            served = (served << 8) | uint8(raw[i]);
        }
    }

    function _managerName(uint256 chainId, string memory variable) private pure returns (string memory) {
        if (chainId == SEPOLIA) return "MANAGER_SRC";
        if (chainId == ARBITRUM_SEPOLIA) return "MANAGER_DST";
        revert(string.concat(variable, ": no pinned manager for chain ", vm.toString(chainId)));
    }

    /// Whether the revert data of a failed vm.rpc tells of a rate limit: forge's text for an HTTP 429 ("HTTP error
    /// 429"), the status's reason phrase, or a provider's JSON-RPC error that says "rate limit". Searched in plain
    /// Solidity, case ignored, on the raw revert data: a cheatcode would print forge's text, which can carry the URL.
    function _rateLimited(bytes memory failure) private pure returns (bool) {
        return _lowerHas(failure, "http error 429") || _lowerHas(failure, "too many requests")
            || _lowerHas(failure, "rate limit");
    }

    /// Whether `needle`, in lower case, occurs in `haystack` with its capitals read as lower case.
    function _lowerHas(bytes memory haystack, bytes memory needle) private pure returns (bool) {
        if (needle.length > haystack.length) return false;
        for (uint256 i; i + needle.length <= haystack.length; ++i) {
            uint256 j;
            while (j < needle.length) {
                bytes1 c = haystack[i + j];
                if (c >= "A" && c <= "Z") c = bytes1(uint8(c) + 32);
                if (c != needle[j]) break;
                ++j;
            }
            if (j == needle.length) return true;
        }
        return false;
    }

    /// A JSON-RPC quantity: 0x and the hex digits, without leading zeros.
    function _hexQuantity(uint256 value) private pure returns (string memory) {
        if (value == 0) return "0x0";
        uint256 digits;
        for (uint256 v = value; v != 0; v >>= 4) {
            ++digits;
        }
        bytes memory out = new bytes(digits + 2);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i = digits + 1; i > 1; --i) {
            out[i] = bytes16("0123456789abcdef")[value & 15];
            value >>= 4;
        }
        return string(out);
    }
}
