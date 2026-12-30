// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/**
 * @custom:storage-location erc8042:compose.fixture.counter
 */
struct CounterStorage {
    uint256 count;
}

struct LimitStorage {
    uint256 limit;
}

/**
 * @custom:storage-location erc8042:compose.fixture.counter
 */
struct UnusedStorage {
    address owner;
}

function increment() {
    counterStorage().count++;
}

function counterStorage() pure returns (CounterStorage storage s) {
    bytes32 position = keccak256("compose.fixture.counter");
    assembly {
        s.slot := position
    }
}

function limitStorage() pure returns (LimitStorage storage s) {
    bytes32 position = keccak256("compose.fixture.limit");
    assembly {
        s.slot := position
    }
}

function unusedStorage() pure returns (UnusedStorage storage s) {
    bytes32 position = keccak256("compose.fixture.counter");
    assembly {
        s.slot := position
    }
}
