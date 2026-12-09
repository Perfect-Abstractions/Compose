import fs from "node:fs/promises";
import path from "node:path";
import type { Hex } from "viem";
import { ComposeContext } from "../../../context/types";
import { IFrameworkAdapter } from "../interface";
import {
  BroadcastTransaction,
  ConfigOptions,
  DeployCommand,
  DeployCommandOptions,
  DeploySignerOptions,
  DeployToolbox,
  FrameworkCommand,
  SolidityAstSource,
  TestCommandOptions,
} from "../types";
import { toPosixPath, toProjectRelativePath, writeFileIfMissing } from "../../../utils/files";
import { runCommand } from "../../../utils/exec";
import {
  composePackageSubpath,
  isComposePackagePath,
} from "../../../utils/soliditySources";
import { CLI_ROOT } from "../../../utils/cliRoot";
import { isSourceUnitAst, listJsonFiles, uniqueAstSources } from "../../../utils/solidityAst";
import { yellow } from "../../../utils/terminal";
import { readFoundryRuntimeArtifact } from "./runtimeArtifacts";
import { ensureGitignoreEntries } from "../../../utils/gitignore";
import {
  buildFoundryPackageJson,
  ensureTomlSectionSettings,
} from "./helpers";
import {
  importFoundryAccount,
  listFoundrySignerAddresses,
  readFoundryAccount,
  resolveFoundryAccount,
  resolveFoundryDeploySigner,
} from "./accounts";

/** Framework adapter for Foundry-based Diamond projects. */
const MANAGED_SCRIPT_NAME = "ComposeDeploy.s.sol";
const MANAGED_SCRIPT_CONTRACT = "ComposeDeployScript";

/**
 * Installs the generated project's npm dev dependencies (the Compose CLI).
 *
 * Foundry projects build and test without npm, so a failed install only warns:
 * the user can rerun `npm install` later to get the local `npx compose` binary.
 *
 * @param projectRoot - Absolute path of the generated project.
 */
