import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncFrontendWorkspace } from "../src/midlayer/frontend-workspace.js";
import { SqliteTaskStore } from "../src/midlayer/task-store.js";

describe("syncFrontendWorkspace", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "handofflow-frontend-workspace-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes a compact task board and recent event file for frontend Codex", async () => {
    const store = new SqliteTaskStore(join(dir, "handofflow.db"));
    const task = await store.createTask({
      conversationId: "conv-1",
      userId: "user-1",
      title: "Create HTML",
      description: "Create a page.",
      backend: "codex",
      workingDirectory: "/Users/yuxiang/project"
    });
    await store.addTaskUpdate(task.id, "Make it dark mode.");
    await store.addBackendResult({
      taskId: task.id,
      runId: "run-1",
      status: "completed",
      message: "Created index.html.",
      threadId: "thread-1"
    });
    await store.updateTask(task.id, { backendThreadId: "thread-1" });

    const state = await syncFrontendWorkspace(store, join(dir, ".handofflow"), "conv-1");
    const taskIndex = JSON.parse(await readFile(state.taskIndexPath, "utf8"));

    expect(taskIndex).toEqual([
      expect.objectContaining({
        id: task.id,
        title: "Create HTML",
        instruction: "Create a page.",
        workingDirectory: "/Users/yuxiang/project",
        backendThreadId: "thread-1",
        latestResult: "Created index.html.",
        updates: [expect.objectContaining({ update: "Make it dark mode." })]
      })
    ]);
    await expect(stat(join(state.workspacePath, "recent-events.jsonl"))).rejects.toMatchObject({
      code: "ENOENT"
    });
  });
});
