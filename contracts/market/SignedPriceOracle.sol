// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IMorphoOracle} from "./IMorphoBlue.sol";

/**
 * @title SignedPriceOracle
 * @notice The reference price of a repo's collateral, as the service signs it, put on chain for a Morpho Blue
 *         market. Anyone may relay a price; only the signature counts. The signed message is the one the service
 *         already writes in the `price-signed` record: the collateral, the price at the scale of the market
 *         (1e36, adjusted for decimals), the signing time, the currency, and the two inputs it comes from, the
 *         NAV in dollars and the EUR/USD rate read on chain (source and block). The digest is EIP-191.
 *
 *         Prices only move forward in time: a signature older than the last one pushed is refused, so a relayer
 *         cannot put back a healthier price once a fall has been pushed.
 */
contract SignedPriceOracle is IMorphoOracle {
    error NotOwner();
    error BadSigner(address recovered);
    error StalePrice(uint256 signedAt, uint256 last);
    error ZeroPrice();

    address public immutable collateral;
    string public currency;
    address public owner;
    address public signer;
    uint256 public override price;
    uint256 public signedAt;
    bytes32 public lastHash;

    event PriceSet(uint256 price, uint256 signedAt, bytes32 hash, address relayer);
    event SignerSet(address indexed signer);
    event OwnerTransferred(address indexed from, address indexed to);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address collateral_, string memory currency_, address signer_, address owner_) {
        require(collateral_ != address(0) && signer_ != address(0) && owner_ != address(0), "signed-oracle: zero arg");
        collateral = collateral_;
        currency = currency_;
        signer = signer_;
        owner = owner_;
        emit SignerSet(signer_);
    }

    function transferOwnership(address to) external onlyOwner {
        require(to != address(0), "signed-oracle: zero owner");
        emit OwnerTransferred(owner, to);
        owner = to;
    }

    /// @notice A new service key (the service's oracle key is born on its machine and may be replaced).
    function setSigner(address signer_) external onlyOwner {
        require(signer_ != address(0), "signed-oracle: zero signer");
        signer = signer_;
        emit SignerSet(signer_);
    }

    /// @notice The digest the service signs, recomputed here from its parts.
    function digest(
        uint256 price36,
        uint256 signedAt_,
        uint256 nav6,
        string calldata navCurrency,
        uint256 eurPerUsd9,
        address fxSource,
        uint256 fxBlock
    ) public view returns (bytes32) {
        return keccak256(abi.encode(collateral, price36, signedAt_, currency, nav6, navCurrency, eurPerUsd9, fxSource, fxBlock));
    }

    function push(
        uint256 price36,
        uint256 signedAt_,
        uint256 nav6,
        string calldata navCurrency,
        uint256 eurPerUsd9,
        address fxSource,
        uint256 fxBlock,
        bytes calldata signature
    ) external {
        if (price36 == 0) revert ZeroPrice();
        if (signedAt_ <= signedAt) revert StalePrice(signedAt_, signedAt);
        bytes32 h = digest(price36, signedAt_, nav6, navCurrency, eurPerUsd9, fxSource, fxBlock);
        address recovered = ECDSA.recover(MessageHashUtils.toEthSignedMessageHash(h), signature);
        if (recovered != signer) revert BadSigner(recovered);
        price = price36;
        signedAt = signedAt_;
        lastHash = h;
        emit PriceSet(price36, signedAt_, h, msg.sender);
    }
}
