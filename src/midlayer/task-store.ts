import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  BackendName,
  BackendResult,
  PendingApproval,
  PendingApprovalKind,
  Task,
  TaskStatus,
  TaskUpdate
} from "../types.js";

type CreateTaskInput = {
  conversationId: string;
  userId: string;
  title: string;
  description: string;
  backend: BackendName;
  workingDirectory?: string;
};

export type TaskStore = {
  createTask(input: CreateTaskInput): Promise<Task>;
  listTasks(conversationId?: string): Promise<Task[]>;
  getTask(taskId: string): Promise<Task>;
  updateTask(
    taskId: string,
    patch: Partial<Pick<Task, "status">> & {
      activeRunId?: string | null;
      activeTurnId?: string | null;
      backendThreadId?: string | null;
    }
  ): Promise<Task>;
  updateTaskStatus(taskId: string, status: TaskStatus): Promise<Task>;
  addTaskUpdate(taskId: string, update: string): Promise<TaskUpdate>;
  listUpdates(taskId: string): Promise<TaskUpdate[]>;
  markUpdatesApplied(taskId: string, runId: string): Promise<void>;
  addBackendResult(input: {
    taskId: string;
    runId: string;
    status: "completed" | "failed" | "blocked";
    message: string;
    threadId?: string;
  }): Promise<BackendResult>;
  latestBackendResult(taskId: string): Promise<BackendResult | undefined>;
  addPendingApproval(input: {
    taskId: string;
    runId: string;
    threadId: string;
    turnId: string;
    requestId: string;
    kind: PendingApprovalKind;
    message: string;
  }): Promise<PendingApproval>;
  listPendingApprovals(taskId: string): Promise<PendingApproval[]>;
  resolvePendingApproval(approvalId: string): Promise<PendingApproval>;
};

type TaskRow = {
  id: number;
  conversation_id: string;
  user_id: string;
  title: string;
  description: string;
  status: TaskStatus;
  backend: BackendName;
  working_directory: string | null;
  active_run_id: string | null;
  active_turn_id: string | null;
  backend_thread_id: string | null;
  created_at: string;
  updated_at: string;
};

type PendingApprovalRow = {
  id: number;
  task_id: number;
  run_id: string;
  thread_id: string;
  turn_id: string;
  request_id: string;
  kind: PendingApprovalKind;
  status: "pending" | "resolved";
  message: string;
  created_at: string;
  resolved_at: string | null;
};

type TaskUpdateRow = {
  id: number;
  task_id: number;
  update_text: string;
  applied_run_id: string | null;
  created_at: string;
};

type BackendResultRow = {
  id: number;
  task_id: number;
  run_id: string;
  status: "completed" | "failed" | "blocked";
  message: string;
  thread_id: string | null;
  created_at: string;
};

