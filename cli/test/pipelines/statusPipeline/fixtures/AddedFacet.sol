// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

contract AddedFacet {
    function extraValue(uint256 input) external pure returns (uint256) {
        return input * 9;
    }

    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.extraValue.selector);
    }
}
