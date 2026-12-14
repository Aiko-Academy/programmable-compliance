// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPolicyManager} from "../contracts/interfaces/IPolicyManager.sol";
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

/// @dev A stablecoin representation (EURX on the Sepolia side, SGDX on the Base Sepolia side): the public image of a
///      demonstration token, not issued by a central bank (forbidden on a public chain).
contract TokenRep is ERC20 {
    uint8 private immutable _d;

    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) {
        _d = d;
    }

    function decimals() public view override returns (uint8) {
        return _d;
    }

    function mint(address to, uint256 v) external {
        _mint(to, v);
    }
}

/// @title DeployLeg
/// @notice Deploys, on one chain, the programmable compliance stack of the cross-chain stablecoin corridor: the
///         stablecoin representation, its Policy Wrapper, the Policy Manager with its four policies (required checks,
///         envelope binding, vLEI identity, verification of the compliance proof) and the ComplianceOFTAdapter
///         plugged into the chain's LayerZero v2 endpoint. To be played once per chain (Sepolia, then Base
///         Sepolia). The cross-chain wiring (setPeer) comes after, when both adapters exist.
///         Profile lz (OZ 4.9.5), via_ir off: the deployed contracts are carried in state variables, not in
///         locals, to stay under the stack limit.
contract DeployLeg is Script {
    TokenRep public underlying;
    PolicyWrapperOZ4 public wrapper;
    AtelierPolicyManager public manager;
    ERC20TransferExtractor public extractor;
    AtelierIds public identityReg;
    AtelierCreds public credentialReg;
    TestSeal public institutionSeal;
    AtelierRequiredChecksPolicy public requiredChecks;
    AtelierEnvelopeBindingPolicy public envelopeBinding;
    AtelierIdentityGatedPolicy public identityGated;
    TestAttestationValidatorPolicy public attestationValidator;
    ComplianceOFTAdapter public adapter;

    function run() external {
        string memory tokenName = vm.envString("TOKEN_NAME");
        string memory tokenSymbol = vm.envString("TOKEN_SYMBOL");
        address endpoint = vm.envAddress("LZ_ENDPOINT_V2");
        address deployer = msg.sender;

        vm.startBroadcast();
        _deploy(tokenName, tokenSymbol, endpoint, deployer);
        _wire();
        vm.stopBroadcast();

        _report(deployer);
    }

    function _deploy(string memory n, string memory s, address endpoint, address deployer) internal {
        underlying = new TokenRep(n, s, 18);
        wrapper = new PolicyWrapperOZ4(
            IERC20(address(underlying)), string.concat("Policy Wrapper w", s), string.concat("w", s), 18
        );
        manager = new AtelierPolicyManager(deployer, true);
        extractor = new ERC20TransferExtractor();
        identityReg = new AtelierIds();
        credentialReg = new AtelierCreds();
        institutionSeal = new TestSeal();
        requiredChecks = new AtelierRequiredChecksPolicy(address(manager), deployer);
        envelopeBinding = new AtelierEnvelopeBindingPolicy(address(manager), deployer);
        identityGated = new AtelierIdentityGatedPolicy(
            address(manager),
            deployer,
            IAtelierIdentity(address(identityReg)),
            IAtelierCredential(address(credentialReg))
        );
        attestationValidator = new TestAttestationValidatorPolicy(address(manager), deployer, institutionSeal);
        adapter = new ComplianceOFTAdapter(address(wrapper), endpoint, deployer);
    }

    function _wire() internal {
        wrapper.setPolicyManager(address(manager));
        manager.setExtractor(IERC20.transfer.selector, address(extractor));
        manager.setExtractor(IERC20.transferFrom.selector, address(extractor));

        string[] memory codes = new string[](3);
        codes[0] = "customer-due-diligence";
        codes[1] = "sanctions-screening";
        codes[2] = "transaction-threshold";
        requiredChecks.setRequiredChecks(address(wrapper), codes);
        // TTL 3600 s (skew 300): the arrival proof must survive the lzCompose latency on the LZ testnet
        // (measured on 2026-10-12: 300 s bit when the delivery took longer than 300 s). Single use kept.
        envelopeBinding.setBinding(address(wrapper), 3600, 300, true);
        identityGated.setGate(address(wrapper), keccak256("KYB"));

        bytes32[] memory none;
        bytes32[] memory leg = new bytes32[](3);
        leg[0] = keccak256("from");
        leg[1] = keccak256("to");
        leg[2] = keccak256("amount");
        bytes4[2] memory sels = [IERC20.transfer.selector, IERC20.transferFrom.selector];
        for (uint256 i; i < 2; ++i) {
            manager.addPolicyAt(address(wrapper), sels[i], address(requiredChecks), none, 0);
            manager.addPolicy(address(wrapper), sels[i], address(envelopeBinding), leg);
            manager.addPolicy(address(wrapper), sels[i], address(identityGated), leg);
            manager.addPolicy(address(wrapper), sels[i], address(attestationValidator), none);
        }
    }

    function _report(address deployer) internal view {
        console2.log("chainid        ", block.chainid);
        console2.log("deployer       ", deployer);
        console2.log("underlying     ", address(underlying));
        console2.log("policyWrapper  ", address(wrapper));
        console2.log("policyManager  ", address(manager));
        console2.log("extractor      ", address(extractor));
        console2.log("requiredChecks ", address(requiredChecks));
        console2.log("envelopeBinding", address(envelopeBinding));
        console2.log("identityGated  ", address(identityGated));
        console2.log("identityReg    ", address(identityReg));
        console2.log("credentialReg  ", address(credentialReg));
        console2.log("institutionSeal", address(institutionSeal));
        console2.log("attestationVal ", address(attestationValidator));
        console2.log("oftAdapter     ", address(adapter));
    }
}
