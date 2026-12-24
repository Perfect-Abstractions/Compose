import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";
import type { Address, Hex } from "viem";
import { Context } from "../../../src/context/context";
import { foundryAdapter } from "../../../src/adapters/IFrameworkAdapter/foundryAdapter/adapter";
import type { IRPCAdapter } from "../../../src/adapters/IRPCAdapter/interface";
import type { IDiamondAdapter } from "../../../src/adapters/IDiamondAdapter/interface";
import { HashingAdapter } from "../../../src/adapters/IHashingAdapter/adapter";

export const oldAddress = "0x1111111111111111111111111111111111111111" as Address;
export const upgradeAddress = "0x2222222222222222222222222222222222222222" as Address;
export const inspectAddress = "0x3333333333333333333333333333333333333333" as Address;
export const diamondAddress = "0x4444444444444444444444444444444444444444" as Address;
const signatures = {
  CounterFacet: ["setValue(uint256)", "getValue()", "obsolete()"],
  DiamondUpgradeFacet: ["upgradeDiamond(address[],(address,address)[],address[],address,bytes,bytes32,bytes)"],
  DiamondInspectFacet: ["facets()", "facetFunctionSelectors(address)", "facetAddresses()", "facetAddress(bytes4)"],
};

/** Real compiler/source fixtures with mocked RPC boundaries for pipeline edge cases. */
export async function createPreviewHarness() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "compose-preview-"));
  await fs.mkdir(path.join(root, "src"));
  await fs.mkdir(path.join(root, "lib"));
  await fs.symlink(path.resolve(__dirname, "../../../.."), path.join(root, "lib", "Compose"), process.platform === "win32" ? "junction" : "dir");
  await fs.copyFile(path.join(__dirname, "fixtures", "PreviewFacets.sol"), path.join(root, "src", "PreviewFacets.sol"));
  await fs.writeFile(path.join(root, "remappings.txt"), "@perfect-abstractions/compose/=lib/Compose/src/\n");
  await fs.writeFile(path.join(root, "foundry.toml"), '[profile.default]\nsrc = "src"\nout = "out"\nsolc = "0.8.30"\noptimizer = true\n');
  const registration = (name: string) => ({ source: "local", contract: `src/PreviewFacets.sol:${name}` });
  const packageFacet = (name: string) => ({ source: "package", package: "@perfect-abstractions/compose", contract: name });
  const config = {
    framework: "foundry",
    diamonds: { TestDiamond: { contract: "src/PreviewFacets.sol:PreviewDiamond", facets: {
      CounterFacet: registration("CounterFacet"),
      DiamondUpgradeFacet: packageFacet("DiamondUpgradeFacet"),
      DiamondInspectFacet: packageFacet("DiamondInspectFacet"),
    } } },
    chains: { local: { chainId: 31337, rpc: "http://127.0.0.1:8545" } },
  };
  const lock = { compose: "0.4.0", deployments: { TestDiamond: { local: { default: {
    diamond: diamondAddress, facets: { StaleFacet: "0x5555555555555555555555555555555555555555" },
    facetHash: "0x00", txHash: "0x00", lastSync: "2026-01-01T00:00:00Z",
  } } } } };
  const observed = [
    ["CounterFacet", oldAddress], ["DiamondUpgradeFacet", upgradeAddress], ["DiamondInspectFacet", inspectAddress],
  ] as const;
  const facets = observed.map(([name, facet]) => ({ facet, functionSelectors: signatures[name].map((signature) => HashingAdapter.keccak256(signature).slice(0, 10) as Hex) }));
  const rpc: IRPCAdapter = {
    getBlockNumber: vi.fn().mockResolvedValue(50n),
    getCode: vi.fn(async (address: Address) => {
      if (address === diamondAddress) return "0x6000";
      const entry = observed.find(([, facet]) => facet === address);
      if (!entry) return undefined;
      const source = entry[0] === "CounterFacet" ? path.join(root, "src", "PreviewFacets.sol")
        : path.join(root, "lib", "Compose", "src", "diamond", `${entry[0]}.sol`);
      const artifact = await foundryAdapter.readRuntimeArtifact!(root, source, entry[0]);
      if (!artifact) throw new Error(`Missing test runtime artifact: ${entry[0]}`);
      return artifact.bytecode as Hex;
    }),
    readContract: vi.fn(async () => "0x") as IRPCAdapter["readContract"],
  };
  rpc.readContract = vi.fn(async (parameters) => {
    const facet = facets.find((entry) => entry.facet === parameters.address);
    return `0x${facet?.functionSelectors.map((selector) => selector.slice(2)).join("")}`;
  }) as IRPCAdapter["readContract"];
  const diamond = { facets: vi.fn().mockResolvedValue(facets) } as unknown as IDiamondAdapter;
  const write = async () => {
    await fs.writeFile(path.join(root, "compose.json"), JSON.stringify(config));
    await fs.writeFile(path.join(root, "compose.lock"), JSON.stringify(lock));
  };
  await write();
  const ctx = Context.create();
  ctx.param = { command: "preview", projectRoot: root };
  return { root, ctx, config, lock, rpc, diamond, facets, registration, write,
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
}
