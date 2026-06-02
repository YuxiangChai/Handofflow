#!/usr/bin/env node

import { join } from "node:path";
import { createHandofflowApp } from "./app.js";
import { loadConfig } from "./config.js";
import { CliGateway } from "./gateways/cli.js";
import { TelegramGateway } from "./gateways/telegram.js";
import { acquireProcessLock } from "./runtime/process-lock.js";

async function main(): Promise<void> {
  const config = loadConfig();
  let sendMessage: (conversationId: string, message: string) => Promise<void>;
  let runGateway: () => Promise<void>;
  let service: Awaited<ReturnType<typeof createHandofflowApp>>["service"];

  if (config.gateway === "telegram") {
    if (config.telegramBotToken === undefined || config.telegramBotToken.trim() === "") {
      throw new Error("TELEGRAM_BOT_TOKEN is required when HANDOFFLOW_GATEWAY=telegram.");
    }
    const lock = await acquireProcessLock(
      join(config.dataDir, "telegram-gateway.lock"),
      "Handofflow Telegram gateway"
    );
    const gateway = new TelegramGateway({
      botToken: config.telegramBotToken,
      allowedChatIds: config.telegramAllowedChatIds,
      handleMessage: async (message) => service.handleUserMessage(message)
    });
    sendMessage = (conversationId, message) => gateway.sendMessage(conversationId, message);
    service = (
      await createHandofflowApp({
        config,
        sendMessage
      })
    ).service;
    runGateway = async () => {
      try {
        await gateway.run();
      } finally {
        await lock.release();
      }
    };
  } else {
    const gateway = new CliGateway({
      conversationId: "cli",
      userId: "local",
      handleMessage: async (message) => service.handleUserMessage(message)
    });
    sendMessage = async (_conversationId, message) => {
      console.log("");
      console.log("------------------------------");
      console.log(`Assistant > ${message}`);
      console.log("");
    };
    service = (
      await createHandofflowApp({
        config,
        sendMessage
      })
    ).service;
    runGateway = () => gateway.run();
  }

  await runGateway();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
