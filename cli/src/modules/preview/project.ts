import { getAddress } from "viem";
import type { ComposeContext } from "../../context/types";
import { loadComposeProjectFile } from "../../utils/composeProjectFile";
import { resolveChainConfig } from "../../utils/chainConfig";
import { loadValidationProject } from "../validation/project";
import type { ComposeLock } from "../lockFile/types";
import type { PreviewProject } from "./types";

/** Scope source resolution to one selected diamond, not unrelated project entries. */
export async function loadPreviewProject(ctx: ComposeContext, lock: ComposeLock): Promise<PreviewProject> {
  const file = await loadComposeProjectFile(String(ctx.param.projectRoot ?? process.cwd()));
  if (!file) throw new Error("compose.json not found. Navigate to a Compose project directory.");
  const config = file.composeJson as Record<string, unknown>;
  if (config.framework !== "foundry" && config.framework !== "hardhat")
    throw new Error("compose.json must define a supported framework.");
  const diamonds = config.diamonds as Record<string, unknown> | undefined;
  const names = Object.keys(diamonds ?? {});
  const diamondName = ctx.param.diamond === undefined && names.length === 1
    ? names[0] : String(ctx.param.diamond ?? "");
  if (!diamondName || !Object.hasOwn(diamonds ?? {}, diamondName))
    throw new Error("Select a configured diamond with --diamond <name>.");
  const chainKey = String(ctx.param.chain ?? "local");
  const instance = String(ctx.param.instance ?? "default");
  const record = lock.deployments[diamondName]?.[chainKey]?.[instance];
  if (!record) throw new Error(`No recorded diamond address for ${diamondName} / ${chainKey} / ${instance}.`);
  ctx.param.projectRoot = file.root;
  const validationProject = await loadValidationProject(ctx, {
    ...config, diamonds: { [diamondName]: diamonds![diamondName] },
  });
  const chain = await resolveChainConfig({ composeJson: config, chainKey, projectRoot: file.root });
  return {
    root: file.root, config, framework: config.framework, diamondName, chainKey, instance,
    diamondAddress: getAddress(record.diamond), chain, validationProject,
  };
}
