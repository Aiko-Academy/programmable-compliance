// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RedeployBase} from "./RedeployBase.sol";
import {ArrivalComposerFX} from "./ArrivalComposerFX.sol";

/// The reserve's underlying: its mint is open on the testnet (no owner).
interface IOpenMintUnderlying {
    function mint(address to, uint256 amount) external;
}

/// @title RedeployDest
/// @notice The destination side of the corridor redeploy, on Arbitrum Sepolia (421614), one broadcast per function,
///         run by test-layerzero/run-step.mjs:
///         `forge script test-layerzero/RedeployDest.s.sol:RedeployDest --sig '<function>()' --sender <SIGNER>`.
///
///         | step                | function   | variables (besides SIGNER)                                          |
///         |---------------------|------------|---------------------------------------------------------------------|
///         | dest-wrap-sgd, -eur | wrapper()  | MODEL_WRAP, POSE_NAME                                               |
///         | dest-gate-sgd, -eur | gate()     | MODEL_WRAP, NEW_WRAP, COUNT                                         |
///         | dest-adapter        | adapter()  | MODEL_ADAPTER, NEW_WRAP, POSE_NAME                                  |
///         | dest-composer       | composer() | MODEL_COMPOSER, MODEL_RECV, NEW_ADAPTER, NEW_WRAP_EUR, NEW_WRAP_SGD, |
///         |                     |            | NEW_RETURN_RECEIVER, POSE_NAME                                      |
///         | dest-admit-composer | admit()    | ADAPTER, COMPOSER                                                   |
///         | dest-reserve        | reserve()  | MODEL_ADAPTER, NEW_ADAPTER                                          |
///
///         wrapper(), gate() and admit() are RedeployBase's. The rules of every step are written there.
contract RedeployDest is RedeployBase {
    /// The composer's four mapped values: everything else is the model's.
    struct Mapped {
        address adapter;
        address wrapperEur;
        address wrapperSgd;
        address returnReceiver;
    }

    /// The composer's constructor arguments.
    struct ComposerArgs {
        address endpoint;
        address adapter;
        address wrapperEur;
        address wrapperSgd;
        address eurToken;
        address sgdToken;
        address router;
        uint24 poolFee;
        ArrivalComposerFX.PivotConfig pivot;
        ArrivalComposerFX.ReturnConfig ret;
        ArrivalComposerFX.GuardConfig guard;
    }

    function _chainId() internal pure override returns (uint256) {
        return 421614;
    }

    function _scriptName() internal pure override returns (string memory) {
        return "RedeployDest";
    }

    /// @notice The reception adapter: a new ComplianceOFTAdapter over the new reception wEURX (RedeployBase._adapter).
    function adapter() external {
        _adapter();
    }

    /// @notice The arrival composer: every constructor value is the model's getter, except the four mapped ones
    ///         (adapter NEW_ADAPTER, wrapperEur NEW_WRAP_EUR, wrapperSgd NEW_WRAP_SGD, returnReceiver
    ///         NEW_RETURN_RECEIVER, the new receiver on Sepolia). MODEL_RECV must be the model's adapter and admit it.
    ///         NEW_WRAP_EUR and NEW_WRAP_SGD are immutable in the composer, so each must already be what gate() leaves:
    ///         SIGNER's, plugged into the model's manager, its transfer and transferFrom lists there not empty and a
    ///         prefix of the lists of the model's wrapperEur() and wrapperSgd(), with the same parameter names.
    ///         The new composer is not admitted here (admit() does it).
    function composer() external {
        address signer = _begin("composer");
        ArrivalComposerFX model = ArrivalComposerFX(_envContract("MODEL_COMPOSER"));
        address modelRecv = _envContract("MODEL_RECV");
        Mapped memory n = Mapped({
            adapter: _envContract("NEW_ADAPTER"),
            wrapperEur: _envContract("NEW_WRAP_EUR"),
            wrapperSgd: _envContract("NEW_WRAP_SGD"),
            returnReceiver: _envAddress("NEW_RETURN_RECEIVER")
        });
        string memory poseName = _envPoseName();
        _checkComposer(signer, address(model), modelRecv, n);
        ComposerArgs memory a = _composerArgs(model, n);

        vm.startBroadcast(signer);
        ArrivalComposerFX c = new ArrivalComposerFX(
            a.endpoint, a.adapter, a.wrapperEur, a.wrapperSgd, a.eurToken, a.sgdToken, a.router, a.poolFee, a.pivot, a.ret, a.guard
        );
        vm.stopBroadcast();

        _pose(poseName, address(c));
    }

    /// @notice Mints to NEW_ADAPTER the underlying the model adapter holds, minus what NEW_ADAPTER already holds. A new
    ///         adapter holding more than the model is refused, naming both balances: reserve() never takes back.
    ///         MODEL_ADAPTER is anchored as adapter() anchors it: the policyWrapper() it answers is plugged into a manager
    ///         SIGNER owns. Each link of that anchor is a getter, so it does not prove MODEL_ADAPTER is the old
    ///         generation's adapter: run-step takes it from the pin. The token is pinned by NEW_ADAPTER, SIGNER's own
    ///         adapter, answering the same underlyingToken(); the amount is MODEL_ADAPTER's balance of that token. The
    ///         model adapter itself need not be SIGNER's (the live one is the test Safe's).
    function reserve() external {
        address signer = _begin("reserve");
        address model = _envContract("MODEL_ADAPTER");
        address target = _envContract("NEW_ADAPTER");
        if (target == model) revert(_why("NEW_ADAPTER is MODEL_ADAPTER"));
        address modelWrap = _readAddress(model, "policyWrapper()", "MODEL_ADAPTER");
        address manager = _managerOf(modelWrap, "MODEL_ADAPTER's policyWrapper()");
        _requireOwner(signer, manager, "the manager of MODEL_ADAPTER's policyWrapper()");
        _requireOwner(signer, target, "NEW_ADAPTER");
        address token = _readAddress(model, "underlyingToken()", "MODEL_ADAPTER");
        if (_readAddress(target, "underlyingToken()", "NEW_ADAPTER") != token) {
            revert(_why("NEW_ADAPTER's underlyingToken() is not the model adapter's"));
        }
        uint256 want = IERC20(token).balanceOf(model);
        uint256 held = IERC20(token).balanceOf(target);
        if (held > want) {
            revert(
                _why(
                    string.concat(
                        "NEW_ADAPTER already holds ",
                        vm.toString(held),
                        ", more than the model adapter's ",
                        vm.toString(want),
                        " (base units of ",
                        vm.toString(token),
                        "): reserve() only mints what is missing"
                    )
                )
            );
        }
        if (held == want) {
            console2.log("reserve(): NEW_ADAPTER already holds the model adapter's reserve; nothing sent");
            return;
        }

        vm.startBroadcast(signer);
        IOpenMintUnderlying(token).mint(target, want - held);
        vm.stopBroadcast();

        if (IERC20(token).balanceOf(target) != want) revert(_why("read back: NEW_ADAPTER's reserve"));
    }

    // ── composer()'s parts ───────────────────────────────────────────────────────────────────────────────────────────

    function _checkComposer(address signer, address model, address modelRecv, Mapped memory n) private view {
        ArrivalComposerFX m = ArrivalComposerFX(model);
        address modelAdapter = _readAddress(model, "adapter()", "MODEL_COMPOSER");
        if (modelAdapter != modelRecv) {
            revert(_why(string.concat("MODEL_RECV is not the model composer's adapter() ", vm.toString(modelAdapter))));
        }
        bytes memory admitted =
            _read(modelRecv, abi.encodeWithSignature("composers(address)", model), "composers(address)", "MODEL_RECV");
        if (!abi.decode(admitted, (bool))) revert(_why("MODEL_RECV does not admit MODEL_COMPOSER (composers is false)"));
        // the model has no owner(): its operator and compliance admin, copied, must be SIGNER
        _requireRole(signer, model, "operator()", "MODEL_COMPOSER");
        _requireRole(signer, model, "complianceAdmin()", "MODEL_COMPOSER");
        address manager = _managerOf(address(m.wrapperEur()), "the model's wrapperEur()");
        _requireOwner(signer, manager, "the model's manager");
        _requireOwner(signer, n.adapter, "NEW_ADAPTER");

        // the four mapped values are new, and each is of its kind
        if (n.adapter == modelAdapter) revert(_why("NEW_ADAPTER is the model's adapter"));
        if (n.wrapperEur == address(m.wrapperEur())) revert(_why("NEW_WRAP_EUR is the model's wrapperEur()"));
        if (n.wrapperSgd == address(m.wrapperSgd())) revert(_why("NEW_WRAP_SGD is the model's wrapperSgd()"));
        if (n.returnReceiver == m.returnReceiver()) revert(_why("NEW_RETURN_RECEIVER is the model's returnReceiver()"));
        if (_readAddress(n.adapter, "policyWrapper()", "NEW_ADAPTER") != n.wrapperEur) {
            revert(_why("NEW_ADAPTER's policyWrapper() is not NEW_WRAP_EUR"));
        }
        if (_readAddress(n.adapter, "endpoint()", "NEW_ADAPTER") != address(m.endpoint())) {
            revert(_why("NEW_ADAPTER's endpoint() is not the model's"));
        }
        if (_readAddress(n.wrapperEur, "underlying()", "NEW_WRAP_EUR") != address(m.eurToken())) {
            revert(_why("NEW_WRAP_EUR's underlying() is not the model's eurToken()"));
        }
        if (_readAddress(n.wrapperSgd, "underlying()", "NEW_WRAP_SGD") != address(m.sgdToken())) {
            revert(_why("NEW_WRAP_SGD's underlying() is not the model's sgdToken()"));
        }

        // the composer keeps its two wrappers for good: each is SIGNER's, plugged into the model's manager, and
        // gated there like the model's wrapper it replaces (gate() runs first)
        _requireGated(signer, manager, address(m.wrapperEur()), n.wrapperEur, "NEW_WRAP_EUR");
        _requireGated(signer, manager, address(m.wrapperSgd()), n.wrapperSgd, "NEW_WRAP_SGD");
    }

    function _composerArgs(ArrivalComposerFX m, Mapped memory n) private view returns (ComposerArgs memory a) {
        a.endpoint = address(m.endpoint());
        a.adapter = n.adapter;
        a.wrapperEur = n.wrapperEur;
        a.wrapperSgd = n.wrapperSgd;
        a.eurToken = address(m.eurToken());
        a.sgdToken = address(m.sgdToken());
        a.router = address(m.router());
        a.poolFee = m.poolFee();
        a.pivot = ArrivalComposerFX.PivotConfig({usd: address(m.usdToken()), feeEurUsd: m.feeEurUsd(), feeUsdSgd: m.feeUsdSgd()});
        a.ret = ArrivalComposerFX.ReturnConfig({
            returnReceiver: n.returnReceiver, operator: m.operator(), surplusSink: m.surplusSink()
        });
        a.guard = ArrivalComposerFX.GuardConfig({
            quoteSigner: m.quoteSigner(),
            maxDeviationBps: m.maxDeviationBps(),
            complianceAdmin: m.complianceAdmin(),
            rescueDelay: m.rescueDelay(),
            minReturnReceiveGas: m.minReturnReceiveGas(),
            minReturnComposeGas: m.minReturnComposeGas()
        });
    }
}
