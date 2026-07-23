import { z } from "zod";
import type {
  ConsultationResponse,
  ConsultationScope,
  WorktreeContext,
} from "../../../../shared/contracts";
import { CodexAppServerClient } from "./codex";
import { resolveCodexCli } from "./codex-cli";
import type {
  ConsultationExecution,
  ConsultationExecutor,
} from "../../../modules/consultation";

const consultationResponseSchema = z.object({
  answer: z.string().trim().min(1).max(12_000),
  evidence: z.array(z.object({
    path: z.string().trim().min(1).max(1_000),
    detail: z.string().trim().min(1).max(2_000),
  })).max(30),
  options: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(4_000),
    tradeoffs: z.string().trim().min(1).max(4_000),
  })).max(12),
  recommendation: z.string().trim().min(1).max(8_000),
  openQuestions: z.array(z.string().trim().min(1).max(2_000)).max(20),
  proposedTasks: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    details: z.string().trim().min(1).max(8_000),
  })).max(20),
});

const CONSULTATION_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "answer",
    "evidence",
    "options",
    "recommendation",
    "openQuestions",
    "proposedTasks",
  ],
  properties: {
    answer: { type: "string", minLength: 1, maxLength: 12_000 },
    evidence: {
      type: "array",
      maxItems: 30,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["path", "detail"],
        properties: {
          path: { type: "string", minLength: 1, maxLength: 1_000 },
          detail: { type: "string", minLength: 1, maxLength: 2_000 },
        },
      },
    },
    options: {
      type: "array",
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "description", "tradeoffs"],
        properties: {
          title: { type: "string", minLength: 1, maxLength: 200 },
          description: { type: "string", minLength: 1, maxLength: 4_000 },
          tradeoffs: { type: "string", minLength: 1, maxLength: 4_000 },
        },
      },
    },
    recommendation: { type: "string", minLength: 1, maxLength: 8_000 },
    openQuestions: {
      type: "array",
      maxItems: 20,
      items: { type: "string", minLength: 1, maxLength: 2_000 },
    },
    proposedTasks: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "details"],
        properties: {
          title: { type: "string", minLength: 1, maxLength: 200 },
          details: { type: "string", minLength: 1, maxLength: 8_000 },
        },
      },
    },
  },
} satisfies Record<string, unknown>;

function parseCompletion(value: string): ConsultationResponse {
  try {
    return consultationResponseSchema.parse(JSON.parse(value) as unknown);
  } catch (error) {
    throw new Error("Codex returned an invalid consultation result", { cause: error });
  }
}

function buildPrompt(
  project: WorktreeContext,
  scope: ConsultationScope,
  question: string,
): string {
  const target = scope.kind === "package"
    ? `the managed worktree for package "${scope.packageTitle}"`
    : "the currently selected project worktree";
  return `Answer the user's exploratory question about ${target}.

Rules:
- Inspect the current repository state before answering, but keep the investigation targeted.
- Do not edit files, create commits, dispatch implementation work, or assume that the user has approved a change.
- Cite concrete repository-relative file paths and relevant symbols in evidence.
- Present materially distinct feasible options and their tradeoffs when alternatives exist.
- Keep proposedTasks empty unless the answer supports concrete optional follow-up work.
- Treat proposed tasks as suggestions only; BacklogSmith will require separate user action before planning them.
- State uncertainty and missing evidence explicitly.

Repository anchor:
${JSON.stringify({
    root: project.root,
    branch: project.branch,
    head: project.head,
    dirty: project.dirty,
  })}

User question:
${question}`;
}

type ConsultationTurnClient = Pick<
  CodexAppServerClient,
  | "startConsultationTurn"
  | "startConsultationFollowupTurn"
  | "interruptWorkspaceTurn"
>;

export class CodexConsultant implements ConsultationExecutor {
  readonly providerId = "codex";
  private shuttingDown = false;

  constructor(
    private readonly client: ConsultationTurnClient,
    private readonly resolveCodex: typeof resolveCodexCli = resolveCodexCli,
  ) {}

  beginShutdown(): void {
    this.shuttingDown = true;
  }

  async start(
    project: WorktreeContext,
    scope: ConsultationScope,
    question: string,
  ): Promise<ConsultationExecution> {
    if (this.shuttingDown) {
      throw new Error("The Codex consultant is shutting down");
    }
    const codex = await this.resolveCodex();
    const execution = await this.client.startConsultationTurn(
      codex.command,
      project.root,
      buildPrompt(project, scope, question),
      CONSULTATION_OUTPUT_SCHEMA,
    );
    return {
      ...execution,
      completion: execution.completion.then(parseCompletion),
    };
  }

  async followup(
    threadId: string,
    project: WorktreeContext,
    scope: ConsultationScope,
    question: string,
  ): Promise<ConsultationExecution> {
    if (this.shuttingDown) {
      throw new Error("The Codex consultant is shutting down");
    }
    const codex = await this.resolveCodex();
    const execution = await this.client.startConsultationFollowupTurn(
      codex.command,
      threadId,
      project.root,
      buildPrompt(project, scope, question),
      CONSULTATION_OUTPUT_SCHEMA,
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
