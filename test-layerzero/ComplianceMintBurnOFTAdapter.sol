// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IContextTransient} from "./IContextTransient.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Origin} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {OFTCore} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/OFTCore.sol";
import {ContextStaging} from "./ContextStaging.sol";
import {OFTMsgCodec} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/libs/OFTMsgCodec.sol";

/// @dev The token the adapter mints and burns. Its mint and burn roles are granted to the adapter.
interface IMintBurnToken is IERC20 {
    function mint(address to, uint256 amount) external;
    function burn(address from, uint256 amount) external;
    function setContextTransient(bytes calldata context) external;
}

/// @title ComplianceMintBurnOFTAdapter
/// @notice Mint/burn variant of `ComplianceOFTAdapter`, behind the same interface (`IComplianceOFTAdapter`). Decision
///         of the owner on 2026-10-17 (delivered in code and tests, not deployed). The pinned LayerZero component of the
///         repository (lib/layerzero-v2, oapp layer) does not ship `MintBurnOFTAdapter` (it lives in the devtools
///         repository, `oft-evm`): this variant is therefore written on `OFTCore`, as `OFTAdapter` is, with the same shape
///         as MintBurnOFTAdapter (debit = burn, credit = mint).
///
///         Source (`_debit`): the gate (`transferFrom(payer, adapter)`, the holder's policy) then the burn
///         of the amount at the adapter. Destination (`_credit`): mint to the registered composer. No more lock nor
///         prefunded reserve: conservation becomes "total supply on both chains = constant". The return
///         of a refusal burns at the composer and mints at the payer, so the supply is conserved as well.
///
///         Same traces as the lock/release variant: `inboundComposer`, `inboundAmount`, `recordDelivery`,
///         `deliverFrom`, `composePayloadFor`. `underlyingToken()` returns the token itself (there is no longer a separate
///         locked underlying).
contract ComplianceMintBurnOFTAdapter is OFTCore, ContextStaging {
    using OFTMsgCodec for bytes;

    error ComposerNotRegistered(address to);

    IMintBurnToken internal immutable innerToken;
    mapping(address => bool) public composers;
    mapping(bytes32 guid => address composer) public inboundComposer;
    mapping(bytes32 guid => uint256 amountLD) public inboundAmount;

    event ComposerSet(address indexed composer, bool allowed);
    event Inbound(bytes32 indexed guid, address indexed composer, uint256 amountLD);
    event Delivered(bytes32 indexed guid, address indexed composer, address indexed beneficiary, uint256 amountLD);

    constructor(address _token, address _endpoint, address _delegate)
        OFTCore(IERC20Metadata(_token).decimals(), _endpoint, _delegate)
    {
        innerToken = IMintBurnToken(_token);
    }

    function token() public view returns (address) {
        return address(innerToken);
    }

    /// @dev The burn happens at the adapter after the gate: no extra approval.
    function approvalRequired() external pure virtual returns (bool) {
        return true;
    }

    function policyWrapper() external view returns (address) {
        return address(innerToken);
    }

    function underlyingToken() external view returns (address) {
        return address(innerToken);
    }

    function setComposer(address composer, bool allowed) external onlyOwner {
        composers[composer] = allowed;
        emit ComposerSet(composer, allowed);
    }

    /// @dev Gated by the holder's policy (transferFrom to the adapter), then burn of the amount.
    function _debit(address _from, uint256 _amountLD, uint256 _minAmountLD, uint32 _dstEid)
        internal
        virtual
        override
        returns (uint256 amountSentLD, uint256 amountReceivedLD)
    {
        (amountSentLD, amountReceivedLD) = _debitView(_amountLD, _minAmountLD, _dstEid);
        innerToken.setContextTransient(_takeStaged(_from));
        innerToken.transferFrom(_from, address(this), amountSentLD);
        innerToken.burn(address(this), amountSentLD);
    }

    /// @dev Mint to the registered composer; a third party not admitted makes `lzReceive` revert, the queue stays.
    function _credit(address _to, uint256 _amountLD, uint32)
        internal
        virtual
        override
        returns (uint256 amountReceivedLD)
    {
        if (!composers[_to]) revert ComposerNotRegistered(_to);
        innerToken.mint(_to, _amountLD);
        return _amountLD;
    }

    function _lzReceive(
        Origin calldata _origin,
        bytes32 _guid,
        bytes calldata _message,
        address _executor,
        bytes calldata _extraData
    ) internal override {
        address to = OFTMsgCodec.bytes32ToAddress(_message.sendTo());
        uint256 arrivedLD = _toLD(_message.amountSD());
        super._lzReceive(_origin, _guid, _message, _executor, _extraData);
        inboundComposer[_guid] = to;
        inboundAmount[_guid] = arrivedLD;
        emit Inbound(_guid, to, arrivedLD);
    }

    function composePayloadFor(address beneficiary, bytes calldata attestation) external pure returns (bytes memory) {
        return abi.encodePacked(beneficiary, attestation);
    }

    function deliverFrom(address to, uint256 amountLD) external {
        if (!composers[msg.sender]) revert ComposerNotRegistered(msg.sender);
        innerToken.setContextTransient(_takeStaged(msg.sender));
        innerToken.transferFrom(msg.sender, to, amountLD);
    }

    function recordDelivery(bytes32 guid_, address beneficiary, uint256 amountLD) external {
        if (!composers[msg.sender]) revert ComposerNotRegistered(msg.sender);
        delete inboundComposer[guid_];
        delete inboundAmount[guid_];
        emit Delivered(guid_, msg.sender, beneficiary, amountLD);
    }
}
