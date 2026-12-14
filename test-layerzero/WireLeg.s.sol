// SPDX-License-Identifier: AGPL-3.0
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";

/// @dev The minimal OApp surface needed to link two ComplianceOFTAdapter contracts: declare the
///      remote peer (its EID -> its address as bytes32). setPeer is onlyOwner (owner = the deployer).
interface IOAppCore {
    function setPeer(uint32 eid, bytes32 peer) external;
    function peers(uint32 eid) external view returns (bytes32);
}

/// @title WireLeg
/// @notice Links, on one chain, the local ComplianceOFTAdapter to its remote peer over LayerZero
///         (`setPeer(remoteEid, remoteAdapter)`). To be played once per chain: on Sepolia to point to
///         Arbitrum, then on Arbitrum to point to Sepolia. The execution options (lzReceive /
///         compose gas) are supplied by the sender in the SendParam at send time; here only the peer is set.
contract WireLeg is Script {
    function run() external {
        address localAdapter = vm.envAddress("LOCAL_ADAPTER");
        uint32 remoteEid = uint32(vm.envUint("REMOTE_EID"));
        address remoteAdapter = vm.envAddress("REMOTE_ADAPTER");
        bytes32 peer = bytes32(uint256(uint160(remoteAdapter)));

        vm.startBroadcast();
        IOAppCore(localAdapter).setPeer(remoteEid, peer);
        vm.stopBroadcast();

        bytes32 got = IOAppCore(localAdapter).peers(remoteEid);
        console2.log("localAdapter ", localAdapter);
        console2.log("remoteEid    ", remoteEid);
        console2.log("remoteAdapter", remoteAdapter);
        console2.log("peer set OK  ", got == peer);
    }
}
