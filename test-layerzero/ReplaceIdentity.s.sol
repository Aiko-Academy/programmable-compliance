// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {AtelierIds, AtelierCreds} from "./AtelierPolicies.sol";

/// Both registries carry an immutable owner().
interface IRegistryOwner {
    function owner() external view returns (address);
}

/// @title ReplaceIdentity
/// @notice Moves the identity entry of a corridor party's wallet to the party's demo LEI, in the reused identity and
///         KYB registries (AtelierIds, AtelierCreds): the payer (fi-fr-payeur) on Ethereum Sepolia, the beneficiary
///         (fi-sg1-beneficiaire) on Arbitrum Sepolia. Plan R2b-5, runbook steps identity-source and identity-dest.
///
///         Read, never typed: the demo LEI from vlei/sorties/parties/<party>.json `.lei` (20 capitals and digits); the
///         wallet from vlei/sorties/liaisons/<party>-<chainId>.json `.statement.address`, whose `.statement.chainId`
///         must be the chain; the old ccid through getIdentity(wallet); the old KYB credential from AtelierCreds
///         storage, which has no getter for it.
///
///         Writes, signed by SIGNER, each only if it has not already happened, in this order:
///         1. registerCredential(ccidOf(demo), KYB, expiresAt, data), a copy of the old ccid's KYB credential;
///         2. registerCredential(oldCcid, KYB, 1, ""): the old credential reads invalid;
///         3. registerIdentity(wallet, demo), last.
///         AtelierIds has no events: once the identity is overwritten, the old ccid can no longer be read. With the
///         overwrite last, a broadcast stopped midway is finished by a rerun from chain state alone, and a wallet
///         already under ccidOf(demo) means the three writes are done: the rerun makes no call.
///
///         Every refusal comes before any write, with its reason. The script prints addresses and hashes only. What it
///         cannot undo: the earlier registration transactions keep the old values in their calldata, in the chain's
///         history.
///
///         Env, all required, no default, each checked with vm.envExists, read with vm.envString and parsed in plain
///         Solidity (0x and 40 hex digits): SIGNER (the owner of both registries, the previous deployer), ACCOUNT (the
///         tracker's party address), IDENTITY_REGISTRY and KYB_REGISTRY (the pin's IDS_SRC and CREDS_SRC on Sepolia,
///         IDS_DST and CREDS_DST on Arbitrum Sepolia). An unset or empty variable, or one that is not an address, is
///         refused, naming it and never quoting its value.
///         Reached through test-layerzero/run-step.mjs.
contract ReplaceIdentity is Script {
    /// The KYB credential type.
    bytes32 internal constant KYB = keccak256("KYB");
    /// An expiry in the past: AtelierCreds.isValid reads a credential invalid when expiresAt != 0 and expiresAt <= now.
    uint40 internal constant INVALIDATED_EXPIRY = 1;

    struct Entry {
        address wallet;
        bytes20 demo;
        bytes32 oldCcid;
        bytes32 demoCcid;
        /// The old ccid's KYB credential, as stored: word 0 (exists, expiresAt) and word 1 (short data).
        uint256 oldWord0;
        uint256 oldWord1;
        /// Write 1 has happened: the demo ccid holds a KYB credential.
        bool copied;
        /// Write 2 has happened: the old credential reads (exists, expiresAt 1, empty data).
        bool invalidated;
    }

    function run() external {
        string memory party = _partyOf(block.chainid);
        address signer = _envAddress("SIGNER");
        address account = _envAddress("ACCOUNT");
        AtelierIds ids = AtelierIds(_registry("IDENTITY_REGISTRY"));
        AtelierCreds kyb = AtelierCreds(_registry("KYB_REGISTRY"));

        Entry memory e;
        e.demo = _demoLei(party);
        e.wallet = _wallet(party);
        require(
            e.wallet == account,
            string.concat(
                "ReplaceIdentity: ACCOUNT ",
                vm.toString(account),
                " is not the binding's wallet ",
                vm.toString(e.wallet)
            )
        );
        _requireOwner(address(ids), "IDENTITY_REGISTRY", signer);
        _requireOwner(address(kyb), "KYB_REGISTRY", signer);

        e.oldCcid = ids.getIdentity(e.wallet);
        e.demoCcid = ids.ccidOf(e.demo);
        console2.log("chain                 ", block.chainid);
        console2.log("wallet (ACCOUNT)      ", e.wallet);
        console2.log("IDENTITY_REGISTRY     ", address(ids));
        console2.log("KYB_REGISTRY          ", address(kyb));
        console2.log("ccid of the wallet    ", vm.toString(e.oldCcid));
        console2.log("ccidOf(demo)          ", vm.toString(e.demoCcid));
        if (e.oldCcid == e.demoCcid) {
            console2.log("the wallet is already under ccidOf(demo): the three writes are done, nothing to write");
            return;
        }

        _readCredentials(kyb, e);
        console2.log("write 1, demo credential", e.copied ? "done before" : "to write");
        console2.log("write 2, old invalidated", e.invalidated ? "done before" : "to write");
        console2.log("write 3, identity       ", "to write");

        vm.startBroadcast(signer);
        if (!e.copied) kyb.registerCredential(e.demoCcid, KYB, uint40(e.oldWord0 >> 8), _shortData(e.oldWord1));
        if (!e.invalidated) kyb.registerCredential(e.oldCcid, KYB, INVALIDATED_EXPIRY, "");
        ids.registerIdentity(e.wallet, e.demo);
        vm.stopBroadcast();

        console2.log("ccid of the wallet now", vm.toString(ids.getIdentity(e.wallet)));
        console2.log("demo credential valid ", kyb.isValid(e.demoCcid, KYB));
        console2.log("old credential valid  ", kyb.isValid(e.oldCcid, KYB));
    }

    /// Reads the old and the demo KYB credentials from storage and decides writes 1 and 2. Refuses, before any write:
    /// a wallet with no identity, an old ccid with no KYB credential, old data in long form, a demo credential that is
    /// not a copy of the old one, and an old credential already invalidated while the demo ccid holds none.
    function _readCredentials(AtelierCreds kyb, Entry memory e) private view {
        require(e.oldCcid != bytes32(0), "ReplaceIdentity: the wallet has no identity in IDENTITY_REGISTRY");
        bytes32 oldSlot = _kybSlot(e.oldCcid);
        e.oldWord0 = uint256(vm.load(address(kyb), oldSlot));
        e.oldWord1 = uint256(vm.load(address(kyb), bytes32(uint256(oldSlot) + 1)));
        require(
            uint8(e.oldWord0) == 1,
            "ReplaceIdentity: the old ccid has no KYB credential in KYB_REGISTRY (its exists byte is not 1)"
        );
        e.invalidated = e.oldWord0 == ((uint256(INVALIDATED_EXPIRY) << 8) | 1) && e.oldWord1 == 0;

        bytes32 demoSlot = _kybSlot(e.demoCcid);
        uint256 demoWord0 = uint256(vm.load(address(kyb), demoSlot));
        e.copied = uint8(demoWord0) == 1;

        if (e.invalidated) {
            require(
                e.copied,
                "ReplaceIdentity: the old KYB credential is already invalidated and ccidOf(demo) holds none: the copy's source is lost"
            );
            return;
        }
        require(
            e.oldWord1 & 1 == 0,
            "ReplaceIdentity: the old KYB credential's data is in long form (32 bytes or more): refused, only short data is copied"
        );
        if (e.copied) {
            uint256 demoWord1 = uint256(vm.load(address(kyb), bytes32(uint256(demoSlot) + 1)));
            require(
                demoWord0 == e.oldWord0 && demoWord1 == e.oldWord1,
                "ReplaceIdentity: ccidOf(demo) already holds a KYB credential that is not a copy of the old one"
            );
        }
    }

    /// The party of a chain; any other chain is refused.
    function _partyOf(uint256 chainId) private pure returns (string memory) {
        if (chainId == 11155111) return "fi-fr-payeur";
        if (chainId == 421614) return "fi-sg1-beneficiaire";
        revert(
            string.concat(
                "ReplaceIdentity: no party for chain ",
                vm.toString(chainId),
                " (Ethereum Sepolia 11155111 or Arbitrum Sepolia 421614 only)"
            )
        );
    }

    /// The party's demo LEI: 20 capitals and digits, as the identity registry's bytes20.
    function _demoLei(string memory party) private view returns (bytes20) {
        string memory file = string.concat("vlei/sorties/parties/", party, ".json");
        bytes memory lei = bytes(vm.parseJsonString(vm.readFile(file), ".lei"));
        require(lei.length == 20, string.concat("ReplaceIdentity: the .lei of ", file, " is not 20 characters"));
        for (uint256 i; i < 20; ++i) {
            bytes1 c = lei[i];
            require(
                (c >= "0" && c <= "9") || (c >= "A" && c <= "Z"),
                string.concat("ReplaceIdentity: the .lei of ", file, " is not made of capitals and digits")
            );
        }
        return bytes20(lei);
    }

    /// The party's wallet on this chain, from its binding file, which must bind this chain.
    function _wallet(string memory party) private view returns (address) {
        string memory chain = vm.toString(block.chainid);
        string memory file = string.concat("vlei/sorties/liaisons/", party, "-", chain, ".json");
        string memory binding = vm.readFile(file);
        require(
            vm.parseJsonUint(binding, ".statement.chainId") == block.chainid,
            string.concat("ReplaceIdentity: ", file, " does not bind chain ", chain)
        );
        return vm.parseJsonAddress(binding, ".statement.address");
    }

    function _requireOwner(address registry, string memory name, address signer) private view {
        address owner = IRegistryOwner(registry).owner();
        require(
            owner == signer,
            string.concat(
                "ReplaceIdentity: SIGNER ", vm.toString(signer), " is not ", name, ".owner() ", vm.toString(owner)
            )
        );
    }

    /// A registry address from the environment, which must hold code on this chain.
    function _registry(string memory name) private view returns (address registry) {
        registry = _envAddress(name);
        require(
            registry.code.length != 0,
            string.concat("ReplaceIdentity: ", name, " ", vm.toString(registry), " has no code on this chain")
        );
    }

    /// A required address from the environment, no default: unset (vm.envExists, which also reads a value that is not
    /// valid UTF-8 as unset) or empty, it is refused naming it. Its text is parsed in plain Solidity, 0x and 40 hex
    /// digits: forge prints the argument of any non-env cheatcode in a failed run's trace, and vm.envAddress's parse
    /// error quotes a value with an escaped character (a trailing carriage return) and takes 40 hex digits without 0x.
    function _envAddress(string memory name) private view returns (address) {
        bytes memory value;
        if (vm.envExists(name)) value = bytes(vm.envString(name));
        require(value.length != 0, string.concat("ReplaceIdentity: ", name, " is required, no default"));
        bool ok = value.length == 42 && value[0] == "0" && value[1] == "x";
        uint160 v;
        for (uint256 i = 2; ok && i < 42; ++i) {
            uint8 c = uint8(value[i]);
            uint8 digit;
            if (c >= 0x30 && c <= 0x39) digit = c - 0x30; // 0-9
            else if (c >= 0x61 && c <= 0x66) digit = c - 0x57; // a-f
            else if (c >= 0x41 && c <= 0x46) digit = c - 0x37; // A-F
            else ok = false;
            v = (v << 4) | digit;
        }
        require(
            ok,
            string.concat(
                "ReplaceIdentity: ", name, " is not an address (0x and 40 hex digits; its value is not printed)"
            )
        );
        return address(v);
    }

    /// The slot of word 0 of AtelierCreds._credentials[ccid][KYB] (its only state variable, slot 0).
    function _kybSlot(bytes32 ccid) private pure returns (bytes32) {
        return keccak256(abi.encode(KYB, keccak256(abi.encode(ccid, uint256(0)))));
    }

    /// The bytes of a short-form `bytes` word: left aligned, the low byte holds twice the length.
    function _shortData(uint256 word1) private pure returns (bytes memory out) {
        out = new bytes((word1 & 0xff) / 2);
        for (uint256 i; i < out.length; ++i) {
            out[i] = bytes32(word1)[i];
        }
    }
}
