import type { Address, Hex } from "viem";
import type { RuntimeArtifact } from "../../adapters/IFrameworkAdapter/types";
import type { ValidationProject } from "../validation/project";
import type { ResolvedChainConfig } from "../../utils/chainConfig";

export type PreviewProject = {
  root: string;
  config: Record<string, unknown>;
  framework: "foundry" | "hardhat";
  diamondName: string;
  chainKey: string;
  instance: string;
  diamondAddress: Address;
  chain: ResolvedChainConfig;
  validationProject: ValidationProject;
};

export type DesiredFacet = {
  name: string;
  contractName: string;
  sourcePath: string;
  selectors: Hex[];
  signatures: Record<string, string>;
  artifact: RuntimeArtifact;
};

export type ObservedFacet = {
  address: Address;
  selectors: Hex[];
  bytecode: Hex;
};

export type PreviewSnapshot = {
  blockNumber: bigint;
  facets: ObservedFacet[];
};

export type PreviewReplacement = {
  oldFacet: ObservedFacet;
  newFacet: DesiredFacet;
  sharedSelectors: Hex[];
  addedSelectors: Hex[];
  removedSelectors: Hex[];
};

export type PreviewExecutionConflict = {
  operation: "add" | "replace";
  facetName: string;
  selector: Hex;
  owner: Address;
};

/** New facet addresses deliberately remain absent until deployment. */
export type UpgradePreviewPlan = {
  diamondName: string;
  diamondAddress: Address;
  chainKey: string;
  chainId: number;
  instance: string;
  blockNumber: bigint;
  observed: ObservedFacet[];
  add: DesiredFacet[];
  replace: PreviewReplacement[];
  remove: ObservedFacet[];
  unchanged: { oldFacet: ObservedFacet; newFacet: DesiredFacet }[];
  missingSelectors: Hex[];
  warnings: string[];
  conflicts: PreviewExecutionConflict[];
  executable: boolean;
};
