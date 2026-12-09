/** Decode definite-length CBOR values used by Solidity metadata trailers. */
export function decodeMetadataCbor(bytes: Uint8Array): Map<string, unknown> | null {
  let cursor = 0;
  function read(depth = 0): unknown {
    if (depth > 32 || cursor >= bytes.length) throw new Error("Invalid CBOR");
    const initial = bytes[cursor++];
    const major = initial >> 5;
    const additional = initial & 31;
    if (major === 7 && additional >= 20 && additional <= 22)
      return additional === 22 ? null : additional === 21;
    let length = additional;
    if (additional >= 24) {
      const size =
        additional === 24
          ? 1
          : additional === 25
            ? 2
            : additional === 26
              ? 4
              : additional === 27
                ? 8
                : 0;
      if (!size || cursor + size > bytes.length) throw new Error("Invalid CBOR length");
      length = 0;
      for (let i = 0; i < size; i++) length = length * 256 + bytes[cursor++];
      if (!Number.isSafeInteger(length)) throw new Error("CBOR length overflow");
    }
    if (major === 0) return length;
    if (major === 1) return -1 - length;
    if (major === 2 || major === 3) {
      if (cursor + length > bytes.length) throw new Error("Truncated CBOR");
      const value = bytes.slice(cursor, cursor + length);
      cursor += length;
      return major === 2 ? value : new TextDecoder("utf-8", { fatal: true }).decode(value);
    }
    if (major === 4 || major === 5) {
      if (length > bytes.length) throw new Error("Invalid CBOR collection");
      if (major === 4) return Array.from({ length }, () => read(depth + 1));
      const values = new Map<string, unknown>();
      for (let i = 0; i < length; i++) {
        const key = read(depth + 1);
        if (typeof key !== "string" || values.has(key)) throw new Error("Invalid CBOR map key");
        values.set(key, read(depth + 1));
      }
      return values;
    }
    throw new Error("Unsupported CBOR value");
  }
  try {
    const value = read();
    return value instanceof Map && cursor === bytes.length ? value : null;
  } catch {
    return null;
  }
}

/** Strip only validated Solidity CBOR metadata, never a fixed byte count. */
export function stripBytecodeMetadata(code: string): string {
  const normalized = code.replace(/^0x/, "").toLowerCase();
  if (!/^(?:[0-9a-f]{2})+$/.test(normalized) || normalized.length < 4) return normalized;
  const length = Number.parseInt(normalized.slice(-4), 16);
  const start = normalized.length - 4 - length * 2;
  if (length === 0 || start < 0) return normalized;
  const metadata = decodeMetadataCbor(Buffer.from(normalized.slice(start, -4), "hex"));
  const version = metadata?.get("solc");
  if (!(version instanceof Uint8Array && version.length === 3) && typeof version !== "string")
    return normalized;
  return normalized.slice(0, start);
}
