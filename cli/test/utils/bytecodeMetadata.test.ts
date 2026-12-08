import { describe, expect, it } from "vitest";
import { stripBytecodeMetadata } from "../../src/utils/bytecodeMetadata";

describe("bytecode metadata", () => {
  it("strips validated CBOR using its trailer length", () => {
    expect(stripBytecodeMetadata("0x6001a164736f6c634300081e000a")).toBe("6001");
    expect(stripBytecodeMetadata("0x6001a164736f6c634300081f000a")).toBe("6001");
  });
  it.each([
    "0x60016000",
    "0x6001ffff",
    "0x6001a164736f6c634300081e0009",
    "0x6001a164736f6c63000008",
  ])("preserves invalid/unrecognized trailers: %s", (code) => {
    expect(stripBytecodeMetadata(code)).toBe(code.slice(2));
  });
});
