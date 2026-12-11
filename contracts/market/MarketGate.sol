// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPolicyWrapper} from "../interfaces/IPolicyWrapper.sol";
import {IMorphoBlue, IMorphoOracle, MarketParams} from "./IMorphoBlue.sol";

/**
 * @title MarketGate
 * @notice The gate in front of one Morpho Blue market whose two tokens are Policy Wrappers: who can lend, post
 *         collateral, borrow, repay, withdraw or liquidate is checked before the transaction reaches the market.
 *
 *         Each call carries the party's Compliance Attestation for its leg, the same one a direct transfer would
 *         carry, bound to (party, gate, amount, wrapper). The gate puts it in context on the wrapper and moves the
 *         party's tokens: the wrapper's full pipeline runs (required checks, binding and single use, identity,
 *         signature), and only then does the gate call the market. Paired with `MarketVenuePolicy` on both
 *         wrappers, the market can move them only to and from this gate; a call made directly to the market moves
 *         nothing.
 *
 *         Positions are held in the party's name in the market (`onBehalf`). Borrowing and withdrawing for a party
 *         need that party's authorization of the gate in the market (`setAuthorization`), given once.
 *
 *         The previews read the market's own state and repeat its arithmetic (shares with virtual offsets, the
 *         liquidation incentive of the market's LLTV), so the service binds each attestation to the exact amount
 *         the market will move. They hold for a market without interest (`irm` zero), the market of the
 *         demonstration; the call itself checks the amounts the market returns and reverts on any difference.
 */
