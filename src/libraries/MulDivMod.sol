// SPDX-License-Identifier: MIT
pragma solidity >=0.8.30;

/* Compose
 * https://compose.diamonds
 */

/**
 * @notice Thrown when the denominator is zero.
 */
error MulDivDivisionByZero();

/**
 * @notice Thrown when the result does not fit in a uint256.
 */
error MulDivOverflow();

/**
 * @notice Returns the full-precision result of a * b / denominator, rounded down.
 * @dev Uses a 512-bit intermediate product. Based on https://xn--2-umb.com/21/muldiv/.
 * Recovers the high product word from modular residues and subtracts the remainder to make division exact.
 * Divides out powers of two, shifts the high word into the low word, then computes the odd denominator's inverse.
 * @param _a First operand.
 * @param _b Second operand.
 * @param _denominator Divisor.
 * @return result The rounded-down quotient.
 */
function mulDiv(uint256 _a, uint256 _b, uint256 _denominator) pure returns (uint256 result) {
    unchecked {
        if (_denominator == 0) {
            revert MulDivDivisionByZero();
        }

        uint256 prod0;
        uint256 prod1;

        assembly ("memory-safe") {
            let mm := mulmod(_a, _b, not(0))
            prod0 := mul(_a, _b)
            prod1 := sub(sub(mm, prod0), lt(mm, prod0))
        }

        if (prod1 == 0) {
            assembly ("memory-safe") {
                result := div(prod0, _denominator)
            }
            return result;
        }
        if (prod1 >= _denominator) {
            revert MulDivOverflow();
        }

        assembly ("memory-safe") {
            let remainder := mulmod(_a, _b, _denominator)
            prod1 := sub(prod1, gt(remainder, prod0))
            prod0 := sub(prod0, remainder)
        }

        uint256 twos = (~_denominator + 1) & _denominator;
        assembly ("memory-safe") {
            _denominator := div(_denominator, twos)
            prod0 := div(prod0, twos)
            twos := add(div(sub(0, twos), twos), 1)
        }
        prod0 |= prod1 * twos;

        uint256 inv = (3 * _denominator) ^ 2;
        inv *= 2 - _denominator * inv;
        inv *= 2 - _denominator * inv;
        inv *= 2 - _denominator * inv;
        inv *= 2 - _denominator * inv;
        inv *= 2 - _denominator * inv;
        inv *= 2 - _denominator * inv;

        return prod0 * inv;
    }
}

/**
 * @notice Returns the full-precision result of a * b / denominator, rounded up.
 * @param _a First operand.
 * @param _b Second operand.
 * @param _denominator Divisor.
 * @return result The rounded-up quotient.
 */
function mulDivRoundingUp(uint256 _a, uint256 _b, uint256 _denominator) pure returns (uint256 result) {
    result = mulDiv(_a, _b, _denominator);
    if (mulmod(_a, _b, _denominator) != 0) {
        if (result == type(uint256).max) {
            revert MulDivOverflow();
        }
        result++;
    }
}
