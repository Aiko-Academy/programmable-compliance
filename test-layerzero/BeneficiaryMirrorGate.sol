// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";

interface IBeneficiaryGate {
    /// @dev Reverts, with the reason, if the send will not pass at arrival or if a party is on the sanctions list.
    ///      `payer`: the sender of the send; `amountLD`: the amount; `to`: the target composer; `composeMsg`: the payload;
    ///      `proofs`: `abi.encode(AttestationItem[])` of the two sanctions proofs (payer then beneficiary), empty if inactive.
    function requireValid(address payer, uint256 amountLD, address to, bytes calldata composeMsg, bytes calldata proofs)
        external
        view;
}

/// @title BeneficiaryMirrorGate
/// @notice Lot 9 (2026-10-18): all checks run before the source debit, on the model of the reference design. The compliance
///         checks (identity and due diligence of the beneficiary, sanctions) are done off-chain, before any
///         transaction, by the node of the financial institution (FI) concerned, which signs its result. On-chain, the wrapper only verifies these
///         proofs, and the sending node verifies them itself with a read call before sending, as in the reference
///         design. No identity registry is queried. A proof
///         travels from one chain to the other without a cross read: it verifies on its own, with the verifier, the active keys
///         and the clock of the chain that receives it.
///
///         This contract, on the source chain, runs this read-only pre-check for the adapter, on the arrival attestation carried by the payload: authenticity under the EIP-712 domain of the arrival chain
///              (chainId and arrival seal contract), active keys and threshold (copies pushed by the key relayer),
///              required checks present, binding to the composer and the beneficiary, freshness with a transit margin, range
///         consistent with the payload. The ZK sanctions proofs are not checked here: the Policy Wrapper concentrates all the control
///         (AtelierZkSanctionsWrapperPolicy, installed on each wrapper), and the client runs a `runFor` pre-check before sending.
///         A failure reverts the whole send: nothing moves. A beneficiary without a credential has no attestation: its
///         node refuses to sign and no transaction exists; a forgery is refused here (binding, signature).
///
///         Risk window: the lifetime of the proof plus the propagation delay of a key revocation (the key
///         relayer). A credential revoked after the signature stays covered by the proof until it expires; the arrival
///         re-verifies, and the return path catches the residual. The key relayer is a single demo address.
///         DUPLICATION: the arrival logic (range binding, validator) is copied here; a test on LayerZero's
///         in-memory test harness, kept outside this repository because it needs that harness, verifies that an approval by the pre-check implies an approval at arrival.
contract BeneficiaryMirrorGate is IBeneficiaryGate {
    struct Params {
        address relayer;
        uint256 foreignChainId; // arrival chain
        address arrivalSeal; // arrival seal contract (verifyingContract of the EIP-712 domain)
        address arrivalWrapper; // delivery wrapper at arrival (asset bound by the attestation)
        uint32 ttl; // lifetime of a proof at arrival
        uint32 skew;
        uint32 transitMargin; // margin for the message's trip: the proof must still hold at arrival
        uint16 quoteLen; // length of the quote block in the payload (0 if the price guard is inactive)
    }

    bytes32 private constant _DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant _SIG_TYPEHASH = keccak256(
        "InstitutionSignature(bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp)"
    );
    bytes32 private constant _RANGE_DOMAIN = keccak256("LegBinding/range/v1");
    uint256 private constant _HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;
    uint256 private constant HEAD_LEN = 20 + 32 + 1 + 32;

    address public immutable relayer;
    uint256 public immutable foreignChainId;
    address public immutable arrivalSeal;
    address public immutable arrivalWrapper;
    uint32 public immutable ttl;
    uint32 public immutable skew;
    uint32 public immutable transitMargin;
    uint16 public immutable quoteLen;

    mapping(bytes32 orgId => mapping(address key => bool)) public keyActive;
    mapping(bytes32 orgId => uint256) public thresholdOf; // 0 means 1
    string[] private _codes;

    event KeyMirrored(bytes32 indexed orgId, address indexed key, bool active);
    event ThresholdMirrored(bytes32 indexed orgId, uint256 threshold);

    error NotRelayer(address caller);
    error PayloadTooShort();
    error ProofMissingCheck(string checkCode);
    error ProofNotAuthentic(string checkCode);
    error ProofBelowThreshold(string checkCode);
    error ProofNotBound(string checkCode);
    error ProofStale(string checkCode);
    error ProofRangeIncoherent(uint256 signedMin, uint256 signedMax, uint256 payloadMin, uint256 payloadMax);

    constructor(Params memory p, string[] memory codes_) {
        relayer = p.relayer;
        foreignChainId = p.foreignChainId;
        arrivalSeal = p.arrivalSeal;
        arrivalWrapper = p.arrivalWrapper;
        ttl = p.ttl;
        skew = p.skew;
        transitMargin = p.transitMargin;
        quoteLen = p.quoteLen;
        for (uint256 i; i < codes_.length; ++i) _codes.push(codes_[i]);
    }

    modifier onlyRelayer() {
        if (msg.sender != relayer) revert NotRelayer(msg.sender);
        _;
    }

    // ── the arrival signing keys, pushed by the key relayer ──────────────────────────────────────────

    function mirrorKey(bytes32 orgId, address key, bool active) external onlyRelayer {
        keyActive[orgId][key] = active;
        emit KeyMirrored(orgId, key, active);
    }

    function mirrorThreshold(bytes32 orgId, uint256 n) external onlyRelayer {
        thresholdOf[orgId] = n;
        emit ThresholdMirrored(orgId, n);
    }

    // ── the pre-check ───────────────────────────────────────────────────────────────────────────────────

    function requireValid(address payer, uint256 amountLD, address to, bytes calldata composeMsg, bytes calldata proofs)
        external
        view
    {
        if (composeMsg.length < HEAD_LEN + quoteLen) revert PayloadTooShort();
        address beneficiary = address(bytes20(composeMsg[:20]));
        ComplianceTypes.AttestationItem[] memory items =
            abi.decode(composeMsg[HEAD_LEN + quoteLen:], (ComplianceTypes.AttestationItem[]));
        uint256 signedMin;
        uint256 signedMax;
        for (uint256 c; c < _codes.length; ++c) {
            (uint256 mn, uint256 mx) = _requireCheck(_codes[c], items, to, beneficiary);
            if (c == 0) (signedMin, signedMax) = (mn, mx);
        }
        uint256 payloadMin = uint256(bytes32(composeMsg[20:52]));
        uint256 payloadMax = uint256(bytes32(composeMsg[53:85]));
        if (signedMin > signedMax || payloadMin < signedMin || payloadMax > signedMax) {
            revert ProofRangeIncoherent(signedMin, signedMax, payloadMin, payloadMax);
        }
    }

    /// @dev One required check: at least `threshold` distinct and active signers, all bound to the composer and the
    ///      beneficiary, fresh with the transit margin. Returns the signed range.
    function _requireCheck(
        string memory code,
        ComplianceTypes.AttestationItem[] memory items,
        address to,
        address beneficiary
    ) private view returns (uint256 signedMin, uint256 signedMax) {
        bytes32 codeHash = keccak256(bytes(code));
        address[] memory seen = new address[](items.length);
        uint256 distinct;
        bytes32 orgId;
        for (uint256 i; i < items.length; ++i) {
            ComplianceTypes.AttestationItem memory it = items[i];
            if (it.kind != ComplianceTypes.KIND_INSTITUTION || keccak256(bytes(it.sig.checkCode)) != codeHash) continue;
            if (!_authentic(it)) revert ProofNotAuthentic(code);
            _requireBoundAndFresh(it, code, to, beneficiary);
            address key = address(uint160(uint256(it.qx)));
            bool dup;
            for (uint256 k; k < distinct; ++k) {
                if (seen[k] == key) dup = true;
            }
            if (!dup) seen[distinct++] = key;
            orgId = it.orgId;
            uint256 ref = uint256(it.sig.policyRef);
            (signedMin, signedMax) = (ref >> 128, ref & type(uint128).max);
        }
        if (distinct == 0) revert ProofMissingCheck(code);
        uint256 t = thresholdOf[orgId];
        if (distinct < (t == 0 ? 1 : t)) revert ProofBelowThreshold(code);
    }

    function _requireBoundAndFresh(
        ComplianceTypes.AttestationItem memory it,
        string memory code,
        address to,
        address beneficiary
    ) private view {
        if (!it.sig.verdict || it.sig.canonicalDataHash != keccak256(abi.encode(_RANGE_DOMAIN, it.sig.uetr, to, beneficiary, it.sig.policyRef, arrivalWrapper, code))) {
            revert ProofNotBound(code);
        }
        if (it.sig.timestamp > block.timestamp + skew) revert ProofNotBound(code);
        if (it.sig.timestamp + ttl < block.timestamp + transitMargin) revert ProofStale(code);
    }

    function _authentic(ComplianceTypes.AttestationItem memory it) private view returns (bool) {
        if (it.orgId == bytes32(0)) return false;
        address key = address(uint160(uint256(it.qx)));
        if (!keyActive[it.orgId][key]) return false;
        if (uint256(it.qy) > type(uint8).max) return false;
        uint8 v = uint8(uint256(it.qy));
        if (v != 27 && v != 28) return false;
        if (uint256(it.s) > _HALF_N) return false;
        bytes32 domain = keccak256(
            abi.encode(_DOMAIN_TYPEHASH, keccak256("InstitutionSig"), keccak256("1"), foreignChainId, arrivalSeal)
        );
        bytes32 structHash = keccak256(
            abi.encode(
                _SIG_TYPEHASH,
                it.sig.uetr,
                keccak256(bytes(it.sig.checkCode)),
                it.sig.verdict,
                it.sig.canonicalDataHash,
                it.sig.policyRef,
                it.sig.timestamp
            )
        );
        address rec = ecrecover(keccak256(abi.encodePacked(hex"1901", domain, structHash)), v, it.r, it.s);
        return rec != address(0) && rec == key;
    }
}
