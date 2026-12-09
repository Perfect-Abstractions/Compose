import fs from "node:fs/promises";
import path from "node:path";
import type { RuntimeArtifact } from "../types";
import { listJsonFiles } from "../../../utils/solidityAst";

/** Match the compiler source identity, not just a possibly duplicated basename. */
export async function readFoundryRuntimeArtifact(
  projectRoot: string,
  sourcePath: string,
  contractName: string,
): Promise<RuntimeArtifact | undefined> {
  const matches: RuntimeArtifact[] = [];
  for (const file of await listJsonFiles(path.join(projectRoot, "out"))) {
    if (path.basename(file) !== `${contractName}.json`) continue;
    const artifact = JSON.parse(await fs.readFile(file, "utf8"));
    const metadata =
      typeof artifact.metadata === "string" ? JSON.parse(artifact.metadata) : artifact.metadata;
    const target = metadata?.settings?.compilationTarget as Record<string, string> | undefined;
    const source = target && Object.entries(target).find(([, name]) => name === contractName)?.[0];
    if (!source || path.resolve(projectRoot, source) !== path.resolve(sourcePath)) continue;
    const runtime = artifact.deployedBytecode;
    if (typeof runtime?.object !== "string") continue;
    matches.push({
      bytecode: runtime.object,
      immutableReferences: runtime.immutableReferences ?? {},
      linkReferences: runtime.linkReferences ?? {},
    });
  }
  if (matches.length > 1)
    throw new Error(`Multiple runtime artifacts for ${sourcePath}:${contractName}.`);
  return matches[0];
}
