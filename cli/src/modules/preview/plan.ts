import type { Hex } from "viem";
import type { IHashingAdapter } from "../../adapters/IHashingAdapter/interface";
import { compareRuntimeBytecode } from "../status/bytecode";
import { planFacetChanges } from "./execution";
import type { DesiredFacet, PreviewProject, PreviewSnapshot, UpgradePreviewPlan } from "./types";

/** Keep identical facets in place before planning changes to selector ownership. */
export function buildUpgradePreview(
  project: PreviewProject,
  snapshot: PreviewSnapshot,
  desiredFacets: DesiredFacet[],
  hashing: IHashingAdapter,
): UpgradePreviewPlan {
  const observed = [...snapshot.facets].sort((a, b) => a.address.localeCompare(b.address));
  const desired = [...desiredFacets].sort((a, b) =>
    `${a.sourcePath}:${a.contractName}:${a.name}`.localeCompare(`${b.sourcePath}:${b.contractName}:${b.name}`));
  const plan: UpgradePreviewPlan = {
    diamondName: project.diamondName, diamondAddress: project.diamondAddress,
    chainKey: project.chainKey, chainId: project.chain.chainId, instance: project.instance,
    blockNumber: snapshot.blockNumber, observed, add: [], replace: [], remove: [], unchanged: [],
    missingSelectors: [], warnings: [], conflicts: [], executable: true,
  };
  const usedOld = new Set<number>();
  const usedNew = new Set<number>();
  for (const [newIndex, facet] of desired.entries()) {
    const oldIndex = observed.findIndex((old, index) => !usedOld.has(index)
      && old.selectors.length === facet.selectors.length
      && old.selectors.every((selector) => facet.selectors.includes(selector))
      && compareRuntimeBytecode(facet.artifact, old.bytecode).status === "match");
    if (oldIndex >= 0) {
      usedOld.add(oldIndex);
      usedNew.add(newIndex);
      plan.unchanged.push({ oldFacet: observed[oldIndex], newFacet: facet });
    }
  }
  const oldCandidates = observed.filter((_, index) => !usedOld.has(index));
  const newCandidates = desired.filter((_, index) => !usedNew.has(index));
  const exportSelector = hashing.keccak256("exportSelectors()").slice(0, 10).toLowerCase();
  planFacetChanges(plan, oldCandidates, newCandidates, exportSelector);
  const desiredSelectors = new Set(desired.flatMap((facet) => facet.selectors));
  plan.missingSelectors = observed.flatMap((facet) => facet.selectors).filter((selector) =>
    !desiredSelectors.has(selector) && selector !== exportSelector);
  if (plan.missingSelectors.length)
    plan.warnings.push(`${plan.missingSelectors.length} existing selector(s) will no longer be available.`);
  for (const facet of desired) {
    const comparison = compareRuntimeBytecode(facet.artifact, "0x00");
    if (comparison.status === "unavailable")
      plan.warnings.push(`${facet.name}: ${comparison.reason} This facet cannot be classified as unchanged.`);
  }
  const upgradeSelector = hashing.keccak256(
    "upgradeDiamond(address[],(address,address)[],address[],address,bytes,bytes32,bytes)",
  ).slice(0, 10) as Hex;
  if (!observed.some((facet) => facet.selectors.includes(upgradeSelector)))
    throw new Error("The deployed diamond does not expose the ERC-8153 upgradeDiamond interface.");
  if (!desiredSelectors.has(upgradeSelector))
    plan.warnings.push("This plan removes upgradeDiamond. The resulting diamond may become immutable.");
  return plan;
}
