# Telegram Gateway Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Telegram long-polling gateway so Handofflow can receive chat messages and send async backend completion updates through Telegram.

**Architecture:** Keep gateway logic separate from the midlayer. `TelegramGateway` translates Telegram updates into Handofflow `handleMessage` calls and exposes `sendMessage(conversationId, message)` for async backend events. `src/index.ts` selects CLI or Telegram by config.

**Tech Stack:** TypeScript, Node `fetch`, Vitest.

---

### Task 1: Config

**Files:**
- Modify: `src/config.ts`
- Test: `tests/config.test.ts`

- [ ] Add `gateway`, `telegramBotToken`, and optional `telegramAllowedChatIds`.
- [ ] Default gateway to `cli`.

### Task 2: Telegram Gateway

**Files:**
- Create: `src/gateways/telegram.ts`
- Test: `tests/telegram-gateway.test.ts`

- [ ] Long-poll `getUpdates`.
- [ ] Ignore non-text messages.
- [ ] Map chat id to `conversationId` and user id to `userId`.
- [ ] Send immediate replies through `sendMessage`.
- [ ] Support allowed chat id filtering.
- [ ] Expose `sendMessage` for async completion callbacks.

### Task 3: Entrypoint Wiring

**Files:**
- Modify: `src/index.ts`

- [ ] Select `CliGateway` for `HANDOFFLOW_GATEWAY=cli`.
- [ ] Select `TelegramGateway` for `HANDOFFLOW_GATEWAY=telegram`.
- [ ] Require `TELEGRAM_BOT_TOKEN` for Telegram.

### Task 4: Verify

- [ ] Run `npm test`.
- [ ] Run `npm run check`.
- [ ] Run `npm run build`.
