// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

/// @title IV3SwapRouter
/// @notice The exact surface of the canonical Uniswap V3 SwapRouter02 that the arrival composer calls
///         for the EURX to SGDX exchange (`exactInputSingle`). SwapRouter02 has no `deadline` field
///         (removed compared with the original SwapRouter; the multicall carries the deadline): getting it wrong makes
///         the calldata decoding revert. The same interface targets the in-memory mock (witness) and the
///         canonical address on Arbitrum Sepolia (`0x101F443B4d1b059569D643917553c771E1b9663E`): the Uniswap
///         source is not vendored (GPL-2.0, outside the allow list), it is consumed at its already deployed address.
interface IV3SwapRouter {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);

    /// @dev SwapRouter02 multi-hop (without `deadline`, like `exactInputSingle`). `path` =
    ///      tokenIn (20) ++ fee (3) ++ tokenMid (20) ++ fee (3) ++ tokenOut (20).
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(ExactInputParams calldata params) external payable returns (uint256 amountOut);
}

/// @title IQuoterV2
/// @notice The surface of the canonical QuoterV2 (`0x2779a0CC1c3e0E44D2542EC3e79e3864Ae93Ef0B` on Arbitrum
///         Sepolia): the quote read before the exchange, to set the slippage floor and so that the
///         witness proves "amount delivered == quote". `quoteExactInputSingle` is not `view` on the
///         real QuoterV2 (it reverts to return its data); it is called with `staticCall` on the client side. The
///         witness's mock exposes it as `view`: same signature, same return.
interface IQuoterV2 {
    struct QuoteExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint256 amountIn;
        uint24 fee;
        uint160 sqrtPriceLimitX96;
    }

    function quoteExactInputSingle(QuoteExactInputSingleParams memory params)
        external
        returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate);

    /// @dev Multi-hop quote (same path as `exactInput`), read with `staticCall` on the client side.
    function quoteExactInput(bytes memory path, uint256 amountIn)
        external
        returns (
            uint256 amountOut,
            uint160[] memory sqrtPriceX96AfterList,
            uint32[] memory initializedTicksCrossedList,
            uint256 gasEstimate
        );
}
