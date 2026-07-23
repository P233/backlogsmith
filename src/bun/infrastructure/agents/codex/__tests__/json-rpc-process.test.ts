import { afterEach, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { JsonRpcProcess } from "../../../../../../src/bun/infrastructure/agents/codex";

const fixture = fileURLToPath(new URL("./fixtures/fake-app-server.ts", import.meta.url));
let client: JsonRpcProcess | null = null;

afterEach(async () => {
  await client?.stop();
  client = null;
});

describe("JsonRpcProcess", () => {
  test("performs initialize and request/response over stdio JSONL", async () => {
    client = new JsonRpcProcess({ command: [process.execPath, fixture] });
    await client.start();
    await expect(
      client.request("initialize", {
        clientInfo: { name: "test", title: "Test", version: "0.0.0" },
      }),
    ).resolves.toEqual({ userAgent: "fake-app-server" });
    client.notify("initialized", {});
    await expect(client.request("account/read", { refreshToken: false })).resolves.toEqual({
      account: { type: "chatgpt", planType: "test" },
      requiresOpenaiAuth: true,
    });
  });

  test("preserves App Server error context", async () => {
    client = new JsonRpcProcess({ command: [process.execPath, fixture] });
    await client.start();
    await expect(client.request("missing", {})).rejects.toThrow("Unknown method (-32601)");
  });
});
