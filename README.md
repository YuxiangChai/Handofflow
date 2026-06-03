# Handofflow

Handofflow is a lightweight async handoff layer between chat gateways and Codex backend agents.

## Current MVP

- TypeScript / Node.js project
- CLI gateway
- Codex app-server frontend-controller adapter
- Async midlayer with durable task storage
- Codex app-server backend runner with active-turn steering
- SQLite-backed task store for the first MVP

## Run

```bash
npm install
npm run dev
```

Settings are loaded from `.env`, with shell environment variables taking precedence.
Use `.env.example` as the template for local bot settings.

For the CLI gateway:

```ini
HANDOFFLOW_GATEWAY=cli
```

For the Telegram gateway:

```ini
HANDOFFLOW_GATEWAY=telegram
TELEGRAM_BOT_TOKEN=your-bot-token
TELEGRAM_ALLOWED_CHAT_IDS=123456789
```

## Verify

```bash
npm test
npm run check
npm run build
```

Runtime state is stored under `.handofflow/`, including `handofflow.db`.
