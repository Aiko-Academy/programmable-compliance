// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {OptionsBuilder} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oapp/libs/OptionsBuilder.sol";
import {LzOptionsGas} from "./LzOptionsGas.sol";

/// @notice Pins the options format that `examples/corridor-fx/live-pass.mjs` writes by hand: the same bytes as OptionsBuilder, read by LzOptionsGas.
contract OptionsFormatTest is Test {
    using OptionsBuilder for bytes;

    function test_options_de_retour_du_runner_sont_celles_d_optionsbuilder() public pure {
        bytes memory b =
            OptionsBuilder.newOptions().addExecutorLzReceiveOption(1_500_000, 0).addExecutorLzComposeOption(0, 9_000_000, 0);
        // the string written by optionsRetour() of examples/corridor-fx/live-pass.mjs
        assertEq(b, hex"0003010011010000000000000000000000000016e36001001303000000000000000000000000000000895440");
        (uint256 r, uint256 c) = LzOptionsGas.gas(b);
        assertEq(r, 1_500_000);
        assertEq(c, 9_000_000);
    }
}
