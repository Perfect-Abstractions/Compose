import type { Hex } from "viem";
import type { DesiredFacet, ObservedFacet, UpgradePreviewPlan } from "./types";

type PendingReplacements = Map<DesiredFacet, Map<ObservedFacet, number>>;

/** Only a single remaining owner can release all required selectors in one replacement. */
function nextReplacement(pending: PendingReplacements) {
  let best: { oldFacet: ObservedFacet; newFacet: DesiredFacet; shared: number } | undefined;
  for (const [newFacet, owners] of pending) {
    if (owners.size !== 1) continue;
    const [[oldFacet, shared]] = owners;
    // Retain the stable source order on ties. exportSelectors alone has zero weight.
    if (shared > (best?.shared ?? 0)) best = { oldFacet, newFacet, shared };
  }
  return best;
}

/** Plan ERC-8153 operations against the deployed routes, after unchanged facets are excluded. */
export function planFacetChanges(
  plan: UpgradePreviewPlan,
  oldFacets: ObservedFacet[],
  newFacets: DesiredFacet[],
  exportSelector: string,
): void {
  const originalOwners = new Map<Hex, ObservedFacet>();
  for (const facet of oldFacets)
    for (const selector of facet.selectors) originalOwners.set(selector, facet);

  const removable = new Set(oldFacets);
  const pending: PendingReplacements = new Map();
  for (const facet of newFacets) {
    const owners = new Map<ObservedFacet, number>();
    for (const selector of facet.selectors) {
      const owner = originalOwners.get(selector);
      if (!owner) continue;
      removable.delete(owner);
      const weight = selector === exportSelector ? 0 : 1;
      owners.set(owner, (owners.get(owner) ?? 0) + weight);
    }
    if (owners.size === 0) plan.add.push(facet);
    else pending.set(facet, owners);
  }
  plan.remove = [...removable];

  for (let pair = nextReplacement(pending); pair; pair = nextReplacement(pending)) {
    const { oldFacet, newFacet } = pair;
    plan.replace.push({
      oldFacet, newFacet,
      sharedSelectors: newFacet.selectors.filter((selector) => oldFacet.selectors.includes(selector)),
      addedSelectors: newFacet.selectors.filter((selector) => !oldFacet.selectors.includes(selector)),
      removedSelectors: oldFacet.selectors.filter((selector) => !newFacet.selectors.includes(selector)),
    });
    pending.delete(newFacet);
    // Desired selectors are unique, so no pending facet can need a selector retained by this pair.
    for (const owners of pending.values()) owners.delete(oldFacet);
  }

  for (const [facet, owners] of pending) {
    // A split can run out of owners. It cannot become an add retroactively.
    const operation = owners.size === 0 ? "add" : "replace";
    for (const selector of facet.selectors) {
      const owner = originalOwners.get(selector);
      if (owner && (operation === "add" || owners.has(owner))) {
        plan.conflicts.push({ operation, facetName: facet.name, selector, owner: owner.address });
      }
    }
  }
  plan.executable = plan.conflicts.length === 0;
}
