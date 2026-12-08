import type { Hex } from "viem";
import type { DiamondDeployment } from "../lockFile/types";
import type { ResolvedFacetSource } from "../validation/types";

export type StatusTarget = {
  diamondName: string;
  chainKey: string;
  instance: string;
  deployment?: DiamondDeployment;
};
export type StatusSource = { name: string; source: ResolvedFacetSource };
export type StatusProject = {
  root: string;
  framework: "foundry" | "hardhat";
  config: Record<string, unknown>;
  targets: StatusTarget[];
};
export type FacetCodeStatus = {
  address: Hex;
  name?: string;
  sourcePath?: string;
  status: "match" | "mismatch" | "unavailable" | "missing-code" | "rpc-error";
  reason?: string;
};
export type DiamondStatus = StatusTarget & {
  blockNumber?: string;
  addresses: "match" | "changed" | "not-deployed" | "rpc-error";
  added: Hex[];
  removed: Hex[];
  facets: FacetCodeStatus[];
  unrecordedFacets: StatusSource[];
  error?: string;
};
export type StatusCompilation = {
  sources: Record<string, StatusSource[]>;
  errors: Record<string, string>;
  compileError?: string;
};
