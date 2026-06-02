# Naive Task Steering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Handofflow interrupt a running Codex backend task when the frontend adds an update, then continue that same task in the same Codex session.

**Architecture:** The midlayer owns running backend controllers per task. Backend runners accept an abort signal and return/persist Codex thread IDs so each task can resume the same session. Frontend task state exposes the backend session ID so the frontend agent can associate tasks with Codex sessions.

**Tech Stack:** TypeScript, Vitest, `@openai/codex-sdk`.

---

### Task 1: Add Cancellable Backend Runs

**Files:**
- Modify: `src/types.ts`
- Modify: `src/midlayer/service.ts`
- Test: `tests/midlayer.test.ts`

- [ ] Write a failing test where an `update_task` decision arrives while a task is running.
- [ ] Verify the test fails because the old backend run is not cancelled and a competing run starts.
- [ ] Extend `BackendRunRequest` with an optional `AbortSignal`.
- [ ] Track `AbortController` instances per task in `HandofflowService`.
- [ ] When updating a running task, abort the old run and start a new run with the same task context.
- [ ] Ignore stale completion/failure events from aborted runs when a newer active run exists.
- [ ] Run `npm test -- tests/midlayer.test.ts`.

### Task 2: Persist and Expose Task Codex Session IDs

**Files:**
- Modify: `src/backends/codex-sdk-runner.ts`
- Modify: `src/midlayer/frontend-workspace.ts`
- Test: `tests/codex-adapters.test.ts`
- Test: `tests/frontend-workspace.test.ts`

- [ ] Write a failing runner test proving `thread.id` is used when the turn result does not contain a thread ID.
- [ ] Write a failing frontend workspace test proving `backendThreadId` is written to `task-index.json`.
- [ ] Update `CodexSdkRunner` to pass the abort signal to `thread.run`.
- [ ] Update `CodexSdkRunner` to extract session ID from `thread.id` after a run.
- [ ] Update frontend workspace sync to include the stored backend session ID.
- [ ] Run `npm test -- tests/codex-adapters.test.ts tests/frontend-workspace.test.ts`.

### Task 3: Verify Whole Project

**Files:**
- Existing project files only.

- [ ] Run `npm test`.
- [ ] Run `npm run check`.
- [ ] Run `npm run build`.
