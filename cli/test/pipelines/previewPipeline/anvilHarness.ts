import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { foundryAdapter } from "../../../src/adapters/IFrameworkAdapter/foundryAdapter/adapter";
import { createPreviewHarness } from "./harness";

/** Deploy actual Compose facets and a diamond, then invoke the built CLI as a user. */
export async function createPreviewAnvilHarness() {
  const h = await createPreviewHarness();
  const port = await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const child = spawn("anvil", ["--silent", "--port", String(port)], { windowsHide: true });
  let spawnError: Error | undefined;
  child.on("error", (error) => { spawnError = error; });
  const client = createPublicClient({ chain: foundry, transport: http(url, { retryCount: 0 }) });
  const wallet = createWalletClient({ chain: foundry, transport: http(url), account: privateKeyToAccount(
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  ) });
  const cleanup = async () => {
    if (child.exitCode === null && !spawnError) await new Promise<void>((resolve) => {
      child.once("close", () => resolve());
      child.kill();
    });
    await h.cleanup();
  };
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error("Anvil exited before startup.");
      try { await client.getChainId(); ready = true; break; } catch { /* Wait for startup. */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error("Anvil startup timed out.");
    await foundryAdapter.compile(h.root);
    async function deploy(file: string, name: string) {
      const artifact = JSON.parse(await fs.readFile(path.join(h.root, "out", file, `${name}.json`), "utf8"));
      const hash = await wallet.deployContract({ abi: [], bytecode: artifact.bytecode.object as Hex });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (!receipt.contractAddress) throw new Error("Missing deployed address.");
      return receipt.contractAddress;
    }
    const counter = await deploy("PreviewFacets.sol", "CounterFacet");
    const upgrade = await deploy("DiamondUpgradeFacet.sol", "DiamondUpgradeFacet");
    const inspect = await deploy("DiamondInspectFacet.sol", "DiamondInspectFacet");
    const diamond = await deploy("PreviewFacets.sol", "PreviewDiamond");
    const hash = await wallet.writeContract({ address: diamond,
      abi: parseAbi(["function initialize(address[] facets)"]), functionName: "initialize", args: [[counter, upgrade, inspect]],
    });
    await client.waitForTransactionReceipt({ hash });
    h.config.chains.local.rpc = url;
    h.lock.deployments.TestDiamond.local.default.diamond = diamond;
    await h.write();
    return {
      ...h, cleanup, client, counter, diamond,
      async runPreview() {
        return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
          const cli = spawn(process.execPath, [path.resolve(__dirname, "../../../dist/index.js"),
            "preview", "--project-root", h.root, "--diamond", "TestDiamond"], { windowsHide: true });
          let stdout = "";
          let stderr = "";
          cli.stdout.on("data", (chunk) => { stdout += String(chunk); });
          cli.stderr.on("data", (chunk) => { stderr += String(chunk); });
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
