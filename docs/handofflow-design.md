# Handofflow Design Document

## 1. Project Summary

Handofflow is a lightweight asynchronous handoff layer between human-facing chat interfaces and backend execution agents.

The user should be able to communicate through a normal chat surface, such as a CLI, Telegram bot, Slack bot, Discord bot, or web chat. When the user asks for real work to be done, the frontend model decides whether to create or update a task. The midlayer stores that task, routes it to a backend agent such as OpenAI Codex, and later sends the backend result back through the frontend model so the user receives a natural assistant message.

Handofflow is not intended to become a full agent runtime like OpenClaw, Hermes, OpenHands, or Claude Code. Those systems can be backend executors. Handofflow focuses on the async handoff experience: conversation continuity, task state, backend routing, and result delivery.

## 2. Core Product Idea

Most agent chat experiences block while the backend agent works. Handofflow should make backend execution feel like delegating work to an assistant in a messaging app.

The user can say:

```text
Create a single-page website for my project.
```

The frontend model should understand this as a task, call a tool such as `add_task`, and tell the user:

```text
Got it. I started that as task-1. You can keep messaging me.
```

The user can continue:

```text
Actually make it dark mode too.
```

The frontend model should decide whether this is a normal chat message, a new task, or an update to an existing task. If it belongs to the active task, the midlayer records the update and routes it to the backend task thread when appropriate.

When the backend agent finishes, the midlayer should not speak to the user directly. Instead, it sends a backend completion event to the frontend model. The frontend model then writes the user-facing completion message:

```text
The website task is done. Codex created index.html and used a dark visual style.
```

## 3. Goals

- Provide a lightweight async task handoff layer for chat-based agent workflows.
- Keep the user in one continuous conversation even while backend agents are working.
- Let the frontend model decide when to create a task, update a task, ask a clarification question, or simply chat.
- Keep task state durable and inspectable.
- Support OpenAI Codex as the first backend execution agent.
- Use a backend adapter interface so other agents can be added later.
- Make the midlayer the central product, not just a message proxy.

## 4. Non-Goals

- Handofflow will not implement a full general-purpose agent runtime in the first version.
- Handofflow will not replace Codex, Claude Code, OpenClaw, OpenHands, or Hermes.
- Handofflow will not start with a complex web dashboard.
- Handofflow will not require users to manually run slash commands to trigger backend work.
- Handofflow will not expose backend implementation details to normal users.

## 5. Recommended Technical Direction

The long-term implementation should use TypeScript and Node.js.

Reasons:

- Codex app-server exposes an event-oriented JSON-RPC protocol that fits Handofflow's async handoff model.
- Handofflow needs async event handling, background task routing, and messaging gateways, which fit Node.js naturally.
- Telegram, Slack, Discord, and web socket ecosystems are strong in Node.js.
- TypeScript gives useful structure for task state, backend adapters, and event types.

Next.js is not recommended for the initial core system. Next.js is a React web application framework built on top of Node.js. It would be useful later for a dashboard, but Handofflow’s first implementation is a backend/control-plane project, not a web app.

Recommended initial stack:

```text
Runtime: Node.js 20+
Language: TypeScript
Package manager: npm or pnpm
Frontend controller: Codex app-server
Backend agent: Codex app-server
Storage: SQLite for MVP
Gateway MVP: CLI
Gateway next: Telegram
```

There are two viable frontend-controller options:

1. **Codex app-server frontend controller**: use a dedicated read-only Codex app-server thread as the frontend routing agent, so one local Codex install/login can control both conversation routing and backend execution.
2. **OpenAI Responses API frontend**: use a normal model API call with tools such as `add_task` and `update_task`.

The second option is attractive for local-first Handofflow because it avoids requiring a separate model API integration. However, it requires strict isolation so the frontend Codex thread does not directly execute user tasks.

## 6. High-Level Architecture

```text
User
  ↓
Gateway
CLI / Telegram / Slack / Web Chat
  ↓
Frontend Agent
Codex frontend controller or OpenAI model with tools
  ↓
Handofflow Midlayer
Task store / events / routing / async control
  ↓
Backend Agent Adapter
Codex app-server first, others later
```

The key boundary is between the frontend agent and the midlayer.

The frontend agent owns conversation understanding. The midlayer owns durable state and execution control. Backend agents own task execution.

## 7. Main Components

### 7.1 Gateway

