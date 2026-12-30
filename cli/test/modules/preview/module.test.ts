import { describe, expect, it } from "vitest";
import { PreviewModule } from "../../../src/modules/preview/module";
import type { ModuleState } from "../../../src/context/types";
import type { UpgradePreviewPlan } from "../../../src/modules/preview/types";
import { address, createPreviewModuleHarness, selector } from "./harness";

async function plan(h: ReturnType<typeof createPreviewModuleHarness>) {
  await PreviewModule.buildPlan(h.ctx, h.project, h.validation, h.dependencies);
  return (h.ctx.state.previewPlan as ModuleState<UpgradePreviewPlan>).result!;
}

describe("PreviewModule", () => {
  it("keeps bytecode-identical facets unchanged without any lock facet identity", async () => {
    const h = createPreviewModuleHarness([{ signatures: ["read()"], code: "0x6002" }], [
      { name: "Renamed", signatures: ["read()"] },
    ]);
    const result = await plan(h);
    expect(result.unchanged).toHaveLength(2);
    expect(result.replace).toEqual([]);
    expect(result.add).toEqual([]);
    expect(result.remove).toEqual([]);
  });

  it("detects changed code with the same selectors and leaves new addresses unresolved", async () => {
    const h = createPreviewModuleHarness([{ signatures: ["read()"] }], [{ name: "New", signatures: ["read()"] }]);
    const result = await plan(h);
    expect(result.replace).toHaveLength(1);
    expect(result.replace[0].oldFacet.address).toBe(address(2));
    expect(result.replace[0].newFacet).not.toHaveProperty("address");
    expect(result.executable).toBe(true);
  });

  it("releases a larger overlap first when the maximum-weight pairing would block the upgrade", async () => {
    const moved = Array.from({ length: 10 }, (_, i) => `moved${i}()`);
    const retained = ["a()", "b()", "c()", "d()"];
    const other = ["f()", "g()", "h()", "i()"];
    const h = createPreviewModuleHarness([{ signatures: [...moved, ...retained] }, { signatures: other }], [
      { name: "X", signatures: [...moved, ...other] }, { name: "Y", signatures: retained },
    ]);
    const result = await plan(h);
    expect(result.replace.map((pair) => [pair.oldFacet.address, pair.newFacet.name])).toEqual([
      [address(2), "Y"], [address(3), "X"],
    ]);
    expect(result.replace[1].addedSelectors).toEqual(moved.map(selector));
    expect(result.executable).toBe(true);
    expect(result.add).toEqual([]);
    expect(result.remove).toEqual([]);
    expect(result.missingSelectors).toEqual([]);
  });

  it("reports lost functionality, but not selectors moved to another new facet", async () => {
    const h = createPreviewModuleHarness([{ signatures: ["a()", "b()", "lost()"] }], [
      { name: "X", signatures: ["a()"] }, { name: "Y", signatures: ["b()"] },
    ]);
    const result = await plan(h);
    expect(result.missingSelectors).toEqual([selector("lost()")]);
    expect(result.add).toEqual([]);
    expect(result.replace.map((pair) => pair.newFacet.name)).toEqual(["X"]);
    expect(result.conflicts).toEqual([
      { operation: "add", facetName: "Y", selector: selector("b()"), owner: address(2) },
    ]);
    expect(result.executable).toBe(false);
  });

  it("keeps unrelated add/remove operations and warns for missing selectors", async () => {
    const h = createPreviewModuleHarness([{ signatures: ["old()"] }], [{ name: "Added", signatures: ["fresh()"] }]);
    const result = await plan(h);
    expect(result.add.map((facet) => facet.name)).toEqual(["Added"]);
    expect(result.remove.map((facet) => facet.address)).toEqual([address(2)]);
    expect(result.executable).toBe(true);
    expect(result.warnings).not.toEqual([]);
  });

  it("does not pair facets solely on exportSelectors", async () => {
    const h = createPreviewModuleHarness([{ signatures: ["exportSelectors()", "old()"] }], [
      { name: "Added", signatures: ["exportSelectors()", "fresh()"] },
    ]);
    expect((await plan(h)).replace).toEqual([]);
  });

  it("gives deterministic tied matching regardless of input order", async () => {
    const h = createPreviewModuleHarness([{ signatures: ["x()", "y()"] }, { signatures: ["a()", "b()"] }], [
      { name: "First", signatures: ["x()"] }, { name: "Second", signatures: ["y()"] },
      { name: "Third", signatures: ["a()"] },
    ]);
    const first = await plan(h);
    expect(first.replace.map((pair) => pair.newFacet.name)).toEqual(["First", "Third"]);
    h.snapshot.facets.reverse();
    h.project.validationProject.diamonds[0].facets.reverse();
    const facets = h.project.config.diamonds as Record<string, { facets: Record<string, unknown> }>;
    facets.TestDiamond.facets = Object.fromEntries(Object.entries(facets.TestDiamond.facets).reverse());
    const second = await plan(h);
    expect(second.replace).toEqual(first.replace);
    expect(second.conflicts).toEqual(first.conflicts);
  });

  it("orders dependent replacements after the pair releasing their selectors", async () => {
    const h = createPreviewModuleHarness([
      { signatures: ["x()", "y()", "z()"] }, { signatures: ["a()", "b()", "c()"] },
    ], [
      { name: "A", signatures: ["x()", "y()", "z()", "c()"] },
      { name: "B", signatures: ["a()", "b()"] },
    ]);
    const result = await plan(h);
    expect(result.replace.map((pair) => pair.newFacet.name)).toEqual(["B", "A"]);
    expect(result.executable).toBe(true);
  });

  it("blocks cyclic selector transfers without silently scheduling transactions", async () => {
    const h = createPreviewModuleHarness([
      { signatures: ["x()", "y()", "z()"] }, { signatures: ["a()", "b()", "c()"] },
    ], [
      { name: "A", signatures: ["x()", "y()", "c()"] }, { name: "B", signatures: ["a()", "b()", "z()"] },
    ]);
    const result = await plan(h);
    expect(result.replace).toEqual([]);
    expect(result.add).toEqual([]);
    expect(result.remove).toEqual([]);
    expect(new Set(result.conflicts.map((conflict) => conflict.facetName))).toEqual(new Set(["A", "B"]));
    expect(result.executable).toBe(false);
  });

  it("keeps independent operations but does not schedule a merge that needs two owners", async () => {
    const h = createPreviewModuleHarness([
      { signatures: ["a()"] }, { signatures: ["b()"] }, { signatures: ["c()"] }, { signatures: ["old()"] },
    ], [
      { name: "Merged", signatures: ["a()", "b()"] },
      { name: "Update", signatures: ["c()"] },
      { name: "Added", signatures: ["fresh()"] },
    ]);
    const result = await plan(h);
    expect(result.add.map((facet) => facet.name)).toEqual(["Added"]);
    expect(result.remove.map((facet) => facet.address)).toEqual([address(5)]);
    expect(result.replace.map((pair) => pair.newFacet.name)).toEqual(["Update"]);
    expect(result.conflicts).toEqual([
      { operation: "replace", facetName: "Merged", selector: selector("a()"), owner: address(2) },
      { operation: "replace", facetName: "Merged", selector: selector("b()"), owner: address(3) },
    ]);
    expect(result.executable).toBe(false);
  });

  it("never treats unresolved immutable substitutions as unchanged", async () => {
    const h = createPreviewModuleHarness([{ signatures: ["a()"], code: "0x6002" }], [{ name: "A", signatures: ["a()"] }]);
    h.desired[1].artifact.immutableReferences = { "1": [{ start: 0, length: 1 }] };
    const result = await plan(h);
    expect(result.replace).toHaveLength(1);
    expect(result.warnings.join(" ")).toContain("Immutable");
  });
});