contract MarketGate {
    using SafeERC20 for IERC20;

    error AmountMismatch(uint256 expected, uint256 actual);
    error NothingToLiquidate(address borrower);

    uint256 internal constant WAD = 1e18;
    uint256 internal constant ORACLE_PRICE_SCALE = 1e36;
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant VIRTUAL_ASSETS = 1;
    uint256 internal constant MAX_LIQUIDATION_INCENTIVE_FACTOR = 1.15e18;
    uint256 internal constant LIQUIDATION_CURSOR = 0.3e18;

    IMorphoBlue public immutable morpho;
    bytes32 public immutable id;
    address public immutable loanToken;
    address public immutable collateralToken;
    address public immutable oracle;
    address public immutable irm;
    uint256 public immutable lltv;

    event Lent(address indexed party, uint256 assets, uint256 shares);
    event CollateralPosted(address indexed party, uint256 assets);
    event Borrowed(address indexed party, uint256 assets, uint256 shares);
    event Withdrawn(address indexed party, uint256 assets, uint256 shares);
    event CollateralWithdrawn(address indexed party, uint256 assets);
    event Repaid(address indexed party, uint256 assets, uint256 shares);
    event Liquidated(address indexed liquidator, address indexed borrower, uint256 repaidAssets, uint256 seizedAssets);

    constructor(IMorphoBlue morpho_, MarketParams memory params) {
        morpho = morpho_;
        loanToken = params.loanToken;
        collateralToken = params.collateralToken;
        oracle = params.oracle;
        irm = params.irm;
        lltv = params.lltv;
        id = keccak256(abi.encode(params));
    }

    function marketParams() public view returns (MarketParams memory) {
        return MarketParams({loanToken: loanToken, collateralToken: collateralToken, oracle: oracle, irm: irm, lltv: lltv});
    }

    // ── the party's calls, one leg each ────────────────────────────────────────────────────────────────
    /// @notice The lender lends `assets`: leg lender to gate, then supply in the lender's name.
    function lend(uint256 assets, bytes calldata attestation) external returns (uint256 shares) {
        _pull(loanToken, msg.sender, assets, attestation);
        IERC20(loanToken).forceApprove(address(morpho), assets);
        (, shares) = morpho.supply(marketParams(), assets, 0, msg.sender, "");
        emit Lent(msg.sender, assets, shares);
    }

    /// @notice The borrower posts `assets` of collateral: leg borrower to gate, then supply in the borrower's name.
    function postCollateral(uint256 assets, bytes calldata attestation) external {
        _pull(collateralToken, msg.sender, assets, attestation);
        IERC20(collateralToken).forceApprove(address(morpho), assets);
        morpho.supplyCollateral(marketParams(), assets, msg.sender, "");
        emit CollateralPosted(msg.sender, assets);
    }

    /// @notice The borrower borrows `assets` against its collateral: the market pays the gate, then leg gate to borrower.
    function borrow(uint256 assets, bytes calldata attestation) external returns (uint256 shares) {
        (, shares) = morpho.borrow(marketParams(), assets, 0, msg.sender, address(this));
        _push(loanToken, msg.sender, assets, attestation);
        emit Borrowed(msg.sender, assets, shares);
    }

    /**
     * @notice The borrower repays `shares` of its debt, worth `assets` (see `previewRepayAll`): leg borrower to gate,
     *         then repay in the borrower's name. This is the repurchase of the repo: with the whole debt repaid, the
     *         borrower takes its collateral back (`withdrawCollateral`) and the lender its cash (`withdraw`). Anyone
     *         may repay for a borrower in the market; through the gate, only the borrower repays its own debt.
     */
    function repay(uint256 shares, uint256 assets, bytes calldata attestation) external {
        _pull(loanToken, msg.sender, assets, attestation);
        IERC20(loanToken).forceApprove(address(morpho), assets);
        (uint256 repaid,) = morpho.repay(marketParams(), 0, shares, msg.sender, "");
        if (repaid != assets) revert AmountMismatch(assets, repaid);
        emit Repaid(msg.sender, assets, shares);
    }

    /// @notice The lender withdraws `shares` of its supply, worth `assets` (see `previewWithdrawAll`).
    function withdraw(uint256 shares, uint256 assets, bytes calldata attestation) external {
        (uint256 out,) = morpho.withdraw(marketParams(), 0, shares, msg.sender, address(this));
        if (out != assets) revert AmountMismatch(assets, out);
        _push(loanToken, msg.sender, assets, attestation);
        emit Withdrawn(msg.sender, assets, shares);
    }

    /// @notice The borrower takes back `assets` of collateral, once its position allows it.
    function withdrawCollateral(uint256 assets, bytes calldata attestation) external {
        morpho.withdrawCollateral(marketParams(), assets, msg.sender, address(this));
        _push(collateralToken, msg.sender, assets, attestation);
        emit CollateralWithdrawn(msg.sender, assets);
    }

    /**
     * @notice The liquidator repays `repaidShares` of the borrower's debt, worth `repaidAssets`, and receives
     *         `seizedAssets` of collateral (see `previewLiquidation`). Its cash leg (liquidator to gate) is checked
     *         first, before the market is called; its collateral leg (gate to liquidator) after, in the same
     *         transaction. Either refusal reverts the whole liquidation.
     */
    function liquidate(
        address borrower,
        uint256 repaidShares,
        uint256 repaidAssets,
        uint256 seizedAssets,
        bytes calldata cashAttestation,
        bytes calldata collateralAttestation
    ) external {
        _pull(loanToken, msg.sender, repaidAssets, cashAttestation);
        IERC20(loanToken).forceApprove(address(morpho), repaidAssets);
        (uint256 seized, uint256 repaid) = morpho.liquidate(marketParams(), borrower, 0, repaidShares, "");
        if (repaid != repaidAssets) revert AmountMismatch(repaidAssets, repaid);
        if (seized != seizedAssets) revert AmountMismatch(seizedAssets, seized);
        _push(collateralToken, msg.sender, seized, collateralAttestation);
        emit Liquidated(msg.sender, borrower, repaid, seized);
    }

    // ── what the market will do, read from its state ───────────────────────────────────────────────────
    /// @notice The whole debt of `borrower`: the shares, the cash they cost, the collateral they seize.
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

    /// @notice The whole debt of `borrower` for a repurchase: its shares and the cash they cost now (rounded up).
    function previewRepayAll(address borrower) external view returns (uint256 shares, uint256 assets) {
        (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = morpho.market(id);
        (, uint128 borrowShares,) = morpho.position(id, borrower);
        shares = borrowShares;
        assets = _mulDivUp(shares, totalBorrowAssets + VIRTUAL_ASSETS, totalBorrowShares + VIRTUAL_SHARES);
    }

    /// @notice All the supply of `account`: its shares and what they are worth now.
    function previewWithdrawAll(address account) external view returns (uint256 shares, uint256 assets) {
        (uint128 totalSupplyAssets, uint128 totalSupplyShares,,,,) = morpho.market(id);
        (shares,,) = morpho.position(id, account);
        assets = _mulDivDown(shares, totalSupplyAssets + VIRTUAL_ASSETS, totalSupplyShares + VIRTUAL_SHARES);
    }

    /// @notice The position of `borrower` as the market judges it: debt, collateral, the most it may borrow, the price.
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

    /// @notice The market's liquidation incentive: min(1.15, 1 / (1 - 0.3 x (1 - LLTV))), in WAD.
    function liquidationIncentiveFactor() public view returns (uint256) {
        uint256 f = _mulDivDown(WAD, WAD, WAD - _mulDivDown(LIQUIDATION_CURSOR, WAD - lltv, WAD));
        return f < MAX_LIQUIDATION_INCENTIVE_FACTOR ? f : MAX_LIQUIDATION_INCENTIVE_FACTOR;
    }

    // ── internal ────────────────────────────────────────────────────────────────────────────────────────
    function _pull(address token, address from, uint256 amount, bytes calldata attestation) private {
        IPolicyWrapper(token).setContext(attestation);
        IERC20(token).safeTransferFrom(from, address(this), amount);
    }

    function _push(address token, address to, uint256 amount, bytes calldata attestation) private {
        IPolicyWrapper(token).setContext(attestation);
        IERC20(token).safeTransfer(to, amount);
    }

    function _mulDivDown(uint256 x, uint256 y, uint256 d) private pure returns (uint256) {
        return (x * y) / d;
    }

    function _mulDivUp(uint256 x, uint256 y, uint256 d) private pure returns (uint256) {
        return (x * y + (d - 1)) / d;
    }
}
