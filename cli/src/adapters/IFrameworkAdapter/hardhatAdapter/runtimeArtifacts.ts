import fs from "node:fs/promises";
import path from "node:path";
import type { RuntimeArtifact } from "../types";
import { resolveHardhatArtifactSourceName } from "./helpers";

/** Read reference data from this artifact or its own build, never unrelated build output. */
export async function readHardhatRuntimeArtifact(
  projectRoot: string,
  sourcePath: string,
  contractName: string,
): Promise<RuntimeArtifact | undefined> {
  const sourceName = await resolveHardhatArtifactSourceName(projectRoot, sourcePath);
  if (!sourceName) return undefined;
  const packageRelative = path
    .relative(path.join(projectRoot, "node_modules"), sourcePath)
    .replace(/\\/g, "/");
  const sourceNames = [sourceName];
  if (!packageRelative.startsWith("../") && !path.isAbsolute(packageRelative))
    sourceNames.push(packageRelative);
  let artifact;
  let file = "";
  for (const candidate of new Set(sourceNames)) {
    file = path.join(projectRoot, "artifacts", candidate, `${contractName}.json`);
    try {
      artifact = JSON.parse(await fs.readFile(file, "utf8"));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (
    !artifact ||
    artifact.contractName !== contractName ||
    !sourceNames.includes(artifact.sourceName)
  )
    return undefined;
  if (
    typeof artifact.deployedBytecode === "string" &&
    artifact.immutableReferences &&
    artifact.deployedLinkReferences
  ) {
    return {
      bytecode: artifact.deployedBytecode,
      immutableReferences: artifact.immutableReferences,
      linkReferences: artifact.deployedLinkReferences,
    };
  }
  let buildFiles: string[] = [];
  if (typeof artifact.buildInfoId === "string" && /^[a-zA-Z0-9_-]+$/.test(artifact.buildInfoId)) {
    buildFiles = [".output.json", ".json"].map((suffix) =>
      path.join(projectRoot, "artifacts", "build-info", `${artifact.buildInfoId}${suffix}`),
    );
  } else {
    try {
      const debug = JSON.parse(await fs.readFile(file.replace(/\.json$/, ".dbg.json"), "utf8"));
      if (typeof debug.buildInfo === "string")
        buildFiles = [path.resolve(path.dirname(file), debug.buildInfo)];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  for (const buildFile of buildFiles) {
    let build;
    try {
      build = JSON.parse(await fs.readFile(buildFile, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const runtime = (build.output ?? build).contracts?.[
      artifact.inputSourceName ?? artifact.sourceName
    ]?.[contractName]?.evm?.deployedBytecode;
    if (typeof runtime?.object !== "string") continue;
    const object = runtime.object.startsWith("0x") ? runtime.object : `0x${runtime.object}`;
    if (object !== artifact.deployedBytecode) continue;
    return {
      bytecode: object,
      immutableReferences: runtime.immutableReferences ?? {},
      linkReferences: runtime.linkReferences ?? {},
    };
  }
  return undefined;
}
