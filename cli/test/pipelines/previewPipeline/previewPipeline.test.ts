import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PreviewPipeline } from "../../../src/pipelines/previewPipeline";
import { DependencyRegistry } from "../../../src/resolver/dependencyRegistry";
import { DependencyKey } from "../../../src/resolver/dependencyKey";
import type { ModuleState } from "../../../src/context/types";
import type { UpgradePreviewPlan } from "../../../src/modules/preview/types";
import { parseArgs } from "../../../src/comander";
import { foundryAdapter } from "../../../src/adapters/IFrameworkAdapter/foundryAdapter/adapter";
import { createPreviewHarness, oldAddress } from "./harness";

function boundaries(h: Awaited<ReturnType<typeof createPreviewHarness>>) {
  vi.spyOn(DependencyRegistry, DependencyKey.RPC).mockResolvedValue(h.rpc);
  vi.spyOn(DependencyRegistry, DependencyKey.Diamond).mockResolvedValue(h.diamond);
}

afterEach(() => vi.restoreAllMocks());

describe("preview pipeline", () => {
  it("registers the preview command and scoped target flags", () => {
    expect(parseArgs(["node", "compose", "preview", "--diamond", "A", "--chain", "local", "--instance", "test"]))
      .toEqual({ command: "preview", flags: { diamond: "A", chain: "local", instance: "test" } });
  });

  it("reads only the diamond address from a stale lock and reports a real compiled no-op", async () => {
    const h = await createPreviewHarness();
    const logs = vi.spyOn(console, "log");
    try {
      boundaries(h);
      h.ctx.param.projectRoot = path.join(h.root, "src");
      const before = await fs.readFile(path.join(h.root, "compose.lock"), "utf8");
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.status.success, result.status.error?.message).toBe(true);
      const plan = (result.state.preview as ModuleState<UpgradePreviewPlan>).result!;
      expect(plan.unchanged).toHaveLength(3);
      expect(plan.add).toEqual([]);
      expect(plan.remove).toEqual([]);
      expect(plan.replace).toEqual([]);
      expect(result.state.previewSourceValidation).toHaveProperty("state.validationVirtualStorageLayout");
      expect(result.state.previewBytecodeValidation).toHaveProperty("state.bytecodeDeploymentValidation");
      expect(h.rpc.getBlockNumber).toHaveBeenCalledTimes(1);
      expect(vi.mocked(h.rpc.getCode).mock.calls.every(([, block]) => block === 50n)).toBe(true);
      expect(logs.mock.calls.flat().join(" ")).toContain("No upgrade required.");
      expect(await fs.readFile(path.join(h.root, "compose.lock"), "utf8")).toBe(before);
    } finally { await h.cleanup(); }
  }, 90_000);

  it("plans add/replace and warns for selectors absent from the final composition", async () => {
    const h = await createPreviewHarness();
    try {
      boundaries(h);
      const facets = h.config.diamonds.TestDiamond.facets as Record<string, unknown>;
      delete facets.CounterFacet;
      facets.CounterFacetV2 = h.registration("CounterFacetV2");
      facets.AddedFacet = h.registration("AddedFacet");
      await h.write();
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.status.success, result.status.error?.message).toBe(true);
      const plan = (result.state.preview as ModuleState<UpgradePreviewPlan>).result!;
      expect(plan.replace[0].oldFacet.address).toBe(oldAddress);
      expect(plan.replace[0].newFacet.name).toBe("CounterFacetV2");
      expect(plan.add.map((facet) => facet.name)).toEqual(["AddedFacet"]);
      expect(plan.missingSelectors).toHaveLength(1);
    } finally { await h.cleanup(); }
  }, 90_000);

  it("blocks split execution even when the resulting source composition validates", async () => {
    const h = await createPreviewHarness();
    try {
      boundaries(h);
      const facets = h.config.diamonds.TestDiamond.facets as Record<string, unknown>;
      delete facets.CounterFacet;
      facets.SplitWriterFacet = h.registration("SplitWriterFacet");
      facets.SplitReaderFacet = h.registration("SplitReaderFacet");
      await h.write();
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.status.success).toBe(false);
      const plan = (result.state.preview as ModuleState<UpgradePreviewPlan>).result!;
      expect(plan.add).toEqual([]);
      expect(plan.remove).toEqual([]);
      expect(plan.replace.map((pair) => pair.newFacet.name)).toEqual(["SplitReaderFacet"]);
      expect(plan.conflicts).toMatchObject([
        { operation: "add", facetName: "SplitWriterFacet", owner: oldAddress },
      ]);
      expect(plan.missingSelectors).toEqual([]);
      expect((result.state.preview as ModuleState).error?.code).toBe("UPGRADE_EXECUTION_CONFLICT");
    } finally { await h.cleanup(); }
  }, 90_000);

  it.each(["duplicate", "storage"])("blocks %s source contradictions before on-chain planning", async (kind) => {
    const h = await createPreviewHarness();
    try {
      boundaries(h);
      const facets = h.config.diamonds.TestDiamond.facets as Record<string, unknown>;
      const name = kind === "duplicate" ? "CounterFacetV2" : "IncompatibleFacet";
      facets[name] = h.registration(name);
      await h.write();
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.status.success).toBe(false);
      expect(h.rpc.getBlockNumber).not.toHaveBeenCalled();
      expect(result.state.previewSourceValidation.success).toBe(false);
    } finally { await h.cleanup(); }
  }, 90_000);

  it("fails clearly for missing instance and retains config and lock", async () => {
    const h = await createPreviewHarness();
    try {
      h.ctx.param.instance = "missing";
      const before = await fs.readFile(path.join(h.root, "compose.lock"), "utf8");
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.status.success).toBe(false);
      expect((result.state.preview as ModuleState).error?.message).toContain("No recorded diamond address");
      expect(await fs.readFile(path.join(h.root, "compose.lock"), "utf8")).toBe(before);
    } finally { await h.cleanup(); }
  });

  it("blocks an old bytecode write that contradicts the desired full-diamond VSL", async () => {
    const h = await createPreviewHarness();
    const logs = vi.spyOn(console, "log");
    try {
      boundaries(h);
      const facets = h.config.diamonds.TestDiamond.facets as Record<string, unknown>;
      delete facets.CounterFacet;
      facets.IncompatibleFacet = h.registration("IncompatibleFacet");
      await h.write();
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.state.previewSourceValidation.success).toBe(true);
      expect(result.state.previewBytecodeValidation.success).toBe(false);
      expect(result.status.success).toBe(false);
      expect((result.state.preview as ModuleState).error?.code).toBe("UPGRADE_VALIDATION_FAILED");
      const output = logs.mock.calls.flat().join("\n");
      expect(output).toMatch(/Unchanged facets:[\s\S]*Bytecode validation failed[\s\S]*Expected: address[\s\S]*Warnings:/);
      expect(output.lastIndexOf("Bytecode validation warning")).toBeLessThan(output.indexOf("Bytecode validation failed"));
      expect(output).toMatch(/Warnings:[\s\S]*Missing selector:[\s\S]*Errors:[\s\S]*Upgrade preview blocked/);
    } finally { await h.cleanup(); }
  }, 90_000);

  it("isolates the selected diamond, chain and instance from unrelated sources", async () => {
    const h = await createPreviewHarness();
    try {
      boundaries(h);
      Object.assign(h.config.diamonds, { Unrelated: {
        contract: "missing.sol:Missing", facets: { Broken: { source: "local", contract: "missing.sol:Missing" } },
      } });
      Object.assign(h.config.chains, { staging: { chainId: 31337, rpc: "http://127.0.0.1:9999" } });
      Object.assign(h.lock.deployments.TestDiamond, { staging: { secondary: h.lock.deployments.TestDiamond.local.default } });
      h.ctx.param = { ...h.ctx.param, diamond: "TestDiamond", chain: "staging", instance: "secondary" };
      await h.write();
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.status.success, result.status.error?.message).toBe(true);
      expect((result.state.preview as ModuleState<UpgradePreviewPlan>).result).toMatchObject({
        diamondName: "TestDiamond", chainKey: "staging", instance: "secondary",
      });
    } finally { await h.cleanup(); }
  }, 90_000);

  it.each(["rpc", "empty-code", "invalid-export"])("reports %s failures rather than publishing a ready plan", async (failure) => {
    const h = await createPreviewHarness();
    try {
      boundaries(h);
      if (failure === "rpc") vi.mocked(h.diamond.facets).mockRejectedValue(new Error("RPC unavailable"));
      if (failure === "empty-code") vi.mocked(h.rpc.getCode).mockResolvedValue("0x");
      if (failure === "invalid-export") vi.mocked(h.rpc.readContract).mockResolvedValue("0x12");
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.status.success).toBe(false);
      expect((result.state.preview as ModuleState).error?.message).toMatch(/RPC unavailable|No runtime bytecode|invalid ERC-8153/);
    } finally { await h.cleanup(); }
  }, 90_000);

  it("routes a Hardhat project through its framework boundary using compiler AST evidence", async () => {
    const h = await createPreviewHarness();
    try {
      boundaries(h);
      const sources = await foundryAdapter.compileAst(h.ctx, [path.join(h.root, "src", "PreviewFacets.sol")]);
      const framework = { ...foundryAdapter, compileAst: vi.fn().mockResolvedValue(sources) };
      const factory = vi.spyOn(DependencyRegistry, DependencyKey.Hardhat).mockReturnValue(framework);
      Object.assign(h.config, { framework: "hardhat" });
      const facets = h.config.diamonds.TestDiamond.facets as Record<string, unknown>;
      for (const name of ["DiamondInspectFacet", "DiamondUpgradeFacet"])
        facets[name] = { source: "local", contract: `lib/Compose/src/diamond/${name}.sol:${name}` };
      await h.write();
      const result = await PreviewPipeline.execute(h.ctx);
      expect(result.status.success, result.status.error?.message).toBe(true);
      expect(factory).toHaveBeenCalled();
      expect(framework.compileAst).toHaveBeenCalledTimes(1);
      expect((result.state.preview as ModuleState<UpgradePreviewPlan>).result?.unchanged).toHaveLength(3);
    } finally { await h.cleanup(); }
  }, 90_000);
});
