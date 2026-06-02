import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  BackendName,
  BackendResult,
  Task,
  TaskStatus,
  TaskUpdate
} from "../types.js";

type StoreData = {
  tasks: Task[];
  updates: TaskUpdate[];
  backendResults: BackendResult[];
};

type CreateTaskInput = {
  conversationId: string;
  userId: string;
  title: string;
  description: string;
  backend: BackendName;
  workingDirectory?: string;
};

export class JsonTaskStore {
  constructor(private readonly path: string) {}

  async createTask(input: CreateTaskInput): Promise<Task> {
    const data = await this.load();
    const now = new Date().toISOString();
    const task: Task = {
      id: nextId("task", data.tasks.length + 1),
      conversationId: input.conversationId,
      userId: input.userId,
      title: input.title,
      description: input.description,
      status: "pending",
      backend: input.backend,
      workingDirectory: input.workingDirectory,
      createdAt: now,
      updatedAt: now
    };
    data.tasks.push(task);
    await this.save(data);
    return task;
  }

  async listTasks(conversationId?: string): Promise<Task[]> {
    const data = await this.load();
    if (conversationId === undefined) {
      return data.tasks;
    }
    return data.tasks.filter((task) => task.conversationId === conversationId);
  }

  async getTask(taskId: string): Promise<Task> {
    const data = await this.load();
    const task = data.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined) {
      throw new Error(`Unknown task id: ${taskId}`);
    }
    return task;
  }

  async updateTask(
    taskId: string,
    patch: Partial<Pick<Task, "status" | "activeRunId" | "backendThreadId">>
  ): Promise<Task> {
    const data = await this.load();
    const index = data.tasks.findIndex((task) => task.id === taskId);
    if (index < 0) {
      throw new Error(`Unknown task id: ${taskId}`);
    }
    const current = data.tasks[index]!;
    const updated: Task = {
      ...current,
      ...patch,
      status: patch.status ?? current.status,
      updatedAt: new Date().toISOString()
    };
    data.tasks[index] = updated;
    await this.save(data);
    return updated;
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<Task> {
    return this.updateTask(taskId, { status });
  }

  async addTaskUpdate(taskId: string, update: string): Promise<TaskUpdate> {
    await this.getTask(taskId);
    const data = await this.load();
    const item: TaskUpdate = {
      id: nextId("update", data.updates.length + 1),
      taskId,
      update,
      createdAt: new Date().toISOString()
    };
    data.updates.push(item);
    await this.save(data);
    return item;
  }

  async listUpdates(taskId: string): Promise<TaskUpdate[]> {
    const data = await this.load();
    return data.updates.filter((update) => update.taskId === taskId);
  }

  async markUpdatesApplied(taskId: string, runId: string): Promise<void> {
    const data = await this.load();
    data.updates = data.updates.map((update) =>
      update.taskId === taskId && update.appliedRunId === undefined
        ? { ...update, appliedRunId: runId }
        : update
    );
    await this.save(data);
  }

  async addBackendResult(input: {
    taskId: string;
    runId: string;
    status: "completed" | "failed" | "blocked";
    message: string;
    threadId?: string;
  }): Promise<BackendResult> {
    const data = await this.load();
    const result: BackendResult = {
      id: nextId("result", data.backendResults.length + 1),
      taskId: input.taskId,
      runId: input.runId,
      status: input.status,
      message: input.message,
      threadId: input.threadId,
      createdAt: new Date().toISOString()
    };
    data.backendResults.push(result);
    await this.save(data);
    return result;
  }

  async latestBackendResult(taskId: string): Promise<BackendResult | undefined> {
    const data = await this.load();
    return data.backendResults.filter((result) => result.taskId === taskId).at(-1);
  }

  private async load(): Promise<StoreData> {
    try {
      const raw = await readFile(this.path, "utf8");
      return normalizeStoreData(JSON.parse(raw));
    } catch (error) {
      if (isMissingFile(error)) {
        return emptyStoreData();
      }
      throw error;
    }
  }

  private async save(data: StoreData): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(this.path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  }
}

function nextId(prefix: string, value: number): string {
  return `${prefix}-${String(value).padStart(4, "0")}`;
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function emptyStoreData(): StoreData {
  return { tasks: [], updates: [], backendResults: [] };
}

function normalizeStoreData(raw: unknown): StoreData {
  const data = raw as Partial<StoreData>;
  return {
    tasks: data.tasks ?? [],
    updates: data.updates ?? [],
    backendResults: data.backendResults ?? []
  };
}
