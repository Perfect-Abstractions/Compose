import type { RuntimeArtifact } from "../../adapters/IFrameworkAdapter/types";
import { stripBytecodeMetadata } from "../../utils/bytecodeMetadata";

/** Never wildcard-match deployment substitutions against unknown on-chain values. */
export function compareRuntimeBytecode(
  artifact: RuntimeArtifact,
  observed: string,
): {
  status: "match" | "mismatch" | "unavailable";
  reason?: string;
} {
  if (!/^(0x)?(?:[a-fA-F0-9]{2})+$/.test(artifact.bytecode))
    return {
      status: "unavailable",
      reason: "Compiled runtime contains unresolved library placeholders or invalid bytecode.",
    };
  if (Object.values(artifact.immutableReferences).some((refs) => refs.length > 0))
    return {
      status: "unavailable",
      reason: "Immutable deployment values are not available for exact comparison.",
    };
  if (
    Object.values(artifact.linkReferences).some((libraries) =>
      Object.values(libraries).some((refs) => refs.length > 0),
    )
  )
    return {
      status: "unavailable",
      reason: "Library deployment addresses are not available for exact comparison.",
    };
  return {
    status:
      stripBytecodeMetadata(artifact.bytecode) === stripBytecodeMetadata(observed)
        ? "match"
        : "mismatch",
  };
}
