import type { ComposeContext } from "../context/types";
import type { IFrameworkAdapter } from "../adapters/IFrameworkAdapter/interface";
import type { ValidationProject } from "../modules/validation/project";
import { ValidationModule } from "../modules/validation/module";
import { DependencyResolver } from "../resolver/dependencyResolver";
import { DependencyKey } from "../resolver/dependencyKey";

/** Validate only the explicitly selected source model in an isolated child context. */
export const SourceValidationPipeline = {
  async execute(ctx: ComposeContext): Promise<ComposeContext> {
    const framework = String(ctx.param.framework) as DependencyKey;
    const dependencies = await DependencyResolver.resolve([{ key: framework }, { key: DependencyKey.Hashing }]);
    const adapter = dependencies[framework] as IFrameworkAdapter | undefined;
    if (!adapter || !dependencies.hashing) throw new Error("Source validation dependencies were not resolved.");
    ctx = await ValidationModule.validateProjectSources(
      ctx, ctx.param.validationProject as ValidationProject, adapter, dependencies.hashing,
    );
    const state = ctx.state.validationSourceProject;
    if (!state.success) ctx.status = {
      success: false, stopped: true, failedAt: "validationSourceProject",
      error: "error" in state ? state.error : null,
    };
    return ValidationModule.showReport(ctx);
  },
};
