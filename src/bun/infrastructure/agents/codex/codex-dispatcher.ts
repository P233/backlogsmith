import { z } from "zod";
import { basename, isAbsolute, normalize, relative } from "node:path";
import type {
  DispatchFeedback,
  DispatchRecord,
  ExecutionModelOption,
  PlanRecord,
  WorkPackage,
  WorktreeContext,
} from "../../../../shared/contracts";
import {
  CodexAppServerClient,
  type CodexTurnActivityEvent,
  CodexTurnStartUncertainError,
} from "./codex";
import { resolveCodexCli } from "./codex-cli";
import type {
  DispatchExecution,
  DispatchActivityUpdate,
  DispatchCompletion,
  DispatchExecutor,
  DispatchExecutorInput,
  DispatchRevisionExecutorInput,
} from "../../../modules/dispatch";
import { DispatchStartUncertainError } from "../../../modules/dispatch";

const dispatchCompletionSchema = z.object({
  outcome: z.enum(["succeeded", "blocked", "failed"]),
  summary: z.string().trim().min(1).max(8_000),
  validation: z.array(z.string().trim().min(1).max(1_000)).max(20),
  risks: z.array(z.string().trim().min(1).max(1_000)).max(20),
  taskResults: z.array(z.object({
    packageOrder: z.number().int().positive(),
    implementation: z.enum(["completed", "partial", "not_started", "unknown"]),
    verification: z.enum(["passed", "failed", "not_run", "manual_required"]),
    evidence: z.array(z.string().trim().min(1).max(2_000)).max(20),
    gaps: z.array(z.string().trim().min(1).max(2_000)).max(20),
  })).max(500),
});

const DISPATCH_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["outcome", "summary", "validation", "risks", "taskResults"],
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
    taskResults: {
      type: "array",
      maxItems: 500,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "packageOrder",
          "implementation",
          "verification",
          "evidence",
          "gaps",
        ],
        properties: {
          packageOrder: { type: "integer", minimum: 1 },
          implementation: {
            type: "string",
            enum: ["completed", "partial", "not_started", "unknown"],
          },
          verification: {
            type: "string",
            enum: ["passed", "failed", "not_run", "manual_required"],
          },
          evidence: {
            type: "array",
            maxItems: 20,
            items: { type: "string", minLength: 1, maxLength: 2_000 },
          },
          gaps: {
            type: "array",
            maxItems: 20,
            items: { type: "string", minLength: 1, maxLength: 2_000 },
          },
        },
      },
    },
  },
} satisfies Record<string, unknown>;

