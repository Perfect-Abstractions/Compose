// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

contract StatusFacet {
    function value(uint256 input) external pure returns (uint256) {
        return input * 7 + 1;
    }

    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.value.selector);
    }
}
