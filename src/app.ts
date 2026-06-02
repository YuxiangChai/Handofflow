import { join } from "node:path";
import { CodexSdkRunner } from "./backends/codex-sdk-runner.js";
import type { AppConfig } from "./config.js";
import { CodexFrontendController } from "./frontend/codex-controller.js";
import { HandofflowService } from "./midlayer/service.js";
import { JsonTaskStore } from "./midlayer/task-store.js";
import { ensureFrontendWorkspace } from "./runtime/workspace.js";
import type { BackendRunner, FrontendController } from "./types.js";

type CreateHandofflowAppOptions = {
  backendRunner?: BackendRunner;
  config: Pick<AppConfig, "dataDir" | "workspaceRoot">;
  frontend?: FrontendController;
  sendMessage: (conversationId: string, message: string) => Promise<void>;
  taskStore?: JsonTaskStore;
};

export type HandofflowApp = {
  frontendWorkspace: string;
  service: HandofflowService;
  taskStore: JsonTaskStore;
};

export async function createHandofflowApp(options: CreateHandofflowAppOptions): Promise<HandofflowApp> {
  const frontendWorkspace = await ensureFrontendWorkspace(options.config.dataDir);
  const taskStore = options.taskStore ?? new JsonTaskStore(join(options.config.dataDir, "tasks.json"));
  const frontend =
    options.frontend ??
    new CodexFrontendController({
      workingDirectory: frontendWorkspace,
      sessionPath: join(options.config.dataDir, "frontend", "session.json")
    });
  const backendRunner = options.backendRunner ?? new CodexSdkRunner();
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
