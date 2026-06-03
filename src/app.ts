import { join } from "node:path";
import { CodexAppServerRunner } from "./backends/codex-app-server-runner.js";
import type { AppConfig } from "./config.js";
import { CodexFrontendController } from "./frontend/codex-controller.js";
import { HandofflowService } from "./midlayer/service.js";
import { SqliteTaskStore, type TaskStore } from "./midlayer/task-store.js";
import { ensureFrontendWorkspace } from "./runtime/workspace.js";
import type { BackendRunner, FrontendController } from "./types.js";

type CreateHandofflowAppOptions = {
  backendRunner?: BackendRunner;
  config: Pick<AppConfig, "dataDir" | "workspaceRoot">;
  frontend?: FrontendController;
  sendMessage: (conversationId: string, message: string) => Promise<void>;
  taskStore?: TaskStore;
};

export type HandofflowApp = {
  frontendWorkspace: string;
  service: HandofflowService;
  taskStore: TaskStore;
};

export async function createHandofflowApp(options: CreateHandofflowAppOptions): Promise<HandofflowApp> {
  const frontendWorkspace = await ensureFrontendWorkspace(options.config.dataDir);
  const taskStore = options.taskStore ?? new SqliteTaskStore(join(options.config.dataDir, "handofflow.db"));
  const frontend =
    options.frontend ??
    new CodexFrontendController({
      workingDirectory: frontendWorkspace,
      sessionPath: join(options.config.dataDir, "frontend", "session.json")
    });
  const backendRunner = options.backendRunner ?? new CodexAppServerRunner();
  const service = new HandofflowService({
    taskStore,
    frontend,
    backendRunner,
    workspaceRoot: options.config.workspaceRoot,
    dataDir: options.config.dataDir,
    sendMessage: options.sendMessage
  });

  return {
    frontendWorkspace,
    service,
    taskStore
  };
}
