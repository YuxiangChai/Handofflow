import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { JsonTaskStore } from "./task-store.js";

export type FrontendWorkspaceState = {
  workspacePath: string;
  taskIndexPath: string;
};

export async function syncFrontendWorkspace(
  store: JsonTaskStore,
  dataDir: string,
  conversationId: string
): Promise<FrontendWorkspaceState> {
  const workspacePath = join(dataDir, "frontend", "workspace");
  await mkdir(workspacePath, { recursive: true });

  const taskIndex = await Promise.all(
    (await store.listTasks(conversationId)).map(async (task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      backend: task.backend,
      workingDirectory: task.workingDirectory,
      backendThreadId: task.backendThreadId,
      activeRunId: task.activeRunId,
      updatedAt: task.updatedAt,
      instruction: task.description,
      updates: (await store.listUpdates(task.id)).map((update) => ({
        id: update.id,
        update: update.update,
        appliedRunId: update.appliedRunId,
        createdAt: update.createdAt
      })),
      latestResult: (await store.latestBackendResult(task.id))?.message
    }))
  );

  const taskIndexPath = join(workspacePath, "task-index.json");
  await writeFile(taskIndexPath, `${JSON.stringify(taskIndex, null, 2)}\n`, "utf8");

  return { workspacePath, taskIndexPath };
}
