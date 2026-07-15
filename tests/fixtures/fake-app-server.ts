import { JsonLineDecoder } from "../../src/bun/json-line-decoder";

const decoder = new JsonLineDecoder();
let initialized = false;
const accountType = process.argv.includes("--api-key") ? "apiKey" : "chatgpt";

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handle(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  const message = value as { id?: number; method?: string; params?: unknown };
  if (message.method === "initialize" && message.id !== undefined) {
    send({ id: message.id, result: { userAgent: "fake-app-server" } });
    return;
  }
  if (message.method === "initialized") {
    initialized = true;
    return;
  }
  if (message.method === "account/read" && message.id !== undefined) {
    send(
      initialized
        ? {
            id: message.id,
            result: {
              account: accountType === "chatgpt"
                ? { type: "chatgpt", planType: "test" }
                : { type: accountType },
              requiresOpenaiAuth: true,
            },
          }
        : { id: message.id, error: { code: -32000, message: "Not initialized" } },
    );
    return;
  }
  if (message.method === "account/rateLimits/read" && message.id !== undefined) {
    send({
      id: message.id,
      result: { rateLimits: { primary: { usedPercent: 25, resetsAt: 1234 } } },
    });
    return;
  }
  if (message.method === "thread/start" && message.id !== undefined) {
    const params = message.params as {
      approvalPolicy?: string;
      ephemeral?: boolean;
      sandbox?: string;
    };
    if (
      params.approvalPolicy !== "never" ||
      params.ephemeral !== true ||
      params.sandbox !== "read-only"
    ) {
      send({ id: message.id, error: { code: -32000, message: "Unsafe thread" } });
      return;
    }
    send({
      id: message.id,
      result: { thread: { id: "thread-test" }, model: "test-model" },
    });
    return;
  }
  if (message.method === "turn/start" && message.id !== undefined) {
    const params = message.params as { outputSchema?: unknown };
    if (!params.outputSchema) {
      send({ id: message.id, error: { code: -32000, message: "Missing schema" } });
      return;
    }
    const item = {
      type: "agentMessage",
      id: "message-test",
      text: JSON.stringify({ title: "Structured result" }),
      phase: "final_answer",
      memoryCitation: null,
    };
    send({
      id: message.id,
      result: { turn: { id: "turn-test", status: "inProgress", items: [] } },
    });
    send({
      method: "item/completed",
      params: { item, threadId: "thread-test", turnId: "turn-test", completedAtMs: 1 },
    });
    send({
      method: "turn/completed",
      params: {
        threadId: "thread-test",
        turn: { id: "turn-test", status: "completed", items: [item], error: null },
      },
    });
    return;
  }
  if (message.id !== undefined) {
    send({ id: message.id, error: { code: -32601, message: "Unknown method" } });
  }
}

const reader = Bun.stdin.stream().getReader();
try {
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    for (const message of decoder.push(value)) {
      handle(message);
    }
  }
} finally {
  reader.releaseLock();
}
