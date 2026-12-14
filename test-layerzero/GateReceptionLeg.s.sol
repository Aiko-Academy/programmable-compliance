// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";

interface IRecvWrapper {
    function policyManager() external view returns (address);
    function setPolicyManager(address manager) external;
}

interface IGateManager {
    function getPolicies(address target, bytes4 selector) external view returns (address[] memory);
    function getPolicyParameterNames(address target, bytes4 selector, address policy)
        external
        view
        returns (bytes32[] memory);
    function addPolicy(address target, bytes4 selector, address policy, bytes32[] calldata parameterNames) external;
}

interface IGateRequired {
    function requiredChecks(address target) external view returns (string[] memory);
    function setRequiredChecks(address target, string[] calldata codes) external;
}

interface IGateBinding {
    struct Config {
        bool enabled;
        uint32 ttl;
        uint32 skew;
        bool singleUse;
    }

    function binding(address target) external view returns (Config memory);
    function setBinding(address target, uint32 ttl, uint32 skew, bool singleUse) external;
}

interface IGateIdentity {
    struct Config {
        bool enabled;
        bytes32 credentialType;
    }

    function gate(address target) external view returns (Config memory);
    function setGate(address target, bytes32 credentialType) external;
    function setExempt(address target, address account, bool exempt) external;
    function isExempt(address target, address account) external view returns (bool);
}

/// @title GateReceptionLeg
/// @notice Connects the arrival wEURX to the compliance pipeline of the SGDX delivery leg (same manager, same
///         four policies, same order, same settings), on Arbitrum Sepolia. Why: the return path of the
///         refused funds debits the composer's wEURX through `transferFrom` (the adapter's gated door), and a
///         wrapper without a manager reverts (`PolicyManagerNotSet`) on any transfer. The release (`depositFor`) and the
///         unwrapping (`withdrawTo`) remain PBM doors with no gate: the outbound path does not change.
///
///         Discover, do not enumerate: the four policies and their parameter names are read on the SGDX
///         wrapper (`getPolicies`, `getPolicyParameterNames`), never copied by hand. Each policy is recognised by the
///         getter it carries, otherwise the script stops. The settings (required checks, binding, identity
///         gate) are copied from the SGDX wrapper. The arrival composer and adapter are exempted on the
///         identity gate of the target (infrastructure: the `from` and the `to` of the debit).
///
///         `run()` only sets what is missing: it can be replayed. Arbitrum: no `--legacy`. Simulate first (`--sender`).
///         Env: WRAP_SGD (model), WRAP_EUR (target), COMPOSER_ARBITRUM_FX, RECV_ADAPTER_EUR.
contract GateReceptionLeg is Script {
    bytes4 private constant SEL_TRANSFER = 0xa9059cbb;
    bytes4 private constant SEL_TRANSFER_FROM = 0x23b872dd;

    address internal model;
    address internal target;
    IGateManager internal mgr;
    address[] internal pols;

    function run() external {
        model = vm.envAddress("WRAP_SGD");
        target = vm.envAddress("WRAP_EUR");
        address composer = vm.envAddress("COMPOSER_ARBITRUM_FX");
        address recvAdapter = vm.envAddress("RECV_ADAPTER_EUR");

        mgr = IGateManager(IRecvWrapper(model).policyManager());
        require(address(mgr) != address(0), "GateReceptionLeg: the SGDX model has no manager");
        pols = mgr.getPolicies(model, SEL_TRANSFER);
        require(pols.length == 4, "GateReceptionLeg: the model does not carry the four expected policies");
        console2.log("manager (read on the model)  ", address(mgr));
        console2.log("target (arrival wEURX)       ", target);

        vm.startBroadcast();
        // the wrapper attaches first (the manager refuses a target that is not attached), like the witness's `_wireLeg`.
        if (IRecvWrapper(target).policyManager() != address(mgr)) IRecvWrapper(target).setPolicyManager(address(mgr));
        _copyConfigs();
        _installPolicies(SEL_TRANSFER);
        _installPolicies(SEL_TRANSFER_FROM);
        IGateIdentity id = IGateIdentity(pols[2]);
        id.setExempt(target, composer, true);
        id.setExempt(target, recvAdapter, true);
        vm.stopBroadcast();

        console2.log("policyManager of the target  ", IRecvWrapper(target).policyManager());
        console2.log("composer exempt              ", id.isExempt(target, composer));
        console2.log("adapter exempt               ", id.isExempt(target, recvAdapter));
    }

    /// @dev Copy of the settings per policy; each policy is recognised by its getter, otherwise the script stops.
    function _copyConfigs() internal {
        // the first policy carries the required checks (the getter reverts if it is not that one: a clean stop)
        IGateRequired(pols[0]).setRequiredChecks(target, IGateRequired(pols[0]).requiredChecks(model));
        IGateBinding.Config memory b = IGateBinding(pols[1]).binding(model);
        require(b.enabled, "GateReceptionLeg: binding missing on the model");
        IGateBinding(pols[1]).setBinding(target, b.ttl, b.skew, b.singleUse);
        IGateIdentity.Config memory g = IGateIdentity(pols[2]).gate(model);
        require(g.enabled, "GateReceptionLeg: identity gate missing on the model");
        IGateIdentity(pols[2]).setGate(target, g.credentialType);
    }

    function _installPolicies(bytes4 selector) internal {
        address[] memory present = mgr.getPolicies(target, selector);
        if (present.length == pols.length) return; // already set
        require(present.length == 0, "GateReceptionLeg: partial install, read it before replaying");
        for (uint256 i; i < pols.length; ++i) {
            mgr.addPolicy(target, selector, pols[i], mgr.getPolicyParameterNames(model, selector, pols[i]));
        }
    }
}
