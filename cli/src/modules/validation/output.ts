import { ComposeContext } from "../../context/types";
import { green, yellow, red } from "../../utils/terminal";
import {
  getFacetScanState,
  getSelectorExportValidationState,
  getSelectorCollisionValidationState,
  getIdentifierCollisionValidationState,
  getVirtualStorageLayoutValidationState,
} from "./state";
import {
  FacetScanWarning,
  StorageVariableReference,
  VirtualStorageLayoutRecord,
} from "./types";

/**
 * Renders validation warnings and fail-fast error reports.
 *
 * Displays facet scan and selector export warnings in yellow, then checks
 * selector and identifier collisions. Blocking failures are printed in red.
 *
 * @param ctx - The compose context with validation state populated.
 * @param output - Destination for warnings and errors when composing reports.
 * @returns The context unchanged.
 */
export async function showReport(
  ctx: ComposeContext,
  output: Pick<Console, "warn" | "error"> = console,
): Promise<ComposeContext> {
  const facetScan = getFacetScanState(ctx);
  const scanWarnings = (facetScan?.result?.facets ?? [])
    .map((facet: FacetScanWarning) => facet)
    .filter((facet: FacetScanWarning) => facet.warnings.length > 0);

  if (scanWarnings.length > 0) {
    output.warn(yellow("\nValidation warnings"));
    for (const facet of scanWarnings) {
      output.warn(`\n${facet.facetName}`);
      output.warn(`  ${facet.path}`);
      for (const warning of facet.warnings) {
        output.warn(`  ${warning}`);
      }
    }
  }

  const selectorExportValidation = getSelectorExportValidationState(ctx);
  const selectorExportIssues = selectorExportValidation?.result?.issues ?? [];

  if (selectorExportIssues.length > 0) {
    output.warn(yellow("\nSelector export warnings"));

    for (const issue of selectorExportIssues) {
      output.warn(`\n${issue.facetName}`);
      output.warn(`  ${issue.path}`);

      if (issue.missingExportSelectorsFunction) {
        output.warn("  Missing exportSelectors() function");
      }

      if (issue.missingExports.length > 0) {
        output.warn(`  Missing exports: ${issue.missingExports.join(", ")}`);
      }

      if (issue.extraExports.length > 0) {
        output.warn(`  Extra exports: ${issue.extraExports.join(", ")}`);
      }
    }
  }

  const virtualStorageLayoutValidation = getVirtualStorageLayoutValidationState(ctx);
  const virtualStorageLayoutWarnings = virtualStorageLayoutValidation?.result?.warnings ?? [];

  if (virtualStorageLayoutWarnings.length > 0) {
    output.warn(yellow("\nVirtual storage warnings"));
    for (const warning of virtualStorageLayoutWarnings) {
      const scope = warning.diamondName ? `${warning.diamondName} / ` : "";
      if (warning.contractName && warning.storagePath) {
        output.warn(yellow(`\n${scope}${warning.contractName}: ${warning.storagePath}`));
        output.warn(yellow(`  ${warning.message}`));
        output.warn(yellow(`  ${warning.sourceName}`));
      } else {
        output.warn(yellow(`\n${scope}${warning.sourceName}`));
        output.warn(yellow(`  ${warning.message}`));
      }
    }
  }

  const selectorCollisionValidation = getSelectorCollisionValidationState(ctx);

  if (selectorCollisionValidation && !selectorCollisionValidation.success) {
    output.error(red("\nValidation failed"));
    output.error(red(selectorCollisionValidation.error?.message ?? "Validation failed."));

    for (const collision of selectorCollisionValidation.result?.collisions ?? []) {
      const scope = collision.diamondName ? `${collision.diamondName} / ` : "";
      output.error(`\n${scope}${collision.selector}`);
      for (const owner of collision.owners) {
        output.error(`  ${owner.facetName}: ${owner.signature}`);
        output.error(`    ${owner.path}`);
      }
    }

  }

  if (virtualStorageLayoutValidation && !virtualStorageLayoutValidation.success) {
    const unsupported = virtualStorageLayoutValidation.result?.unsupported ?? [];
    const hasCollisions = (virtualStorageLayoutValidation.result?.collisions.length ?? 0) > 0;

    if (hasCollisions) {
      output.error(red("\nValidation failed"));
      output.error(red(virtualStorageLayoutValidation.error?.message ?? "Validation failed."));
    }

    if (!hasCollisions && unsupported.length === 0) {
      output.error(red("\nValidation failed"));
      output.error(red(virtualStorageLayoutValidation.error?.message ?? "Validation failed."));
    }

    if (unsupported.length > 0) {
      output.warn(yellow("\nValidation incomplete"));
      output.warn(yellow("Storage layout compatibility could not be proven."));
      for (const item of unsupported) {
        const scope = item.diamondName ? `${item.diamondName} / ` : "";
        output.warn(yellow(`\n${scope}${item.virtualPath}`));
        if (item.variables.length > 0) {
          for (const variable of item.variables) printUncertainStorageVariable(output, variable);
        } else {
          for (const record of item.records) {
            output.warn(yellow(`  ${record.contractName}`));
            output.warn(yellow(`    ${record.sourceName}`));
          }
        }
      }
    }

    for (const collision of virtualStorageLayoutValidation.result?.collisions ?? []) {
      const scope = collision.diamondName ? `${collision.diamondName} / ` : "";
      output.error(`\n${scope}${collision.virtualPath}`);
      if (collision.mismatches.length > 0) {
        for (const [index, mismatch] of collision.mismatches.entries()) {
          if (index > 0) output.error("  " + "─".repeat(48));
          printStorageVariable(output, mismatch.left);
          output.error("");
          printStorageVariable(output, mismatch.right);
        }
      } else {
        for (const record of collision.records) printStorageRecord(output, record);
      }
    }

  }

  const identifierCollisionValidation = getIdentifierCollisionValidationState(ctx);

  if (identifierCollisionValidation && !identifierCollisionValidation.success) {
    output.error(red("\nValidation failed"));
    output.error(red(identifierCollisionValidation.error?.message ?? "Validation failed."));

    for (const collision of identifierCollisionValidation.result?.collisions ?? []) {
      output.error(`\n${collision.identifier}`);
      for (const owner of collision.owners) {
        output.error(`  ${owner.facetName}`);
        output.error(`    ${owner.path}`);
      }
    }
  }

  return ctx;
}

