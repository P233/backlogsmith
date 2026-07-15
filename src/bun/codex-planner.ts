import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlanGenerator, PlanGeneratorInput, PlanGeneratorResult } from "./planning-service";
import { CodexAppServerClient, resolveCodexCli } from "./codex";

const PLAN_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "items", "risks"],
  properties: {
    title: { type: "string", minLength: 1, maxLength: 160 },
    summary: { type: "string", minLength: 1, maxLength: 2_000 },
    items: {
      type: "array",
      minItems: 1,
      maxItems: 30,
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
            maxItems: 30,
            uniqueItems: true,
            items: { type: "string", format: "uuid" },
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
    tasks: input.tasks.map(({ id, title, details }) => ({ id, title, details })),
  };
  return `Organize the selected raw tasks into an executable engineering plan.

Rules:
- Preserve every selected task's intent. Every task ID must appear in at least one plan item.
- Merge tasks only when they describe the same outcome or share an inseparable implementation boundary.
- Order plan items by real technical dependency, risk reduction, and verification needs.
- Each prompt must be self-contained for a coding agent working in the current repository.
- Each acceptance criterion must be observable and testable.
- Do not implement anything and do not invent repository facts absent from the context.
- Use only the context below; do not call tools or inspect the filesystem.

Repository context and selected tasks:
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
