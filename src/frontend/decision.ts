import type { FrontendDecision } from "../types.js";

export function parseFrontendDecision(output: string): FrontendDecision {
  const jsonText = extractJsonObject(output);
  if (jsonText === null) {
    return { action: "reply", message: output.trim() };
  }

  try {
    return normalizeDecision(JSON.parse(jsonText));
  } catch {
    return { action: "reply", message: output.trim() };
  }
}

function normalizeDecision(value: unknown): FrontendDecision {
  if (!isRecord(value) || typeof value.action !== "string") {
    throw new Error("Invalid frontend decision");
  }

  if (value.action === "reply") {
    return {
      action: "reply",
      message: stringValue(value.message)
    };
  }
  if (value.action === "ask_clarification") {
    return {
      action: "ask_clarification",
      message: stringValue(value.message),
      candidateTaskIds: Array.isArray(value.candidateTaskIds)
        ? value.candidateTaskIds.filter((item): item is string => typeof item === "string")
        : undefined
    };
  }
  if (value.action === "add_task") {
    const task = normalizeAddTaskPayload(value);
    return {
      action: "add_task",
      message: optionalString(value.message) ?? `Got it. I started task: ${task.title}. You can keep messaging me.`,
      task
    };
  }
  if (value.action === "update_task") {
    return {
      action: "update_task",
      message: stringValue(value.message),
      taskId: stringValue(value.taskId),
      update: stringValue(value.update)
    };
  }

  throw new Error("Unknown frontend decision action");
}

function extractJsonObject(output: string): string | null {
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }
  return output.slice(start, end + 1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeAddTaskPayload(value: Record<string, unknown>): FrontendDecision & { action: "add_task" } extends infer T
  ? T extends { task: infer U }
    ? U
    : never
  : never {
  const payload = isRecord(value.task) ? value.task : value;
  return {
    title: stringValue(payload.title),
    description: stringValue(payload.description),
    backend: payload.backend === "codex" ? "codex" : undefined,
    workingDirectory: optionalString(payload.workingDirectory)
  };
}

function stringValue(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Expected string");
  }
  return value;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
