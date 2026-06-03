import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("defaults to the CLI gateway", () => {
    const config = loadConfig({});

    expect(config.gateway).toBe("cli");
    expect(config.telegramBotToken).toBeUndefined();
    expect(config.telegramAllowedChatIds).toBeUndefined();
  });

  it("loads Telegram gateway settings from env", () => {
    const config = loadConfig({
      HANDOFFLOW_GATEWAY: "telegram",
      TELEGRAM_BOT_TOKEN: "bot-token",
      TELEGRAM_ALLOWED_CHAT_IDS: "123, 456"
    });

    expect(config.gateway).toBe("telegram");
    expect(config.telegramBotToken).toBe("bot-token");
    expect(config.telegramAllowedChatIds).toEqual(new Set(["123", "456"]));
  });

  it("loads settings from dotenv text and lets env override dotenv values", () => {
    const config = loadConfig(
      {
        TELEGRAM_BOT_TOKEN: "env-token"
      },
      [
        "HANDOFFLOW_GATEWAY=telegram",
        "TELEGRAM_BOT_TOKEN=dotenv-token",
        "TELEGRAM_ALLOWED_CHAT_IDS=123,456"
      ].join("\n")
    );

    expect(config.gateway).toBe("telegram");
    expect(config.telegramBotToken).toBe("env-token");
    expect(config.telegramAllowedChatIds).toEqual(new Set(["123", "456"]));
  });

  it("parses quoted dotenv values and ignores comments", () => {
    const config = loadConfig(
      {},
      [
        "# Telegram bot settings",
        "HANDOFFLOW_GATEWAY='telegram'",
        'TELEGRAM_BOT_TOKEN="bot-token"',
        "TELEGRAM_ALLOWED_CHAT_IDS=123"
      ].join("\n")
    );

    expect(config.gateway).toBe("telegram");
    expect(config.telegramBotToken).toBe("bot-token");
    expect(config.telegramAllowedChatIds).toEqual(new Set(["123"]));
  });

  it("treats blank optional path settings as unset", () => {
    const config = loadConfig(
      {},
      ["HANDOFFLOW_WORKSPACE_ROOT=", "HANDOFFLOW_DATA_DIR="].join("\n")
    );

    expect(config.workspaceRoot).toBe(process.cwd());
    expect(config.dataDir).toBe(`${process.cwd()}/.handofflow`);
  });
});
