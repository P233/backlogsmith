import { describe, expect, test } from "bun:test";
import { CodexConsultant } from "../../../../../../src/bun/infrastructure/agents/codex";
import type { ConsultationResponse, WorktreeContext } from "../../../../../../src/shared/contracts";

const project: WorktreeContext = {
  repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
  worktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "abc123",
  dirty: false,
};

const response: ConsultationResponse = {
  answer: "The current boundary can support a read-only exploration flow.",
  evidence: [{
    path: "src/bun/infrastructure/agents/codex/codex.ts",
    detail: "The App Server client already supports read-only turns.",
  }],
  options: [{
    title: "Separate consultation",
    description: "Keep exploration outside dispatch.",
    tradeoffs: "Adds one persisted conversation model.",
  }],
  recommendation: "Use a separate consultation lifecycle.",
  openQuestions: [],
  proposedTasks: [{
    title: "Add consultation UI",
    details: "Expose the read-only conversation in the workspace panel.",
  }],
};

describe("CodexConsultant", () => {
  test("starts a structured read-only repository consultation", async () => {
    let prompt = "";
    let outputSchema: Record<string, unknown> | undefined;
    const consultant = new CodexConsultant({
      startConsultationTurn: async (_command, cwd, receivedPrompt, schema) => {
        expect(cwd).toBe(project.root);
        prompt = receivedPrompt;
        outputSchema = schema;
        return {
          threadId: "thread-consultation",
          turnId: "turn-consultation",
          model: "gpt-5.3-codex-spark",
          completion: Promise.resolve(JSON.stringify(response)),
        };
      },
      startConsultationFollowupTurn: async () => {
        throw new Error("Unexpected follow-up turn");
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    const execution = await consultant.start(
      project,
      { kind: "project" },
      "Which architecture direction is most feasible?",
    );

    expect(prompt).toContain("Do not edit files");
    expect(prompt).toContain("Which architecture direction is most feasible?");
    expect(outputSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
    });
    await expect(execution.completion).resolves.toEqual(response);
  });

  test("continues a package consultation in the existing thread", async () => {
    let prompt = "";
    const consultant = new CodexConsultant({
      startConsultationTurn: async () => {
        throw new Error("Unexpected new thread");
      },
      startConsultationFollowupTurn: async (
        _command,
        threadId,
        cwd,
        receivedPrompt,
      ) => {
        expect(threadId).toBe("thread-package");
        expect(cwd).toBe(project.root);
        prompt = receivedPrompt;
        return {
          threadId,
          turnId: "turn-package-discussion",
          model: "gpt-5.3-codex-spark",
          completion: Promise.resolve(JSON.stringify(response)),
        };
      },
      interruptWorkspaceTurn: async () => undefined,
    }, async () => ({
      command: "fake-codex",
      source: "path",
      version: "test",
      warning: null,
    }));

    await consultant.followup(
      "thread-package",
      project,
      {
        kind: "package",
        dispatchId: "d4978442-f4bd-43ad-8db2-69784a84990f",
        packageTitle: "Consultation package",
      },
      "What remains risky?",
    );

    expect(prompt).toContain("managed worktree");
    expect(prompt).toContain("What remains risky?");
  });
});
