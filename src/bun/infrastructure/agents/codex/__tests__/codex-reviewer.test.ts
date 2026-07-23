import { describe, expect, test } from "bun:test";
import { CodexReviewer } from "../../../../../../src/bun/infrastructure/agents/codex";
import type { DispatchRecord } from "../../../../../../src/shared/contracts";

function dispatch(): DispatchRecord {
  return {
    schemaVersion: 6,
    id: "d4978442-f4bd-43ad-8db2-69784a84990f",
    providerId: "codex",
    repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
    baseWorktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
    worktreeId: "f7be3e36-bf0b-4ee5-99a0-a9351d11645a",
    worktreePath: "/managed/recovery",
    branch: "backlogsmith/recovery",
    planId: "48f60b2f-0535-49aa-805d-171e9863be27",
    planTitle: "Recovery plan",
    packageId: "recovery",
    packageLogicalId: "logical-recovery",
    packageTitle: "Implement recovery",
    repositoryHead: "abc123",
    items: [{
      planItemIndex: 0,
      title: "Implement recovery",
      prompt: "Implement and test recovery.",
      acceptanceCriteria: ["Failed imports can be retried"],
    }],
    revisionNumber: 1,
    revisionStartedAt: "2026-07-18T10:00:00.000Z",
    revisionContext: { kind: "implementation" },
    revisionFeedback: [],
    pendingFeedback: [],
    revisions: [],
    activity: [],
    threadId: "implementation-thread",
    threadPresentationRevision: null,
    turnId: "implementation-turn",
    model: "implementation-model",
    reasoningEffort: "medium",
    status: "completed",
    agentOutcome: "succeeded",
    taskResults: [{
      planItemIndex: 0,
      implementation: "completed",
      verification: "passed",
      evidence: ["Focused tests passed"],
      gaps: [],
    }],
    problem: null,
    finalResponse: "Implemented recovery.",
    validation: ["Focused tests passed"],
    risks: [],
    reviewRequired: true,
    review: null,
    error: null,
    mergeStatus: "unavailable",
    mergeDetail: "Independent acceptance review is starting",
    mergePreparation: null,
    mergedAt: null,
    mergeCommit: null,
    transitions: [],
    createdAt: "2026-07-18T10:00:00.000Z",
    updatedAt: "2026-07-18T10:05:00.000Z",
  };
}

const codexResolution = async () => ({
  command: "fake-codex",
  source: "path" as const,
  version: "test",
  warning: null,
});

