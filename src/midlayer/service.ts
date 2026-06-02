import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type {
  BackendRunRequest,
  BackendEvent,
  BackendRunner,
  BackendTaskContext,
  FrontendController,
  FrontendContext,
  FrontendDecision,
  Task
} from "../types.js";
import { syncFrontendWorkspace } from "./frontend-workspace.js";
import { JsonTaskStore } from "./task-store.js";

type SendMessage = (conversationId: string, message: string) => Promise<void>;

type HandofflowServiceOptions = {
  taskStore: JsonTaskStore;
  frontend: FrontendController;
  backendRunner: BackendRunner;
  workspaceRoot: string;
  dataDir?: string;
  sendMessage: SendMessage;
};

type UserMessageInput = {
  conversationId: string;
  userId: string;
  message: string;
};

export class HandofflowService {
  private readonly taskStore: JsonTaskStore;
  private readonly frontend: FrontendController;
  private readonly backendRunner: BackendRunner;
  private readonly workspaceRoot: string;
  private readonly dataDir: string;
  private readonly sendMessage: SendMessage;
  private pendingRuns = new Set<Promise<void>>();
  private activeRunControllers = new Map<string, { runId: string; controller: AbortController }>();

  constructor(options: HandofflowServiceOptions) {
    this.taskStore = options.taskStore;
    this.frontend = options.frontend;
    this.backendRunner = options.backendRunner;
    this.workspaceRoot = options.workspaceRoot;
    this.dataDir = options.dataDir ?? join(options.workspaceRoot, ".handofflow");
    this.sendMessage = options.sendMessage;
  }

  async handleUserMessage(input: UserMessageInput): Promise<string> {
    const decision = await this.frontend.decide(await this.buildFrontendContext(input));
    return this.applyDecision(input, decision);
  }

  async waitForIdle(): Promise<void> {
    while (this.pendingRuns.size > 0) {
      await Promise.all([...this.pendingRuns]);
    }
  }

  private async applyDecision(input: UserMessageInput, decision: FrontendDecision): Promise<string> {
    switch (decision.action) {
      case "reply":
      case "ask_clarification":
        return decision.message;
      case "add_task": {
        const task = await this.taskStore.createTask({
          conversationId: input.conversationId,
          userId: input.userId,
          title: decision.task.title,
          description: decision.task.description,
          backend: decision.task.backend ?? "codex",
          workingDirectory: this.resolveWorkingDirectory(decision.task.workingDirectory)
        });
        await this.startBackendRun(task);
        return decision.message;
      }
      case "update_task":
        await this.taskStore.addTaskUpdate(decision.taskId, decision.update);
        await this.abortActiveBackendRun(decision.taskId);
        await this.startBackendRun(await this.taskStore.getTask(decision.taskId), { interruptedPreviousRun: true });
        return decision.message;
    }
  }

  private async startBackendRun(task: Task, options: { interruptedPreviousRun?: boolean } = {}): Promise<void> {
    const runId = `run-${task.id}-${Date.now()}`;
    const controller = new AbortController();
    const runningTask = await this.taskStore.updateTask(task.id, { status: "running", activeRunId: runId });
    this.activeRunControllers.set(task.id, { runId, controller });
    const context = await this.buildBackendTaskContext(runningTask);
    const previousResult = await this.taskStore.latestBackendResult(runningTask.id);
    const request: BackendRunRequest = {
      taskId: runningTask.id,
      workspacePath:
        runningTask.workingDirectory ??
        join(this.workspaceRoot, ".handofflow", "tasks", runningTask.id, "backend", "workspace"),
      logPath: join(this.workspaceRoot, ".handofflow", "tasks", runningTask.id, "backend", "logs"),
      prompt: buildBackendPrompt(context, options),
      context,
      previousThreadId: runningTask.backendThreadId ?? previousResult?.threadId,
      signal: controller.signal
    };
    const run = this.runBackendTask(runningTask, runId, request, controller.signal).finally(() => {
      this.pendingRuns.delete(run);
      const active = this.activeRunControllers.get(runningTask.id);
      if (active?.runId === runId) {
        this.activeRunControllers.delete(runningTask.id);
      }
    });
    this.pendingRuns.add(run);
  }

