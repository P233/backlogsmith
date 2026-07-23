import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  IncrementalPlanGeneratorInput,
  PlanGenerator,
  PlanGeneratorInput,
  PlanGeneratorResult,
} from "../../../modules/planning";
import { CodexAppServerClient } from "./codex";
import { resolveCodexCli } from "./codex-cli";

const MAX_CANDIDATE_TASKS = 8;
const MAX_INCREMENTAL_PROMPT_CHARACTERS = 300_000;

const SOURCE_IDS_SCHEMA = {
  type: "array",
  minItems: 1,
  maxItems: 200,
  items: { type: "string", format: "uuid" },
} as const;

const PLAN_ITEM_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "description",
    "prompt",
    "acceptanceCriteria",
    "sourceTaskIds",
  ],
  properties: {
    title: { type: "string", minLength: 1, maxLength: 160 },
    description: { type: "string", minLength: 1, maxLength: 4_000 },
    prompt: { type: "string", minLength: 1, maxLength: 12_000 },
    acceptanceCriteria: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: { type: "string", minLength: 1, maxLength: 1_000 },
    },
    sourceTaskIds: SOURCE_IDS_SCHEMA,
  },
} as const;

const INCREMENTAL_PLAN_ITEM_OUTPUT_SCHEMA = {
  ...PLAN_ITEM_OUTPUT_SCHEMA,
  required: [...PLAN_ITEM_OUTPUT_SCHEMA.required, "preserveRequirementIds"],
  properties: {
    ...PLAN_ITEM_OUTPUT_SCHEMA.properties,
    preserveRequirementIds: {
      type: "array",
      maxItems: 200,
      items: { type: "string", minLength: 1 },
    },
  },
} as const;

function workPackageSchema(taskSchema: Record<string, unknown>): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "id",
      "title",
      "summary",
      "commitMessage",
      "executionMode",
      "dependsOn",
      "sourceTaskIds",
      "likelyFiles",
      "tasks",
    ],
    properties: {
      id: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,63}$" },
      title: { type: "string", minLength: 1, maxLength: 160 },
      summary: { type: "string", minLength: 1, maxLength: 4_000 },
      commitMessage: { type: "string", minLength: 1, maxLength: 200 },
      executionMode: { type: "string", enum: ["sequential", "parallel"] },
      dependsOn: {
        type: "array",
        maxItems: 30,
        items: { type: "string", minLength: 1, maxLength: 64 },
      },
      sourceTaskIds: SOURCE_IDS_SCHEMA,
      likelyFiles: {
        type: "array",
        maxItems: 30,
        items: { type: "string", minLength: 1, maxLength: 500 },
      },
      tasks: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        items: taskSchema,
      },
    },
  };
}

const PLAN_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "packages", "risks"],
  properties: {
    title: { type: "string", minLength: 1, maxLength: 160 },
    summary: { type: "string", minLength: 1, maxLength: 2_000 },
    packages: {
      type: "array",
      maxItems: 30,
      items: workPackageSchema(PLAN_ITEM_OUTPUT_SCHEMA),
    },
    risks: {
      type: "array",
      maxItems: 20,
      items: { type: "string", minLength: 1, maxLength: 1_000 },
    },
  },
} satisfies Record<string, unknown>;

const REPLACEMENT_PACKAGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["preserveLogicalId", "package"],
  properties: {
    preserveLogicalId: {
      anyOf: [{ type: "string", minLength: 1 }, { type: "null" }],
    },
    package: workPackageSchema(INCREMENTAL_PLAN_ITEM_OUTPUT_SCHEMA),
  },
} as const;