function parseCompletion(value: string): DispatchCompletion {
  try {
    const parsed = dispatchCompletionSchema.parse(JSON.parse(value) as unknown);
    return {
      ...parsed,
      taskResults: parsed.taskResults.map(({ packageOrder, ...result }) => ({
        ...result,
        planItemIndex: packageOrder - 1,
      })),
    };
  } catch (error) {
    throw new Error("Codex returned an invalid structured dispatch result", { cause: error });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function activityTime(atMs: number): string {
  const date = new Date(atMs);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function activityPhase(
  status: DispatchActivityUpdate["status"],
  running: string,
  completed: string,
  failed: string,
): string {
  return status === "running" ? running : status === "failed" ? failed : completed;
}

function commandActivityTitle(
  command: unknown,
  status: DispatchActivityUpdate["status"],
): string {
  if (typeof command !== "string") {
    return activityPhase(status, "Running command", "Command completed", "Command failed");
  }
  if (/\b(test|vitest|jest|pytest|swift\s+test|cargo\s+test|go\s+test)\b/i.test(command)) {
    return activityPhase(status, "Running tests", "Tests completed", "Tests failed");
  }
  if (/\b(lint|eslint|stylelint|swiftlint|swiftformat)\b/i.test(command)) {
    return activityPhase(
      status,
      "Checking code quality",
      "Code quality check completed",
      "Code quality check failed",
    );
  }
  if (/\b(typecheck|tsc)\b/i.test(command)) {
    return activityPhase(status, "Checking types", "Type check completed", "Type check failed");
  }
  if (/\b(build|compile|xcodebuild)\b/i.test(command)) {
    return activityPhase(status, "Building project", "Build completed", "Build failed");
  }
  if (/\bgit\s+(status|diff|log|show)\b/i.test(command)) {
    return activityPhase(status, "Inspecting Git state", "Git state inspected", "Git check failed");
  }
  if (/\b(rg|grep|find|ls)\b/i.test(command)) {
    return activityPhase(
      status,
      "Searching repository",
      "Repository search completed",
      "Repository search failed",
    );
  }
  return activityPhase(status, "Running command", "Command completed", "Command failed");
}

function commandActivityDetail(item: Record<string, unknown>): string | null {
  const duration = typeof item.durationMs === "number"
    ? `${(item.durationMs / 1_000).toFixed(item.durationMs < 10_000 ? 1 : 0)}s`
    : null;
  if (typeof item.exitCode === "number" && item.exitCode !== 0) {
    return [`Exited with code ${item.exitCode}`, duration].filter(Boolean).join(" · ");
  }
  return duration ? `Completed · ${duration}` : "Completed";
}

function displayActivityPath(value: unknown, cwd: string): string | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }
  const path = value.trim();
  if (!isAbsolute(path)) {
    const local = normalize(path);
    return local !== ".." && !local.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
      ? local.slice(0, 240)
      : basename(local).slice(0, 240);
  }
  const local = relative(cwd, path);
  return local && !local.startsWith("..") && !isAbsolute(local)
    ? local.slice(0, 240)
    : basename(path).slice(0, 240);
}

function itemActivity(
  event: Extract<CodexTurnActivityEvent, { type: "item-completed" | "item-started" }>,
  cwd: string,
): DispatchActivityUpdate | null {
  const { item } = event;
  if (typeof item.id !== "string" || typeof item.type !== "string") {
    return null;
  }
  const failed = item.status === "failed" || item.status === "declined" ||
    (item.type === "commandExecution" &&
      typeof item.exitCode === "number" && item.exitCode !== 0);
  const status = event.type === "item-started"
    ? "running"
    : failed
      ? "failed"
      : "completed";
  const base = {
    at: activityTime(event.atMs),
    id: `${event.turnId}:${item.id}`,
    status,
  } as const;
  if (item.type === "reasoning") {
    return {
      ...base,
      kind: "analysis",
      title: activityPhase(
        status,
        "Analyzing repository",
        "Repository analysis completed",
        "Repository analysis failed",
      ),
      detail: null,
    };
  }
  if (item.type === "commandExecution") {
    return {
      ...base,
      kind: "command",
      title: commandActivityTitle(item.command, status),
      detail: event.type === "item-completed" ? commandActivityDetail(item) : null,
    };
  }
  if (item.type === "fileChange") {
    const paths = Array.isArray(item.changes)
      ? item.changes.flatMap((change) => {
          if (!isRecord(change)) {
            return [];
          }
          const path = displayActivityPath(change.path, cwd);
          return path ? [path] : [];
        })
      : [];
    return {
      ...base,
      kind: "file-change",
      title: activityPhase(
        status,
        "Applying file changes",
        "Updated files",
        "File changes failed",
      ),
      detail: paths.length > 0
        ? `${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ` +${paths.length - 3}` : ""}`
        : null,
    };
  }
  if (
    item.type === "mcpToolCall" ||
    item.type === "dynamicToolCall" ||
    item.type === "collabAgentToolCall" ||
    item.type === "subAgentActivity" ||
    item.type === "webSearch" ||
    item.type === "imageView"
  ) {
    const toolName = typeof item.tool === "string"
      ? item.tool
      : typeof item.name === "string"
        ? item.name
        : null;
    return {
      ...base,
      kind: "tool",
      title: item.type === "webSearch"
        ? activityPhase(status, "Searching the web", "Web search completed", "Web search failed")
        : item.type === "imageView"
          ? activityPhase(status, "Inspecting image", "Image inspection completed", "Image inspection failed")
          : item.type === "collabAgentToolCall" || item.type === "subAgentActivity"
            ? activityPhase(
                status,
                "Coordinating sub-agent",
                "Sub-agent work completed",
                "Sub-agent work failed",
              )
            : toolName
              ? activityPhase(
                  status,
                  `Using ${toolName.slice(0, 100)}`,
                  `${toolName.slice(0, 100)} completed`,
                  `${toolName.slice(0, 100)} failed`,
                )
              : activityPhase(
                  status,
                  "Using repository tool",
                  "Repository tool completed",
                  "Repository tool failed",
                ),
      detail: null,
    };
  }
  return null;
}

function toDispatchActivity(
  event: CodexTurnActivityEvent,
  cwd: string,
): DispatchActivityUpdate | null {
  if (event.type !== "plan-updated") {
    return itemActivity(event, cwd);
  }
  const steps = event.plan.filter(isRecord);
  const activeStep = steps.find((step) => step.status === "inProgress");
  const completed = steps.filter((step) => step.status === "completed").length;
  const allCompleted = steps.length > 0 && completed === steps.length;
  return {
    at: activityTime(event.atMs),
    id: `${event.turnId}:plan`,
    kind: "plan",
    status: allCompleted ? "completed" : "running",
    title: activeStep && typeof activeStep.step === "string"
      ? activeStep.step.trim().slice(0, 240) || "Updating execution plan"
      : allCompleted
        ? "Execution plan completed"
        : "Updating execution plan",
    detail: steps.length > 0 ? `${completed} of ${steps.length} steps complete` : null,
  };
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
- Leave the Git index unchanged and all validated package changes uncommitted. BacklogSmith owns the single package commit.
- Do not stage, unstage, commit, push, merge, modify another worktree, or perform destructive operations.
- Do not emit progress messages, partial results, or an outcome object while tool work remains.
- The first outcome object you emit must be the final response after implementation and validation are finished; do not call tools after it.
- If a build or package tool cannot create its own sandbox inside the Codex sandbox, retry the failing constituent check with the tool's documented option that disables only the nested tool sandbox (for example, swift test --disable-sandbox); treat an aggregate check as satisfied only when every constituent passes, record the substitution, and never weaken the Codex sandbox.
- Report outcome "succeeded" only when every task is complete and proportionate validation passed.
- Return one taskResults entry for every package task, using its packageOrder. Mark implementation and verification independently.
- Manual-only runtime verification does not block a completed implementation: use verification "manual_required", explain the gap, and report it as a risk for independent review.
- Never report outcome "succeeded" when any task is partial, not started, unknown, failed verification, or has validation that was not run.
- Report outcome "blocked" when external input or environment state is required, and "failed" when the implementation or validation failed.
- Return the requested structured summary, validation results, and remaining risks accurately.

Approved dispatch:
${JSON.stringify(payload)}`;
}

function buildRevisionPrompt(
  dispatch: DispatchRecord,
  feedback: DispatchFeedback[],
): string {
  const payload = {
    package: {
      title: dispatch.packageTitle,
      revision: dispatch.revisionNumber,
      tasks: dispatch.items.map((item) => ({
        packageOrder: item.planItemIndex + 1,
        title: item.title,
        prompt: item.prompt,
        acceptanceCriteria: item.acceptanceCriteria,
      })),
    },
    requestedChanges: feedback.map((item) => ({
      requestedAt: item.requestedAt,
      content: item.content,
    })),
  };
  const conflictResolutionRules = dispatch.revisionContext.kind === "conflict-resolution"
    ? `
- This is a prepared conflict-resolution revision. Resolve the listed file contents, but do not stage files or modify Git metadata.
- Git may continue to report unmerged index entries while you work; that is expected. BacklogSmith will stage exactly the prepared conflict paths after you report success.
- Any older requested-change text telling you to stage resolved files is superseded by these rules.`
    : "";
  return `Continue the existing user-approved package in this same managed worktree.

Rules:
- Inspect the current uncommitted work before editing; it contains the prior package implementation.
- Address every requested change below while preserving correct prior work and unrelated changes.
- The original package scope and acceptance criteria remain authoritative unless the requested changes explicitly refine them.
- Revalidate the complete package, including prior behavior affected by this revision.
- Leave the Git index unchanged and all validated changes uncommitted. BacklogSmith still owns one final package commit.
- Do not stage, unstage, commit, push, merge, modify another worktree, or implement work from other packages.${conflictResolutionRules}
- Do not emit progress messages, partial results, or an outcome object while tool work remains.
- The first outcome object you emit must be the final response after implementation and validation are finished; do not call tools after it.
- If a build or package tool cannot create its own sandbox inside the Codex sandbox, retry the failing constituent check with the tool's documented option that disables only the nested tool sandbox (for example, swift test --disable-sandbox); treat an aggregate check as satisfied only when every constituent passes, record the substitution, and never weaken the Codex sandbox.
- Report outcome "succeeded" only when the complete revised package is ready for a new independent review.
- Return one taskResults entry for every original package task, using its packageOrder. Reassess the complete package, not only the latest feedback.
- Manual-only runtime verification may use verification "manual_required" with an explicit gap and risk; incomplete implementation or failed automated validation cannot be reported as "succeeded".
- Return the requested structured summary, validation results, and remaining risks accurately.

Package revision:
${JSON.stringify(payload)}`;
}

function reportList(items: string[], emptyLabel: string): string {
  return items.length > 0
    ? items.map((item) => `- ${item}`).join("\n")
    : `- ${emptyLabel}`;
}

function buildReadableReport(dispatch: DispatchRecord): string {
  const outcome = dispatch.agentOutcome === "succeeded"
    ? "Completed"
    : dispatch.agentOutcome === "blocked"
      ? "Blocked"
      : dispatch.agentOutcome === "failed"
        ? "Failed"
        : dispatch.status[0]!.toUpperCase() + dispatch.status.slice(1);
  const summary = dispatch.finalResponse ?? dispatch.error ??
    "The package turn ended without a summary.";
  const title = dispatch.packageTitle.replaceAll(/\s+/g, " ").trim();
  const taskResults = dispatch.items.map((item) => {
    const result = dispatch.taskResults.find(
      (candidate) => candidate.planItemIndex === item.planItemIndex,
    );
    return result
      ? `- ${item.title}: ${result.implementation} · ${result.verification}`
      : `- ${item.title}: result unavailable`;
  }).join("\n");
  return `# ${title}

**Revision ${dispatch.revisionNumber} · ${outcome}**

## Summary

${summary}

## Tasks

${taskResults}

## Validation

${reportList(dispatch.validation, "No validation results were reported.")}

## Remaining risks

${reportList(dispatch.risks, "No remaining risks were reported.")}`;
}

type WorkspaceTurnClient = Pick<
  CodexAppServerClient,
  | "startWorkspaceTurn"
  | "startWorkspaceFollowupTurn"
  | "appendReadableReportTurn"
  | "interruptWorkspaceTurn"
> & Partial<Pick<CodexAppServerClient, "prepareWorkspaceTurn">>;
type ModelCatalogClient = Partial<Pick<CodexAppServerClient, "listExecutionModels">>;

export class CodexDispatcher implements DispatchExecutor {
  readonly providerId = "codex";
  private shuttingDown = false;

  constructor(
    private readonly client: WorkspaceTurnClient & ModelCatalogClient,
    private readonly resolveCodex: typeof resolveCodexCli = resolveCodexCli,
  ) {}

  beginShutdown(): void {
    this.shuttingDown = true;
  }

  async listModels(): Promise<ExecutionModelOption[]> {
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    if (!this.client.listExecutionModels) {
      throw new Error("This Codex App Server does not expose its model catalog");
    }
    const codex = await this.resolveCodex();
    return await this.client.listExecutionModels(codex.command);
  }

  async prepare(model: string, reasoningEffort: string): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    const codex = await this.resolveCodex();
    await this.client.prepareWorkspaceTurn?.(
      codex.command,
      model,
      reasoningEffort,
    );
  }

  async start(input: DispatchExecutorInput): Promise<DispatchExecution> {
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    const codex = await this.resolveCodex();
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    let execution;
    try {
      execution = await this.client.startWorkspaceTurn(
        codex.command,
        input.project.root,
        input.model,
        input.reasoningEffort,
        buildPrompt(input.project, input.plan, input.workPackage),
        DISPATCH_OUTPUT_SCHEMA,
        (event) => {
          const activity = toDispatchActivity(event, input.project.root);
          if (activity) {
            input.onActivity(activity);
          }
        },
      );
    } catch (error) {
      if (error instanceof CodexTurnStartUncertainError) {
        throw new DispatchStartUncertainError(
          error.threadId,
          error.message,
          error,
        );
      }
      throw error;
    }
    return {
      ...execution,
      completion: execution.completion.then(parseCompletion),
    };
  }

  async revise(input: DispatchRevisionExecutorInput): Promise<DispatchExecution> {
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    if (!input.dispatch.threadId) {
      throw new Error("The package does not have a Codex thread to continue");
    }
    if (!input.dispatch.model) {
      throw new Error("The package does not have an execution model to continue");
    }
    const codex = await this.resolveCodex();
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    let execution;
    try {
      execution = await this.client.startWorkspaceFollowupTurn(
        codex.command,
        input.dispatch.threadId,
        input.dispatch.worktreePath,
        input.dispatch.model,
        input.dispatch.reasoningEffort,
        buildRevisionPrompt(input.dispatch, input.feedback),
        DISPATCH_OUTPUT_SCHEMA,
        (event) => {
          const activity = toDispatchActivity(event, input.dispatch.worktreePath);
          if (activity) {
            input.onActivity(activity);
          }
        },
      );
    } catch (error) {
      if (error instanceof CodexTurnStartUncertainError) {
        throw new DispatchStartUncertainError(
          error.threadId,
          error.message,
          error,
        );
      }
      throw error;
    }
    return {
      ...execution,
      completion: execution.completion.then(parseCompletion),
    };
  }

  async prepareThreadForViewing(dispatch: DispatchRecord): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    if (!dispatch.threadId) {
      throw new Error("The package does not have a Codex thread to present");
    }
    if (!dispatch.model) {
      throw new Error("The package does not have an execution model to present");
    }
    const codex = await this.resolveCodex();
    if (this.shuttingDown) {
      throw new Error("The Codex dispatcher is shutting down");
    }
    await this.client.appendReadableReportTurn(
      codex.command,
      dispatch.threadId,
      dispatch.worktreePath,
      dispatch.model,
      dispatch.reasoningEffort,
      buildReadableReport(dispatch),
    );
  }

  async cancel(threadId: string, turnId: string): Promise<void> {
    const codex = await this.resolveCodex();
    await this.client.interruptWorkspaceTurn(codex.command, threadId, turnId);
  }
}
