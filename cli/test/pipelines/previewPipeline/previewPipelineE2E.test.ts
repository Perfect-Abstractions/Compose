import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createPreviewAnvilHarness } from "./anvilHarness";

describe("preview CLI with Anvil", () => {
  it("previews no-op, changed code, add/replace/remove and blocked split without modifying the diamond", async () => {
    const h = await createPreviewAnvilHarness();
    try {
      const lockBefore = await fs.readFile(path.join(h.root, "compose.lock"), "utf8");
      const blockBefore = await h.client.getBlockNumber({ cacheTime: 0 });
      const initial = await h.runPreview();
      expect(initial.code, initial.stdout + initial.stderr).toBe(0);
      expect(initial.stdout).toContain("No upgrade required.");
      expect(initial.stdout).toContain("Unchanged facets: 3");
      expect(initial.stdout).not.toContain("Warnings:");
      expect(initial.stdout).not.toContain("Errors:");

      const sourceFile = path.join(h.root, "src", "PreviewFacets.sol");
      const source = await fs.readFile(sourceFile, "utf8");
      await fs.writeFile(sourceFile, `${source}\n// Metadata-only change\n`);
      const metadata = await h.runPreview();
      expect(metadata.code, metadata.stdout + metadata.stderr).toBe(0);
      expect(metadata.stdout).toContain("No upgrade required.");

      await fs.writeFile(sourceFile, source.replace("counterStorage().value = _value;", "counterStorage().value = _value + 2;"));
      const changed = await h.runPreview();
      expect(changed.code, changed.stdout + changed.stderr).toBe(0);
      expect(changed.stdout).toContain("-> CounterFacet (address pending deployment)");
      await fs.writeFile(sourceFile, source);

      const facets = h.config.diamonds.TestDiamond.facets as Record<string, unknown>;
      delete facets.CounterFacet;
      facets.CounterFacetV2 = h.registration("CounterFacetV2");
      facets.AddedFacet = h.registration("AddedFacet");
      await h.write();
      const update = await h.runPreview();
      expect(update.code, update.stdout + update.stderr).toBe(0);
      expect(update.stdout).toContain("-> CounterFacetV2 (address pending deployment)");
      expect(update.stdout).toContain("+ AddedFacet");
      expect(update.stdout).toMatch(/Unchanged facets:[\s\S]*Virtual storage warnings[\s\S]*Warnings:[\s\S]*Missing selector:/);
      expect(update.stdout).not.toContain("Errors:");
      expect(update.stderr).not.toMatch(/Virtual storage warnings|Bytecode validation warning/);
      const operations = update.stdout.slice(0, update.stdout.indexOf("Unchanged facets:"));
      expect(operations).not.toMatch(/Virtual storage warnings|Bytecode validation warning/);

      delete facets.CounterFacetV2;
      delete facets.AddedFacet;
      facets.SplitWriterFacet = h.registration("SplitWriterFacet");
      facets.SplitReaderFacet = h.registration("SplitReaderFacet");
      await h.write();
      const split = await h.runPreview();
      expect(split.code, split.stdout + split.stderr).toBe(1);
      expect(split.stdout).toMatch(/Errors:[\s\S]*is still owned by/);
      expect(split.stdout).not.toContain("Warnings:");
      expect(split.stdout).toContain("not atomic");
      expect(split.stdout).not.toContain("Upgrade plan ready");

      expect(await h.client.getBlockNumber({ cacheTime: 0 })).toBe(blockBefore);
      expect(await fs.readFile(path.join(h.root, "compose.lock"), "utf8")).toBe(lockBefore);
      expect(await fs.readFile(path.join(h.root, "compose.json"), "utf8")).toBe(JSON.stringify(h.config));
    } finally { await h.cleanup(); }
  }, 180_000);
});