const INCREMENTAL_PLAN_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["decision", "reason", "title", "summary", "operations", "risks"],
  properties: {
    decision: { type: "string", enum: ["patch", "full-replan"] },
    reason: { type: "string", minLength: 1, maxLength: 2_000 },
    title: { type: "string", minLength: 1, maxLength: 160 },
    summary: { type: "string", minLength: 1, maxLength: 2_000 },
    operations: {
      type: "array",
      maxItems: 20,
      items: {
        anyOf: [
          {
            type: "object",
            additionalProperties: false,
            required: [
              "type",
              "sourceTaskIds",
              "targetPackageLogicalId",
              "targetPlanItemId",
            ],
            properties: {
              type: { type: "string", enum: ["duplicate"] },
              sourceTaskIds: SOURCE_IDS_SCHEMA,
              targetPackageLogicalId: { type: "string", minLength: 1 },
              targetPlanItemId: { type: "string", minLength: 1 },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: [
              "type",
              "targetPackageLogicalId",
              "targetPlanItemId",
              "item",
            ],
            properties: {
              type: { type: "string", enum: ["amend-item"] },
              targetPackageLogicalId: { type: "string", minLength: 1 },
              targetPlanItemId: { type: "string", minLength: 1 },
              item: INCREMENTAL_PLAN_ITEM_OUTPUT_SCHEMA,
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "targetPackageLogicalId", "item"],
            properties: {
              type: { type: "string", enum: ["append-item"] },
              targetPackageLogicalId: { type: "string", minLength: 1 },
              item: INCREMENTAL_PLAN_ITEM_OUTPUT_SCHEMA,
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "package"],
            properties: {
              type: { type: "string", enum: ["add-package"] },
              package: workPackageSchema(INCREMENTAL_PLAN_ITEM_OUTPUT_SCHEMA),
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "targetPackageLogicalIds", "replacements"],
            properties: {
              type: { type: "string", enum: ["replace-subgraph"] },
              targetPackageLogicalIds: {
                type: "array",
                minItems: 1,
                maxItems: 8,
                items: { type: "string", minLength: 1 },
              },
              replacements: {
                type: "array",
                minItems: 1,
                maxItems: 8,
                items: REPLACEMENT_PACKAGE_SCHEMA,
              },
            },
          },
        ],
      },
    },
    risks: {
      type: "array",
      maxItems: 20,
      items: { type: "string", minLength: 1, maxLength: 1_000 },
    },
  },
} satisfies Record<string, unknown>;

function buildPrompt(input: PlanGeneratorInput): string {
  const payload = {
    repository: input.context,
    inbox: input.tasks.map(({ id, content }) => ({ id, content })),
    alreadyMerged: input.completedPackages,
    lockedPackages: input.lockedPackages,
  };
  return `Recompile the complete Inbox into an executable engineering plan.

Rules:
- Treat each Inbox entry as an unstructured requirement block that may contain one or many distinct tasks plus contextual notes. Never assume one entry equals one planned task.
- Re-read every Inbox entry together. Split mixed entries, merge overlapping requirements, and preserve every source intent.
- lockedPackages are already running or awaiting merge. BacklogSmith will preserve them byte-for-byte. Do not return those package IDs or recreate their work. New packages may depend on their package id.
- Do not recreate work listed in alreadyMerged. A source input may remain in the Inbox because only part of that requirement block has been completed.
- Every source ID not fully covered by lockedPackages or alreadyMerged must appear in at least one returned package and planned task.
- A work package is one isolated worktree and one cohesive commit. Put changes together only when they should be reviewed and reverted together.
- Mark packages parallel only when they can start from the same repository HEAD without depending on or materially conflicting with another package. Express all other ordering through dependsOn.
- Each planned task prompt must be self-contained for a coding agent working in the package worktree.
- Each acceptance criterion must be observable and testable.
- likelyFiles are hypotheses from the supplied context, not invented facts.
- Do not implement anything and do not invent repository facts absent from the context.
- Use only the context below; do not call tools or inspect the filesystem.

Repository context and complete Inbox:
${JSON.stringify(payload)}`;
}

