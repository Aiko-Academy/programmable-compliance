// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IPolicy} from "../contracts/interfaces/IPolicy.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {TestSeal} from "./TestSeal.sol";

/// @title TestAttestationValidatorPolicy
/// @notice The fourth policy of the pack (authenticity of the signatures), rewritten under the OpenZeppelin version
///         of the `lz` profile. What is real here: the pack's `AttestationValidatorPolicy` contract
///         (`contracts/policies/AttestationValidatorPolicy.sol`) is read, and this double takes over its
///         body word for word: same structures (`ComplianceTypes`, the context decodes the same way), same
///         `Continue` guard on an empty context, same refusal per item, same reason. What is doubled:
///         the verifier (P-256/OZ5 -> `TestSeal` EIP-712/secp256k1 under OZ4, the digest is the
///         pack's, checked against its source) and the TEE path (kind 1, out of scope here: unknown is refused).
///         The policy that decides, its shape, its order, its reason: those of the pack. The participants'
///         zip and the CI do not see this file.
contract TestAttestationValidatorPolicy is IPolicy {
    error Unauthorized();
    error NotOwner();
    error UnknownKind(uint8 kind);
    error VerifierNotSet();

    address public owner;
    address public immutable policyManager;
    TestSeal public seal;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyPolicyManager() {
        if (msg.sender != policyManager) revert Unauthorized();
        _;
    }

    constructor(address manager, address initialOwner, TestSeal seal_) {
        require(manager != address(0) && initialOwner != address(0), "attestation-validator: zero arg");
        policyManager = manager;
        owner = initialOwner;
        seal = seal_;
    }

    function onInstall(bytes4) external view onlyPolicyManager {}
    function onUninstall(bytes4) external view onlyPolicyManager {}
    function postRun(address, address, bytes4, bytes[] calldata, bytes calldata) external {}

    function run(address, address, bytes4, bytes[] calldata, bytes calldata context)
        external
        view
        returns (PolicyResult)
    {
        if (context.length == 0) return PolicyResult.Continue;
        if (address(seal) == address(0)) revert VerifierNotSet();
        ComplianceTypes.AttestationItem[] memory items = abi.decode(context, (ComplianceTypes.AttestationItem[]));
        for (uint256 i; i < items.length; ++i) {
            ComplianceTypes.AttestationItem memory it = items[i];
            if (it.kind == 2) continue; // the ZK proof item is verified by AtelierZkSanctionsPolicy
            bool ok;
            if (it.kind == ComplianceTypes.KIND_INSTITUTION) {
                // the same mapping of shapes as in the pack (ComplianceTypes -> Sig), towards the pack's digest.
                ok = _institution(it);
            } else {
                revert UnknownKind(it.kind); // the TEE kind is not in the scope of this profile
            }
            if (!ok) {
                revert PolicyRejected(string.concat(
                        "AttestationValidatorPolicy: attestation of check ", it.sig.checkCode, " is not authentic"
                    ));
            }
        }
        _requireThreshold(items);
        return PolicyResult.Continue;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7;
    }

    /// @dev Signature threshold (lot 4): for each (organisation, check, signed result), the number of
    ///      distinct and active signers must reach `thresholdOf(orgId)`. By default 1: one item is enough,
    ///      as before. The same key signing twice counts once.
    function _requireThreshold(ComplianceTypes.AttestationItem[] memory items) private view {
        for (uint256 i; i < items.length; ++i) {
            ComplianceTypes.AttestationItem memory a = items[i];
            if (a.kind == 2) continue;
            uint256 t = seal.thresholdOf(a.orgId);
            if (t <= 1) continue;
            uint256 distinct;
            for (uint256 j; j < items.length; ++j) {
                ComplianceTypes.AttestationItem memory b = items[j];
                if (!_sameResult(a, b)) continue;
                bool dup;
                for (uint256 k; k < j; ++k) {
                    if (_sameResult(a, items[k]) && items[k].qx == b.qx) {
                        dup = true;
                        break;
                    }
                }
                if (!dup) ++distinct;
            }
            if (distinct < t) {
                revert PolicyRejected(string.concat(
                        "AttestationValidatorPolicy: check ", a.sig.checkCode, " is below the signature threshold"
                    ));
            }
        }
    }

    function _sameResult(ComplianceTypes.AttestationItem memory a, ComplianceTypes.AttestationItem memory b)
        private
        pure
        returns (bool)
    {
        return a.orgId == b.orgId && a.sig.uetr == b.sig.uetr && a.sig.verdict == b.sig.verdict
            && a.sig.canonicalDataHash == b.sig.canonicalDataHash
            && keccak256(bytes(a.sig.checkCode)) == keccak256(bytes(b.sig.checkCode));
    }

    function _institution(ComplianceTypes.AttestationItem memory it) private view returns (bool) {
        // the pack's shape: declared orgId, carried key, signature verified by the verifier.
        if (it.orgId == bytes32(0)) return false;
        TestSeal.CheckResult memory s = TestSeal.CheckResult(
            it.sig.uetr, it.sig.checkCode, it.sig.verdict, it.sig.canonicalDataHash, it.sig.policyRef, it.sig.timestamp
        );
        return seal.verify(it.orgId, s, it.r, it.s, it.qx, it.qy);
    }
}
