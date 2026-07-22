import { z } from "zod";
import type {
  CheckStatus,
  ValidationCheck,
  ValidationSnapshot,
} from "../shared/rpc";
import type { AppStore } from "./app-store";
import { CodexAppServerClient, resolveCodexCli } from "./codex";
import { probeProject } from "./project-probe";

const validationInputSchema = z.object({
  projectPath: z.string().trim().max(4096).optional(),
});

type ValidationAppServer = Pick<CodexAppServerClient, "connect" | "stop">;

interface ValidationServiceDependencies {
  resolveCodex?: typeof resolveCodexCli;
}

const idleCheck = (title: string, detail: string): ValidationCheck => ({
  status: "idle",
  title,
  detail,
});

function initialSnapshot(): ValidationSnapshot {
  return {
    overall: "idle",
    checkedAt: null,
    runtime: {
      platform: process.platform,
      architecture: process.arch,
      bunVersion: Bun.version,
    },
    database: idleCheck("SQLite", "Not checked yet"),
    project: idleCheck("Project", "Enter an absolute project path"),
    codexCli: idleCheck("Codex CLI", "Not checked yet"),
    appServer: idleCheck("Codex App Server", "Not started"),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function deriveOverall(snapshot: ValidationSnapshot): CheckStatus {
  const checks = [snapshot.database, snapshot.project, snapshot.codexCli, snapshot.appServer];
  if (checks.some((check) => check.status === "fail")) {
    return "fail";
  }
  if (checks.some((check) => check.status === "running")) {
    return "running";
  }
  if (checks.some((check) => check.status === "warn" || check.status === "idle")) {
    return "warn";
  }
  return "pass";
}

export class ValidationService {
  private snapshot = initialSnapshot();
  private activeRun: Promise<ValidationSnapshot> | null = null;
  private listener: ((snapshot: ValidationSnapshot) => void) | null = null;
  private readonly resolveCodex: typeof resolveCodexCli;
  private shuttingDown = false;

  constructor(
    private readonly store: AppStore,
    private readonly appServer: ValidationAppServer,
    dependencies: ValidationServiceDependencies = {},
  ) {
    this.resolveCodex = dependencies.resolveCodex ?? resolveCodexCli;
  }

  setListener(listener: (snapshot: ValidationSnapshot) => void): void {
    this.listener = listener;
  }

  getSnapshot(): ValidationSnapshot {
    return structuredClone(this.snapshot);
  }

  isActive(): boolean {
    return this.activeRun !== null;
  }

  run(input: unknown): Promise<ValidationSnapshot> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    if (this.activeRun) {
      return this.activeRun;
    }
    const parsed = validationInputSchema.parse(input);
    this.activeRun = this.execute(parsed.projectPath || null).finally(() => {
      this.activeRun = null;
    });
    return this.activeRun;
  }

  async prepareForShutdown(): Promise<void> {
    this.shuttingDown = true;
    this.listener = null;
    const activeRun = this.activeRun;
    if (activeRun) {
      await Promise.allSettled([activeRun]);
    }
  }

  async stopAppServer(): Promise<ValidationSnapshot> {
    await this.appServer.stop();
    this.snapshot = {
      ...this.snapshot,
      overall: "warn",
      appServer: idleCheck("Codex App Server", "Stopped by user"),
    };
    this.publish();
    return this.getSnapshot();
  }

  private async execute(projectPath: string | null): Promise<ValidationSnapshot> {
    this.snapshot = {
      ...initialSnapshot(),
      overall: "running",
      checkedAt: new Date().toISOString(),
      database: { status: "running", title: "SQLite", detail: "Checking database" },
      project: {
        status: "running",
        title: "Project",
        detail: projectPath ? "Reading project metadata" : "No project path provided",
      },
      codexCli: { status: "running", title: "Codex CLI", detail: "Resolving executable" },
      appServer: { status: "running", title: "Codex App Server", detail: "Waiting for CLI" },
    };
    this.publish();

    try {
      this.store.healthCheck();
      this.snapshot.database = {
        status: "pass",
        title: "SQLite",
        detail: "Database opened and responded to a strict query",
        metadata: { journalMode: "WAL" },
      };
    } catch (error) {
      this.snapshot.database = {
        status: "fail",
        title: "SQLite",
        detail: errorMessage(error),
      };
    }

    const projectTask = this.checkProject(projectPath);
    try {
      const codex = await this.resolveCodex();
      if (this.shuttingDown) {
        throw new Error("BacklogSmith closed before validation completed");
      }
      this.snapshot.codexCli = {
        status: codex.warning ? "warn" : "pass",
        title: "Codex CLI",
        detail: codex.warning ?? "Working Codex CLI found",
        metadata: {
          version: codex.version,
          source: codex.source,
          command: codex.command,
        },
      };
      this.publish();

      try {
        const account = await this.appServer.connect(codex.command);
        const usesChatgptSubscription = account.accountType === "chatgpt";
        const detail =
          usesChatgptSubscription
            ? "App Server initialized with ChatGPT-backed Codex authentication"
            : account.accountType === "none"
              ? "App Server initialized, but no Codex account is signed in"
              : `App Server initialized with ${account.accountType} authentication; planning requires a ChatGPT subscription sign-in`;
        this.snapshot.appServer = {
          status: usesChatgptSubscription ? "pass" : "warn",
          title: "Codex App Server",
          detail,
          metadata: {
            accountType: account.accountType,
            planType: account.planType,
            requiresOpenaiAuth: account.requiresOpenaiAuth,
            usedPercent: account.usedPercent,
            resetsAt: account.resetsAt,
          },
        };
      } catch (error) {
        this.snapshot.appServer = {
          status: "fail",
          title: "Codex App Server",
          detail: errorMessage(error),
        };
      }
    } catch (error) {
      this.snapshot.codexCli = {
        status: "fail",
        title: "Codex CLI",
        detail: errorMessage(error),
      };
      this.snapshot.appServer = {
        status: "fail",
        title: "Codex App Server",
        detail: "Skipped because no working Codex CLI was found",
      };
    }

    this.snapshot.project = await projectTask;
    this.snapshot.overall = deriveOverall(this.snapshot);
    try {
      this.store.recordValidation(this.snapshot);
    } catch (error) {
      this.snapshot.database = {
        status: "fail",
        title: "SQLite",
        detail: `Health check passed, but recording the validation run failed: ${errorMessage(error)}`,
      };
      this.snapshot.overall = deriveOverall(this.snapshot);
    }
    this.publish();
    return this.getSnapshot();
  }

  private async checkProject(projectPath: string | null): Promise<ValidationCheck> {
    if (!projectPath) {
      return {
        status: "warn",
        title: "Project",
        detail: "No project path provided; repository probing was skipped",
      };
    }
    try {
      const project = await probeProject(projectPath);
      if (project.kind === "directory") {
        return {
          status: "warn",
          title: "Project",
          detail: "Directory is readable but is not inside a Git repository",
          metadata: { path: project.path },
        };
      }
      return {
        status: "pass",
        title: "Project",
        detail: "Git repository metadata was read without scanning source files",
        metadata: {
          path: project.path,
          gitRoot: project.gitRoot,
          branch: project.branch,
          head: project.head,
          dirty: project.dirty,
        },
      };
    } catch (error) {
      return {
        status: "fail",
        title: "Project",
        detail: errorMessage(error),
      };
    }
  }

  private publish(): void {
    this.listener?.(this.getSnapshot());
  }
}
