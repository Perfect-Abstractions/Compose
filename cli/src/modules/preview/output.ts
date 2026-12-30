import { green, red, yellow } from "../../utils/terminal";
import type { UpgradePreviewPlan } from "./types";

export type PreviewDiagnostics = ReturnType<typeof createPreviewDiagnostics>;

/** Keep validation on the report stream and leave blocking findings closest to the verdict. */
export function createPreviewDiagnostics() {
  const errors: string[] = [];
  const warnings: string[] = [];
  return {
    error: (line: string) => errors.push(line),
    warn: (line: string) => warnings.push(line),
    flush(write: (message: string) => void) {
      if (!errors.length && !warnings.length) return;
      write([...warnings, ...errors].join("\n"));
      errors.length = 0;
      warnings.length = 0;
    },
  };
}

export function showPreviewFailure(message: string): void {
  console.error(red(`\nErrors:\n  ${message}\n\nUpgrade preview failed.`));
}

/** Display facet operations without inventing deployment addresses. */
function showFacetChanges(plan: UpgradePreviewPlan): void {
  console.log(`\nPreview upgrade for ${plan.diamondName} on ${plan.chainKey} / ${plan.instance}`);
  console.log(`  Diamond: ${plan.diamondAddress}`);
  console.log(`  Block: ${plan.blockNumber}`);
  console.log("\nFacets to add:");
  for (const facet of plan.add) {
    console.log(`  + ${facet.name}\n    ${facet.sourcePath}:${facet.contractName}`);
    for (const selector of facet.selectors) console.log(`    + ${selector}  ${facet.signatures[selector]}`);
  }
  console.log("\nFacets to replace:");
  for (const pair of plan.replace) {
    console.log(`  ~ ${pair.oldFacet.address} -> ${pair.newFacet.name} (address pending deployment)`);
    console.log(`    ${pair.newFacet.sourcePath}:${pair.newFacet.contractName}`);
    for (const selector of pair.sharedSelectors) console.log(`    ~ ${selector}  ${pair.newFacet.signatures[selector]}`);
    for (const selector of pair.addedSelectors) console.log(`    + ${selector}  ${pair.newFacet.signatures[selector]}`);
    for (const selector of pair.removedSelectors) console.log(`    - ${selector}`);
  }
  console.log("\nFacets to remove:");
  for (const facet of plan.remove) {
    console.log(`  - ${facet.address}`);
    for (const selector of facet.selectors) console.log(`    - ${selector}`);
  }
  console.log(`\nUnchanged facets: ${plan.unchanged.length}`);
  for (const facet of plan.unchanged) console.log(`  ${facet.newFacet.name}: ${facet.oldFacet.address}`);
}

/** Keep validation details and preview findings together below the facet list. */
export function showUpgradePreview(
  plan: UpgradePreviewPlan,
  validationSuccess: boolean,
  diagnostics: PreviewDiagnostics,
): void {
  showFacetChanges(plan);
  diagnostics.flush(console.log);

  if (plan.warnings.length || plan.missingSelectors.length) {
    console.log(yellow("\nWarnings:"));
    for (const warning of plan.warnings) console.log(yellow(`  ${warning}`));
    for (const selector of plan.missingSelectors) console.log(yellow(`  Missing selector: ${selector}`));
  }
  if (!validationSuccess || plan.conflicts.length) {
    console.log(red("\nErrors:"));
    if (!validationSuccess) console.log(red("  Bytecode validation failed."));
    for (const conflict of plan.conflicts) {
      console.log(red(`  Cannot ${conflict.operation} ${conflict.facetName}: ${conflict.selector} is still owned by ${conflict.owner}.`));
    }
  }
  if (plan.conflicts.length) {
    console.log(yellow(
      "\n  Reorganize the facets, or review a two-transaction upgrade: remove conflicting facets first, then add/replace. "
      + "The transactions are not atomic. Functions may be unavailable between them. Preserve upgrade access for the second transaction.",
    ));
  }
  console.log(plan.executable && validationSuccess
    ? green(plan.add.length || plan.replace.length || plan.remove.length ? "\nUpgrade plan ready for review." : "\nNo upgrade required.")
    : red("\nUpgrade preview blocked."));
}