/** Prints the command-level success message after all validation stages pass. */
export function showSuccess(): void {
  console.log(green("\nValidation passed.\n"));
}

/** Prints a non-blocking command result when some evidence could not be validated. */
export function showIncomplete(): void {
  console.warn(yellow("\nValidation completed with warnings.\n"));
}

function printStorageVariable(output: Pick<Console, "error">, variable: StorageVariableReference): void {
  const name = variable.structName
    ? `${variable.structName}.${variable.variableName}`
    : variable.variableName;
  output.error(`  ${variable.contractName}: ${name}`);
  output.error(`      Type: ${variable.typeName}`);
  output.error(`      Storage path: ${variable.storagePath}`);
  output.error(`      Source: ${variable.sourceName}`);
}

function printUncertainStorageVariable(output: Pick<Console, "warn">, variable: StorageVariableReference): void {
  const name = variable.structName
    ? `${variable.structName}.${variable.variableName}`
    : variable.variableName;
  output.warn(yellow(`  ${variable.contractName}: ${name}`));
  output.warn(yellow(`      Type: ${variable.typeName}`));
  output.warn(yellow(`      Storage path: ${variable.storagePath}`));
  output.warn(yellow(`      Source: ${variable.sourceName}`));
}

function printStorageRecord(output: Pick<Console, "error">, record: VirtualStorageLayoutRecord): void {
  output.error(`  ${record.contractName}: ${record.structName ?? "storage layout"}`);
  output.error(`    ${record.sourceName}`);
}
