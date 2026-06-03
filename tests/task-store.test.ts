import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteTaskStore } from "../src/midlayer/task-store.js";

describe("SqliteTaskStore", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "handofflow-store-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("creates and persists tasks", async () => {
    const store = new SqliteTaskStore(join(dir, "handofflow.db"));
    const task = await store.createTask({
      conversationId: "conv-1",
      userId: "user-1",
      title: "Create HTML",
      description: "Create a single page.",
      backend: "codex",
      workingDirectory: "/Users/yuxiang/project"
    });

    const reloaded = new SqliteTaskStore(join(dir, "handofflow.db"));
    const tasks = await reloaded.listTasks("conv-1");

    expect(task.id).toBe("task-0001");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.title).toBe("Create HTML");
    expect(tasks[0]?.status).toBe("pending");
    expect(tasks[0]?.workingDirectory).toBe("/Users/yuxiang/project");
  });

  it("adds updates and changes status", async () => {
    const store = new SqliteTaskStore(join(dir, "handofflow.db"));
    const task = await store.createTask({
      conversationId: "conv-1",
      userId: "user-1",
      title: "Create HTML",
      description: "Create a single page.",
      backend: "codex"
    });

    const update = await store.addTaskUpdate(task.id, "Make it dark mode.");
    const running = await store.updateTask(task.id, { status: "running" });

    expect(update.id).toBe("update-0001");
    expect(update.update).toBe("Make it dark mode.");
    expect(running.status).toBe("running");
  });

  it("stores active turn ids and pending approvals", async () => {
    const store = new SqliteTaskStore(join(dir, "handofflow.db"));
    const task = await store.createTask({
      conversationId: "conv-1",
      userId: "user-1",
      title: "Create HTML",
      description: "Create a single page.",
      backend: "codex"
    });

    const running = await store.updateTask(task.id, {
      status: "running",
      activeTurnId: "turn-1",
      backendThreadId: "thread-1"
    });
    const approval = await store.addPendingApproval({
      taskId: task.id,
      runId: "run-1",
      threadId: "thread-1",
      turnId: "turn-1",
      requestId: "request-1",
      kind: "command",
      message: "Codex wants to run npm install."
    });

    expect(running.activeTurnId).toBe("turn-1");
    expect(approval.id).toBe("approval-0001");
    expect(await store.listPendingApprovals(task.id)).toEqual([
      expect.objectContaining({
        id: "approval-0001",
        status: "pending",
        message: "Codex wants to run npm install."
      })
    ]);
    await expect(store.resolvePendingApproval(approval.id)).resolves.toEqual(
      expect.objectContaining({
        id: "approval-0001",
        status: "resolved",
        resolvedAt: expect.any(String)
      })
    );
    expect(await store.listPendingApprovals(task.id)).toEqual([]);
  });

  it("stores backend results without duplicating conversation messages", async () => {
    const dbPath = join(dir, "handofflow.db");
    const store = new SqliteTaskStore(dbPath);
    const task = await store.createTask({
      conversationId: "conv-1",
      userId: "user-1",
      title: "Create HTML",
      description: "Create a single page.",
      backend: "codex"
    });

    await store.addBackendResult({
      taskId: task.id,
      runId: "run-1",
      status: "completed",
      message: "Created index.html.",
      threadId: "thread-1"
    });

    await expect(stat(dbPath)).resolves.toEqual(expect.objectContaining({ size: expect.any(Number) }));
    expect(await store.latestBackendResult(task.id)).toEqual(
      expect.objectContaining({
        message: "Created index.html.",
        threadId: "thread-1"
      })
    );
  });
});
