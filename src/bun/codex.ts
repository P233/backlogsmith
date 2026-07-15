import { JsonRpcProcess } from "./json-rpc-process";

export interface CodexCliResolution {
  command: string;
  source: "environment" | "path" | "chatgpt-app";
  version: string;
  warning: string | null;
}

interface CodexAccount {
  type?: string;
  planType?: string | null;
}

interface AccountReadResult {
  account?: CodexAccount | null;
  requiresOpenaiAuth?: boolean;
}

interface RateLimitWindow {
  usedPercent?: number;
  resetsAt?: number;
}

interface RateLimitsResult {
  rateLimits?: {
    primary?: RateLimitWindow | null;
  } | null;
}

export interface AppServerProbeResult {
  accountType: string;
  planType: string | null;
  requiresOpenaiAuth: boolean;
  usedPercent: number | null;
  resetsAt: number | null;
}

export interface StructuredTurnResult {
  threadId: string;
  model: string;
  output: unknown;
}

interface CodexCandidate {
  command: string;
  source: CodexCliResolution["source"];
  warning: string | null;
}

interface TurnCompletion {
  error: Error | null;
  text: string | null;
}

interface TurnWaiter {
  reject: (error: Error) => void;
  resolve: (text: string) => void;
  timeout: ReturnType<typeof setTimeout>;
}

const CHATGPT_MAC_CODEX = "/Applications/ChatGPT.app/Contents/Resources/codex";
const TURN_TIMEOUT_MS = 180_000;

async function readText(stream: ReadableStream<Uint8Array>): Promise<string> {
  return await new Response(stream).text();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function verifyCandidate(candidate: CodexCandidate): Promise<CodexCliResolution> {
  const child = Bun.spawn({
    cmd: [candidate.command, "--version"],
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    readText(child.stdout),
    readText(child.stderr),
  ]);
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `Exited with code ${exitCode}`);
  }
  const version = stdout.trim();
  if (!version) {
    throw new Error("Codex returned an empty version string");
  }
  return {
    command: candidate.command,
    source: candidate.source,
    version,
    warning: candidate.warning,
  };
}

