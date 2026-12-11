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
     * @notice Transfers asset tokens from a specified account.
     * @param _from The account sending the tokens.
     * @param _to The account receiving the tokens.
     * @param _amount The amount of tokens to transfer.
     * @return Whether the transfer succeeded.
     */
    function transferFrom(address _from, address _to, uint256 _amount) external returns (bool);
}

contract ERC4626DepositFacet {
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
     * @notice Emitted when vault shares are transferred or minted.
     * @param _from The address shares are transferred from, or the zero address for a mint.
     * @param _to The address receiving the shares.
     * @param _value The amount of shares transferred or minted.
     */
    event Transfer(address indexed _from, address indexed _to, uint256 _value);

    /**
     * @notice Emitted when assets are deposited into the vault and corresponding shares issued.
     * @param _sender The address initiating the deposit (msg.sender)
     * @param _owner The account that will receive the shares
     * @param _assets The amount of asset tokens deposited
     * @param _shares The amount of vault shares minted
     */
    event Deposit(address indexed _sender, address indexed _owner, uint256 _assets, uint256 _shares);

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
     * @dev Safely calls IERC20.transferFrom accounting for non-standard ERC20s.
     * @param _token Token to transfer
     * @param _from Source address
     * @param _to Target address
     * @param _amount Value to transfer
     */
    function safeTransferFrom(IERC20 _token, address _from, address _to, uint256 _amount) internal {
        if (address(_token).code.length == 0) {
            revert ERC4626NoBytecodeAtAddress(address(_token));
        }
        bytes memory data = abi.encodeWithSelector(_token.transferFrom.selector, _from, _to, _amount);
        (bool success, bytes memory returndata) = address(_token).call(data);
        if (!success || (returndata.length != 0 && (returndata.length < 32 || abi.decode(returndata, (uint256)) != 1)))
        {
            revert TransferFailed(address(_token), _from, _to, _amount, returndata);
        }
    }

    /**
     * @notice Returns the maximum amount of assets that may be deposited for an account.
     * @param _receiver The account receiving the vault shares.
     * @return Zero for the zero address, or the maximum uint256 value otherwise.
     */
    function maxDeposit(address _receiver) external pure returns (uint256) {
        if (_receiver == address(0)) {
            return 0;
        }
        return type(uint256).max;
    }

    /**
     * @notice Returns the number of shares that would be minted by depositing the given `assets`.
     * @param _assets Amount of asset tokens to deposit
     * @return shares Amount of vault shares that would be minted
     */
    function previewDeposit(uint256 _assets) external view returns (uint256 shares) {
        ERC20Storage storage erc20s = getERC20Storage();
        uint256 totalShares = erc20s.totalSupply + VIRTUAL_SHARE;
        ERC4626Storage storage erc4626s = getERC4626Storage();
        uint256 totalAssets = erc4626s.asset.balanceOf(address(this)) + VIRTUAL_ASSET;
        shares = MulDivMod.mulDiv(totalShares, _assets, totalAssets);
        return shares;
    }

    /**
     * @notice Deposits assets and mints shares to receiver.
     * @dev Pulls assets before minting so pre-transfer hooks see the pre-deposit state.
     * @param _assets Amount of assets to deposit.
     * @param _receiver Address to receive shares.
     * @return shares Amount of shares minted.
     */
    function deposit(uint256 _assets, address _receiver) external returns (uint256 shares) {
        if (_receiver == address(0)) {
            revert ERC20InvalidReceiver(_receiver);
        }

        ERC20Storage storage erc20s = getERC20Storage();
        ERC4626Storage storage erc4626s = getERC4626Storage();
        uint256 totalShares_ = erc20s.totalSupply + VIRTUAL_SHARE;
        uint256 totalAssets_ = erc4626s.asset.balanceOf(address(this)) + VIRTUAL_ASSET;

        shares = MulDivMod.mulDiv(totalShares_, _assets, totalAssets_);
        if (shares == 0) {
            revert ERC4626InsufficientShares(0, 1);
        }

        safeTransferFrom(erc4626s.asset, msg.sender, address(this), _assets);

        erc20s.totalSupply += shares;
        erc20s.balanceOf[_receiver] += shares;
        emit Transfer(address(0), _receiver, shares);

        emit Deposit(msg.sender, _receiver, _assets, shares);

        return shares;
    }

    /**
     * @notice Exports the function selectors of the ERC4626DepositFacet.
     * @return selectors The packed deposit function selectors.
     */
    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.maxDeposit.selector, this.previewDeposit.selector, this.deposit.selector);
    }
}
