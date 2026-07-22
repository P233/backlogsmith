import { JsonLineDecoder } from "../../src/bun/json-line-decoder";

const decoder = new JsonLineDecoder();
const ANALYSIS_MODEL = "gpt-5.3-codex-spark";
const ANALYSIS_EFFORT = "xhigh";
const EXECUTION_MODEL = "gpt-5.6-sol";
const EXECUTION_EFFORT = "high";
let initialized = false;
const accountType = process.argv.includes("--api-key") ? "apiKey" : "chatgpt";
let threadMode: "consultation" | "planning" | "presentation" | "review" | "workspace" =
  "planning";
let currentThreadId = "thread-planning";
const slowWorkspace = process.argv.includes("--slow-workspace");
const slowReview = process.argv.includes("--slow-review");
const delayedInitialize = process.argv.includes("--delayed-initialize");
const completionOnTerminate = process.argv.includes("--completion-on-terminate");
const delayedWorkspaceStart = process.argv.includes("--delayed-workspace-start");
const rejectRepeatedModelList = process.argv.includes("--reject-repeated-model-list");
const repeatThreadCursor = process.argv.includes("--repeat-thread-cursor");
const unconfirmedWorkspaceStart = process.argv.includes(
  "--unconfirmed-workspace-start",
);
let pendingWorkspaceTurn = false;
let pendingReviewTurn = false;
let modelListCount = 0;
let workspaceTurnCount = 0;
const recordedTurns = new Map<string, unknown[]>();

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

if (completionOnTerminate) {
  process.on("SIGTERM", () => {
    send({
      method: "turn/completed",
      params: {
        threadId: "thread-stale-session",
        turn: {
          id: "turn-stale-session",
          status: "completed",
          items: [],
          error: null,
        },
      },
    });
    setTimeout(() => process.exit(0), 5);
  });
}

