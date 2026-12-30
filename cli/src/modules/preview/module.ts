import type { ComposeContext, ComposeError, ModuleState } from "../../context/types";
import type { ComposeLock } from "../lockFile/types";
import type { IRPCAdapter } from "../../adapters/IRPCAdapter/interface";
import type { IDiamondAdapter } from "../../adapters/IDiamondAdapter/interface";
import type { IFrameworkAdapter } from "../../adapters/IFrameworkAdapter/interface";
import type { IHashingAdapter } from "../../adapters/IHashingAdapter/interface";
import { locateComposeProjectFile } from "../../utils/composeProjectFile";
import { loadPreviewProject } from "./project";
import { observePreviewDiamond, readDesiredPreviewFacets } from "./evidence";
import { buildUpgradePreview } from "./plan";
import { showPreviewFailure, showUpgradePreview, type PreviewDiagnostics } from "./output";
import type { PreviewProject, PreviewSnapshot, UpgradePreviewPlan } from "./types";

/** Read-only preview actions. Pipelines own execution status and child results. */
export const PreviewModule = {
  recordFailure(ctx: ComposeContext, error: ComposeError): ComposeContext {
    showPreviewFailure(error.message);
    ctx.state.preview = { success: false, result: null, error };
    return ctx;
  },

  async locateProject(ctx: ComposeContext): Promise<ComposeContext> {
    const file = await locateComposeProjectFile(String(ctx.param.projectRoot ?? process.cwd()));
    if (!file) throw new Error("compose.json not found. Navigate to a Compose project directory.");
    ctx.param.projectRoot = file.root;
    return ctx;
  },

  async loadProject(ctx: ComposeContext, lock: ComposeLock): Promise<ComposeContext> {
    const project = await loadPreviewProject(ctx, lock);
    ctx.state.previewProject = { success: true, result: project, error: null };
    return ctx;
  },

  async observe(
    ctx: ComposeContext, project: PreviewProject,
    dependencies: { rpc: IRPCAdapter; diamond: IDiamondAdapter },
  ): Promise<ComposeContext> {
    const snapshot = await observePreviewDiamond(project, dependencies.rpc, dependencies.diamond);
    ctx.state.previewSnapshot = { success: true, result: snapshot, error: null };
    return ctx;
  },

  async buildPlan(
    ctx: ComposeContext, project: PreviewProject, validation: ComposeContext,
    dependencies: { framework: IFrameworkAdapter; hashing: IHashingAdapter },
  ): Promise<ComposeContext> {
    const facets = await readDesiredPreviewFacets(project, validation, dependencies.framework, dependencies.hashing);
    const snapshot = (ctx.state.previewSnapshot as ModuleState<PreviewSnapshot>).result!;
    const plan = buildUpgradePreview(project, snapshot, facets, dependencies.hashing);
    ctx.state.previewPlan = { success: plan.executable, result: plan, error: null };
    return ctx;
  },

  report(ctx: ComposeContext, validationSuccess: boolean, diagnostics: PreviewDiagnostics): ComposeContext {
    const plan = (ctx.state.previewPlan as ModuleState<UpgradePreviewPlan>).result!;
    const success = plan.executable && validationSuccess;
    showUpgradePreview(plan, validationSuccess, diagnostics);
    ctx.state.preview = {
      success, result: plan,
      error: success ? null : {
        code: plan.executable ? "UPGRADE_VALIDATION_FAILED" : "UPGRADE_EXECUTION_CONFLICT",
        message: plan.executable ? "Upgrade validation failed." : "The proposed upgrade cannot execute in one native upgrade call.",
        nativeError: null,
      },
    };
    return ctx;
  },
};
