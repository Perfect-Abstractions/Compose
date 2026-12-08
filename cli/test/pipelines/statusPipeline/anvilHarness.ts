import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { foundryAdapter } from "../../../src/adapters/IFrameworkAdapter/foundryAdapter/adapter";

/** A real compiled project and RPC chain, owned and cleaned by the status test. */
export async function createStatusAnvilHarness() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "compose-status-anvil-"));
  const port = await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const selected = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(selected)));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const child = spawn("anvil", ["--silent", "--port", String(port)], { windowsHide: true });
  let spawnError: Error | undefined;
  child.on("error", (error) => {
    spawnError = error;
  });
  const client = createPublicClient({ chain: foundry, transport: http(url, { retryCount: 0 }) });
  const wallet = createWalletClient({
    chain: foundry,
    transport: http(url),
    account: privateKeyToAccount(
      "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    ),
  });
  const cleanup = async () => {
    if (child.exitCode === null && !spawnError) {
      await new Promise<void>((resolve) => {
        child.once("close", () => resolve());
        child.kill();
      });
    }
    await fs.rm(root, { recursive: true, force: true });
  };
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error("Anvil exited before startup.");
      try {
        await client.getChainId();
        ready = true;
        break;
      } catch {
        /* Wait for the endpoint. */
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error("Timed out starting Anvil.");
    await fs.mkdir(path.join(root, "src"));
    await fs.mkdir(path.join(root, "lib"));
    await fs.symlink(
      path.resolve(__dirname, "../../../.."),
      path.join(root, "lib", "Compose"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await fs.writeFile(
      path.join(root, "remappings.txt"),
      "@perfect-abstractions/compose/=lib/Compose/src/\n",
    );
    for (const file of ["StatusDiamond.sol", "StatusFacet.sol"]) {
      await fs.copyFile(path.join(__dirname, "fixtures", file), path.join(root, "src", file));
    }
    const settings =
      '[profile.default]\nsrc = "src"\nout = "out"\nsolc = "0.8.30"\noptimizer = true\noptimizer_runs = 200\n';
    await fs.writeFile(path.join(root, "foundry.toml"), settings);
    await foundryAdapter.compile(root);
    async function deploy(name: string): Promise<Hex> {
      const artifact = JSON.parse(
        await fs.readFile(path.join(root, "out", `${name}.sol`, `${name}.json`), "utf8"),
      );
      const hash = await wallet.deployContract({ abi: [], bytecode: artifact.bytecode.object });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (!receipt.contractAddress) throw new Error("Deployment returned no contract address.");
      return receipt.contractAddress;
    }
    const facet = await deploy("StatusFacet");
    const replacement = await deploy("StatusFacet");
    const inspect = await deploy("DiamondInspectFacet");
    const diamond = await deploy("StatusDiamond");
    const initialize = await wallet.writeContract({
      address: diamond,
      abi: parseAbi(["function initialize(address[] facets)"]),
      functionName: "initialize",
      args: [[inspect, facet]],
    });
    await client.waitForTransactionReceipt({ hash: initialize });
    async function setFacets(addresses: Hex[]) {
      const hash = await wallet.writeContract({
        address: diamond,
        abi: parseAbi(["function updateTestFacets(address[] added, address[] removed)"]),
        functionName: "updateTestFacets",
        args: [addresses, [facet]],
      });
      await client.waitForTransactionReceipt({ hash });
    }
    const config = {
      framework: "foundry",
      diamonds: {
        TestDiamond: {
          contract: "src/StatusDiamond.sol:StatusDiamond",
          facets: {
            TestFacet: { source: "local", contract: "src/StatusFacet.sol:StatusFacet" },
            DiamondInspectFacet: {
              source: "package",
              contract: "DiamondInspectFacet",
              package: "@perfect-abstractions/compose",
            },
          },
        },
      },
      chains: { local: { chainId: 31337, rpc: url } },
    };
    const lock = {
      compose: "0.4.0",
      deployments: {
        TestDiamond: {
          local: {
            default: {
              diamond,
              facets: { TestFacet: facet, DiamondInspectFacet: inspect },
              facetHash: "0x00",
              lastSync: "2026-01-01T00:00:00Z",
              txHash: "0x00",
            },
          },
        },
      },
    };
    await fs.writeFile(path.join(root, "compose.json"), JSON.stringify(config));
    await fs.writeFile(path.join(root, "compose.lock"), JSON.stringify(lock));
    return {
      root,
      facet,
      replacement,
      diamond,
      settings,
      setFacets,
      cleanup,
      async readChainState() {
        const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
        const facets = await client.readContract({
          address: diamond,
          abi: parseAbi(["function facetAddresses() view returns (address[])"]),
          functionName: "facetAddresses",
          blockNumber,
        });
        return { blockNumber, facets };
      },
      async runStatus() {
        return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
          const cli = spawn(
            process.execPath,
            [path.resolve(__dirname, "../../../dist/index.js"), "status", "--project-root", root],
            { windowsHide: true },
          );
          let stdout = "";
          let stderr = "";
          cli.stdout.on("data", (chunk) => {
            stdout += String(chunk);
          });
          cli.stderr.on("data", (chunk) => {
            stderr += String(chunk);
          });
          cli.on("error", reject);
          cli.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
        });
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
