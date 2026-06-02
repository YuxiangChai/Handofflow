import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CodexSdkRunner } from "../src/backends/codex-sdk-runner.js";
import { CodexFrontendController } from "../src/frontend/codex-controller.js";

describe("Codex adapters", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "handofflow-codex-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("starts frontend controller threads in an explicit trusted workspace mode", async () => {
    const threadOptions: unknown[] = [];
    const prompts: string[] = [];
    const controller = new CodexFrontendController({
      workingDirectory: dir,
      codex: {
        startThread: (options) => {
          threadOptions.push(options);
          return {
            run: async (prompt) => {
              prompts.push(prompt);
              return JSON.stringify({
                action: "reply",
                message: "I am doing well."
              });
            }
          };
        }
      }
    });

    const decision = await controller.decide({
      conversationId: "conv-1",
      userId: "user-1",
      currentMessage: "how are you today",
      workspacePath: dir,
      taskIndexPath: join(dir, "task-index.json"),
    });

    expect(decision).toEqual({ action: "reply", message: "I am doing well." });
    expect(threadOptions[0]).toEqual({
      workingDirectory: dir,
      skipGitRepoCheck: true,
      sandboxMode: "read-only"
    });
    expect(prompts[0]).toContain("You are the user's fast personal assistant for Handofflow.");
    expect(prompts[0]).toContain("Response speed is the top priority.");
    expect(prompts[0]).toContain("Do not think too much.");
    expect(prompts[0]).toContain("Ordinary chat or Q&A should use reply.");
    expect(prompts[0]).toContain("Complex tasks that need execution, files, tools, long-running work, or backend agents should use add_task or update_task.");
  });

  it("persists and resumes the frontend Codex session id", async () => {
    const sessionPath = join(dir, "frontend", "session.json");
    const startedOptions: unknown[] = [];
    const resumed: string[] = [];
    const codex = {
      startThread: (options: unknown) => {
        startedOptions.push(options);
        return {
          id: "frontend-thread-1",
          run: async () =>
            JSON.stringify({
              action: "reply",
              message: "Started."
            })
        };
      },
      resumeThread: (threadId: string) => {
        resumed.push(threadId);
        return {
          id: threadId,
          run: async () =>
            JSON.stringify({
              action: "reply",
              message: "Resumed."
            })
        };
      }
    };
    const first = new CodexFrontendController({
      workingDirectory: dir,
      sessionPath,
      codex
    });

    await first.decide({
      conversationId: "conv-1",
      userId: "user-1",
      currentMessage: "hello",
      workspacePath: dir,
      taskIndexPath: join(dir, "task-index.json")
    });

    expect(JSON.parse(await readFile(sessionPath, "utf8"))).toEqual({
      threadId: "frontend-thread-1"
    });

    const second = new CodexFrontendController({
      workingDirectory: dir,
      sessionPath,
      codex
    });
    const decision = await second.decide({
      conversationId: "conv-1",
      userId: "user-1",
      currentMessage: "hello again",
      workspacePath: dir,
      taskIndexPath: join(dir, "task-index.json")
    });

    expect(startedOptions).toHaveLength(1);
    expect(resumed).toEqual(["frontend-thread-1"]);
    expect(decision).toEqual({ action: "reply", message: "Resumed." });
  });

  it("discovers and resumes the latest existing frontend Codex session when session.json is missing", async () => {
    const sessionPath = join(dir, ".handofflow", "frontend", "session.json");
    const sessionsRoot = join(dir, "codex-home", "sessions");
    const olderPath = join(sessionsRoot, "2026", "06", "01");
    const newerPath = join(sessionsRoot, "2026", "06", "02");
    await mkdir(olderPath, { recursive: true });
    await mkdir(newerPath, { recursive: true });
    await writeFile(
      join(olderPath, "rollout-old.jsonl"),
      `${JSON.stringify({
        type: "session_meta",
        payload: {
          id: "frontend-thread-old",
          timestamp: "2026-06-01T00:00:00.000Z",
          cwd: dir,
          originator: "codex_sdk_ts"
        }
      })}\n`,
      "utf8"
    );
    await writeFile(
      join(newerPath, "rollout-new.jsonl"),
      `${JSON.stringify({
        type: "session_meta",
        payload: {
          id: "frontend-thread-new",
          timestamp: "2026-06-02T00:00:00.000Z",
          cwd: dir,
          originator: "codex_sdk_ts"
        }
      })}\n`,
      "utf8"
    );
    await writeFile(
      join(newerPath, "rollout-other-cwd.jsonl"),
      `${JSON.stringify({
        type: "session_meta",
        payload: {
          id: "backend-thread",
          timestamp: "2026-06-03T00:00:00.000Z",
          cwd: join(dir, "backend"),
          originator: "codex_sdk_ts"
        }
      })}\n`,
      "utf8"
    );
    const startedOptions: unknown[] = [];
    const resumed: string[] = [];
    const controller = new CodexFrontendController({
      workingDirectory: dir,
      sessionPath,
      sessionsRoot,
      codex: {
        startThread: (options) => {
          startedOptions.push(options);
          return {
            id: "unexpected-new-thread",
            run: async () =>
              JSON.stringify({
                action: "reply",
                message: "Started."
              })
          };
        },
        resumeThread: (threadId) => {
          resumed.push(threadId);
          return {
            id: threadId,
            run: async () =>
              JSON.stringify({
                action: "reply",
                message: "Resumed discovered session."
              })
          };
        }
      }
    });

    const decision = await controller.decide({
      conversationId: "conv-1",
      userId: "user-1",
      currentMessage: "hello again",
      workspacePath: dir,
      taskIndexPath: join(dir, "task-index.json")
    });

    expect(startedOptions).toEqual([]);
    expect(resumed).toEqual(["frontend-thread-new"]);
    expect(decision).toEqual({ action: "reply", message: "Resumed discovered session." });
    expect(JSON.parse(await readFile(sessionPath, "utf8"))).toEqual({
      threadId: "frontend-thread-new"
    });
  });

  it("runs backend Codex threads with workspace-write and skipGitRepoCheck", async () => {
    const threadOptions: unknown[] = [];
    const logPath = join(dir, "logs");
    const runner = new CodexSdkRunner({
      codex: {
        startThread: (options) => {
          threadOptions.push(options);
          return {
            run: async () => ({
              finalResponse: "done",
              threadId: "thread-1"
            })
          };
        },
        resumeThread: () => {
          throw new Error("not used");
        }
      }
    });

    const result = await runner.run({
      taskId: "task-0001",
      workspacePath: dir,
      logPath,
      prompt: "Create a page.",
      context: {
        task: {
          id: "task-0001",
          conversationId: "conv-1",
          userId: "user-1",
          title: "Create page",
          description: "Create a page.",
          status: "running",
          backend: "codex",
          createdAt: "2026-06-02T00:00:00.000Z",
          updatedAt: "2026-06-02T00:00:00.000Z"
        },
        originalInstruction: "Create a page.",
        updates: []
      }
    });

    expect(result.status).toBe("completed");
    expect(threadOptions[0]).toEqual({
      workingDirectory: dir,
      skipGitRepoCheck: true,
      sandboxMode: "workspace-write"
    });
    expect(JSON.parse(await readFile(join(logPath, "raw-result.json"), "utf8"))).toEqual({
      finalResponse: "done",
      threadId: "thread-1"
    });
  });

  it("uses the Codex thread id as the backend session id and passes abort signals to turns", async () => {
    let receivedSignal: AbortSignal | undefined;
    const controller = new AbortController();
    const runner = new CodexSdkRunner({
      codex: {
        startThread: () => ({
          id: "thread-from-instance",
          run: async (_prompt, options) => {
            receivedSignal = options?.signal;
            return {
              finalResponse: "done"
            };
          }
        }),
        resumeThread: () => {
          throw new Error("not used");
        }
      }
    });

    const result = await runner.run({
      taskId: "task-0001",
      workspacePath: dir,
      prompt: "Create a page.",
      signal: controller.signal,
      context: {
        task: {
          id: "task-0001",
          conversationId: "conv-1",
          userId: "user-1",
          title: "Create page",
          description: "Create a page.",
          status: "running",
          backend: "codex",
          createdAt: "2026-06-02T00:00:00.000Z",
          updatedAt: "2026-06-02T00:00:00.000Z"
        },
        originalInstruction: "Create a page.",
        updates: []
      }
    });

    expect(result.threadId).toBe("thread-from-instance");
    expect(receivedSignal).toBe(controller.signal);
  });
});
