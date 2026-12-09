import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatusPipeline } from "../../../src/pipelines/statusPipeline";
import { DependencyResolver } from "../../../src/resolver/dependencyResolver";
import { DependencyKey } from "../../../src/resolver/dependencyKey";
import type { DiamondStatus } from "../../../src/modules/status/types";
import { parseArgs } from "../../../src/comander";
import type { ModuleState } from "../../../src/context/types";
import { createStatusHarness } from "./harness";

afterEach(() => vi.restoreAllMocks());

describe("StatusPipeline", () => {
  it("registers optional filters without defaulting to one chain or instance", () => {
    expect(parseArgs(["node", "compose", "status"])).toEqual({ command: "status", flags: {} });
    expect(
      parseArgs(["node", "compose", "status", "--chain", "local", "--instance", "second"]),
    ).toEqual({ command: "status", flags: { chain: "local", instance: "second" } });
  });

  it("reports every chain/instance, isolates RPC failure and preserves config/lock", async () => {
    const h = await createStatusHarness();
    try {
      h.project.config.chains = {
        local: { chainId: 31337, rpc: "http://localhost:8545" },
        broken: { chainId: 1, rpc: "http://localhost:1" },
      };
      h.lock.deployments.Vault.local = {
        default: h.target.deployment!,
        second: h.target.deployment!,
      } as typeof h.lock.deployments.Vault.local;
      Object.assign(h.lock.deployments.Vault, { broken: { default: h.target.deployment } });
      await fs.writeFile(path.join(h.root, "compose.json"), JSON.stringify(h.project.config));
      await fs.writeFile(path.join(h.root, "compose.lock"), JSON.stringify(h.lock));
      const before = await fs.readFile(path.join(h.root, "compose.lock"), "utf8");
      const reads = vi.spyOn(fs, "readFile");
      vi.spyOn(DependencyResolver, "resolve").mockImplementation(async (requests) => {
        if (
          requests.some(
            (request) =>
              (request.params?.resolvedChain as { chainKey?: string })?.chainKey === "broken",
          )
        )
          throw new Error("Endpoint unavailable");
        return {
          [DependencyKey.Foundry]: h.dependencies.framework,
          [DependencyKey.RPC]: h.dependencies.rpc,
          [DependencyKey.Diamond]: h.dependencies.diamond,
        };
      });
      await StatusPipeline.execute(h.ctx);
      const results = (h.ctx.state.status as ModuleState<DiamondStatus[]>).result!;
      expect(results.map((result) => [result.chainKey, result.instance, result.addresses])).toEqual(
        [
          ["local", "default", "match"],
          ["local", "second", "match"],
          ["broken", "default", "rpc-error"],
        ],
      );
      expect(h.ctx.status.success).toBe(false);
      const composeReads = reads.mock.calls.filter(
        ([file]) => String(file) === path.join(h.root, "compose.json"),
      );
      expect(composeReads).toHaveLength(1);
      expect(await fs.readFile(path.join(h.root, "compose.lock"), "utf8")).toBe(before);
    } finally {
      await h.cleanup();
    }
  });

  it("does not need RPC or compilation for undeployed diamonds, including nested cwd", async () => {
    const h = await createStatusHarness();
    try {
      await fs.rm(path.join(h.root, "compose.lock"));
      const nested = path.join(h.root, "nested");
      await fs.mkdir(nested);
      h.ctx.param.projectRoot = nested;
      vi.spyOn(DependencyResolver, "resolve").mockResolvedValue({
        foundry: h.dependencies.framework,
      });
      await StatusPipeline.execute(h.ctx);
      expect((h.ctx.state.status as ModuleState<DiamondStatus[]>).result![0].addresses).toBe(
        "not-deployed",
      );
      expect(h.framework.compile).not.toHaveBeenCalled();
      expect(h.rpc.getBlockNumber).not.toHaveBeenCalled();
    } finally {
      await h.cleanup();
    }
  });

  it("owns the command failure verdict while modules retain their own result", async () => {
    const h = await createStatusHarness();
    try {
      h.rpc.getCode.mockResolvedValue("0x6002");
      vi.spyOn(DependencyResolver, "resolve").mockResolvedValue({
        foundry: h.dependencies.framework,
        rpc: h.dependencies.rpc,
        diamond: h.dependencies.diamond,
      });
      await StatusPipeline.execute(h.ctx);
      expect(h.ctx.state.status.success).toBe(false);
      expect(h.ctx.status).toEqual({
        success: false,
        stopped: true,
        failedAt: "status",
        error: null,
      });
    } finally {
      await h.cleanup();
    }
  });
});
