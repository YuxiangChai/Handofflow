# Frontend App-Server Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate the frontend Codex controller from `@openai/codex-sdk` to Codex app-server and remove SDK-only code from the codebase.

**Architecture:** Reuse `CodexAppServerClient` as the shared JSON-RPC transport. Keep the frontend controller separate from the backend runner, but make both speak app-server. The frontend controller owns one read-only app-server thread persisted in `.handofflow/frontend/session.json`; backend execution keeps separate task threads.

**Tech Stack:** TypeScript, Node.js, Codex app-server JSON-RPC, Vitest.

---

### Task 1: App-Server Frontend Controller Tests

**Files:**
- Modify: `tests/codex-adapters.test.ts`
- Modify: `src/frontend/codex-controller.ts`

- [ ] Write failing tests proving the frontend controller starts a read-only app-server thread, parses the final agent message, persists the thread ID, and resumes a persisted thread for later turns.
- [ ] Run `npm test -- tests/codex-adapters.test.ts` and verify the new tests fail because the controller still expects SDK `startThread` / `resumeThread`.
- [ ] Implement the app-server frontend controller with injected `AppServerClientLike`, `thread/start`, `turn/start`, `turn/completed`, and final agent message collection.
- [ ] Run `npm test -- tests/codex-adapters.test.ts` and verify the frontend controller tests pass.

### Task 2: Remove SDK Backend Adapter

**Files:**
- Delete: `src/backends/codex-sdk-runner.ts`
- Modify: `tests/codex-adapters.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`

- [ ] Delete SDK runner tests from `tests/codex-adapters.test.ts`.
- [ ] Delete `src/backends/codex-sdk-runner.ts`.
- [ ] Remove `@openai/codex-sdk` from dependencies with `npm uninstall @openai/codex-sdk`.
- [ ] Run `rg "@openai/codex-sdk|CodexSdkRunner|startThread|resumeThread" src tests package.json` and verify no SDK runtime references remain.

### Task 3: Docs And Verification

**Files:**
- Modify: `README.md`
- Modify: `docs/handofflow-design.md`

- [ ] Update docs to say both frontend and backend use Codex app-server.
- [ ] Run `npm test`.
- [ ] Run `npm run check`.
- [ ] Run `npm run build`.
- [ ] Do not commit unless the user explicitly asks.
