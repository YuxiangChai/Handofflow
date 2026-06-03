import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CodexFrontendController } from "../src/frontend/codex-controller.js";
import type { JsonRpcMessage } from "../src/backends/codex-app-server-client.js";

describe("Codex adapters", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "handofflow-codex-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("starts frontend controller threads in a read-only app-server workspace", async () => {
    const client = new FakeAppServerClient([
      { thread: { id: "frontend-thread-1" } },
      { turn: { id: "turn-1" } }
    ]);
    const controller = new CodexFrontendController({
      workingDirectory: dir,
      client
    });

    const decision = controller.decide({
      conversationId: "conv-1",
      userId: "user-1",
      currentMessage: "how are you today",
      workspacePath: dir,
      taskIndexPath: join(dir, "task-index.json")
    });
    await client.waitForNotificationHandler();
    client.emit({
      method: "item/completed",
      params: {
        threadId: "frontend-thread-1",
        turnId: "turn-1",
        item: {
          type: "agentMessage",
          text: JSON.stringify({ action: "reply", message: "I am doing well." })
        }
      }
    });
    client.emit({
      method: "turn/completed",
      params: { threadId: "frontend-thread-1", turn: { id: "turn-1", status: "completed" } }
    });

    await expect(decision).resolves.toEqual({ action: "reply", message: "I am doing well." });
    expect(client.requests).toEqual([
      ["initialize", expect.objectContaining({ clientInfo: expect.objectContaining({ name: "handofflow" }) })],
      [
        "thread/start",
        expect.objectContaining({
          cwd: dir,
          approvalPolicy: "never",
          sandbox: "read-only",
          serviceName: "handofflow-frontend"
        })
      ],
      [
        "turn/start",
        expect.objectContaining({
          threadId: "frontend-thread-1",
          input: [
            expect.objectContaining({
              type: "text",
              text: expect.stringContaining("You are the user's fast personal assistant for Handofflow.")
            })
          ]
        })
      ]
    ]);
    const prompt = textInputFrom(client.requests[2]?.[1]);
    expect(prompt).toContain("Response speed is the top priority.");
    expect(prompt).toContain("Do not think too much.");
    expect(prompt).toContain("Ordinary chat or Q&A should use reply.");
    expect(prompt).toContain("Complex tasks that need execution, files, tools, long-running work, or backend agents should use add_task or update_task.");
    expect(prompt).toContain("If you need clarification, permission, credentials, account access, or any other input from the user, use ask_clarification.");
    expect(prompt).toContain("Do not invent permissions or pretend you can grant access yourself.");
  });

  it("persists and resumes the frontend app-server thread id", async () => {
    const sessionPath = join(dir, "frontend", "session.json");
    const firstClient = new FakeAppServerClient([
      { thread: { id: "frontend-thread-1" } },
      { turn: { id: "turn-1" } }
    ]);
    const first = new CodexFrontendController({
      workingDirectory: dir,
      sessionPath,
      client: firstClient
    });

    const firstDecision = first.decide({
      conversationId: "conv-1",
      userId: "user-1",
      currentMessage: "hello",
      workspacePath: dir,
      taskIndexPath: join(dir, "task-index.json")
    });
    await firstClient.waitForNotificationHandler();
    firstClient.completeTurn("frontend-thread-1", "turn-1", JSON.stringify({ action: "reply", message: "Started." }));
    await firstDecision;

    expect(JSON.parse(await readFile(sessionPath, "utf8"))).toEqual({
      threadId: "frontend-thread-1"
    });

    const secondClient = new FakeAppServerClient([{ turn: { id: "turn-2" } }]);
    const second = new CodexFrontendController({
      workingDirectory: dir,
      sessionPath,
      client: secondClient
    });
    const decision = second.decide({
      conversationId: "conv-1",
      userId: "user-1",
      currentMessage: "hello again",
      workspacePath: dir,
      taskIndexPath: join(dir, "task-index.json")
    });
    await secondClient.waitForNotificationHandler();
    secondClient.completeTurn("frontend-thread-1", "turn-2", JSON.stringify({ action: "reply", message: "Resumed." }));

    expect(secondClient.requests).not.toContainEqual(["thread/start", expect.anything()]);
    expect(secondClient.requests).toContainEqual([
      "turn/start",
      expect.objectContaining({ threadId: "frontend-thread-1" })
    ]);
    await expect(decision).resolves.toEqual({ action: "reply", message: "Resumed." });
  });

  it("starts a new frontend app-server thread when the persisted thread is missing", async () => {
    const sessionPath = join(dir, "frontend", "session.json");
    await mkdir(dirname(sessionPath), { recursive: true });
    await writeFile(sessionPath, `${JSON.stringify({ threadId: "missing-thread" }, null, 2)}\n`, "utf8");
    const client = new FakeAppServerClient([
      new Error("thread not found: missing-thread"),
      { thread: { id: "frontend-thread-2" } },
      { turn: { id: "turn-2" } }
    ]);
    const controller = new CodexFrontendController({
      workingDirectory: dir,
      sessionPath,
      client
    });

    const decision = controller.decide({
      conversationId: "conv-1",
      userId: "user-1",
      currentMessage: "hello after restart",
      workspacePath: dir,
      taskIndexPath: join(dir, "task-index.json")
    });
    await client.waitForNotificationHandler();
    client.completeTurn("frontend-thread-2", "turn-2", JSON.stringify({ action: "reply", message: "Recovered." }));

    await expect(decision).resolves.toEqual({ action: "reply", message: "Recovered." });
    expect(client.requests).toEqual([
      ["initialize", expect.anything()],
      ["turn/start", expect.objectContaining({ threadId: "missing-thread" })],
      [
        "thread/start",
        expect.objectContaining({
          cwd: dir,
          approvalPolicy: "never",
          sandbox: "read-only"
        })
      ],
      ["turn/start", expect.objectContaining({ threadId: "frontend-thread-2" })]
    ]);
    expect(JSON.parse(await readFile(sessionPath, "utf8"))).toEqual({
      threadId: "frontend-thread-2"
    });
  });

  it("uses the same frontend app-server thread for backend event replies", async () => {
    const client = new FakeAppServerClient([
      { thread: { id: "frontend-thread-1" } },
      { turn: { id: "turn-1" } }
    ]);
    const controller = new CodexFrontendController({
      workingDirectory: dir,
      client
    });
    const reply = controller.replyToBackendEvent({
      type: "backend.run_completed",
      taskId: "task-0001",
      runId: "run-1",
      threadId: "backend-thread-1",
      message: "Created index.html."
    });
    await client.waitForNotificationHandler();
    client.completeTurn("frontend-thread-1", "turn-1", "Your task is complete.");

    await expect(reply).resolves.toBe("Your task is complete.");
    expect(textInputFrom(client.requests[2]?.[1])).toContain("A Handofflow backend event arrived.");
  });

  it("unwraps structured frontend decisions returned for backend events", async () => {
    const client = new FakeAppServerClient([
      { thread: { id: "frontend-thread-1" } },
      { turn: { id: "turn-1" } }
    ]);
    const controller = new CodexFrontendController({
      workingDirectory: dir,
      client
    });
    const reply = controller.replyToBackendEvent({
      type: "backend.run_blocked",
      taskId: "task-0001",
      runId: "run-1",
      threadId: "backend-thread-1",
      message: "Codex needs approval before continuing."
    });
    await client.waitForNotificationHandler();
    client.completeTurn(
      "frontend-thread-1",
      "turn-1",
      JSON.stringify({
        action: "ask_clarification",
        message: "Codex needs your approval before continuing.",
        candidateTaskIds: ["task-0001"]
      })
    );

    await expect(reply).resolves.toBe("Codex needs your approval before continuing.");
  });
});

