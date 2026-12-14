// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {MessagingFee} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {SendParam} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/interfaces/IOFT.sol";
import {OFTMsgCodec} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/libs/OFTMsgCodec.sol";
import {OptionsBuilder} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oapp/libs/OptionsBuilder.sol";

import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {PolicyWrapperOZ4} from "./PolicyWrapperOZ4.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";

/// @title SendCrossChain
/// @notice Step 6 of the handoff of 2026-10-12 (LayerZero leg, phase 2): the compliant send from Sepolia,
///         signed with the node's demo key. It is the line-by-line copy of `_send` + `_attestation` +
///         `_item` of a test on LayerZero's in-memory test harness, kept outside this repository, which remains
///         the executable specification: if a field diverges from that test, the test is right.
///
///         A single adaptation, required for the live run: the witness sets up its two legs under a single
///         EVM, so a single `block.chainid` serves both `TestSeal`. In reality, the arrival proof is
///         verified by the Arbitrum TestSeal (chainId 421614, verifyingContract = its address), while
///         this script runs on Sepolia: `arbitrumTestSeal.digest(...)` therefore cannot be called by
///         eth_call. The EIP-712 digest and the binding commitment are therefore rebuilt here field by
///         field (same constants as `TestSeal` and `AtelierEnvelopeBindingPolicy`), with, per leg, the
///         `chainId` and the TestSeal of the chain of its wrapper. This is exactly what the handoff requires.
///
///         Secrets: the payer's key (`DEPLOYER_PRIVATE_KEY`) is never read here; `vm.startBroadcast()` without an
///         argument takes the signer of the run: sign with scripts/with-key.mjs (the key never reaches a command line)
///         to broadcast, or `--sender` to simulate. The demo key `NODE_DEMO_KEY` only signs off-chain (`vm.sign`), never broadcast.
///
///         Sequence: to be played after steps 1 to 5 of the handoff (adapters redeployed, peers linked, composer
///         deployed + exempted, compliance setup, reserve prefunded, payer funded). Simulate first, without
///         `--broadcast`, with `--sender "$DEPLOYER_ADDRESS"`, and read back, before broadcasting.
///
///         Profile `lz` (OZ 4.9.5), via_ir off: the session values are in state variables (not in
///         locals) to fit the stack, like the repository's scripts.
contract SendCrossChain is Script {
    using OptionsBuilder for bytes;

    // ── domain constants, checked against the source (TestSeal.sol, AtelierPolicies.sol) ────────────────
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant NAME_HASH = keccak256("InstitutionSig");
    bytes32 private constant VERSION_HASH = keccak256("1");
    bytes32 private constant SIG_TYPEHASH = keccak256(
        "InstitutionSignature(bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp)"
    );
    bytes32 private constant BINDING_DOMAIN = keccak256("LegBinding/v2");
    bytes32 private constant ORG = keccak256("node");

    // ── all the addresses (wrappers, TestSeal, adapter, composer) come from the env: a clean redeployment
    //    of the stack renews them. Only the chains and the destination EID are fixed.
    uint256 private constant CHAINID_SRC = 11155111; // Sepolia
    uint256 private constant CHAINID_DST = 421614; // Arbitrum Sepolia
    uint32 private constant EID_DST = 40231; // LayerZero v2 EID of Arbitrum Sepolia (SendParam.dstEid)

    // ── session values (in state, for the stack) ─────────────────────────────────────────────────────────
    string[] internal codes;
    bytes16 internal uetr;
    uint256 internal amount;
    uint256 internal nodeKey;
    address internal signer;
    address internal payer; // = the account debited at the source, the rightful holder (the French VASP; default: deployer)
    address internal beneficiary; // receives the wSGDX at arrival
    address internal adapterSrc; // NEW_ADAPTER_SEPOLIA (source adapter, the `to` of the lock)
    address internal composerDst; // COMPOSER_ARBITRUM (the third party credited at arrival, SendParam.to)
    address internal wrapSrc; // WRAP_SRC = source Policy Wrapper (wEURX)
    address internal wrapDst; // WRAP_DST = destination Policy Wrapper (wSGDX)
    address internal sealSrc; // SEAL_SRC = source TestSeal (verifyingContract of the source digest)
    address internal sealDst; // SEAL_DST = destination TestSeal (verifyingContract of the arrival digest)
    uint256 internal ts;

    function run() external {
        // ── prerequisites (by name, no value ever displayed) ──
        // The payer is the French VASP (its vLEI identity gates the source debit); failing that, the deployer.
        // The send must be broadcast with the key of this payer (msg.sender of the send = `_from` of the debit).
        payer = vm.envOr("PAYER", vm.envAddress("DEPLOYER_ADDRESS"));
        nodeKey = vm.envUint("NODE_DEMO_KEY");
        signer = vm.addr(nodeKey);
        beneficiary = vm.envAddress("BENEFICIARY");
        adapterSrc = vm.envAddress("NEW_ADAPTER_SEPOLIA");
        composerDst = vm.envAddress("COMPOSER_ARBITRUM");
        wrapSrc = vm.envAddress("WRAP_SRC");
        wrapDst = vm.envAddress("WRAP_DST");
        sealSrc = vm.envAddress("SEAL_SRC");
        sealDst = vm.envAddress("SEAL_DST");
        amount = vm.envOr("AMOUNT", uint256(50e18));
        ts = block.timestamp;

        // UETR: supplied by the env to match the evidencing, otherwise derived (fresh at each pass so as
        // not to hit the single-use nullifier of the binding, which persists on the chain between two runs).
        bytes32 u = vm.envOr("UETR", bytes32(0));
        uetr = u == bytes32(0) ? bytes16(keccak256(abi.encodePacked(block.timestamp, payer, beneficiary, amount))) : bytes16(u);

        codes.push("customer-due-diligence");
        codes.push("sanctions-screening");
        codes.push("transaction-threshold");

        // ── the two attestations, each bound to its leg and signed for its domain ──
        // Source (debit): bound to (UETR, payer -> source adapter, wEURX), signed for Sepolia.
        bytes memory srcAtt = _attestation(payer, adapterSrc, wrapSrc, CHAINID_SRC, sealSrc);
        // Arrival (delivery): bound to (UETR, composer -> beneficiary, wSGDX), signed for Arbitrum.
        bytes memory dstAtt = _attestation(composerDst, beneficiary, wrapDst, CHAINID_DST, sealDst);
        // composeMsg = composePayloadFor(beneficiary, dstAtt) = beneficiary (20) ++ arrival attestation.
        bytes memory composeMsg = abi.encodePacked(beneficiary, dstAtt);

        // ── the SendParam + options, like the witness ──
        // Destination gas measured (2026-10-12): lzReceive (forceApprove + depositFor) fits under ~500k,
        // but lzCompose must cover the `setContext` of an attestation of ~1600 bytes (about 50 cold SSTORE,
        // ~1.1M) plus the four-policy gate (context decoding, 3 ecrecover): 300k reverted
        // empty (out of gas, LZ Scan "0x"). 4M is provisioned for the delivery leg.
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(500_000, 0)
            .addExecutorLzComposeOption(0, 4_000_000, 0);
        SendParam memory param =
            SendParam(EID_DST, OFTMsgCodec.addressToBytes32(composerDst), amount, amount, options, composeMsg, "");
        MessagingFee memory fee = ComplianceOFTAdapter(adapterSrc).quoteSend(param, false);

        // ── witnesses (no secret) ──
        console2.log("chainid (must be 11155111)   ", block.chainid);
        console2.log("payer (source)               ", payer);
        console2.log("demo signer (NODE_DEMO)      ", signer);
        console2.log("beneficiary (destination)    ", beneficiary);
        console2.log("adapter source               ", adapterSrc);
        console2.log("destination composer         ", composerDst);
        console2.log("amount (LD)                  ", amount);
        console2.log("UETR (bytes16)               ", vm.toString(bytes32(uetr)));
        console2.log("srcAtt len                   ", srcAtt.length);
        console2.log("dstAtt len                   ", dstAtt.length);
        console2.log("composeMsg len               ", composeMsg.length);
        console2.log("native LZ fee (wei)          ", fee.nativeFee);

        // ── the action: approval of the lock, context of the source leg, then the gated send ──
        vm.startBroadcast();
        PolicyWrapperOZ4(wrapSrc).approve(adapterSrc, amount); // allowance for the lock's transferFrom
        ComplianceOFTAdapter(adapterSrc).stageContext(srcAtt); // the source attestation, set by the adapter on the wrapper at the debit
        ComplianceOFTAdapter(adapterSrc).send{value: fee.nativeFee}(param, fee, payable(payer));
        vm.stopBroadcast();

        console2.log("send broadcast (or simulated). Read back at the destination: the beneficiary's wSGDX balance = +amount.");
    }

    // ── an attestation of three checks, bound to a leg, signed for a chain ─────────────────────────────
    function _attestation(address from, address to, address asset, uint256 chainId_, address seal)
        internal
        view
        returns (bytes memory)
    {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](3);
        for (uint256 i; i < 3; ++i) {
            items[i] = _item(chainId_, seal, codes[i], from, to, asset);
        }
        return abi.encode(items);
    }

    // ── one item: binding commitment + EIP-712 digest rebuilt for the leg's chain ───────────────────────
    function _item(uint256 chainId_, address seal, string memory code, address from, address to, address asset)
        internal
        view
        returns (ComplianceTypes.AttestationItem memory it)
    {
        bytes32 cdh = _commitment(from, to, asset, code);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(nodeKey, _digest(chainId_, seal, code, cdh));
        it.kind = ComplianceTypes.KIND_INSTITUTION; // 0
        it.orgId = ORG;
        it.sig = ComplianceTypes.CheckResult(uetr, code, true, cdh, bytes32(0), ts);
        it.r = r;
        it.s = s;
        it.qx = bytes32(uint256(uint160(signer))); // the key is read back through qx (TestSeal.isActiveKey)
        it.qy = bytes32(uint256(v)); // qy carries the `v` of the secp256k1 signature
    }

    // ── binding commitment (AtelierEnvelopeBindingPolicy.commitment, pure) ──
    function _commitment(address from, address to, address asset, string memory code)
        internal
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(BINDING_DOMAIN, uetr, from, to, amount, asset, code));
    }

    // ── EIP-712 digest (TestSeal.digest), chainId and verifyingContract passed by the leg ──
    function _digest(uint256 chainId_, address seal, string memory code, bytes32 cdh)
        internal
        view
        returns (bytes32)
    {
        bytes32 domainSep = keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, chainId_, seal));
        bytes32 structHash =
            keccak256(abi.encode(SIG_TYPEHASH, uetr, keccak256(bytes(code)), true, cdh, bytes32(0), ts));
        return keccak256(abi.encodePacked(hex"1901", domainSep, structHash));
    }
}
