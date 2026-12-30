import type { ComposeContext, ModuleState } from "../context/types";
import type { IFrameworkAdapter } from "../adapters/IFrameworkAdapter/interface";
import { Context } from "../context/context";
import { PreviewModule } from "../modules/preview/module";
import { createPreviewDiagnostics } from "../modules/preview/output";
import type { PreviewProject, PreviewSnapshot } from "../modules/preview/types";
import { LockFileModule } from "../modules/lockFile/module";
import type { LockFileState } from "../modules/lockFile/types";
import type { VirtualStorageLayoutResult } from "../modules/validation/types";
import { ValidationModule } from "../modules/validation/module";
import { DependencyResolver } from "../resolver/dependencyResolver";
import { DependencyKey } from "../resolver/dependencyKey";
import { SourceValidationPipeline } from "./sourceValidationPipeline";
import { BytecodeValidationPipeline } from "./bytecodeValidationPipeline";
import { BytecodeValidationModule } from "../modules/bytecodeValidation/module";
import { showBytecodeValidationReport } from "../modules/bytecodeValidation/output";
import { toComposeError } from "../utils/errors";

/** Plan one ERC-8153 upgrade without transactions or config/lock writes. */
export const PreviewPipeline = {
  async execute(ctx: ComposeContext): Promise<ComposeContext> {
    const diagnostics = createPreviewDiagnostics();
    try {
      ctx = await PreviewModule.locateProject(ctx);
      ctx = await LockFileModule.readLockFile(ctx);
      const lock = ctx.state.lockFile as ModuleState<LockFileState>;
      if (!lock.success || !lock.result) throw new Error(lock.error?.message ?? "compose.lock has no deployed diamond address.");
      ctx = await PreviewModule.loadProject(ctx, lock.result.lock);
      const project = (ctx.state.previewProject as ModuleState<PreviewProject>).result!;
      const frameworkKey = project.framework as DependencyKey;
      const dependencies = await DependencyResolver.resolve([
        { key: frameworkKey }, { key: DependencyKey.Hashing },
        { key: DependencyKey.RPC, params: { resolvedChain: project.chain } },
        { key: DependencyKey.Diamond, params: { resolvedChain: project.chain } },
      ]);
      const framework = dependencies[frameworkKey] as IFrameworkAdapter | undefined;
      if (!framework || !dependencies.hashing || !dependencies.rpc || !dependencies.diamond)
        throw new Error("Preview dependencies were not resolved.");

      const sourceChild = Context.create();
      sourceChild.param = {
        projectRoot: project.root, framework: project.framework, validationProject: project.validationProject,
      };
      const source = await SourceValidationPipeline.execute(sourceChild);
      ctx.state.previewSourceValidation = { success: source.status.success, state: source.state, status: source.status };
      await ValidationModule.showReport(source, diagnostics);
      if (!source.status.success) {
        diagnostics.flush(console.error);
        const error = source.status.error ?? {
          code: "UPGRADE_SOURCE_VALIDATION_FAILED", message: "Source validation failed.", nativeError: null,
        };
        ctx.state.preview = { success: false, result: null, error };
        ctx.status = { success: false, stopped: true, failedAt: "preview", error };
        return ctx;
      }

      ctx = await PreviewModule.observe(ctx, project, { rpc: dependencies.rpc, diamond: dependencies.diamond });
      ctx = await PreviewModule.buildPlan(ctx, project, source, { framework, hashing: dependencies.hashing });
      const snapshot = (ctx.state.previewSnapshot as ModuleState<PreviewSnapshot>).result!;
      const storage = source.state.validationVirtualStorageLayout as ModuleState<VirtualStorageLayoutResult>;
      const bytecodeChild = Context.create();
      bytecodeChild.param = {
        projectRoot: project.root, diamondName: project.diamondName, chainKey: project.chainKey,
        instance: project.instance, diamondAddress: project.diamondAddress, blockNumber: snapshot.blockNumber,
        resolvedChain: project.chain, virtualStorageRecords: storage.result!.records,
      };
      const bytecode = await BytecodeValidationPipeline.execute(bytecodeChild);
      ctx.state.previewBytecodeValidation = { success: bytecode.status.success, state: bytecode.state, status: bytecode.status };
      ctx = BytecodeValidationModule.mergeDeployments(ctx, [bytecode]);
      showBytecodeValidationReport(ctx, diagnostics);
      ctx = PreviewModule.report(ctx, bytecode.status.success, diagnostics);
      const result = ctx.state.preview as ModuleState;
      if (!result.success) ctx.status = { success: false, stopped: true, failedAt: "preview", error: result.error };
      return ctx;
    } catch (error) {
      diagnostics.flush(console.error);
      const resolved = toComposeError(error, "UPGRADE_PREVIEW_FAILED", "Unable to preview upgrade.");
      ctx = PreviewModule.recordFailure(ctx, resolved);
      ctx.status = { success: false, stopped: true, failedAt: "preview", error: resolved };
      return ctx;
    }
  },
};
