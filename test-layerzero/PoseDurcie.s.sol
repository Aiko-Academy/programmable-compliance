// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20TransferExtractor} from "../contracts/extractors/ERC20TransferExtractor.sol";
import {PolicyWrapperOZ4} from "./PolicyWrapperOZ4.sol";
import {
    AtelierPolicyManager,
    AtelierRequiredChecksPolicy,
    AtelierEnvelopeBindingPolicy,
    AtelierIdentityGatedPolicy,
    AtelierIds,
    AtelierCreds,
    IAtelierIdentity,
    IAtelierCredential
} from "./AtelierPolicies.sol";
import {TestAttestationValidatorPolicy} from "./TestAttestationValidatorPolicy.sol";
import {TestSeal} from "./TestSeal.sol";
import {ComplianceOFTAdapter} from "./ComplianceOFTAdapter.sol";
import {ArrivalComposerFX} from "./ArrivalComposerFX.sol";
import {ReturnReceiver} from "./ReturnReceiver.sol";
import {BeneficiaryMirrorGate} from "./BeneficiaryMirrorGate.sol";

/// @title PoseDurcie
/// @notice Redeployment of the FX corridor after the hardening of 2026-10-18 (lots 2 to 9). The underlying tokens EURX and
///         SGDX and the Uniswap V3 pools are kept (they hold the liquidity); redeployed: the identity and credential
///         registries (reserved to the deployer), key seal, policies (range binding), wrappers
///         (context at the caller, access control), adapters, composer (guards), return receiver, mirror gate.
///         Four stages, in order: `source()` on Sepolia, `dest()` on Arbitrum Sepolia, `composeur()` on Arbitrum,
///         `lier()` then `miroir()` on Sepolia. Each stage prints NAME=address; the deployer is `msg.sender`.
///         Sepolia: `--legacy --gas-estimate-multiplier 900`; Arbitrum: without `--legacy`. Simulate first (`--sender`).
contract PoseDurcie is Script {
    bytes4 private constant SEL_TRANSFER = 0xa9059cbb;
    bytes4 private constant SEL_TRANSFER_FROM = 0x23b872dd;
    bytes32 private constant ORG = keccak256("node");
    // LEIs of the two demo parties: the demonstration LEIs of the vLEI test ecosystem (vlei/config/entities.json), proved
    // absent from GLEIF (vlei/sorties/preuve-lei-absents-gleif.json); the ccid registered is keccak256 of the LEI
    bytes20 private constant LEI_FR = bytes20("DEMO00FIFRPAYER00119");
    bytes20 private constant LEI_SG = bytes20("DEMO00FISG1BENEF0172");

    AtelierIds internal ids;
    AtelierCreds internal creds;
    TestSeal internal seal;
    ERC20TransferExtractor internal extractor;
    AtelierPolicyManager internal manager;
    AtelierRequiredChecksPolicy internal required;
    AtelierEnvelopeBindingPolicy internal binding;
    TestAttestationValidatorPolicy internal validator;
    string[] internal codes;

    function _stack(address deployer, address node) internal {
        ids = new AtelierIds();
        creds = new AtelierCreds();
        seal = new TestSeal();
        extractor = new ERC20TransferExtractor();
        manager = new AtelierPolicyManager(deployer, true);
        required = new AtelierRequiredChecksPolicy(address(manager), deployer);
        binding = new AtelierEnvelopeBindingPolicy(address(manager), deployer);
        validator = new TestAttestationValidatorPolicy(address(manager), deployer, seal);
        seal.registerKey(ORG, node);
        manager.setExtractor(IERC20.transfer.selector, address(extractor));
        manager.setExtractor(IERC20.transferFrom.selector, address(extractor));
        codes.push("customer-due-diligence");
        codes.push("sanctions-screening");
        codes.push("transaction-threshold");
    }

    /// @dev Connects a wrapper to the stack: same manager, same policies. `range`: range binding (delivery).
    function _gate(PolicyWrapperOZ4 w, bool range) internal {
        w.setPolicyManager(address(manager));
        required.setRequiredChecks(address(w), codes);
        if (range) binding.setRangeBinding(address(w), 3600, 300, true);
        else binding.setBinding(address(w), 3600, 300, true);
        bytes32[] memory none;
        bytes32[] memory leg = new bytes32[](3);
        leg[0] = keccak256("from");
        leg[1] = keccak256("to");
        leg[2] = keccak256("amount");
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];
        for (uint256 i; i < 2; ++i) {
            manager.addPolicyAt(address(w), sels[i], address(required), none, 0);
            manager.addPolicy(address(w), sels[i], address(binding), leg);
            manager.addPolicy(address(w), sels[i], address(validator), none);
        }
    }

    function _identify(address who, bytes20 lei) internal {
        bytes32 ccid = ids.registerIdentity(who, lei);
        creds.registerCredential(ccid, keccak256("KYB"), uint40(block.timestamp + 365 days), hex"01");
    }

    function _print(string memory name, address a) internal pure {
        console2.log(string.concat("POSE ", name, "=", vm.toString(a)));
    }

    function _stackPrint() internal view {
        _print("IDS", address(ids));
        _print("CREDS", address(creds));
        _print("SEAL", address(seal));
        _print("EXTRACTOR", address(extractor));
        _print("MANAGER", address(manager));
        _print("REQUIRED", address(required));
        _print("BINDING", address(binding));
        _print("VALIDATOR", address(validator));
    }

    // ── Sepolia ─────────────────────────────────────────────────────────────────────────────────────────

    function source() external {
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        address eurx = vm.envAddress("EURX_SEPOLIA");
        address node = vm.envAddress("NODE_DEMO_ADDRESS");
        address payer = vm.envAddress("PAYER");
        bytes20 lei = LEI_FR;
        require(block.chainid == 11155111, "source(): Sepolia");
        address deployer = msg.sender;

        vm.startBroadcast();
        _stack(deployer, node);
        PolicyWrapperOZ4 w = new PolicyWrapperOZ4(IERC20(eurx), "Policy Wrapper wEURX", "wEURX", 18);
        _gate(w, false);
        _identify(payer, lei);
        ComplianceOFTAdapter adapter = new ComplianceOFTAdapter(address(w), endpoint, deployer);
        ReturnReceiver rr = new ReturnReceiver(endpoint, address(adapter), address(w));
        adapter.setComposer(address(rr), true);
        vm.stopBroadcast();

        console2.log("POSE chainid=", block.chainid);
        _stackPrint();
        _print("WRAP_SRC", address(w));
        _print("SRC_ADAPTER_FX", address(adapter));
        _print("RETURN_RECEIVER", address(rr));
    }

    /// @dev Redeployment of the source adapter and of the return receiver (Sepolia) after a change of the guard's
    ///      interface (five arguments: payer, amount, composer, payload, proofs). An adapter's code is immutable, and the
    ///      receiver references it: both are rebuilt. Env: LZ_ENDPOINT_V2, WRAP_SRC, IDENTITY_GATED_SRC, BENEFICIARY_GATE.
    function adaptateur() external {
        require(block.chainid == 11155111, "adaptateur(): Sepolia");
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        PolicyWrapperOZ4 w = PolicyWrapperOZ4(vm.envAddress("WRAP_SRC"));
        vm.startBroadcast();
        ComplianceOFTAdapter a = new ComplianceOFTAdapter(address(w), endpoint, msg.sender);
        ReturnReceiver rr = new ReturnReceiver(endpoint, address(a), address(w));
        a.setComposer(address(rr), true);
        a.setBeneficiaryGate(vm.envAddress("BENEFICIARY_GATE"));
        vm.stopBroadcast();
        _print("SRC_ADAPTER_FX", address(a));
        _print("RETURN_RECEIVER", address(rr));
    }

    // ── Arbitrum Sepolia ────────────────────────────────────────────────────────────────────────────────

    function dest() external {
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        address eurx = vm.envAddress("EURX_ARBITRUM");
        address sgdx = vm.envAddress("SGDX_ARBITRUM");
        address node = vm.envAddress("NODE_DEMO_ADDRESS");
        address beneficiary = vm.envAddress("BENEFICIARY");
        bytes20 lei = LEI_SG;
        require(block.chainid == 421614, "dest(): Arbitrum Sepolia");
        address deployer = msg.sender;

        vm.startBroadcast();
        _stack(deployer, node);
        PolicyWrapperOZ4 wSgd = new PolicyWrapperOZ4(IERC20(sgdx), "Policy Wrapper wSGDX", "wSGDX", 18);
        PolicyWrapperOZ4 wEur = new PolicyWrapperOZ4(IERC20(eurx), "Policy Wrapper wEURX", "wEURX", 18);
        _gate(wSgd, true); // the wSGDX delivery is bound to an amount range (lot 3)
        _gate(wEur, false); // the arrival wEURX: only the debit of the return is gated there
        _identify(beneficiary, lei);
        ComplianceOFTAdapter recv = new ComplianceOFTAdapter(address(wEur), endpoint, deployer);
        vm.stopBroadcast();

        console2.log("POSE chainid=", block.chainid);
        _stackPrint();
        _print("WRAP_DST", address(wSgd));
        _print("WRAP_EUR", address(wEur));
        _print("RECV_ADAPTER_EUR", address(recv));
    }

    /// @dev The FX composer, its admissions and its identity exemptions. Env: all the state of `dest()` plus RETURN_RECEIVER.
    function composeur() external {
        require(block.chainid == 421614, "composeur(): Arbitrum Sepolia");
        ArrivalComposerFX.PivotConfig memory pivot = ArrivalComposerFX.PivotConfig({
            usd: vm.envAddress("USDX_ARBITRUM"),
            feeEurUsd: uint24(vm.envOr("POOL_FEE_EUR_USD", uint256(100))),
            feeUsdSgd: uint24(vm.envOr("POOL_FEE_USD_SGD", uint256(100)))
        });
        ArrivalComposerFX.ReturnConfig memory ret = ArrivalComposerFX.ReturnConfig({
            returnReceiver: vm.envAddress("RETURN_RECEIVER"),
            operator: vm.envOr("RETURN_OPERATOR", msg.sender),
            surplusSink: vm.envOr("SURPLUS_SINK", msg.sender)
        });
        ArrivalComposerFX.GuardConfig memory guard = ArrivalComposerFX.GuardConfig({
            quoteSigner: vm.envOr("QUOTE_SIGNER", address(0)),
            maxDeviationBps: uint16(vm.envOr("MAX_DEVIATION_BPS", uint256(100))),
            complianceAdmin: vm.envOr("COMPLIANCE_ADMIN", msg.sender),
            rescueDelay: uint32(vm.envOr("RESCUE_DELAY", uint256(3600))),
            minReturnReceiveGas: uint32(vm.envOr("MIN_RETURN_RECEIVE_GAS", uint256(1_380_000))),
            minReturnComposeGas: uint32(vm.envOr("MIN_RETURN_COMPOSE_GAS", uint256(7_000_000)))
        });
        address recv = vm.envAddress("RECV_ADAPTER_EUR");
        address wEur = vm.envAddress("WRAP_EUR");
        address wSgd = vm.envAddress("WRAP_DST");

        vm.startBroadcast();
        ArrivalComposerFX c = new ArrivalComposerFX(
            vm.envAddress("LZ_ENDPOINT_V2"), recv, wEur, wSgd, vm.envAddress("EURX_ARBITRUM"), vm.envAddress("SGDX_ARBITRUM"),
            vm.envAddress("SWAP_ROUTER"), uint24(vm.envOr("POOL_FEE", uint256(100))), pivot, ret, guard
        );
        ComplianceOFTAdapter(recv).setComposer(address(c), true);
        vm.stopBroadcast();

        _print("COMPOSER_ARBITRUM_FX", address(c));
        console2.log("POSE setComposer", ComplianceOFTAdapter(recv).composers(address(c)));
    }

    // ── Sepolia, after the composer ─────────────────────────────────────────────────────────────────────

    function lier() external {
        vm.startBroadcast();
        ReturnReceiver(vm.envAddress("RETURN_RECEIVER")).bindComposer(vm.envAddress("COMPOSER_ARBITRUM_FX"));
        vm.stopBroadcast();
        console2.log("POSE trustedComposer", ReturnReceiver(vm.envAddress("RETURN_RECEIVER")).trustedComposer());
    }

    /// @dev Replaces the required checks policy with a corrected instance (a kind 2 item, an unsigned ZK proof, no longer
    ///      stands in for a signed attestation) on one or two wrappers of the same stack. Env: MANAGER, OLD_REQUIRED, WRAP_A, WRAP_B
    ///      (optional, zero address = absent).
    function requis() external {
        AtelierPolicyManager mgr = AtelierPolicyManager(vm.envAddress("MANAGER"));
        address old = vm.envAddress("OLD_REQUIRED");
        address[2] memory ws = [vm.envAddress("WRAP_A"), vm.envOr("WRAP_B", address(0))];
        codes.push("customer-due-diligence");
        codes.push("sanctions-screening");
        codes.push("transaction-threshold");
        bytes32[] memory none;
        bytes4[2] memory sels = [SEL_TRANSFER, SEL_TRANSFER_FROM];
        vm.startBroadcast();
        AtelierRequiredChecksPolicy neuf = new AtelierRequiredChecksPolicy(address(mgr), msg.sender);
        for (uint256 i; i < 2; ++i) {
            if (ws[i] == address(0)) continue;
            neuf.setRequiredChecks(ws[i], codes);
            for (uint256 j; j < 2; ++j) {
                mgr.removePolicy(ws[i], sels[j], old);
                mgr.addPolicyAt(ws[i], sels[j], address(neuf), none, 0);
            }
        }
        vm.stopBroadcast();
        _print("REQUIRED", address(neuf));
    }

    /// @dev The pre-transaction guard (lot 9): parameters of the arrival chain, node key, ZK screening. No identity mirror.
    function miroir() external {
        require(block.chainid == 11155111, "miroir(): Sepolia");
        string[] memory cs = new string[](3);
        cs[0] = "customer-due-diligence";
        cs[1] = "sanctions-screening";
        cs[2] = "transaction-threshold";
        BeneficiaryMirrorGate.Params memory p = BeneficiaryMirrorGate.Params({
            relayer: vm.envOr("MIRROR_RELAYER", msg.sender),
            foreignChainId: 421614,
            arrivalSeal: vm.envAddress("SEAL_DST"),
            arrivalWrapper: vm.envAddress("WRAP_DST"),
            ttl: 3600,
            skew: 300,
            transitMargin: uint32(vm.envOr("TRANSIT_MARGIN", uint256(300))),
            quoteLen: uint16(vm.envOr("QUOTE_LEN", uint256(0)))
        });
        vm.startBroadcast();
        BeneficiaryMirrorGate g = new BeneficiaryMirrorGate(p, cs);
        g.mirrorKey(ORG, vm.envAddress("NODE_DEMO_ADDRESS"), true);
        ComplianceOFTAdapter(vm.envAddress("SRC_ADAPTER_FX")).setBeneficiaryGate(address(g));
        vm.stopBroadcast();
        _print("BENEFICIARY_GATE", address(g));
    }
}
