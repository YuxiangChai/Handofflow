import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

type CliGatewayOptions = {
  readLine?: (prompt: string) => Promise<string>;
  write?: (message: string) => void;
  handleMessage: (input: {
    conversationId: string;
    userId: string;
    message: string;
  }) => Promise<string>;
  conversationId: string;
  userId: string;
  useColor?: boolean;
};

const RESET = "\x1b[0m";
const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const SEPARATOR = "------------------------------";

export class CliGateway {
  private readonly readLine: (prompt: string) => Promise<string>;
  private readonly write: (message: string) => void;
  private readonly handleMessage: CliGatewayOptions["handleMessage"];
  private readonly conversationId: string;
  private readonly userId: string;
  private readonly useColor: boolean;

  constructor(options: CliGatewayOptions) {
    this.readLine = options.readLine ?? defaultReadLine();
    this.write = options.write ?? ((message) => console.log(message));
    this.handleMessage = options.handleMessage;
    this.conversationId = options.conversationId;
    this.userId = options.userId;
    this.useColor = options.useColor ?? true;
  }

  async run(): Promise<void> {
    this.write("Handofflow CLI. Type /quit to exit.");
    while (true) {
      const prompt = `${this.speaker("You", CYAN)} > `;
      this.write(prompt);
      const message = (await this.readLine(prompt)).trim();
      if (message === "") {
        continue;
      }
      if (message === "/quit" || message === "/exit") {
        this.write("Bye.");
        return;
      }

      const reply = await this.handleMessage({
        conversationId: this.conversationId,
        userId: this.userId,
        message
      });
      this.write("");
      this.write(SEPARATOR);
      this.write(`${this.speaker("Assistant", GREEN)} > ${reply}`);
      this.write("");
    }
  }

  private speaker(label: string, color: string): string {
    if (!this.useColor) {
      return label;
    }
    return `${color}${label}${RESET}`;
  }
}

function defaultReadLine(): (prompt: string) => Promise<string> {
  const rl = createInterface({ input, output });
  return () => rl.question("");
}
