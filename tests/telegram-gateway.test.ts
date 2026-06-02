import { describe, expect, it, vi } from "vitest";
import { TelegramGateway, TelegramPollingConflictError } from "../src/gateways/telegram.js";

describe("TelegramGateway", () => {
  it("polls text updates, calls Handofflow, and sends assistant replies", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      if (url.endsWith("/getUpdates")) {
        return jsonResponse({
          ok: true,
          result: [
            {
              update_id: 10,
              message: {
                text: "hello",
                chat: { id: 123 },
                from: { id: 456 }
              }
            }
          ]
        });
      }
      return jsonResponse({ ok: true, result: {} });
    });
    const handled: Array<{ conversationId: string; userId: string; message: string }> = [];
    const gateway = new TelegramGateway({
      botToken: "token",
      fetch,
      handleMessage: async (input) => {
        handled.push(input);
        return "hi back";
      }
    });

    await gateway.pollOnce();

    expect(handled).toEqual([
      {
        conversationId: "telegram:123",
        userId: "telegram:456",
        message: "hello"
      }
    ]);
    expect(calls).toEqual([
      {
        url: "https://api.telegram.org/bottoken/getUpdates",
        body: { timeout: 30, offset: undefined }
      },
      {
        url: "https://api.telegram.org/bottoken/sendMessage",
        body: { chat_id: "123", text: "hi back" }
      }
    ]);
  });

  it("ignores non-text updates and disallowed chats while advancing the offset", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      if (url.endsWith("/getUpdates")) {
        return jsonResponse({
          ok: true,
          result: [
            { update_id: 20, message: { chat: { id: 999 }, from: { id: 1 } } },
            { update_id: 21, message: { text: "blocked", chat: { id: 999 }, from: { id: 1 } } },
            { update_id: 22, message: { text: "allowed", chat: { id: 123 }, from: { id: 2 } } }
          ]
        });
      }
      return jsonResponse({ ok: true, result: {} });
    });
    const gateway = new TelegramGateway({
      botToken: "token",
      fetch,
      allowedChatIds: new Set(["123"]),
      handleMessage: async ({ message }) => `ok: ${message}`
    });

    await gateway.pollOnce();
    await gateway.pollOnce();

    expect(fetch).toHaveBeenCalledTimes(4);
    expect(calls[1]).toEqual({
      url: "https://api.telegram.org/bottoken/sendMessage",
      body: { chat_id: "123", text: "ok: allowed" }
    });
    expect(calls[2]).toEqual({
      url: "https://api.telegram.org/bottoken/getUpdates",
      body: { timeout: 30, offset: 23 }
    });
  });

  it("sends async completion messages by conversation id", async () => {
    const fetch = vi.fn(async () => jsonResponse({ ok: true, result: {} }));
    const gateway = new TelegramGateway({
      botToken: "token",
      fetch,
      handleMessage: async () => "unused"
    });

    await gateway.sendMessage("telegram:123", "task done");

    expect(fetch).toHaveBeenCalledWith(
      "https://api.telegram.org/bottoken/sendMessage",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chat_id: "123", text: "task done" })
      })
    );
  });

  it("reports Telegram polling conflicts as an actionable error", async () => {
    const fetch = vi.fn(async () =>
      jsonResponse(
        {
          ok: false,
          result: [],
          description:
            "Conflict: terminated by other getUpdates request; make sure that only one bot instance is running"
        },
        false,
        409
      )
    );
    const gateway = new TelegramGateway({
      botToken: "token",
      fetch,
      handleMessage: async () => "unused"
    });

    await expect(gateway.pollOnce()).rejects.toThrow(TelegramPollingConflictError);
    await expect(gateway.pollOnce()).rejects.toThrow(
      "Another Telegram bot process is already polling this bot token."
    );
  });

  it("keeps polling alive when getUpdates has a transient network timeout", async () => {
    const timeout = new TypeError("fetch failed");
    Object.defineProperty(timeout, "cause", {
      value: Object.assign(new Error("read ETIMEDOUT"), {
        code: "ETIMEDOUT"
      })
    });
    const fetch = vi.fn(async () => {
      throw timeout;
    });
    const gateway = new TelegramGateway({
      botToken: "token",
      fetch,
      handleMessage: async () => "unused"
    });

    await expect(gateway.pollOnce()).resolves.toBeUndefined();
  });
});

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body
  } as Response;
}
