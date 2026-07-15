import { JsonLineDecoder } from "../../src/bun/json-line-decoder";

const decoder = new JsonLineDecoder();
let initialized = false;

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handle(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  const message = value as { id?: number; method?: string };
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
              account: { type: "chatgpt", planType: "test" },
              requiresOpenaiAuth: true,
            },
          }
        : { id: message.id, error: { code: -32000, message: "Not initialized" } },
    );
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
