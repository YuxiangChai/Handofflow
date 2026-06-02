import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { acquireProcessLock } from "../src/runtime/process-lock.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("acquireProcessLock", () => {
  it("creates and releases a process lock", async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, "telegram.lock");

    const lock = await acquireProcessLock(lockPath, "Telegram gateway");

    await expect(readFile(lockPath, "utf8")).resolves.toContain(String(process.pid));
    await lock.release();
    await expect(readFile(lockPath, "utf8")).rejects.toThrow();
  });

  it("rejects a second lock while the owner process is alive", async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, "telegram.lock");
    const lock = await acquireProcessLock(lockPath, "Telegram gateway");

    await expect(acquireProcessLock(lockPath, "Telegram gateway")).rejects.toThrow(
      "Telegram gateway is already running"
    );

    await lock.release();
  });

  it("replaces stale lock files", async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, "telegram.lock");
    await writeFile(lockPath, "999999999", "utf8");

    const lock = await acquireProcessLock(lockPath, "Telegram gateway");

    await expect(readFile(lockPath, "utf8")).resolves.toContain(String(process.pid));
    await lock.release();
  });
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "handofflow-lock-"));
  tempDirs.push(dir);
  return dir;
}