async function installNpmDependencies(projectRoot: string): Promise<void> {
  try {
    await runCommand("npm", ["install"], { cwd: projectRoot });
  } catch {
    console.log(yellow(
      "Could not install npm dependencies. Run `npm install` inside the project "
      + "to use the local Compose CLI with `npx compose`.",
    ));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const adapter: IFrameworkAdapter = {
  getContractSourceRoot(projectRoot: string): string {
    return path.join(projectRoot, "src");
  },

  getScriptRoot(projectRoot: string): string {
    return path.join(projectRoot, "script");
  },

  getTestRoot(projectRoot: string): string {
    return path.join(projectRoot, "test");
  },

  getArtifactDir(projectRoot: string): string {
    return path.join(projectRoot, "out");
  },

  async compile(projectRoot: string): Promise<void> {
    await runCommand("forge", ["build"], { cwd: projectRoot });
  },

  async resolveSoliditySourcePath(ctx: ComposeContext, sourcePath: string): Promise<string> {
    if (path.isAbsolute(sourcePath)) return sourcePath;

    const root = String(ctx.param.projectRoot ?? "");
    if (isComposePackagePath(sourcePath)) {
      return path.join(root, "lib", "Compose", "src", composePackageSubpath(sourcePath));
    }

    return path.resolve(root, sourcePath);
  },

  async compileAst(ctx: ComposeContext, sourcePaths: string[]): Promise<SolidityAstSource[]> {
    const root = String(ctx.param.projectRoot ?? "");
    const buildPaths = sourcePaths.map((sourcePath) => {
      const relativePath = path.relative(root, sourcePath);
      return relativePath && !relativePath.startsWith("..") && !path.isAbsolute(relativePath)
        ? relativePath.replace(/\\/g, "/")
        : sourcePath;
    });
    await runCommand("forge", ["build", ...buildPaths, "--ast", "--force"], { cwd: root });

    const sources: SolidityAstSource[] = [];
    const artifactPaths = await listJsonFiles(path.join(root, "out"));

    for (const artifactPath of artifactPaths) {
      const artifact = JSON.parse(await fs.readFile(artifactPath, "utf8")) as {
        ast?: unknown;
      };
      if (!isSourceUnitAst(artifact.ast)) continue;

      const sourceName = artifact.ast.absolutePath ?? path.basename(path.dirname(artifactPath));
      sources.push({ sourceName, ast: artifact.ast });
    }

    const uniqueSources = uniqueAstSources(sources);
    if (uniqueSources.length === 0) {
      throw new Error("Foundry compilation did not produce any Solidity AST source units.");
    }

    return uniqueSources;
  },

  async initProject(ctx: ComposeContext): Promise<void> {
    const root = String(ctx.param.projectRoot ?? "");
    const installDeps = ctx.param.installDeps !== false;

    await runCommand("forge", ["init", "."], { cwd: root });

    if (installDeps) {
      await runCommand("forge", ["install", "Perfect-Abstractions/Compose"], { cwd: root });
    } else {
      await fs.mkdir(path.join(root, "lib"), { recursive: true });
    }

    await Promise.all([
      fs.rm(path.join(root, "src"), { recursive: true, force: true }),
      fs.rm(path.join(root, "test"), { recursive: true, force: true }),
      fs.rm(path.join(root, "script"), { recursive: true, force: true }),
    ]);

    await fs.mkdir(path.join(root, "test"), { recursive: true });
    await fs.mkdir(path.join(root, "script"), { recursive: true });

    await fs.writeFile(
      path.join(root, "package.json"),
      buildFoundryPackageJson(String(ctx.param.projectName ?? "my-diamond")),
      "utf8",
    );
  },

  async writeConfig(ctx: ComposeContext, opts: ConfigOptions): Promise<void> {
    const root = String(ctx.param.projectRoot ?? "");

    const foundryTomlPath = path.join(root, "foundry.toml");
    let foundryToml = "";
    try {
      foundryToml = await fs.readFile(foundryTomlPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    const profileFoundryToml = ensureTomlSectionSettings(foundryToml, "profile.default", {
      solc: `"${opts.compilerVersion}"`,
      optimizer: "true",
    });
    const updatedFoundryToml = ensureTomlSectionSettings(profileFoundryToml, "rpc_endpoints", {
      sepolia: '"${SEPOLIA_RPC_URL}"',
    });

    const remappings = "@perfect-abstractions/compose/=lib/Compose/src/\n";

    let readme: string;
    try {
      const templatePath = path.resolve(CLI_ROOT, "src/templates/readme/foundry-readme.md");
      const template = await fs.readFile(templatePath, "utf8");
      readme = template.replace(/\{\{PROJECT_NAME\}\}/g, opts.projectName);
    } catch {
      readme = `# ${opts.projectName}\n\nGenerated by compose init\n`;
    }

    if (updatedFoundryToml !== foundryToml) {
      await fs.writeFile(foundryTomlPath, updatedFoundryToml, "utf8");
    }
    await writeFileIfMissing(path.join(root, "remappings.txt"), remappings);
    await writeFileIfMissing(
      path.join(root, ".env.example"),
      [
        "# Sepolia RPC endpoint used by `compose deploy --chain sepolia`.",
        "# Sign with a Foundry keystore account or pass --private-key after `--`.",
        "SEPOLIA_RPC_URL=",
        "",
      ].join("\n"),
    );

    const gitignorePath = path.join(root, ".gitignore");
    let gitignore = "out/\ncache/\n";
    try {
      gitignore = await fs.readFile(gitignorePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    // `.compose/` is reserved for Compose-owned runtime files; Foundry keeps
    // its deploy script in `script/` because that artifact is reviewed and tracked.
    const updatedGitignore = ensureGitignoreEntries(gitignore, ["node_modules/", ".compose/"]);
    if (updatedGitignore !== gitignore) {
      await fs.writeFile(gitignorePath, updatedGitignore, "utf8");
    }

    await fs.writeFile(path.join(root, "README.md"), readme, "utf8");

    if (opts.installDeps) {
      await installNpmDependencies(root);
    }
  },

  supportsAccountImport: true,

  readAccountAddress(_projectRoot: string, accountName: string) {
    return readFoundryAccount(accountName);
  },

  resolveAccountAddress(
    projectRoot: string,
    accountName: string,
    options,
  ) {
    return resolveFoundryAccount(accountName, projectRoot, options);
  },

  listSignerAddresses(options) {
    return listFoundrySignerAddresses(options);
  },

  resolveDeploySigner(options: DeploySignerOptions) {
    return resolveFoundryDeploySigner(options);
  },

  importAccount(projectRoot: string, accountName: string) {
    return importFoundryAccount(projectRoot, accountName);
  },

  assertSupportedProject(_projectRoot: string): void {
    // Foundry projects are validated by the framework's own compiler and tests.
  },

  async getDeployToolbox(_projectRoot: string): Promise<DeployToolbox | null> {
    return null;
  },

  getManagedDeployScriptPath(projectRoot: string): string {
    return path.join(projectRoot, "script", MANAGED_SCRIPT_NAME);
  },

  getManagedDeployRunnerPath(): null {
    return null;
  },

  getManagedDeployResultPath(): string | null {
    // Foundry records deployments in the run broadcast, not a result file.
    return null;
  },

  createDeployCommand(opts: DeployCommandOptions): DeployCommand {
    const relativeScriptPath = toPosixPath(path.relative(opts.projectRoot, opts.scriptPath));
    const simulating = opts.mode === "simulate";
    return {
      command: "forge",
      args: [
        "script",
        `${relativeScriptPath}:${MANAGED_SCRIPT_CONTRACT}`,
        "--rpc-url",
        opts.rpcUrl,
        ...(simulating && opts.forkBlockNumber !== undefined
          ? ["--fork-block-number", String(opts.forkBlockNumber)]
          : []),
        ...(!simulating && opts.account?.foundryAccount
          ? ["--account", opts.account.foundryAccount]
          : []),
        ...(opts.account ? ["--sender", opts.account.address] : []),
        ...(!simulating ? ["--broadcast"] : []),
        ...opts.passthrough,
      ],
    };
  },

  createTestCommand(opts: TestCommandOptions): FrameworkCommand {
    return {
      command: "forge",
      args: ["test", ...opts.passthrough],
    };
  },

  async readDeployedBytecode(
    projectRoot: string,
    sourcePath: string,
    contractName: string,
  ): Promise<Hex | undefined> {
    const artifactPath = path.join(
      projectRoot,
      "out",
      path.basename(sourcePath),
      `${contractName}.json`,
    );
    try {
      const artifact = JSON.parse(await fs.readFile(artifactPath, "utf8")) as {
        deployedBytecode?: { object?: unknown };
      };
      const object = artifact.deployedBytecode?.object;
      return typeof object === "string" && object.length > 2 ? (object as Hex) : undefined;
    } catch {
      return undefined;
    }
  },

  readRuntimeArtifact: readFoundryRuntimeArtifact,

  async readBroadcastTransactions(
    projectRoot: string,
    scriptPath: string,
    chainId: number,
  ): Promise<BroadcastTransaction[]> {
    const broadcastPath = path.join(
      projectRoot,
      "broadcast",
      path.basename(scriptPath),
      String(chainId),
      "run-latest.json",
    );
    const displayPath = toProjectRelativePath(projectRoot, broadcastPath);

    let content: string;
    try {
      content = await fs.readFile(broadcastPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(`Unable to read the Foundry broadcast at ${displayPath}: ${(error as Error).message}`, {
        cause: error,
      });
    }

    let raw: unknown;
    try {
      raw = JSON.parse(content) as unknown;
    } catch (error) {
      throw new Error(`Unable to parse the Foundry broadcast at ${displayPath}: ${(error as Error).message}`, {
        cause: error,
      });
    }
    if (!isRecord(raw) || !Array.isArray(raw.transactions)) {
      throw new Error(`The Foundry broadcast at ${displayPath} is missing a transactions array.`);
    }

    const deployments: BroadcastTransaction[] = [];
    for (const transaction of raw.transactions) {
      if (!isRecord(transaction)) continue;
      const transactionType = transaction.transactionType;
      if (
        typeof transactionType === "string"
        && transactionType !== "CREATE"
        && transactionType !== "CREATE2"
      ) {
        continue;
      }

      deployments.push({
        contractAddress: typeof transaction.contractAddress === "string" ? transaction.contractAddress : null,
        contractName: typeof transaction.contractName === "string" ? transaction.contractName : null,
        txHash: typeof transaction.hash === "string" ? transaction.hash : null,
        ...(typeof transaction.from === "string"
          ? { from: transaction.from }
          : isRecord(transaction.transaction) && typeof transaction.transaction.from === "string"
            ? { from: transaction.transaction.from }
            : {}),
      });
    }
    return deployments;
  },
};

export const foundryAdapter = adapter;
