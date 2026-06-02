import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JsonTaskStore } from "../src/midlayer/task-store.js";

describe("JsonTaskStore", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "handofflow-store-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("creates and persists tasks", async () => {
    const store = new JsonTaskStore(join(dir, "tasks.json"));
    const task = await store.createTask({
      conversationId: "conv-1",
      userId: "user-1",
      title: "Create HTML",
      description: "Create a single page.",
      backend: "codex",
      workingDirectory: "/Users/yuxiang/project"
    });

    const reloaded = new JsonTaskStore(join(dir, "tasks.json"));
    const tasks = await reloaded.listTasks("conv-1");

    expect(task.id).toBe("task-0001");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.title).toBe("Create HTML");
    expect(tasks[0]?.status).toBe("pending");
    expect(tasks[0]?.workingDirectory).toBe("/Users/yuxiang/project");
  });

  it("adds updates and changes status", async () => {
    const store = new JsonTaskStore(join(dir, "tasks.json"));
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

  it("stores backend results without duplicating conversation messages", async () => {
    const store = new JsonTaskStore(join(dir, "tasks.json"));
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

    const raw = JSON.parse(await readFile(join(dir, "tasks.json"), "utf8"));
    expect(raw).not.toHaveProperty("messages");
    expect(await store.latestBackendResult(task.id)).toEqual(
      expect.objectContaining({
        message: "Created index.html.",
        threadId: "thread-1"
      })
    );
  });
});