The gateway receives user messages and sends assistant replies.

Initial gateways:

- CLI gateway for local development.
- Telegram gateway for real messaging usage.

Future gateways:

- Slack
- Discord
- Web chat

The gateway should not decide whether something is a task. It should pass user messages into the frontend agent and render the resulting messages.

### 7.2 Frontend Agent

The frontend agent is the conversational model that interacts with the user.

Responsibilities:

- Answer ordinary chat messages.
- Decide when user intent requires backend work.
- Call midlayer tools such as `add_task` or `update_task`.
- Ask clarification questions when task routing is ambiguous.
- Receive backend completion events from the midlayer.
- Convert backend events into natural user-facing messages.

The frontend agent should be tool-driven, not slash-command-driven. Users should not need to know commands such as `/run`.

The frontend agent can be implemented in either of two ways:

- **API model frontend**: an OpenAI Responses API call receives tools and returns tool calls or natural messages.
- **Codex frontend controller**: a dedicated Codex session receives each user message and returns a structured routing decision.

If Codex is used as the frontend controller, it must be treated as a controller, not a worker. Its instructions should explicitly say that it must not perform user tasks directly. It should only classify messages, call midlayer actions, ask clarification questions, or draft user-facing replies.

### 7.3 Midlayer

The midlayer is the core of Handofflow.

Responsibilities:

- Store conversations, tasks, task updates, backend runs, and backend events.
- Create tasks when the frontend model calls `add_task`.
- Attach follow-up user messages to existing tasks when the frontend model calls `update_task`.
- Start backend execution asynchronously.
- Track backend run status.
- Queue updates while backend work is active.
- Route completion events back to the frontend agent.
- Persist enough logs to debug backend behavior.

The midlayer should never directly speak to the user. It should emit events to the frontend agent, and the frontend agent should decide how to phrase them.

### 7.4 Task Store

The task store persists durable state.

MVP storage can be SQLite.

Core tables or collections:

```text
conversations
tasks
task_updates
backend_runs
events
```

A task should include:

```ts
type Task = {
  id: string;
  conversationId: string;
  userId: string;
  title: string;
  description: string;
  status: "pending" | "running" | "completed" | "failed" | "blocked";
  backend: "codex";
  workingDirectory?: string;
  activeRunId?: string;
  activeTurnId?: string;
  backendThreadId?: string;
  createdAt: string;
  updatedAt: string;
};
```

### 7.5 Backend Adapter

Backend agents should be hidden behind a common interface.

Initial backend:

- Codex app-server backend

Fallback backend:

- `codex exec` backend

Future backends:

- Claude Code
- OpenClaw
- OpenHands
- Hermes

Suggested interface:

```ts
export type BackendRunRequest = {
  taskId: string;
  workspacePath: string;
  logPath?: string;
  prompt: string;
  previousThreadId?: string;
};

export type BackendRunResult = {
  status: "completed" | "failed" | "blocked";
  threadId?: string;
  finalMessage?: string;
  artifacts?: string[];
  rawEvents?: unknown[];
};

export interface BackendRunner {
  start(request: BackendRunRequest): Promise<BackendRunHandle>;
}

export interface BackendRunHandle {
  runId: string;
  onEvent(handler: (event: BackendEvent) => void): void;
  cancel(): Promise<void>;
}
```

## 8. Codex Backend Design

The preferred Codex backend should use Codex app-server because it exposes thread start/resume, active turn steering, and approval/user-input requests through a JSON-RPC protocol.

Expected behavior:

- Start a Codex app-server thread for a new task.
- Run the initial task prompt.
- Store the Codex thread ID and active turn ID.
- If the user adds more requirements while the backend is running, steer the active turn instead of starting a duplicate run.
- If Codex requests approval, clarification, credentials, or other user input, store the pending approval and route a blocked/approval event through the frontend controller.
- Capture final message, events, changed files, and errors.

Conceptual flow:

```ts
const thread = await appServer.request("thread/start", { cwd });
const turn = await appServer.request("turn/start", { threadId: thread.id, input });
```

For follow-up updates:

```ts
await appServer.request("turn/steer", {
  threadId: task.backendThreadId,
  expectedTurnId: task.activeTurnId,
  input
});
```

The `codex exec` backend can remain as a future fallback adapter because it is easy to run and debug, but app-server is the main integration for async Handofflow behavior.

## 9. Codex Frontend Controller Option

