import { describe, expect, test } from "bun:test";
import {
  parseStoredDispatch,
  parseStoredPlan,
} from "../../../../../src/bun/infrastructure/database";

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
      schemaVersion: 6,
      revisionNumber: 1,
      revisionStartedAt: "2026-07-16T12:00:00.000Z",
      revisionContext: { kind: "implementation" },
      revisionFeedback: [],
      pendingFeedback: [],
      revisions: [],
      activity: [],
      threadPresentationRevision: null,
      reasoningEffort: null,
      taskResults: [],
      problem: null,
      reviewRequired: false,
      review: null,
    });
  });

  test("rehydrates an active legacy conflict revision with its prepared paths", () => {
    const preparation = {
      baseHead: "def456",
      packageHead: "abc123",
      mergeBase: "abc123",
      checkedAt: "2026-07-18T10:07:00.000Z",
      conflicts: [{
        path: ".serena/project.yml",
        kind: "Both added",
        baseDiff: "base diff",
        packageDiff: "package diff",
        conflictDiff: "combined diff",
      }],
      truncated: false,
    };
    const dispatch = parseStoredDispatch(JSON.stringify({
      schemaVersion: 5,
      id: "d4978442-f4bd-43ad-8db2-69784a84990f",
      providerId: "codex",
      repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
      baseWorktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
      worktreeId: "71715187-2435-4185-ad57-9487ad0bfbc0",
      worktreePath: "/repo-feature",
      branch: "backlogsmith/review-ui",
      planId,
      planTitle: "Review plan",
      packageId: "review-ui",
      packageLogicalId: "review-ui",
      packageTitle: "Review UI",
      repositoryHead: preparation.baseHead,
      items: [],
      revisionNumber: 4,
      revisionStartedAt: "2026-07-18T10:08:00.000Z",
      revisionFeedback: [{
        id: "c4743e57-cce3-49aa-a816-0f0af91bd653",
        content:
          "The managed worktree is prepared with Git conflict markers. Resolve the package.",
        requestedAt: "2026-07-18T10:08:00.000Z",
      }],
      pendingFeedback: [],
      revisions: [{
        number: 2,
        repositoryHead: "abc123",
        mergePreparation: preparation,
        feedback: [],
        startedAt: "2026-07-18T10:02:00.000Z",
        completedAt: "2026-07-18T10:03:00.000Z",
        threadId: "implementation-thread",
        turnId: "implementation-turn-2",
        model: "implementation-model",
        reasoningEffort: "high",
        status: "completed",
        agentOutcome: "succeeded",
        finalResponse: "Completed the package revision.",
        validation: [],
        risks: [],
        review: null,
        error: null,
      }],
      activity: [],
      threadId: "implementation-thread",
      threadPresentationRevision: null,
      turnId: "implementation-turn-4",
      model: "implementation-model",
      reasoningEffort: "high",
      status: "blocked",
      agentOutcome: "blocked",
      finalResponse: "Git staging was unavailable.",
      validation: [],
      risks: [],
      reviewRequired: true,
      review: null,
      error: "Git staging was unavailable.",
      mergeStatus: "unavailable",
      mergeDetail: "Conflict revision is blocked",
      mergePreparation: null,
      mergedAt: null,
      mergeCommit: null,
      transitions: [],
      createdAt: "2026-07-18T10:00:00.000Z",
      updatedAt: "2026-07-18T10:09:00.000Z",
    }));

    expect(dispatch.revisionContext).toEqual({
      kind: "conflict-resolution",
      preparation,
    });
    expect(dispatch.revisions[0]?.context).toEqual({ kind: "user-change" });
  });

  test("rehydrates legacy runtime gaps as pending verification", () => {
    const dispatch = parseStoredDispatch(JSON.stringify({
      schemaVersion: 4,
      id: "d4978442-f4bd-43ad-8db2-69784a84990f",
      providerId: "codex",
      repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
      baseWorktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
      worktreeId: "71715187-2435-4185-ad57-9487ad0bfbc0",
      worktreePath: "/repo-feature",
      branch: "backlogsmith/review-ui",
      planId,
      planTitle: "Review plan",
      packageId: "review-ui",
      packageLogicalId: "review-ui",
      packageTitle: "Review UI",
      repositoryHead: "abc123",
      items: [{
        planItemIndex: 0,
        title: "Refine the row actions",
        prompt: "Keep row actions usable at every width.",
        acceptanceCriteria: ["Row actions remain clickable and aligned"],
      }],
      revisionNumber: 1,
      revisionStartedAt: "2026-07-18T10:00:00.000Z",
      revisionFeedback: [],
      pendingFeedback: [],
      revisions: [],
      activity: [],
      threadId: "implementation-thread",
      threadPresentationRevision: null,
      turnId: "implementation-turn",
      model: "implementation-model",
      status: "completed",
      agentOutcome: "succeeded",
      finalResponse: "Implemented the row actions.",
      validation: [],
      risks: [],
      reviewRequired: true,
      review: {
        status: "completed",
        requestedAt: "2026-07-18T10:05:00.000Z",
        completedAt: "2026-07-18T10:06:00.000Z",
        acceptedAt: null,
        threadId: "review-thread",
        model: "review-model",
        summary: "The source is present but runtime behavior was not observed.",
        recommendation: "changes_required",
        criteria: [{
          criterionId: "0:0",
          source: "package",
          planItemIndex: 0,
          planItemTitle: "Refine the row actions",
          criterion: "Row actions remain clickable and aligned",
          verdict: "partial",
          evidence: ["The row action implementation is present"],
          gap:
            "No rendered/runtime verification of row action hit-area overlap or vertical alignment was performed.",
        }],
        changedFiles: ["src/Row.tsx"],
        validation: [],
        gaps: [],
        risks: [],
        worktreeFingerprint: "review-fingerprint",
        acceptedWorktreeFingerprint: null,
        error: null,
      },
      error: null,
      mergeStatus: "blocked",
      mergeDetail: "Merge conflict in 1 file; inspect the conflict preview",
      mergePreparation: {
        baseHead: "abc123",
        packageHead: "def456",
        mergeBase: "abc123",
        checkedAt: "2026-07-18T10:07:00.000Z",
        conflicts: [{
          path: "src/Row.tsx",
          kind: "Both modified",
          baseDiff: "base diff",
          packageDiff: "package diff",
          conflictDiff: "combined diff",
        }],
        truncated: false,
      },
      mergedAt: null,
      mergeCommit: null,
      transitions: [],
      createdAt: "2026-07-18T10:00:00.000Z",
      updatedAt: "2026-07-18T10:06:00.000Z",
    }));

    expect(dispatch.review).toMatchObject({
      recommendation: "manual_review",
      criteria: [{
        verdict: "not_verified",
        gapKind: "verification",
        manualVerification: null,
      }],
    });
    expect(dispatch).toMatchObject({
      schemaVersion: 6,
      reasoningEffort: null,
      mergePreparation: {
        conflicts: [{ path: "src/Row.tsx", kind: "Both modified" }],
      },
    });
  });
});
