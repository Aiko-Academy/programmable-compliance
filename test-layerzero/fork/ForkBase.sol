// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AtelierPolicyManager} from "../AtelierPolicies.sol";

/// @notice The base of the redeploy fork tests: Ethereum Sepolia and Arbitrum Sepolia forked at the blocks pinned
///         below, the predecessor generation read from the committed pin, and S, the previous deployer, read on chain.
///
///         Each chain's RPC comes from PC_RPC_<chainId> (or, through forkAtFrom, from a variable named by the caller),
///         required, with no default, read with vm.envExists and vm.envString. Its form is checked in plain Solidity
///         before any cheatcode sees it: "https://" to a host and an optional port, or plain "http://" to the host
///         127.0.0.1, localhost or [::1] and an optional port; no "$" anywhere (see _acceptedForm). It must serve the
///         state of the pinned block, so an archive RPC: the default public RPCs prune it. A missing or empty variable,
///         a value of another form, a rate-limited RPC, a failed read, or a state the RPC does not serve, reverts with
///         a sentence that says so. Its own messages name the variable, never its value.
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

    /// Creates a fork of `chainId` at `blockNumber` from PC_RPC_<chainId>: forkAtFrom's fork with that variable.
    function forkAt(uint256 chainId, uint256 blockNumber) internal returns (uint256 forkId) {
        return _forkFrom(chainId, blockNumber, string.concat("PC_RPC_", vm.toString(chainId)));
    }

    /// Creates a fork of `chainId` at `blockNumber` from the RPC in the environment variable `variable`, then requires
    /// the RPC to serve the code of the chain's pinned manager at that block. The fork is not selected. Public, so that
    /// a test reaches it with a variable name: no call it makes from outside carries a URL. It answers the test
    /// contract itself only, checked before the variable is read: a contract the fork holds could otherwise call it
    /// back and make the test read any variable and open any fork.
    ///
    /// The RPC must answer eth_chainId with `chainId`. An RPC that does not answer, that refuses or fails the fork, or
    /// that answers any of its calls with a rate limit (HTTP 429), gets this file's own message, never forge's: forge's
    /// text can carry the URL, and a keyed provider carries its key in the URL's path or query. Every refusal names
    /// `variable`, never its value.
    function forkAtFrom(uint256 chainId, uint256 blockNumber, string memory variable) public returns (uint256 forkId) {
        if (msg.sender != address(this)) {
            revert("forkAtFrom answers the test contract itself only: another caller is refused");
        }
        return _forkFrom(chainId, blockNumber, variable);
    }

    /// The body of forkAt and forkAtFrom (see forkAtFrom). The value of `variable` is checked by its form before any
    /// cheatcode sees it.
    function _forkFrom(uint256 chainId, uint256 blockNumber, string memory variable) private returns (uint256 forkId) {
        string memory chain = vm.toString(chainId);
        string memory url;
        if (vm.envExists(variable)) url = vm.envString(variable);
        if (bytes(url).length == 0) {
            revert(string.concat(variable, " is required: an archive RPC of chain ", chain, ", no default"));
        }
        if (!_acceptedForm(bytes(url))) {
            revert(
                string.concat(
                    variable,
                    ": refused by its form before any request: it must start with https://, or be plain http:// to the",
                    " host 127.0.0.1, localhost or [::1], in lower case, then a host of letters, digits, dots and",
                    " hyphens or a bracketed literal, an optional port up to 65535, and no \"@\", space or \"$\" (its",
                    " value is not printed)"
                )
            );
        }

        uint256 served = _servedChainId(url, variable, chain);
        if (served != chainId) {
            revert(
                string.concat(
                    variable, " serves chain ", vm.toString(served), ", not chain ", chain, ": give it an RPC of chain ", chain
                )
            );
        }

        try vm.createFork(url, blockNumber) returns (uint256 created) {
            forkId = created;
        } catch (bytes memory failure) {
            if (_rateLimited(failure)) {
                string memory what = string.concat("the fork at block ", vm.toString(blockNumber));
                revert(_rateLimitMessage(variable, what, chain));
            }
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
            if (_rateLimited(failure)) revert(_rateLimitMessage(variable, "eth_getCode", chain));
            revert(
                string.concat(
                    variable,
                    ": the RPC failed the read of eth_getCode at the pinned manager ",
                    vm.toString(manager),
                    " on chain ",
                    chain,
                    " at block ",
                    vm.toString(blockNumber),
                    " (an error or a dropped connection; its URL is not printed)"
                )
            );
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

    /// The chain id the RPC answers to eth_chainId. A rate limit, no answer, or an answer that is not a quantity,
    /// reverts with a message that names `variable` and never the URL.
    function _servedChainId(string memory url, string memory variable, string memory chain)
        private
        returns (uint256 served)
    {
        bytes memory raw;
        try vm.rpc(url, "eth_chainId", "[]") returns (bytes memory got) {
            raw = got;
        } catch (bytes memory failure) {
            if (_rateLimited(failure)) revert(_rateLimitMessage(variable, "eth_chainId", chain));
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

    /// Whether `url` has a form this file hands to a cheatcode, read in plain Solidity and case-sensitive: "https://"
    /// or "http://", then an authority that ends the value or is followed by "/", "?" or "#". The authority is a host
    /// and an optional port, parsed the same way for both schemes: the host is letters, digits, dots and hyphens, or a
    /// bracketed literal of hex digits, colons and dots; the port is ":" and 1 to 5 digits, up to 65535. For "http://"
    /// the host must be 127.0.0.1, localhost or [::1]. The host is parsed, not matched as a prefix: a user part before
    /// an at sign, a space, or a longer name ("http://localhost.example") is refused. A "$" anywhere is refused: forge
    /// replaces "${NAME}" in the value with the value of another variable before it sends the request. forge redacts
    /// the URL argument of vm.rpc and vm.createFork only when it starts with "http" or "ws" in lower case, and its
    /// "invalid rpc url" error prints the whole value.
    function _acceptedForm(bytes memory url) private pure returns (bool) {
        for (uint256 i; i < url.length; ++i) {
            if (url[i] == "$") return false;
        }
        bool https = _startsWith(url, "https://");
        if (!https && !_startsWith(url, "http://")) return false;
        uint256 start = https ? 8 : 7; // after the scheme
        uint256 end = start; // the end of the authority
        while (end < url.length && url[end] != "/" && url[end] != "?" && url[end] != "#") {
            ++end;
        }
        uint256 hostEnd = start;
        if (hostEnd < end && url[hostEnd] == "[") {
            ++hostEnd;
            while (hostEnd < end && url[hostEnd] != "]") {
                bytes1 c = url[hostEnd];
                if (!(_isHexDigit(c) || c == ":" || c == ".")) return false;
                ++hostEnd;
            }
            if (hostEnd == end || hostEnd == start + 1) return false; // never closed, or empty
            ++hostEnd; // the closing bracket belongs to the host
        } else {
            while (hostEnd < end && url[hostEnd] != ":") {
                bytes1 c = url[hostEnd];
                bool letterOrDigit = (c >= "0" && c <= "9") || (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
                if (!(letterOrDigit || c == "." || c == "-")) return false;
                ++hostEnd;
            }
            if (hostEnd == start) return false; // no host
        }
        if (
            !https && !_isHost(url, start, hostEnd, "127.0.0.1") && !_isHost(url, start, hostEnd, "localhost")
                && !_isHost(url, start, hostEnd, "[::1]")
        ) return false;
        if (hostEnd == end) return true;
        // a port: ":" and 1 to 5 digits, up to 65535, up to the end of the authority
        if (url[hostEnd] != ":" || hostEnd + 1 == end || end - hostEnd - 1 > 5) return false;
        uint256 port;
        for (uint256 i = hostEnd + 1; i < end; ++i) {
            if (url[i] < "0" || url[i] > "9") return false;
            port = port * 10 + (uint8(url[i]) - 48);
        }
        return port <= 65535;
    }

    /// Whether `c` is a digit or a letter a to f, in either case.
    function _isHexDigit(bytes1 c) private pure returns (bool) {
        return (c >= "0" && c <= "9") || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
    }

    /// Whether `url` starts with `prefix`, byte for byte.
    function _startsWith(bytes memory url, bytes memory prefix) private pure returns (bool) {
        if (prefix.length > url.length) return false;
        for (uint256 i; i < prefix.length; ++i) {
            if (url[i] != prefix[i]) return false;
        }
        return true;
    }

    /// Whether the bytes of `url` from `from` to `to` (excluded) are `host`, byte for byte.
    function _isHost(bytes memory url, uint256 from, uint256 to, bytes memory host) private pure returns (bool) {
        if (to - from != host.length) return false;
        for (uint256 i; i < host.length; ++i) {
            if (url[from + i] != host[i]) return false;
        }
        return true;
    }

    /// The refusal of an RPC that answered `call` with a rate limit: the variable, never the URL.
    function _rateLimitMessage(string memory variable, string memory call, string memory chain)
        private
        pure
        returns (string memory)
    {
        return string.concat(
            variable,
            ": the RPC answered ",
            call,
            " on chain ",
            chain,
            " with a rate limit (HTTP 429, too many requests): retry later or give it an RPC with a higher limit (its",
            " URL is not printed)"
        );
    }

    /// Whether the revert data of a failed vm.rpc or vm.createFork tells of a rate limit: forge's text for an HTTP 429
    /// ("HTTP error 429"), the status's reason phrase, or a provider's JSON-RPC error that says "rate limit". Searched
    /// in plain Solidity, case ignored, on the raw revert data: a cheatcode would print forge's text, which can carry
    /// the URL.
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
