import type { DiamondStatus, StatusTarget } from "./types";

/** Default status for a target without a recorded deployment. */
export function createTargetStatus(target: StatusTarget): DiamondStatus {
  return {
    ...target,
    addresses: "not-deployed",
    added: [],
    removed: [],
    facets: [],
    unrecordedFacets: [],
  };
}

/** Preserve the selected target when an independent chain read cannot complete. */
export function createReadFailureStatus(target: StatusTarget, error: unknown): DiamondStatus {
  return {
    ...createTargetStatus(target),
    addresses: "rpc-error",
    error: error instanceof Error ? error.message : "Unable to read chain state.",
  };
}

/** Missing local deployment records are informational, not failed chain comparisons. */
export function hasStatusDifferences(results: DiamondStatus[]): boolean {
  return results.some(
    (result) =>
      result.error ||
      result.addresses === "changed" ||
      result.facets.some((facet) => facet.status !== "match"),
  );
}
