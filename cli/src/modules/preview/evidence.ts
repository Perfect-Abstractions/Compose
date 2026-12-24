import { getAddress } from "viem";
import type { Address, Hex } from "viem";
import type { IDiamondAdapter } from "../../adapters/IDiamondAdapter/interface";
import type { IRPCAdapter } from "../../adapters/IRPCAdapter/interface";
import type { IFrameworkAdapter } from "../../adapters/IFrameworkAdapter/interface";
import type { IHashingAdapter } from "../../adapters/IHashingAdapter/interface";
import type { ComposeContext, ModuleState } from "../../context/types";
import type { FacetScanStateResult } from "../validation/types";
import { matchesAstSource } from "../validation/astIdentity";
import type { DesiredFacet, PreviewProject, PreviewSnapshot } from "./types";

const EXPORT_SELECTORS_ABI = [{
  type: "function", name: "exportSelectors", stateMutability: "pure", inputs: [],
  outputs: [{ name: "selectors", type: "bytes" }],
}] as const;

/** Verify immutable facet exports against the diamond's current routing table. */
export async function observePreviewDiamond(
  project: PreviewProject,
  rpc: IRPCAdapter,
  diamond: IDiamondAdapter,
): Promise<PreviewSnapshot> {
  const blockNumber = await rpc.getBlockNumber();
  const diamondCode = await rpc.getCode(project.diamondAddress, blockNumber);
  if (!diamondCode || diamondCode === "0x")
    throw new Error("No runtime bytecode found at the recorded diamond address.");
  const observed = await diamond.facets(project.diamondAddress, { blockNumber });
  const addresses = new Set<string>();
  const owners = new Map<string, Address>();
  const facets = [];
  for (const entry of observed) {
    const address = getAddress(entry.facet);
    if (addresses.has(address)) throw new Error(`Diamond introspection returned duplicate facet ${address}.`);
    addresses.add(address);
    const selectors = entry.functionSelectors.map((selector) => selector.toLowerCase() as Hex);
    for (const selector of selectors) {
      if (!/^0x[0-9a-f]{8}$/.test(selector) || owners.has(selector))
        throw new Error(`Invalid or duplicate on-chain selector ${selector}.`);
      owners.set(selector, address);
    }
    const bytecode = await rpc.getCode(address, blockNumber);
    if (!bytecode || bytecode === "0x") throw new Error(`No runtime bytecode found at facet ${address}.`);
    const packed = await rpc.readContract<Hex>({
      address, abi: EXPORT_SELECTORS_ABI, functionName: "exportSelectors", blockNumber,
    });
    if (typeof packed !== "string" || !/^0x(?:[0-9a-fA-F]{8})+$/.test(packed))
      throw new Error(`Facet ${address} returned invalid ERC-8153 exportSelectors encoding.`);
    const exported = packed.slice(2).match(/.{8}/g)!.map((value) => `0x${value.toLowerCase()}`);
    if (exported.length !== selectors.length || new Set(exported).size !== exported.length
      || exported.some((selector) => !selectors.includes(selector as Hex)))
      throw new Error(`Facet ${address} exports do not match diamond introspection. Native facet upgrades are unsupported for this state.`);
    facets.push({ address, selectors, bytecode });
  }
  return { blockNumber, facets };
}

/** Bind source aliases to scanned exports and actual compiler runtime artifacts. */
export async function readDesiredPreviewFacets(
  project: PreviewProject,
  validation: ComposeContext,
  framework: IFrameworkAdapter,
  hashing: IHashingAdapter,
): Promise<DesiredFacet[]> {
  const scans = (validation.state.facetScan as ModuleState<FacetScanStateResult>)?.result?.facets;
  if (!scans) throw new Error("Source validation did not produce facet selector evidence.");
  const diamond = project.validationProject.diamonds[0];
  const config = project.config.diamonds as Record<string, { facets: Record<string, unknown> }>;
  const aliases = Object.keys(config[project.diamondName].facets);
  const result: DesiredFacet[] = [];
  const owners = new Map<string, string>();
  for (const [index, source] of diamond.facets.entries()) {
    const scan = scans.find((facet) => facet.facetName === source.contractName
      && matchesAstSource(facet.path, source.sourcePath));
    if (!scan) throw new Error(`No selector evidence for ${source.sourcePath}:${source.contractName}.`);
    if (!scan.hasExportSelectorsFunction || !scan.exportedSelectors.length)
      throw new Error(`${aliases[index]} must export at least one selector for an ERC-8153 upgrade.`);
    const signatures: Record<string, string> = {};
    for (const signature of scan.exportedSelectors)
      signatures[hashing.keccak256(signature).slice(0, 10).toLowerCase()] = signature;
    for (const selector of Object.keys(signatures)) {
      const owner = owners.get(selector);
      if (owner) throw new Error(`Desired facets ${owner} and ${aliases[index]} export duplicate selector ${selector}.`);
      owners.set(selector, aliases[index]);
    }
    const artifact = await framework.readRuntimeArtifact?.(project.root, source.sourcePath, source.contractName);
    if (!artifact) throw new Error(`Runtime artifact unavailable for ${source.contractName}.`);
    result.push({ name: aliases[index], ...source, selectors: Object.keys(signatures) as Hex[], signatures, artifact });
  }
  return result;
}
