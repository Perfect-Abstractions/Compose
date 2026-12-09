import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { StatusModule } from "../../../src/modules/status/module";
import type { ModuleState } from "../../../src/context/types";
import type { StatusProject } from "../../../src/modules/status/types";
import { createStatusHarness } from "./harness";

describe("status target selection", () => {
  it("keeps multiple diamonds separate and supports explicit filters", async () => {
    const h = await createStatusHarness();
    try {
      Object.assign(h.project.config.diamonds as object, { OtherDiamond: { facets: {} } });
      await fs.writeFile(path.join(h.root, "compose.json"), JSON.stringify(h.project.config));
      await StatusModule.loadProject(h.ctx);
      StatusModule.selectTargets(h.ctx, h.lock);
      const all = (h.ctx.state.statusProject as ModuleState<StatusProject>).result!;
      expect(all.targets.map((target) => target.diamondName)).toEqual(["Vault", "OtherDiamond"]);
      Object.assign(h.ctx.param, { diamond: "Vault", chain: "local", instance: "default" });
      StatusModule.selectTargets(h.ctx, h.lock);
      const selected = (h.ctx.state.statusProject as ModuleState<StatusProject>).result!;
      expect(selected.targets).toEqual([h.target]);
      h.ctx.param.diamond = "missing";
      expect(() => StatusModule.selectTargets(h.ctx, h.lock)).toThrow("Unknown diamond");
      h.ctx.param.diamond = "Vault";
      h.ctx.param.chain = "missing";
      expect(() => StatusModule.selectTargets(h.ctx, h.lock)).toThrow("Unknown chain");
    } finally {
      await h.cleanup();
    }
  });
});
