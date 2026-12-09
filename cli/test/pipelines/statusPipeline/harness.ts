import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";
import { Context } from "../../../src/context/context";
import type { DiamondDeployment } from "../../../src/modules/lockFile/types";
import type { StatusDependencies } from "../../../src/modules/status/comparison";

/** Pipeline-owned project and adapter boundaries, independent of module test fixtures. */
export async function createStatusHarness() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "compose-status-pipeline-"));
  const deployment: DiamondDeployment = {
    diamond: "0x2222222222222222222222222222222222222222",
    facets: { VaultFacet: "0x1111111111111111111111111111111111111111" },
    facetHash: "0x00",
    lastSync: "2026-01-01T00:00:00Z",
    txHash: "0x00",
  };
  const config: Record<string, unknown> = {
    framework: "foundry",
    diamonds: {
      Vault: { facets: { VaultFacet: { source: "local", contract: "src/Vault.sol:VaultFacet" } } },
    },
    chains: { local: { chainId: 31337, rpc: "http://localhost:8545" } },
  };
  const lock = { compose: "0.4.0", deployments: { Vault: { local: { default: deployment } } } };
  const rpc = {
    getBlockNumber: vi.fn().mockResolvedValue(50n),
    getCode: vi.fn().mockResolvedValue("0x6001"),
  };
  const diamond = { facetAddresses: vi.fn().mockResolvedValue(Object.values(deployment.facets)) };
  const framework = {
    compile: vi.fn().mockResolvedValue(undefined),
    readRuntimeArtifact: vi
      .fn()
      .mockResolvedValue({ bytecode: "0x6001", immutableReferences: {}, linkReferences: {} }),
  };
  const ctx = Context.create();
  ctx.param.projectRoot = root;
  await fs.writeFile(path.join(root, "compose.json"), JSON.stringify(config));
  await fs.writeFile(path.join(root, "compose.lock"), JSON.stringify(lock));
  return {
    ctx,
    root,
    lock,
    project: { config },
    target: { deployment },
    framework,
    rpc,
    dependencies: { rpc, diamond, framework } as unknown as StatusDependencies,
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
}