export class SqliteTaskStore implements TaskStore {
  private readonly db: Database.Database;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.migrate();
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    const now = new Date().toISOString();
    const id = Number(
      this.db
        .prepare(
          `
          INSERT INTO tasks (
            conversation_id, user_id, title, description, status, backend,
            working_directory, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)
        `
        )
        .run(
          input.conversationId,
          input.userId,
          input.title,
          input.description,
          input.backend,
          input.workingDirectory ?? null,
          now,
          now
        ).lastInsertRowid
    );
    return this.getTask(formatId("task", id));
  }

  async listTasks(conversationId?: string): Promise<Task[]> {
    const rows =
      conversationId === undefined
        ? this.db.prepare("SELECT * FROM tasks ORDER BY id").all()
        : this.db.prepare("SELECT * FROM tasks WHERE conversation_id = ? ORDER BY id").all(conversationId);
    return (rows as TaskRow[]).map(taskFromRow);
  }

  async getTask(taskId: string): Promise<Task> {
    const id = parseStoreId("task", taskId);
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;
    if (row === undefined) {
      throw new Error(`Unknown task id: ${taskId}`);
    }
    return taskFromRow(row);
  }

  async updateTask(
    taskId: string,
    patch: Partial<Pick<Task, "status">> & {
      activeRunId?: string | null;
      activeTurnId?: string | null;
      backendThreadId?: string | null;
    }
  ): Promise<Task> {
    const id = parseStoreId("task", taskId);
    const current = await this.getTask(taskId);
    const updated = {
      status: patch.status ?? current.status,
      activeRunId: "activeRunId" in patch ? patch.activeRunId ?? undefined : current.activeRunId,
      activeTurnId: "activeTurnId" in patch ? patch.activeTurnId ?? undefined : current.activeTurnId,
      backendThreadId: "backendThreadId" in patch ? patch.backendThreadId ?? undefined : current.backendThreadId,
      updatedAt: new Date().toISOString()
    };
    this.db
      .prepare(
        `
        UPDATE tasks
        SET status = ?, active_run_id = ?, active_turn_id = ?, backend_thread_id = ?, updated_at = ?
        WHERE id = ?
      `
      )
      .run(
        updated.status,
        updated.activeRunId ?? null,
        updated.activeTurnId ?? null,
        updated.backendThreadId ?? null,
        updated.updatedAt,
        id
      );
    return this.getTask(taskId);
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<Task> {
    return this.updateTask(taskId, { status });
  }

  async addTaskUpdate(taskId: string, update: string): Promise<TaskUpdate> {
    const taskNumericId = parseStoreId("task", taskId);
    await this.getTask(taskId);
    const now = new Date().toISOString();
    const id = Number(
      this.db
        .prepare("INSERT INTO task_updates (task_id, update_text, created_at) VALUES (?, ?, ?)")
        .run(taskNumericId, update, now).lastInsertRowid
    );
    const row = this.db.prepare("SELECT * FROM task_updates WHERE id = ?").get(id) as TaskUpdateRow;
    return taskUpdateFromRow(row);
  }

  async listUpdates(taskId: string): Promise<TaskUpdate[]> {
    const taskNumericId = parseStoreId("task", taskId);
    const rows = this.db
      .prepare("SELECT * FROM task_updates WHERE task_id = ? ORDER BY id")
      .all(taskNumericId) as TaskUpdateRow[];
    return rows.map(taskUpdateFromRow);
  }

  async markUpdatesApplied(taskId: string, runId: string): Promise<void> {
    const taskNumericId = parseStoreId("task", taskId);
    this.db
      .prepare("UPDATE task_updates SET applied_run_id = ? WHERE task_id = ? AND applied_run_id IS NULL")
      .run(runId, taskNumericId);
  }

  async addBackendResult(input: {
    taskId: string;
    runId: string;
    status: "completed" | "failed" | "blocked";
    message: string;
    threadId?: string;
  }): Promise<BackendResult> {
    const taskNumericId = parseStoreId("task", input.taskId);
    await this.getTask(input.taskId);
    const now = new Date().toISOString();
    const id = Number(
      this.db
        .prepare(
          `
          INSERT INTO backend_results (task_id, run_id, status, message, thread_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `
        )
        .run(taskNumericId, input.runId, input.status, input.message, input.threadId ?? null, now).lastInsertRowid
    );
    const row = this.db.prepare("SELECT * FROM backend_results WHERE id = ?").get(id) as BackendResultRow;
    return backendResultFromRow(row);
  }

  async latestBackendResult(taskId: string): Promise<BackendResult | undefined> {
    const taskNumericId = parseStoreId("task", taskId);
    const row = this.db
      .prepare("SELECT * FROM backend_results WHERE task_id = ? ORDER BY id DESC LIMIT 1")
      .get(taskNumericId) as BackendResultRow | undefined;
    return row === undefined ? undefined : backendResultFromRow(row);
  }

  async addPendingApproval(input: {
    taskId: string;
    runId: string;
    threadId: string;
    turnId: string;
    requestId: string;
    kind: PendingApprovalKind;
    message: string;
  }): Promise<PendingApproval> {
    const taskNumericId = parseStoreId("task", input.taskId);
    await this.getTask(input.taskId);
    const now = new Date().toISOString();
    const id = Number(
      this.db
        .prepare(
          `
          INSERT INTO pending_approvals (
            task_id, run_id, thread_id, turn_id, request_id, kind, status, message, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        `
        )
        .run(
          taskNumericId,
          input.runId,
          input.threadId,
          input.turnId,
          input.requestId,
          input.kind,
          input.message,
          now
        ).lastInsertRowid
    );
    const row = this.db.prepare("SELECT * FROM pending_approvals WHERE id = ?").get(id) as PendingApprovalRow;
    return pendingApprovalFromRow(row);
  }

  async listPendingApprovals(taskId: string): Promise<PendingApproval[]> {
    const taskNumericId = parseStoreId("task", taskId);
    const rows = this.db
      .prepare("SELECT * FROM pending_approvals WHERE task_id = ? AND status = 'pending' ORDER BY id")
      .all(taskNumericId) as PendingApprovalRow[];
    return rows.map(pendingApprovalFromRow);
  }

  async resolvePendingApproval(approvalId: string): Promise<PendingApproval> {
    const id = parseStoreId("approval", approvalId);
    const resolvedAt = new Date().toISOString();
    this.db
      .prepare("UPDATE pending_approvals SET status = 'resolved', resolved_at = ? WHERE id = ?")
      .run(resolvedAt, id);
    const row = this.db.prepare("SELECT * FROM pending_approvals WHERE id = ?").get(id) as
      | PendingApprovalRow
      | undefined;
    if (row === undefined) {
      throw new Error(`Unknown approval id: ${approvalId}`);
    }
    return pendingApprovalFromRow(row);
  }

  private migrate(): void {
    this.db.exec(`
      PRAGMA user_version = 2;

      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL,
        backend TEXT NOT NULL,
        working_directory TEXT,
        active_run_id TEXT,
        active_turn_id TEXT,
        backend_thread_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_updates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        update_text TEXT NOT NULL,
        applied_run_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS backend_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        status TEXT NOT NULL,
        message TEXT NOT NULL,
        thread_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pending_approvals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_conversation_id ON tasks(conversation_id);
      CREATE INDEX IF NOT EXISTS idx_task_updates_task_id ON task_updates(task_id);
      CREATE INDEX IF NOT EXISTS idx_backend_results_task_id ON backend_results(task_id);
      CREATE INDEX IF NOT EXISTS idx_pending_approvals_task_id ON pending_approvals(task_id);
    `);
    addColumnIfMissing(this.db, "tasks", "active_turn_id", "TEXT");
  }
}

