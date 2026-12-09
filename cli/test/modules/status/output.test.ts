import { afterEach, describe, expect, it, vi } from "vitest";
import { showStatus } from "../../../src/modules/status/output";
import { green, yellow } from "../../../src/utils/terminal";
import type { DiamondStatus } from "../../../src/modules/status/types";

afterEach(() => vi.restoreAllMocks());

describe("status report formatting", () => {
  const result: DiamondStatus = {
    diamondName: "Token",
    chainKey: "local",
    instance: "default",
    addresses: "match",
    added: [],
    removed: [],
    unrecordedFacets: [],
    facets: [
      { name: "FacetA", address: "0x1111111111111111111111111111111111111111", status: "match" },
      { name: "FacetB", address: "0x2222222222222222222222222222222222222222", status: "match" },
    ],
  };

  it("colors matching addresses green and separates facet entries", () => {
    const log = vi.spyOn(console, "log");
    showStatus([result]);
    const lines = log.mock.calls.map((args) => args.join(" "));
    expect(lines).toContain(green("  Facet addresses match the lock."));
    expect(lines).toContain(green("    Runtime bytecode matches after metadata normalization."));
    for (const name of ["FacetA", "FacetB"]) {
      const index = lines.findIndex((line) => line.startsWith(`  ${name}:`));
      expect(lines[index - 1]).toBe("");
    }
  });

  it("keeps address drift yellow", () => {
    const log = vi.spyOn(console, "log");
    showStatus([{ ...result, addresses: "changed" }]);
    expect(log).toHaveBeenCalledWith(yellow("  Facet addresses changed."));
  });

  it("shows source errors for configured facets with no recorded chain identity", () => {
    const log = vi.spyOn(console, "log");
    showStatus([{ ...result, sourceErrors: { MissingFacet: "Package source not found." } }]);
    expect(log).toHaveBeenCalledWith("  MissingFacet");
    expect(log).toHaveBeenCalledWith(
      yellow("    Source resolution unavailable: Package source not found."),
    );
  });

  it("warns about missing deployment records without claiming chain identity", () => {
    const log = vi.spyOn(console, "log");
    showStatus([
      {
        ...result,
        unrecordedFacets: [
          {
            name: "NewFacet",
            source: {
              sourcePath: "src/NewFacet.sol",
              contractName: "NewFacet",
            },
          },
        ],
      },
    ]);
    expect(log).toHaveBeenCalledWith("  NewFacet");
    expect(log).toHaveBeenCalledWith(
      yellow("    Configured locally, but no deployment record exists for this facet."),
    );
  });
});
