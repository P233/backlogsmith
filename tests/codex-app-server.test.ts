import { afterEach, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { CodexAppServerClient } from "../src/bun/codex";

const fixture = fileURLToPath(new URL("./fixtures/fake-app-server.ts", import.meta.url));
let client: CodexAppServerClient | null = null;

afterEach(async () => {
  await client?.stop();
  client = null;
});

describe("CodexAppServerClient", () => {
  test("shares authentication and completes a structured read-only turn", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    await expect(client.connect("fake-codex")).resolves.toEqual({
      accountType: "chatgpt",
      planType: "test",
      requiresOpenaiAuth: true,
      usedPercent: 25,
      resetsAt: 1234,
    });
    await expect(
      client.generateStructuredTurn("fake-codex", "/tmp", "Plan these tasks", {
        type: "object",
      }),
    ).resolves.toEqual({
      threadId: "thread-test",
      model: "test-model",
      output: { title: "Structured result" },
    });
  });

  test("refuses API-billed authentication for planning", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture, "--api-key"]);
    await expect(
      client.generateStructuredTurn("fake-codex", "/tmp", "Plan these tasks", {
        type: "object",
      }),
    ).rejects.toThrow("requires ChatGPT-backed Codex authentication");
  });
});
