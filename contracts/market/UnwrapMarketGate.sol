// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPolicyWrapper} from "../interfaces/IPolicyWrapper.sol";
import {IMorphoBlue, IMorphoOracle, MarketParams} from "./IMorphoBlue.sol";

interface IWrapperUnderlying {
    function underlying() external view returns (IERC20);
}

/**
 * @title UnwrapMarketGate
 * @notice The gate in front of one Morpho Blue market whose two tokens are the UNDERLYING tokens of two Policy
 *         Wrappers: the parties hold and move the wrappers, the market holds the underlying. In each call, in one
 *         transaction:
 *           - on the way in (lend, post collateral, repay, and the liquidator's cash), the party's wrapper tokens
 *             move to the gate under the wrapper's full pipeline, with the party's Compliance Attestation for its
 *             leg (bound to party, gate, amount, wrapper), then the gate unwraps them on the fly and the market
 *             takes the underlying;
 *           - on the way out (borrow, withdraw, take back collateral, and the seized collateral of a liquidation),
 *             the market pays the gate in underlying, the gate wraps it on the fly, and the wrapper tokens move to
 *             the party under the wrapper's full pipeline, with the party's attestation.
 *         A refusal anywhere reverts the whole call: nothing reaches the market, nothing leaves it.
 *
 *         The same interface as `MarketGate` (the market of wrapper tokens), so the service drives either by the
 *         same calls. The difference is where the check stands. With `MarketGate`, the market holds wrapper tokens
 *         and `MarketVenuePolicy` refuses any movement the market makes other than to and from its gate, so a
 *         direct call to the market moves nothing. Here the market holds the underlying, which carries no policy:
 *         every leg that goes through this gate is checked, but a holder of the underlying can still call the
 *         market directly. That trade-off is the price of a market that lists plain tokens.
 *
 *         Positions are held in the party's name in the market (`onBehalf`). Borrowing and withdrawing for a party
 *         need that party's authorization of the gate in the market (`setAuthorization`), given once.
 *
 *         The previews repeat the market's arithmetic exactly as `MarketGate` does, for a market without interest
 *         (`irm` zero); the call itself checks the amounts the market returns and reverts on any difference.
 */
