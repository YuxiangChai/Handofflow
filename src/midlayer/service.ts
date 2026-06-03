import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type {
  BackendApprovalDecision,
  BackendRunRequest,
  BackendRunResult,
  BackendEvent,
  BackendRunner,
  BackendTaskContext,
  FrontendController,
  FrontendContext,
  FrontendDecision,
  PendingApproval,
  Task
} from "../types.js";
import { syncFrontendWorkspace } from "./frontend-workspace.js";
import type { TaskStore } from "./task-store.js";

type SendMessage = (conversationId: string, message: string) => Promise<void>;

type HandofflowServiceOptions = {
  taskStore: TaskStore;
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
  private readonly taskStore: TaskStore;
  private readonly frontend: FrontendController;
  private readonly backendRunner: BackendRunner;
  private readonly workspaceRoot: string;
  private readonly dataDir: string;
  private readonly sendMessage: SendMessage;
  private pendingRuns = new Set<Promise<void>>();
  private activeRunControllers = new Map<string, { runId: string; controller: AbortController }>();
  private approvalResolvers = new Map<string, (decision: BackendApprovalDecision) => void>();

  constructor(options: HandofflowServiceOptions) {
    this.taskStore = options.taskStore;
    this.frontend = options.frontend;
    this.backendRunner = options.backendRunner;
    this.workspaceRoot = options.workspaceRoot;
    this.dataDir = options.dataDir ?? join(options.workspaceRoot, ".handofflow");
    this.sendMessage = options.sendMessage;
  }

  async handleUserMessage(input: UserMessageInput): Promise<string> {
    const approvalReply = await this.tryResolvePendingApproval(input);
    if (approvalReply !== undefined) {
      return approvalReply;
    }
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
        await this.continueBackendTask(decision.taskId, decision.update);
        return decision.message;
    }
  }

  private async continueBackendTask(taskId: string, update: string): Promise<void> {
    const task = await this.taskStore.getTask(taskId);
    if (task.backendThreadId !== undefined && task.activeTurnId !== undefined && this.backendRunner.steer !== undefined) {
      await this.backendRunner.steer({
        taskId,
        threadId: task.backendThreadId,
        turnId: task.activeTurnId,
        prompt: buildBackendSteerPrompt(task, update)
      });
      return;
    }
    await this.abortActiveBackendRun(taskId);
    await this.startBackendRun(task, { interruptedPreviousRun: true });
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
      signal: controller.signal,
      onTurnStarted: async ({ threadId, turnId }) => {
        await this.taskStore.updateTask(runningTask.id, {
          status: "running",
          backendThreadId: threadId,
          activeRunId: runId,
          activeTurnId: turnId
        });
      },
      onApprovalRequested: async ({ threadId, turnId, requestId, kind, message }) => {
        const approval = await this.taskStore.addPendingApproval({
          taskId: runningTask.id,
          runId,
          threadId,
          turnId,
          requestId,
          kind,
          message
        });
        const event: BackendEvent = {
          type: "backend.approval_requested",
          taskId: runningTask.id,
          runId,
          threadId,
          turnId,
          approvalId: approval.id,
          message: formatApprovalRequestMessage(approval)
        };
        const reply = await this.frontend.replyToBackendEvent(event);
        await this.sendMessage(runningTask.conversationId, reply);
        return new Promise<BackendApprovalDecision>((resolve) => {
          this.approvalResolvers.set(approval.id, resolve);
        });
      }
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
      const eventMessage = await this.buildBackendEventMessage(task.id, result);
      await this.taskStore.updateTask(task.id, {
        status: result.status,
        backendThreadId: result.threadId,
        activeRunId: runId,
        activeTurnId: null
      });
      const event: BackendEvent = {
        type: backendEventType(result.status),
        taskId: task.id,
        runId,
        threadId: result.threadId,
        message: eventMessage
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

  private async tryResolvePendingApproval(input: UserMessageInput): Promise<string | undefined> {
    const decision = parseApprovalDecision(input.message);
    if (decision === undefined) {
      return undefined;
    }
    const approvals = await this.listPendingApprovalsForConversation(input.conversationId);
    if (approvals.length === 0) {
      return undefined;
    }
    if (approvals.length > 1) {
      return "I found multiple pending approvals. Please mention the task id or approval id so I know which one to resolve.";
    }
    const approval = approvals[0]!;
    const resolver = this.approvalResolvers.get(approval.id);
    if (resolver === undefined) {
      return "That approval is stored, but it is not attached to a live backend run anymore. Please restart or update the task.";
    }
    this.approvalResolvers.delete(approval.id);
    await this.taskStore.resolvePendingApproval(approval.id);
    resolver(decision);
    return decision === "accept" ? `Approved ${approval.id}. Codex can continue.` : `Declined ${approval.id}. Codex will continue without that approval.`;
  }

  private async listPendingApprovalsForConversation(conversationId: string): Promise<PendingApproval[]> {
    const tasks = await this.taskStore.listTasks(conversationId);
    const approvals = await Promise.all(tasks.map((task) => this.taskStore.listPendingApprovals(task.id)));
    return approvals.flat();
  }

  private async buildBackendTaskContext(task: Task): Promise<BackendTaskContext> {
    return {
      task,
      originalInstruction: task.description,
      updates: await this.taskStore.listUpdates(task.id),
      previousResult: (await this.taskStore.latestBackendResult(task.id))?.message
    };
  }

  private async buildBackendEventMessage(taskId: string, result: BackendRunResult): Promise<string> {
    const baseMessage = result.finalMessage ?? `Backend run ${result.status}.`;
    if (result.status !== "blocked") {
      return baseMessage;
    }
    const approvals = await this.taskStore.listPendingApprovals(taskId);
    if (approvals.length === 0) {
      return baseMessage;
    }
    return [
      baseMessage,
      "",
      "Pending approval details:",
      approvals.map((approval) => `- ${approval.kind} approval:\n${indentLines(approval.message)}`).join("\n")
    ].join("\n");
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

function parseApprovalDecision(message: string): BackendApprovalDecision | undefined {
  const normalized = message.trim().toLowerCase();
  if (["yes", "y", "approve", "approved", "allow", "ok", "okay"].includes(normalized)) {
    return "accept";
  }
  if (["no", "n", "decline", "deny", "denied", "reject", "cancel"].includes(normalized)) {
    return "decline";
  }
  return undefined;
}

function formatApprovalRequestMessage(approval: PendingApproval): string {
  return [
    `Codex is waiting for ${approval.kind} approval (${approval.id}).`,
    approval.message,
    "",
    "Reply yes to approve or no to decline."
  ].join("\n");
}

function indentLines(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => `  ${line}`)
    .join("\n");
}

function backendEventType(status: BackendRunResult["status"]): BackendEvent["type"] {
  if (status === "completed") {
    return "backend.run_completed";
  }
  if (status === "blocked") {
    return "backend.run_blocked";
  }
  return "backend.run_failed";
}

function buildBackendSteerPrompt(task: Task, update: string): string {
  return [
    `User added this update to task ${task.id}.`,
    "",
    update,
    "",
    "Incorporate it into the active backend turn. If the update conflicts with previous work, preserve useful completed work and adapt the task."
  ].join("\n");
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
    "If you cannot continue because you need clarification, permission, credentials, account access, approval, or any other user input, finish with a clear blocked summary for Handofflow.",
    "That blocked summary must say exactly what is needed from the user and why.",
    "Do not ask the user directly; Handofflow will route your blocked summary through the frontend assistant.",
    "When finished, summarize what changed for Handofflow."
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
