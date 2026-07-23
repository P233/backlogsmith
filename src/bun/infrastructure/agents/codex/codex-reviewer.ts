import { z } from "zod";
import type { DispatchRecord } from "../../../../shared/contracts";
import { CodexAppServerClient } from "./codex";
import { resolveCodexCli } from "./codex-cli";
import type {
  DispatchReviewCompletion,
  DispatchReviewExecution,
  DispatchReviewer,
  DispatchReviewerInput,
} from "../../../modules/dispatch";
import {
  dispatchCriterionDefinitions,
  MAX_DISPATCH_REVIEW_CRITERIA,
  type DispatchCriterionDefinition,
} from "../../../modules/dispatch";

const reviewCompletionSchema = z.object({
  summary: z.string().trim().min(1).max(8_000),
  recommendation: z.enum(["approve", "changes_required", "manual_review"]),
  criteria: z.array(z.object({
    criterionId: z.string().trim().min(1).max(256),
    verdict: z.enum(["passed", "partial", "failed", "not_verified"]),
    evidence: z.array(z.string().trim().min(1).max(2_000)).max(20),
    gap: z.string().trim().min(1).max(2_000).nullable(),
    gapKind: z.enum(["implementation", "verification"]).nullable(),
  })).max(MAX_DISPATCH_REVIEW_CRITERIA),
  changedFiles: z.array(z.string().trim().min(1).max(2_000)).max(500),
  validation: z.array(z.string().trim().min(1).max(2_000)).max(100),
  gaps: z.array(z.string().trim().min(1).max(2_000)).max(100),
  risks: z.array(z.string().trim().min(1).max(2_000)).max(100),
});

const REVIEW_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "summary",
    "recommendation",
    "criteria",
    "changedFiles",
    "validation",
    "gaps",
    "risks",
  ],
  properties: {
    summary: { type: "string", minLength: 1, maxLength: 8_000 },
    recommendation: {
      type: "string",
      enum: ["approve", "changes_required", "manual_review"],
    },
    criteria: {
      type: "array",
      maxItems: MAX_DISPATCH_REVIEW_CRITERIA,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["criterionId", "verdict", "evidence", "gap", "gapKind"],
        properties: {
          criterionId: { type: "string", minLength: 1, maxLength: 256 },
          verdict: {
            type: "string",
            enum: ["passed", "partial", "failed", "not_verified"],
          },
          evidence: {
            type: "array",
            maxItems: 20,
            items: { type: "string", minLength: 1, maxLength: 2_000 },
          },
          gap: {
            anyOf: [
              { type: "string", minLength: 1, maxLength: 2_000 },
              { type: "null" },
            ],
          },
          gapKind: {
            anyOf: [
              { type: "string", enum: ["implementation", "verification"] },
              { type: "null" },
            ],
          },
        },
      },
    },
    changedFiles: {
      type: "array",
      maxItems: 500,
      items: { type: "string", minLength: 1, maxLength: 2_000 },
    },
    validation: {
      type: "array",
      maxItems: 100,
      items: { type: "string", minLength: 1, maxLength: 2_000 },
    },
    gaps: {
      type: "array",
      maxItems: 100,
      items: { type: "string", minLength: 1, maxLength: 2_000 },
    },
    risks: {
      type: "array",
      maxItems: 100,
      items: { type: "string", minLength: 1, maxLength: 2_000 },
    },
  },
} satisfies Record<string, unknown>;

function parseCompletion(
  value: string,
  definitions: DispatchCriterionDefinition[],
): DispatchReviewCompletion {
  let parsed: z.infer<typeof reviewCompletionSchema>;
  try {
    parsed = reviewCompletionSchema.parse(JSON.parse(value) as unknown);
  } catch (error) {
    throw new Error("Codex returned an invalid structured review result", { cause: error });
  }
  const expectedIds = new Set(definitions.map((item) => item.criterionId));
  const returnedIds = new Set<string>();
  for (const result of parsed.criteria) {
    if (!expectedIds.has(result.criterionId)) {
      throw new Error(`Codex reviewed an unknown criterion: ${result.criterionId}`);
    }
    if (returnedIds.has(result.criterionId)) {
      throw new Error(`Codex reviewed a criterion more than once: ${result.criterionId}`);
    }
    returnedIds.add(result.criterionId);
  }
  const missing = definitions.filter((item) => !returnedIds.has(item.criterionId));
  if (missing.length > 0) {
    throw new Error(
      `Codex omitted ${missing.length} acceptance ${missing.length === 1 ? "criterion" : "criteria"}`,
    );
  }
  return parsed;
}

function buildPrompt(
  dispatch: DispatchRecord,
  definitions: DispatchCriterionDefinition[],
): string {
  const payload = {
    package: {
      title: dispatch.packageTitle,
      plannedHead: dispatch.repositoryHead,
      worktree: dispatch.worktreePath,
    },
    tasks: dispatch.items.map((item) => ({
      packageOrder: item.planItemIndex + 1,
      title: item.title,
      prompt: item.prompt,
    })),
    criteria: definitions,
    implementationAgentReport: {
      summary: dispatch.finalResponse,
      validation: dispatch.validation,
      risks: dispatch.risks,
    },
  };
  return `Independently review the completed work package below against its acceptance criteria.

Review rules:
- Inspect the current Git status, every change since the supplied plannedHead (committed or uncommitted), affected source, and relevant tests in this managed worktree.
- Do not modify the worktree, create commits, or run commands that write project files.
- Treat the implementation agent report only as a claim to verify.
- Return exactly one result for every supplied criterionId, with direct evidence where available.
- Use "passed" only for verified criteria, "partial" for incomplete implementation, "failed" for contradicted behavior, and "not_verified" when evidence is insufficient.
- Set gapKind to "implementation" only for missing or incorrect code/behavior, and "verification" when the implementation may be correct but runtime, visual, interaction, manual, or environment evidence is unavailable.
- Missing runtime or visual evidence must be "not_verified" with gapKind "verification", never "partial".
- Use a null gap and gapKind only when the criterion passed without a remaining qualification.
- Recommend "approve" only when all criteria passed and no material gap or risk remains.
- List the actual changed files and the validation evidence you inspected or ran.

Review target:
${JSON.stringify(payload)}`;
}

type ReviewTurnClient = Pick<CodexAppServerClient, "startReviewTurn">;

export class CodexReviewer implements DispatchReviewer {
  private shuttingDown = false;

  constructor(
    private readonly client: ReviewTurnClient,
    private readonly resolveCodex: typeof resolveCodexCli = resolveCodexCli,
  ) {}

  beginShutdown(): void {
    this.shuttingDown = true;
  }

  async start(input: DispatchReviewerInput): Promise<DispatchReviewExecution> {
    if (this.shuttingDown) {
      throw new Error("The Codex reviewer is shutting down");
    }
    const definitions = dispatchCriterionDefinitions(input.dispatch);
    const codex = await this.resolveCodex();
    if (this.shuttingDown) {
      throw new Error("The Codex reviewer is shutting down");
    }
    const execution = await this.client.startReviewTurn(
      codex.command,
      input.dispatch.worktreePath,
      buildPrompt(input.dispatch, definitions),
      REVIEW_OUTPUT_SCHEMA,
    );
    return {
      threadId: execution.threadId,
      model: execution.model,
      completion: execution.completion.then((value) => parseCompletion(value, definitions)),
    };
  }
}
