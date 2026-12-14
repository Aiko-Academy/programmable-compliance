// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {SanctionsRootRegistry} from "./SanctionsRootRegistry.sol";

/// @dev What the policy asks of a Groth16 verifier: `verify(bytes, uint256[]) returns (bool)`. The
///      verifier of the sanctions circuit plugs into it through `GnarkSanctionsAdapter`.
interface IZkVerifierLite {
    function verify(bytes calldata proof, uint256[] calldata publicInputs) external view returns (bool);
}

/// @dev What the policy reads in the pack's IdentityRegistry: the CCID (keccak256 of the LEI) of an account, zero if absent.
interface IIdentityLite {
    function getIdentity(address account) external view returns (bytes32);
}

/// @title AtelierZkSanctionsPolicy
/// @notice Proof of non-membership of the sanctions list, required at the source debit for both parties (payer then
///         beneficiary). Circuit: `zk/sanctions` (Groth16 BN254, Merkle tree of intervals). The setup is a
///         demonstration, the list is a demonstration list: see `zk/sanctions/ceremony.sh`.
///         This contract is not deployed until the corridor redeployment has taken place. Never read it as
///         "live zk" before the live pass.
///
///         Public inputs of each proof (four, in this order):
///           [0] current root of the list, read from the registry (never supplied by the caller);
///           [1] binding fingerprint = keccak256(subject, uetr, payer, beneficiary, amount, chainid) modulo the BN254
///               field: a proof valid for another transfer, another chain or another wrapper is refused;
///           [2] identifier type: 1 = address, 2 = LEI (through its CCID);
///           [3] identifier of the screened party, computed here from the party of the transfer (address, or CCID modulo the
///               field), never supplied by the caller. Without this input, a listed payer could prove the
///               non-membership of another identifier: it is what binds the proof to the party.
///
///         Shape in the context: the first two items with `kind = 2` of `abi.encode(AttestationItem[])`, the first for
///         the payer, the second for the beneficiary. The eight words of each proof (256 bytes, gnark's `MarshalSolidity`)
///         fill, in order: orgId, sig.canonicalDataHash, sig.policyRef, sig.timestamp, r, s, qx, qy.
///         `sig.uetr` of the first item carries the transfer identifier (nonce, consumed at postRun: a replay is refused).
contract AtelierZkSanctionsPolicy is IPolicy {
    error NotOwner();
    error Unauthorized();

    uint8 public constant KIND_ZK = 2;
    uint256 private constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    struct Config {
        bool enabled;
        bytes32 listId;
        uint32 maxRootAge;
        uint8 idType; // 1 address, 2 LEI
        IIdentityLite identity; // required for idType 2
    }

    address public owner;
    address public immutable policyManager;
    SanctionsRootRegistry public immutable roots;
    IZkVerifierLite public immutable verifier;
    mapping(address subject => Config) private _cfg;
    mapping(bytes32 nullifier => bool) public consumed;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyPolicyManager() {
        if (msg.sender != policyManager) revert Unauthorized();
        _;
    }

    constructor(address manager, address initialOwner, SanctionsRootRegistry roots_, IZkVerifierLite verifier_) {
        policyManager = manager;
        owner = initialOwner;
        roots = roots_;
        verifier = verifier_;
    }

    function setConfig(address subject, bytes32 listId, uint32 maxRootAge, uint8 idType, IIdentityLite identity)
        external
        onlyOwner
    {
        require(maxRootAge > 0, "zk-sanctions: maxRootAge 0");
        require(idType == 1 || (idType == 2 && address(identity) != address(0)), "zk-sanctions: bad idType");
        _cfg[subject] = Config(true, listId, maxRootAge, idType, identity);
    }

    function bindingOf(address subject, bytes16 uetr, address from, address to, uint256 amount)
        public
        view
        returns (uint256)
    {
        return uint256(keccak256(abi.encode(subject, uetr, from, to, amount, block.chainid))) % FIELD;
    }

    function onInstall(bytes4) external view onlyPolicyManager {}
    function onUninstall(bytes4) external view onlyPolicyManager {}

    function postRun(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external
        onlyPolicyManager
    {
        if (!_cfg[subject].enabled) return;
        ComplianceTypes.AttestationItem[2] memory it = _zkItems(context);
        consumed[_nullifier(subject, it[0].sig.uetr, abi.decode(parameters[0], (address)), abi.decode(parameters[1], (address)))] = true;
    }

    function run(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external
        view
        returns (PolicyResult)
    {
        Config memory c = _cfg[subject];
        if (!c.enabled) return PolicyResult.Continue;
        if (parameters.length < 3) revert PolicyRejected("ZkSanctionsPolicy: expected parameters (from,to,amount)");
        return _screen(subject, c, abi.decode(parameters[0], (address)), abi.decode(parameters[1], (address)), abi.decode(parameters[2], (uint256)), context);
    }

    function _screen(address subject, Config memory c, address from, address to, uint256 amount, bytes calldata context)
        private
        view
        returns (PolicyResult)
    {
        ComplianceTypes.AttestationItem[2] memory it = _zkItems(context);
        if (consumed[_nullifier(subject, it[0].sig.uetr, from, to)]) revert PolicyRejected("ZkSanctionsPolicy: proof already used");

        SanctionsRootRegistry.Root memory r = roots.current(c.listId);
        if (r.publishedAt == 0) revert PolicyRejected("ZkSanctionsPolicy: no sanctions root published");
        if (block.timestamp > uint256(r.publishedAt) + c.maxRootAge) revert PolicyRejected("ZkSanctionsPolicy: sanctions root is stale");

        uint256 binding = bindingOf(subject, it[0].sig.uetr, from, to, amount);
        _verifyParty(it[0], r.root, binding, c, from);
        _verifyParty(it[1], r.root, binding, c, to);
        return PolicyResult.Continue;
    }

    function _verifyParty(
        ComplianceTypes.AttestationItem memory it,
        bytes32 root,
        uint256 binding,
        Config memory c,
        address party
    ) private view {
        uint256[] memory pub = new uint256[](4);
        pub[0] = uint256(root) % FIELD;
        pub[1] = binding;
        pub[2] = c.idType;
        pub[3] = _idOf(c, party);
        if (!verifier.verify(_proof(it), pub)) revert PolicyRejected("ZkSanctionsPolicy: sanctions proof is not valid for this transfer");
    }

    /// @dev The party's identifier, as the list carries it: the address, or the CCID of its LEI modulo the field.
    function _idOf(Config memory c, address party) private view returns (uint256) {
        if (c.idType == 1) return uint256(uint160(party));
        bytes32 ccid = c.identity.getIdentity(party);
        if (ccid == bytes32(0)) revert PolicyRejected("ZkSanctionsPolicy: party has no identity to screen");
        return uint256(ccid) % FIELD;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7;
    }

    function _nullifier(address subject, bytes16 uetr, address from, address to) private pure returns (bytes32) {
        return keccak256(abi.encode("zk-sanctions", subject, uetr, from, to));
    }

    function _zkItems(bytes calldata context) private pure returns (ComplianceTypes.AttestationItem[2] memory out) {
        if (context.length == 0) revert PolicyRejected("ZkSanctionsPolicy: no sanctions proof supplied");
        ComplianceTypes.AttestationItem[] memory items = abi.decode(context, (ComplianceTypes.AttestationItem[]));
        uint256 found;
        for (uint256 i; i < items.length && found < 2; ++i) {
            if (items[i].kind != KIND_ZK) continue;
            out[found++] = items[i];
        }
        if (found < 2) revert PolicyRejected("ZkSanctionsPolicy: no sanctions proof supplied");
    }

    /// @dev The eight words of the proof, in the order documented at the head of the file.
    function _proof(ComplianceTypes.AttestationItem memory it) private pure returns (bytes memory) {
        return abi.encode(
            uint256(it.orgId),
            uint256(it.sig.canonicalDataHash),
            uint256(it.sig.policyRef),
            it.sig.timestamp,
            uint256(it.r),
            uint256(it.s),
            uint256(it.qx),
            uint256(it.qy)
        );
    }
}
