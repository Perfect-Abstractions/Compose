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
    /**
     * @notice Returns the account's asset balance.
     * @param _account The account to check.
     * @return The account balance.
     */
    function balanceOf(address _account) external view returns (uint256);

    /**
     * @notice Transfers asset tokens.
     * @param _to The account receiving the tokens.
     * @param _amount The amount of tokens to transfer.
     * @return Whether the transfer succeeded.
     */
    function transfer(address _to, uint256 _amount) external returns (bool);
}

contract ERC4626WithdrawFacet {
    /**
     * @notice Thrown when the receiver address is invalid (e.g., zero address).
     * @param _receiver The invalid receiver address.
     */
    error ERC20InvalidReceiver(address _receiver);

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
     * @param _sender The address initiating the withdrawal (msg.sender)
     * @param _receiver The address receiving the withdrawn assets
     * @param _owner The account whose shares were burned
     * @param _assets The amount of asset tokens withdrawn
     * @param _shares The amount of shares burned for the withdrawal
     */
    event Withdraw(
        address indexed _sender, address indexed _receiver, address indexed _owner, uint256 _assets, uint256 _shares
    );

    /**
     * @dev Virtual Assets and Virtual Shares
     *
     * VIRTUAL_ASSET and VIRTUAL_SHARE constants are used to prevent certain edge cases in the vault's math logic,
     * especially when the vault is empty. They ensure the asset-to-share conversion
     * calculations always have a minimum non-zero denominator and numerator, preventing division-by-zero errors and
     * other undesirable rounding artifacts.
     *
     * The conversion math adds 1 asset base unit and 10 share base units as virtual balances.
     *
     * These values are added to `totalAssets` and `totalShares` in all conversion logic throughout the vault.
     */
    uint256 constant VIRTUAL_ASSET = 1;

    /**
     * @dev An empty vault quotes 10 share base units per asset base unit.
     * Set ERC20 share metadata decimals to the asset decimals plus one for an initial 1:1 human-readable rate.
     */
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
     * @custom:storage-location erc8042:erc4626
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
     * @param _token The asset token to transfer.
     * @param _to The address receiving the assets.
     * @param _amount The amount of assets to transfer.
     */
    function safeTransfer(IERC20 _token, address _to, uint256 _amount) internal {
        if (address(_token).code.length == 0) {
            revert ERC4626NoBytecodeAtAddress(address(_token));
        }
        bytes memory data = abi.encodeWithSelector(_token.transfer.selector, _to, _amount);
        (bool success, bytes memory returndata) = address(_token).call(data);
        if (!success || (returndata.length != 0 && (returndata.length < 32 || abi.decode(returndata, (uint256)) != 1)))
        {
            revert TransferFailed(address(_token), address(this), _to, _amount, returndata);
        }
    }

    /**
     * @notice Returns the maximum amount of assets that can be withdrawn for the given owner.
     * @param _owner The address to check withdrawable assets for
     * @return maxAssets Max withdrawable amount in asset tokens for the owner
     */
    function maxWithdraw(address _owner) external view returns (uint256 maxAssets) {
        ERC20Storage storage erc20s = getERC20Storage();
        uint256 balance = erc20s.balanceOf[_owner];
        ERC4626Storage storage erc4626s = getERC4626Storage();
        uint256 totalAssets_ = erc4626s.asset.balanceOf(address(this)) + VIRTUAL_ASSET;
        uint256 totalShares_ = erc20s.totalSupply + VIRTUAL_SHARE;
        maxAssets = MulDivMod.mulDiv(totalAssets_, balance, totalShares_);
        return maxAssets;
    }

    /**
     * @notice Returns the number of shares that must be burned to withdraw `assets`, rounded up.
     * @param _assets Amount of asset tokens to be withdrawn
     * @return shares Shares required to burn for withdrawal
     */
    function previewWithdraw(uint256 _assets) external view returns (uint256 shares) {
        ERC20Storage storage erc20s = getERC20Storage();
        uint256 totalShares_ = erc20s.totalSupply + VIRTUAL_SHARE;
        ERC4626Storage storage erc4626s = getERC4626Storage();
        uint256 totalAssets_ = erc4626s.asset.balanceOf(address(this)) + VIRTUAL_ASSET;
        shares = MulDivMod.mulDivRoundingUp(totalShares_, _assets, totalAssets_);
        return shares;
    }

    /**
     * @notice Burns shares from owner to withdraw assets to receiver.
     * @param _assets Amount of assets to withdraw.
     * @param _receiver Address to receive assets.
     * @param _owner Address whose shares are burned.
     * @return shares Amount of shares burned.
     */
    function withdraw(uint256 _assets, address _receiver, address _owner) external returns (uint256 shares) {
        if (_receiver == address(0)) {
            revert ERC20InvalidReceiver(_receiver);
        }
        if (_owner == address(0)) {
            revert ERC20InvalidReceiver(_owner);
        }

        ERC20Storage storage erc20s = getERC20Storage();
        ERC4626Storage storage erc4626s = getERC4626Storage();

        uint256 balance = erc20s.balanceOf[_owner];
        uint256 totalAssets_ = erc4626s.asset.balanceOf(address(this)) + VIRTUAL_ASSET;
        uint256 totalShares_ = erc20s.totalSupply + VIRTUAL_SHARE;
        uint256 maxWithdrawVal = MulDivMod.mulDiv(totalAssets_, balance, totalShares_);
        if (_assets > maxWithdrawVal) {
            revert ERC4626InsufficientAssets(maxWithdrawVal, _assets);
        }

        shares = MulDivMod.mulDivRoundingUp(totalShares_, _assets, totalAssets_);
        if (shares == 0) {
            revert ERC4626InsufficientShares(0, 1);
        }

        if (msg.sender != _owner) {
            uint256 currentAllowance = erc20s.allowance[_owner][msg.sender];
            if (currentAllowance < shares) {
                revert ERC20InsufficientAllowance(msg.sender, currentAllowance, shares);
            }
            if (currentAllowance != type(uint256).max) {
                erc20s.allowance[_owner][msg.sender] = currentAllowance - shares;
            }
        }
        erc20s.balanceOf[_owner] -= shares;
        erc20s.totalSupply -= shares;
        emit Transfer(_owner, address(0), shares);

        safeTransfer(erc4626s.asset, _receiver, _assets);

        emit Withdraw(msg.sender, _receiver, _owner, _assets, shares);
        return shares;
    }

    /**
     * @notice Exports the function selectors of the ERC4626WithdrawFacet.
     * @return selectors The packed withdrawal function selectors.
     */
    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.maxWithdraw.selector, this.previewWithdraw.selector, this.withdraw.selector);
    }
}
