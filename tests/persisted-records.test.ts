import { describe, expect, test } from "bun:test";
import {
  parseStoredDispatch,
  parseStoredPlan,
} from "../src/bun/persisted-records";

const sourceTaskId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";
const planId = "48f60b2f-0535-49aa-805d-171e9863be27";

describe("persisted record compatibility", () => {
  test("upgrades a schema v1 plan to requirement-aware revision data", () => {
    const plan = parseStoredPlan(JSON.stringify({
      schemaVersion: 1,
      id: planId,
      repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
      worktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
      worktreePath: "/repo",
      repositoryHead: "abc123",
      repositoryDirty: false,
      title: "Legacy plan",
      summary: "Legacy plan summary",
      sourceTasks: [{
        id: sourceTaskId,
        content: "Implement the legacy behavior",
        updatedAt: "2026-07-16T12:00:00.000Z",
      }],
      contextFiles: [],
      packages: [{
        id: "legacy-package",
        title: "Legacy package",
        summary: "Legacy package summary",
        commitMessage: "feat: legacy package",
        executionMode: "parallel",
        dependsOn: [],
        sourceTaskIds: [sourceTaskId],
        likelyFiles: [],
        tasks: [{
          title: "Implement legacy behavior",
          description: "Implement the behavior.",
          prompt: "Implement and verify the behavior.",
          acceptanceCriteria: ["The behavior works"],
          sourceTaskIds: [sourceTaskId],
        }],
      }],
      risks: [],
      model: "legacy-model",
      createdAt: "2026-07-16T12:00:00.000Z",
    }));

    expect(plan).toMatchObject({
      schemaVersion: 2,
      parentPlanId: null,
      generationMode: "full",
      contextFingerprint: "",
      incrementalDepth: 0,
    });
    expect(plan.requirements).toHaveLength(1);
    expect(plan.packages[0]?.logicalId).toBe(`legacy:${planId}:legacy-package`);
    expect(plan.packages[0]?.tasks[0]?.requirementIds).toEqual([
      `legacy:${sourceTaskId}`,
    ]);
  });

  test("upgrades a schema v1 dispatch to package revision data", () => {
    const dispatch = parseStoredDispatch(JSON.stringify({
      schemaVersion: 1,
      id: "d4978442-f4bd-43ad-8db2-69784a84990f",
      providerId: "codex",
      repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
      baseWorktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
      worktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
      worktreePath: "/repo",
      branch: "backlogsmith/legacy",
      planId,
      planTitle: "Legacy plan",
      packageId: "legacy-package",
      packageTitle: "Legacy package",
      repositoryHead: "abc123",
      items: [],
      threadId: null,
      turnId: null,
      model: null,
      status: "interrupted",
      agentOutcome: null,
      finalResponse: null,
      validation: [],
      risks: [],
      error: null,
      mergeStatus: "unavailable",
      mergeDetail: "Interrupted",
      mergedAt: null,
      mergeCommit: null,
      transitions: [],
      createdAt: "2026-07-16T12:00:00.000Z",
      updatedAt: "2026-07-16T12:00:00.000Z",
    }));

    expect(dispatch.packageLogicalId).toBe(`legacy:${planId}:legacy-package`);
    expect(dispatch).toMatchObject({
      schemaVersion: 3,
      revisionNumber: 1,
      revisionStartedAt: "2026-07-16T12:00:00.000Z",
      revisionFeedback: [],
      pendingFeedback: [],
      revisions: [],
      reviewRequired: false,
      review: null,
    });
  });
});