function handle(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  const message = value as { id?: number; method?: string; params?: unknown };
  if (message.method === "initialize" && message.id !== undefined) {
    const respond = () =>
      send({ id: message.id, result: { userAgent: "fake-app-server" } });
    if (delayedInitialize) {
      setTimeout(respond, 50);
    } else {
      respond();
    }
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
  if (message.method === "model/list" && message.id !== undefined) {
    modelListCount += 1;
    if (rejectRepeatedModelList && modelListCount > 1) {
      send({ id: message.id, error: { code: -32000, message: "Repeated model list" } });
      return;
    }
    const params = message.params as { includeHidden?: boolean };
    if (params.includeHidden !== false) {
      send({ id: message.id, error: { code: -32000, message: "Hidden models requested" } });
      return;
    }
    send({
      id: message.id,
      result: {
        data: [
          {
            id: EXECUTION_MODEL,
            model: EXECUTION_MODEL,
            displayName: "GPT-5.6 Sol",
            description: "Flagship coding model",
            hidden: false,
            supportedReasoningEfforts: [
              { reasoningEffort: "medium", description: "Balanced reasoning" },
              { reasoningEffort: EXECUTION_EFFORT, description: "Deeper reasoning" },
            ],
            defaultReasoningEffort: "medium",
            isDefault: true,
          },
          {
            id: "gpt-5.6-terra",
            model: "gpt-5.6-terra",
            displayName: "GPT-5.6 Terra",
            description: "Balanced coding model",
            hidden: false,
            supportedReasoningEfforts: [
              { reasoningEffort: "low", description: "Faster reasoning" },
              { reasoningEffort: "medium", description: "Balanced reasoning" },
            ],
            defaultReasoningEffort: "medium",
            isDefault: false,
          },
        ],
        nextCursor: null,
      },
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
        nextCursor: repeatThreadCursor
          ? "repeat-page"
          : params.archived || params.cursor
            ? null
            : "next-page",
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
    const isReview =
      params.ephemeral === true &&
      params.sandbox === "read-only" &&
      params.developerInstructions?.includes("independent acceptance reviewer") === true &&
      params.developerInstructions.includes("never modify files");
    const isPlanning =
      params.ephemeral === true &&
      params.sandbox === "read-only" &&
      !isReview;
    const isWorkspace =
      params.ephemeral === false &&
      params.sandbox === "workspace-write" &&
      params.developerInstructions?.includes("leave the Git index unchanged") === true &&
      params.developerInstructions.includes("never stage, unstage, commit, push, or merge");
    const isConsultation =
      params.ephemeral === false &&
      params.sandbox === "read-only" &&
      params.developerInstructions?.includes("strictly read-only consultation") === true &&
      params.developerInstructions.includes("never modify files or create commits");
    if (
      params.approvalPolicy !== "never" ||
      params.model !== (isWorkspace ? EXECUTION_MODEL : ANALYSIS_MODEL) ||
      (!isPlanning && !isReview && !isWorkspace && !isConsultation)
    ) {
      send({ id: message.id, error: { code: -32000, message: "Unsafe thread" } });
      return;
    }
    threadMode = isWorkspace
      ? "workspace"
      : isReview
        ? "review"
        : isConsultation
          ? "consultation"
          : "planning";
    currentThreadId = `thread-${threadMode}`;
    send({
      id: message.id,
      result: { thread: { id: currentThreadId }, model: params.model },
    });
    return;
  }
  if (message.method === "thread/resume" && message.id !== undefined) {
    const params = message.params as {
      approvalPolicy?: string;
      cwd?: string;
      developerInstructions?: string;
      model?: string;
      sandbox?: string;
      threadId?: string;
    };
    const isWorkspaceResume =
      params.threadId === "thread-workspace" &&
      params.sandbox === "workspace-write" &&
      params.developerInstructions?.includes("existing approved package") === true;
    const isConsultationResume =
      (params.threadId === "thread-consultation" ||
        params.threadId === "thread-workspace") &&
      params.sandbox === "read-only" &&
      params.developerInstructions?.includes("repository consultation") === true;
    const isPresentationResume =
      params.threadId === "thread-workspace" &&
      params.sandbox === "read-only" &&
      params.developerInstructions?.includes(
        "presenting a BacklogSmith execution record",
      ) === true;
    const isWorkspaceRestore =
      params.threadId === "thread-workspace" &&
      params.sandbox === "workspace-write" &&
      params.developerInstructions?.includes(
        "approved this dispatch into a managed worktree",
      ) === true;
    if (
      !params.threadId ||
      params.model !== (
        isWorkspaceResume || isPresentationResume || isWorkspaceRestore
          ? EXECUTION_MODEL
          : ANALYSIS_MODEL
      ) ||
      params.cwd !== "/repo" ||
      params.approvalPolicy !== "never" ||
      (!isWorkspaceResume &&
        !isConsultationResume &&
        !isPresentationResume &&
        !isWorkspaceRestore)
    ) {
      send({ id: message.id, error: { code: -32000, message: "Unsafe resume" } });
      return;
    }
    threadMode = isWorkspaceResume || isWorkspaceRestore
      ? "workspace"
      : isPresentationResume
        ? "presentation"
        : "consultation";
    currentThreadId = params.threadId;
    send({
      id: message.id,
      result: {
        thread: { id: params.threadId },
        model: params.model,
      },
    });
    return;
  }
  if (message.method === "thread/read" && message.id !== undefined) {
    const params = message.params as { threadId?: string };
    send({
      id: message.id,
      result: {
        thread: {
          id: params.threadId,
          turns: recordedTurns.get(params.threadId ?? "") ?? [],
        },
      },
    });
    return;
  }
  if (message.method === "turn/start" && message.id !== undefined) {
    const params = message.params as {
      clientUserMessageId?: string;
      input?: Array<{ text?: string }>;
      outputSchema?: unknown;
      effort?: string;
      sandboxPolicy?: {
        excludeSlashTmp?: boolean;
        excludeTmpdirEnvVar?: boolean;
        networkAccess?: boolean;
        type?: string;
        writableRoots?: string[];
      };
    };
    if (threadMode === "planning" && !params.outputSchema) {
      send({ id: message.id, error: { code: -32000, message: "Missing schema" } });
      return;
    }
    if (threadMode === "workspace" && !params.input?.[0]?.text) {
      send({ id: message.id, error: { code: -32000, message: "Missing prompt" } });
      return;
    }
    const expectedEffort = threadMode === "workspace" || threadMode === "presentation"
      ? EXECUTION_EFFORT
      : ANALYSIS_EFFORT;
    if (params.effort !== expectedEffort) {
      send({ id: message.id, error: { code: -32000, message: "Wrong effort" } });
      return;
    }
    if (
      threadMode === "workspace" &&
      (
        params.sandboxPolicy?.type !== "workspaceWrite" ||
        params.sandboxPolicy.networkAccess !== false ||
        params.sandboxPolicy.excludeTmpdirEnvVar !== false ||
        params.sandboxPolicy.excludeSlashTmp !== false ||
        !params.sandboxPolicy.writableRoots?.includes("/repo") ||
        params.sandboxPolicy.writableRoots.length < 2
      )
    ) {
      send({
        id: message.id,
        error: { code: -32000, message: "Missing workspace cache policy" },
      });
      return;
    }
    if (threadMode === "workspace") {
      workspaceTurnCount += 1;
    }
    if (threadMode === "workspace" && unconfirmedWorkspaceStart) {
      return;
    }
    const turnId = threadMode === "workspace" && workspaceTurnCount > 1
      ? `turn-workspace-${workspaceTurnCount}`
      : `turn-${threadMode}`;
    const item = {
      type: "agentMessage",
      id: `message-${turnId}`,
      text: threadMode === "planning"
        ? JSON.stringify({ title: "Structured result" })
        : threadMode === "review"
          ? JSON.stringify({ summary: "Independent review result" })
          : threadMode === "consultation"
            ? JSON.stringify({
                answer: "The repository supports a separate consultation flow.",
                evidence: [],
                options: [],
                recommendation: "Keep consultation read-only.",
                openQuestions: [],
                proposedTasks: [],
              })
            : threadMode === "presentation"
              ? params.input?.[0]?.text?.replace(
                  "Copy the preformatted Markdown report after this line verbatim.\n\n",
                  "",
                ) ?? ""
              : "Implemented the approved plan items and ran tests.",
      phase: "final_answer",
      memoryCitation: null,
    };
    if (threadMode === "workspace" && delayedWorkspaceStart) {
      const userMessage = {
        type: "userMessage",
        id: `user-${turnId}`,
        clientId: params.clientUserMessageId ?? null,
        content: params.input ?? [],
      };
      const commandItem = {
        type: "commandExecution",
        id: `command-${turnId}`,
        command: "bun test",
        cwd: "/repo",
        status: "completed",
        commandActions: [],
        aggregatedOutput: "test output",
        exitCode: 0,
        durationMs: 125,
      };
      const completedTurn = {
        id: turnId,
        status: "completed",
        items: [userMessage, commandItem, item],
        error: null,
      };
      recordedTurns.set(currentThreadId, [completedTurn]);
      send({
        method: "turn/started",
        params: {
          threadId: currentThreadId,
          turn: {
            id: turnId,
            status: "inProgress",
            items: [userMessage],
          },
        },
      });
      send({
        method: "item/started",
        params: {
          item: { ...commandItem, status: "inProgress" },
          threadId: currentThreadId,
          turnId,
          startedAtMs: 1,
        },
      });
      send({
        method: "turn/plan/updated",
        params: {
          threadId: currentThreadId,
          turnId,
          explanation: "Running focused validation.",
          plan: [{ step: "Run focused tests", status: "inProgress" }],
        },
      });
      send({
        method: "item/completed",
        params: {
          item: commandItem,
          threadId: currentThreadId,
          turnId,
          completedAtMs: 2,
        },
      });
      setTimeout(() => {
        send({ id: message.id, result: { turn: completedTurn } });
      }, 50);
      send({
        method: "item/completed",
        params: {
          item,
          threadId: currentThreadId,
          turnId,
          completedAtMs: 1,
        },
      });
      send({
        method: "turn/completed",
        params: {
          threadId: currentThreadId,
          turn: completedTurn,
        },
      });
      return;
    }
    send({
      id: message.id,
      result: { turn: { id: turnId, status: "inProgress", items: [] } },
    });
    if (threadMode === "workspace" && slowWorkspace) {
      pendingWorkspaceTurn = true;
      return;
    }
    if (threadMode === "review" && slowReview) {
      pendingReviewTurn = true;
      return;
    }
    send({
      method: "item/completed",
      params: {
        item,
        threadId: currentThreadId,
        turnId,
        completedAtMs: 1,
      },
    });
    send({
      method: "turn/completed",
      params: {
        threadId: currentThreadId,
        turn: {
          id: turnId,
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
    const interruptsWorkspace = pendingWorkspaceTurn &&
      params.threadId === "thread-workspace" &&
      params.turnId === "turn-workspace";
    const interruptsReview = pendingReviewTurn &&
      params.threadId === "thread-review" &&
      params.turnId === "turn-review";
    if (!interruptsWorkspace && !interruptsReview) {
      send({ id: message.id, error: { code: -32000, message: "Turn is not active" } });
      return;
    }
    pendingWorkspaceTurn = interruptsWorkspace ? false : pendingWorkspaceTurn;
    pendingReviewTurn = interruptsReview ? false : pendingReviewTurn;
    send({ id: message.id, result: {} });
    send({
      method: "turn/completed",
      params: {
        threadId: params.threadId,
        turn: {
          id: params.turnId,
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
