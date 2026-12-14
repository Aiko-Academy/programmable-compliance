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

/// @title SendCrossChainFX
/// @notice The compliant send of the FX corridor, a line-by-line copy of `SendCrossChain` (the 1:1 version), with
///         the exchange at arrival as the only difference:
///           - the source attestation is bound to the EUR amount issued (`AMOUNT`, the payer's debit), signed
///             for Sepolia;
///           - the arrival attestation is bound to the converted SGDX amount (`CONVERT_AMOUNT`, what the
///             beneficiary really receives after the swap), signed for Arbitrum. The binding pins the
///             delivered amount: if the pool state moves between the quote and the arrival, the swap returns another
///             amount, the binding no longer matches and the delivery refuses (a safe failure: the EURX stays in transit).
///             The owner reads the quote (QuoterV2/FXP) just before sending, and sends without delay;
///           - the `composeMsg` carries, besides the beneficiary, the slippage floor `MIN_OUT`:
///             `composePayloadForRoute(beneficiary, minOut, route, attestedOut, dstAtt)` = beneficiary(20) ++ minOut(32) ++
///             route(1) ++ dstAtt (the route: 0 direct, 1 USD pivot, chosen off-chain by the agent).
///
///         A test on LayerZero's in-memory test harness, kept outside this repository, remains the executable
///         specification: if a field diverges, the test is right. Secrets are never read (the payer signs through `vm.startBroadcast()`: sign with
///         scripts/with-key.mjs (the key never reaches a command line); `NODE_DEMO_KEY` only serves `vm.sign`, off-chain).
///
///         Sequence: after the deployment of the EURX reception leg, the pool, the FX composer, the compliance
///         setup and the EURX prefunding. Simulate first (`--sender`, without `--broadcast`), read back
///         the LZ fees and the attestation lengths, then broadcast (on the owner's go). Sepolia takes
///         `--legacy` and requires `--gas-estimate-multiplier 900`.
contract SendCrossChainFX is Script {
    using OptionsBuilder for bytes;

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant NAME_HASH = keccak256("InstitutionSig");
    bytes32 private constant VERSION_HASH = keccak256("1");
    bytes32 private constant SIG_TYPEHASH = keccak256(
        "InstitutionSignature(bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp)"
    );
    bytes32 private constant BINDING_DOMAIN = keccak256("LegBinding/v2");
    bytes32 private constant ORG = keccak256("node");

    uint256 private constant CHAINID_SRC = 11155111; // Sepolia
    uint256 private constant CHAINID_DST = 421614; // Arbitrum Sepolia
    uint32 private constant EID_DST = 40231; // LayerZero v2 EID of Arbitrum Sepolia

    string[] internal codes;
    bytes16 internal uetr;
    uint256 internal amountEur; // EUR amount issued (source debit)
    uint256 internal convertAmount; // expected converted SGDX amount (delivery)
    uint256 internal minOut; // slippage floor, in base SGDX units
    uint8 internal route; // exchange route chosen by the agent: 0 direct EURX/SGDX, 1 USD pivot (EURX/USDX/SGDX)
    uint256 internal nodeKey;
    address internal signer;
    address internal payer;
    address internal beneficiary;
    address internal adapterSrc; // SRC_ADAPTER_FX (source EURX adapter of the FX corridor)
    address internal composerDst; // COMPOSER_ARBITRUM_FX (the third party credited, SendParam.to)
    address internal wrapSrc; // Sepolia wEURX
    address internal wrapDst; // Arbitrum wSGDX (delivery token)
    address internal sealSrc;
    address internal sealDst;
    uint256 internal ts;

    function run() external {
        payer = vm.envOr("PAYER", vm.envAddress("DEPLOYER_ADDRESS"));
        nodeKey = vm.envUint("NODE_DEMO_KEY");
        signer = vm.addr(nodeKey);
        beneficiary = vm.envAddress("BENEFICIARY");
        adapterSrc = vm.envAddress("SRC_ADAPTER_FX");
        composerDst = vm.envAddress("COMPOSER_ARBITRUM_FX");
        wrapSrc = vm.envAddress("WRAP_SRC");
        wrapDst = vm.envAddress("WRAP_DST");
        sealSrc = vm.envAddress("SEAL_SRC");
        sealDst = vm.envAddress("SEAL_DST");
        amountEur = vm.envOr("AMOUNT", uint256(50e18));
        // The converted amount and the floor are read on the arrival chain (QuoterV2/FXP) just before,
        // and passed by env: the script runs on Sepolia and cannot read the Arbitrum pool.
        convertAmount = vm.envUint("CONVERT_AMOUNT");
        minOut = vm.envUint("MIN_OUT");
        route = uint8(vm.envOr("ROUTE", uint256(0)));
        ts = block.timestamp;

        bytes32 u = vm.envOr("UETR", bytes32(0));
        uetr = u == bytes32(0)
            ? bytes16(keccak256(abi.encodePacked(block.timestamp, payer, beneficiary, amountEur)))
            : bytes16(u);

        codes.push("customer-due-diligence");
        codes.push("sanctions-screening");
        codes.push("transaction-threshold");

        // source (debit): bound to (UETR, payer -> source adapter, wEURX, AMOUNT EUR), signed for Sepolia.
        bytes memory srcAtt = _attestation(payer, adapterSrc, wrapSrc, amountEur, CHAINID_SRC, sealSrc);
        // arrival (delivery): bound to (UETR, composer -> beneficiary, wSGDX, CONVERT_AMOUNT SGD), signed for Arbitrum.
        bytes memory dstAtt = _attestation(composerDst, beneficiary, wrapDst, convertAmount, CHAINID_DST, sealDst);
        // FX composeMsg = beneficiary(20) ++ minOut(32) ++ route(1) ++ arrival attestation. CONVERT_AMOUNT and
        // MIN_OUT are those of the chosen route (the quote of this route, read by examples/corridor-fx/choose-route.mjs).
        bytes memory composeMsg = abi.encodePacked(beneficiary, minOut, route, convertAmount, dstAtt);

        // Empty options: the gas of lzReceive (500,000) and of lzCompose (4,500,000, the V3 swap runs there) is enforced by
        // the adapter (`setEnforcedOptions`, set by WireLZ on 2026-10-16). The caller's options add up
        // to the enforced options: passing them again here would count the gas twice. Without WireLZ, this send reverts
        // (Executor_NoOptions).
        bytes memory options = "";
        SendParam memory param =
            SendParam(EID_DST, OFTMsgCodec.addressToBytes32(composerDst), amountEur, amountEur, options, composeMsg, "");
        MessagingFee memory fee = ComplianceOFTAdapter(adapterSrc).quoteSend(param, false);

        console2.log("chainid (must be 11155111)   ", block.chainid);
        console2.log("payer (source)               ", payer);
        console2.log("demo signer (NODE_DEMO)      ", signer);
        console2.log("beneficiary (destination)    ", beneficiary);
        console2.log("adapter source FX            ", adapterSrc);
        console2.log("destination FX composer      ", composerDst);
        console2.log("EUR amount sent (LD)         ", amountEur);
        console2.log("expected SGD (converted)     ", convertAmount);
        console2.log("slippage floor (minOut)      ", minOut);
        console2.log("route (0 direct, 1 USD pivot)", route);
        console2.log("UETR (bytes16)               ", vm.toString(bytes32(uetr)));
        console2.log("srcAtt len                   ", srcAtt.length);
        console2.log("dstAtt len                   ", dstAtt.length);
        console2.log("composeMsg len               ", composeMsg.length);
        console2.log("native LZ fee (wei)          ", fee.nativeFee);

        vm.startBroadcast();
        PolicyWrapperOZ4(wrapSrc).approve(adapterSrc, amountEur);
        ComplianceOFTAdapter(adapterSrc).stageContext(srcAtt);
        ComplianceOFTAdapter(adapterSrc).send{value: fee.nativeFee}(param, fee, payable(payer));
        vm.stopBroadcast();

        console2.log("send broadcast (or simulated). At arrival: swap EURX->SGDX, then the beneficiary's wSGDX balance = +convertAmount.");
    }

    function _attestation(address from, address to, address asset, uint256 legAmount, uint256 chainId_, address seal)
        internal
        view
        returns (bytes memory)
    {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](3);
        for (uint256 i; i < 3; ++i) {
            items[i] = _item(chainId_, seal, codes[i], from, to, asset, legAmount);
        }
        return abi.encode(items);
    }

    function _item(
        uint256 chainId_,
        address seal,
        string memory code,
        address from,
        address to,
        address asset,
        uint256 legAmount
    ) internal view returns (ComplianceTypes.AttestationItem memory it) {
        bytes32 cdh = _commitment(from, to, asset, legAmount, code);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(nodeKey, _digest(chainId_, seal, code, cdh));
        it.kind = ComplianceTypes.KIND_INSTITUTION;
        it.orgId = ORG;
        it.sig = ComplianceTypes.CheckResult(uetr, code, true, cdh, bytes32(0), ts);
        it.r = r;
        it.s = s;
        it.qx = bytes32(uint256(uint160(signer)));
        it.qy = bytes32(uint256(v));
    }

    function _commitment(address from, address to, address asset, uint256 legAmount, string memory code)
        internal
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(BINDING_DOMAIN, uetr, from, to, legAmount, asset, code));
    }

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
