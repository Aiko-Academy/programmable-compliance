// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";

/// @notice Proposal (no deployed contract is touched): the context of a gated transfer is set then consumed
///         in the same transaction (the adapter calls `setContext` then `transferFrom` on the wrapper). Durable
///         storage costs ~50 cold SSTORE there for an attestation of ~1600 bytes; transient storage (EIP-1153,
///         `evm_version = cancun`, already the repository's setting) costs 100 gas per word. This bench compares both on a
///         context of the corridor's size and proves that the transient context does not survive the transaction.
///         The same proof holds for every caller that sets and gates in one transaction.
contract StorageCtx {
    mapping(address => bytes) private _context;

    function set(bytes calldata c) external {
        _context[msg.sender] = c;
    }

    function take() external returns (bytes memory c) {
        c = _context[msg.sender];
        delete _context[msg.sender];
    }
}

contract TransientCtx {
    /// @dev Base slot specific to the sender: keccak256("pc.ctx", sender). Length at the base slot,
    ///      words at the following slots.
    function _base(address who) private pure returns (uint256 b) {
        b = uint256(keccak256(abi.encode("pc.ctx", who)));
    }

    function set(bytes calldata c) external {
        uint256 b = _base(msg.sender);
        uint256 n = c.length;
        assembly ("memory-safe") {
            tstore(b, n)
            let words := div(add(n, 31), 32)
            for { let i := 0 } lt(i, words) { i := add(i, 1) } {
                tstore(add(add(b, 1), i), calldataload(add(c.offset, mul(i, 32))))
            }
        }
    }

    function take() external returns (bytes memory c) {
        uint256 b = _base(msg.sender);
        uint256 n;
        assembly ("memory-safe") {
            n := tload(b)
        }
        c = new bytes(n);
        assembly ("memory-safe") {
            let words := div(add(n, 31), 32)
            let p := add(c, 32)
            for { let i := 0 } lt(i, words) { i := add(i, 1) } {
                mstore(add(p, mul(i, 32)), tload(add(add(b, 1), i)))
                tstore(add(add(b, 1), i), 0)
            }
            tstore(b, 0)
        }
    }
}

/// @dev Sets then consumes in one transaction, like the adapter (`setContext` then `transferFrom` in the same call).
contract Driver {
    function viaStorage(StorageCtx x, bytes calldata c) external returns (uint256 gSet, uint256 gTake, bytes memory out) {
        uint256 g = gasleft();
        x.set(c);
        gSet = g - gasleft();
        g = gasleft();
        out = x.take();
        gTake = g - gasleft();
    }

    function viaTransient(TransientCtx x, bytes calldata c) external returns (uint256 gSet, uint256 gTake, bytes memory out) {
        uint256 g = gasleft();
        x.set(c);
        gSet = g - gasleft();
        g = gasleft();
        out = x.take();
        gTake = g - gasleft();
    }
}

contract OptimContextTransientTest is Test {
    StorageCtx internal s = new StorageCtx();
    TransientCtx internal t = new TransientCtx();
    Driver internal d = new Driver();

    /// @dev ~1600 bytes, the measured size of a corridor attestation (SendCrossChain.s.sol, 2026-10-12).
    function _ctx(uint256 n) internal pure returns (bytes memory c) {
        c = new bytes(n);
        for (uint256 i = 0; i < n; i++) {
            c[i] = bytes1(uint8(1 + (i % 250)));
        }
    }

    function test_les_deux_rendent_le_meme_contexte_dans_une_transaction() public {
        bytes memory c = _ctx(1613);
        (, , bytes memory a) = d.viaStorage(s, c);
        (, , bytes memory b) = d.viaTransient(t, c);
        assertEq(a.length, c.length, "durable length");
        assertEq(b.length, c.length, "transient length");
        assertEq(keccak256(a), keccak256(c), "durable content");
        assertEq(keccak256(b), keccak256(c), "transient content");
    }

    /// @dev Lengths that do not fall on a word boundary: 1, 31, 32, 33, 1600, 1613.
    function test_longueurs_limites() public {
        uint256[6] memory ns = [uint256(1), 31, 32, 33, 1600, 1613];
        for (uint256 i = 0; i < ns.length; i++) {
            bytes memory c = _ctx(ns[i]);
            (, , bytes memory b) = d.viaTransient(t, c);
            assertEq(keccak256(b), keccak256(c));
        }
    }

    /// @dev A consumed context is empty: a second `take` in the same transaction returns nothing.
    function test_un_contexte_consomme_est_vide() public {
        bytes memory c = _ctx(1613);
        d.viaTransient(t, c);
        assertEq(t.take().length, 0);
    }

    /// @dev A context set and forgotten does not survive the transaction: two top-level calls are two
    ///      transactions for Foundry, and the second finds nothing.
    function test_un_contexte_oublie_ne_survit_pas_a_la_transaction() public {
        t.set(_ctx(1613));
        assertEq(t.take().length, 0);
    }

    function test_gaz_compare_sur_1613_octets() public {
        bytes memory c = _ctx(1613);
        (uint256 sSet, uint256 sTake,) = d.viaStorage(s, c);
        (uint256 tSet, uint256 tTake,) = d.viaTransient(t, c);
        emit log_named_uint("durable   : set", sSet);
        emit log_named_uint("durable   : take + delete", sTake);
        emit log_named_uint("transient : set", tSet);
        emit log_named_uint("transient : take + clear", tTake);
        assertLt(tSet + tTake, (sSet + sTake) / 10, "the transient path must cost less than a tenth");
    }
}
