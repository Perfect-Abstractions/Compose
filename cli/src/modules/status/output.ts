import { cyan, green, red, yellow } from "../../utils/terminal";
import type { DiamondStatus } from "./types";

/** Distinguish address drift, code differences and unavailable evidence. */
export function showStatus(results: DiamondStatus[]): void {
  console.log(cyan("\nDiamond Status"));
  if (!results.length) console.log("No diamonds configured or recorded.");
  for (const result of results) {
    console.log(`\n${result.diamondName} / ${result.chainKey} / ${result.instance}`);
    if (result.deployment) {
      console.log(`  Diamond: ${result.deployment.diamond}`);
      console.log(`  Last sync: ${result.deployment.lastSync}`);
    }
    if (result.blockNumber) console.log(`  Block: ${result.blockNumber}`);
    if (result.error) {
      console.log(red(`  RPC error: ${result.error}`));
      continue;
    }
    if (result.addresses === "not-deployed") {
      console.log("  Not deployed (no lock record).");
      continue;
    }
    console.log(
      result.addresses === "match"
        ? green("  Facet addresses match the lock.")
        : yellow("  Facet addresses changed."),
    );
    for (const address of result.added) console.log(yellow(`    Added: ${address}`));
    for (const address of result.removed) console.log(yellow(`    Removed: ${address}`));
    for (const facet of result.facets) {
      console.log();
      console.log(`  ${facet.name ?? "Unidentified facet"}: ${facet.address}`);
      if (facet.sourcePath) console.log(`    Source: ${facet.sourcePath}`);
      if (facet.status === "match")
        console.log(green("    Runtime bytecode matches after metadata normalization."));
      else if (facet.status === "mismatch")
        console.log(
          yellow(
            "    Compiled bytecode differs from on-chain code. Local source or compiler settings may differ from those used for deployment.",
          ),
        );
      else
        console.log(
          yellow(
            `    ${facet.status === "missing-code" ? "Missing code" : facet.status === "rpc-error" ? "RPC error" : "Comparison unavailable"}: ${facet.reason}`,
          ),
        );
    }
    for (const facet of result.unrecordedFacets) {
      console.log();
      console.log(`  ${facet.name}`);
      console.log(`    Source: ${facet.source.sourcePath}`);
      console.log(
        yellow("    Configured locally, but no deployment record exists for this facet."),
      );
    }
    for (const [name, reason] of Object.entries(result.sourceErrors ?? {})) {
      if (result.facets.some((facet) => facet.name === name)) continue;
      console.log();
      console.log(`  ${name}`);
      console.log(yellow(`    Source resolution unavailable: ${reason}`));
    }
  }
}
