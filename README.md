# Handofflow

Handofflow is a lightweight async handoff layer for chat-based agents.

It lets a user talk normally through a CLI or Telegram bot while Handofflow decides which messages are ordinary conversation and which messages should become long-running backend agent tasks. The user does not need slash commands. They can keep chatting while Codex works in the background, add follow-up requirements, approve commands, and receive natural completion updates later.

The current implementation is built only for Codex through Codex app-server. Claude Code, OpenClaw, and other backend agents are future possibilities, not supported backends yet.

## Why This Exists

Most agent interfaces block while the agent works. Handofflow treats execution more like delegation:

```text
User: create a simple HTML page introducing Codex
Assistant: Got it. I started that task. You can keep messaging me.

User: make it dark theme too
Assistant: I added that update to the running task.

User: by the way, what is a good font for a personal website?
Assistant: Inter, Source Sans 3, and IBM Plex Sans are all good choices. For a clean technical feel, I would start with Inter.

Assistant later: The page is ready. Codex created index.html with a dark theme.
```

The core product is the midlayer: durable task state, async execution, approval routing, and context handoff between a frontend conversational agent and backend execution agents.

## Architecture

```text
User
  |
  v
Gateway
CLI / Telegram
  |
  v
Frontend Agent
Codex app-server thread for fast intent routing and natural replies
  |
  v
Handofflow Midlayer
SQLite task store, approvals, task updates, async run control
  |
  v
Backend Agent
Codex app-server task threads that do the actual work
```

The frontend agent talks to the user. The backend agent does the work. The midlayer connects them and keeps state durable.

## Current Features

- CLI chat gateway for local testing.
- Telegram bot gateway for messaging workflows.
- Codex app-server frontend controller.
- Codex app-server backend runner.
- Async backend task execution.
- Task updates while a backend turn is active.
- Real command/file approval flow through chat.
- SQLite-backed task, result, and approval storage.
- Runtime state isolated under `.handofflow/`.

## How It Works

1. A gateway receives a user message.
2. The frontend Codex thread decides whether to reply, ask clarification, create a task, or update a task.
3. The midlayer stores task state in SQLite.
4. Backend Codex runs in a separate app-server thread.
5. If Codex needs approval, Handofflow sends the exact command/path/reason to the user.
6. The user replies `yes` or `no`.
7. Handofflow resolves the live app-server approval request.
8. When the backend finishes, the result is routed through the frontend agent and sent back to the user.

## Requirements

- Node.js 20 or newer.
- npm.
- Codex CLI installed and logged in.
- Codex app-server available through the `codex app-server` command.

Check Codex availability:

```bash
codex app-server --help
```

## Install

```bash
npm install
```

Copy the example config:

```bash
cp .env.example .env
```

Blank optional values are treated as unset, so this is safe:

```ini
HANDOFFLOW_WORKSPACE_ROOT=
HANDOFFLOW_DATA_DIR=
```

By default, runtime state is stored in:

```text
.handofflow/
```

## Run With CLI

Set `.env`:

```ini
HANDOFFLOW_GATEWAY=cli
```

Start Handofflow:

```bash
npm run dev
```

Then chat in the terminal.

## Run With Telegram

Create a Telegram bot with BotFather and put the token in `.env`:

```ini
HANDOFFLOW_GATEWAY=telegram
TELEGRAM_BOT_TOKEN=your-bot-token
TELEGRAM_ALLOWED_CHAT_IDS=123456789
```

Start Handofflow:

```bash
npm run dev
```

To find your Telegram chat id, message the bot once and call:

```bash
curl "https://api.telegram.org/botYOUR_BOT_TOKEN/getUpdates"
```

Look for:

```json
"chat":{"id":123456789}
```

If Telegram reports a `getUpdates` conflict, another process is already polling the same bot token. Stop the other process and start Handofflow again.

## Approvals

When backend Codex needs approval, Handofflow sends the request to the user with exact details:

```text
Codex is waiting for command approval.
Command: npm install
Working directory: /path/to/project
Reason: install dependencies

Reply yes to approve or no to decline.
```

Accepted replies include:

```text
yes
approve
allow
ok
```

Decline replies include:

```text
no
decline
deny
cancel
```

Approvals must be live. If the Handofflow process restarts while an approval is pending, the approval record remains in SQLite, but the app-server request cannot be resumed.

## Runtime State

Handofflow writes local runtime state under `.handofflow/`:

```text
.handofflow/
  handofflow.db
  frontend/
    session.json
    workspace/
  tasks/
    task-0001/
      backend/
        logs/
        workspace/
```

To reset local Handofflow state:

```bash
rm -rf .handofflow
```

This does not delete global Codex history under `~/.codex`.

## Development

Run tests:

```bash
npm test
```

Run TypeScript checks:

```bash
npm run check
```

Build:

```bash
npm run build
```

## Project Shape

```text
src/
  backends/       Codex app-server JSON-RPC client and backend runner
  frontend/       Codex app-server frontend controller and decision parser
  gateways/       CLI and Telegram gateways
  midlayer/       Task service, frontend workspace sync, SQLite store
  runtime/        Process locks and workspace setup
  config.ts       .env and environment config
  index.ts        App entrypoint

tests/            Vitest coverage for config, gateways, midlayer, store, Codex adapters
docs/             Design notes and implementation plans
templates/        Frontend controller workspace template
```

## Status

Handofflow is an early MVP. It is useful for testing the async handoff concept with Codex and Telegram, but it is not a full production agent runtime yet.

Good next improvements:

- More robust approval targeting when multiple approvals are pending.
- Better task inspection commands.
- A small web dashboard for task state.
- Support for more gateways such as Slack or Discord.
- Backend adapters for other execution agents.
