import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlanGenerator, PlanGeneratorInput, PlanGeneratorResult } from "./planning-service";
import { CodexAppServerClient, resolveCodexCli } from "./codex";

const PLAN_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "packages", "risks"],
  properties: {
    title: { type: "string", minLength: 1, maxLength: 160 },
    summary: { type: "string", minLength: 1, maxLength: 2_000 },
    packages: {
      type: "array",
      minItems: 1,
      maxItems: 30,
      items: {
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
          sourceTaskIds: {
            type: "array",
            minItems: 1,
            maxItems: 200,
            items: { type: "string", format: "uuid" },
          },
          likelyFiles: {
            type: "array",
            maxItems: 30,
            items: { type: "string", minLength: 1, maxLength: 500 },
          },
          tasks: {
            type: "array",
            minItems: 1,
            maxItems: 20,
            items: {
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
                sourceTaskIds: {
                  type: "array",
                  minItems: 1,
                  maxItems: 200,
                  items: { type: "string", format: "uuid" },
                },
              },
            },
          },
        },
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
  };
  return `Recompile the complete Inbox into an executable engineering plan.

Rules:
- Treat each Inbox entry as an unstructured requirement block that may contain one or many distinct tasks plus contextual notes. Never assume one entry equals one planned task.
- Re-read every Inbox entry together. Split mixed entries, merge overlapping requirements, and preserve every source intent. Every source ID must appear in at least one package or planned task.
- Do not recreate work listed in alreadyMerged. A source input may remain in the Inbox because only part of that requirement block has been completed.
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

export class CodexPlanner implements PlanGenerator {
  constructor(private readonly client: CodexAppServerClient) {}

  async generate(input: PlanGeneratorInput): Promise<PlanGeneratorResult> {
    const codex = await resolveCodexCli();
    const planningDirectory = await mkdtemp(join(tmpdir(), "backlogsmith-planning-"));
    try {
      return await this.client.generateStructuredTurn(
        codex.command,
        planningDirectory,
        buildPrompt(input),
        PLAN_OUTPUT_SCHEMA,
      );
    } finally {
      await rm(planningDirectory, { recursive: true, force: true });
    }
  }
}
