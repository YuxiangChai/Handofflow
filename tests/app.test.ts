import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { createHandofflowApp } from "../src/app.js";
import type { BackendRunner, FrontendController, FrontendDecision } from "../src/types.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("createHandofflowApp", () => {
  it("passes the configured data directory to the midlayer service", async () => {
    const root = await makeTempDir();
    const dataDir = join(root, "custom-data");
    const frontend = new FakeFrontend([
      {
        action: "add_task",
        message: "started",
        task: {
          title: "Write note",
          description: "Write a note",
          backend: "codex"
        }
      },
      {
        action: "reply",
        message: "you are welcome"
      }
    ]);

    const app = await createHandofflowApp({
      config: {
        workspaceRoot: root,
        dataDir
      },
      frontend,
      backendRunner: new FakeBackendRunner(),
      sendMessage: async () => {}
    });

    await app.service.handleUserMessage({
      conversationId: "cli",
      userId: "local",
      message: "make a note"
    });
    await app.service.waitForIdle();
    await app.service.handleUserMessage({
      conversationId: "cli",
      userId: "local",
      message: "thanks"
    });

    await expect(readFile(join(dataDir, "frontend", "workspace", "task-index.json"), "utf8")).resolves.toContain(
      "Write note"
    );
    await expect(readFile(join(root, ".handofflow", "frontend", "workspace", "task-index.json"), "utf8")).rejects.toThrow();
  });
});

class FakeFrontend implements FrontendController {
  constructor(private readonly decisions: FrontendDecision[]) {}

  async decide(): Promise<FrontendDecision> {
    return this.decisions.shift() ?? { action: "reply", message: "ok" };
  }

  async replyToBackendEvent(): Promise<string> {
    return "done";
  }
}

class FakeBackendRunner implements BackendRunner {
  async run() {
    return {
      status: "completed" as const,
      finalMessage: "completed"
    };
  }
}

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "handofflow-app-"));
  tempDirs.push(dir);
  return dir;
}
