import { cp, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export async function ensureFrontendWorkspace(dataDir: string): Promise<string> {
  const workspacePath = join(dataDir, "frontend", "workspace");
  if (!existsSync(workspacePath)) {
    await mkdir(dirname(workspacePath), { recursive: true });
    await cp(templatePath(), workspacePath, { recursive: true });
  }
  return workspacePath;
}

function templatePath(): string {
  return join(process.cwd(), "templates", "frontend-workspace");
}
