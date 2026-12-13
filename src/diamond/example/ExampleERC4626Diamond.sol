// SPDX-License-Identifier: MIT
pragma solidity >=0.8.30;

/* Compose
 * https://compose.diamonds
 */

import "../DiamondMod.sol" as DiamondMod;
import "../../access/Owner/Data/OwnerDataMod.sol" as OwnerDataMod;
import {IERC20} from "../../interfaces/IERC20.sol";
import "../../token/ERC20/Metadata/ERC20MetadataMod.sol" as ERC20MetadataMod;
import "../../token/ERC4626/Data/ERC4626DataMod.sol" as ERC4626DataMod;

/**
 * @notice Example diamond vault backed by a standard ERC20 asset with metadata.
 * @dev Install the seven ERC4626 facets and the ERC20 Approve, Data, Metadata, and Transfer facets.
 * Users approve the diamond address on the asset token and call vault functions on the diamond.
 * ERC20 Mint and Burn facets are not needed: the vault facets manage share supply.
 */
contract ExampleERC4626Diamond {
    /**
     * @notice Installs the facets and initializes vault and share metadata in diamond storage.
     * @dev The share decimals are one higher than the asset decimals to match the virtual share offset.
     * @param _facets The addresses of the deployed facets.
     * @param _diamondOwner The initial owner of the diamond.
     * @param _asset The underlying ERC20 token.
     */
    constructor(address[] memory _facets, address _diamondOwner, IERC20 _asset) {
        DiamondMod.addFacets(_facets);
        OwnerDataMod.setContractOwner(_diamondOwner);

        ERC4626DataMod.ERC4626Storage storage erc4626s = ERC4626DataMod.getERC4626Storage();
        erc4626s.asset = ERC4626DataMod.IERC20(address(_asset));
        ERC20MetadataMod.setMetadata({_name: "Example Vault Share", _symbol: "EVS", _decimals: _asset.decimals() + 1});
    }

    fallback() external {
        DiamondMod.diamondFallback();
    }
}
