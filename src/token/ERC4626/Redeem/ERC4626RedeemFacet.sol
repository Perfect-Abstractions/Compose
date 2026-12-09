// SPDX-License-Identifier: MIT
pragma solidity >=0.8.30;

/* Compose
 * https://compose.diamonds
 */

import "../../../libraries/MulDivMod.sol" as MulDivMod;

/**
 * @dev Minimal ERC20 interface.
 */
interface IERC20 {
    function balanceOf(address account) external view returns (uint256);

    function transfer(address to, uint256 amount) external returns (bool);
}

contract ERC4626RedeemFacet {
    /**
     * @notice Thrown when the receiver address is invalid (e.g., zero address).
     * @param _receiver The invalid receiver address.
     */
    error ERC20InvalidReceiver(address _receiver);

    /**
     * @notice Thrown when the owner of the shares is the zero address.
     * @param _sender The invalid owner address.
     */
    error ERC20InvalidSender(address _sender);

    /**
     * @notice Thrown when the number of shares is insufficient for an ERC-4626 operation.
     * @param _shares The available or calculated number of shares.
     * @param _required The minimum number of shares required.
     */
    error ERC4626InsufficientShares(uint256 _shares, uint256 _required);

    /**
     * @notice Thrown when the amount of assets is insufficient for an ERC-4626 operation.
     * @param _assets The available or calculated amount of assets.
     * @param _required The minimum amount of assets required.
     */
    error ERC4626InsufficientAssets(uint256 _assets, uint256 _required);

    /**
     * @notice Thrown when a spender tries to use more than the approved allowance.
     * @param _spender The address attempting to spend.
     * @param _allowance The current allowance granted to the spender.
     * @param _needed The amount required to complete the operation.
     */
    error ERC20InsufficientAllowance(address _spender, uint256 _allowance, uint256 _needed);

    /**
     * @notice Thrown when the specified address contains no contract bytecode.
     * @param _contractAddress The address without contract bytecode.
     */
    error ERC4626NoBytecodeAtAddress(address _contractAddress);

    /**
     * @notice Thrown when an ERC-20 token transfer fails.
     * @param _token The address of the token being transferred.
     * @param _from The address sending the tokens.
     * @param _to The address receiving the tokens.
     * @param _amount The amount of tokens being transferred.
     * @param _reason The revert data or return data indicating the failure.
     */
    error TransferFailed(address _token, address _from, address _to, uint256 _amount, bytes _reason);

    /**
     * @notice Emitted when vault shares are transferred or burned.
     * @param _from The address shares are transferred from.
     * @param _to The address receiving the shares, or the zero address for a burn.
     * @param _value The amount of shares transferred or burned.
     */
    event Transfer(address indexed _from, address indexed _to, uint256 _value);

    /**
     * @notice Emitted when shares are withdrawn (burned) from the vault in exchange for assets.
     * @param sender The address initiating the withdrawal (msg.sender)
     * @param receiver The address receiving the withdrawn assets
     * @param owner The account whose shares were burned
     * @param assets The amount of asset tokens withdrawn
     * @param shares The amount of shares burned for the withdrawal
     */
    event Withdraw(
        address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares
    );

    /**
     * @dev Virtual Assets and Virtual Shares
     *
     * VIRTUAL_ASSET and VIRTUAL_SHARE constants are used to prevent certain edge cases in the vault's math logic,
     * especially when the vault is empty. They ensure the asset-to-share conversion
     * calculations always have a minimum non-zero denominator and numerator, preventing division-by-zero errors and
     * other undesirable rounding artifacts.
     *
     * `VIRTUAL_ASSET` is a small integer, so the vault always considers itself to hold at least 1 asset.
     * `VIRTUAL_SHARE` is also a small, but higher value, so the vault always considers itself to have at least 10 shares.
     *
     * These values are added to `totalAssets` and `totalShares` in all conversion logic throughout the vault.
     */
    uint256 constant VIRTUAL_ASSET = 1;
    uint256 constant VIRTUAL_SHARE = 1e1;

    /**
     * @dev Storage position determined by the keccak256 hash of the diamond storage identifier.
     */
    bytes32 constant ERC20_STORAGE_POSITION = keccak256("erc20");

    /**
     * @dev ERC-8042 compliant storage struct for ERC20 token data.
     * @custom:storage-location erc8042:erc20
     */
    struct ERC20Storage {
        mapping(address owner => uint256 balance) balanceOf;
        uint256 totalSupply;
        mapping(address owner => mapping(address spender => uint256 allowance)) allowance;
    }

    /**
     * @notice Returns the ERC20 storage struct from the predefined diamond storage slot.
     * @dev Uses inline assembly to set the storage slot reference.
     * @return s The ERC20 storage struct reference.
     */
    function getERC20Storage() internal pure returns (ERC20Storage storage s) {
        bytes32 position = ERC20_STORAGE_POSITION;
        assembly {
            s.slot := position
        }
    }

    /**
     * @dev Storage position determined by the keccak256 hash of the diamond storage identifier.
     */
    bytes32 constant ERC4626_STORAGE_POSITION = keccak256("erc4626");

    /**
     * @dev ERC4626-specific storage layout.
     */
    struct ERC4626Storage {
        IERC20 asset;
    }

    /**
     * @notice Returns the ERC4626 storage struct from the predefined diamond storage slot.
     * @dev Uses inline assembly to set the storage slot reference.
     * @return s The ERC4626 storage struct reference.
     */
    function getERC4626Storage() internal pure returns (ERC4626Storage storage s) {
        bytes32 position = ERC4626_STORAGE_POSITION;
        assembly {
            s.slot := position
        }
    }

    /**
     * @dev Transfers assets held by the vault. Accepts ERC-20 tokens that return no data.
     * @param token The asset token to transfer.
     * @param to The address receiving the assets.
     * @param amount The amount of assets to transfer.
     */
    function safeTransfer(IERC20 token, address to, uint256 amount) internal {
        if (address(token).code.length == 0) {
            revert ERC4626NoBytecodeAtAddress(address(token));
        }
        bytes memory data = abi.encodeWithSelector(token.transfer.selector, to, amount);
        (bool success, bytes memory returndata) = address(token).call(data);
        if (!success || (returndata.length != 0 && (returndata.length < 32 || abi.decode(returndata, (uint256)) != 1)))
        {
            revert TransferFailed(address(token), address(this), to, amount, returndata);
        }
    }

    /**
     * @notice Returns the maximum number of shares that the owner can redeem.
     * @dev Returns zero if the full balance yields no assets or cannot be quoted.
     * @param owner The account whose shares can be redeemed.
     * @return maxShares The maximum number of redeemable shares.
     */
    function maxRedeem(address owner) external view returns (uint256 maxShares) {
        ERC20Storage storage erc20s = getERC20Storage();
        uint256 balance = erc20s.balanceOf[owner];
        uint256 supply = erc20s.totalSupply;
        if (owner == address(0) || balance == 0 || balance > supply || supply > type(uint256).max - VIRTUAL_SHARE) {
            return 0;
        }

        ERC4626Storage storage erc4626s = getERC4626Storage();
        address token = address(erc4626s.asset);
        bytes memory data = abi.encodeCall(IERC20.balanceOf, (address(this)));
        bool success;
        uint256 assetBalance;
        assembly ("memory-safe") {
            success := staticcall(gas(), token, add(data, 0x20), mload(data), 0x00, 0x20)
            success := and(success, iszero(lt(returndatasize(), 0x20)))
            assetBalance := mload(0x00)
        }
        if (!success || assetBalance > type(uint256).max - VIRTUAL_ASSET) return 0;

        uint256 assets = MulDivMod.mulDiv(assetBalance + VIRTUAL_ASSET, balance, supply + VIRTUAL_SHARE);
        return assets == 0 ? 0 : balance;
    }

    /**
     * @notice Returns the assets received for redeeming the given shares, rounded down.
     * @param shares The number of shares to redeem.
     * @return assets The amount of assets received.
     */
    function previewRedeem(uint256 shares) public view returns (uint256 assets) {
        ERC20Storage storage erc20s = getERC20Storage();
        ERC4626Storage storage erc4626s = getERC4626Storage();
        uint256 totalAssets = erc4626s.asset.balanceOf(address(this)) + VIRTUAL_ASSET;
        uint256 totalShares = erc20s.totalSupply + VIRTUAL_SHARE;
        return MulDivMod.mulDiv(totalAssets, shares, totalShares);
    }

    /**
     * @notice Burns exactly the requested number of shares from owner and sends assets to receiver.
     * @param shares The number of shares to redeem.
     * @param receiver The account receiving the assets.
     * @param owner The account whose shares are burned.
     * @return assets The amount of assets transferred.
     */
    function redeem(uint256 shares, address receiver, address owner) external returns (uint256 assets) {
        if (receiver == address(0)) {
            revert ERC20InvalidReceiver(receiver);
        }
        if (owner == address(0)) {
            revert ERC20InvalidSender(owner);
        }

        ERC20Storage storage erc20s = getERC20Storage();
        uint256 balance = erc20s.balanceOf[owner];
        if (balance < shares) {
            revert ERC4626InsufficientShares(balance, shares);
        }

        assets = previewRedeem(shares);
        if (assets == 0) {
            revert ERC4626InsufficientAssets(0, 1);
        }

        if (msg.sender != owner) {
            uint256 currentAllowance = erc20s.allowance[owner][msg.sender];
            if (currentAllowance < shares) {
                revert ERC20InsufficientAllowance(msg.sender, currentAllowance, shares);
            }
            if (currentAllowance != type(uint256).max) {
                erc20s.allowance[owner][msg.sender] = currentAllowance - shares;
            }
        }

        erc20s.balanceOf[owner] = balance - shares;
        erc20s.totalSupply -= shares;
        emit Transfer(owner, address(0), shares);

        ERC4626Storage storage erc4626s = getERC4626Storage();
        safeTransfer(erc4626s.asset, receiver, assets);

        emit Withdraw(msg.sender, receiver, owner, assets, shares);
        return assets;
    }

    /**
     * @notice Exports the function selectors of the ERC4626RedeemFacet.
     * @return selectors The packed redemption function selectors.
     */
    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.maxRedeem.selector, this.previewRedeem.selector, this.redeem.selector);
    }
}
