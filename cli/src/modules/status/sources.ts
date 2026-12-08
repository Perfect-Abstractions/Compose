import type { StatusProject, StatusSource } from "./types";
import {
  resolveComposeProjectFacetSources,
  resolveUserProjectFacetSources,
} from "../validation/projectSourceResolution";

/** Keep the config alias separate from the compiler's source/contract identity. */
export async function resolveStatusSources(
  project: StatusProject,
  diamondName: string,
): Promise<StatusSource[]> {
  const diamonds = project.config.diamonds as Record<
    string,
    {
      facets?: Record<
        string,
        {
          contract?: string;
          source?: string;
          package?: string;
        }
      >;
    }
  >;
  const facets = diamonds[diamondName]?.facets;
  if (!facets) throw new Error("No local composition is configured for this diamond.");
  const sources: StatusSource[] = [];
  for (const [name, facet] of Object.entries(facets)) {
    const separator = facet.contract?.lastIndexOf(":") ?? -1;
    const contractName = separator >= 0 ? facet.contract!.slice(separator + 1) : name;
    if (facet.source === "package") {
      if (!facet.package) throw new Error(`Package facet '${name}' has no package identity.`);
      const [source] = await resolveComposeProjectFacetSources(
        project.root,
        [{ contractName, packageName: facet.package }],
        project.framework,
      );
      sources.push({ name, source });
    } else {
      if (!facet.contract || separator < 0)
        throw new Error(`Facet '${name}' must define path:Contract.`);
      const [source] = resolveUserProjectFacetSources(project.root, [
        { contractName, contractPath: facet.contract.slice(0, separator) },
      ]);
      sources.push({ name, source });
    }
  }
  return sources;
}