describe("CodexReviewer", () => {
  test("reviews the largest valid planned package without truncating criteria", async () => {
    const largeDispatch: DispatchRecord = {
      ...dispatch(),
      items: Array.from({ length: 20 }, (_, planItemIndex) => ({
        planItemIndex,
        title: `Task ${planItemIndex + 1}`,
        prompt: `Implement task ${planItemIndex + 1}.`,
        acceptanceCriteria: Array.from(
          { length: 12 },
          (_, criterionIndex) =>
            `Criterion ${planItemIndex + 1}.${criterionIndex + 1}`,
        ),
      })),
    };
    const criteria = largeDispatch.items.flatMap((item) =>
      item.acceptanceCriteria.map((_criterion, criterionIndex) => ({
        criterionId: `${item.planItemIndex}:${criterionIndex}`,
        verdict: "passed" as const,
        evidence: ["Verified in the focused test fixture"],
        gap: null,
        gapKind: null,
      }))
    );
    let schema: Record<string, unknown> | null = null;
    const reviewer = new CodexReviewer({
      startReviewTurn: async (_command, _cwd, _prompt, outputSchema) => {
        schema = outputSchema;
        return {
          threadId: "review-thread",
          turnId: "review-turn",
          model: "review-model",
          completion: Promise.resolve(JSON.stringify({
            summary: "All package criteria are verified.",
            recommendation: "approve",
            criteria,
            changedFiles: [],
            validation: ["Focused fixture validation passed"],
            gaps: [],
            risks: [],
          })),
        };
      },
    }, codexResolution);

    const execution = await reviewer.start({ dispatch: largeDispatch });
    expect((await execution.completion).criteria).toHaveLength(240);
    expect(JSON.stringify(schema)).toContain('"maxItems":500');
  });

  test("requests a read-only structured review and preserves criterion identity", async () => {
    let received:
      | { command: string; cwd: string; prompt: string; schema: Record<string, unknown> }
      | undefined;
    const reviewer = new CodexReviewer({
      startReviewTurn: async (command, cwd, prompt, schema) => {
        received = { command, cwd, prompt, schema };
        return {
          threadId: "review-thread",
          turnId: "review-turn",
          model: "review-model",
          completion: Promise.resolve(JSON.stringify({
            summary: "Recovery is implemented and covered.",
            recommendation: "approve",
            criteria: [{
              criterionId: "0:0",
              verdict: "passed",
              evidence: ["tests/recovery.test.ts covers retry behavior"],
              gap: null,
              gapKind: null,
            }],
            changedFiles: ["src/recovery.ts", "tests/recovery.test.ts"],
            validation: ["Focused recovery tests passed"],
            gaps: [],
            risks: [],
          })),
        };
      },
    }, codexResolution);

    const execution = await reviewer.start({ dispatch: dispatch() });
    expect(received).toMatchObject({
      command: "fake-codex",
      cwd: "/managed/recovery",
    });
    expect(received?.prompt).toContain('"criterionId":"0:0"');
    expect(received?.prompt).toContain("Treat the implementation agent report only as a claim");
    await expect(execution.completion).resolves.toMatchObject({
      recommendation: "approve",
      criteria: [{ criterionId: "0:0", verdict: "passed" }],
    });
  });

  test("rejects a report that omits an acceptance criterion", async () => {
    const reviewer = new CodexReviewer({
      startReviewTurn: async () => ({
        threadId: "review-thread",
        turnId: "review-turn",
        model: "review-model",
        completion: Promise.resolve(JSON.stringify({
          summary: "No criterion result.",
          recommendation: "manual_review",
          criteria: [],
          changedFiles: [],
          validation: [],
          gaps: ["Acceptance coverage is missing"],
          risks: [],
        })),
      }),
    }, codexResolution);

    const execution = await reviewer.start({ dispatch: dispatch() });
    await expect(execution.completion).rejects.toThrow(
      "Codex omitted 1 acceptance criterion",
    );
  });

  test("reviews revision feedback as an additional acceptance criterion", async () => {
    const revised = {
      ...dispatch(),
      revisionNumber: 2,
      revisionFeedback: [{
        id: "7d438930-604f-4bb5-949b-6d1e9f6d52c0",
        content: "Keep retry disabled while recovery is running.",
        requestedAt: "2026-07-18T10:06:00.000Z",
      }],
    };
    let receivedPrompt = "";
    const reviewer = new CodexReviewer({
      startReviewTurn: async (_command, _cwd, prompt) => {
        receivedPrompt = prompt;
        return {
          threadId: "review-thread",
          turnId: "review-turn",
          model: "review-model",
          completion: Promise.resolve(JSON.stringify({
            summary: "The original and revised criteria are verified.",
            recommendation: "approve",
            criteria: [
              {
                criterionId: "0:0",
                verdict: "passed",
                evidence: ["Recovery tests pass"],
                gap: null,
                gapKind: null,
              },
              {
                criterionId: "revision:7d438930-604f-4bb5-949b-6d1e9f6d52c0",
                verdict: "passed",
                evidence: ["The retry action is disabled during recovery"],
                gap: null,
                gapKind: null,
              },
            ],
            changedFiles: ["src/recovery.ts"],
            validation: ["Focused tests passed"],
            gaps: [],
            risks: [],
          })),
        };
      },
    }, codexResolution);

    const execution = await reviewer.start({ dispatch: revised });
    expect(receivedPrompt).toContain("Keep retry disabled while recovery is running.");
    await expect(execution.completion).resolves.toMatchObject({
      criteria: [
        { criterionId: "0:0" },
        { criterionId: "revision:7d438930-604f-4bb5-949b-6d1e9f6d52c0" },
      ],
    });
  });
});
