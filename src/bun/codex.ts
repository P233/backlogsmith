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

interface CodexCandidate {
  command: string;
  source: CodexCliResolution["source"];
  warning: string | null;
}

const CHATGPT_MAC_CODEX = "/Applications/ChatGPT.app/Contents/Resources/codex";

async function readText(stream: ReadableStream<Uint8Array>): Promise<string> {
  return await new Response(stream).text();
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

export class CodexAppServerProbe {
  private client: JsonRpcProcess | null = null;

  async start(command: string): Promise<AppServerProbeResult> {
    await this.stop();
    const client = new JsonRpcProcess({
      command: [command, "app-server", "--stdio"],
      requestTimeoutMs: 15_000,
    });
    this.client = client;
    await client.start();
    await client.request("initialize", {
      clientInfo: {
        name: "backlogsmith_validation",
        title: "BacklogSmith Validation",
        version: "0.1.0",
      },
    });
    client.notify("initialized", {});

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

  async stop(): Promise<void> {
    const client = this.client;
    this.client = null;
    await client?.stop();
  }
}
