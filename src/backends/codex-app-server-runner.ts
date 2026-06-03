import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CodexAppServerClient, type AppServerClientLike, type JsonRpcMessage } from "./codex-app-server-client.js";
import type {
  BackendRunRequest,
  BackendRunResult,
  BackendRunner,
  BackendSteerRequest,
  PendingApprovalKind
} from "../types.js";

export type { AppServerClientLike };

type CodexAppServerRunnerOptions = {
  approvalPolicy?: "never" | "on-request" | "on-failure" | "untrusted";
  client?: AppServerClientLike;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
};

export class CodexAppServerRunner implements BackendRunner {
  private readonly approvalPolicy: "never" | "on-request" | "on-failure" | "untrusted";
  private readonly client: AppServerClientLike;
  private readonly sandbox: "read-only" | "workspace-write" | "danger-full-access";

  constructor(options: CodexAppServerRunnerOptions = {}) {
    this.approvalPolicy = options.approvalPolicy ?? "on-request";
    this.client = options.client ?? CodexAppServerClient.spawn();
    this.sandbox = options.sandbox ?? "workspace-write";
  }

  async run(request: BackendRunRequest): Promise<BackendRunResult> {
    const logPath = request.logPath ?? request.workspacePath;
    await mkdir(request.workspacePath, { recursive: true });
    await mkdir(logPath, { recursive: true });
    await writeFile(join(logPath, "request.md"), request.prompt, "utf8");

    await this.client.initialize();
    const threadId = request.previousThreadId ?? (await this.startThread(request));
    const activeTurnId = request.context.task.activeTurnId;
    const turnId =
      activeTurnId === undefined
        ? await this.startTurn(threadId, request)
        : await this.steerTurn(threadId, activeTurnId, request.prompt);
    await request.onTurnStarted?.({ threadId, turnId });

    const result = await this.waitForTurn({
      threadId,
      turnId,
      request,
      signal: request.signal
    });
    await writeFile(join(logPath, "final-message.md"), result.finalMessage ?? "", "utf8");
    return result;
  }

  async steer(request: BackendSteerRequest): Promise<void> {
    await this.client.initialize();
    await this.steerTurn(request.threadId, request.turnId, request.prompt);
  }

  private async startThread(request: BackendRunRequest): Promise<string> {
    const result = await this.client.request("thread/start", {
      cwd: request.workspacePath,
      approvalPolicy: this.approvalPolicy,
      sandbox: this.sandbox,
      serviceName: "handofflow"
    });
    return stringPath(result, ["thread", "id"], "thread/start result.thread.id");
  }

  private async startTurn(threadId: string, request: BackendRunRequest): Promise<string> {
    const result = await this.client.request("turn/start", {
      threadId,
      input: [{ type: "text", text: request.prompt }]
    });
    return stringPath(result, ["turn", "id"], "turn/start result.turn.id");
  }

  private async steerTurn(threadId: string, expectedTurnId: string, prompt: string): Promise<string> {
    const result = await this.client.request("turn/steer", {
      threadId,
      expectedTurnId,
      input: [{ type: "text", text: prompt }]
    });
    return stringPath(result, ["turnId"], "turn/steer result.turnId");
  }

  private waitForTurn(input: {
    request: BackendRunRequest;
    signal?: AbortSignal;
    threadId: string;
    turnId: string;
  }): Promise<BackendRunResult> {
    return new Promise((resolve, reject) => {
      let finalMessage = "";
      const cleanup = (): void => {
        unsubscribeNotifications();
        unsubscribeServerRequests();
        input.signal?.removeEventListener("abort", onAbort);
      };
      const finish = (result: BackendRunResult): void => {
        cleanup();
        resolve(result);
      };
      const onAbort = (): void => {
        cleanup();
        reject(new Error("Backend turn aborted."));
      };
      const unsubscribeNotifications = this.client.onNotification((message) => {
        if (message.method === "item/completed" && belongsToTurn(message.params, input)) {
          const item = recordPath(message.params, ["item"]);
          if (item !== undefined && item.type === "agentMessage" && typeof item.text === "string") {
            finalMessage = item.text;
          }
        }
        if (message.method === "turn/completed" && belongsToCompletedTurn(message.params, input)) {
          finish({
            status: "completed",
            threadId: input.threadId,
            turnId: input.turnId,
            finalMessage
          });
        }
      });
      const unsubscribeServerRequests = this.client.onServerRequest((message) => {
        if (isApprovalRequest(message.method) && belongsToTurn(message.params, input)) {
          const approvalMessage = approvalSummary(message);
          if (input.request.onApprovalRequested === undefined) {
            this.client.respond(message.id, { decision: "cancel" });
            finish({
              status: "blocked",
              threadId: input.threadId,
              turnId: input.turnId,
              finalMessage: approvalMessage
            });
            return;
          }
          void input.request
            .onApprovalRequested({
              threadId: input.threadId,
              turnId: input.turnId,
              requestId: String(message.id),
              kind: approvalKind(message.method),
              message: approvalMessage
            })
            .then((decision) => {
              this.client.respond(message.id, { decision });
            })
            .catch(() => {
              this.client.respond(message.id, { decision: "cancel" });
            });
        }
      });
      input.signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

function isApprovalRequest(method: string): boolean {
  return (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval" ||
    method === "item/permissions/requestApproval" ||
    method === "item/tool/requestUserInput"
  );
}

function approvalSummary(message: JsonRpcMessage): string {
  const params = isRecord(message.params) ? message.params : {};
  if (message.method === "item/commandExecution/requestApproval") {
    return [
      "Codex needs approval before continuing.",
      typeof params.command === "string" ? `Command: ${params.command}` : undefined,
      typeof params.cwd === "string" ? `Working directory: ${params.cwd}` : undefined,
      typeof params.reason === "string" ? `Reason: ${params.reason}` : undefined
    ]
      .filter((line) => line !== undefined)
      .join("\n");
  }
  if (message.method === "item/fileChange/requestApproval") {
    return [
      "Codex needs approval for a file change before continuing.",
      typeof params.grantRoot === "string" ? `Requested root: ${params.grantRoot}` : undefined,
      typeof params.reason === "string" ? `Reason: ${params.reason}` : undefined
    ]
      .filter((line) => line !== undefined)
      .join("\n");
  }
  return "Codex needs user input or permission before continuing.";
}

function approvalKind(method: string): PendingApprovalKind {
  if (method === "item/commandExecution/requestApproval") {
    return "command";
  }
  if (method === "item/fileChange/requestApproval") {
    return "file_change";
  }
  if (method === "item/permissions/requestApproval") {
    return "permissions";
  }
  return "user_input";
}

function belongsToTurn(params: unknown, input: { threadId: string; turnId: string }): boolean {
  if (!isRecord(params)) {
    return false;
  }
  return params.threadId === input.threadId && params.turnId === input.turnId;
}

function belongsToCompletedTurn(params: unknown, input: { threadId: string; turnId: string }): boolean {
  if (!isRecord(params)) {
    return false;
  }
  const turn = recordPath(params, ["turn"]);
  return params.threadId === input.threadId && turn?.id === input.turnId;
}

function stringPath(value: unknown, path: string[], label: string): string {
  let current = value;
  for (const item of path) {
    if (!isRecord(current)) {
      throw new Error(`Missing ${label}`);
    }
    current = current[item];
  }
  if (typeof current !== "string") {
    throw new Error(`Missing ${label}`);
  }
  return current;
}

function recordPath(value: unknown, path: string[]): Record<string, unknown> | undefined {
  let current = value;
  for (const item of path) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[item];
  }
  return isRecord(current) ? current : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
