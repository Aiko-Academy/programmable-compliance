// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPolicyManager} from "../contracts/interfaces/IPolicyManager.sol";

/// @title PolicyWrapperOZ4
/// @notice The SESSION twin of the pack's PolicyWrapper, written under the OpenZeppelin remapping of the `lz` profile
///         (4.9.5). Why a twin: the note of 07/10 measured it, two OpenZeppelin versions cannot coexist
///         under one remapping; the pack's verifiers (P-256, `utils/cryptography/`) need OZ5 and
///         do not compile under the building block's remapping. This contract IS DEPLOYED on the demo testnets (Sepolia and
///         Arbitrum Sepolia, wrappers wEURX and wSGDX, measured on 2026-10-18); the CI and the participants' zip
///         serve `contracts/PolicyWrapper.sol` (OZ 5.6.1). Context reading and access control aligned
///         with the pack on 2026-10-18.
///
///         The mechanics are THOSE of the pack, checked on review (measured on 11/10, file by
///         file): `_gate(selector, data)` BEFORE each usage movement, `run(Payload)` of the pack's
///         real PolicyManager, the context consumed by `msg.sender` and erased at the gating,
///         `depositFor`/`withdrawTo` ungated (the irreducible PBM gate), the Administrative Control
///         hard-coded in the token (restriction, freeze, pause) as the pack sets it up PENDING the
///         rationalisation (open item 2). The checks that DECIDE are the pack's REAL policies:
///         RequiredChecksPolicy, EnvelopeBindingPolicy, IdentityGatedPolicy (none of them depends
///         on OpenZeppelin), and the attestations are the node's real P-256 signatures. What is
///         twinned here is the wrapped token, not the pipeline.
contract PolicyWrapperOZ4 is IERC20 {
    using SafeERC20 for IERC20;

    /// @notice The deployer: the only one able to plug in a Policy Manager (closed on 2026-10-17) and to set
    ///         restriction, freeze and pause (closed on 2026-10-18: before, any address could do so on
    ///         the wrappers deployed on 14/10). The pack carries COMPLIANCE_ROLE; the twin a single owner.
    address public immutable owner;
    IPolicyManager private _manager;
    bool private _paused;
    mapping(address sender => bytes) private _context;
    mapping(address account => bool) private _restricted;
    mapping(address account => uint256) private _frozen;

    mapping(address => uint256) private _balances;
    mapping(address => mapping(address => uint256)) private _allowances;
    uint256 private _totalSupply;
    string private _name;
    string private _symbol;
    uint8 private immutable _dec;
    IERC20 private immutable _underlying;

    event PolicyManagerSet(address indexed manager);
    event TokenWrap(address indexed from, address indexed to, uint256 amount, address underlying);
    event TokenUnwrap(address indexed from, address indexed to, uint256 amount, address underlying);
    event ContextSet(address indexed sender, bytes32 contextHash);
    event AddressRestricted(address indexed account, bool restricted, string reason);
    event BalanceFrozen(address indexed account, uint256 amount, string reason);

    error WrapperPaused();
    error AccountRestricted(address account);
    error InsufficientUnfrozenBalance(address account, uint256 available, uint256 needed);
    error PolicyManagerNotSet();
    error NotOwner(address caller);

    constructor(IERC20 underlyingToken, string memory name_, string memory symbol_, uint8 dec) {
        owner = msg.sender;
        _underlying = underlyingToken;
        _name = name_;
        _symbol = symbol_;
        _dec = dec;
    }

    // ── the ERC-20 surface, under the OZ4 remapping (the profile's version, not another) ──
    function name() external view returns (string memory) {
        return _name;
    }

    function symbol() external view returns (string memory) {
        return _symbol;
    }

    function decimals() external view returns (uint8) {
        return _dec;
    }

    function totalSupply() external view returns (uint256) {
        return _totalSupply;
    }

    function balanceOf(address a) external view returns (uint256) {
        return _balances[a];
    }

    function allowance(address o, address s) external view returns (uint256) {
        return _allowances[o][s];
    }

    function approve(address spender, uint256 value) external returns (bool) {
        _approve(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _gate(IERC20.transfer.selector, abi.encode(to, value));
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        // ONE direction only, the pack's (`PolicyWrapper.sol`, `_gate`): the context is read at the CALLER
        // (msg.sender), for `transfer` as for `transferFrom`. A third party holding an approval therefore
        // cannot consume another holder's context (aligned on 2026-10-18; before, the gating of
        // `transferFrom` read the context of `from`). An infrastructure contract (adapter, composer)
        // sets its own context before calling.
        _gate(IERC20.transferFrom.selector, abi.encode(from, to, value));
        uint256 allowed = _allowances[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= value, "ERC20: insufficient allowance");
            unchecked {
                _approve(from, msg.sender, allowed - value);
            }
        }
        _move(from, to, value);
        return true;
    }

    // ── PBM: the two UNGATED steps (the wrapper's gate to the underlying) ──
    function depositFor(address to, uint256 amount) external returns (bool) {
        address sender = msg.sender;
        require(sender != address(this), "ERC20Wrapper: wrapper can't deposit");
        _underlying.safeTransferFrom(sender, address(this), amount);
        _mint(to, amount);
        emit TokenWrap(sender, to, amount, address(_underlying));
        return true;
    }

    function withdrawTo(address to, uint256 amount) external returns (bool) {
        _burn(msg.sender, amount);
        _underlying.safeTransfer(to, amount);
        emit TokenUnwrap(msg.sender, to, amount, address(_underlying));
        return true;
    }

    function underlying() external view returns (address) {
        return address(_underlying);
    }

    // ── the Policy Manager: THE PACK'S, real (OZ4, Ownable() without argument) ──
    function setPolicyManager(address manager) external {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _manager = IPolicyManager(manager);
        IPolicyManager(manager).attach();
        emit PolicyManagerSet(manager);
    }

    function policyManager() external view returns (address) {
        return address(_manager);
    }

    function setContext(bytes calldata context) external {
        _context[msg.sender] = context;
        emit ContextSet(msg.sender, keccak256(context));
    }

    /// @notice Sets the context in TRANSIENT storage (EIP-1153): for a caller that sets then gates in the SAME
    ///         transaction (adapter, composer, return receiver). About 1.15 M less gas than `setContext` for an
    ///         attestation of ~1600 bytes (measured by OptimContextTransient.t.sol). The context disappears at the
    ///         end of the transaction; a holder that sets in one transaction and gates in the next keeps `setContext`.
    function setContextTransient(bytes calldata context) external {
        uint256 b = _transientBase(msg.sender);
        uint256 n = context.length;
        assembly ("memory-safe") {
            tstore(b, n)
            let words := div(add(n, 31), 32)
            for { let i := 0 } lt(i, words) { i := add(i, 1) } {
                tstore(add(add(b, 1), i), calldataload(add(context.offset, mul(i, 32))))
            }
        }
        emit ContextSet(msg.sender, keccak256(context));
    }

    function _transientBase(address who) private pure returns (uint256) {
        return uint256(keccak256(abi.encode("pc.ctx", who)));
    }

    /// @dev Reads and erases the transient context of `who`; empty if there is none.
    function _takeTransient(address who) private returns (bytes memory c) {
        uint256 b = _transientBase(who);
        uint256 n;
        assembly ("memory-safe") {
            n := tload(b)
        }
        if (n == 0) return c;
        c = new bytes(n);
        assembly ("memory-safe") {
            let words := div(add(n, 31), 32)
            let p := add(c, 32)
            for { let i := 0 } lt(i, words) { i := add(i, 1) } {
                mstore(add(p, mul(i, 32)), tload(add(add(b, 1), i)))
                tstore(add(add(b, 1), i), 0)
            }
            tstore(b, 0)
        }
    }

    // ── the Administrative Control (Key Feature 1), the same steps as the pack ──
    // (set-up: the roles are those of the session deployer; the pack carries AccessControl, the twin
    // does without it and keeps the same mechanics: the GATING itself is real and goes through the policies.)
    function restrict(address account, bool restricted, string calldata reason) external {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _restricted[account] = restricted;
        emit AddressRestricted(account, restricted, reason);
    }

    function isRestricted(address account) external view returns (bool) {
        return _restricted[account];
    }

    function freeze(address account, uint256 amount, string calldata reason) external {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _frozen[account] = amount;
        emit BalanceFrozen(account, amount, reason);
    }

    function frozenOf(address account) external view returns (uint256) {
        return _frozen[account];
    }

    function pause() external {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _paused = true;
    }

    function unpause() external {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _paused = false;
    }

    function paused() external view returns (bool) {
        return _paused;
    }

    // ── internal: the pack's mechanics, under the OZ4 remapping ──
    function _gate(bytes4 selector, bytes memory data) private {
        if (address(_manager) == address(0)) revert PolicyManagerNotSet();
        bytes memory context = _takeTransient(msg.sender);
        if (context.length == 0) {
            context = _context[msg.sender];
            delete _context[msg.sender];
        }
        _manager.run(IPolicyManager.Payload({selector: selector, sender: msg.sender, data: data, context: context}));
    }

    function _move(address from, address to, uint256 value) private {
        if (_paused) revert WrapperPaused();
        if (_restricted[from]) revert AccountRestricted(from);
        if (_restricted[to]) revert AccountRestricted(to);
        if (from != address(0)) {
            uint256 balance = _balances[from];
            uint256 frozen = _frozen[from];
            uint256 available = frozen >= balance ? 0 : balance - frozen;
            if (value > available) revert InsufficientUnfrozenBalance(from, available, value);
        }
        unchecked {
            _balances[from] -= value;
            _balances[to] += value;
        }
        emit Transfer(from, to, value);
    }

    function _approve(address owner, address spender, uint256 value) private {
        _allowances[owner][spender] = value;
        emit Approval(owner, spender, value);
    }

    function _mint(address to, uint256 value) private {
        unchecked {
            _totalSupply += value;
            _balances[to] += value;
        }
        emit Transfer(address(0), to, value);
    }

    function _burn(address from, uint256 value) private {
        unchecked {
            _balances[from] -= value;
            _totalSupply -= value;
        }
        emit Transfer(from, address(0), value);
    }
}
