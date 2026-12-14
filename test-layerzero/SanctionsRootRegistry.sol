// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

/// @title SanctionsRootRegistry
/// @notice The root of the sanctions list (sorted Merkle tree, proof of non-membership by adjacency, pattern of the
///         ERC-8262 draft, cited as a draft and not as a standard). One root per list identifier.
///
///         Who publishes: the publisher, a single address set at construction (the compliance role of the
///         demo), never the issuer of a proof. What rhythm: at most once per `minInterval`, at least once
///         per `maxAge` (otherwise the policy refuses: a stale root no longer proves anything). Drift between the two
///         chains: each chain carries its own registry; `examples/corridor-fx/sanctions-roots.mjs` publishes the same root on both
///         then reads them back, and its guard fails if they differ (value, or a timestamp gap beyond `driftTolerance`).
///
///         This registry says nothing about the validity of a list: it dates and orders fingerprints. The list itself
///         (an official sanctions list) remains the business of whoever compiles it.
contract SanctionsRootRegistry {
    struct Root {
        bytes32 root;
        uint64 publishedAt;
        uint64 listVersion; // version number of the list, increasing: a rollback is refused
    }

    address public immutable publisher;
    uint32 public immutable minInterval;
    mapping(bytes32 listId => Root) private _current;

    event RootPublished(bytes32 indexed listId, bytes32 root, uint64 publishedAt, uint64 listVersion);

    error NotPublisher(address caller);
    error PublishedTooSoon(bytes32 listId, uint64 nextAllowedAt);
    error ListVersionNotIncreasing(uint64 current, uint64 offered);
    error EmptyRoot();

    constructor(address publisher_, uint32 minInterval_) {
        publisher = publisher_;
        minInterval = minInterval_;
    }

    function publish(bytes32 listId, bytes32 root, uint64 listVersion) external {
        if (msg.sender != publisher) revert NotPublisher(msg.sender);
        if (root == bytes32(0)) revert EmptyRoot();
        Root memory cur = _current[listId];
        if (cur.publishedAt != 0) {
            if (block.timestamp < uint256(cur.publishedAt) + minInterval) {
                revert PublishedTooSoon(listId, cur.publishedAt + minInterval);
            }
            if (listVersion <= cur.listVersion) revert ListVersionNotIncreasing(cur.listVersion, listVersion);
        }
        _current[listId] = Root(root, uint64(block.timestamp), listVersion);
        emit RootPublished(listId, root, uint64(block.timestamp), listVersion);
    }

    function current(bytes32 listId) external view returns (Root memory) {
        return _current[listId];
    }
}
