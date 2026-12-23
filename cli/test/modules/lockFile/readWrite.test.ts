import { describe, expect, it, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { LockFileModule } from "../../../src/modules/lockFile/module";
import { Context } from "../../../src/context/context";
import { createLockFileHarness, LockFileHarness } from "./harness";

describe("LockFileModule.readLockFile / writeLockFile", () => {
  let harness: LockFileHarness;

  beforeEach(async () => {
    harness = await createLockFileHarness();
  });

  afterEach(async () => {
    await harness.cleanup();
  });

  it("returns null result when lock file doesn't exist", async () => {
    const ctx = await LockFileModule.readLockFile(harness.ctx);
    expect(ctx.state.lockFile?.success).toBe(true);
    expect(ctx.state.lockFile).toHaveProperty("result", null);
  });

  it("writes and reads back lock file atomically", async () => {
    const lock = LockFileModule.createEmptyLock("0.0.3");

    const writeCtx = await LockFileModule.writeLockFile(harness.ctx, lock);
    expect(writeCtx.state.lockFileWrite?.success).toBe(true);

    const readCtx = await LockFileModule.readLockFile(harness.ctx);
    expect(readCtx.state.lockFile).toHaveProperty("result.lock", lock);
  });

  it("rejects invalid JSON in lock file", async () => {
    const lockPath = path.join(harness.projectRoot, "compose.lock");
    await fs.writeFile(lockPath, "not valid json {{{", "utf8");

    const ctx = await LockFileModule.readLockFile(harness.ctx);
    expect(ctx.state.lockFile?.success).toBe(false);
    expect(ctx.state.lockFile).toHaveProperty("error.code", "LOCK_FILE_INVALID");
  });

  it("rejects structurally invalid lock file", async () => {
    const lockPath = path.join(harness.projectRoot, "compose.lock");
    await fs.writeFile(lockPath, JSON.stringify({ compose: "0.0.3" }), "utf8");

    const ctx = await LockFileModule.readLockFile(harness.ctx);
    expect(ctx.state.lockFile?.success).toBe(false);
    expect(ctx.state.lockFile).toHaveProperty("error.message", expect.stringContaining("missing 'deployments'"));
  });

  it("handles missing directories", async () => {
    const deepPath = path.join(harness.projectRoot, "a", "b", "c");
    await fs.mkdir(deepPath, { recursive: true });

    const ctx = { ...harness.ctx, param: { projectRoot: deepPath } };
    const lock = LockFileModule.createEmptyLock("0.0.3");

    const writeCtx = await LockFileModule.writeLockFile(ctx, lock);
    expect(writeCtx.state.lockFileWrite?.success).toBe(true);

    const readCtx = await LockFileModule.readLockFile(ctx);
    expect(readCtx.state.lockFile).toHaveProperty("result.lock", lock);
  });

  it("overwrites existing lock file", async () => {
    const lock1 = LockFileModule.createEmptyLock("0.0.1");
    const lock2 = LockFileModule.createEmptyLock("0.0.2");

    await LockFileModule.writeLockFile(harness.ctx, lock1);
    await LockFileModule.writeLockFile(harness.ctx, lock2);

    const readCtx = await LockFileModule.readLockFile(harness.ctx);
    expect(readCtx.state.lockFile).toHaveProperty("result.lock", lock2);
  });

  it("does not read or write an ancestor lock for a nested project root", async () => {
    const parentLockPath = path.join(harness.projectRoot, "compose.lock");
    const nestedRoot = path.join(harness.projectRoot, "hh-test");
    const nestedLockPath = path.join(nestedRoot, "compose.lock");
    await fs.mkdir(nestedRoot, { recursive: true });

    const parentLock = LockFileModule.createEmptyLock("0.3.0");
    await fs.writeFile(parentLockPath, JSON.stringify(parentLock, null, 2), "utf8");

    const nestedCtx = Context.create();
    nestedCtx.param.projectRoot = nestedRoot;

    const readCtx = await LockFileModule.readLockFile(nestedCtx);
    expect(readCtx.state.lockFile).toHaveProperty("result", null);

    const nestedLock = LockFileModule.createEmptyLock("0.4.0");
    const writeCtx = await LockFileModule.writeLockFile(readCtx, nestedLock);

    expect(writeCtx.state.lockFileWrite).toHaveProperty("result.path", nestedLockPath);
    expect(JSON.parse(await fs.readFile(parentLockPath, "utf8"))).toEqual(parentLock);
    expect(JSON.parse(await fs.readFile(nestedLockPath, "utf8"))).toEqual(nestedLock);
  });
});
