import { z } from "zod";
import type { PlanRecord, WorkPackage, WorktreeContext } from "../shared/rpc";
import { CodexAppServerClient, resolveCodexCli } from "./codex";
import type {
  DispatchExecution,
  DispatchCompletion,
  DispatchExecutor,
  DispatchExecutorInput,
} from "./dispatch-service";

const dispatchCompletionSchema = z.object({
  outcome: z.enum(["succeeded", "blocked", "failed"]),
  summary: z.string().trim().min(1).max(8_000),
  validation: z.array(z.string().trim().min(1).max(1_000)).max(20),
  risks: z.array(z.string().trim().min(1).max(1_000)).max(20),
});

const DISPATCH_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["outcome", "summary", "validation", "risks"],
  properties: {
    outcome: { type: "string", enum: ["succeeded", "blocked", "failed"] },
    summary: { type: "string", minLength: 1, maxLength: 8_000 },
    validation: {
      type: "array",
      maxItems: 20,
      items: { type: "string", minLength: 1, maxLength: 1_000 },
    },
    risks: {
      type: "array",
      maxItems: 20,
      items: { type: "string", minLength: 1, maxLength: 1_000 },
    },
  },
} satisfies Record<string, unknown>;

function parseCompletion(value: string): DispatchCompletion {
  try {
    return dispatchCompletionSchema.parse(JSON.parse(value) as unknown);
  } catch (error) {
    throw new Error("Codex returned an invalid structured dispatch result", { cause: error });
  }
}

function buildPrompt(
  project: WorktreeContext,
  plan: PlanRecord,
  workPackage: WorkPackage,
): string {
  const payload = {
    repository: {
      root: project.root,
      branch: project.branch,
      head: project.head,
      dirty: project.dirty,
    },
    plan: {
      title: plan.title,
      summary: plan.summary,
      generatedAt: plan.createdAt,
    },
    workPackage: {
      id: workPackage.id,
      title: workPackage.title,
      summary: workPackage.summary,
      commitMessage: workPackage.commitMessage,
      likelyFiles: workPackage.likelyFiles,
      tasks: workPackage.tasks.map((item, index) => ({
        packageOrder: index + 1,
        title: item.title,
        description: item.description,
        prompt: item.prompt,
        acceptanceCriteria: item.acceptanceCriteria,
      })),
    },
  };
  return `Execute only the user-approved work package below in its managed Git worktree.

Rules:
- Inspect the current repository before editing and preserve unrelated user changes.
- Complete every task in the package in the listed order. Do not implement work from other packages.
- Follow repository instructions and run proportionate tests or checks for every changed behavior.
- Leave the validated package changes uncommitted. BacklogSmith owns the single package commit.
- Do not commit, push, merge, modify another worktree, or perform destructive operations.
- Report outcome "succeeded" only when every task is complete and proportionate validation passed.
- Report outcome "blocked" when external input or environment state is required, and "failed" when the implementation or validation failed.
- Return the requested structured summary, validation results, and remaining risks accurately.

Approved dispatch:
${JSON.stringify(payload)}`;
}

type WorkspaceTurnClient = Pick<
  CodexAppServerClient,
  "startWorkspaceTurn" | "interruptWorkspaceTurn"
>;

export class CodexDispatcher implements DispatchExecutor {
  readonly providerId = "codex";
  private shuttingDown = false;

  constructor(
    private readonly client: WorkspaceTurnClient,
    private readonly resolveCodex: typeof resolveCodexCli = resolveCodexCli,
  ) {}

  beginShutdown(): void {
    this.shuttingDown = true;
  }

  async start(input: DispatchExecutorInput): Promise<DispatchExecution> {
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    const codex = await this.resolveCodex();
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    const execution = await this.client.startWorkspaceTurn(
      codex.command,
      input.project.root,
      buildPrompt(input.project, input.plan, input.workPackage),
      DISPATCH_OUTPUT_SCHEMA,
    );
    return {
      ...execution,
      completion: execution.completion.then(parseCompletion),
    };
  }

  async cancel(threadId: string, turnId: string): Promise<void> {
    const codex = await this.resolveCodex();
    await this.client.interruptWorkspaceTurn(codex.command, threadId, turnId);
  }
}
