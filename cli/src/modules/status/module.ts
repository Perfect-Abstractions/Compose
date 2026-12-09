import type { ComposeContext, ModuleState } from "../../context/types";
import type { IFrameworkAdapter } from "../../adapters/IFrameworkAdapter/interface";
import type { DiamondStatus, StatusCompilation, StatusProject, StatusTarget } from "./types";
import { resolveStatusSources } from "./sources";
import { compareDiamondStatus, type StatusDependencies } from "./comparison";
import { showStatus } from "./output";
import type { ComposeLock } from "../lockFile/types";
import { loadStatusProject, selectStatusTargets } from "./project";
import { createReadFailureStatus, createTargetStatus, hasStatusDifferences } from "./results";
import { resolveChainConfig } from "../../utils/chainConfig";

/** Pipeline-facing status actions, with source/code helpers grouped by context. */
export const StatusModule = {
  async loadProject(ctx: ComposeContext): Promise<ComposeContext> {
    const project = await loadStatusProject(String(ctx.param.projectRoot ?? process.cwd()));
    ctx.param.projectRoot = project.root;
    ctx.state.statusProject = { success: true, result: project, error: null };
    return ctx;
  },

  selectTargets(ctx: ComposeContext, lock?: ComposeLock): ComposeContext {
    const project = (ctx.state.statusProject as ModuleState<StatusProject>).result!;
    const targets = selectStatusTargets(project, ctx.param, lock);
    ctx.state.statusProject = { success: true, result: { ...project, targets }, error: null };
    return ctx;
  },

  async resolveChain(
    ctx: ComposeContext,
    project: StatusProject,
    target: StatusTarget,
  ): Promise<ComposeContext> {
    const chain = await resolveChainConfig({
      chainKey: target.chainKey,
      composeJson: project.config,
    });
    ctx.state.statusChain = { success: true, result: chain, error: null };
    return ctx;
  },

  async compile(
    ctx: ComposeContext,
    project: StatusProject,
    framework: IFrameworkAdapter,
  ): Promise<ComposeContext> {
    const compilation: StatusCompilation = { sources: {}, errors: {}, facetErrors: {} };
    for (const name of new Set(
      project.targets.filter((target) => target.deployment).map((target) => target.diamondName),
    )) {
      try {
        const resolution = await resolveStatusSources(project, name);
        compilation.sources[name] = resolution.sources;
        compilation.facetErrors[name] = resolution.errors;
      } catch (error) {
        compilation.errors[name] =
          error instanceof Error ? error.message : "Source resolution failed.";
      }
    }
    if (Object.values(compilation.sources).some((facets) => facets.length)) {
      try {
        await framework.compile(project.root);
      } catch (error) {
        compilation.compileError = error instanceof Error ? error.message : "Compilation failed.";
      }
    }
    ctx.state.statusCompile = {
      success: !compilation.compileError,
      result: compilation,
      error: null,
    };
    return ctx;
  },

  async compare(
    ctx: ComposeContext,
    target: StatusTarget,
    project: StatusProject,
    dependencies: StatusDependencies,
  ): Promise<ComposeContext> {
    const compilation = (ctx.state.statusCompile as ModuleState<StatusCompilation>).result!;
    const result = await compareDiamondStatus(
      target,
      project.root,
      compilation.sources[target.diamondName] ?? [],
      dependencies,
      compilation.compileError ?? compilation.errors[target.diamondName],
      compilation.facetErrors[target.diamondName],
    );
    ctx.state.statusTarget = { success: true, result, error: null };
    return ctx;
  },

  report(ctx: ComposeContext, results: DiamondStatus[]): ComposeContext {
    showStatus(results);
    ctx.state.status = { success: !hasStatusDifferences(results), result: results, error: null };
    return ctx;
  },

  notDeployed(ctx: ComposeContext, target: StatusTarget): ComposeContext {
    ctx.state.statusTarget = { success: true, result: createTargetStatus(target), error: null };
    return ctx;
  },

  recordReadFailure(ctx: ComposeContext, target: StatusTarget, error: unknown): ComposeContext {
    ctx.state.statusTarget = {
      success: true,
      result: createReadFailureStatus(target, error),
      error: null,
    };
    return ctx;
  },
};
