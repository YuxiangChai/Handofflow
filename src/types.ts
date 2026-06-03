export type TaskStatus = "pending" | "running" | "completed" | "failed" | "blocked";

export type BackendName = "codex";

export type Task = {
  id: string;
  conversationId: string;
  userId: string;
  title: string;
  description: string;
  status: TaskStatus;
  backend: BackendName;
  workingDirectory?: string;
  activeRunId?: string;
  activeTurnId?: string;
  backendThreadId?: string;
  createdAt: string;
  updatedAt: string;
};

export type PendingApprovalKind = "command" | "file_change" | "permissions" | "user_input";
export type BackendApprovalDecision = "accept" | "acceptForSession" | "decline" | "cancel";

export type PendingApproval = {
  id: string;
  taskId: string;
  runId: string;
  threadId: string;
  turnId: string;
  requestId: string;
  kind: PendingApprovalKind;
  status: "pending" | "resolved";
  message: string;
  createdAt: string;
  resolvedAt?: string;
};

export type TaskUpdate = {
  id: string;
  taskId: string;
  update: string;
  appliedRunId?: string;
  createdAt: string;
};

export type BackendEvent = {
  type:
    | "backend.run_started"
    | "backend.run_completed"
    | "backend.run_failed"
    | "backend.run_blocked"
    | "backend.approval_requested";
  taskId: string;
  runId: string;
  message: string;
  threadId?: string;
  turnId?: string;
  approvalId?: string;
};

export type BackendResult = {
  id: string;
  taskId: string;
  runId: string;
  status: "completed" | "failed" | "blocked";
  message: string;
  threadId?: string;
  createdAt: string;
};

export type FrontendContext = {
  conversationId: string;
  userId: string;
  currentMessage: string;
  workspacePath: string;
  taskIndexPath: string;
};

export type BackendTaskContext = {
  task: Task;
  originalInstruction: string;
  updates: TaskUpdate[];
  previousResult?: string;
};

export type FrontendDecision =
  | {
      action: "reply";
      message: string;
    }
  | {
      action: "add_task";
      message: string;
      task: {
        title: string;
        description: string;
        backend?: BackendName;
        workingDirectory?: string;
      };
    }
  | {
      action: "update_task";
      message: string;
      taskId: string;
      update: string;
    }
  | {
      action: "ask_clarification";
      message: string;
      candidateTaskIds?: string[];
    };

export type BackendRunRequest = {
  taskId: string;
  workspacePath: string;
  logPath?: string;
  prompt: string;
  context: BackendTaskContext;
  previousThreadId?: string;
  signal?: AbortSignal;
  onTurnStarted?: (event: { threadId: string; turnId: string }) => Promise<void>;
  onApprovalRequested?: (event: {
    threadId: string;
    turnId: string;
    requestId: string;
    kind: PendingApprovalKind;
    message: string;
  }) => Promise<BackendApprovalDecision>;
};

export type BackendSteerRequest = {
  taskId: string;
  threadId: string;
  turnId: string;
  prompt: string;
  signal?: AbortSignal;
};

export type BackendRunResult = {
  status: "completed" | "failed" | "blocked";
  threadId?: string;
  turnId?: string;
  finalMessage?: string;
  rawEvents?: unknown[];
};

export type BackendRunner = {
  run(request: BackendRunRequest): Promise<BackendRunResult>;
  steer?(request: BackendSteerRequest): Promise<void>;
};

export type FrontendController = {
  decide(context: FrontendContext): Promise<FrontendDecision>;
  replyToBackendEvent(event: BackendEvent): Promise<string>;
};