function taskFromRow(row: TaskRow): Task {
  return {
    id: formatId("task", row.id),
    conversationId: row.conversation_id,
    userId: row.user_id,
    title: row.title,
    description: row.description,
    status: row.status,
    backend: row.backend,
    workingDirectory: row.working_directory ?? undefined,
    activeRunId: row.active_run_id ?? undefined,
    activeTurnId: row.active_turn_id ?? undefined,
    backendThreadId: row.backend_thread_id ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function pendingApprovalFromRow(row: PendingApprovalRow): PendingApproval {
  return {
    id: formatId("approval", row.id),
    taskId: formatId("task", row.task_id),
    runId: row.run_id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    requestId: row.request_id,
    kind: row.kind,
    status: row.status,
    message: row.message,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at ?? undefined
  };
}

function addColumnIfMissing(db: Database.Database, table: string, column: string, definition: string): void {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!rows.some((row) => row.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function taskUpdateFromRow(row: TaskUpdateRow): TaskUpdate {
  return {
    id: formatId("update", row.id),
    taskId: formatId("task", row.task_id),
    update: row.update_text,
    appliedRunId: row.applied_run_id ?? undefined,
    createdAt: row.created_at
  };
}

function backendResultFromRow(row: BackendResultRow): BackendResult {
  return {
    id: formatId("result", row.id),
    taskId: formatId("task", row.task_id),
    runId: row.run_id,
    status: row.status,
    message: row.message,
    threadId: row.thread_id ?? undefined,
    createdAt: row.created_at
  };
}

function formatId(prefix: string, value: number): string {
  return `${prefix}-${String(value).padStart(4, "0")}`;
}

function parseStoreId(prefix: string, id: string): number {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  const match = pattern.exec(id);
  if (match === null) {
    throw new Error(`Invalid ${prefix} id: ${id}`);
  }
  return Number.parseInt(match[1]!, 10);
}
