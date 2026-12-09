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
 * @param a First operand.
 * @param b Second operand.
 * @param denominator Divisor.
 * @return result The rounded-down quotient.
 */
function mulDiv(uint256 a, uint256 b, uint256 denominator) pure returns (uint256 result) {
    unchecked {
        if (denominator == 0) revert MulDivDivisionByZero();

        uint256 prod0;
        uint256 prod1;

        /* Recover the high word of the product from its two modular residues. */
        assembly ("memory-safe") {
            let mm := mulmod(a, b, not(0))
            prod0 := mul(a, b)
            prod1 := sub(sub(mm, prod0), lt(mm, prod0))
        }

        if (prod1 == 0) {
            assembly ("memory-safe") {
                result := div(prod0, denominator)
            }
            return result;
        }
        if (prod1 >= denominator) revert MulDivOverflow();

        /* Subtract the remainder from the 512-bit product to make the division exact. */
        assembly ("memory-safe") {
            let remainder := mulmod(a, b, denominator)
            prod1 := sub(prod1, gt(remainder, prod0))
            prod0 := sub(prod0, remainder)
        }

        /* Divide out powers of two, then shift the high word into the low word. */
        uint256 twos = (~denominator + 1) & denominator;
        assembly ("memory-safe") {
            denominator := div(denominator, twos)
            prod0 := div(prod0, twos)
            twos := add(div(sub(0, twos), twos), 1)
        }
        prod0 |= prod1 * twos;

        /* Refine the odd denominator's inverse modulo 2**256. */
        uint256 inv = (3 * denominator) ^ 2;
        inv *= 2 - denominator * inv;
        inv *= 2 - denominator * inv;
        inv *= 2 - denominator * inv;
        inv *= 2 - denominator * inv;
        inv *= 2 - denominator * inv;
        inv *= 2 - denominator * inv;

        return prod0 * inv;
    }
}

/**
 * @notice Returns the full-precision result of a * b / denominator, rounded up.
 * @param a First operand.
 * @param b Second operand.
 * @param denominator Divisor.
 * @param useCustomOverflow Whether rounding overflow reverts with MulDivOverflow instead of an arithmetic panic.
 * @return result The rounded-up quotient.
 */
function mulDivRoundingUp(uint256 a, uint256 b, uint256 denominator, bool useCustomOverflow)
    pure
    returns (uint256 result)
{
    result = mulDiv(a, b, denominator);
    if (mulmod(a, b, denominator) != 0) {
        if (useCustomOverflow && result == type(uint256).max) revert MulDivOverflow();
        result++;
    }
}

/**
 * @notice Returns the full-precision result of a * b / denominator, rounded up.
 * @param a First operand.
 * @param b Second operand.
 * @param denominator Divisor.
 * @return result The rounded-up quotient.
 */
function mulDivRoundingUp(uint256 a, uint256 b, uint256 denominator) pure returns (uint256 result) {
    return mulDivRoundingUp(a, b, denominator, true);
}
