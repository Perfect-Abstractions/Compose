import type { ComposeContext, ModuleState } from "../context/types";
import { LockFileModule } from "../modules/lockFile/module";
import type { ComposeLock } from "../modules/lockFile/types";
import type { ResolvedChainConfig } from "../utils/chainConfig";
import { DependencyKey } from "../resolver/dependencyKey";
import { DependencyResolver } from "../resolver/dependencyResolver";
import { StatusModule } from "../modules/status/module";
import type { DiamondStatus, StatusProject } from "../modules/status/types";

/** Inspect selected targets independently without changing config or lock state. */
export const StatusPipeline = {
  async execute(ctx: ComposeContext): Promise<ComposeContext> {
    ctx = await StatusModule.loadProject(ctx);
    ctx = await LockFileModule.readLockFile(ctx);
    const lockState = ctx.state.lockFile as ModuleState<{ lock: ComposeLock } | null>;
    if (!lockState.success) throw new Error(lockState.error?.message ?? "Invalid compose.lock.");
    const lock = lockState.result?.lock;
    ctx = StatusModule.selectTargets(ctx, lock);
    const project = (ctx.state.statusProject as ModuleState<StatusProject>).result!;
    const key = project.framework === "foundry" ? DependencyKey.Foundry : DependencyKey.Hardhat;
    const resolved = await DependencyResolver.resolve([{ key }]);
    const framework = resolved[key];
    if (!framework) throw new Error("Status framework dependency was not resolved.");
    ctx = await StatusModule.compile(ctx, project, framework);
    const results: DiamondStatus[] = [];
    for (const target of project.targets) {
      if (!target.deployment) {
        ctx = StatusModule.notDeployed(ctx, target);
        results.push((ctx.state.statusTarget as ModuleState<DiamondStatus>).result!);
        continue;
      }
      try {
        ctx = await StatusModule.resolveChain(ctx, project, target);
        const chain = (ctx.state.statusChain as ModuleState<ResolvedChainConfig>).result!;
        const dependencies = await DependencyResolver.resolve([
          { key: DependencyKey.RPC, params: { resolvedChain: chain } },
          { key: DependencyKey.Diamond, params: { resolvedChain: chain } },
        ]);
        if (!dependencies.rpc || !dependencies.diamond)
          throw new Error("Status chain dependencies were not resolved.");
        ctx = await StatusModule.compare(ctx, target, project, {
          rpc: dependencies.rpc,
          diamond: dependencies.diamond,
          framework,
        });
        results.push((ctx.state.statusTarget as ModuleState<DiamondStatus>).result!);
      } catch (error) {
        ctx = StatusModule.recordReadFailure(ctx, target, error);
        results.push((ctx.state.statusTarget as ModuleState<DiamondStatus>).result!);
      }
    }
    ctx = StatusModule.report(ctx, results);
    if (!ctx.state.status.success) {
      ctx.status = { success: false, stopped: true, failedAt: "status", error: null };
    }
    return ctx;
  },
};
