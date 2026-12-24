import { ComposeContext } from "../../context/types";
import { InitPipeline } from "../../pipelines/initPipeline";
import { InfoPipeline } from "../../pipelines/infoPipeline";
import { CatalogPipeline } from "../../pipelines/catalogPipeline";
import { BuildPipeline } from "../../pipelines/buildPipeline";
import { TestPipeline } from "../../pipelines/testPipeline";
import { RPCPipeline } from "../../pipelines/rpcPipeline";
import { InspectPipeline } from "../../pipelines/inspectPipeline";
import { ValidatePipeline } from "../../pipelines/validatePipeline";
import { InstallPipeline } from "../../pipelines/installPipeline";
import { RemovePipeline } from "../../pipelines/removePipeline";
import { DeployPipeline } from "../../pipelines/deployPipeline";
import { AccountPipeline } from "../../pipelines/accountPipeline";
import { StatusPipeline } from "../../pipelines/statusPipeline";
import { PreviewPipeline } from "../../pipelines/previewPipeline";

/**
 * Pipeline builder module that routes CLI commands to their corresponding pipelines.
 *
 * Dispatches by command name (`init`, `validate`).
 *
 * Used by {@link EntryPipeline} for top-level command routing.
 */
export const PipelineBuilderModule = {
  /**
   * Routes the execution context to the appropriate pipeline based on the
   * command in `ctx.param.command`.
   * 
   * Unknown or missing command — sets `ctx.state.commandRouting` with a
   *   `COMMAND_NOT_SUPPORTED` error.
   *
   * @param ctx - The compose context with `param.command` populated by the args parser.
   * @returns The context enriched with `commandSelected` or `commandRouting` state.
   */
  async route(ctx: ComposeContext): Promise<ComposeContext> {
    switch (ctx.param.command) {
      case "preview":
        ctx.state.commandSelected = { success: true, result: { command: "preview" }, error: null };
        return PreviewPipeline.execute(ctx);
      case "status":
        ctx.state.commandSelected = { success: true, result: { command: "status" }, error: null };
        return StatusPipeline.execute(ctx);
      case "init":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command, framework: ctx.param.framework },
          error: null,
        };
        return InitPipeline.execute(ctx);
      case "validate":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command },
          error: null,
        };
        return ValidatePipeline.execute(ctx);
      case "info":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command },
          error: null,
        };
        return InfoPipeline.execute(ctx);
      case "catalog":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command },
          error: null,
        };
        return CatalogPipeline.execute(ctx);
      case "build":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command },
          error: null,
        };
        return BuildPipeline.execute(ctx);
      case "test":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command },
          error: null,
        };
        return TestPipeline.execute(ctx);
      case "rpc":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command, chain: ctx.param.chain },
          error: null,
        };
        return RPCPipeline.execute(ctx);
      case "inspect":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command, address: ctx.param.address, chain: ctx.param.chain },
          error: null,
        };
        return InspectPipeline.execute(ctx);
      case "install":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command, diamond: ctx.param.diamond },
          error: null,
        };
        return InstallPipeline.execute(ctx);
      case "remove":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command, diamond: ctx.param.diamond },
          error: null,
        };
        return RemovePipeline.execute(ctx);
      case "deploy":
        ctx.state.commandSelected = {
          success: true,
          result: {
            command: ctx.param.command,
            diamond: ctx.param.diamond,
            chain: ctx.param.chain,
            instance: ctx.param.instance,
            account: ctx.param.account,
          },
          error: null,
        };
        return DeployPipeline.execute(ctx);
      case "account":
        ctx.state.commandSelected = {
          success: true,
          result: { command: ctx.param.command, action: ctx.param.action },
          error: null,
        };
        return AccountPipeline.execute(ctx);
      default:
        ctx.state.commandRouting = {
          success: false,
          result: null,
          error: {
            code: "COMMAND_NOT_SUPPORTED",
            message: `Unknown command: ${ctx.param.command}. Run 'compose --help' for usage.`,
            nativeError: null,
          },
        };
        return ctx;
    }
  },
};
