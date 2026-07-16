import type { PlanRecord, WorkPackage, WorktreeContext } from "../shared/rpc";
import { CodexAppServerClient, resolveCodexCli } from "./codex";
import type {
  DispatchExecution,
  DispatchExecutor,
  DispatchExecutorInput,
} from "./dispatch-service";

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
- Finish with a concise summary of changes, validation results, and any remaining risks.

Approved dispatch:
${JSON.stringify(payload)}`;
}

export class CodexDispatcher implements DispatchExecutor {
  constructor(private readonly client: CodexAppServerClient) {}

  async start(input: DispatchExecutorInput): Promise<DispatchExecution> {
    const codex = await resolveCodexCli();
    return await this.client.startWorkspaceTurn(
      codex.command,
      input.project.root,
      buildPrompt(input.project, input.plan, input.workPackage),
    );
  }

  async cancel(threadId: string, turnId: string): Promise<void> {
    const codex = await resolveCodexCli();
    await this.client.interruptWorkspaceTurn(codex.command, threadId, turnId);
  }
}
