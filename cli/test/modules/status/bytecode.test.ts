import { describe, expect, it } from "vitest";
import { compareRuntimeBytecode } from "../../../src/modules/status/bytecode";

describe("compiled runtime comparison", () => {
  it("compares executable bytes after validated metadata removal", () => {
    expect(
      compareRuntimeBytecode(
        { bytecode: "0x6001a164736f6c634300081e000a", immutableReferences: {}, linkReferences: {} },
        "0x6001a164736f6c634300081f000a",
      ),
    ).toEqual({ status: "match" });
  });
  it("does not mask unresolved library values", () => {
    expect(
      compareRuntimeBytecode(
        { bytecode: "0x__$123$__", immutableReferences: {}, linkReferences: {} },
        "0x6000",
      ).status,
    ).toBe("unavailable");
  });
});
