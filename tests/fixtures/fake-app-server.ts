import { JsonLineDecoder } from "../../src/bun/json-line-decoder";

const decoder = new JsonLineDecoder();
let initialized = false;
const accountType = process.argv.includes("--api-key") ? "apiKey" : "chatgpt";
let threadMode: "planning" | "workspace" = "planning";
const slowWorkspace = process.argv.includes("--slow-workspace");
let pendingWorkspaceTurn = false;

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
  if (message.method === "thread/list" && message.id !== undefined) {
    const params = message.params as { archived?: boolean; cursor?: string | null };
    send({
      id: message.id,
      result: {
        data: params.archived
          ? [{
              cwd: "/repo-archived",
              updatedAt: 10,
              recencyAt: null,
              gitInfo: { originUrl: null },
            }]
          : params.cursor
            ? [{
                cwd: "/repo-two",
                updatedAt: 20,
                recencyAt: 25,
                gitInfo: { originUrl: "git@example.com:repo-two.git" },
              }]
            : [{
                cwd: "/repo-one",
                updatedAt: 30,
                recencyAt: 35,
                gitInfo: { originUrl: "git@example.com:repo-one.git" },
              }],
        nextCursor: params.archived || params.cursor ? null : "next-page",
      },
    });
    return;
  }
  if (message.method === "thread/start" && message.id !== undefined) {
    const params = message.params as {
      approvalPolicy?: string;
      developerInstructions?: string;
      ephemeral?: boolean;
      model?: string;
      sandbox?: string;
    };
    const isPlanning = params.ephemeral === true && params.sandbox === "read-only";
    const isWorkspace =
      params.ephemeral === false &&
      params.sandbox === "workspace-write" &&
      params.developerInstructions?.includes("leave the validated changes uncommitted") === true &&
      params.developerInstructions.includes("never commit, push, or merge");
    if (
      params.approvalPolicy !== "never" ||
      params.model !== "gpt-5.3-codex-spark" ||
      (!isPlanning && !isWorkspace)
    ) {
      send({ id: message.id, error: { code: -32000, message: "Unsafe thread" } });
      return;
    }
    threadMode = isWorkspace ? "workspace" : "planning";
    send({
      id: message.id,
      result: { thread: { id: `thread-${threadMode}` }, model: params.model },
    });
    return;
  }
  if (message.method === "turn/start" && message.id !== undefined) {
    const params = message.params as {
      input?: Array<{ text?: string }>;
      outputSchema?: unknown;
    };
    if (threadMode === "planning" && !params.outputSchema) {
      send({ id: message.id, error: { code: -32000, message: "Missing schema" } });
      return;
    }
    if (threadMode === "workspace" && !params.input?.[0]?.text) {
      send({ id: message.id, error: { code: -32000, message: "Missing prompt" } });
      return;
    }
    const item = {
      type: "agentMessage",
      id: "message-test",
      text: threadMode === "planning"
        ? JSON.stringify({ title: "Structured result" })
        : "Implemented the approved plan items and ran tests.",
      phase: "final_answer",
      memoryCitation: null,
    };
    send({
      id: message.id,
      result: { turn: { id: `turn-${threadMode}`, status: "inProgress", items: [] } },
    });
    if (threadMode === "workspace" && slowWorkspace) {
      pendingWorkspaceTurn = true;
      return;
    }
    send({
      method: "item/completed",
      params: {
        item,
        threadId: `thread-${threadMode}`,
        turnId: `turn-${threadMode}`,
        completedAtMs: 1,
      },
    });
    send({
      method: "turn/completed",
      params: {
        threadId: `thread-${threadMode}`,
        turn: {
          id: `turn-${threadMode}`,
          status: "completed",
          items: [item],
          error: null,
        },
      },
    });
    return;
  }
  if (message.method === "turn/interrupt" && message.id !== undefined) {
    const params = message.params as { threadId?: string; turnId?: string };
    if (
      !pendingWorkspaceTurn ||
      params.threadId !== "thread-workspace" ||
      params.turnId !== "turn-workspace"
    ) {
      send({ id: message.id, error: { code: -32000, message: "Turn is not active" } });
      return;
    }
    pendingWorkspaceTurn = false;
    send({ id: message.id, result: {} });
    send({
      method: "turn/completed",
      params: {
        threadId: "thread-workspace",
        turn: {
          id: "turn-workspace",
          status: "interrupted",
          items: [],
          error: null,
        },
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
