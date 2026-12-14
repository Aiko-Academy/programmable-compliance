// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev The minimal surface of the canonical Uniswap V3 NonfungiblePositionManager (Arbitrum Sepolia
///      `0x6b2937Bde17889EDCf8fbD8dE31C3C2a70Bc4d65`): create and initialise the pool and seed a position.
///      The Uniswap source is not vendored (GPL-2.0, outside the allow list): it is consumed at its already deployed
///      address, through this local interface.
interface INonfungiblePositionManager {
    function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)
        external
        payable
        returns (address pool);

    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function mint(MintParams calldata params)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
}

interface ITokenRepMint {
    function mint(address to, uint256 v) external;
    function decimals() external view returns (uint8);
}

/// @title CreateSeedPoolFX
/// @notice Creates and seeds the Uniswap V3 EURX/SGDX pool on Arbitrum Sepolia (tier 500 = 0.05 %), through the
///         canonical NonfungiblePositionManager. The core of the AMM is not deployed: the pool is created,
///         initialised at the target rate, then a full-range position is set up that largely covers the
///         demo amount with a low slippage. The brief, section 4.2.
///
///         Scale (lesson of 8 October): `decimals()` is read on both tokens and the script refuses if they differ.
///         Price: `sqrtPriceX96 = sqrt(amount1/amount0) * 2^96`, (amount0, amount1) = target rate following
///         the order of the addresses (token0 < token1), rate of SGD per EUR at scale 1e18 (same constant as the
///         witness and the runner). Gas: Arbitrum does not take `--legacy`. Simulate (`--sender`), read back, broadcast.
///
///         Profile lz (via_ir off): state carried in state variables and run() split, to fit the stack.
contract CreateSeedPoolFX is Script {
    uint24 internal constant FEE = 500;
    int24 internal constant TICK_LOWER = -887270; // full range, multiple of the tickSpacing 10
    int24 internal constant TICK_UPPER = 887270;

    address internal npm;
    address internal eurx;
    address internal sgdx;
    address internal token0;
    address internal token1;
    uint256 internal amount0Desired;
    uint256 internal amount1Desired;
    uint160 internal sqrtPriceX96;
    address internal pool;

    function run() external {
        npm = vm.envAddress("UNISWAP_NPM");
        eurx = vm.envAddress("EURX_ARBITRUM");
        sgdx = vm.envAddress("SGDX_ARBITRUM");
        _price();
        _seed();
        _report();
    }

    /// @dev Canonical order + price + desired amounts, from the target rate and the measured scales.
    function _price() internal {
        uint256 rate = vm.envOr("RATE_SGD_PER_EUR_X18", uint256(1_558_143_000_000_000_000));
        uint256 liqEur = vm.envOr("LIQ_EUR", uint256(100_000));
        uint256 liqSgd = vm.envOr("LIQ_SGD", uint256(200_000));
        uint8 dEur = ITokenRepMint(eurx).decimals();
        uint8 dSgd = ITokenRepMint(sgdx).decimals();
        require(dEur == dSgd, "different scales: rescaling is not handled here");
        uint256 amtEur = liqEur * (10 ** dEur);
        uint256 amtSgd = liqSgd * (10 ** dSgd);

        (token0, token1) = eurx < sgdx ? (eurx, sgdx) : (sgdx, eurx);
        uint256 a0;
        uint256 a1;
        if (token0 == eurx) {
            // price = token1/token0 = SGD/EUR = rate/1e18
            a0 = 1e18;
            a1 = rate;
            amount0Desired = amtEur;
            amount1Desired = amtSgd;
        } else {
            // token0 = SGDX: price = EUR/SGD = 1e18/rate
            a0 = rate;
            a1 = 1e18;
            amount0Desired = amtSgd;
            amount1Desired = amtEur;
        }
        sqrtPriceX96 = uint160(_sqrt((a1 << 192) / a0));
    }

    function _seed() internal {
        address deployer = msg.sender;
        vm.startBroadcast();
        ITokenRepMint(eurx).mint(deployer, amount0Desired > amount1Desired ? amount0Desired : amount1Desired);
        ITokenRepMint(sgdx).mint(deployer, amount0Desired > amount1Desired ? amount0Desired : amount1Desired);
        IERC20(eurx).approve(npm, type(uint256).max);
        IERC20(sgdx).approve(npm, type(uint256).max);
        pool = INonfungiblePositionManager(npm).createAndInitializePoolIfNecessary(token0, token1, FEE, sqrtPriceX96);
        INonfungiblePositionManager(npm).mint(
            INonfungiblePositionManager.MintParams({
                token0: token0,
                token1: token1,
                fee: FEE,
                tickLower: TICK_LOWER,
                tickUpper: TICK_UPPER,
                amount0Desired: amount0Desired,
                amount1Desired: amount1Desired,
                amount0Min: 0,
                amount1Min: 0,
                recipient: deployer,
                deadline: block.timestamp + 3600
            })
        );
        vm.stopBroadcast();
    }

    function _report() internal view {
        console2.log("chainid         ", block.chainid);
        console2.log("token0          ", token0);
        console2.log("token1          ", token1);
        console2.log("fee             ", uint256(FEE));
        console2.log("sqrtPriceX96    ", uint256(sqrtPriceX96));
        console2.log("pool EURX/SGDX  ", pool);
        console2.log("--> note the pool address; check the real quote (QuoterV2) before the send.");
    }

    /// @dev Integer square root (Babylonian), on uint256.
    function _sqrt(uint256 x) internal pure returns (uint256 z) {
        if (x == 0) return 0;
        z = (x + 1) / 2;
        uint256 y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
        return y;
    }
}
