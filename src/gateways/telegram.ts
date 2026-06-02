type TelegramGatewayOptions = {
  allowedChatIds?: Set<string>;
  botToken: string;
  fetch?: typeof fetch;
  handleMessage: (input: {
    conversationId: string;
    userId: string;
    message: string;
  }) => Promise<string>;
  pollTimeoutSeconds?: number;
};

type TelegramUpdate = {
  update_id: number;
  message?: {
    text?: string;
    chat?: {
      id?: number | string;
    };
    from?: {
      id?: number | string;
    };
  };
};

type TelegramResponse<T> = {
  ok: boolean;
  result: T;
  description?: string;
};

export class TelegramPollingConflictError extends Error {
  constructor(description: string | undefined) {
    super(
      [
        "Another Telegram bot process is already polling this bot token.",
        "Stop the other Handofflow process or any other bot runner using the same token, then start again.",
        description === undefined ? undefined : `Telegram said: ${description}`
      ]
        .filter((line) => line !== undefined)
        .join(" ")
    );
    this.name = "TelegramPollingConflictError";
  }
}

export class TelegramGateway {
  private readonly allowedChatIds?: Set<string>;
  private readonly apiBase: string;
  private readonly fetch: typeof fetch;
  private readonly handleMessage: TelegramGatewayOptions["handleMessage"];
  private readonly pollTimeoutSeconds: number;
  private offset: number | undefined;

  constructor(options: TelegramGatewayOptions) {
    this.allowedChatIds = options.allowedChatIds;
    this.apiBase = `https://api.telegram.org/bot${options.botToken}`;
    this.fetch = options.fetch ?? fetch;
    this.handleMessage = options.handleMessage;
    this.pollTimeoutSeconds = options.pollTimeoutSeconds ?? 30;
  }

  async run(): Promise<void> {
    while (true) {
      await this.pollOnce();
    }
  }

  async pollOnce(): Promise<void> {
    let updates: TelegramUpdate[];
    try {
      updates = await this.post<TelegramUpdate[]>("getUpdates", {
        timeout: this.pollTimeoutSeconds,
        offset: this.offset
      });
    } catch (error) {
      if (isTransientNetworkError(error)) {
        return;
      }
      throw error;
    }
    for (const update of updates) {
      this.offset = update.update_id + 1;
      await this.handleUpdate(update);
    }
  }

  async sendMessage(conversationId: string, message: string): Promise<void> {
    const chatId = chatIdFromConversationId(conversationId);
    await this.sendTelegramMessage(chatId, message);
  }

  private async handleUpdate(update: TelegramUpdate): Promise<void> {
    const chatId = update.message?.chat?.id;
    const userId = update.message?.from?.id;
    const message = update.message?.text;
    if (chatId === undefined || userId === undefined || message === undefined) {
      return;
    }

    const chatIdText = String(chatId);
    if (this.allowedChatIds !== undefined && !this.allowedChatIds.has(chatIdText)) {
      return;
    }

    const reply = await this.handleMessage({
      conversationId: `telegram:${chatIdText}`,
      userId: `telegram:${String(userId)}`,
      message
    });
    await this.sendTelegramMessage(chatIdText, reply);
  }

  private async sendTelegramMessage(chatId: string, text: string): Promise<void> {
    await this.post("sendMessage", {
      chat_id: chatId,
      text
    });
  }

  private async post<T>(method: string, body: unknown): Promise<T> {
    const response = await this.fetch(`${this.apiBase}/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });
    const payload = (await response.json()) as TelegramResponse<T>;
    if (!response.ok || !payload.ok) {
      if (method === "getUpdates" && response.status === 409) {
        throw new TelegramPollingConflictError(payload.description);
      }
      throw new Error(payload.description ?? `Telegram API request failed: ${method}`);
    }
    return payload.result;
  }
}

function chatIdFromConversationId(conversationId: string): string {
  return conversationId.startsWith("telegram:") ? conversationId.slice("telegram:".length) : conversationId;
}

function isTransientNetworkError(error: unknown): boolean {
  const code = errorCode(error) ?? errorCode(errorCause(error));
  return code === "ETIMEDOUT" || code === "ECONNRESET" || code === "EAI_AGAIN";
}

function errorCause(error: unknown): unknown {
  return typeof error === "object" && error !== null && "cause" in error ? error.cause : undefined;
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}
