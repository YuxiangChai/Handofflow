# Existing Folder Tasks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow Handofflow tasks to run backend Codex in a user-specified existing folder instead of always using a generated task workspace.

**Architecture:** Add optional `workingDirectory` to task creation and task persistence. The midlayer resolves and validates the directory, keeps task logs under `.handofflow/tasks/<id>/backend`, and passes the selected execution directory to Codex SDK via `workingDirectory`.

**Tech Stack:** TypeScript, Vitest, `@openai/codex-sdk` (`workingDirectory` thread option).

---

### Task 1: Extend Task Model and Parsing

**Files:**
- Modify: `src/types.ts`
- Modify: `src/frontend/decision.ts`
- Modify: `src/frontend/codex-controller.ts`
- Test: `tests/frontend-controller.test.ts`

- [ ] Write failing tests for nested and flat `add_task` decisions with `workingDirectory`.
- [ ] Add optional `workingDirectory` to `Task` and `FrontendDecision.add_task.task`.
- [ ] Normalize optional `workingDirectory` in the frontend decision parser.
- [ ] Update frontend routing prompt schema to mention `workingDirectory`.

### Task 2: Persist and Project Working Directory

**Files:**
- Modify: `src/midlayer/task-store.ts`
- Modify: `src/midlayer/frontend-workspace.ts`
- Test: `tests/task-store.test.ts`
- Test: `tests/frontend-workspace.test.ts`

- [ ] Write failing tests proving `workingDirectory` persists in `tasks.json`.
- [ ] Write failing tests proving `task-index.json` includes `workingDirectory`.
- [ ] Store the optional directory when tasks are created.

### Task 3: Run Backend in Existing Folder

**Files:**
- Modify: `src/midlayer/service.ts`
- Modify: `src/backends/codex-sdk-runner.ts`
- Test: `tests/midlayer.test.ts`
- Test: `tests/codex-adapters.test.ts`

- [ ] Write failing tests proving existing folders are used as `BackendRunRequest.workspacePath`.
- [ ] Keep logs in `.handofflow/tasks/<id>/backend/logs`.
- [ ] Validate that requested folders exist and are directories before starting Codex.
- [ ] Keep generated workspace behavior unchanged when no `workingDirectory` is provided.

### Task 4: Verify

- [ ] Run `npm test`.
- [ ] Run `npm run check`.
- [ ] Run `npm run build`.
