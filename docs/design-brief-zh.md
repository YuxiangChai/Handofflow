# Handofflow 简短设计文档

## 定位

Handofflow 是一个轻量级异步任务交接中间层。它不试图成为 OpenClaw、Hermes、Claude Code 或 Codex 这样的完整 Agent 系统，而是连接“用户聊天入口”和“后端执行 Agent”的控制层。

## 核心目标

用户可以通过 Telegram、CLI、网页聊天等入口正常聊天。当用户提出一个需要执行的任务时，前端模型判断是否需要交给后端 Agent。任务一旦创建，用户无需等待后端完成，可以继续聊天、补充需求或询问其他问题。后端完成后，结果再通过前端模型转述给用户。

## 系统结构

```text
用户 / Telegram / CLI
        ↓
前端模型 Frontend Agent
        ↓
Handofflow Midlayer
        ↓
后端 Agent
Codex / Claude Code / OpenClaw / OpenHands / 其他
```

## Midlayer 职责

1. **任务管理**：存储任务、状态、用户来源、上下文、补充需求、后端运行记录。
2. **异步调度**：当前端模型调用 `add_task` 后，Midlayer 创建任务并异步启动后端 Agent，不阻塞聊天。
3. **上下文维护**：记录任务与聊天会话之间的关系，使用户后续说“加到刚才那个任务里”时可以被正确关联。
4. **后端适配**：为不同执行系统提供统一接口，例如 Codex SDK、`codex exec`、Claude Code、OpenClaw、OpenHands。
5. **结果回流**：后端完成后，Midlayer 不直接面向用户说话，而是把结果交给前端模型，由前端模型用自然语言通知用户。

## 典型流程

```text
用户：帮我做一个网页
前端模型：判断这是任务，调用 add_task
Midlayer：创建 task-1，启动 Codex
前端模型：告诉用户任务已开始
用户：顺便加上深色模式
前端模型：判断这是 task-1 的补充信息
Midlayer：更新 task-1
Codex：完成任务
Midlayer：把结果交给前端模型
前端模型：通知用户任务完成并总结结果
```

## 设计原则

- Midlayer 是核心，不是简单消息转发器。
- 前端模型负责理解用户意图。
- Midlayer 负责状态、任务、异步执行和结果路由。
- 后端 Agent 只负责执行任务。
- 用户始终面对同一个聊天入口，不需要理解后端系统细节。

## MVP 范围

第一版可以只支持：

- 一个 CLI 或 Telegram 入口
- 一个前端模型
- 一个任务存储模块
- 一个 Codex 后端适配器
- 异步任务执行
- 后端完成后由前端模型通知用户

## 一句话总结

Handofflow 是一个轻量级 Agent 交接层，让聊天入口、任务状态和后端执行 Agent 解耦，使用户可以在自然对话中异步委托和更新任务。
