import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type ProcessLock = {
  release: () => Promise<void>;
};

export async function acquireProcessLock(path: string, name: string): Promise<ProcessLock> {
  await mkdir(dirname(path), { recursive: true });

  try {
    await writeFile(path, `${process.pid}\n`, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (!isAlreadyExistsError(error)) {
      throw error;
    }

    const ownerPid = await readLockPid(path);
    if (ownerPid !== undefined && isProcessAlive(ownerPid)) {
      throw new Error(`${name} is already running in process ${ownerPid}. Stop it before starting another instance.`);
    }

    await rm(path, { force: true });
    await writeFile(path, `${process.pid}\n`, { encoding: "utf8", flag: "wx" });
  }

  return {
    release: async () => {
      await rm(path, { force: true });
    }
  };
}

async function readLockPid(path: string): Promise<number | undefined> {
  try {
    const text = await readFile(path, "utf8");
    const pid = Number.parseInt(text.trim(), 10);
    return Number.isFinite(pid) ? pid : undefined;
  } catch {
    return undefined;
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function isAlreadyExistsError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST";
}
