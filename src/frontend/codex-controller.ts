import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { CodexAppServerClient, type AppServerClientLike, type JsonRpcMessage } from "../backends/codex-app-server-client.js";
import type { BackendEvent, FrontendController, FrontendContext, FrontendDecision } from "../types.js";
import { parseFrontendDecision } from "./decision.js";

type CodexControllerOptions = {
  client?: AppServerClientLike;
  sessionPath?: string;
  threadId?: string;
  workingDirectory?: string;
};

export class CodexFrontendController implements FrontendController {
  private readonly client: AppServerClientLike;
  private readonly sessionPath?: string;
  private readonly threadId?: string;
  private readonly workingDirectory: string;
  private activeThreadId?: string;

  constructor(options: CodexControllerOptions = {}) {
    this.client = options.client ?? CodexAppServerClient.spawn();
    this.threadId = options.threadId;
    this.sessionPath = options.sessionPath;
    this.workingDirectory = options.workingDirectory ?? process.cwd();
  }

  async decide(input: FrontendContext): Promise<FrontendDecision> {
    return parseFrontendDecision(await this.runFrontendTurn(buildRoutingPrompt(input)));
  }

  async replyToBackendEvent(event: BackendEvent): Promise<string> {
    const text = (await this.runFrontendTurn(buildBackendEventPrompt(event))).trim();
    const decision = parseFrontendDecision(text);
    return decision.action === "reply" || decision.action === "ask_clarification" ? decision.message : text;
  }

  private async runFrontendTurn(prompt: string): Promise<string> {
    await this.client.initialize();
    const threadId = await this.getThreadId();
    try {
      return await this.startAndWaitForTurn(threadId, prompt);
    } catch (error) {
      if (!isThreadNotFoundError(error)) {
        throw error;
      }
      const freshThreadId = await this.startThread();
      this.activeThreadId = freshThreadId;
      await this.persistThreadId(freshThreadId);
      return this.startAndWaitForTurn(freshThreadId, prompt);
    }
  }

  private async startAndWaitForTurn(threadId: string, prompt: string): Promise<string> {
    const result = await this.client.request("turn/start", {
      threadId,
      input: [{ type: "text", text: prompt }]
    });
    const turnId = stringPath(result, ["turn", "id"], "turn/start result.turn.id");
    return this.waitForTurn({ threadId, turnId });
  }

  private async getThreadId(): Promise<string> {
    if (this.activeThreadId !== undefined) {
      return this.activeThreadId;
    }
    const threadId = this.threadId ?? (await this.readPersistedThreadId());
    this.activeThreadId = threadId ?? (await this.startThread());
    await this.persistThreadId(this.activeThreadId);
    return this.activeThreadId;
  }

  private async startThread(): Promise<string> {
    const result = await this.client.request("thread/start", {
      cwd: this.workingDirectory,
      approvalPolicy: "never",
      sandbox: "read-only",
      serviceName: "handofflow-frontend"
    });
    return stringPath(result, ["thread", "id"], "thread/start result.thread.id");
  }

  private waitForTurn(input: { threadId: string; turnId: string }): Promise<string> {
    return new Promise((resolve) => {
      let finalMessage = "";
      const cleanup = (): void => {
        unsubscribeNotifications();
      };
      const unsubscribeNotifications = this.client.onNotification((message) => {
        if (message.method === "item/completed" && belongsToTurn(message.params, input)) {
          const item = recordPath(message.params, ["item"]);
          if (item !== undefined && item.type === "agentMessage" && typeof item.text === "string") {
            finalMessage = item.text;
          }
        }
        if (message.method === "turn/completed" && belongsToCompletedTurn(message.params, input)) {
          cleanup();
          resolve(finalMessage);
        }
      });
    });
  }

  private async readPersistedThreadId(): Promise<string | undefined> {
    if (this.sessionPath === undefined) {
      return undefined;
    }
    try {
      const session = JSON.parse(await readFile(this.sessionPath, "utf8")) as { threadId?: unknown };
      return typeof session.threadId === "string" ? session.threadId : undefined;
    } catch (error) {
      if (isMissingFile(error)) {
        return undefined;
      }
      throw error;
    }
  }

  private async persistThreadId(threadId: string): Promise<void> {
    if (this.sessionPath === undefined) {
      return;
    }
    await mkdir(dirname(this.sessionPath), { recursive: true });
    await writeFile(this.sessionPath, `${JSON.stringify({ threadId }, null, 2)}\n`, "utf8");
  }
}

function buildRoutingPrompt(input: FrontendContext): string {
  return [
    "You are the user's fast personal assistant for Handofflow.",
    "Response speed is the top priority.",
    "Do not think too much.",
    "Make a quick routing decision and answer immediately.",
    "For ordinary chat or Q&A, behave like a normal ChatGPT-style assistant and reply directly.",
    "Ordinary chat or Q&A should use reply.",
    "Complex tasks that need execution, files, tools, long-running work, or backend agents should use add_task or update_task.",
    "Do not execute complex user tasks directly; backend work is handled by separate Codex task sessions.",
    "If you need clarification, permission, credentials, account access, or any other input from the user, use ask_clarification.",
    "Do not invent permissions or pretend you can grant access yourself.",
    "If a backend event says the backend needs user input, ask the user plainly for that missing input.",
    "Return one JSON object only. Do not wrap it in Markdown.",
    "Allowed actions: reply, add_task, update_task, ask_clarification.",
    "For add_task, use exactly: {\"action\":\"add_task\",\"message\":\"...\",\"task\":{\"title\":\"...\",\"description\":\"...\",\"backend\":\"codex\",\"workingDirectory\":\"optional existing folder path\"}}.",
    "Only include workingDirectory when the user clearly identifies an existing folder. If the folder is ambiguous, ask clarification.",
    "For reply, use exactly: {\"action\":\"reply\",\"message\":\"...\"}.",
    "For update_task, use exactly: {\"action\":\"update_task\",\"message\":\"...\",\"taskId\":\"task-0001\",\"update\":\"...\"}.",
    "For ask_clarification, use exactly: {\"action\":\"ask_clarification\",\"message\":\"...\",\"candidateTaskIds\":[\"task-0001\"]}.",
    "",
    `Conversation: ${input.conversationId}`,
    `User: ${input.userId}`,
    `Current user message: ${input.currentMessage}`,
    "Do not assume there are no tasks just because they are not listed in this prompt.",
    "If task status or details matter, inspect this workspace file:",
    `- ${input.taskIndexPath}`
  ].join("\n");
}

function buildBackendEventPrompt(event: BackendEvent): string {
  return [
    "A Handofflow backend event arrived.",
    "Write a concise user-facing assistant message. Do not expose raw implementation details unless useful.",
    "If the backend event includes a command, path, permission request, or clarification request, include the exact command/path/request so the user can decide.",
    "Do not replace exact approval details with a vague summary.",
    "",
    JSON.stringify(event, null, 2)
  ].join("\n");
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

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isThreadNotFoundError(error: unknown): boolean {
  return error instanceof Error && error.message.includes("thread not found");
}
