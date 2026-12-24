import { vi } from "vitest";
import type { Address, Hex } from "viem";
import { Context } from "../../../src/context/context";
import { HashingAdapter } from "../../../src/adapters/IHashingAdapter/adapter";
import type { IFrameworkAdapter } from "../../../src/adapters/IFrameworkAdapter/interface";
import type { DesiredFacet, ObservedFacet, PreviewProject, PreviewSnapshot } from "../../../src/modules/preview/types";

export const upgradeSignature = "upgradeDiamond(address[],(address,address)[],address[],address,bytes,bytes32,bytes)";
export const selector = (signature: string): Hex => HashingAdapter.keccak256(signature).slice(0, 10) as Hex;
export const address = (index: number): Address => `0x${index.toString(16).padStart(40, "0")}`;

/** Focused prerequisite source scans and compiler artifacts for the real preview module. */
export function createPreviewModuleHarness(
  oldFacets: { signatures: string[]; code?: Hex }[],
  newFacets: { name: string; signatures: string[]; code?: Hex }[],
) {
  const desired: DesiredFacet[] = [
    { name: "UpgradeFacet", signatures: [upgradeSignature], code: "0x60006000" as Hex },
    ...newFacets,
  ].map((facet) => ({
    name: facet.name, contractName: facet.name, sourcePath: `/project/src/${facet.name}.sol`,
    selectors: facet.signatures.map(selector),
    signatures: Object.fromEntries(facet.signatures.map((signature) => [selector(signature), signature])),
    artifact: { bytecode: facet.code ?? "0x6002", immutableReferences: {}, linkReferences: {} },
  }));
  const observed: ObservedFacet[] = [
    { signatures: [upgradeSignature], code: "0x60006000" as Hex }, ...oldFacets,
  ].map((facet, index) => ({ address: address(index + 1), selectors: facet.signatures.map(selector), bytecode: facet.code ?? "0x6001" }));
  const validationProject = {
    diamonds: [{ name: "TestDiamond", sourcePath: "/project/src/Diamond.sol", facets: desired }],
    diamondSourcePaths: ["/project/src/Diamond.sol"], facetSources: desired,
  };
  const project: PreviewProject = {
    root: "/project", framework: "foundry", diamondName: "TestDiamond", chainKey: "local", instance: "default",
    diamondAddress: address(100), chain: { chainKey: "local", chainId: 31337, rpcUrl: "http://localhost:8545" },
    config: { diamonds: { TestDiamond: { facets: Object.fromEntries(desired.map((facet) => [facet.name, {}])) } } },
    validationProject,
  };
  const snapshot: PreviewSnapshot = { blockNumber: 42n, facets: observed };
  const ctx = Context.create();
  ctx.state.previewSnapshot = { success: true, result: snapshot, error: null };
  const validation = Context.create();
  validation.state.facetScan = { success: true, error: null, result: {
    facets: desired.map((facet) => ({ facetName: facet.contractName, path: facet.sourcePath,
      hasExportSelectorsFunction: true, exportedSelectors: Object.values(facet.signatures) })),
  } };
  const framework = {
    readRuntimeArtifact: vi.fn(async (_root: string, source: string) => desired.find((facet) => facet.sourcePath === source)?.artifact),
  } as unknown as IFrameworkAdapter;
  return { ctx, project, snapshot, desired, observed, validation, dependencies: { framework, hashing: HashingAdapter } };
}
