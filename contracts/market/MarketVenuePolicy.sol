// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IPolicy} from "../interfaces/IPolicy.sol";

/**
 * @title MarketVenuePolicy
 * @notice Lets one lending market hold a Policy Wrapper's tokens, and only through its gate.
 *
 *         A market such as Morpho Blue calls `transfer` and `transferFrom` itself, and a Policy Wrapper reads the
 *         Compliance Attestation from the context of its caller: the market can never present one. This policy,
 *         placed first in the wrapper's pipeline, settles the case of that one caller:
 *           - a movement made by the market whose other side is the gate (the market pays the gate, or takes from
 *             the gate) is granted (`Allowed`): the gate has moved the party's side of it under the wrapper's full
 *             pipeline, with the party's own attestation, in the same transaction;
 *           - any other movement made by the market is refused: a liquidator, a lender or a borrower who calls the
 *             market directly moves nothing, the market's call reverts;
 *           - every other caller goes on to the rest of the pipeline (`Continue`), which decides as before.
 *
 *         Configured per wrapper (`setVenue`); a wrapper without a venue is a no-op (`Continue`).
 */
contract MarketVenuePolicy is IPolicy {
    error Unauthorized();
    error NotOwner();

    struct Venue {
        address market;
        address gate;
    }

    address public immutable policyManager;
    address public owner;
    mapping(address target => Venue) private _venue;

    event VenueSet(address indexed target, address indexed market, address indexed gate);
    event VenueCleared(address indexed target);
    event OwnerTransferred(address indexed from, address indexed to);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyPolicyManager() {
        if (msg.sender != policyManager) revert Unauthorized();
        _;
    }

    constructor(address manager, address initialOwner) {
        require(manager != address(0) && initialOwner != address(0), "market-venue: zero arg");
        policyManager = manager;
        owner = initialOwner;
    }

    function transferOwnership(address to) external onlyOwner {
        require(to != address(0), "market-venue: zero owner");
        emit OwnerTransferred(owner, to);
        owner = to;
    }

    function setVenue(address target, address market, address gate) external onlyOwner {
        require(target != address(0) && market != address(0) && gate != address(0), "market-venue: zero arg");
        _venue[target] = Venue({market: market, gate: gate});
        emit VenueSet(target, market, gate);
    }

    /// @notice The rollback lever: the wrapper's pipeline decides alone again, the market can move nothing.
    function clearVenue(address target) external onlyOwner {
        delete _venue[target];
        emit VenueCleared(target);
    }

    function venue(address target) external view returns (Venue memory) {
        return _venue[target];
    }

    function onInstall(bytes4) external view onlyPolicyManager {}
    function onUninstall(bytes4) external view onlyPolicyManager {}
    function postRun(address, address, bytes4, bytes[] calldata, bytes calldata) external {}

    function run(address caller, address subject, bytes4, bytes[] calldata parameters, bytes calldata)
        external
        view
        returns (PolicyResult)
    {
        Venue memory v = _venue[subject];
        if (v.market == address(0) || caller != v.market) return PolicyResult.Continue;
        if (parameters.length != 3) {
            revert PolicyRejected("MarketVenuePolicy: expected parameters (from,to,amount) - installed without its names");
        }
        address from = abi.decode(parameters[0], (address));
        address to = abi.decode(parameters[1], (address));
        if ((from == v.market && to == v.gate) || (from == v.gate && to == v.market)) return PolicyResult.Allowed;
        revert PolicyRejected("MarketVenuePolicy: the market settles only through its gate");
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7;
    }
}
