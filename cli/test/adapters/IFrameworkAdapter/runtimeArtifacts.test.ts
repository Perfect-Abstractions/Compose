import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { foundryAdapter } from "../../../src/adapters/IFrameworkAdapter/foundryAdapter/adapter";
import { hardhatAdapter } from "../../../src/adapters/IFrameworkAdapter/hardhatAdapter/adapter";

describe("runtime artifact identity and deployment references", () => {
  it("Foundry rejects an identically named contract from another source", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "status-foundry-artifact-"));
    try {
      const directory = path.join(root, "out", "Facet.sol");
      await fs.mkdir(directory, { recursive: true });
      const refs = { "1": [{ start: 1, length: 32 }] };
      await fs.writeFile(
        path.join(directory, "Facet.json"),
        JSON.stringify({
          metadata: { settings: { compilationTarget: { "src/a/Facet.sol": "Facet" } } },
          deployedBytecode: { object: "0x6000", immutableReferences: refs, linkReferences: {} },
        }),
      );
      expect(
        await foundryAdapter.readRuntimeArtifact!(
          root,
          path.join(root, "src/b/Facet.sol"),
          "Facet",
        ),
      ).toBeUndefined();
      expect(
        await foundryAdapter.readRuntimeArtifact!(
          root,
          path.join(root, "src/a/Facet.sol"),
          "Facet",
        ),
      ).toEqual({ bytecode: "0x6000", immutableReferences: refs, linkReferences: {} });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("Hardhat reads reference data from the selected artifact build only", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "status-hardhat-artifact-"));
    try {
      const directory = path.join(root, "artifacts", "contracts", "Facet.sol");
      await fs.mkdir(directory, { recursive: true });
      const buildDirectory = path.join(root, "artifacts", "build-info");
      await fs.mkdir(buildDirectory);
      await fs.writeFile(
        path.join(directory, "Facet.json"),
        JSON.stringify({
          sourceName: "contracts/Facet.sol",
          contractName: "Facet",
          deployedBytecode: "0x6000",
          buildInfoId: "build-1",
        }),
      );
      const runtime = {
        object: "6000",
        immutableReferences: {},
        linkReferences: { "Lib.sol": { Lib: [{ start: 0, length: 20 }] } },
      };
      await fs.writeFile(
        path.join(buildDirectory, "build-1.output.json"),
        JSON.stringify({
          output: {
            contracts: { "contracts/Facet.sol": { Facet: { evm: { deployedBytecode: runtime } } } },
          },
        }),
      );
      expect(
        await hardhatAdapter.readRuntimeArtifact!(
          root,
          path.join(root, "contracts/Facet.sol"),
          "Facet",
        ),
      ).toEqual({
        bytecode: "0x6000",
        immutableReferences: {},
        linkReferences: runtime.linkReferences,
      });
      await fs.rm(path.join(buildDirectory, "build-1.output.json"));
      expect(
        await hardhatAdapter.readRuntimeArtifact!(
          root,
          path.join(root, "contracts/Facet.sol"),
          "Facet",
        ),
      ).toBeUndefined();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
