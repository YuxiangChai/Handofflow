import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BackendRunRequest, BackendRunResult, BackendRunner } from "../types.js";

type CodexThread = {
  id?: string | null;
  run(prompt: string, options?: { signal?: AbortSignal }): Promise<unknown>;
};

type CodexThreadOptions = {
  workingDirectory?: string;
  skipGitRepoCheck?: boolean;
  sandboxMode?: "read-only" | "workspace-write" | "danger-full-access";
};

type CodexClient = {
  startThread(options?: CodexThreadOptions): CodexThread;
  resumeThread(threadId: string, options?: CodexThreadOptions): CodexThread;
};

type CodexSdkRunnerOptions = {
  codex?: CodexClient;
};

export class CodexSdkRunner implements BackendRunner {
  private readonly codexPromise: Promise<CodexClient>;

  constructor(options: CodexSdkRunnerOptions = {}) {
    this.codexPromise = options.codex === undefined ? loadCodexClient() : Promise.resolve(options.codex);
  }

  async run(request: BackendRunRequest): Promise<BackendRunResult> {
    const logPath = request.logPath ?? request.workspacePath;
    await mkdir(request.workspacePath, { recursive: true });
    await mkdir(logPath, { recursive: true });
    await writeFile(join(logPath, "request.md"), request.prompt, "utf8");

    const codex = await this.codexPromise;
    const threadOptions: CodexThreadOptions = {
      workingDirectory: request.workspacePath,
      skipGitRepoCheck: true,
      sandboxMode: "workspace-write"
    };
    const thread = request.previousThreadId === undefined
      ? codex.startThread(threadOptions)
      : codex.resumeThread(request.previousThreadId, threadOptions);
    const result = await thread.run(request.prompt, { signal: request.signal });
    const finalMessage = resultToText(result);
    const threadId = extractThreadId(result) ?? thread.id ?? undefined;

    await writeFile(join(logPath, "final-message.md"), finalMessage, "utf8");
    await writeFile(join(logPath, "raw-result.json"), JSON.stringify(result, null, 2), "utf8");

    return {
      status: "completed",
      threadId,
      finalMessage,
      rawEvents: [result]
    };
  }
}

async function loadCodexClient(): Promise<CodexClient> {
  const module = (await import("@openai/codex-sdk")) as {
    Codex: new () => CodexClient;
  };
  return new module.Codex();
}

function resultToText(result: unknown): string {
  if (typeof result === "string") {
    return result;
  }
  if (isRecord(result)) {
    if (typeof result.final_response === "string") {
      return result.final_response;
    }
    if (typeof result.finalResponse === "string") {
      return result.finalResponse;
    }
  }
  return JSON.stringify(result, null, 2);
}

function extractThreadId(result: unknown): string | undefined {
  if (!isRecord(result)) {
    return undefined;
  }
  if (typeof result.thread_id === "string") {
    return result.thread_id;
  }
  if (typeof result.threadId === "string") {
    return result.threadId;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