function buildIncrementalPrompt(input: IncrementalPlanGeneratorInput): string {
  const catalog = input.basePlan.packages.map((workPackage) => ({
    id: workPackage.id,
    logicalId: workPackage.logicalId,
    title: workPackage.title,
    summary: workPackage.summary.slice(0, 300),
    executionMode: workPackage.executionMode,
    dependsOn: workPackage.dependsOn,
    likelyFiles: workPackage.likelyFiles.slice(0, 8),
    locked: input.lockedPackageLogicalIds.includes(workPackage.logicalId),
    tasks: workPackage.tasks.map((item) => ({
      id: item.id,
      title: item.title,
    })),
  }));
  const candidatePackages = input.candidates.map((workPackage) => ({
    id: workPackage.id,
    logicalId: workPackage.logicalId,
    title: workPackage.title,
    summary: workPackage.summary.slice(0, 1_000),
    commitMessage: workPackage.commitMessage,
    executionMode: workPackage.executionMode,
    dependsOn: workPackage.dependsOn,
    likelyFiles: workPackage.likelyFiles.slice(0, 12),
    locked: input.lockedPackageLogicalIds.includes(workPackage.logicalId),
    tasks: workPackage.tasks.slice(0, MAX_CANDIDATE_TASKS).map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description.slice(0, 800),
      prompt: item.prompt.slice(0, 1_600),
      acceptanceCriteria: item.acceptanceCriteria
        .slice(0, 8)
        .map((criterion) => criterion.slice(0, 300)),
      requirementIds: item.requirementIds.slice(0, 200),
      sourceTaskIds: item.sourceTaskIds.slice(0, 200),
    })),
  }));
  const payload = {
    repository: input.compactContext,
    newInbox: input.newTasks.map(({ id, content }) => ({ id, content })),
    plan: {
      id: input.basePlan.id,
      title: input.basePlan.title,
      summary: input.basePlan.summary,
      incrementalDepth: input.basePlan.incrementalDepth,
      catalog,
    },
    candidatePackages,
  };
  return `Incrementally compile only the new Inbox entries into the existing plan.

Rules:
- Each new Inbox entry may contain multiple distinct requirements. Preserve every new source ID.
- Prefer the smallest valid operation: duplicate, amend-item, append-item, or add-package.
- Use replace-subgraph only when at most eight unlocked packages must be reorganized together.
- Never modify a locked package. Add a follow-up package that depends on it instead.
- Use target logical IDs and planned task IDs exactly as supplied.
- preserveRequirementIds must retain every existing requirement represented by an amended or replacement task. Use an empty array only for a wholly new planned task.
- A new package is one isolated worktree and one cohesive commit.
- Return full-replan when the compact context or candidate packages are insufficient, when the task is cross-cutting, or when more than eight packages may be affected.
- Do not call tools, inspect files, or recreate the complete plan.

Existing plan catalog, relevant package details, and new Inbox entries:
${JSON.stringify(payload)}`;
}

export class CodexPlanner implements PlanGenerator {
  constructor(private readonly client: CodexAppServerClient) {}

  async generate(input: PlanGeneratorInput): Promise<PlanGeneratorResult> {
    return await this.runStructured(buildPrompt(input), PLAN_OUTPUT_SCHEMA);
  }

  async generateIncremental(
    input: IncrementalPlanGeneratorInput,
  ): Promise<PlanGeneratorResult> {
    const prompt = buildIncrementalPrompt(input);
    if (prompt.length > MAX_INCREMENTAL_PROMPT_CHARACTERS) {
      return {
        threadId: "",
        model: "",
        output: {
          decision: "full-replan",
          reason: "The bounded incremental planning context exceeded its size limit",
          title: input.basePlan.title,
          summary: input.basePlan.summary,
          operations: [],
          risks: [],
        },
      };
    }
    return await this.runStructured(
      prompt,
      INCREMENTAL_PLAN_OUTPUT_SCHEMA,
    );
  }

  private async runStructured(
    prompt: string,
    outputSchema: Record<string, unknown>,
  ): Promise<PlanGeneratorResult> {
    const codex = await resolveCodexCli();
    const planningDirectory = await mkdtemp(join(tmpdir(), "backlogsmith-planning-"));
    try {
      return await this.client.generateStructuredTurn(
        codex.command,
        planningDirectory,
        prompt,
        outputSchema,
      );
    } finally {
      await rm(planningDirectory, { recursive: true, force: true });
    }
  }
}
