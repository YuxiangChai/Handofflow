import { describe, expect, it } from "vitest";
import { CodexAppServerClient } from "../src/backends/codex-app-server-client.js";

describe("CodexAppServerClient", () => {
  it("correlates JSON-RPC responses by request id", async () => {
    const transport = new FakeTransport();
    const client = new CodexAppServerClient({ transport });

    const pending = client.request("thread/start", { model: "gpt-5.5" });
    transport.receive({ id: 1, result: { thread: { id: "thread-1" } } });

    await expect(pending).resolves.toEqual({ thread: { id: "thread-1" } });
    expect(transport.sent).toEqual([
      { id: 1, method: "thread/start", params: { model: "gpt-5.5" } }
    ]);
  });

  it("emits server requests and responds with a decision", async () => {
    const transport = new FakeTransport();
    const client = new CodexAppServerClient({ transport });
    const seen: unknown[] = [];
    client.onServerRequest((request) => {
      seen.push(request);
      client.respond(request.id, { decision: "decline" });
    });

    transport.receive({
      id: 7,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "item-1",
        command: "npm install"
      }
    });

    expect(seen).toHaveLength(1);
    expect(transport.sent).toEqual([{ id: 7, result: { decision: "decline" } }]);
  });

  it("emits notifications to subscribers", () => {
    const transport = new FakeTransport();
    const client = new CodexAppServerClient({ transport });
    const seen: unknown[] = [];
    client.onNotification((notification) => {
      seen.push(notification);
    });

    transport.receive({
      method: "turn/completed",
      params: {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" }
      }
    });

    expect(seen).toEqual([
      {
        method: "turn/completed",
        params: {
          threadId: "thread-1",
          turn: { id: "turn-1", status: "completed" }
        }
      }
    ]);
  });
});

class FakeTransport {
  readonly sent: unknown[] = [];
  private onMessage?: (message: unknown) => void;

  send(message: unknown): void {
    this.sent.push(message);
  }

  onReceive(callback: (message: unknown) => void): void {
    this.onMessage = callback;
  }

  receive(message: unknown): void {
    this.onMessage?.(message);
  }
}
