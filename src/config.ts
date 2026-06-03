import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type AppConfig = {
  dataDir: string;
  gateway: "cli" | "telegram";
  telegramAllowedChatIds?: Set<string>;
  telegramBotToken?: string;
  workspaceRoot: string;
};

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  dotenvText: string | undefined = env === process.env ? readLocalDotenv() : undefined
): AppConfig {
  const configEnv = mergeConfigEnv(parseDotenv(dotenvText), env);
  const workspaceRoot = optionalConfigValue(configEnv.HANDOFFLOW_WORKSPACE_ROOT) ?? process.cwd();
  return {
    workspaceRoot,
    dataDir: optionalConfigValue(configEnv.HANDOFFLOW_DATA_DIR) ?? join(workspaceRoot, ".handofflow"),
    gateway: configEnv.HANDOFFLOW_GATEWAY === "telegram" ? "telegram" : "cli",
    telegramBotToken: optionalConfigValue(configEnv.TELEGRAM_BOT_TOKEN),
    telegramAllowedChatIds: parseAllowedChatIds(configEnv.TELEGRAM_ALLOWED_CHAT_IDS)
  };
}

function readLocalDotenv(): string | undefined {
  const path = join(process.cwd(), ".env");
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

function parseDotenv(text: string | undefined): Record<string, string> {
  if (text === undefined) {
    return {};
  }

  const values: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }

    const normalizedLine = line.startsWith("export ") ? line.slice("export ".length).trim() : line;
    const equalsIndex = normalizedLine.indexOf("=");
    if (equalsIndex === -1) {
      continue;
    }

    const key = normalizedLine.slice(0, equalsIndex).trim();
    if (key === "") {
      continue;
    }

    values[key] = stripMatchingQuotes(normalizedLine.slice(equalsIndex + 1).trim());
  }

  return values;
}

function stripMatchingQuotes(value: string): string {
  const first = value[0];
  const last = value[value.length - 1];
  if ((first === '"' || first === "'") && first === last) {
    return value.slice(1, -1);
  }
  return value;
}

function mergeConfigEnv(
  dotenvValues: Record<string, string>,
  env: NodeJS.ProcessEnv
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = { ...dotenvValues };
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

function parseAllowedChatIds(value: string | undefined): Set<string> | undefined {
  if (value === undefined || value.trim() === "") {
    return undefined;
  }
  return new Set(
    value
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  );
}

function optionalConfigValue(value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === "") {
    return undefined;
  }
  return value;
}
