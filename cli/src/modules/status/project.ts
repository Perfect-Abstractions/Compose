import { loadComposeProjectFile } from "../../utils/composeProjectFile";
import type { ComposeLock } from "../lockFile/types";
import type { StatusProject, StatusTarget } from "./types";

/** Load the project configuration once before lock and target resolution. */
export async function loadStatusProject(startDirectory: string): Promise<StatusProject> {
  const file = await loadComposeProjectFile(startDirectory);
  if (!file) throw new Error("compose.json not found. Navigate to a Compose project directory.");
  const config = file.composeJson as Record<string, unknown>;
  if (!config || (config.framework !== "foundry" && config.framework !== "hardhat"))
    throw new Error("compose.json must define a supported framework.");
  const diamonds = config.diamonds as Record<string, unknown> | undefined;
  const chains = config.chains as Record<string, unknown> | undefined;
  if (!diamonds || !chains) throw new Error("compose.json must define diamonds and chains.");
  return { root: file.root, framework: config.framework, config, targets: [] };
}

/** Select targets from the loaded configuration without reading it again. */
export function selectStatusTargets(
  project: StatusProject,
  filters: { diamond?: unknown; chain?: unknown; instance?: unknown },
  lock?: ComposeLock,
): StatusTarget[] {
  const diamonds = project.config.diamonds as Record<string, unknown>;
  const chains = project.config.chains as Record<string, unknown>;
  const names = [...new Set([...Object.keys(diamonds), ...Object.keys(lock?.deployments ?? {})])];
  if (filters.diamond && !names.includes(String(filters.diamond)))
    throw new Error(`Unknown diamond '${filters.diamond}'.`);
  if (filters.chain && !Object.hasOwn(chains, String(filters.chain)))
    throw new Error(`Unknown chain '${filters.chain}'.`);
  const targets: StatusTarget[] = [];
  for (const diamondName of names.filter((name) => !filters.diamond || name === filters.diamond)) {
    const chainKeys = [
      ...new Set([...Object.keys(chains), ...Object.keys(lock?.deployments[diamondName] ?? {})]),
    ];
    for (const chainKey of chainKeys.filter((key) => !filters.chain || key === filters.chain)) {
      const records = lock?.deployments[diamondName]?.[chainKey] ?? {};
      const instances = filters.instance ? [String(filters.instance)] : Object.keys(records);
      for (const instance of instances.length ? instances : ["default"])
        targets.push({ diamondName, chainKey, instance, deployment: records[instance] });
    }
  }
  return targets;
}
