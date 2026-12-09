import { afterEach, describe, expect, it, vi } from "vitest";
import { StatusModule } from "../../../src/modules/status/module";
import type { DiamondStatus, StatusCompilation } from "../../../src/modules/status/types";
import type { Hex } from "viem";
import type { ModuleState } from "../../../src/context/types";
import { createStatusHarness, EXTRA, FACET } from "./harness";

afterEach(() => vi.restoreAllMocks());

describe("StatusModule", () => {
  it("keeps nine successful sources when one of ten facets cannot be resolved", async () => {
    const h = await createStatusHarness();
    try {
      const names = Array.from({ length: 10 }, (_, index) => `Facet${index}`);
      const addresses = names.map(
        (_, index) => `0x${(index + 1).toString(16).padStart(40, "0")}` as Hex,
      );
      h.target.deployment!.facets = Object.fromEntries(
        names.map((name, index) => [name, addresses[index]]),
      );
      const facets = Object.fromEntries(
        names.map((name, index) => [
          name,
          index === 4
            ? { source: "package", contract: name, package: "missing-status-package" }
            : { source: "local", contract: `src/${name}.sol:${name}` },
        ]),
      );
      h.project.config.diamonds = { Vault: { facets } };
      h.diamond.facetAddresses.mockResolvedValue(addresses);
      await StatusModule.compile(h.ctx, h.project, h.dependencies.framework);
      const compilation = (h.ctx.state.statusCompile as ModuleState<StatusCompilation>).result!;
      expect(compilation.sources.Vault.map((facet) => facet.name)).toEqual(
        names.filter((name) => name !== "Facet4"),
      );
      expect(Object.keys(compilation.facetErrors.Vault)).toEqual(["Facet4"]);
      expect(compilation.errors.Vault).toBeUndefined();
      expect(h.framework.compile).toHaveBeenCalledOnce();
      await StatusModule.compare(h.ctx, h.target, h.project, h.dependencies);
      const result = (h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!;
      expect(result.addresses).toBe("match");
      expect(result.facets.filter((facet) => facet.status === "match")).toHaveLength(9);
      expect(result.facets.filter((facet) => facet.status === "unavailable")).toEqual([
        expect.objectContaining({ name: "Facet4", reason: compilation.facetErrors.Vault.Facet4 }),
      ]);
      expect(h.framework.readRuntimeArtifact).toHaveBeenCalledTimes(9);
    } finally {
      await h.cleanup();
    }
  });

  it.each([
    ["match", "0x6001600055"],
    ["mismatch", "0x6002600055"],
    ["missing-code", "0x"],
  ])("reports %s without using the stored facet hash", async (status, code) => {
    const h = await createStatusHarness();
    try {
      h.rpc.getCode.mockResolvedValue(code);
      await StatusModule.compile(h.ctx, h.project, h.dependencies.framework);
      await StatusModule.compare(h.ctx, h.target, h.project, h.dependencies);
      const result = (h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!;
      expect(result.addresses).toBe("match");
      expect(result.facets[0].status).toBe(status);
      expect(h.rpc.getCode).toHaveBeenCalledWith(FACET, 50n);
      expect(h.diamond.facetAddresses).toHaveBeenCalledWith(h.target.deployment!.diamond, {
        blockNumber: 50n,
      });
    } finally {
      await h.cleanup();
    }
  });

  it("does not fetch stale lock addresses after on-chain address drift", async () => {
    const h = await createStatusHarness();
    try {
      h.diamond.facetAddresses.mockResolvedValue([EXTRA]);
      await StatusModule.compile(h.ctx, h.project, h.dependencies.framework);
      await StatusModule.compare(h.ctx, h.target, h.project, h.dependencies);
      const result = (h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!;
      expect(result.added).toEqual([EXTRA]);
      expect(result.removed).toEqual([FACET]);
      expect(result.facets[0].status).toBe("unavailable");
      expect(h.rpc.getCode).not.toHaveBeenCalledWith(FACET, expect.anything());
    } finally {
      await h.cleanup();
    }
  });

  it("retains address comparison when compilation fails", async () => {
    const h = await createStatusHarness();
    try {
      h.framework.compile.mockRejectedValue(new Error("Solidity compilation failed"));
      await StatusModule.compile(h.ctx, h.project, h.dependencies.framework);
      await StatusModule.compare(h.ctx, h.target, h.project, h.dependencies);
      const result = (h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!;
      expect(result.addresses).toBe("match");
      expect(result.facets[0]).toMatchObject({
        status: "unavailable",
        reason: "Solidity compilation failed",
      });
      expect(h.framework.readRuntimeArtifact).not.toHaveBeenCalled();
    } finally {
      await h.cleanup();
    }
  });

  it.each(["immutable", "library", "missing artifact", "RPC failure"])(
    "reports unavailable evidence: %s",
    async (kind) => {
      const h = await createStatusHarness();
      try {
        if (kind === "immutable")
          h.artifact.immutableReferences = { "1": [{ start: 0, length: 32 }] };
        if (kind === "library")
          h.artifact.linkReferences = { "Lib.sol": { Lib: [{ start: 0, length: 20 }] } };
        if (kind === "missing artifact")
          h.framework.readRuntimeArtifact.mockResolvedValue(undefined);
        if (kind === "RPC failure") h.rpc.getCode.mockRejectedValue(new Error("RPC read failed"));
        await StatusModule.compile(h.ctx, h.project, h.dependencies.framework);
        await StatusModule.compare(h.ctx, h.target, h.project, h.dependencies);
        expect(
          (h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!.facets[0].status,
        ).toBe(kind === "RPC failure" ? "rpc-error" : "unavailable");
      } finally {
        await h.cleanup();
      }
    },
  );

  it("does not guess an identity when multiple names share one address", async () => {
    const h = await createStatusHarness();
    try {
      h.target.deployment!.facets.OtherFacet = FACET;
      await StatusModule.compile(h.ctx, h.project, h.dependencies.framework);
      await StatusModule.compare(h.ctx, h.target, h.project, h.dependencies);
      const result = (h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!;
      expect(result.facets[0].status).toBe("unavailable");
      expect(h.framework.readRuntimeArtifact).not.toHaveBeenCalled();
    } finally {
      await h.cleanup();
    }
  });

  it("reports a new configured facet independently of unchanged deployed code", async () => {
    const h = await createStatusHarness();
    try {
      const diamonds = h.project.config.diamonds as Record<
        string,
        { facets: Record<string, unknown> }
      >;
      diamonds.Vault.facets.NewFacet = { source: "local", contract: "src/NewFacet.sol:NewFacet" };
      await StatusModule.compile(h.ctx, h.project, h.dependencies.framework);
      await StatusModule.compare(h.ctx, h.target, h.project, h.dependencies);
      const result = (h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!;
      expect(result.addresses).toBe("match");
      expect(result.facets.map((facet) => facet.status)).toEqual(["match"]);
      expect(result.unrecordedFacets.map((facet) => facet.name)).toEqual(["NewFacet"]);
      expect(h.rpc.getCode).toHaveBeenCalledTimes(1);
      StatusModule.report(h.ctx, [result]);
      expect(h.ctx.status.success).toBe(true);
    } finally {
      await h.cleanup();
    }
  });

  it("reports differences without modifying the pipeline execution status", async () => {
    const h = await createStatusHarness();
    try {
      h.rpc.getCode.mockResolvedValue("0x6002");
      await StatusModule.compile(h.ctx, h.project, h.dependencies.framework);
      await StatusModule.compare(h.ctx, h.target, h.project, h.dependencies);
      const result = (h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!;
      const executionStatus = { ...h.ctx.status };
      StatusModule.report(h.ctx, [result]);
      expect(h.ctx.state.status.success).toBe(false);
      expect(h.ctx.status).toEqual(executionStatus);
    } finally {
      await h.cleanup();
    }
  });

  it("classifies missing deployments and read failures through module actions", async () => {
    const h = await createStatusHarness();
    try {
      StatusModule.notDeployed(h.ctx, { ...h.target, deployment: undefined });
      expect((h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result!.addresses).toBe(
        "not-deployed",
      );
      StatusModule.recordReadFailure(h.ctx, h.target, new Error("Endpoint unavailable"));
      expect((h.ctx.state.statusTarget as ModuleState<DiamondStatus>).result).toMatchObject({
        diamondName: "Vault",
        addresses: "rpc-error",
        error: "Endpoint unavailable",
      });
      expect(h.ctx.status.success).toBe(true);
      expect(h.rpc.getBlockNumber).not.toHaveBeenCalled();
    } finally {
      await h.cleanup();
    }
  });
});