Handofflow can use Codex not only as the backend executor, but also as the frontend controller.

This means one local Codex install/login can control the whole system:

```text
User message
  ↓
Gateway
  ↓
Frontend Codex session
  ↓
Structured routing decision
  ↓
Midlayer
  ↓
Backend Codex task session
```

The frontend Codex session and backend Codex sessions must be isolated. The frontend session should reason about intent and routing. Backend sessions should execute tasks.

### 9.1 Frontend Controller Responsibilities

The frontend Codex controller should:

- Decide whether a user message is ordinary chat, a new task, an update to an existing task, or a clarification.
- Produce structured decisions for the midlayer.
- Generate natural user-facing messages.
- Receive backend completion events and turn them into user-facing replies.
- Maintain lightweight conversation context.

It should not:

- Edit project files directly.
- Run backend task commands directly.
- Perform the user's requested task in the frontend workspace.
- Bypass the midlayer's task store.

### 9.2 Structured Output

The frontend Codex controller should return structured output, not free-form text only.

Example decision schema:

```ts
type FrontendDecision =
  | {
      action: "reply";
      message: string;
    }
  | {
      action: "add_task";
      message: string;
      task: {
        title: string;
        description: string;
        backend: "codex";
      };
    }
  | {
      action: "update_task";
      message: string;
      taskId: string;
      update: string;
    }
  | {
      action: "ask_clarification";
      message: string;
      candidateTaskIds?: string[];
    };
```

The midlayer consumes this decision, performs durable state changes, starts or updates backend runs, and sends the `message` back through the gateway.

### 9.3 Frontend Workspace Isolation

The frontend Codex controller should have its own workspace:

```text
.handofflow/
  frontend/
    session.json
    workspace/
      AGENTS.md
      task-index.json
```

The frontend workspace contains routing context only. It should not contain user project files, backend task workspaces, or duplicated chat transcripts. The frontend Codex session itself owns the conversation history, while `task-index.json` gives it a compact task board.

Suggested `AGENTS.md` for the frontend workspace:

```text
You are the Handofflow frontend controller.

Your job is to understand user messages and produce structured routing decisions.
Do not execute user tasks directly.
Do not edit backend task workspaces.
Do not run commands to complete the user's requested work.

Allowed responsibilities:
- reply to ordinary chat
- create a task decision
- update an existing task decision
- ask a clarification question
- turn backend completion events into user-facing messages

Backend work is performed only by separate backend Codex task sessions managed by Handofflow.
```

### 9.4 Task Workspace Isolation

Each backend task should get its own task directory:

```text
.handofflow/
  tasks/
    task-0001/
      backend/
        logs/
          request.md
          final-message.md
          raw-result.json
        workspace/
          AGENTS.md
```

The backend workspace is where Codex executes the task. For from-scratch tasks, Handofflow uses the generated `backend/workspace` folder. For existing-folder tasks, the task stores `workingDirectory` and Codex executes directly in that user-selected folder, while request/result logs still stay under `.handofflow/tasks/<task-id>/backend/logs`.

Suggested `AGENTS.md` for a backend task workspace:

```text
You are the backend execution agent for this Handofflow task.

Only work on the task described in request.md and updates.jsonl.
Do not talk directly to the user.
Write a concise final result for Handofflow.
If blocked, explain the blocker clearly.
```

### 9.5 Benefits

- One Codex install/login can power the whole system.
- The system can be local-first.
- No separate frontend model API key is required.
- Frontend and backend behavior both use Codex threads.
- The midlayer remains the authority for state and routing.

### 9.6 Risks

- Codex is action-oriented, so the frontend controller must be tightly constrained.
- Without structured output, frontend decisions may be hard to parse.
- Without workspace isolation, the frontend controller may accidentally perform backend work.
- Running frontend and backend through Codex may make debugging harder unless all events are persisted.

## 10. Frontend Tools

The frontend model should receive tools that map to midlayer actions.

Initial tools:

### `add_task`

Called when the user asks for backend work.

Arguments:

```ts
type AddTaskInput = {
  title: string;
  description: string;
  backend?: "codex";
  workingDirectory?: string;
};
```

### `update_task`

Called when the user adds information to an existing task.

Arguments:

```ts
type UpdateTaskInput = {
  taskId: string;
  update: string;
  urgency?: "normal" | "high";
};
```

### `get_task_status`

