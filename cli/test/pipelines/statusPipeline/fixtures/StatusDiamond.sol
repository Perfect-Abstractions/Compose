// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@perfect-abstractions/compose/diamond/DiamondMod.sol" as DiamondMod;
import "@perfect-abstractions/compose/diamond/DiamondUpgradeMod.sol" as DiamondUpgradeMod;
import {DiamondInspectFacet} from "@perfect-abstractions/compose/diamond/DiamondInspectFacet.sol";

contract StatusDiamond {
    function initialize(address[] memory facets) external {
        DiamondMod.addFacets(facets);
    }

    function updateTestFacets(address[] calldata added, address[] calldata removed) external {
        DiamondUpgradeMod.removeFacets(removed);
        DiamondUpgradeMod.addFacets(added);
    }

    fallback() external payable {
        DiamondMod.diamondFallback();
    }

    receive() external payable {}
}
