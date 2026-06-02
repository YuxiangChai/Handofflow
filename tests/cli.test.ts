import { describe, expect, it } from "vitest";
import { CliGateway } from "../src/gateways/cli.js";

describe("CliGateway", () => {
  it("prints assistant replies and exits", async () => {
    const output: string[] = [];
    const inputs = ["hello", "/quit"];
    const gateway = new CliGateway({
      readLine: async () => inputs.shift() ?? "/quit",
      write: (message) => output.push(message),
      handleMessage: async ({ message }) => `echo: ${message}`,
      conversationId: "cli",
      userId: "local",
      useColor: false
    });

    await gateway.run();

    expect(output).toEqual([
      "Handofflow CLI. Type /quit to exit.",
      "You > ",
      "",
      "------------------------------",
      "Assistant > echo: hello",
      "",
      "You > ",
      "Bye."
    ]);
  });
});
