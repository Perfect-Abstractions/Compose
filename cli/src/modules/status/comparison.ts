import type { Hex } from "viem";
import type { IFrameworkAdapter } from "../../adapters/IFrameworkAdapter/interface";
import type { IRPCAdapter } from "../../adapters/IRPCAdapter/interface";
import type { IDiamondAdapter } from "../../adapters/IDiamondAdapter/interface";
import type { DiamondStatus, FacetCodeStatus, StatusSource, StatusTarget } from "./types";
import { compareRuntimeBytecode } from "./bytecode";
import { createTargetStatus } from "./results";

export type StatusDependencies = {
  rpc: IRPCAdapter;
  diamond: IDiamondAdapter;
  framework: IFrameworkAdapter;
};

/** Read actual facets at one block, never fetch removed addresses from a stale lock. */
export async function compareDiamondStatus(
  target: StatusTarget,
  root: string,
  sources: StatusSource[],
  dependencies: StatusDependencies,
  unavailableReason?: string,
  sourceErrors: Record<string, string> = {},
): Promise<DiamondStatus> {
  const result = createTargetStatus(target);
  if (!target.deployment) return result;
  result.sourceErrors = sourceErrors;
  result.unrecordedFacets = sources.filter(
    ({ name }) => !Object.hasOwn(target.deployment!.facets, name),
  );
  const blockNumber = await dependencies.rpc.getBlockNumber();
  result.blockNumber = String(blockNumber);
  const observed = await dependencies.diamond.facetAddresses(target.deployment.diamond, {
    blockNumber,
  });
  const actual = new Map(observed.map((address) => [address.toLowerCase(), address]));
  const expected = new Map(
    Object.values(target.deployment.facets).map((address) => [address.toLowerCase(), address]),
  );
  result.added = [...actual]
    .filter(([address]) => !expected.has(address))
    .map(([, address]) => address);
  result.removed = [...expected]
    .filter(([address]) => !actual.has(address))
    .map(([, address]) => address);
  result.addresses = result.added.length || result.removed.length ? "changed" : "match";
  const namesByAddress = new Map<string, string[]>();
  for (const [name, address] of Object.entries(target.deployment.facets))
    namesByAddress.set(address.toLowerCase(), [
      ...(namesByAddress.get(address.toLowerCase()) ?? []),
      name,
    ]);
  for (const address of actual.values()) {
    const names = namesByAddress.get(address.toLowerCase()) ?? [];
    const candidates =
      names.length === 1 ? sources.filter((source) => source.name === names[0]) : [];
    const facet: FacetCodeStatus = {
      address,
      name: names.length === 1 ? names[0] : undefined,
      status: "unavailable",
    };
    result.facets.push(facet);
    let code: Hex | undefined;
    try {
      code = await dependencies.rpc.getCode(address, blockNumber);
    } catch (error) {
      facet.status = "rpc-error";
      facet.reason = error instanceof Error ? error.message : "Unable to read facet bytecode.";
      continue;
    }
    if (!code || code === "0x") {
      facet.status = "missing-code";
      facet.reason = "No runtime bytecode found at the on-chain facet address.";
      continue;
    }
    const sourceError = facet.name ? sourceErrors[facet.name] : undefined;
    if (sourceError || unavailableReason || candidates.length !== 1) {
      facet.reason =
        sourceError ??
        unavailableReason ??
        "No unambiguous local contract identity for this on-chain address.";
      continue;
    }
    try {
      const source = candidates[0].source;
      facet.sourcePath = source.sourcePath;
      const artifact = await dependencies.framework.readRuntimeArtifact?.(
        root,
        source.sourcePath,
        source.contractName,
      );
      if (!artifact) {
        facet.reason = "Runtime artifact or compiler reference information is unavailable.";
        continue;
      }
      Object.assign(facet, compareRuntimeBytecode(artifact, code));
    } catch (error) {
      facet.reason = error instanceof Error ? error.message : "Bytecode comparison failed.";
    }
  }
  return result;
}
