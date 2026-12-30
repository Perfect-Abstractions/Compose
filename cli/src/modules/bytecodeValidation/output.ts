import type { ComposeContext, ModuleState } from "../../context/types";
import type { BytecodeUncertainScope } from "../../adapters/IBytecodeValidatorAdapter/interface";
import { red, yellow } from "../../utils/terminal";
import type { BytecodeValidationSummary } from "./types";

type OutputWriter = (message: string) => void;

function printAffectedSources(sourceNames: string[] | undefined, write: OutputWriter): void {
  if (!sourceNames?.length) return;
  write("  Affected:");
  for (const sourceName of sourceNames) write(`    - ${sourceName}`);
}

function deduplicateUncertainScopes(scopes: BytecodeUncertainScope[]): BytecodeUncertainScope[] {
  const seen = new Set<string>();
  return scopes.filter((scope) => {
    const displayedPath = scope.virtualPath ?? scope.location.symbolicPath;
    const sources = [...(scope.sourceNames ?? [])].sort();
    const key = JSON.stringify([scope.reason, displayedPath, sources]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Prints deployed-bytecode collisions and scoped warnings. */
export function showBytecodeValidationReport(
  ctx: ComposeContext,
  output: Pick<Console, "warn" | "error"> = console,
): void {
  const state = ctx.state.bytecodeValidation as ModuleState<BytecodeValidationSummary> | undefined;
  if (!state || state.result?.skipped) return;

  if (!state.success && !state.result) {
    output.error(red("\nBytecode validation failed"));
    output.error(red(state.error?.message ?? "Bytecode validation failed."));
    return;
  }

  for (const failure of state.result?.failures ?? []) {
    output.error(red("\nBytecode validation failed"));
    output.error(red(`  ${failure.message}`));
    output.error(`${failure.diamondName} (${failure.chainKey}/${failure.instance})`);
    output.error(`  ${failure.diamondAddress}`);
  }

  for (const deployment of state.result?.deployments ?? []) {
    const scope = `${deployment.diamondName} (${deployment.chainKey}/${deployment.instance})`;
    if (deployment.introspectionError) {
      output.error(red("\nDiamond introspection error"));
      output.error(red(`  ${deployment.introspectionError}`));
      output.error(`${scope} / ${deployment.diamondAddress}`);
      continue;
    }
    for (const facet of deployment.facets) {
      if (facet.error) {
        output.error(red("\nBytecode validation failed"));
        output.error(red(`  ${facet.error}`));
        output.error(`${scope} / ${facet.address}`);
        continue;
      }
      if (facet.uncertain) {
        output.warn(yellow(`\nBytecode validation incomplete`));
        output.warn(yellow(`  ${facet.uncertain}`));
        output.warn(`${scope} / ${facet.address}`);
        continue;
      }
      if (!facet.report) continue;

      for (const collision of facet.report.collisions) {
        output.error(red("\nBytecode validation failed"));
        output.error(red(`  ${collision.reason}`));
        output.error(`${scope} / ${facet.address}`);
        output.error(`  ${collision.virtualPath}`);
        printAffectedSources(collision.sourceNames, (message) => output.error(message));
        output.error(`  Expected: ${collision.expectedType}`);
        output.error(`  Observed: ${collision.observedType}`);
        output.error(`  Selector: ${collision.location.selector}`);
        if (collision.location.pc !== undefined) output.error(`  PC: ${collision.location.pc}`);
      }

      for (const uncertain of deduplicateUncertainScopes(facet.report.uncertainScopes)) {
        output.warn(yellow("\nBytecode validation warning"));
        output.warn(yellow(`  ${uncertain.reason}`));
        output.warn(`${scope} / ${facet.address}`);
        output.warn(`  ${uncertain.virtualPath ?? uncertain.location.symbolicPath}`);
        printAffectedSources(uncertain.sourceNames, (message) => output.warn(message));
      }
      for (const diagnostic of facet.report.diagnostics) {
        output.warn(yellow("\nBytecode validation warning"));
        output.warn(yellow(`  ${diagnostic.message}`));
        output.warn(`${scope} / ${facet.address}`);
        output.warn(`  ${diagnostic.symbolicPath}`);
      }
      for (const warning of facet.report.delegatecallWarnings) {
        output.warn(yellow("\nBytecode validation warning"));
        output.warn(yellow(`  delegatecall at PC ${warning.pc}: ${warning.reason}`));
        output.warn(`${scope} / ${facet.address}`);
      }
    }
  }
}
