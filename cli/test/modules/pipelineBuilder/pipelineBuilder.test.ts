import { describe, expect, it, vi } from "vitest";
import { Context } from "../../../src/context/context";
import { PipelineBuilderModule } from "../../../src/modules/pipelineBuilder/module";
import { TestPipeline } from "../../../src/pipelines/testPipeline";
import { ValidatePipeline } from "../../../src/pipelines/validatePipeline";
import { StatusPipeline } from "../../../src/pipelines/statusPipeline";

describe("PipelineBuilderModule", () => {
  it("routes status to StatusPipeline", async () => {
    const ctx = Context.create();
    ctx.param.command = "status";
    const execute = vi.spyOn(StatusPipeline, "execute").mockResolvedValue(ctx);
    try {
      expect(await PipelineBuilderModule.route(ctx)).toBe(ctx);
      expect(execute).toHaveBeenCalledWith(ctx);
    } finally {
      execute.mockRestore();
    }
  });
  it("routes the validate command to ValidatePipeline", async () => {
    const ctx = Context.create();
    ctx.param.command = "validate";
    const execute = vi.spyOn(ValidatePipeline, "execute").mockResolvedValue(ctx);

    try {
      const result = await PipelineBuilderModule.route(ctx);

      expect(result).toBe(ctx);
      expect(execute).toHaveBeenCalledWith(ctx);
      expect(ctx.state.commandSelected?.success).toBe(true);
    } finally {
      execute.mockRestore();
    }
  });

  it("routes the test command to TestPipeline", async () => {
    const ctx = Context.create();
    ctx.param.command = "test";
    const execute = vi.spyOn(TestPipeline, "execute").mockResolvedValue(ctx);

    try {
      const result = await PipelineBuilderModule.route(ctx);

      expect(result).toBe(ctx);
      expect(execute).toHaveBeenCalledWith(ctx);
      expect(ctx.state.commandSelected?.success).toBe(true);
    } finally {
      execute.mockRestore();
    }
  });
});