class FakeAppServerClient {
  readonly requests: Array<[string, unknown]> = [];
  private readonly queuedResults: unknown[];
  private notificationHandler?: (message: JsonRpcMessage) => void;
  private resolveNotificationReady?: () => void;
  private readonly notificationReady = new Promise<void>((resolve) => {
    this.resolveNotificationReady = resolve;
  });

  constructor(results: unknown[]) {
    this.queuedResults = [...results];
  }

  async initialize(): Promise<void> {
    this.requests.push(["initialize", { clientInfo: { name: "handofflow" } }]);
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    this.requests.push([method, params]);
    const result = this.queuedResults.shift() ?? {};
    if (result instanceof Error) {
      throw result;
    }
    return result;
  }

  respond(): void {}

  onNotification(handler: (message: JsonRpcMessage) => void): () => void {
    this.notificationHandler = handler;
    this.resolveNotificationReady?.();
    return () => {};
  }

  onServerRequest(): () => void {
    return () => {};
  }

  emit(message: JsonRpcMessage): void {
    this.notificationHandler?.(message);
  }

  completeTurn(threadId: string, turnId: string, text: string): void {
    this.emit({
      method: "item/completed",
      params: {
        threadId,
        turnId,
        item: { type: "agentMessage", text }
      }
    });
    this.emit({
      method: "turn/completed",
      params: { threadId, turn: { id: turnId, status: "completed" } }
    });
  }

  async waitForNotificationHandler(): Promise<void> {
    await this.notificationReady;
  }
}

function textInputFrom(params: unknown): string {
  if (!isRecord(params) || !Array.isArray(params.input)) {
    throw new Error("Missing input");
  }
  const first = params.input[0];
  if (!isRecord(first) || typeof first.text !== "string") {
    throw new Error("Missing text input");
  }
  return first.text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
