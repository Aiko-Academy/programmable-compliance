// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";

/// @title VleiAttestationPolicy
/// @notice The vLEI identity policy of the TOOLKIT, installed on an asset's Policy Wrapper. It does not verify a vLEI on
///         chain: an EVM chain cannot natively verify KERI or ACDC (Ed25519, Blake3, CESR, key event
///         logs). An off-chain VERIFIER checks the holder's presentation (signatures, credential chain up to a
///         pinned root, revocation status in the TEL registry, binding of the wallet to the holder, mandate if any), then
///         signs an EIP-712 `VleiAttestation` bound to THIS transfer. The policy verifies, BEFORE the value moves:
///           - the signature of a registered verifier;
///           - the binding to the transfer: same uetr as the leg's attestation, same asset (the wrapper), same chain, and the
///             wallet of the checked party (`from` at the source, `to` at the arrival);
///           - the root of trust pinned for this wrapper and the accepted role (OOR, ECR, agent under mandate);
///           - the freshness set by the relying party (`maxAge`), and the mandate's cap if there is one;
///           - the reliance terms (document fingerprint, allocation scheme, dispute reference): pinned by the relying
///             party in the configuration, repeated in the signed proof, refused if they differ;
///           - single use (nullifier consumed in `postRun`).
///         Then it leaves on chain what was relied upon and what held at the time of authorisation: the event
///         `VleiReliedUpon` (LEI, role, digests of the credential, the holder, the root and the mandate, verification time,
///         verifier). The digests are keccak256 of the CESR identifiers: the chain carries no personal data.
///
///         Context shape: `abi.encode(AttestationItem[] items, VleiProof proof)`. The proof is a STATIC tuple placed after
///         the array: the first word remains the array offset, so the policies already installed, which decode
///         `abi.encode(AttestationItem[])`, read the same array without seeing the proof (proved by VleiAttestationPolicy.t.sol).
///
///         Pre-check before the transaction: `runFor` returns the same verdict as `run`, for an eth_call by the client before sending.
///         Status: DEMONSTRATION. The pinned root is a TEST root, not the production vLEI root; the LEIs are fictitious.
contract VleiAttestationPolicy is IPolicy {
    error NotOwner();
    error Unauthorized();

    uint8 public constant ROLE_OOR = 1;
    uint8 public constant ROLE_ECR = 2;
    uint8 public constant ROLE_AGENT = 3;
    uint8 public constant SIDE_FROM = 0;
    uint8 public constant SIDE_TO = 1;
    /// @dev Offset of the item array when the proof follows: 1 head word + 19 static words of `VleiProof`.
    uint256 private constant ITEMS_OFFSET_WITH_PROOF = 32 + 19 * 32;
    uint256 private constant FUTURE_SKEW = 300;

    /// @notice What the verifier attests, field by field, for one transfer.
    struct VleiAttestation {
        bytes16 uetr; // the transfer identifier, the same as that of the leg's items
        address wallet; // the wallet bound to the holder, the checked party of the transfer
        bytes20 lei; // the LEI carried by the credential (ASCII)
        uint8 role; // 1 OOR, 2 ECR, 3 agent under mandate
        bytes32 credentialSaid; // keccak256 of the CESR SAID of the role credential
        bytes32 holderAid; // keccak256 of the holder's KERI AID
        bytes32 rootAid; // keccak256 of the AID of the root where the verified chain ends
        bytes32 mandateSaid; // keccak256 of the mandate's SAID, zero without a mandate
        uint256 maxAmount; // mandate cap in wrapper units, zero without a mandate
        address asset; // the wrapper for which the attestation holds
        uint256 chainId; // the chain where it is relied upon
        uint64 verifiedAt; // the time at which the verifier checked signatures and TEL status
        bytes32 termsHash; // keccak256 of the reliance terms document, set by the relying party
        uint8 allocation; // loss allocation scheme: 1 relying party, 2 verifier, 3 issuing chain, 4 shared
        bytes32 disputeRef; // keccak256 of the dispute reference (channel, responsible party, time limit)
        bytes32 sourceRef; // keccak256 of the source the verifier consulted (TEL registry): signed, not checked
    }

    /// @notice The terms relied upon, grouped for the event (a tuple: 15 flat arguments overflow the compiler's stack).
    struct RelianceTerms {
        bytes32 termsHash;
        uint8 allocation;
        bytes32 disputeRef;
        bytes32 sourceRef;
    }

    struct VleiProof {
        VleiAttestation att;
        bytes32 r;
        bytes32 s;
        uint8 v;
    }

    struct Config {
        bool enabled;
        uint8 side; // SIDE_FROM or SIDE_TO
        uint32 maxAge; // seconds: freshness required by the relying party
        uint8 roleMask; // bit (1 << role) for each accepted role
        bytes32 rootAid; // keccak256 of the pinned root's AID
        bytes32 termsHash; // reliance terms pinned by the relying party
        uint8 allocation; // pinned allocation scheme (1 to 4)
        bytes32 disputeRef; // pinned dispute reference
    }

    event VleiReliedUpon(
        address indexed subject,
        bytes16 indexed uetr,
        address indexed wallet,
        bytes20 lei,
        uint8 role,
        bytes32 credentialSaid,
        bytes32 holderAid,
        bytes32 rootAid,
        bytes32 mandateSaid,
        uint64 verifiedAt,
        RelianceTerms terms,
        address verifier
    );
    event VerifierSet(address indexed verifier, bool active);
    event ConfigSet(address indexed subject, Config config);

    bytes32 private constant _DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant _NAME_HASH = keccak256("VleiAttestationPolicy");
    bytes32 private constant _VERSION_HASH = keccak256("2");
    bytes32 public constant VLEI_ATTESTATION_TYPEHASH = keccak256(
        "VleiAttestation(bytes16 uetr,address wallet,bytes20 lei,uint8 role,bytes32 credentialSaid,bytes32 holderAid,bytes32 rootAid,bytes32 mandateSaid,uint256 maxAmount,address asset,uint256 chainId,uint64 verifiedAt,bytes32 termsHash,uint8 allocation,bytes32 disputeRef,bytes32 sourceRef)"
    );
    uint256 private constant _HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    address public owner;
    address public immutable policyManager;
    mapping(address subject => Config) private _cfg;
    mapping(address verifier => bool) public isVerifier;
    mapping(address subject => mapping(address account => bool)) public isConduit;
    mapping(bytes32 nullifier => bool) public consumed;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyPolicyManager() {
        if (msg.sender != policyManager) revert Unauthorized();
        _;
    }

    constructor(address manager, address initialOwner) {
        policyManager = manager;
        owner = initialOwner;
    }

    // ── administration ─────────────────────────────────────────────────────────────────────────────

    function setConfig(
        address subject,
        uint8 side,
        uint32 maxAge,
        uint8 roleMask,
        bytes32 rootAid,
        bytes32 termsHash,
        uint8 allocation,
        bytes32 disputeRef
    ) external onlyOwner {
        require(side <= SIDE_TO, "vlei: bad side");
        require(
            maxAge > 0 && roleMask != 0 && rootAid != bytes32(0) && termsHash != bytes32(0) && disputeRef != bytes32(0),
            "vlei: bad config"
        );
        require(allocation >= 1 && allocation <= 4, "vlei: unknown allocation scheme");
        Config memory c = Config(true, side, maxAge, roleMask, rootAid, termsHash, allocation, disputeRef);
        _cfg[subject] = c;
        emit ConfigSet(subject, c);
    }

    function disable(address subject) external onlyOwner {
        _cfg[subject].enabled = false;
        emit ConfigSet(subject, _cfg[subject]);
    }

    function setVerifier(address verifier, bool active) external onlyOwner {
        isVerifier[verifier] = active;
        emit VerifierSet(verifier, active);
    }

    /// @notice Declares an infrastructure address of the rail (return receiver, composer): not a party, not checked.
    function setConduit(address subject, address account, bool conduit) external onlyOwner {
        isConduit[subject][account] = conduit;
    }

    function transferOwnership(address next) external onlyOwner {
        require(next != address(0), "vlei: zero owner");
        owner = next;
    }

    function configOf(address subject) external view returns (Config memory) {
        return _cfg[subject];
    }

    // ── EIP-712 ────────────────────────────────────────────────────────────────────────────────────

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(_DOMAIN_TYPEHASH, _NAME_HASH, _VERSION_HASH, block.chainid, address(this)));
    }

    /// @notice The digest the verifier signs, exposed so that the attester READS it instead of recomputing it.
    function digest(VleiAttestation memory a) public view returns (bytes32) {
        // Two concatenated halves: all fields are static words, the bytes are those of a single `abi.encode`
        // (17 arguments overflow the compiler's stack outside via_ir).
        bytes memory head = abi.encode(
            VLEI_ATTESTATION_TYPEHASH,
            a.uetr,
            a.wallet,
            a.lei,
            a.role,
            a.credentialSaid,
            a.holderAid,
            a.rootAid,
            a.mandateSaid
        );
        bytes memory tail = abi.encode(a.maxAmount, a.asset, a.chainId, a.verifiedAt, a.termsHash, a.allocation, a.disputeRef, a.sourceRef);
        bytes32 structHash = keccak256(abi.encodePacked(head, tail));
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash));
    }

    /// @notice The verifier that signed, zero if the signature is malformed or malleable.
    function signerOf(VleiProof memory p) public view returns (address) {
        if (p.v != 27 && p.v != 28) return address(0);
        if (uint256(p.s) > _HALF_N) return address(0);
        return ecrecover(digest(p.att), p.v, p.r, p.s);
    }

    // ── IPolicy ────────────────────────────────────────────────────────────────────────────────────

    function onInstall(bytes4) external view onlyPolicyManager {}
    function onUninstall(bytes4) external view onlyPolicyManager {}

    function run(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external
        view
        returns (PolicyResult)
    {
        if (!_cfg[subject].enabled) return PolicyResult.Continue;
        if (parameters.length < 3) revert PolicyRejected("VleiAttestationPolicy: expected parameters (from,to,amount)");
        _check(
            subject,
            abi.decode(parameters[0], (address)),
            abi.decode(parameters[1], (address)),
            abi.decode(parameters[2], (uint256)),
            context
        );
        return PolicyResult.Continue;
    }

    function postRun(address, address subject, bytes4, bytes[] calldata parameters, bytes calldata context)
        external
        onlyPolicyManager
    {
        Config memory c = _cfg[subject];
        if (!c.enabled) return;
        address party = abi.decode(parameters[c.side], (address));
        if (isConduit[subject][party]) return;
        (, VleiProof memory p) = abi.decode(context, (ComplianceTypes.AttestationItem[], VleiProof));
        consumed[_nullifier(subject, p.att.uetr, party)] = true;
        VleiAttestation memory a = p.att;
        emit VleiReliedUpon(
            subject,
            a.uetr,
            party,
            a.lei,
            a.role,
            a.credentialSaid,
            a.holderAid,
            a.rootAid,
            a.mandateSaid,
            a.verifiedAt,
            RelianceTerms(a.termsHash, a.allocation, a.disputeRef, a.sourceRef),
            signerOf(p)
        );
    }

    /// @notice The same verdict as `run`, without the manager: the client's pre-check before sending.
    function runFor(address subject, address from, address to, uint256 amount, bytes calldata context)
        external
        view
        returns (PolicyResult)
    {
        if (!_cfg[subject].enabled) return PolicyResult.Continue;
        _check(subject, from, to, amount, context);
        return PolicyResult.Continue;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7;
    }

    // ── internal ───────────────────────────────────────────────────────────────────────────────────

    function _check(address subject, address from, address to, uint256 amount, bytes calldata context) private view {
        Config memory c = _cfg[subject];
        address party = c.side == SIDE_FROM ? from : to;
        if (isConduit[subject][party]) return;
        if (context.length < ITEMS_OFFSET_WITH_PROOF || uint256(bytes32(context[0:32])) != ITEMS_OFFSET_WITH_PROOF) {
            revert PolicyRejected("VleiAttestationPolicy: no vLEI attestation supplied");
        }
        (ComplianceTypes.AttestationItem[] memory items, VleiProof memory p) =
            abi.decode(context, (ComplianceTypes.AttestationItem[], VleiProof));
        VleiAttestation memory a = p.att;

        if (!isVerifier[signerOf(p)]) revert PolicyRejected("VleiAttestationPolicy: not signed by a registered vLEI verifier");
        if (items.length == 0 || items[0].sig.uetr != a.uetr) {
            revert PolicyRejected("VleiAttestationPolicy: attestation is for another transfer");
        }
        if (a.asset != subject || a.chainId != block.chainid) {
            revert PolicyRejected("VleiAttestationPolicy: attestation is for another asset or chain");
        }
        if (a.wallet != party) revert PolicyRejected("VleiAttestationPolicy: attestation is for another wallet");
        if (a.rootAid != c.rootAid) revert PolicyRejected("VleiAttestationPolicy: credential does not chain to the pinned root");
        if (a.termsHash != c.termsHash || a.allocation != c.allocation || a.disputeRef != c.disputeRef) {
            revert PolicyRejected("VleiAttestationPolicy: attestation carries other reliance terms than the pinned ones");
        }
        if (a.role == 0 || a.role > ROLE_AGENT || (c.roleMask & (uint8(1) << a.role)) == 0) {
            revert PolicyRejected("VleiAttestationPolicy: role not accepted for this asset");
        }
        if (uint256(a.verifiedAt) > block.timestamp + FUTURE_SKEW) {
            revert PolicyRejected("VleiAttestationPolicy: verification time is in the future");
        }
        if (uint256(a.verifiedAt) + c.maxAge < block.timestamp) {
            revert PolicyRejected("VleiAttestationPolicy: vLEI verification is too old");
        }
        if (a.role == ROLE_AGENT && (a.mandateSaid == bytes32(0) || a.maxAmount == 0)) {
            revert PolicyRejected("VleiAttestationPolicy: agent without a mandate");
        }
        if (a.maxAmount != 0 && amount > a.maxAmount) {
            revert PolicyRejected("VleiAttestationPolicy: amount above the mandate");
        }
        if (consumed[_nullifier(subject, a.uetr, party)]) revert PolicyRejected("VleiAttestationPolicy: attestation already used");
    }

    function _nullifier(address subject, bytes16 uetr, address party) private pure returns (bytes32) {
        return keccak256(abi.encode("vlei-attestation", subject, uetr, party));
    }
}
