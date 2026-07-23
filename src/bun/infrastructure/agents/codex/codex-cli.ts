export interface CodexCliResolution {
  command: string;
  source: "environment" | "path" | "chatgpt-app";
  version: string;
  warning: string | null;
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