  private async runBackendTask(
    task: Task,
    runId: string,
    request: BackendRunRequest,
    signal: AbortSignal
  ): Promise<void> {
    try {
      if (request.context.task.workingDirectory !== undefined) {
        await this.validateWorkingDirectory(request.workspacePath);
      }
      const result = await this.backendRunner.run({
        ...request
      });
      if (await this.shouldIgnoreBackendRun(task.id, runId, signal)) {
        return;
      }
      await this.taskStore.markUpdatesApplied(task.id, runId);
      await this.taskStore.addBackendResult({
        taskId: task.id,
        runId,
        status: result.status,
        message: result.finalMessage ?? `Backend run ${result.status}.`,
        threadId: result.threadId
      });
      await this.taskStore.updateTask(task.id, {
        status: result.status,
        backendThreadId: result.threadId,
        activeRunId: runId
      });
      const event: BackendEvent = {
        type: result.status === "completed" ? "backend.run_completed" : "backend.run_failed",
        taskId: task.id,
        runId,
        threadId: result.threadId,
        message: result.finalMessage ?? `Backend run ${result.status}.`
      };
      const reply = await this.frontend.replyToBackendEvent(event);
      await this.sendMessage(task.conversationId, reply);
    } catch (error) {
      if (await this.shouldIgnoreBackendRun(task.id, runId, signal)) {
        return;
      }
      await this.taskStore.updateTaskStatus(task.id, "failed");
      const event: BackendEvent = {
        type: "backend.run_failed",
        taskId: task.id,
        runId,
        message: error instanceof Error ? error.message : String(error)
      };
      const reply = await this.frontend.replyToBackendEvent(event);
      await this.sendMessage(task.conversationId, reply);
    }
  }

  private async abortActiveBackendRun(taskId: string): Promise<void> {
    this.activeRunControllers.get(taskId)?.controller.abort();
  }

  private async shouldIgnoreBackendRun(taskId: string, runId: string, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) {
      return true;
    }
    const current = await this.taskStore.getTask(taskId);
    return current.activeRunId !== runId;
  }

  private async buildFrontendContext(input: UserMessageInput): Promise<FrontendContext> {
    const workspace = await syncFrontendWorkspace(this.taskStore, this.dataDir, input.conversationId);
    return {
      conversationId: input.conversationId,
      userId: input.userId,
      currentMessage: input.message,
      workspacePath: workspace.workspacePath,
      taskIndexPath: workspace.taskIndexPath
    };
  }

  private async buildBackendTaskContext(task: Task): Promise<BackendTaskContext> {
    return {
      task,
      originalInstruction: task.description,
      updates: await this.taskStore.listUpdates(task.id),
      previousResult: (await this.taskStore.latestBackendResult(task.id))?.message
    };
  }

  private resolveWorkingDirectory(workingDirectory: string | undefined): string | undefined {
    return workingDirectory === undefined ? undefined : resolve(this.workspaceRoot, workingDirectory);
  }

  private async validateWorkingDirectory(workingDirectory: string): Promise<void> {
    const info = await stat(workingDirectory).catch((error: unknown) => {
      if (isMissingFile(error)) {
        throw new Error(`Working directory does not exist: ${workingDirectory}`);
      }
      throw error;
    });
    if (!info.isDirectory()) {
      throw new Error(`Working directory is not a directory: ${workingDirectory}`);
    }
  }
}

function buildBackendPrompt(
  context: BackendTaskContext,
  options: { interruptedPreviousRun?: boolean } = {}
): string {
  return [
    "You are the backend execution agent for Handofflow.",
    "",
    options.interruptedPreviousRun
      ? "The previous backend turn was interrupted because the user added a new requirement. Preserve useful completed work in the workspace and continue the same task with the update below."
      : undefined,
    options.interruptedPreviousRun ? "" : undefined,
    `Task id: ${context.task.id}`,
    `Task title: ${context.task.title}`,
    `Execution workspace: ${context.task.workingDirectory ?? "Handofflow generated task workspace"}`,
    "Original task instruction:",
    context.originalInstruction,
    "",
    context.previousResult === undefined ? "Previous backend result: none" : `Previous backend result:\n${context.previousResult}`,
    "",
    "New task updates:",
    context.updates.length === 0
      ? "none"
      : context.updates
          .filter((update) => update.appliedRunId === undefined)
          .map((update) => `- ${update.update}`)
          .join("\n"),
    "",
    "Work in the provided workspace. Do not talk directly to the user.",
    "When finished, summarize what changed for Handofflow."
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
