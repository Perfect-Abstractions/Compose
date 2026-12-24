import { green, red, yellow } from "../../utils/terminal";
import type { UpgradePreviewPlan } from "./types";

export function showPreviewFailure(message: string): void {
  console.error(red(`\nUpgrade preview failed\n  ${message}`));
}

/** Display facet operations without inventing deployment addresses. */
export function showUpgradePreview(plan: UpgradePreviewPlan, valid: boolean): void {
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
  for (const warning of plan.warnings) console.log(yellow(`\nWarning: ${warning}`));
  for (const selector of plan.missingSelectors) console.log(yellow(`  Missing selector: ${selector}`));
  for (const conflict of plan.conflicts)
    console.log(red(`\nCannot ${conflict.operation} ${conflict.facetName}: ${conflict.selector} is still owned by ${conflict.owner}.`));
  if (plan.conflicts.length) console.log(yellow(
    "\nReorganize the facets, or review a two-transaction upgrade: remove conflicting facets first, then add/replace. "
    + "The transactions are not atomic. Functions may be unavailable between them. Preserve upgrade access for the second transaction.",
  ));
  console.log(valid
    ? green(plan.add.length || plan.replace.length || plan.remove.length ? "\nUpgrade plan ready for review." : "\nNo upgrade required.")
    : red("\nUpgrade preview blocked. Review the reported validation or execution issues."));
}
