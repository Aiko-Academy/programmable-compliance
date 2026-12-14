// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

/// @title TestSeal
/// @notice The session double of the institution verifier (the pack's `InstitutionSignatureVerifier`),
///         under the OpenZeppelin version of the `lz` profile. What is real: the EIP-712 digest is the
///         pack's, checked against its source, field by field (`_DOMAIN_TYPEHASH`, `_NAME_HASH`, `_VERSION_HASH`,
///         `_SIG_TYPEHASH`, `verify(orgId, Sig, r, s, qx, qy)`): the session signature covers the
///         same message as the one on Hoodi. What is doubled: the curve (P-256/OZ5 -> secp256k1, the
///         form OZ4 serves) and the key (the test's own, declared here, not an institution key; the private
///         key never leaves the test, `vm.sign`). `isKeyActive` plays the role of the ComplianceKeyRegistry
///         (orgId -> active keys, revocation, threshold). It is a demonstration seal: deployed on the two test networks of the
///         corridor (deployments/corridor-reference.json), never on a production network.
contract TestSeal {
    struct CheckResult {
        bytes16 uetr;
        string checkCode;
        bool verdict;
        bytes32 canonicalDataHash;
        bytes32 policyRef;
        uint256 timestamp;
    }

    bytes32 private constant _DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant _NAME_HASH = keccak256("InstitutionSig");
    bytes32 private constant _VERSION_HASH = keccak256("1");
    bytes32 private constant _SIG_TYPEHASH = keccak256(
        "InstitutionSignature(bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp)"
    );

    /// @dev Session key registry, hardened on 2026-10-18 (lot 4). Before: `registerKey` open to
    ///      any address, one key per organisation, neither revocation nor threshold. Now: an
    ///      owner (the deployer), several active keys per organisation (rotation by
    ///      overlap: set up the new one, revoke the old one, without touching the wrappers) and a threshold
    ///      of distinct signatures per organisation (1 by default, read by the validation policy).
    address public immutable owner;
    mapping(bytes32 orgId => mapping(address key => bool)) public isKeyActive;
    mapping(bytes32 orgId => uint256) public activeKeyCount;
    mapping(bytes32 orgId => uint256) private _threshold;

    /// @dev Upper bound of `s` for a non-malleable signature (EIP-2: s <= n/2).
    uint256 private constant _HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    event KeyRegistered(bytes32 indexed orgId, address indexed key);
    event KeyRevoked(bytes32 indexed orgId, address indexed key);
    event ThresholdSet(bytes32 indexed orgId, uint256 threshold);

    error NotOwner(address caller);
    error KeyAlreadyActive();
    error KeyNotActive();
    error BadThreshold(uint256 threshold, uint256 active);

    constructor() {
        owner = msg.sender;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _;
    }

    function registerKey(bytes32 orgId, address key) external onlyOwner {
        if (isKeyActive[orgId][key]) revert KeyAlreadyActive();
        isKeyActive[orgId][key] = true;
        ++activeKeyCount[orgId];
        emit KeyRegistered(orgId, key);
    }

    function revokeKey(bytes32 orgId, address key) external onlyOwner {
        if (!isKeyActive[orgId][key]) revert KeyNotActive();
        isKeyActive[orgId][key] = false;
        --activeKeyCount[orgId];
        // a threshold above the remaining keys would block the organisation: it is brought down to them
        if (_threshold[orgId] > activeKeyCount[orgId]) _threshold[orgId] = activeKeyCount[orgId];
        emit KeyRevoked(orgId, key);
    }

    function setThreshold(bytes32 orgId, uint256 n) external onlyOwner {
        if (n == 0 || n > activeKeyCount[orgId]) revert BadThreshold(n, activeKeyCount[orgId]);
        _threshold[orgId] = n;
        emit ThresholdSet(orgId, n);
    }

    /// @notice The number of distinct signatures required for a check of this organisation (1 by default).
    function thresholdOf(bytes32 orgId) public view returns (uint256) {
        uint256 t = _threshold[orgId];
        return t == 0 ? 1 : t;
    }

    function isActiveKey(
        bytes32 orgId,
        bytes32 qx,
        bytes32 /*qy*/
    )
        public
        view
        returns (bool)
    {
        return isKeyActive[orgId][address(uint160(uint256(qx)))];
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(_DOMAIN_TYPEHASH, _NAME_HASH, _VERSION_HASH, block.chainid, address(this)));
    }

    /// @notice The digest the node signs (exposed as in the pack: so that the workshop reads it rather than guessing it).
    function digest(CheckResult memory s) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                _SIG_TYPEHASH,
                s.uetr,
                keccak256(bytes(s.checkCode)),
                s.verdict,
                s.canonicalDataHash,
                s.policyRef,
                s.timestamp
            )
        );
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash));
    }

    /// @notice The session verification, same call shape as the pack:
    ///         `verify(orgId, CheckResult, r, s, qx, qy)`; qy carries here the `v` of the secp256k1
    ///         signature (27/28), the key being read from qx.
    function verify(bytes32 orgId, CheckResult memory s, bytes32 r, bytes32 sigS, bytes32 qx, bytes32 qy)
        external
        view
        returns (bool)
    {
        if (!isActiveKey(orgId, qx, qy)) return false;
        // non-malleable signature: s in the lower half, v = 27 or 28
        uint8 v = uint8(uint256(qy));
        if (uint256(qy) > type(uint8).max || (v != 27 && v != 28)) return false;
        if (uint256(sigS) > _HALF_N) return false;
        address recovered = ecrecover(digest(s), v, r, sigS);
        return recovered != address(0) && recovered == address(uint160(uint256(qx)));
    }
}
