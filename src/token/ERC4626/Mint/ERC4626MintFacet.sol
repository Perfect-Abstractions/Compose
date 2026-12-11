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

contract ERC4626MintFacet {
    /**
     * @notice Thrown when the receiver address is invalid (e.g., zero address).
     * @param _receiver The invalid receiver address.
     */
    error ERC20InvalidReceiver(address _receiver);

    /**
     * @notice Thrown when the amount of assets is insufficient for an ERC-4626 operation.
     * @param _assets The available or calculated amount of assets.
     * @param _required The minimum amount of assets required.
     */
    error ERC4626InsufficientAssets(uint256 _assets, uint256 _required);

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
     * @notice Returns the maximum number of shares that can be minted for an account.
     * @param _receiver The account receiving the vault shares.
     * @return maxShares Zero for the zero address, or the maximum uint256 value otherwise.
     */
    function maxMint(address _receiver) external pure returns (uint256 maxShares) {
        if (_receiver == address(0)) {
            return 0;
        }
        return type(uint256).max;
    }

    /**
     * @notice Returns the assets required to mint the given shares, rounded up.
     * @param _shares The number of shares to mint.
     * @return assets The amount of assets required.
     */
    function quoteMint(uint256 _shares) internal view returns (uint256 assets) {
        ERC20Storage storage erc20s = getERC20Storage();
        ERC4626Storage storage erc4626s = getERC4626Storage();
        uint256 totalShares = erc20s.totalSupply + VIRTUAL_SHARE;
        uint256 totalAssets = erc4626s.asset.balanceOf(address(this)) + VIRTUAL_ASSET;
        return MulDivMod.mulDivRoundingUp(totalAssets, _shares, totalShares);
    }

    /**
     * @notice Returns the assets required to mint the given shares, rounded up.
     * @param _shares The number of shares to mint.
     * @return assets The amount of assets required.
     */
    function previewMint(uint256 _shares) external view returns (uint256 assets) {
        return quoteMint(_shares);
    }

    /**
     * @notice Mints exactly the requested number of shares to receiver in exchange for assets.
     * @dev Pulls assets before minting so pre-transfer hooks see the pre-mint state.
     * @param _shares The number of shares to mint.
     * @param _receiver The account receiving the shares.
     * @return assets The amount of assets deposited.
     */
    function mint(uint256 _shares, address _receiver) external returns (uint256 assets) {
        if (_receiver == address(0)) {
            revert ERC20InvalidReceiver(_receiver);
        }

        assets = quoteMint(_shares);
        if (assets == 0) {
            revert ERC4626InsufficientAssets(0, 1);
        }

        ERC4626Storage storage erc4626s = getERC4626Storage();
        safeTransferFrom(erc4626s.asset, msg.sender, address(this), assets);

        ERC20Storage storage erc20s = getERC20Storage();
        erc20s.totalSupply += _shares;
        erc20s.balanceOf[_receiver] += _shares;
        emit Transfer(address(0), _receiver, _shares);
        emit Deposit(msg.sender, _receiver, assets, _shares);
        return assets;
    }

    /**
     * @notice Exports the function selectors of the ERC4626MintFacet.
     * @return selectors The packed mint function selectors.
     */
    function exportSelectors() external pure returns (bytes memory) {
        return bytes.concat(this.maxMint.selector, this.previewMint.selector, this.mint.selector);
    }
}