Optional tool for user questions such as “is it done yet?”

Arguments:

```ts
type GetTaskStatusInput = {
  taskId?: string;
};
```

The frontend model should not call these tools for ordinary chat.

If the frontend is implemented using the Responses API, these are normal model tools.

If the frontend is implemented using Codex, the same actions should be represented as structured decisions rather than direct API tool calls. The midlayer should expose the same conceptual operations either way:

```text
add_task
update_task
get_task_status
ask_clarification
reply
```

## 11. Async Task Lifecycle

Task lifecycle:

```text
pending
  ↓
running
  ↓
completed / failed / blocked
```

For an active task, follow-up user input may be:

- ordinary chat
- clarification for the task
- a new requirement for the task
- a separate new task

The frontend agent should decide which case applies. If uncertain, it should ask the user.

## 12. Completion Routing

Backend completion should flow through the frontend agent:

```text
Backend finishes
  ↓
Midlayer records backend event
  ↓
Midlayer sends event to frontend agent
  ↓
Frontend agent generates user-facing message
  ↓
Gateway sends message to user
```

This preserves the user illusion that they are talking to one assistant, not a pile of backend systems.

## 13. Telegram Behavior

Telegram is a strong first real gateway after CLI.

Expected behavior:

```text
User: build a small webpage for my project
Bot: Got it. I started task-1.

User: also make it dark mode
Bot: Added that to task-1.

Bot later: task-1 is done. Codex created index.html and summarized the change.
```

The Telegram gateway should only do transport work:

- receive message
- identify chat/user
- call Handofflow service
- send reply

It should not contain task logic.

## 14. Event Model

The midlayer should be event-oriented internally.

Useful event types:

```text
message.received
frontend.tool_called
task.created
task.updated
backend.run_started
backend.event_received
backend.run_completed
backend.run_failed
frontend.completion_message_created
gateway.message_sent
```

This makes debugging and replay much easier.

## 15. Persistence and Debugging

Every backend run should persist:

- input prompt
- backend thread ID
- raw backend events
- final backend message
- status
- error text
- artifact references

This is important because backend agents can make surprising choices. Handofflow should make it possible to inspect what happened after the fact.

## 16. Suggested TypeScript Project Structure

```text
src/
  index.ts
  config.ts

  gateways/
    cli.ts
    telegram.ts

  frontend/
    agent.ts
    codex-controller.ts
    prompts.ts
    tools.ts

  midlayer/
    task-service.ts
    task-store.ts
    event-store.ts
    completion-router.ts

  backends/
    types.ts
    codex-app-server-runner.ts
    codex-exec-runner.ts

  storage/
    sqlite.ts

tests/
  frontend/
  midlayer/
  backends/
  gateways/
```

Runtime data should be isolated under `.handofflow/`:

```text
.handofflow/
  frontend/
    workspace/
    runs/

  tasks/
    task-0001/
      task.json
      request.md
      updates.jsonl
      backend/
        workspace/
        runs/
      artifacts/

  db.sqlite
```

## 17. MVP Plan

### MVP 1: Local TypeScript CLI

- Node.js TypeScript project.
- CLI gateway.
- Frontend controller using either OpenAI Responses API tools or a dedicated Codex frontend session.
- SQLite task store.
- Codex app-server backend runner.
- Async task execution.
- Completion event routed back through frontend model.

### MVP 2: Telegram Gateway

- Telegram bot integration.
- Conversation ID mapped to Telegram chat ID.
- Async backend completion messages sent to the Telegram chat.

### MVP 3: Task Updates

- Add `update_task`.
- Support follow-up messages while Codex is running.
- Queue or apply updates to the Codex thread.

### MVP 4: Debuggability

- Store all backend events.
- Add simple CLI/admin command for inspecting task state and run logs.

## 18. Open Questions

- Should the frontend controller be Codex-first or Responses-API-first?
- Should task updates interrupt a running Codex thread, queue until completion, or start a follow-up run?
- Should each task get its own isolated workspace?
- Should Handofflow manage git worktrees, or should backend agents handle that?
- How much frontend model conversation history should be stored and replayed?
- Should completion messages be generated immediately, or should some completions wait for user activity?

## 19. Design Principle

Handofflow should stay small.

The project’s value is not building another large agent platform. The value is a clean, lightweight async handoff layer that lets normal messaging interfaces delegate work to powerful backend agents while preserving conversation continuity.
