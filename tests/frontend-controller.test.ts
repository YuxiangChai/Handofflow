import { describe, expect, it } from "vitest";
import { parseFrontendDecision } from "../src/frontend/decision.js";

describe("parseFrontendDecision", () => {
  it("extracts structured JSON decisions from Codex text", () => {
    const decision = parseFrontendDecision(`
      Here is the routing decision:
      {
        "action": "add_task",
        "message": "Started it.",
        "task": {
          "title": "Create HTML",
          "description": "Create a one-page HTML file.",
          "backend": "codex"
        }
      }
    `);

    expect(decision.action).toBe("add_task");
    if (decision.action === "add_task") {
      expect(decision.task.title).toBe("Create HTML");
    }
  });

  it("falls back to a chat reply when the output is not JSON", () => {
    const decision = parseFrontendDecision("Sure, I can chat about that.");

    expect(decision).toEqual({
      action: "reply",
      message: "Sure, I can chat about that."
    });
  });

  it("accepts flat add_task JSON returned by Codex frontend controller", () => {
    const decision = parseFrontendDecision(
      '{"action":"add_task","title":"Create simple Codex intro HTML","description":"Create a simple HTML page that introduces Codex."}'
    );

    expect(decision).toEqual({
      action: "add_task",
      message: "Got it. I started task: Create simple Codex intro HTML. You can keep messaging me.",
      task: {
        title: "Create simple Codex intro HTML",
        description: "Create a simple HTML page that introduces Codex.",
        backend: undefined
      }
    });
  });

  it("accepts workingDirectory in nested add_task JSON", () => {
    const decision = parseFrontendDecision(
      JSON.stringify({
        action: "add_task",
        message: "I will work in that folder.",
        task: {
          title: "Update README",
          description: "Update the README in the existing project.",
          backend: "codex",
          workingDirectory: "/Users/yuxiang/project"
        }
      })
    );

    expect(decision).toEqual({
      action: "add_task",
      message: "I will work in that folder.",
      task: {
        title: "Update README",
        description: "Update the README in the existing project.",
        backend: "codex",
        workingDirectory: "/Users/yuxiang/project"
      }
    });
  });

  it("accepts workingDirectory in flat add_task JSON", () => {
    const decision = parseFrontendDecision(
      '{"action":"add_task","title":"Update app","description":"Update the existing app.","workingDirectory":"./demo-app"}'
    );

    expect(decision).toEqual({
      action: "add_task",
      message: "Got it. I started task: Update app. You can keep messaging me.",
      task: {
        title: "Update app",
        description: "Update the existing app.",
        backend: undefined,
        workingDirectory: "./demo-app"
      }
    });
  });
});
