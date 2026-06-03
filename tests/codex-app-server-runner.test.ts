import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CodexAppServerRunner } from "../src/backends/codex-app-server-runner.js";
import type { AppServerClientLike } from "../src/backends/codex-app-server-runner.js";
import type { BackendRunRequest } from "../src/types.js";

let dir: string;

describe("CodexAppServerRunner", () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "handofflow-app-runner-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("starts a new app-server thread and turn", async () => {
    const client = new FakeAppServerClient([
      { thread: { id: "thread-1" } },
      { turn: { id: "turn-1" } }
    ]);
    const runner = new CodexAppServerRunner({ client });

    const result = runner.run(makeRequest());
    await client.waitForNotificationHandler();
    client.emit({
      method: "item/completed",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: { type: "agentMessage", text: "Created index.html." }
      }
    });
    client.emit({
      method: "turn/completed",
      params: { threadId: "thread-1", turn: { id: "turn-1", status: "completed" } }
    });

    await expect(result).resolves.toEqual(
      expect.objectContaining({
        status: "completed",
        threadId: "thread-1",
        turnId: "turn-1",
        finalMessage: "Created index.html."
      })
    );
    expect(client.requests).toEqual([
      [
        "initialize",
        expect.objectContaining({
          clientInfo: expect.objectContaining({ name: "handofflow" })
        })
      ],
      ["thread/start", expect.objectContaining({ cwd: dir, approvalPolicy: "on-request", sandbox: "workspace-write" })],
      [
        "turn/start",
        expect.objectContaining({
          threadId: "thread-1",
          input: [{ type: "text", text: "Create a page." }]
        })
      ]
    ]);
    await expect(readFile(join(dir, "logs", "request.md"), "utf8")).resolves.toBe("Create a page.");
  });

  it("steers an active turn when the task has activeTurnId", async () => {
    const client = new FakeAppServerClient([{ turnId: "turn-1" }]);
    const runner = new CodexAppServerRunner({ client });

    const result = runner.run(
      makeRequest({
        previousThreadId: "thread-1",
        activeTurnId: "turn-1",
        prompt: "Make it dark mode."
      })
    );
    await client.waitForNotificationHandler();
    client.emit({
      method: "turn/completed",
      params: { threadId: "thread-1", turn: { id: "turn-1", status: "completed" } }
    });

    await expect(result).resolves.toEqual(
      expect.objectContaining({
        status: "completed",
        threadId: "thread-1",
        turnId: "turn-1"
      })
    );
    expect(client.requests).toContainEqual([
      "turn/steer",
      {
        threadId: "thread-1",
        expectedTurnId: "turn-1",
        input: [{ type: "text", text: "Make it dark mode." }]
      }
    ]);
  });

  it("waits for approval decisions and continues the turn", async () => {
    const client = new FakeAppServerClient([
      { thread: { id: "thread-1" } },
      { turn: { id: "turn-1" } }
    ]);
    const runner = new CodexAppServerRunner({ client });
    let resolveApproval!: (decision: "accept") => void;
    const approvalDecision = new Promise<"accept">((resolve) => {
      resolveApproval = resolve;
    });

    const result = runner.run({
      ...makeRequest(),
      onApprovalRequested: async () => approvalDecision
    });
    await client.waitForServerRequestHandler();
    client.requestServer({
      id: 42,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "item-1",
        command: "npm install",
        cwd: dir,
        reason: "Need to install dependencies"
      }
    });
    await waitFor(() => client.responses.length === 0);
    resolveApproval("accept");
    await waitFor(() => client.responses.length === 1);
    client.emit({
      method: "item/completed",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: { type: "agentMessage", text: "Installed dependencies." }
      }
    });
    client.emit({
      method: "turn/completed",
      params: { threadId: "thread-1", turn: { id: "turn-1", status: "completed" } }
    });

    await expect(result).resolves.toEqual(
      expect.objectContaining({
        status: "completed",
        threadId: "thread-1",
        turnId: "turn-1",
        finalMessage: "Installed dependencies."
      })
    );
    expect(client.responses).toEqual([[42, { decision: "accept" }]]);
  });
});

class FakeAppServerClient implements AppServerClientLike {
  readonly requests: Array<[string, unknown]> = [];
  readonly responses: Array<[number, unknown]> = [];
  private readonly queuedResults: unknown[];
  private notificationHandler?: (message: { method?: string; params?: unknown }) => void;
  private serverRequestHandler?: (message: { id: number; method: string; params?: unknown }) => void;
  private resolveNotificationReady?: () => void;
  private resolveServerRequestReady?: () => void;
  private readonly notificationReady = new Promise<void>((resolve) => {
    this.resolveNotificationReady = resolve;
  });
  private readonly serverRequestReady = new Promise<void>((resolve) => {
    this.resolveServerRequestReady = resolve;
  });

  constructor(results: unknown[]) {
    this.queuedResults = [...results];
  }

  async initialize(): Promise<void> {
    this.requests.push(["initialize", { clientInfo: { name: "handofflow" } }]);
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    this.requests.push([method, params]);
    return this.queuedResults.shift() ?? {};
  }

  respond(id: number, result: unknown): void {
    this.responses.push([id, result]);
  }

  onNotification(handler: (message: { method?: string; params?: unknown }) => void): () => void {
    this.notificationHandler = handler;
    this.resolveNotificationReady?.();
    return () => {};
  }

  onServerRequest(handler: (message: { id: number; method: string; params?: unknown }) => void): () => void {
    this.serverRequestHandler = handler;
    this.resolveServerRequestReady?.();
    return () => {};
  }

  emit(message: { method?: string; params?: unknown }): void {
    this.notificationHandler?.(message);
  }

  requestServer(message: { id: number; method: string; params?: unknown }): void {
    this.serverRequestHandler?.(message);
  }

  async waitForNotificationHandler(): Promise<void> {
    await this.notificationReady;
  }

  async waitForServerRequestHandler(): Promise<void> {
    await this.serverRequestReady;
  }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("Timed out waiting for condition");
}

function makeRequest(
  overrides: { activeTurnId?: string; previousThreadId?: string; prompt?: string } = {}
): BackendRunRequest {
  return {
    taskId: "task-0001",
    workspacePath: dir,
    logPath: join(dir, "logs"),
    prompt: overrides.prompt ?? "Create a page.",
    previousThreadId: overrides.previousThreadId,
    context: {
      task: {
        id: "task-0001",
        conversationId: "conv-1",
        userId: "user-1",
        title: "Create page",
        description: "Create a page.",
        status: "running",
        backend: "codex",
        activeTurnId: overrides.activeTurnId,
        createdAt: "2026-06-02T00:00:00.000Z",
        updatedAt: "2026-06-02T00:00:00.000Z"
      },
      originalInstruction: "Create a page.",
      updates: []
    }
  };
}
