# Codex App Server Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the backend Codex SDK runner with a Codex app-server runner while keeping the frontend agent unchanged.

**Architecture:** Add a small JSON-RPC app-server client that starts one Codex app-server process and manages many backend task threads. Handofflow stores backend thread ids, active turn ids, and pending approvals in its SQLite task store. Backend task updates use `turn/steer` when a task already has an active turn.

**Tech Stack:** TypeScript, Node.js child process stdio, Codex app-server JSON-RPC, SQLite task store, Vitest.

---

### Task 1: Add App-Server Protocol Types

**Files:**
- Create: `src/backends/app-server-protocol.ts`

- [ ] Define minimal request/notification/response types for `initialize`, `thread/start`, `thread/resume`, `turn/start`, `turn/steer`, approval requests, item notifications, and turn completion.
- [ ] Keep types intentionally narrow so Handofflow can evolve without copying the full generated schema.

### Task 2: Implement App-Server Client

**Files:**
- Create: `src/backends/codex-app-server-client.ts`
- Test: `tests/codex-app-server-client.test.ts`

- [ ] Write a fake transport test for JSON-RPC request/response correlation.
- [ ] Write a fake transport test for server-initiated approval requests.
- [ ] Implement a line-based JSON-RPC client over injected transport functions.
- [ ] Keep process spawning separate so tests do not need a real Codex process.

### Task 3: Extend Task State

**Files:**
- Modify: `src/types.ts`
- Modify: `src/midlayer/task-store.ts`
- Test: `tests/task-store.test.ts`

- [ ] Add `activeTurnId?: string` and a minimal `PendingApproval` record.
- [ ] Add store methods for setting active turns and pending approvals.
- [ ] Migrate SQLite schema with additive columns/tables.

### Task 4: Implement App-Server Backend Runner

**Files:**
- Create: `src/backends/codex-app-server-runner.ts`
- Modify: `src/app.ts`
- Test: `tests/codex-app-server-runner.test.ts`

- [ ] Start or resume a backend thread for a task.
- [ ] Start a turn for new work.
- [ ] Use `turn/steer` when a task has an active turn.
- [ ] Convert `turn/completed` into `BackendRunResult`.
- [ ] Convert command/file approval requests into pending approval records and user-facing backend events.

### Task 5: Midlayer Approval and Steering Flow

**Files:**
- Modify: `src/midlayer/service.ts`
- Test: `tests/midlayer.test.ts`

- [ ] Store active turn ids from backend runs.
- [ ] On user updates to active tasks, call steer instead of abort-and-restart when the backend runner supports steering.
- [ ] When an approval request arrives, send it through frontend `replyToBackendEvent` and gateway `sendMessage`.
- [ ] Handle user approval/decline as a task update for the MVP unless a dedicated approval decision parser is added later.

### Task 6: Verification

**Files:**
- Modify: `README.md`

- [ ] Update docs to describe app-server backend as the preferred backend path.
- [ ] Run `npm test`.
- [ ] Run `npm run check`.
- [ ] Run `npm run build`.
