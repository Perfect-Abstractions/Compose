// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@perfect-abstractions/compose/diamond/DiamondMod.sol" as DiamondMod;
import "@perfect-abstractions/compose/access/Owner/Data/OwnerDataMod.sol" as OwnerDataMod;
import {DiamondInspectFacet} from "@perfect-abstractions/compose/diamond/DiamondInspectFacet.sol";
import {DiamondUpgradeFacet} from "@perfect-abstractions/compose/diamond/DiamondUpgradeFacet.sol";

function counterStorage() pure returns (CounterFacet.CounterStorage storage s) {
    bytes32 slot = keccak256("compose.preview.counter");
    assembly {
        s.slot := slot
    }
}

contract CounterFacet {
    /**
     * @custom:storage-location erc8042:compose.preview.counter
     */
    struct CounterStorage {
        uint256 value;
    }

    function setValue(uint256 _value) external {
        counterStorage().value = _value;
    }

    function getValue() external view returns (uint256) {
        return counterStorage().value;
    }

    function obsolete() external pure returns (uint256) {
        return 1;
    }

    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.setValue.selector, this.getValue.selector, this.obsolete.selector);
    }
}

contract CounterFacetV2 {
    function setValue(uint256 _value) external {
        counterStorage().value = _value + 1;
    }

    function getValue() external view returns (uint256) {
        return counterStorage().value;
    }

    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.setValue.selector, this.getValue.selector);
    }
}

contract AddedFacet {
    function newFunction() external pure returns (uint256) {
        return 42;
    }

    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.newFunction.selector);
    }
}

contract SplitWriterFacet {
    function setValue(uint256 _value) external {
        counterStorage().value = _value;
    }

    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.setValue.selector);
    }
}

contract SplitReaderFacet {
    function getValue() external view returns (uint256) {
        return counterStorage().value;
    }

    function obsolete() external pure returns (uint256) {
        return 1;
    }

    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.getValue.selector, this.obsolete.selector);
    }
}

contract IncompatibleFacet {
    /**
     * @custom:storage-location erc8042:compose.preview.counter
     */
    struct IncompatibleStorage {
        address value;
    }

    function badWrite(address _value) external {
        bytes32 slot = keccak256("compose.preview.counter");
        IncompatibleStorage storage s;
        assembly {
            s.slot := slot
        }
        s.value = _value;
    }

    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.badWrite.selector);
    }
}

contract PreviewDiamond {
    function initialize(address[] memory _facets) external {
        DiamondMod.addFacets(_facets);
        OwnerDataMod.setContractOwner(msg.sender);
    }

    fallback() external payable {
        DiamondMod.diamondFallback();
    }

    receive() external payable {}
}