export async function resolveCodexCli(): Promise<CodexCliResolution> {
  const candidates: CodexCandidate[] = [];
  const configuredPath = process.env.CODEX_PATH?.trim();
  if (configuredPath) {
    candidates.push({ command: configuredPath, source: "environment", warning: null });
  }

  const pathCommand = Bun.which("codex");
  if (pathCommand) {
    candidates.push({ command: pathCommand, source: "path", warning: null });
  }

  if (process.platform === "darwin" && (await Bun.file(CHATGPT_MAC_CODEX).exists())) {
    candidates.push({
      command: CHATGPT_MAC_CODEX,
      source: "chatgpt-app",
      warning: "Using the Codex binary bundled with ChatGPT; production should prefer a supported CLI installation.",
    });
  }

  const uniqueCandidates = candidates.filter(
    (candidate, index) =>
      candidates.findIndex((item) => item.command === candidate.command) === index,
  );
  const failures: string[] = [];
  for (const candidate of uniqueCandidates) {
    try {
      return await verifyCandidate(candidate);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${candidate.source}: ${message.slice(0, 240)}`);
    }
  }

  const detail = failures.length > 0 ? ` ${failures.join(" | ")}` : "";
  throw new Error(`No working Codex CLI installation was found.${detail}`);
}

function accountSummary(result: AccountReadResult): {
  accountType: string;
  planType: string | null;
  requiresOpenaiAuth: boolean;
} {
  return {
    accountType: result.account?.type ?? "none",
    planType: result.account?.planType ?? null,
    requiresOpenaiAuth: result.requiresOpenaiAuth ?? false,
  };
}

function agentMessagesFromTurn(turn: Record<string, unknown>): string[] {
  if (!Array.isArray(turn.items)) {
    return [];
  }
  return turn.items.flatMap((item) =>
    isRecord(item) && item.type === "agentMessage" && typeof item.text === "string"
      ? [item.text]
      : [],
  );
}

export class CodexAppServerClient {
  private client: JsonRpcProcess | null = null;
  private clientCommand: string | null = null;
  private connectionPromise: Promise<void> | null = null;
  private readonly completedTurns = new Map<string, TurnCompletion>();
  private readonly turnMessages = new Map<string, string[]>();
  private readonly turnWaiters = new Map<string, TurnWaiter>();

  constructor(
    private readonly appServerCommand: (command: string) => string[] = (command) => [
      command,
      "app-server",
      "--stdio",
    ],
  ) {}

  async connect(command: string): Promise<AppServerProbeResult> {
    await this.ensureClient(command);
    const client = this.requireClient();
    const account = await client.request<AccountReadResult>("account/read", {
      refreshToken: false,
    });
    const summary = accountSummary(account);
    let usedPercent: number | null = null;
    let resetsAt: number | null = null;
    if (summary.accountType === "chatgpt") {
      const limits = await client.request<RateLimitsResult>("account/rateLimits/read", {});
      usedPercent = limits.rateLimits?.primary?.usedPercent ?? null;
      resetsAt = limits.rateLimits?.primary?.resetsAt ?? null;
    }
    return { ...summary, usedPercent, resetsAt };
  }

  async generateStructuredTurn(
    command: string,
    cwd: string,
    prompt: string,
    outputSchema: Record<string, unknown>,
  ): Promise<StructuredTurnResult> {
    const account = await this.connect(command);
    if (account.accountType === "none") {
      throw new Error("Sign in to Codex before organizing tasks");
    }
    if (account.accountType !== "chatgpt") {
      throw new Error(
        "BacklogSmith planning requires ChatGPT-backed Codex authentication and will not use API-billed credentials",
      );
    }
    const client = this.requireClient();
    const threadResult = await client.request<{
      model: string;
      thread: { id: string };
    }>("thread/start", {
      cwd,
      approvalPolicy: "never",
      sandbox: "read-only",
      ephemeral: true,
      serviceName: "backlogsmith",
      developerInstructions:
        "You are BacklogSmith's planning engine. Do not call tools, run commands, read files, or modify the workspace. Use only the repository context and tasks supplied in the user message. Return only the requested structured result.",
    });
    const turnResult = await client.request<{
      turn: {
        id: string;
        status: string;
        items?: unknown[];
        error?: { message?: string } | null;
      };
    }>("turn/start", {
      threadId: threadResult.thread.id,
      input: [{ type: "text", text: prompt, text_elements: [] }],
      outputSchema,
    });

    let responseText: string;
    if (turnResult.turn.status === "completed") {
      const messages = agentMessagesFromTurn(turnResult.turn);
      responseText = messages.at(-1) ?? "";
    } else if (turnResult.turn.status === "failed") {
      throw new Error(turnResult.turn.error?.message ?? "Codex planning turn failed");
    } else {
      responseText = await this.waitForTurn(turnResult.turn.id);
    }
    if (!responseText) {
      throw new Error("Codex planning turn completed without a final response");
    }

    try {
      return {
        threadId: threadResult.thread.id,
        model: threadResult.model,
        output: JSON.parse(responseText) as unknown,
      };
    } catch (error) {
      throw new Error("Codex returned invalid structured planning JSON", { cause: error });
    }
  }

  async stop(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.clientCommand = null;
    this.completedTurns.clear();
    this.turnMessages.clear();
    for (const waiter of this.turnWaiters.values()) {
      clearTimeout(waiter.timeout);
      waiter.reject(new Error("Codex App Server stopped before planning completed"));
    }
    this.turnWaiters.clear();
    await client?.stop();
  }

  private async ensureClient(command: string): Promise<void> {
    if (this.client && this.clientCommand === command) {
      return;
    }
    if (this.connectionPromise) {
      await this.connectionPromise;
      if (this.client && this.clientCommand === command) {
        return;
      }
    }
    this.connectionPromise = this.startClient(command);
    try {
      await this.connectionPromise;
    } finally {
      this.connectionPromise = null;
    }
  }

  private async startClient(command: string): Promise<void> {
    await this.stop();
    const client = new JsonRpcProcess({
      command: this.appServerCommand(command),
      requestTimeoutMs: 30_000,
      onNotification: (method, params) => this.handleNotification(method, params),
    });
    this.client = client;
    this.clientCommand = command;
    try {
      await client.start();
      await client.request("initialize", {
        clientInfo: {
          name: "backlogsmith",
          title: "BacklogSmith",
          version: "0.1.0",
        },
      });
      client.notify("initialized", {});
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  private requireClient(): JsonRpcProcess {
    if (!this.client) {
      throw new Error("Codex App Server is not connected");
    }
    return this.client;
  }

  private handleNotification(method: string, params: unknown): void {
    if (!isRecord(params)) {
      return;
    }
    if (method === "item/completed") {
      const item = params.item;
      if (
        typeof params.turnId === "string" &&
        isRecord(item) &&
        item.type === "agentMessage" &&
        typeof item.text === "string"
      ) {
        const messages = this.turnMessages.get(params.turnId) ?? [];
        messages.push(item.text);
        this.turnMessages.set(params.turnId, messages);
      }
      return;
    }
    if (method !== "turn/completed" || !isRecord(params.turn)) {
      return;
    }
    const turn = params.turn;
    if (typeof turn.id !== "string") {
      return;
    }
    const status = typeof turn.status === "string" ? turn.status : "failed";
    const errorRecord = isRecord(turn.error) ? turn.error : null;
    const errorMessage =
      errorRecord && typeof errorRecord.message === "string"
        ? errorRecord.message
        : `Codex planning turn ended with status ${status}`;
    const messages = [
      ...(this.turnMessages.get(turn.id) ?? []),
      ...agentMessagesFromTurn(turn),
    ];
    this.turnMessages.delete(turn.id);
    this.finishTurn(turn.id, {
      error: status === "completed" ? null : new Error(errorMessage),
      text: messages.at(-1) ?? null,
    });
  }

  private waitForTurn(turnId: string): Promise<string> {
    const completed = this.completedTurns.get(turnId);
    if (completed) {
      this.completedTurns.delete(turnId);
      if (completed.error) {
        return Promise.reject(completed.error);
      }
      return completed.text
        ? Promise.resolve(completed.text)
        : Promise.reject(new Error("Codex planning turn had no final response"));
    }
    return new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.turnWaiters.delete(turnId);
        reject(new Error("Codex planning turn timed out"));
      }, TURN_TIMEOUT_MS);
      this.turnWaiters.set(turnId, { resolve, reject, timeout });
    });
  }

  private finishTurn(turnId: string, completion: TurnCompletion): void {
    const waiter = this.turnWaiters.get(turnId);
    if (!waiter) {
      this.completedTurns.set(turnId, completion);
      return;
    }
    clearTimeout(waiter.timeout);
    this.turnWaiters.delete(turnId);
    if (completion.error) {
      waiter.reject(completion.error);
    } else if (completion.text) {
      waiter.resolve(completion.text);
    } else {
      waiter.reject(new Error("Codex planning turn had no final response"));
    }
  }
}
