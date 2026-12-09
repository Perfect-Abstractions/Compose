import fs from "node:fs/promises";
import path from "node:path";
import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { createStatusAnvilHarness } from "./anvilHarness";

describe("status CLI with Anvil", () => {
  it("covers full composition, removed/added local facets, settings changes and on-chain drift", async () => {
    const h = await createStatusAnvilHarness();
    try {
      const lockBefore = await fs.readFile(path.join(h.root, "compose.lock"), "utf8");
      const configBefore = await fs.readFile(path.join(h.root, "compose.json"), "utf8");
      const sourceFile = path.join(h.root, "src", "StatusFacet.sol");
      const source = await fs.readFile(sourceFile, "utf8");
      const initial = await h.runStatus();
      expect(initial.code, initial.stdout + initial.stderr).toBe(0);
      expect(initial.stdout).toContain("Facet addresses match the lock.");
      expect(initial.stdout).toContain("Runtime bytecode matches after metadata normalization.");

      const chainBeforeSourceFailure = await h.readChainState();
      const configWithBadSource = JSON.parse(configBefore);
      configWithBadSource.diamonds.TestDiamond.facets.DiamondInspectFacet.contract =
        "missing.sol:MissingInspectFacet";
      await fs.writeFile(path.join(h.root, "compose.json"), JSON.stringify(configWithBadSource));
      const partial = await h.runStatus();
      expect(partial.code, partial.stdout + partial.stderr).toBe(1);
      expect(partial.stdout).toContain("Facet addresses match the lock.");
      expect(partial.stdout).toContain("Package facet source not found:");
      expect(partial.stdout.match(/Comparison unavailable:/g)).toHaveLength(1);
      expect(
        partial.stdout.match(/Runtime bytecode matches after metadata normalization\./g),
      ).toHaveLength(1);
      expect(await h.readChainState()).toEqual(chainBeforeSourceFailure);
      expect(await fs.readFile(path.join(h.root, "compose.lock"), "utf8")).toBe(lockBefore);
      await fs.writeFile(path.join(h.root, "compose.json"), configBefore);

      const chainBeforeRemoval = await h.readChainState();
      const configWithRemoval = JSON.parse(configBefore);
      delete configWithRemoval.diamonds.TestDiamond.facets.TestFacet;
      await fs.writeFile(path.join(h.root, "compose.json"), JSON.stringify(configWithRemoval));
      await fs.unlink(sourceFile);
      const removal = await h.runStatus();
      expect(removal.code, removal.stdout + removal.stderr).toBe(1);
      expect(removal.stdout).toContain("Facet addresses match the lock.");
      expect(removal.stdout).toContain(`TestFacet: ${getAddress(h.facet)}`);
      expect(removal.stdout).toContain(
        "Comparison unavailable: No unambiguous local contract identity for this on-chain address.",
      );
      expect(removal.stdout).toContain("Runtime bytecode matches after metadata normalization.");
      expect(removal.stdout).not.toContain("Facet addresses changed.");
      expect(await h.readChainState()).toEqual(chainBeforeRemoval);
      expect(await fs.readFile(path.join(h.root, "compose.lock"), "utf8")).toBe(lockBefore);
      expect(await fs.readFile(path.join(h.root, "compose.json"), "utf8")).toBe(
        JSON.stringify(configWithRemoval),
      );
      await expect(fs.access(sourceFile)).rejects.toThrow();
      await fs.writeFile(sourceFile, source);
      await fs.writeFile(path.join(h.root, "compose.json"), configBefore);

      await fs.copyFile(
        path.join(__dirname, "fixtures", "AddedFacet.sol"),
        path.join(h.root, "src", "AddedFacet.sol"),
      );
      const configWithAddition = JSON.parse(configBefore);
      configWithAddition.diamonds.TestDiamond.facets.AddedFacet = {
        source: "local",
        contract: "src/AddedFacet.sol:AddedFacet",
      };
      await fs.writeFile(path.join(h.root, "compose.json"), JSON.stringify(configWithAddition));
      const addition = await h.runStatus();
      expect(addition.code, addition.stdout + addition.stderr).toBe(0);
      expect(addition.stdout).toContain("  AddedFacet");
      expect(addition.stdout).toContain(
        "Configured locally, but no deployment record exists for this facet.",
      );
      expect(addition.stdout).toContain("Runtime bytecode matches after metadata normalization.");
      await fs.writeFile(path.join(h.root, "compose.json"), configBefore);

      await fs.writeFile(sourceFile, `${source}\n// Metadata-only change\n`);
      const metadata = await h.runStatus();
      expect(metadata.code, metadata.stdout + metadata.stderr).toBe(0);

      await fs.writeFile(sourceFile, source.replace("input * 7 + 1", "input * 7 + 2"));
      const changed = await h.runStatus();
      expect(changed.code).toBe(1);
      expect(changed.stdout).toContain(
        "Local source or compiler settings may differ from those used for deployment.",
      );
      expect(changed.stdout).toContain("Facet addresses match the lock.");

      await fs.writeFile(sourceFile, source);
      await fs.writeFile(
        path.join(h.root, "foundry.toml"),
        h.settings.replace("optimizer = true", "optimizer = false"),
      );
      const settings = await h.runStatus();
      expect(settings.code).toBe(1);
      expect(settings.stdout).toContain("Compiled bytecode differs from on-chain code.");

      await fs.writeFile(path.join(h.root, "foundry.toml"), h.settings);
      await h.setFacets([h.replacement]);
      const addresses = await h.runStatus();
      expect(addresses.code).toBe(1);
      expect(addresses.stdout).toContain("Facet addresses changed.");
      expect(addresses.stdout).toContain("Comparison unavailable");
      expect(await fs.readFile(path.join(h.root, "compose.lock"), "utf8")).toBe(lockBefore);
      expect(await fs.readFile(path.join(h.root, "compose.json"), "utf8")).toBe(configBefore);
    } finally {
      await h.cleanup();
    }
  }, 180_000);
});
