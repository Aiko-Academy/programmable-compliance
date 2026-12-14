// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ArrivalComposerFX} from "./ArrivalComposerFX.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";

interface IIdentityGatedExempt {
    function setExempt(address target, address who, bool exempt) external;
}

/// @title DeployComposerFX
/// @notice Deploys the FX arrival composer on Arbitrum Sepolia and wires it: it is admitted by the EURX reception
///         adapter (`setComposer`), and exempted on the identity gate of the SGDX delivery leg
///         (it is the `from`, infrastructure; its vLEI counterpart is the beneficiary). The composer swaps
///         through the canonical SwapRouter02 (injected address): Uniswap is not vendored, it is consumed by
///         address. The brief, sections 4.4 and 3.
///
///         Arbitrum does not take `--legacy` (EIP-1559). Simulate first (`--sender`), read back, then broadcast.
contract DeployComposerFX is Script {
    ArrivalComposerFX public composer;

    function run() external {
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        address recvAdapter = vm.envAddress("RECV_ADAPTER_EUR"); // EURX reception adapter (release)
        address wrapEur = vm.envAddress("WRAP_EUR"); // Arbitrum wEURX (new)
        address wrapSgd = vm.envAddress("WRAP_SGD"); // Arbitrum wSGDX (tracer 421614, 0x50ac...)
        address eurx = vm.envAddress("EURX_ARBITRUM");
        address sgdx = vm.envAddress("SGDX_ARBITRUM");
        address router = vm.envAddress("SWAP_ROUTER"); // canonical SwapRouter02 (0x101F...)
        address identityGatedSgd = vm.envAddress("IDENTITY_GATED_SGD"); // identity gate of the SGDX leg
        uint24 fee = uint24(vm.envOr("POOL_FEE", uint256(500)));
        // route 1 (USD pivot): USDX and the tiers of the two pools; USDX_ARBITRUM absent = route 1 disabled.
        ArrivalComposerFX.PivotConfig memory pivot = ArrivalComposerFX.PivotConfig({
            usd: vm.envOr("USDX_ARBITRUM", address(0)),
            feeEurUsd: uint24(vm.envOr("POOL_FEE_EUR_USD", uint256(100))),
            feeUsdSgd: uint24(vm.envOr("POOL_FEE_USD_SGD", uint256(100)))
        });

        // return path of refused funds: RETURN_RECEIVER (ReturnReceiver deployed on Sepolia, see
        // DeployReturnReceiver); absent = return disabled. The operator can trigger a return on behalf of the payer.
        ArrivalComposerFX.ReturnConfig memory ret = ArrivalComposerFX.ReturnConfig({
            returnReceiver: vm.envOr("RETURN_RECEIVER", address(0)),
            operator: vm.envOr("RETURN_OPERATOR", msg.sender),
            surplusSink: vm.envOr("SURPLUS_SINK", msg.sender)
        });

        // guards (lots 5 and 8): QUOTE_SIGNER absent = price guard disabled (payload without a quote);
        // COMPLIANCE_ADMIN = the only one who can propose a rescue exit, executed after RESCUE_DELAY seconds.
        ArrivalComposerFX.GuardConfig memory guard = ArrivalComposerFX.GuardConfig({
            quoteSigner: vm.envOr("QUOTE_SIGNER", address(0)),
            maxDeviationBps: uint16(vm.envOr("MAX_DEVIATION_BPS", uint256(100))),
            complianceAdmin: vm.envOr("COMPLIANCE_ADMIN", msg.sender),
            rescueDelay: uint32(vm.envOr("RESCUE_DELAY", uint256(3600))),
            // return gas floor: 919,673 measured as needed x 1.5 of margin; compose 7 M (replay OutOfGas at 3.5 M)
            minReturnReceiveGas: uint32(vm.envOr("MIN_RETURN_RECEIVE_GAS", uint256(1_380_000))),
            minReturnComposeGas: uint32(vm.envOr("MIN_RETURN_COMPOSE_GAS", uint256(7_000_000)))
        });

        vm.startBroadcast();
        composer = new ArrivalComposerFX(endpoint, recvAdapter, wrapEur, wrapSgd, eurx, sgdx, router, fee, pivot, ret, guard);
        ComplianceOFTAdapter(recvAdapter).setComposer(address(composer), true);
        IIdentityGatedExempt(identityGatedSgd).setExempt(wrapSgd, address(composer), true);
        vm.stopBroadcast();

        console2.log("chainid            ", block.chainid);
        console2.log("composer FX        ", address(composer));
        console2.log("setComposer OK     ", ComplianceOFTAdapter(recvAdapter).composers(address(composer)));
        console2.log("return receiver    ", ret.returnReceiver);
        console2.log("--> note COMPOSER_ARBITRUM_FX; exemption set on the SGDX delivery leg; then bind the receiver (DeployReturnReceiver bind).");
    }
}
