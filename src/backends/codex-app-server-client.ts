import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { createInterface } from "node:readline";

export type JsonRpcTransport = {
  send(message: unknown): void;
  onReceive(callback: (message: unknown) => void): void;
  close?: () => void;
};

export type JsonRpcMessage = {
  id?: number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message?: string };
};

export type AppServerClientLike = {
  initialize(): Promise<void>;
  request(method: string, params?: unknown): Promise<unknown>;
  respond(id: number, result: unknown): void;
  onNotification(handler: (message: JsonRpcMessage) => void): () => void;
  onServerRequest(handler: (message: JsonRpcMessage & { id: number; method: string }) => void): () => void;
};

type PendingRequest = {
  reject: (error: Error) => void;
  resolve: (value: unknown) => void;
};

export class CodexAppServerClient {
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly notificationHandlers = new Set<(message: JsonRpcMessage) => void>();
  private readonly serverRequestHandlers = new Set<(message: JsonRpcMessage & { id: number; method: string }) => void>();
  private initialized = false;

  constructor(private readonly options: { transport: JsonRpcTransport }) {
    options.transport.onReceive((message) => this.handleMessage(message));
  }

  static spawn(command = "codex", args: string[] = ["app-server"]): CodexAppServerClient {
    return new CodexAppServerClient({ transport: new ProcessJsonRpcTransport(command, args) });
  }

  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.request("initialize", {
      clientInfo: {
        name: "handofflow",
        title: "Handofflow",
        version: "0.1.0"
      },
      capabilities: {
        experimentalApi: true
      }
    });
    this.notify("initialized", {});
    this.initialized = true;
  }

  request(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    this.options.transport.send({ id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  notify(method: string, params?: unknown): void {
    this.options.transport.send({ method, params });
  }

  respond(id: number, result: unknown): void {
    this.options.transport.send({ id, result });
  }

  onNotification(handler: (message: JsonRpcMessage) => void): () => void {
    this.notificationHandlers.add(handler);
    return () => this.notificationHandlers.delete(handler);
  }

  onServerRequest(handler: (message: JsonRpcMessage & { id: number; method: string }) => void): () => void {
    this.serverRequestHandlers.add(handler);
    return () => this.serverRequestHandlers.delete(handler);
  }

  close(): void {
    this.options.transport.close?.();
  }

  private handleMessage(raw: unknown): void {
    if (!isRecord(raw)) {
      return;
    }
    const message = raw as JsonRpcMessage;
    if (typeof message.id === "number" && message.method === undefined) {
      const pending = this.pending.get(message.id);
      if (pending === undefined) {
        return;
      }
      this.pending.delete(message.id);
      if (message.error !== undefined) {
        pending.reject(new Error(message.error.message ?? "JSON-RPC request failed"));
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    if (typeof message.id === "number" && typeof message.method === "string") {
      for (const handler of this.serverRequestHandlers) {
        handler(message as JsonRpcMessage & { id: number; method: string });
      }
      return;
    }
    if (typeof message.method === "string") {
      for (const handler of this.notificationHandlers) {
        handler(message);
      }
    }
  }
}

class ProcessJsonRpcTransport implements JsonRpcTransport {
  private readonly process: ChildProcessByStdio<Writable, Readable, null>;

  constructor(command: string, args: string[]) {
    this.process = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
  }

  send(message: unknown): void {
    this.process.stdin.write(`${JSON.stringify(message)}\n`);
  }

  onReceive(callback: (message: unknown) => void): void {
    const rl = createInterface({ input: this.process.stdout });
    rl.on("line", (line) => {
      callback(JSON.parse(line));
    });
  }

  close(): void {
    this.process.kill();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
