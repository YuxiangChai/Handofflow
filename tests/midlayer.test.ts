import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HandofflowService } from "../src/midlayer/service.js";
import { JsonTaskStore } from "../src/midlayer/task-store.js";
import type { BackendRunner, BackendRunResult, FrontendController, FrontendDecision } from "../src/types.js";

describe("HandofflowService", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "handofflow-service-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("starts backend work asynchronously when frontend adds a task with isolated backend context", async () => {
    const frontend: FrontendController = {
      decide: vi.fn(async (context): Promise<FrontendDecision> => {
        expect(context.currentMessage).toBe("Create a page");
        expect(context.taskIndexPath).toContain("task-index.json");
        return {
          action: "add_task",
          message: "Started task-0001. You can keep messaging me.",
          task: {
            title: "Create HTML",
            description: "Create a single-page HTML.",
            backend: "codex"
          }
        };
      }),
      replyToBackendEvent: vi.fn(async () => "The task is complete.")
    };
    let releaseBackend!: () => void;
    const backend: BackendRunner = {
      run: vi.fn(
        (): Promise<BackendRunResult> =>
          new Promise((resolve) => {
            releaseBackend = () =>
              resolve({
                status: "completed",
                threadId: "thread-1",
                finalMessage: "Created index.html."
              });
          })
      )
    };
    const sent: string[] = [];
    const store = new JsonTaskStore(join(dir, "tasks.json"));
    const service = new HandofflowService({
      taskStore: store,
      frontend,
      backendRunner: backend,
      workspaceRoot: dir,
      sendMessage: async (_conversationId, message) => {
        sent.push(message);
      }
    });

    const reply = await service.handleUserMessage({
      conversationId: "conv-1",
      userId: "user-1",
      message: "Create a page"
    });

    expect(reply).toBe("Started task-0001. You can keep messaging me.");
    expect(backend.run).toHaveBeenCalledTimes(1);
    expect(backend.run).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({
          task: expect.objectContaining({ id: "task-0001", title: "Create HTML" }),
          originalInstruction: "Create a single-page HTML.",
          updates: [],
          previousResult: undefined
        }),
        prompt: expect.not.stringContaining("Create a page")
      })
    );
    expect(sent).toEqual([]);

    releaseBackend();
    await service.waitForIdle();

    expect(sent).toEqual(["The task is complete."]);
    expect(frontend.replyToBackendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "backend.run_completed",
        taskId: "task-0001",
        threadId: "thread-1"
      })
    );
  });

  it("runs backend work in an existing folder when the frontend selects one", async () => {
    const existingProject = join(dir, "existing-project");
    await mkdir(existingProject);
    const frontend: FrontendController = {
      decide: vi.fn(async (): Promise<FrontendDecision> => ({
        action: "add_task",
        message: "Started in the existing folder.",
        task: {
          title: "Update existing project",
          description: "Update the README.",
          backend: "codex",
          workingDirectory: existingProject
        }
      })),
      replyToBackendEvent: vi.fn(async () => "Done.")
    };
    const backend: BackendRunner = {
      run: vi.fn(async (): Promise<BackendRunResult> => ({
        status: "completed",
        threadId: "thread-1",
        finalMessage: "Updated README."
      }))
    };
    const store = new JsonTaskStore(join(dir, "tasks.json"));
    const service = new HandofflowService({
      taskStore: store,
      frontend,
      backendRunner: backend,
      workspaceRoot: dir,
      sendMessage: vi.fn()
    });

    await service.handleUserMessage({
      conversationId: "conv-1",
      userId: "user-1",
      message: `Update ${existingProject}`
    });
    await service.waitForIdle();

    expect(backend.run).toHaveBeenCalledWith(
      expect.objectContaining({
        workspacePath: existingProject,
        logPath: join(dir, ".handofflow", "tasks", "task-0001", "backend", "logs"),
        context: expect.objectContaining({
          task: expect.objectContaining({
            workingDirectory: existingProject
          })
        }),
        prompt: expect.stringContaining(`Execution workspace: ${existingProject}`)
      })
    );
    expect(await store.getTask("task-0001")).toEqual(
      expect.objectContaining({
        workingDirectory: existingProject
      })
    );
  });

  it("asks the frontend to report a backend failure when the selected existing folder is missing", async () => {
    const missingProject = join(dir, "missing-project");
    const frontend: FrontendController = {
      decide: vi.fn(async (): Promise<FrontendDecision> => ({
        action: "add_task",
        message: "Started in the existing folder.",
        task: {
          title: "Update existing project",
          description: "Update the README.",
          backend: "codex",
          workingDirectory: missingProject
        }
      })),
      replyToBackendEvent: vi.fn(async (event) => `Failure: ${event.message}`)
    };
    const backend: BackendRunner = {
      run: vi.fn()
    };
    const sent: string[] = [];
    const store = new JsonTaskStore(join(dir, "tasks.json"));
    const service = new HandofflowService({
      taskStore: store,
      frontend,
      backendRunner: backend,
      workspaceRoot: dir,
      sendMessage: async (_conversationId, message) => {
        sent.push(message);
      }
    });

    await service.handleUserMessage({
      conversationId: "conv-1",
      userId: "user-1",
      message: `Update ${missingProject}`
    });
    await service.waitForIdle();

    expect(backend.run).not.toHaveBeenCalled();
    expect(await store.getTask("task-0001")).toEqual(expect.objectContaining({ status: "failed" }));
    expect(sent).toEqual([expect.stringContaining("Working directory does not exist")]);
  });

  it("updates an existing task and starts a follow-up backend run with task-local context", async () => {
    const store = new JsonTaskStore(join(dir, "tasks.json"));
    const task = await store.createTask({
      conversationId: "conv-1",
      userId: "user-1",
      title: "Create HTML",
      description: "Create a page.",
      backend: "codex"
    });
    await store.addBackendResult({
      taskId: task.id,
      runId: "run-original",
      status: "completed",
      message: "Created index.html.",
      threadId: "thread-1"
    });
    const frontend: FrontendController = {
      decide: vi.fn(async (context): Promise<FrontendDecision> => {
        expect(context.taskIndexPath).toContain("task-index.json");
        return {
          action: "update_task",
          message: "Added that to task-0001.",
          taskId: task.id,
          update: "Make it dark mode."
        };
      }),
      replyToBackendEvent: vi.fn()
    };
    const backend: BackendRunner = {
      run: vi.fn(async (): Promise<BackendRunResult> => ({
        status: "completed",
        threadId: "thread-1",
        finalMessage: "Updated index.html to dark mode."
      }))
    };
    const service = new HandofflowService({
      taskStore: store,
      frontend,
      backendRunner: backend,
      workspaceRoot: dir,
      sendMessage: vi.fn()
    });

    const reply = await service.handleUserMessage({
      conversationId: "conv-1",
      userId: "user-1",
      message: "Also make it dark mode"
    });

    expect(reply).toBe("Added that to task-0001.");
    expect(backend.run).toHaveBeenCalledTimes(1);
    expect(backend.run).toHaveBeenCalledWith(
      expect.objectContaining({
        previousThreadId: "thread-1",
        context: expect.objectContaining({
          task: expect.objectContaining({ id: task.id }),
          originalInstruction: "Create a page.",
          updates: [expect.objectContaining({ update: "Make it dark mode." })],
          previousResult: "Created index.html."
        }),
        prompt: expect.stringContaining("New task updates")
      })
    );
    expect(await store.listUpdates(task.id)).toHaveLength(1);
    await service.waitForIdle();
  });

  it("aborts a running task when a new update arrives and keeps the newer backend run active", async () => {
    const decisions: FrontendDecision[] = [
      {
        action: "add_task",
        message: "Started task-0001.",
        task: {
          title: "Create HTML",
          description: "Create a page.",
          backend: "codex"
        }
      },
      {
        action: "update_task",
        message: "Steering task-0001 with the new requirement.",
        taskId: "task-0001",
        update: "Make it dark mode."
      }
    ];
    const frontend: FrontendController = {
      decide: vi.fn(async () => decisions.shift()!),
      replyToBackendEvent: vi.fn(async (event) => `Report ${event.runId}: ${event.message}`)
    };
    let releaseFirst!: () => void;
    let backendCallCount = 0;
    const abortStates: Array<AbortSignal | undefined> = [];
    const backend: BackendRunner = {
      run: vi.fn(async (request): Promise<BackendRunResult> => {
        backendCallCount += 1;
        abortStates.push((request as { signal?: AbortSignal }).signal);
        if (backendCallCount === 1) {
          return new Promise((resolve) => {
            releaseFirst = () =>
              resolve({
                status: "completed",
                threadId: "thread-stale",
                finalMessage: "Stale run finished after being aborted."
              });
          });
        }
        return {
          status: "completed",
          threadId: "thread-current",
          finalMessage: "Updated task with dark mode."
        };
      })
    };
    const sent: string[] = [];
    const store = new JsonTaskStore(join(dir, "tasks.json"));
    const service = new HandofflowService({
      taskStore: store,
      frontend,
      backendRunner: backend,
      workspaceRoot: dir,
      sendMessage: async (_conversationId, message) => {
        sent.push(message);
      }
    });

    await service.handleUserMessage({
      conversationId: "conv-1",
      userId: "user-1",
      message: "Create a page"
    });
    const updateReply = await service.handleUserMessage({
      conversationId: "conv-1",
      userId: "user-1",
      message: "Actually make it dark mode"
    });

    expect(updateReply).toBe("Steering task-0001 with the new requirement.");
    expect(backend.run).toHaveBeenCalledTimes(2);
    expect(abortStates[0]).toBeDefined();
    expect(abortStates[0]!.aborted).toBe(true);
    expect(backend.run).toHaveBeenLastCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({
          updates: [expect.objectContaining({ update: "Make it dark mode." })]
        }),
        prompt: expect.stringContaining("The previous backend turn was interrupted")
      })
    );

    releaseFirst();
    await service.waitForIdle();

    expect(await store.getTask("task-0001")).toEqual(
      expect.objectContaining({
        status: "completed",
        backendThreadId: "thread-current"
      })
    );
    expect(sent).toEqual([expect.stringContaining("Updated task with dark mode.")]);
    expect(sent[0]).not.toContain("Stale run");
  });
});
