// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "./CounterMod.sol" as Counter;

contract ModFacet {
    function increment() external {
        if (Counter.limitStorage().limit > 0) {
            Counter.increment();
            Counter.increment();
        }
    }

    function exportSelectors() external pure returns (bytes4[] memory selectors) {
        selectors = new bytes4[](1);
        selectors[0] = this.increment.selector;
    }
}
