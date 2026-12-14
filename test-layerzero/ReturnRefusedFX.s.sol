// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {OptionsBuilder} from "@layerzerolabs/lz-evm-oapp-v2/contracts/oapp/libs/OptionsBuilder.sol";
import {ComplianceTypes} from "../contracts/interfaces/ComplianceTypes.sol";
import {ArrivalComposerFX} from "./ArrivalComposerFX.sol";

/// @title ReturnRefusedFX
/// @notice Sends back to the source (Sepolia) the wEURX of a refused delivery, on Arbitrum Sepolia: calls
///         `ArrivalComposerFX.returnToSource(guid, ...)` as the operator (the broadcasting key is that of the composer's
///         `RETURN_OPERATOR`, the deployer; the payer needs no native gas on Arbitrum).
///         Two attestations are signed here, off-chain, with the key of the demonstration node:
///           - the debit of the wEURX at arrival (composer to arrival adapter, gated arrival leg);
///           - the return leg at the source (receiver to payer, source wEURX), carried by the compose payload.
///         The amount and the payer are read from the refusal record (`refusals(guid)`), never from a variable.
///         Gas on Sepolia (measured on 2026-10-17): the source adapter's `lzReceive` needs 919,673 (estimated;
///         881,388 consumed) and an `lzReceive` capped at 500,000 dies without a reason (empty revert, `LzReceiveAlert`,
///         message INFLIGHT): the default values are 1,500,000, and 6,000,000 for `lzCompose` (0.89 M consumed
///         in the case that succeeded; a trial at 2.5 M ran out of gas in the source wrapper's `setContext`,
///         an unexplained gap). A packet that goes stale quickly can be executed by hand on the endpoint
///         (`lzReceive`, then `lzCompose`: permissionless), with these margins.
///         The return leg attestation lives `ttl` seconds (300 + 60 of tolerance) from its signature: if the
///         LayerZero delivery exceeds that delay, the delivery stays pending at the receiver and is settled with
///         `ClaimReturnFX`. Env: GUID, COMPOSER_ARBITRUM_FX, RETURN_RECEIVER, WRAP_EUR, WRAP_SRC, RECV_ADAPTER_EUR,
///         SEAL_DST, SEAL_SRC, NODE_DEMO_KEY (read by name, never printed). Arbitrum: no `--legacy`.
contract ReturnRefusedFX is Script {
    using OptionsBuilder for bytes;

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant NAME_HASH = keccak256("InstitutionSig");
    bytes32 private constant VERSION_HASH = keccak256("1");
    bytes32 private constant SIG_TYPEHASH = keccak256(
        "InstitutionSignature(bytes16 uetr,string checkCode,bool verdict,bytes32 canonicalDataHash,bytes32 policyRef,uint256 timestamp)"
    );
    bytes32 private constant BINDING_DOMAIN = keccak256("LegBinding/v2");
    bytes32 private constant ORG = keccak256("node");

    string[] internal codes;
    bytes16 internal uetr;
    uint256 internal nodeKey;
    address internal signer;
    uint256 internal ts;

    function run() external {
        nodeKey = vm.envUint("NODE_DEMO_KEY");
        signer = vm.addr(nodeKey);
        ts = block.timestamp;
        ArrivalComposerFX composer = ArrivalComposerFX(vm.envAddress("COMPOSER_ARBITRUM_FX"));
        bytes32 guid = vm.envBytes32("GUID");
        (address payer,, uint8 state, uint256 amount) = composer.refusals(guid);
        require(state == composer.STATE_REFUSED(), "ReturnRefusedFX: this guid is not a refusal to return");
        uetr = bytes16(keccak256(abi.encodePacked("return", guid, block.timestamp)));
        codes.push("customer-due-diligence");
        codes.push("sanctions-screening");
        codes.push("transaction-threshold");

        address receiver = vm.envAddress("RETURN_RECEIVER");
        ArrivalComposerFX.ReturnArgs memory a = ArrivalComposerFX.ReturnArgs({
            debitAttestation: _attestation(
                address(composer), vm.envAddress("RECV_ADAPTER_EUR"), vm.envAddress("WRAP_EUR"), amount, 421614, vm.envAddress("SEAL_DST")
            ),
            creditAttestation: _attestation(receiver, payer, vm.envAddress("WRAP_SRC"), amount, 11155111, vm.envAddress("SEAL_SRC")),
            extraOptions: OptionsBuilder.newOptions()
                // Compose gas 9 M (cause measured on 2026-10-17, replay of the failed transaction on a fork of
                // Sepolia at block 11934268): a sender's first setContext writes ~50 new words in the source
                // wrapper; setContext alone requires ~5.0 M of gas (estimateGas 5,040,655), that is ~100,000 per new word.
                // The replay of the whole compose is OutOfGas at 2.5 M and 3.5 M, and passes at 7 M; 6 M would be too tight.
                // Unexplained residue: the "used" gas reported by the successful replay is 0.89 M, well below what
                // setContext requires as a limit (state gas accounting of this network?). The margin is therefore taken
                // on the limit, not on the reported gas.
                .addExecutorLzReceiveOption(uint128(vm.envOr("RETURN_RECEIVE_GAS", uint256(1_500_000))), 0)
                .addExecutorLzComposeOption(0, uint128(vm.envOr("RETURN_COMPOSE_GAS", uint256(9_000_000))), 0)
        });
        uint256 fee = composer.quoteReturn(guid, a);

        console2.log("chainid (must be 421614)     ", block.chainid);
        console2.log("composer                     ", address(composer));
        console2.log("original payer (recorded)    ", payer);
        console2.log("amount to return (LD)        ", amount);
        console2.log("return receiver (source)     ", receiver);
        console2.log("native LZ fee (wei)          ", fee);

        vm.startBroadcast();
        composer.returnToSource{value: fee}(guid, a);
        vm.stopBroadcast();
        console2.log("return broadcast (or simulated). At the source: the payer's wEURX = +amount, once the packet is delivered.");
    }

    function _attestation(address from, address to, address asset, uint256 legAmount, uint256 chainId_, address seal)
        internal
        view
        returns (bytes memory)
    {
        ComplianceTypes.AttestationItem[] memory items = new ComplianceTypes.AttestationItem[](3);
        for (uint256 i; i < 3; ++i) {
            items[i] = _item(chainId_, seal, codes[i], from, to, asset, legAmount);
        }
        return abi.encode(items);
    }

    function _item(
        uint256 chainId_,
        address seal,
        string memory code,
        address from,
        address to,
        address asset,
        uint256 legAmount
    ) internal view returns (ComplianceTypes.AttestationItem memory it) {
        bytes32 cdh = keccak256(abi.encode(BINDING_DOMAIN, uetr, from, to, legAmount, asset, code));
        bytes32 domainSep = keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, chainId_, seal));
        bytes32 structHash = keccak256(abi.encode(SIG_TYPEHASH, uetr, keccak256(bytes(code)), true, cdh, bytes32(0), ts));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(nodeKey, keccak256(abi.encodePacked(hex"1901", domainSep, structHash)));
        it.kind = ComplianceTypes.KIND_INSTITUTION;
        it.orgId = ORG;
        it.sig = ComplianceTypes.CheckResult(uetr, code, true, cdh, bytes32(0), ts);
        it.r = r;
        it.s = s;
        it.qx = bytes32(uint256(uint160(signer)));
        it.qy = bytes32(uint256(v));
    }
}
