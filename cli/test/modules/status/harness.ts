import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";
import { Context } from "../../../src/context/context";
import type { RuntimeArtifact } from "../../../src/adapters/IFrameworkAdapter/types";
import type { StatusDependencies } from "../../../src/modules/status/comparison";
import type { StatusProject, StatusTarget } from "../../../src/modules/status/types";

export const FACET = "0x1111111111111111111111111111111111111111" as const;
export const DIAMOND = "0x2222222222222222222222222222222222222222" as const;
export const EXTRA = "0x3333333333333333333333333333333333333333" as const;

/** Own all temporary status inputs and external adapter stubs. */
export async function createStatusHarness() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "compose-status-"));
  const target: StatusTarget = {
    diamondName: "Vault",
    chainKey: "local",
    instance: "default",
    deployment: {
      diamond: DIAMOND,
      facets: { VaultFacet: FACET },
      facetHash: "0x00",
      lastSync: "2026-01-01T00:00:00Z",
      txHash: "0x00",
    },
  };
  const project: StatusProject = {
    root,
    framework: "foundry",
    targets: [target],
    config: {
      framework: "foundry",
      diamonds: {
        Vault: {
          facets: { VaultFacet: { source: "local", contract: "src/Vault.sol:VaultFacet" } },
        },
      },
      chains: { local: { chainId: 31337, rpc: "http://localhost:8545" } },
    },
  };
  const artifact: RuntimeArtifact = {
    bytecode: "0x6001600055",
    immutableReferences: {},
    linkReferences: {},
  };
  const rpc = {
    getBlockNumber: vi.fn().mockResolvedValue(50n),
    getCode: vi.fn().mockResolvedValue(artifact.bytecode),
  };
  const diamond = { facetAddresses: vi.fn().mockResolvedValue([FACET]) };
  const framework = {
    compile: vi.fn().mockResolvedValue(undefined),
    readRuntimeArtifact: vi.fn().mockResolvedValue(artifact),
  };
  const ctx = Context.create();
  ctx.param.projectRoot = root;
  await fs.writeFile(path.join(root, "compose.json"), JSON.stringify(project.config));
  const lock = {
    compose: "0.4.0",
    deployments: { Vault: { local: { default: target.deployment! } } },
  };
  await fs.writeFile(path.join(root, "compose.lock"), JSON.stringify(lock));
  return {
    ctx,
    root,
    target,
    project,
    artifact,
    rpc,
    diamond,
    framework,
    lock,
    dependencies: { rpc, diamond, framework } as unknown as StatusDependencies,
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
}
