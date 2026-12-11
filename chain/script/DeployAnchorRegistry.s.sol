// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AnchorRegistry} from "../src/AnchorRegistry.sol";

contract DeployAnchorRegistry is Script {
    function run() external returns (AnchorRegistry registry) {
        vm.startBroadcast();
        registry = new AnchorRegistry();
        vm.stopBroadcast();

        console2.log("AnchorRegistry deployed at:", address(registry));
    }
}
