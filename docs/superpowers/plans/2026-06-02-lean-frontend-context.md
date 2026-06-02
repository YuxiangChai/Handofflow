# Lean Frontend Context Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Simplify Handofflow so frontend Codex owns chat history, while the midlayer stores only task state and session mappings.

**Architecture:** Remove conversation messages from the JSON task store and remove recent frontend event files. Keep `tasks.json` as the internal task database, keep `task-index.json` as a compact task board, and persist the frontend Codex thread ID in `.handofflow/frontend/session.json` so restarts can resume the frontend agent context.

**Tech Stack:** TypeScript, Vitest, `@openai/codex-sdk`.

---

### Task 1: Remove Conversation Storage

**Files:**
- Modify: `src/types.ts`
- Modify: `src/midlayer/task-store.ts`
- Modify: `src/midlayer/service.ts`
- Test: `tests/task-store.test.ts`
- Test: `tests/midlayer.test.ts`

- [ ] Write failing tests proving `tasks.json` has no `messages` key and the service no longer records user/assistant messages.
- [ ] Remove `ConversationMessage` and message APIs from the store.
- [ ] Update service logic to rely on frontend Codex thread context rather than duplicated stored messages.

### Task 2: Remove Recent Event Workspace Files

**Files:**
- Modify: `src/types.ts`
- Modify: `src/midlayer/frontend-workspace.ts`
- Modify: `src/frontend/codex-controller.ts`
- Delete: `templates/frontend-workspace/conversation.md`
- Delete: `templates/frontend-workspace/active-tasks.json`
- Test: `tests/frontend-workspace.test.ts`
- Test: `tests/frontend-controller.test.ts`

- [ ] Write failing tests proving `recent-events.jsonl` is no longer created or referenced.
- [ ] Keep `task-index.json` as the frontend-readable task projection.
- [ ] Simplify frontend routing prompt to mention only `task-index.json`.

### Task 3: Persist Frontend Codex Session

**Files:**
- Modify: `src/frontend/codex-controller.ts`
- Modify: `src/index.ts`
- Test: `tests/codex-adapters.test.ts`

- [ ] Write failing tests proving the frontend controller writes `session.json` after a thread run and resumes from it later.
- [ ] Add a `sessionPath` option to `CodexFrontendController`.
- [ ] Read/write `{ "threadId": "..." }` at `.handofflow/frontend/session.json`.
- [ ] Pass the session path from the CLI entrypoint.

### Task 4: Verify

- [ ] Run `npm test`.
- [ ] Run `npm run check`.
- [ ] Run `npm run build`.