contract UnwrapMarketGate {
    using SafeERC20 for IERC20;

    error AmountMismatch(uint256 expected, uint256 actual);
    error NothingToLiquidate(address borrower);
    error WrapperMismatch(address wrapper, address marketToken);

    uint256 internal constant WAD = 1e18;
    uint256 internal constant ORACLE_PRICE_SCALE = 1e36;
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant VIRTUAL_ASSETS = 1;
    uint256 internal constant MAX_LIQUIDATION_INCENTIVE_FACTOR = 1.15e18;
    uint256 internal constant LIQUIDATION_CURSOR = 0.3e18;

    IMorphoBlue public immutable morpho;
    bytes32 public immutable id;
    /// @notice The market's tokens: the underlying of the two wrappers.
    address public immutable loanToken;
    address public immutable collateralToken;
    address public immutable oracle;
    address public immutable irm;
    uint256 public immutable lltv;
    /// @notice The Policy Wrappers the parties hold and move.
    address public immutable loanWrapper;
    address public immutable collateralWrapper;

    event Lent(address indexed party, uint256 assets, uint256 shares);
    event CollateralPosted(address indexed party, uint256 assets);
    event Borrowed(address indexed party, uint256 assets, uint256 shares);
    event Withdrawn(address indexed party, uint256 assets, uint256 shares);
    event CollateralWithdrawn(address indexed party, uint256 assets);
    event Repaid(address indexed party, uint256 assets, uint256 shares);
    event Liquidated(address indexed liquidator, address indexed borrower, uint256 repaidAssets, uint256 seizedAssets);
    /// @notice Wrapper tokens taken from a party under policy and unwrapped into the market, in the same call.
    event UnwrappedIntoMarket(address indexed party, address indexed wrapper, uint256 amount);
    /// @notice Underlying paid by the market, wrapped and moved to a party under policy, in the same call.
    event WrappedOutOfMarket(address indexed party, address indexed wrapper, uint256 amount);

    constructor(IMorphoBlue morpho_, MarketParams memory params, address loanWrapper_, address collateralWrapper_) {
        if (address(IWrapperUnderlying(loanWrapper_).underlying()) != params.loanToken) {
            revert WrapperMismatch(loanWrapper_, params.loanToken);
        }
        if (address(IWrapperUnderlying(collateralWrapper_).underlying()) != params.collateralToken) {
            revert WrapperMismatch(collateralWrapper_, params.collateralToken);
        }
        morpho = morpho_;
        loanToken = params.loanToken;
        collateralToken = params.collateralToken;
        oracle = params.oracle;
        irm = params.irm;
        lltv = params.lltv;
        loanWrapper = loanWrapper_;
        collateralWrapper = collateralWrapper_;
        id = keccak256(abi.encode(params));
    }

    function marketParams() public view returns (MarketParams memory) {
        return MarketParams({loanToken: loanToken, collateralToken: collateralToken, oracle: oracle, irm: irm, lltv: lltv});
    }

    // ── the party's calls, one leg each ────────────────────────────────────────────────────────────────
    /// @notice The lender lends `assets`: its wrapper leg to the gate, unwrapped, then supply in its name.
    function lend(uint256 assets, bytes calldata attestation) external returns (uint256 shares) {
        _pullUnwrap(loanWrapper, msg.sender, assets, attestation);
        IERC20(loanToken).forceApprove(address(morpho), assets);
        (, shares) = morpho.supply(marketParams(), assets, 0, msg.sender, "");
        emit Lent(msg.sender, assets, shares);
    }

    /// @notice The borrower posts `assets` of collateral: its wrapper leg to the gate, unwrapped, then supplied.
    function postCollateral(uint256 assets, bytes calldata attestation) external {
        _pullUnwrap(collateralWrapper, msg.sender, assets, attestation);
        IERC20(collateralToken).forceApprove(address(morpho), assets);
        morpho.supplyCollateral(marketParams(), assets, msg.sender, "");
        emit CollateralPosted(msg.sender, assets);
    }

    /// @notice The borrower borrows `assets`: the market pays the gate, wrapped, then the leg gate to borrower.
    function borrow(uint256 assets, bytes calldata attestation) external returns (uint256 shares) {
        (, shares) = morpho.borrow(marketParams(), assets, 0, msg.sender, address(this));
        _wrapPush(loanWrapper, msg.sender, assets, attestation);
        emit Borrowed(msg.sender, assets, shares);
    }

    /// @notice The borrower repays `shares` of its debt, worth `assets` (see `previewRepayAll`).
    function repay(uint256 shares, uint256 assets, bytes calldata attestation) external {
        _pullUnwrap(loanWrapper, msg.sender, assets, attestation);
        IERC20(loanToken).forceApprove(address(morpho), assets);
        (uint256 repaid,) = morpho.repay(marketParams(), 0, shares, msg.sender, "");
        if (repaid != assets) revert AmountMismatch(assets, repaid);
        emit Repaid(msg.sender, assets, shares);
    }

    /// @notice The lender withdraws `shares` of its supply, worth `assets` (see `previewWithdrawAll`).
    function withdraw(uint256 shares, uint256 assets, bytes calldata attestation) external {
        (uint256 out,) = morpho.withdraw(marketParams(), 0, shares, msg.sender, address(this));
        if (out != assets) revert AmountMismatch(assets, out);
        _wrapPush(loanWrapper, msg.sender, assets, attestation);
        emit Withdrawn(msg.sender, assets, shares);
    }

    /// @notice The borrower takes back `assets` of collateral, once its position allows it.
    function withdrawCollateral(uint256 assets, bytes calldata attestation) external {
        morpho.withdrawCollateral(marketParams(), assets, msg.sender, address(this));
        _wrapPush(collateralWrapper, msg.sender, assets, attestation);
        emit CollateralWithdrawn(msg.sender, assets);
    }

    /**
     * @notice The liquidator repays `repaidShares` of the borrower's debt, worth `repaidAssets`, and receives
     *         `seizedAssets` of collateral, wrapped (see `previewLiquidation`). Its cash leg (liquidator to gate) is
     *         checked first and unwrapped before the market is called; the seized collateral is wrapped and its leg
     *         (gate to liquidator) checked after, in the same transaction. Either refusal reverts the whole call.
     */
    function liquidate(
        address borrower,
        uint256 repaidShares,
        uint256 repaidAssets,
        uint256 seizedAssets,
        bytes calldata cashAttestation,
        bytes calldata collateralAttestation
    ) external {
        _pullUnwrap(loanWrapper, msg.sender, repaidAssets, cashAttestation);
        IERC20(loanToken).forceApprove(address(morpho), repaidAssets);
        (uint256 seized, uint256 repaid) = morpho.liquidate(marketParams(), borrower, 0, repaidShares, "");
        if (repaid != repaidAssets) revert AmountMismatch(repaidAssets, repaid);
        if (seized != seizedAssets) revert AmountMismatch(seizedAssets, seized);
        _wrapPush(collateralWrapper, msg.sender, seized, collateralAttestation);
        emit Liquidated(msg.sender, borrower, repaid, seized);
    }

    // ── what the market will do, read from its state (as MarketGate) ───────────────────────────────────
    function previewLiquidation(address borrower)
        external
        view
        returns (uint256 repaidShares, uint256 repaidAssets, uint256 seizedAssets)
    {
        (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = morpho.market(id);
        (, uint128 borrowShares,) = morpho.position(id, borrower);
        if (borrowShares == 0) revert NothingToLiquidate(borrower);
        repaidShares = borrowShares;
        repaidAssets = _mulDivUp(repaidShares, totalBorrowAssets + VIRTUAL_ASSETS, totalBorrowShares + VIRTUAL_SHARES);
        uint256 debt = _mulDivDown(repaidShares, totalBorrowAssets + VIRTUAL_ASSETS, totalBorrowShares + VIRTUAL_SHARES);
        seizedAssets = _mulDivDown(_mulDivDown(debt, liquidationIncentiveFactor(), WAD), ORACLE_PRICE_SCALE, IMorphoOracle(oracle).price());
    }

    function previewRepayAll(address borrower) external view returns (uint256 shares, uint256 assets) {
        (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = morpho.market(id);
        (, uint128 borrowShares,) = morpho.position(id, borrower);
        shares = borrowShares;
        assets = _mulDivUp(shares, totalBorrowAssets + VIRTUAL_ASSETS, totalBorrowShares + VIRTUAL_SHARES);
    }

    function previewWithdrawAll(address account) external view returns (uint256 shares, uint256 assets) {
        (uint128 totalSupplyAssets, uint128 totalSupplyShares,,,,) = morpho.market(id);
        (shares,,) = morpho.position(id, account);
        assets = _mulDivDown(shares, totalSupplyAssets + VIRTUAL_ASSETS, totalSupplyShares + VIRTUAL_SHARES);
    }

    function health(address borrower)
        external
        view
        returns (uint256 debt, uint256 collateral, uint256 maxBorrow, uint256 collateralPrice, bool healthy)
    {
        (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = morpho.market(id);
        (, uint128 borrowShares, uint128 coll) = morpho.position(id, borrower);
        collateral = coll;
        debt = _mulDivUp(borrowShares, totalBorrowAssets + VIRTUAL_ASSETS, totalBorrowShares + VIRTUAL_SHARES);
        collateralPrice = IMorphoOracle(oracle).price();
        maxBorrow = _mulDivDown(_mulDivDown(collateral, collateralPrice, ORACLE_PRICE_SCALE), lltv, WAD);
        healthy = borrowShares == 0 || maxBorrow >= debt;
    }

    function liquidationIncentiveFactor() public view returns (uint256) {
        uint256 f = _mulDivDown(WAD, WAD, WAD - _mulDivDown(LIQUIDATION_CURSOR, WAD - lltv, WAD));
        return f < MAX_LIQUIDATION_INCENTIVE_FACTOR ? f : MAX_LIQUIDATION_INCENTIVE_FACTOR;
    }

    // ── internal ────────────────────────────────────────────────────────────────────────────────────────
    /// @dev The party's leg under the wrapper's pipeline (party to gate), then the unwrap of exactly that amount.
    function _pullUnwrap(address wrapper, address from, uint256 amount, bytes calldata attestation) private {
        IPolicyWrapper(wrapper).setContext(attestation);
        IERC20(wrapper).safeTransferFrom(from, address(this), amount);
        IPolicyWrapper(wrapper).withdrawTo(address(this), amount);
        emit UnwrappedIntoMarket(from, wrapper, amount);
    }

    /// @dev The wrap of exactly what the market paid, then the party's leg under the wrapper's pipeline (gate to party).
    function _wrapPush(address wrapper, address to, uint256 amount, bytes calldata attestation) private {
        IERC20(address(IWrapperUnderlying(wrapper).underlying())).forceApprove(wrapper, amount);
        IPolicyWrapper(wrapper).depositFor(address(this), amount);
        IPolicyWrapper(wrapper).setContext(attestation);
        IERC20(wrapper).safeTransfer(to, amount);
        emit WrappedOutOfMarket(to, wrapper, amount);
    }

    function _mulDivDown(uint256 x, uint256 y, uint256 d) private pure returns (uint256) {
        return (x * y) / d;
    }

    function _mulDivUp(uint256 x, uint256 y, uint256 d) private pure returns (uint256) {
        return (x * y + (d - 1)) / d;
    }
}
