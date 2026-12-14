// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

/// @dev Reads the gas carried by LayerZero type 3 options (`OptionsBuilder.newOptions()` then
///      `addExecutorLzReceiveOption` / `addExecutorLzComposeOption`). Used to refuse an under-budgeted send at
///      the origin: a compose or a receive that lacks gas dies at arrival (`LzReceiveAlert`, empty revert) and
///      leaves a stored message, whereas a refusal at the origin costs nothing (lot 7, 2026-10-18).
///      Format of an executor option: workerId(1)=1 ++ size(2) ++ type(1) ++ data, size = 1 + len(data).
///      Type 1 (lzReceive): gas(16) [++ value(16)]. Type 3 (lzCompose): index(2) ++ gas(16) [++ value(16)].
library LzOptionsGas {
    uint8 internal constant WORKER_EXECUTOR = 1;
    uint8 internal constant TYPE_LZRECEIVE = 1;
    uint8 internal constant TYPE_LZCOMPOSE = 3;

    error NotType3Options();
    error MalformedOptions();

    /// @return receiveGas the sum of the lzReceive options' gas; composeGas the sum of those of lzCompose at index 0.
    function gas(bytes memory options) internal pure returns (uint256 receiveGas, uint256 composeGas) {
        if (options.length < 2 || uint16(bytes2(_slice(options, 0, 2))) != 3) revert NotType3Options();
        uint256 i = 2;
        while (i < options.length) {
            if (i + 4 > options.length) revert MalformedOptions();
            uint8 worker = uint8(options[i]);
            uint256 size = (uint256(uint8(options[i + 1])) << 8) | uint256(uint8(options[i + 2]));
            uint8 optType = uint8(options[i + 3]);
            if (size == 0 || i + 3 + size > options.length) revert MalformedOptions();
            if (worker == WORKER_EXECUTOR) {
                uint256 dataStart = i + 4;
                if (optType == TYPE_LZRECEIVE && size >= 17) {
                    receiveGas += uint128(bytes16(_slice(options, dataStart, 16)));
                } else if (optType == TYPE_LZCOMPOSE && size >= 19) {
                    if (uint16(bytes2(_slice(options, dataStart, 2))) == 0) {
                        composeGas += uint128(bytes16(_slice(options, dataStart + 2, 16)));
                    }
                }
            }
            i += 3 + size;
        }
    }

    function _slice(bytes memory b, uint256 start, uint256 len) private pure returns (bytes memory out) {
        out = new bytes(len);
        for (uint256 k; k < len; ++k) out[k] = b[start + k];
    }
}
