// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IContextTransient} from "./IContextTransient.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ILayerZeroEndpointV2} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {ILayerZeroComposer} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroComposer.sol";
import {MessagingFee} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {SendParam} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/interfaces/IOFT.sol";
import {OFTComposeMsgCodec} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/libs/OFTComposeMsgCodec.sol";
import {OFTMsgCodec} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oft/libs/OFTMsgCodec.sol";
import {LzOptionsGas} from "./LzOptionsGas.sol";
import {IPolicyWrapper} from "../contracts/interfaces/IPolicyWrapper.sol";
import {IComplianceOFTAdapter} from "./IComplianceOFTAdapter.sol";
import {IV3SwapRouter} from "./IUniswapV3Minimal.sol";

/// @title ArrivalComposerFX
/// @notice The arrival composer of the cross-chain FX corridor: the variant with a REAL EXCHANGE at the
///         arrival pivot of the 1:1 composer (`ArrivalComposer`). The topology, decided on 2026-10-14: the source
///         (Sepolia) LOCKS EURX, LayerZero carries the token one for one (it never changes the
///         currency), and it is HERE, at the destination (Arbitrum), that the EUR becomes SGD, read at spot on
///         a V3 EURX/SGDX pool. The value model at arrival, decided by the owner: the
///         destination's prefunded reserve is in EURX; the adapter RELEASES EURX to the composer through
///         the SAME release path already proved on LayerZero's test harness (a test kept outside this repository); the composer swaps that EURX into
///         SGDX through the real pool, then delivers the SGDX obtained. The audited release and gating are reused; the
///         only addition is the swap call.
///
///         Arrival path (one transaction, triggered by the endpoint through `lzCompose`):
///           0. the adapter has already credited this composer in wEURX on arrival (`_credit`, ungated PBM gate);
///           1. the composer UNWRAPS its wEURX into EURX (PBM gate, ungated);
///           2. it SWAPS EURX to SGDX on the V3 pool (`exactInputSingle`, a market step, ungated);
///           3. it REWRAPS the SGDX obtained into wSGDX (PBM gate, ungated);
///           4. it DELIVERS the wSGDX to the beneficiary, GATED by the local arrival policy (setContext of
///              the travelling attestation on its own address, then `transfer`).
///
///         Two exchange ROUTES (2026-10-16), fixed in the contract: 0 = direct EURX/SGDX, 1 = USD pivot
///         EURX to USDX to SGDX (two-hop `exactInput`). An off-chain agent quotes both and sets
///         the identifier in the compose payload; it cannot supply any free path, and `minOut` bounds the
///         FINAL SGDX. The USDX only transits through the router (never at the composer, never wrapped).
///
///         The cardinal rule: THE EXCHANGE EXECUTES ONLY IF COMPLIANCE PASSES. The four steps are
///         played in ONE SINGLE external call to itself (`this.swapAndDeliver`), itself under `try/catch`.
///         A policy refusal at step 4 reverts the ENTIRE call: the swap of steps 1 to 3 is
///         UNDONE by the EVM rollback, the composer keeps its wEURX intact, the value stays in transit
///         in the original currency (not in half-exchanged SGD), and `lastRefusal` carries the reason. Proved
///         by the witness through the pool reserves UNCHANGED on the refused path: a swallowed exchange is not read
///         from the absence of an error (the composer swallows the revert), it is read from the pool that has not moved.
///
///         A SLIPPAGE refusal (the pool returns less than the `minOut` floor carried by the source) follows the
///         same path: `exactInputSingle` reverts at step 2, the entire call fails, nothing arrives, the EURX
///         stays. The floor protects the beneficiary from a rate degraded between issuance and arrival.
///
///         RETURN path of refused funds (2026-10-17, the adapter's "open item 3"): a refusal
///         leaves the wEURX at the composer. It is recorded per GUID (`refusals`, not only the variable
///         `lastRefusal` that the next refusal overwrites) with the original payer read in the composed message
///         (`composeFrom`). `returnToSource`, callable only by the payer or the operator, sends that wEURX back through
///         the bridge: the arrival adapter burns it and returns the EURX to its reserve, the source adapter releases
///         the lock and the `ReturnReceiver` delivers the wEURX to the payer. The return builds on the
///         adapter's trace (`inboundComposer`, `inboundAmount`): it returns only what has arrived and has not been
///         delivered, and it consumes that trace (`recordDelivery`), so that a guid is returned only once.
contract ArrivalComposerFX is ILayerZeroComposer {
    using SafeERC20 for IERC20;

    /// @dev Layout of the composed message (OFTComposeMsgCodec): nonce 8 + srcEid 4 + amountLD 32 + composeFrom
    ///      32 = 76, then OUR payload. Our payload, FX side: beneficiary 20 ++ minOut floor 32 ++
    ///      route 1 ++ attested amount `attestedOut` 32 ++ arrival attestation. The floor is set by the
    ///      source (it knows the EUR issued but not the rate at arrival); `attestedOut` is the SGDX amount
    ///      to which the arrival attestation is bound (the agent's quote), distinct from the floor.
    uint256 private constant COMPOSE_MSG_OFFSET = 76;
    uint256 private constant BENEFICIARY_LEN = 20;
    uint256 private constant MINOUT_LEN = 32;
    uint256 private constant ROUTE_LEN = 1;
    uint256 private constant ATTESTED_LEN = 32;
    /// @dev Payload head (beneficiary, minOut, route, maxOut) then, IF the price guard is active
    ///      (`quoteSigner` non-zero), the signed quote block: refOut 32 ++ deadline 32 ++ nonce 32 ++ signature 65.
    uint256 private constant HEAD_LEN = BENEFICIARY_LEN + MINOUT_LEN + ROUTE_LEN + ATTESTED_LEN;
    uint256 private constant QUOTE_LEN = 32 + 32 + 32 + 65;
    uint256 private constant BPS = 10_000;

    bytes32 private constant _DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant _QUOTE_TYPEHASH =
        keccak256("Quote(uint8 route,uint256 amountIn,uint256 refOut,uint256 deadline,uint256 nonce)");

    /// @notice The two exchange routes, FIXED in the contract (the agent chooses only an identifier, never
    ///         a free path: no arbitrary token or pool can be injected).
    ///         0 = direct EURX/SGDX (`poolFee` tier); 1 = USD pivot, EURX to USDX to SGDX.
    uint8 public constant ROUTE_DIRECT = 0;
    uint8 public constant ROUTE_USD_PIVOT = 1;

    ILayerZeroEndpointV2 public immutable endpoint;
    IComplianceOFTAdapter public immutable adapter; // the receiving EURX adapter (release + recordDelivery)
    IPolicyWrapper public immutable wrapperEur; // wEURX: what the adapter releases, which the composer unwraps
    IPolicyWrapper public immutable wrapperSgd; // wSGDX: the gated delivery to the beneficiary
    IERC20 public immutable eurToken; // the EURX underlying, the swap input
    IERC20 public immutable sgdToken; // the SGDX underlying, the swap output
    IV3SwapRouter public immutable router; // SwapRouter02 (in-memory mock, canonical on testnet)
    uint24 public immutable poolFee; // fee tier of the EURX/SGDX pool (500 = 0.05 %)
    IERC20 public immutable usdToken; // the USDX pivot of route 1 (zero address = route 1 disabled)
    uint24 public immutable feeEurUsd; // tier of the EURX/USDX pool
    uint24 public immutable feeUsdSgd; // tier of the USDX/SGDX pool

    /// @dev Route 1 parameters, grouped to fit the stack (lz profile without via_ir).
    struct PivotConfig {
        address usd;
        uint24 feeEurUsd;
        uint24 feeUsdSgd;
    }

    /// @dev Return path parameters, grouped to fit the stack (lz profile without via_ir).
    ///      `returnReceiver`: the receiver on the SOURCE chain (zero address = return disabled);
    ///      `operator`: the address that can trigger a return on behalf of the payer (in addition to the payer).
    ///      `surplusSink`: the fixed sink for the exchange surplus (zero address = sweep disabled).
    struct ReturnConfig {
        address returnReceiver;
        address operator;
        address surplusSink;
    }

    /// @dev Guards (work packages 5 and 8, 2026-10-18). `quoteSigner`: the route agent that signs the reference quote
    ///      (zero address = price guard disabled, payload without a quote block). `maxDeviationBps`: deviation
    ///      tolerated between the SGDX returned by the pool and the reference. `complianceAdmin`: the only one able to propose and execute an
    ///      emergency exit (zero address = rescue disabled), after `rescueDelay` seconds.
    struct GuardConfig {
        address quoteSigner;
        uint16 maxDeviationBps;
        address complianceAdmin;
        uint32 rescueDelay;
        uint32 minReturnReceiveGas;
        uint32 minReturnComposeGas;
    }

    uint8 public constant STATE_NONE = 0;
    uint8 public constant STATE_REFUSED = 1; // arrived, refused, wEURX at the composer: to be returned
    uint8 public constant STATE_RETURNED = 2; // sent back to the source

    /// @notice A refusal, recorded per guid: original payer, original chain, amount, state.
    struct Refusal {
        address payer;
        uint32 srcEid;
        uint8 state;
        uint256 amount;
    }

    address public immutable quoteSigner;
    uint16 public immutable maxDeviationBps;
    address public immutable complianceAdmin;
    uint32 public immutable rescueDelay;
    /// @notice Minimum gas of a return's options (work package 7): measured on 2026-10-17, the return lzReceive needed 919 673
    ///         against 546 936 allocated (LzReceiveAlert, empty revert). 0 = no floor.
    uint32 public immutable minReturnReceiveGas;
    uint32 public immutable minReturnComposeGas;
    /// @notice The quotes already consumed (by EIP-712 fingerprint: the signed hash, not the signature).
    mapping(bytes32 digest => bool) public quoteUsed;

    struct RescueRequest {
        address token;
        address to;
        uint256 amount;
        bytes32 guid;
        uint64 readyAt;
        bool done;
    }

    mapping(uint256 id => RescueRequest) public rescues;
    uint256 public rescueCount;
    bool private _entered;

    mapping(bytes32 guid => Refusal) public refusals;
    address public immutable returnReceiver;
    address public immutable operator;
    address public immutable surplusSink;

    /// @notice The exchange surplus per guid: what the pool returned BEYOND the attested amount. Base SGDX,
    ///         kept at the composer (never wrapped, never delivered to the beneficiary: the attestation is bound to the attested
    ///         amount), sweepable by the operator to the sink fixed at construction.
    mapping(bytes32 guid => uint256) public surplus;

    /// @notice Last refusal read on a delivery (the witness rereads it; in deployment, a signal for the Orchestrator).
    bytes public lastRefusal;

    event Delivered(bytes32 indexed guid, address indexed beneficiary, uint256 amountInEur, uint256 amountOutSgd);
    event Refused(bytes32 indexed guid, address indexed beneficiary, uint256 amountInEur, bytes reason);
    event ReturnedToSource(bytes32 indexed guid, address indexed payer, uint32 srcEid, uint256 amountLD);
    event SurplusKept(bytes32 indexed guid, uint256 attestedOut, uint256 surplus);
    event SurplusSwept(bytes32 indexed guid, address indexed sink, uint256 amount);

    error OnlyEndpoint();
    error OnlyAdapter(address from);
    error OnlySelf();
    error UnknownRoute(uint8 route);
    error PivotDisabled();
    error ReturnDisabled();
    error NothingToReturn(bytes32 guid, uint8 state);
    error NotPayerOrOperator(address caller);
    error TraceMismatch(bytes32 guid);
    error OutBelowAttested(uint256 out, uint256 attestedOut);
    error SweepDisabled();
    error NotOperator(address caller);
    error NoSurplus(bytes32 guid);
    error Reentrancy();
    error GasBelowMinimum(string what, uint256 have, uint256 need);
    error PriceGuardDisabled();
    error QuoteExpired(uint256 deadline);
    error QuoteReused(bytes32 digest);
    error BadQuoteSigner(address recovered);
    error PriceOutsideReference(uint256 out, uint256 referenceFloor);
    error NotCompliance(address caller);
    error RescueDisabled();
    error RescueNotReady(uint256 id, uint64 readyAt);
    error RescueClosed(uint256 id);
    error RescueGuidMismatch(bytes32 guid);

    event RescueProposed(uint256 indexed id, address indexed token, address indexed to, uint256 amount, bytes32 guid, uint64 readyAt, string reason);
    event RescueExecuted(uint256 indexed id, address indexed token, address indexed to, uint256 amount);
    event RescueCancelled(uint256 indexed id);

    modifier nonReentrant() {
        if (_entered) revert Reentrancy();
        _entered = true;
        _;
        _entered = false;
    }

    constructor(
        address _endpoint,
        address _adapter,
        address _wrapperEur,
        address _wrapperSgd,
        address _eurToken,
        address _sgdToken,
        address _router,
        uint24 _poolFee,
        PivotConfig memory _pivot,
        ReturnConfig memory _return,
        GuardConfig memory _guard
    ) {
        endpoint = ILayerZeroEndpointV2(_endpoint);
        adapter = IComplianceOFTAdapter(_adapter);
        wrapperEur = IPolicyWrapper(_wrapperEur);
        wrapperSgd = IPolicyWrapper(_wrapperSgd);
        eurToken = IERC20(_eurToken);
        sgdToken = IERC20(_sgdToken);
        router = IV3SwapRouter(_router);
        poolFee = _poolFee;
        usdToken = IERC20(_pivot.usd);
        feeEurUsd = _pivot.feeEurUsd;
        feeUsdSgd = _pivot.feeUsdSgd;
        returnReceiver = _return.returnReceiver;
        operator = _return.operator;
        surplusSink = _return.surplusSink;
        quoteSigner = _guard.quoteSigner;
        maxDeviationBps = _guard.maxDeviationBps;
        complianceAdmin = _guard.complianceAdmin;
        rescueDelay = _guard.rescueDelay;
        minReturnReceiveGas = _guard.minReturnReceiveGas;
        minReturnComposeGas = _guard.minReturnComposeGas;
    }

    /// @notice The payload the SOURCE sets in `SendParam.composeMsg`, FX side: FINAL beneficiary
    ///         (20 bytes) ++ exchange floor `minOut` (32 bytes, in SGDX base units) ++ route (1) ++
    ///         attested amount `attestedOut` (32 bytes, that of the attestation) ++ arrival attestation
    ///         (`abi.encode(AttestationItem[])`). The SendParam `to` designates the COMPOSER; the beneficiary's final
    ///         address lives only in this payload. Direct route.
    function composePayloadFor(address beneficiary, uint256 minOut, uint256 attestedOut, bytes calldata attestation)
        external
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(beneficiary, minOut, ROUTE_DIRECT, attestedOut, attestation);
    }

    /// @notice Same with the route chosen by the agent: 0 direct, 1 USD pivot. Layout: beneficiary 20 ++
    ///         minOut 32 ++ route 1 ++ attestedOut 32 ++ attestation.
    function composePayloadForRoute(
        address beneficiary,
        uint256 minOut,
        uint8 route,
        uint256 attestedOut,
        bytes calldata attestation
    ) external pure returns (bytes memory) {
        return abi.encodePacked(beneficiary, minOut, route, attestedOut, attestation);
    }

    /// @dev Called by the endpoint (through its `lzCompose`, played by the executor), after the arrival. `_from` is
    ///      the OApp that queued the compose: our receiving adapter. Both are asserted.
    function lzCompose(
        address _from,
        bytes32 _guid,
        bytes calldata _message,
        address, /*_executor*/
        bytes calldata /*_extraData*/
    ) external payable override nonReentrant {
        if (msg.sender != address(endpoint)) revert OnlyEndpoint();
        if (_from != address(adapter)) revert OnlyAdapter(_from);

        uint256 amountInEur = OFTComposeMsgCodec.amountLD(_message);
        bytes calldata payload = _message[COMPOSE_MSG_OFFSET:];
        address beneficiary = address(bytes20(payload[:BENEFICIARY_LEN]));

        try this.swapAndDeliver(amountInEur, payload) returns (uint256 delivered, uint256 kept) {
            adapter.recordDelivery(_guid, beneficiary, delivered);
            delete lastRefusal;
            if (kept > 0) {
                surplus[_guid] = kept;
                emit SurplusKept(_guid, delivered, kept);
            }
            emit Delivered(_guid, beneficiary, amountInEur, delivered);
        } catch (bytes memory reason) {
            lastRefusal = reason;
            _recordRefusal(_guid, _message, amountInEur);
            emit Refused(_guid, beneficiary, amountInEur, reason);
        }
    }

    /// @dev Records the refusal PER GUID: the original payer (`composeFrom`, the sender on the source) and its
    ///      chain, enough to return this wEURX without guessing anything later.
    function _recordRefusal(bytes32 guid, bytes calldata message, uint256 amount) internal {
        refusals[guid] = Refusal({
            payer: address(uint160(uint256(OFTComposeMsgCodec.composeFrom(message)))),
            srcEid: OFTComposeMsgCodec.srcEid(message),
            state: STATE_REFUSED,
            amount: amount
        });
    }

    // ── return path of refused funds ────────────────────────────────────────────────────────────────────

    /// @notice The three byte blocks of a return, grouped to fit the stack (lz profile without via_ir):
    ///         `debitAttestation`: attestation of the DEBIT of the wEURX at the arrival (the composer is the `from`, the adapter
    ///         the `to`, an arrival leg gated like the others); `creditAttestation`: that of the return leg at the source
    ///         (the receiver is the `from`, the payer the `to`), carried by the compose payload; `extraOptions`: gas of
    ///         `lzReceive` and of `lzCompose` on the source chain.
    struct ReturnArgs {
        bytes debitAttestation;
        bytes creditAttestation;
        bytes extraOptions;
    }

    /// @dev The return SendParam: to the receiver on the source chain, compose payload = payer ++ attestation
    ///      of the return leg. The payer comes from the refusal record, never from the caller.
    function _returnParam(Refusal memory r, ReturnArgs calldata a) internal view returns (SendParam memory) {
        return SendParam({
            dstEid: r.srcEid,
            to: OFTMsgCodec.addressToBytes32(returnReceiver),
            amountLD: r.amount,
            minAmountLD: r.amount,
            extraOptions: a.extraOptions,
            composeMsg: abi.encodePacked(r.payer, a.creditAttestation),
            oftCmd: ""
        });
    }

    /// @notice The LayerZero native fee of the return (to be paid as `msg.value` of `returnToSource`).
    function quoteReturn(bytes32 guid, ReturnArgs calldata a) external view returns (uint256 nativeFee) {
        Refusal memory r = refusals[guid];
        if (r.state != STATE_REFUSED) revert NothingToReturn(guid, r.state);
        return adapter.quoteSend(_returnParam(r, a), false).nativeFee;
    }

    /// @notice Sends the wEURX of a refused delivery back to the source. Callable by the original payer or
    ///         the operator, once per guid. `msg.value` = the native fee (see `quoteReturn`). The debit of the
    ///         wEURX goes through the arrival leg's gate, gated (attestation `debitAttestation`): a policy
    ///         refusal reverts the entire call, the refusal stays recorded and nothing moves.
    function returnToSource(bytes32 guid, ReturnArgs calldata a) external payable nonReentrant {
        if (returnReceiver == address(0)) revert ReturnDisabled();
        Refusal storage r = refusals[guid];
        if (r.state != STATE_REFUSED) revert NothingToReturn(guid, r.state);
        if (msg.sender != r.payer && msg.sender != operator) revert NotPayerOrOperator(msg.sender);
        // The adapter's trace: this guid arrived at this composer, for this amount, and has not been delivered.
        if (adapter.inboundComposer(guid) != address(this) || adapter.inboundAmount(guid) != r.amount) {
            revert TraceMismatch(guid);
        }
        _requireReturnGas(a.extraOptions); // an under-budgeted send is refused HERE, at the origin, at no cost
        r.state = STATE_RETURNED; // before any external call: a guid is returned only once
        wrapperEur.approve(address(adapter), r.amount);
        adapter.stageContext(a.debitAttestation); // the debit is a gated transferFrom: the adapter sets the context on the wrapper
        adapter.send{value: msg.value}(_returnParam(r, a), MessagingFee(msg.value, 0), msg.sender);
        adapter.recordDelivery(guid, r.payer, r.amount); // consumes the trace
        emit ReturnedToSource(guid, r.payer, r.srcEid, r.amount);
    }

    function _requireReturnGas(bytes memory options) private view {
        (uint256 rGas, uint256 cGas) = LzOptionsGas.gas(options);
        if (rGas < minReturnReceiveGas) revert GasBelowMinimum("lzReceive", rGas, minReturnReceiveGas);
        if (cGas < minReturnComposeGas) revert GasBelowMinimum("lzCompose", cGas, minReturnComposeGas);
    }

    /// @notice Sweeps a guid's exchange surplus to the sink fixed at construction. Operator only,
    ///         once per guid.
    function sweepSurplus(bytes32 guid) external nonReentrant {
        if (surplusSink == address(0)) revert SweepDisabled();
        if (msg.sender != operator) revert NotOperator(msg.sender);
        uint256 amount = surplus[guid];
        if (amount == 0) revert NoSurplus(guid);
        delete surplus[guid]; // before the transfer: a guid is swept only once
        sgdToken.safeTransfer(surplusSink, amount);
        emit SurplusSwept(guid, surplusSink, amount);
    }

    /// @dev Unwraps, swaps, rewraps, delivers GATED. External and restricted to itself so that the `try/catch`
    ///      of `lzCompose` catches the revert AND undoes the swap. Never callable from elsewhere.
    ///      Returns (amount delivered, surplus kept). The pool must return AT LEAST the attested amount (otherwise revert
    ///      `OutBelowAttested`); EXACTLY the attested amount is delivered (the attestation is bound to it) and the surplus
    ///      stays at the composer in base SGDX.
    function swapAndDeliver(uint256 amountInEur, bytes calldata payload)
        external
        returns (uint256 attestedOut, uint256 kept)
    {
        if (msg.sender != address(this)) revert OnlySelf();

        Head memory h = _head(payload);
        uint256 attOffset = HEAD_LEN;
        uint256 refFloor;
        if (quoteSigner != address(0)) {
            refFloor = _consumeQuote(h.route, amountInEur, payload[HEAD_LEN:HEAD_LEN + QUOTE_LEN]);
            attOffset += QUOTE_LEN;
        }

        // 1. unwrap the wEURX released by the adapter into EURX (PBM gate, ungated).
        wrapperEur.withdrawTo(address(this), amountInEur);

        // 2. spot exchange on the chosen route (market step, ungated). The `minOut` floor applies
        //    to the FINAL SGDX: if the route returns less, the swap reverts and the whole call fails.
        uint256 out = _change(h.route, amountInEur, h.minOut);
        if (out < h.minOut) revert OutBelowAttested(out, h.minOut);
        // Price guard (work package 5): the floor derives from the signed quote, never from the pool alone.
        if (out < refFloor) revert PriceOutsideReference(out, refFloor);
        // What the pool returned is delivered, bounded ABOVE by `maxOut`: the attestation is bound to the
        // [min, max] range of the delivered SGDX (work package 3), not to an exact amount. Beyond `maxOut`, the
        // surplus stays at the composer in base SGDX. Below `minOut` the router has already refused.
        attestedOut = out > h.maxOut ? h.maxOut : out; // the DELIVERED amount (name kept for the ABI)
        kept = out - attestedOut;

        // 3. rewrap the delivered amount into wSGDX (PBM gate, ungated); the surplus stays in base SGDX.
        sgdToken.forceApprove(address(wrapperSgd), attestedOut);
        wrapperSgd.depositFor(address(this), attestedOut);

        // 4. deliver the wSGDX to the beneficiary, GATED: the travelling attestation in context on our own
        //    address (the holder of the transfer), then `transfer`. The movement goes through run(Payload) of the
        //    Policy Manager; a refusal reverts this entire call, hence the swap above as well.
        IContextTransient(address(wrapperSgd)).setContextTransient(payload[attOffset:]);
        wrapperSgd.transfer(h.beneficiary, attestedOut);
    }

    struct Head {
        address beneficiary;
        uint256 minOut;
        uint8 route;
        uint256 maxOut;
    }

    function _head(bytes calldata payload) private pure returns (Head memory h) {
        h.beneficiary = address(bytes20(payload[:BENEFICIARY_LEN]));
        h.minOut = uint256(bytes32(payload[BENEFICIARY_LEN:BENEFICIARY_LEN + MINOUT_LEN]));
        h.route = uint8(payload[BENEFICIARY_LEN + MINOUT_LEN]);
        h.maxOut = uint256(bytes32(payload[BENEFICIARY_LEN + MINOUT_LEN + ROUTE_LEN:HEAD_LEN]));
    }

    // ── price guard: signed quote (work package 5) ──────────────────────────────────────────────────────

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(_DOMAIN_TYPEHASH, keccak256("FXQuote"), keccak256("1"), block.chainid, address(this)));
    }

    /// @notice The message the route agent signs: pair/route, input amount, expected reference SGDX,
    ///         deadline, nonce. Bound to this chain and to this composer by the domain.
    function quoteDigest(uint8 route, uint256 amountIn, uint256 refOut, uint256 deadline, uint256 nonce)
        public
        view
        returns (bytes32)
    {
        bytes32 structHash = keccak256(abi.encode(_QUOTE_TYPEHASH, route, amountIn, refOut, deadline, nonce));
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash));
    }

    /// @notice The quote block the payload carries when the guard is active.
    function quoteBlock(uint256 refOut, uint256 deadline, uint256 nonce, bytes calldata signature)
        external
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(refOut, deadline, nonce, signature);
    }

    /// @dev Verifies the quote (signer, deadline, replay, bound amount and route), consumes it, and returns the
    ///      reference floor: refOut minus the tolerated deviation. The signed HASH is marked, not the signature
    ///      (a malleable signature does not reopen the quote; OZ4 `tryRecover` rejects high s values anyway).
    function _consumeQuote(uint8 route, uint256 amountIn, bytes calldata q) private returns (uint256 refFloor) {
        uint256 refOut = uint256(bytes32(q[:32]));
        uint256 deadline = uint256(bytes32(q[32:64]));
        bytes32 digest = quoteDigest(route, amountIn, refOut, deadline, uint256(bytes32(q[64:96])));
        if (block.timestamp > deadline) revert QuoteExpired(deadline);
        (address recovered, ECDSA.RecoverError err) = ECDSA.tryRecover(digest, q[96:96 + 65]);
        if (err != ECDSA.RecoverError.NoError || recovered != quoteSigner) revert BadQuoteSigner(recovered);
        if (quoteUsed[digest]) revert QuoteReused(digest);
        quoteUsed[digest] = true;
        refFloor = (refOut * (BPS - maxDeviationBps)) / BPS;
    }

    /// @notice The payload with a quote block (guard active): head ++ quote ++ attestation.
    function composePayloadGuarded(
        address beneficiary,
        uint256 minOut,
        uint8 route,
        uint256 maxOut,
        bytes calldata quote,
        bytes calldata attestation
    ) external pure returns (bytes memory) {
        return abi.encodePacked(beneficiary, minOut, route, maxOut, quote, attestation);
    }

    // ── emergency exit (work package 8) ─────────────────────────────────────────────────────────────────

    modifier onlyCompliance() {
        if (complianceAdmin == address(0)) revert RescueDisabled();
        if (msg.sender != complianceAdmin) revert NotCompliance(msg.sender);
        _;
    }

    /// @notice The compliance role proposes an exit: `amount` of `token` to `to`, after `rescueDelay`.
    ///         If `guid` is non-zero, the exit settles that refusal (state REFUSED to RETURNED, equal amount): a
    ///         wEURX is not returned twice, through the bridge AND through the rescue. A wrapped token (wEURX, wSGDX) exits
    ///         through the PBM gate (`withdrawTo`, burn of the wrap, underlying to `to`), the one every holder already has.
    function proposeRescue(address token, address to, uint256 amount, bytes32 guid, string calldata reason)
        external
        onlyCompliance
        returns (uint256 id)
    {
        require(to != address(0) && amount > 0, "rescue: bad args");
        id = ++rescueCount;
        uint64 readyAt = uint64(block.timestamp) + rescueDelay;
        rescues[id] = RescueRequest(token, to, amount, guid, readyAt, false);
        emit RescueProposed(id, token, to, amount, guid, readyAt, reason);
    }

    function cancelRescue(uint256 id) external onlyCompliance {
        RescueRequest storage r = rescues[id];
        if (r.done || r.readyAt == 0) revert RescueClosed(id);
        r.done = true;
        emit RescueCancelled(id);
    }

    function executeRescue(uint256 id) external onlyCompliance nonReentrant {
        RescueRequest storage r = rescues[id];
        if (r.done || r.readyAt == 0) revert RescueClosed(id);
        if (block.timestamp < r.readyAt) revert RescueNotReady(id, r.readyAt);
        r.done = true;
        if (r.guid != bytes32(0)) {
            Refusal storage f = refusals[r.guid];
            if (f.state != STATE_REFUSED || f.amount != r.amount || r.token != address(wrapperEur)) {
                revert RescueGuidMismatch(r.guid);
            }
            f.state = STATE_RETURNED;
        }
        if (r.token == address(wrapperEur) || r.token == address(wrapperSgd)) {
            IPolicyWrapper(r.token).withdrawTo(r.to, r.amount);
        } else {
            IERC20(r.token).safeTransfer(r.to, r.amount);
        }
        emit RescueExecuted(id, r.token, r.to, r.amount);
    }

    /// @dev The two routes. The USDX of route 1 exists only inside the router call (never
    ///      at the composer, never wrapped): compliance stays on the wSGDX transfer.
    function _change(uint8 route, uint256 amountIn, uint256 minOut) internal returns (uint256 out) {
        eurToken.forceApprove(address(router), amountIn);
        if (route == ROUTE_DIRECT) {
            return router.exactInputSingle(
                IV3SwapRouter.ExactInputSingleParams({
                    tokenIn: address(eurToken),
                    tokenOut: address(sgdToken),
                    fee: poolFee,
                    recipient: address(this),
                    amountIn: amountIn,
                    amountOutMinimum: minOut,
                    sqrtPriceLimitX96: 0
                })
            );
        }
        if (route == ROUTE_USD_PIVOT) {
            if (address(usdToken) == address(0)) revert PivotDisabled();
            return router.exactInput(
                IV3SwapRouter.ExactInputParams({
                    path: abi.encodePacked(address(eurToken), feeEurUsd, address(usdToken), feeUsdSgd, address(sgdToken)),
                    recipient: address(this),
                    amountIn: amountIn,
                    amountOutMinimum: minOut
                })
            );
        }
        revert UnknownRoute(route);
    }
}
