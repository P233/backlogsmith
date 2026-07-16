import type { PlanRecord, PlanItem, WorktreeContext } from "../shared/rpc";
import { CodexAppServerClient, resolveCodexCli } from "./codex";
import type {
  DispatchExecution,
  DispatchExecutor,
  DispatchExecutorInput,
} from "./dispatch-service";

function buildPrompt(
  project: WorktreeContext,
  plan: PlanRecord,
  items: Array<{ index: number; item: PlanItem }>,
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
    approvedItems: items.map(({ index, item }) => ({
      planOrder: index + 1,
      title: item.title,
      description: item.description,
      prompt: item.prompt,
      acceptanceCriteria: item.acceptanceCriteria,
    })),
  };
  return `Execute only the user-approved plan items below in their original plan order.

Rules:
- Inspect the current repository before editing and preserve unrelated user changes.
- Do not implement unselected plan items. If an unselected dependency blocks the work, stop and explain it.
- Follow repository instructions and run proportionate tests or checks for every changed behavior.
- Do not create commits, push changes, or perform destructive operations.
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
      buildPrompt(input.project, input.plan, input.items),
    );
  }

  async cancel(threadId: string, turnId: string): Promise<void> {
    const codex = await resolveCodexCli();
    await this.client.interruptWorkspaceTurn(codex.command, threadId, turnId);
  }
}
