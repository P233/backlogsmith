import { describe, expect, test } from "bun:test";
import { AppStore } from "../../../../../src/bun/infrastructure/database";
import { dispatchCriterionDefinitions } from "../../../../../src/bun/modules/dispatch";
import {
  DispatchService,
  DispatchStartUncertainError,
  type DispatchCompletion,
  type DispatchExecution,
  type DispatchExecutor,
  type DispatchExecutorInput,
  type DispatchReviewCompletion,
  type DispatchReviewer,
  type DispatchWorktreeManager,
} from "../../../../../src/bun/modules/dispatch";
import type { RegisteredProject } from "../../../../../src/bun/modules/projects";
import { isDispatchRetryable } from "../../../../../src/shared/contracts";
import type {
  DispatchFeedback,
  DispatchRecord,
  PlanRecord,
  RepositoryContextSnapshot,
  WorkPackage,
  WorktreeContext,
} from "../../../../../src/shared/contracts";

const planId = "48f60b2f-0535-49aa-805d-171e9863be27";
const firstDispatchId = "d4978442-f4bd-43ad-8db2-69784a84990f";
const secondDispatchId = "7d438930-604f-4bb5-949b-6d1e9f6d52c0";
const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const baseWorktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
const managedAId = "f7be3e36-bf0b-4ee5-99a0-a9351d11645a";
const managedBId = "801b6f76-b467-498d-a4da-dc98af855bf4";
const firstSourceId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";
const secondSourceId = "14e97740-dfd3-44ad-8a21-4f518af5b9b0";
const project: WorktreeContext = {
  repositoryId,
  worktreeId: baseWorktreeId,
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "abc123",
  dirty: false,
};
const context: RepositoryContextSnapshot = {
  project: { name: "repo", branch: "main", head: "abc123", dirty: false },
  topLevelEntries: ["src", "tests"],
  trackedPaths: ["src/main.ts", "tests/main.test.ts"],
  workingTreeChanges: [],
  recentCommits: ["abc123 Current work"],
  files: [{ path: "README.md", content: "Repo", truncated: false }],
  warnings: [],
};

function workPackage(id: string, sourceTaskId: string): WorkPackage {
  const requirementId = `requirement-${id}`;
  return {
    id,
    logicalId: `logical-${id}`,
    title: id === "recovery" ? "Implement recovery" : "Expose recovery status",
    summary: "One cohesive package.",
    commitMessage: `feat: ${id}`,
    executionMode: "parallel",
    dependsOn: [],
    requirementIds: [requirementId],
    sourceTaskIds: [sourceTaskId],
    likelyFiles: [],
    tasks: [{
      id: `plan-item-${id}`,
      title: id,
      description: "Implement the package.",
      prompt: "Implement the package with focused tests.",
      acceptanceCriteria: ["The package is complete"],
      requirementIds: [requirementId],
      sourceTaskIds: [sourceTaskId],
    }],
  };
}

function succeeded(summary = "Implemented the package."): DispatchCompletion {
  return {
    outcome: "succeeded",
    summary,
    validation: ["Tests passed"],
    risks: [],
    taskResults: [{
      planItemIndex: 0,
      implementation: "completed",
      verification: "passed",
      evidence: ["Tests passed"],
      gaps: [],
    }],
  };
}

function acceptedReview(
  fingerprint = "review-fingerprint",
): NonNullable<DispatchRecord["review"]> {
  return {
    status: "accepted",
    requestedAt: "2026-07-15T14:45:00.000Z",
    completedAt: "2026-07-15T14:50:00.000Z",
    acceptedAt: "2026-07-15T14:55:00.000Z",
    threadId: "review-thread",
    model: "review-model",
    summary: "Approved",
    recommendation: "approve",
    criteria: [],
    changedFiles: [],
    validation: [],
    gaps: [],
    risks: [],
    worktreeFingerprint: fingerprint,
    acceptedWorktreeFingerprint: fingerprint,
    error: null,
  };
}

const approvedReviewer: DispatchReviewer = {
  beginShutdown: () => undefined,
  start: async ({ dispatch }) => ({
    threadId: "review-thread",
    model: "review-model",
    completion: Promise.resolve({
      summary: "Every acceptance criterion is supported by the implementation.",
      recommendation: "approve",
      criteria: dispatchCriterionDefinitions(dispatch).map((criterion) => ({
        criterionId: criterion.criterionId,
        verdict: "passed" as const,
        evidence: ["Focused tests passed"],
        gap: null,
        gapKind: null,
      })),
      changedFiles: ["src/recovery.ts"],
      validation: ["Focused tests passed"],
      gaps: [],
      risks: [],
    }),
  }),
};

const plan: PlanRecord = {
  schemaVersion: 2,
  id: planId,
  parentPlanId: null,
  generationMode: "full",
  contextFingerprint: "context-1",
  incrementalDepth: 0,
  repositoryId,
  worktreeId: baseWorktreeId,
  worktreePath: "/repo",
  repositoryHead: "abc123",
  repositoryDirty: false,
  title: "Recovery plan",
  summary: "Compile the Inbox into independent packages.",
  sourceTasks: [
    { id: firstSourceId, content: "Implement recovery", updatedAt: "2026-07-15T12:00:00.000Z" },
    { id: secondSourceId, content: "Expose status", updatedAt: "2026-07-15T12:00:00.000Z" },
  ],
  requirements: [
    {
      id: "requirement-recovery",
      sourceTaskId: firstSourceId,
      title: "recovery",
      description: "Implement the package.",
    },
    {
      id: "requirement-recovery-status",
      sourceTaskId: secondSourceId,
      title: "recovery-status",
      description: "Implement the package.",
    },
  ],
  contextFiles: ["README.md"],
  packages: [
    workPackage("recovery", firstSourceId),
    workPackage("recovery-status", secondSourceId),
  ],
  risks: [],
  model: "test-model",
  createdAt: "2026-07-15T14:00:00.000Z",
};

const DISPATCH_SELECTION = {
  model: "test-model",
  reasoningEffort: "medium",
} as const;

function storedDispatch(
  workPackage: WorkPackage,
  status: DispatchRecord["status"],
  overrides: Partial<DispatchRecord> = {},
): DispatchRecord {
  return {
    schemaVersion: 6,
    id: crypto.randomUUID(),
    providerId: "test-agent",
    repositoryId,
    baseWorktreeId,
    worktreeId: baseWorktreeId,
    worktreePath: "/repo",
    branch: `backlogsmith/${workPackage.id}`,
    planId,
    planTitle: plan.title,
    packageId: workPackage.id,
    packageLogicalId: workPackage.logicalId,
    packageTitle: workPackage.title,
    repositoryHead: plan.repositoryHead,
    items: workPackage.tasks.map((item, planItemIndex) => ({
      planItemIndex,
      title: item.title,
      prompt: item.prompt,
      acceptanceCriteria: item.acceptanceCriteria,
    })),
    revisionNumber: 1,
    revisionStartedAt: "2026-07-15T14:30:00.000Z",
    revisionContext: { kind: "implementation" },
    revisionFeedback: [],
    pendingFeedback: [],
    revisions: [],
    activity: [],
    threadId: null,
    threadPresentationRevision: null,
    turnId: null,
    model: null,
    reasoningEffort: null,
    status,
    agentOutcome: null,
    taskResults: [],
    problem: null,
    finalResponse: null,
    validation: [],
    risks: [],
    reviewRequired: true,
    review: null,
    error: status === "failed" ? "Fixture failure" : null,
    mergeStatus: "unavailable",
    mergeDetail: "Fixture dispatch",
    mergePreparation: null,
    mergedAt: null,
    mergeCommit: null,
    transitions: [],
    createdAt: "2026-07-15T14:30:00.000Z",
    updatedAt: "2026-07-15T14:30:00.000Z",
    ...overrides,
  };
}

const registered: RegisteredProject = {
  project: {
    repository: {
      id: repositoryId,
      name: "repo",
      commonDirectory: "/repo/.git",
      originUrl: null,
      createdAt: "2026-07-15T11:00:00.000Z",
      updatedAt: "2026-07-15T11:00:00.000Z",
    },
    worktrees: [{
      id: baseWorktreeId,
      repositoryId,
      root: "/repo",
      gitDirectory: "/repo/.git",
      branch: "main",
      head: "abc123",
      dirty: false,
      state: "available",
      isMain: true,
      lastSeenAt: "2026-07-15T11:00:00.000Z",
    }],
  },
  selected: project,
};

function createService(
  executor: DispatchExecutor,
  currentContext = context,
  beforeCreate: (() => Promise<void>) | null = null,
  finalizeResult: Awaited<ReturnType<DispatchWorktreeManager["finalize"]>> = {
    status: "ready",
    detail: "Ready to merge",
  },
  sourcePlan: PlanRecord = plan,
  reviewer: DispatchReviewer = approvedReviewer,
) {
  const store = new AppStore(":memory:");
  store.saveProject(registered.project);
  for (const source of sourcePlan.sourceTasks) {
    store.createTask({
      id: source.id,
      repositoryId,
      content: source.content,
      status: "inbox",
      createdAt: source.updatedAt,
      updatedAt: source.updatedAt,
    }, "/repo");
  }
  store.recordPlan(sourcePlan, context, "planning-thread");
  const dispatchIds = [firstDispatchId, secondDispatchId];
  let finalizeCalls = 0;
  let createCalls = 0;
  let mergeCalls = 0;
  let beginConflictResolutionCalls = 0;
  let stageResolvedConflictsCalls = 0;
  let restoreConflictResolutionCalls = 0;
  let discardCalls = 0;
  let cleanupCalls = 0;
  let hasReviewableChanges = true;
  let hasReviewableChangesImplementation: (() => Promise<boolean>) | null = null;
  let hasUnresolvedConflicts = false;
  let reviewFingerprint = "review-fingerprint";
  let reviewFingerprintImplementation: (() => Promise<string>) | null = null;
  let prepareMergeResult: Awaited<ReturnType<DispatchWorktreeManager["prepareMerge"]>> = {
    status: "ready",
    detail: "Ready to merge",
    preparation: {
      baseHead: "abc123",
      packageHead: "def456",
      mergeBase: "abc123",
      conflicts: [],
      truncated: false,
    },
  };
  let cleanupImplementation: (dispatch: DispatchRecord) => Promise<void> =
    async () => undefined;
  let stageResolvedConflictsImplementation: () => Promise<void> = async () => {
    hasUnresolvedConflicts = false;
  };
  let mergeImplementation: (dispatch: DispatchRecord) => Promise<string> =
    async () => "merge123";
  const worktrees: DispatchWorktreeManager = {
    create: async (_base, _plan, item) => {
      createCalls += 1;
      await beforeCreate?.();
      const isFirst = item.id === "recovery";
      const id = isFirst ? managedAId : managedBId;
      const root = isFirst ? "/managed/recovery" : "/managed/status";
      const branch = `backlogsmith/${item.id}`;
      const record = {
        id,
        repositoryId,
        root,
        gitDirectory: `/repo/.git/worktrees/${item.id}`,
        branch,
        head: "abc123",
        dirty: false,
        state: "available" as const,
        isMain: false,
        lastSeenAt: "2026-07-15T15:00:00.000Z",
      };
      const projectRecord = {
        ...registered.project,
        worktrees: [...registered.project.worktrees, record],
      };
      store.saveProject(projectRecord);
      return {
        branch,
        registered: {
          project: projectRecord,
          selected: {
            repositoryId,
            worktreeId: id,
            root,
            name: "repo",
            branch,
            head: "abc123",
            dirty: false,
          },
        },
      };
    },
    discard: async () => {
      discardCalls += 1;
    },
    cleanupPersisted: async (dispatch) => {
      cleanupCalls += 1;
      await cleanupImplementation(dispatch);
    },
    evaluate: async () => ({ status: "ready", detail: "Ready to merge" }),
    prepareMerge: async () => prepareMergeResult,
    hasReviewableChanges: async () => hasReviewableChangesImplementation
      ? await hasReviewableChangesImplementation()
      : hasReviewableChanges,
    hasUnresolvedConflicts: async () => hasUnresolvedConflicts,
    stageResolvedConflicts: async () => {
      stageResolvedConflictsCalls += 1;
      await stageResolvedConflictsImplementation();
    },
    discardGeneratedArtifacts: async () => [],
    beginConflictResolution: async () => {
      beginConflictResolutionCalls += 1;
    },
    restoreConflictResolution: async () => {
      restoreConflictResolutionCalls += 1;
    },
    finalize: async (_dispatch, _commitMessage, expectedFingerprint) => {
      expect(expectedFingerprint).toBe(reviewFingerprint);
      finalizeCalls += 1;
      return finalizeResult;
    },
    reviewFingerprint: async () => reviewFingerprintImplementation
      ? await reviewFingerprintImplementation()
      : reviewFingerprint,
    merge: async (dispatch) => {
      mergeCalls += 1;
      return await mergeImplementation(dispatch);
    },
  };
  const service = new DispatchService(store, executor, reviewer, worktrees, {
    collectContext: async () => currentContext,
    createId: () => dispatchIds.shift() ?? crypto.randomUUID(),
    now: () => new Date("2026-07-15T15:00:00.000Z"),
  });
  return {
    service,
    store,
    getCreateCalls: () => createCalls,
    getCleanupCalls: () => cleanupCalls,
    getDiscardCalls: () => discardCalls,
    getFinalizeCalls: () => finalizeCalls,
    getMergeCalls: () => mergeCalls,
    getBeginConflictResolutionCalls: () => beginConflictResolutionCalls,
    getStageResolvedConflictsCalls: () => stageResolvedConflictsCalls,
    getRestoreConflictResolutionCalls: () => restoreConflictResolutionCalls,
    setHasReviewableChanges: (value: boolean) => {
      hasReviewableChanges = value;
    },
    setHasReviewableChangesImplementation: (
      implementation: () => Promise<boolean>,
    ) => {
      hasReviewableChangesImplementation = implementation;
    },
    setHasUnresolvedConflicts: (value: boolean) => {
      hasUnresolvedConflicts = value;
    },
    setStageResolvedConflictsImplementation: (
      implementation: () => Promise<void>,
    ) => {
      stageResolvedConflictsImplementation = implementation;
    },
    setReviewFingerprint: (value: string) => {
      reviewFingerprint = value;
    },
    setReviewFingerprintImplementation: (
      implementation: () => Promise<string>,
    ) => {
      reviewFingerprintImplementation = implementation;
    },
    setCleanupImplementation: (
      implementation: (dispatch: DispatchRecord) => Promise<void>,
    ) => {
      cleanupImplementation = implementation;
    },
    setMergeImplementation: (
      implementation: (dispatch: DispatchRecord) => Promise<string>,
    ) => {
      mergeImplementation = implementation;
    },
    setPrepareMergeResult: (
      result: Awaited<ReturnType<DispatchWorktreeManager["prepareMerge"]>>,
    ) => {
      prepareMergeResult = result;
    },
  };
}

describe("DispatchService", () => {
  test("prepares one readable thread presentation per package revision", async () => {
    let presentationCalls = 0;
    let releasePresentation!: () => void;
    const presentationGate = new Promise<void>((resolve) => {
      releasePresentation = resolve;
    });
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("Unexpected dispatch start");
      },
      prepareThreadForViewing: async () => {
        presentationCalls += 1;
        if (presentationCalls === 1) {
          await presentationGate;
        }
      },
    };
    const { service, store } = createService(executor);
    store.recordDispatch(storedDispatch(plan.packages[0]!, "completed", {
      id: firstDispatchId,
      threadId: "thread-1",
      turnId: "turn-1",
      agentOutcome: "succeeded",
      finalResponse: "Implemented the package.",
    }));

    const first = service.prepareThreadForViewing({ dispatchId: firstDispatchId });
    while (presentationCalls === 0) {
      await Bun.sleep(1);
    }
    expect(() => service.assertPackagePresentationIdle(firstDispatchId)).toThrow(
      "readable package report",
    );
    const concurrent = service.prepareThreadForViewing({ dispatchId: firstDispatchId });
    releasePresentation();
    await expect(Promise.all([first, concurrent])).resolves.toEqual([
      "thread-1",
      "thread-1",
    ]);
    expect(presentationCalls).toBe(1);
    expect(store.getDispatch(firstDispatchId)?.threadPresentationRevision).toBe(1);
    expect(() => service.assertPackagePresentationIdle(firstDispatchId)).not.toThrow();

    await expect(
      service.prepareThreadForViewing({ dispatchId: firstDispatchId }),
    ).resolves.toBe("thread-1");
    expect(presentationCalls).toBe(1);

    const revision = store.getDispatch(firstDispatchId)!;
    store.updateDispatch({
      ...revision,
      revisionNumber: 2,
      finalResponse: "Updated the package.",
    });
    await expect(
      service.prepareThreadForViewing({ dispatchId: firstDispatchId }),
    ).resolves.toBe("thread-1");
    expect(presentationCalls).toBe(2);
    expect(store.getDispatch(firstDispatchId)?.threadPresentationRevision).toBe(2);
    store.close();
  });

  test("does not open a Codex thread before the active package turn finishes", async () => {
    let presentationCalls = 0;
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("Unexpected dispatch start");
      },
      prepareThreadForViewing: async () => {
        presentationCalls += 1;
      },
    };
    const { service, store } = createService(executor);
    store.recordDispatch(storedDispatch(plan.packages[0]!, "running", {
      id: firstDispatchId,
      threadId: "thread-1",
      turnId: "turn-1",
    }));

    await expect(
      service.prepareThreadForViewing({ dispatchId: firstDispatchId }),
    ).rejects.toThrow(
      "Wait for the active package turn to finish before opening it in Codex",
    );
    expect(presentationCalls).toBe(0);
    expect(store.getDispatch(firstDispatchId)?.threadPresentationRevision).toBeNull();
    store.close();
  });

  test("publishes cleared review activity when a review fails to start", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded()),
      }),
    };
    const reviewer: DispatchReviewer = {
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("Review provider unavailable");
      },
    };
    const { service, store } = createService(
      executor,
      context,
      null,
      undefined,
      plan,
      reviewer,
    );
    const publishedReviewCounts: number[] = [];
    const reviewFailed = new Promise<void>((resolve) => {
      service.setListener(() => {
        publishedReviewCounts.push(service.activeReviewCount());
        if (store.getDispatch(firstDispatchId)?.review?.status === "failed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewFailed;
    while (service.isActive()) {
      await Bun.sleep(1);
    }

    expect(service.activeReviewCount()).toBe(0);
    expect(publishedReviewCounts).toContain(1);
    expect(publishedReviewCounts.at(-1)).toBe(0);
    store.close();
  });

  test("reviews a completed package before user acceptance creates merge readiness", async () => {
    let finish!: (response: DispatchCompletion) => void;
    let reportActivity!: DispatchExecutorInput["onActivity"];
    const completion = new Promise<DispatchCompletion>((resolve) => {
      finish = resolve;
    });
    let receivedRoot = "";
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async (input): Promise<DispatchExecution> => {
        receivedRoot = input.project.root;
        expect(input.workPackage.id).toBe("recovery");
        expect(input.model).toBe(DISPATCH_SELECTION.model);
        expect(input.reasoningEffort).toBe(DISPATCH_SELECTION.reasoningEffort);
        reportActivity = input.onActivity;
        input.onActivity({
          at: "2026-07-15T14:31:00.000Z",
          detail: null,
          id: "turn-1:command-1",
          kind: "command",
          status: "running",
          title: "Running tests",
        });
        return {
          threadId: "thread-1",
          turnId: "turn-1",
          model: "test-model",
          completion,
        };
      },
    };
    const { service, store, getFinalizeCalls } = createService(executor);
    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });

    const snapshot = await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    expect(receivedRoot).toBe("/managed/recovery");
    expect(snapshot.dispatches[0]).toMatchObject({
      id: firstDispatchId,
      baseWorktreeId,
      worktreeId: managedAId,
      branch: "backlogsmith/recovery",
      model: DISPATCH_SELECTION.model,
      reasoningEffort: DISPATCH_SELECTION.reasoningEffort,
      status: "running",
      activity: [{
        id: "turn-1:command-1",
        revisionNumber: 1,
        kind: "command",
        status: "running",
        title: "Running tests",
        detail: null,
        startedAt: "2026-07-15T14:31:00.000Z",
        completedAt: null,
      }],
    });

    reportActivity({
      at: "2026-07-15T14:32:00.000Z",
      detail: "Completed · 1.0s",
      id: "turn-1:command-1",
      kind: "command",
      status: "completed",
      title: "Tests completed",
    });
    expect(store.getDispatch(firstDispatchId)?.activity).toEqual([{
      id: "turn-1:command-1",
      revisionNumber: 1,
      kind: "command",
      status: "completed",
      title: "Tests completed",
      detail: "Completed · 1.0s",
      startedAt: "2026-07-15T14:31:00.000Z",
      completedAt: "2026-07-15T14:32:00.000Z",
    }]);

    finish(succeeded("Implemented and validated the package."));
    await reviewed;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "completed",
      mergeStatus: "unavailable",
      agentOutcome: "succeeded",
      finalResponse: "Implemented and validated the package.",
      validation: ["Tests passed"],
      review: {
        status: "completed",
        recommendation: "approve",
        criteria: [{
          criterion: "The package is complete",
          verdict: "passed",
        }],
      },
    });
    expect(getFinalizeCalls()).toBe(0);

    await service.acceptReview({ dispatchId: firstDispatchId });
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      mergeStatus: "ready",
      review: { status: "accepted" },
    });
    expect(getFinalizeCalls()).toBe(1);
    store.close();
  });

  test("accepts and merges a reviewed package in one base-locked operation", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The executor is not used");
      },
    };
    const { service, store, getFinalizeCalls, getMergeCalls } = createService(executor);
    store.recordDispatch(storedDispatch(plan.packages[0]!, "completed", {
      id: firstDispatchId,
      agentOutcome: "succeeded",
      review: {
        ...acceptedReview(),
        status: "completed",
        acceptedAt: null,
        acceptedWorktreeFingerprint: null,
      },
    }));

    await service.acceptAndMerge({ dispatchId: firstDispatchId });

    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      mergeStatus: "merged",
      mergeCommit: "merge123",
      review: { status: "accepted" },
    });
    expect(getFinalizeCalls()).toBe(1);
    expect(getMergeCalls()).toBe(1);
    store.close();
  });

  test("accepts a reviewed package but preserves a conflict preview instead of merging", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The executor is not used");
      },
    };
    const conflictPreparation = {
      baseHead: "abc123",
      packageHead: "def456",
      mergeBase: "abc123",
      conflicts: [{
        path: "src/feature.ts",
        kind: "Both modified",
        baseDiff: "base diff",
        packageDiff: "package diff",
        conflictDiff: "combined diff",
      }],
      truncated: false,
    };
    const { service, store, getMergeCalls } = createService(
      executor,
      context,
      null,
      {
        status: "blocked",
        detail: "Merge conflict in 1 file; inspect the conflict preview",
        acceptedWorktreeFingerprint: "review-fingerprint",
        preparation: conflictPreparation,
      },
    );
    store.recordDispatch(storedDispatch(plan.packages[0]!, "completed", {
      id: firstDispatchId,
      agentOutcome: "succeeded",
      review: {
        ...acceptedReview(),
        status: "completed",
        acceptedAt: null,
        acceptedWorktreeFingerprint: null,
      },
    }));

    await service.acceptAndMerge({ dispatchId: firstDispatchId });

    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      mergeStatus: "blocked",
      mergePreparation: {
        ...conflictPreparation,
        checkedAt: "2026-07-15T15:00:00.000Z",
      },
      review: { status: "accepted" },
    });
    expect(getMergeCalls()).toBe(0);
    store.close();
  });

  test("starts conflict resolution as a new revision and requires a fresh review", async () => {
    let finish!: (response: DispatchCompletion) => void;
    const completion = new Promise<DispatchCompletion>((resolve) => {
      finish = resolve;
    });
    let revisionFeedback: string[] = [];
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The initial executor is not used");
      },
      revise: async (input) => {
        revisionFeedback = input.feedback.map((item) => item.content);
        return {
          threadId: "thread-1",
          turnId: "turn-2",
          model: "test-model",
          completion,
        };
      },
    };
    const {
      service,
      store,
      getBeginConflictResolutionCalls,
      getStageResolvedConflictsCalls,
      getRestoreConflictResolutionCalls,
    } = createService(executor);
    store.recordDispatch(storedDispatch(plan.packages[0]!, "completed", {
      id: firstDispatchId,
      threadId: "thread-1",
      turnId: "turn-1",
      agentOutcome: "succeeded",
      review: acceptedReview(),
      mergeStatus: "blocked",
      mergeDetail: "Merge conflict in 1 file; inspect the conflict preview",
      mergePreparation: {
        baseHead: "abc123",
        packageHead: "def456",
        mergeBase: "abc123",
        checkedAt: "2026-07-15T14:58:00.000Z",
        conflicts: [{
          path: "src/feature.ts",
          kind: "Both modified",
          baseDiff: "base diff",
          packageDiff: "package diff",
          conflictDiff: "combined diff",
        }],
        truncated: false,
      },
    }));

    await service.resolveConflicts({ dispatchId: firstDispatchId });

    expect(getBeginConflictResolutionCalls()).toBe(1);
    expect(getRestoreConflictResolutionCalls()).toBe(0);
    expect(revisionFeedback[0]).toContain("Resolve this package against base");
    expect(revisionFeedback[0]).toContain("src/feature.ts");
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      repositoryHead: "abc123",
      status: "running",
      revisionContext: {
        kind: "conflict-resolution",
        preparation: {
          baseHead: "abc123",
          conflicts: [{ path: "src/feature.ts" }],
        },
      },
      review: null,
      mergeStatus: "unavailable",
      mergePreparation: null,
      revisions: [{ review: { status: "accepted" } }],
    });

    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        const current = store.getDispatch(firstDispatchId);
        if (current?.revisionNumber === 2 && current.review?.status === "completed") {
          resolve();
        }
      });
    });
    finish(succeeded("Resolved the merge conflicts."));
    await reviewed;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      review: { status: "completed", recommendation: "approve" },
      mergeStatus: "unavailable",
    });
    expect(getStageResolvedConflictsCalls()).toBe(1);
    store.close();
  });

  test("does not review a conflict revision when host staging fails", async () => {
    let finish!: (response: DispatchCompletion) => void;
    const completion = new Promise<DispatchCompletion>((resolve) => {
      finish = resolve;
    });
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The initial executor is not used");
      },
      revise: async () => ({
        threadId: "thread-1",
        turnId: "turn-2",
        model: "test-model",
        completion,
      }),
    };
    const {
      service,
      store,
      getStageResolvedConflictsCalls,
      setHasUnresolvedConflicts,
      setStageResolvedConflictsImplementation,
    } = createService(executor);
    setHasUnresolvedConflicts(true);
    setStageResolvedConflictsImplementation(async () => {
      throw new Error("Git still reports unresolved entries");
    });
    store.recordDispatch(storedDispatch(plan.packages[0]!, "completed", {
      id: firstDispatchId,
      threadId: "thread-1",
      agentOutcome: "succeeded",
      review: acceptedReview(),
      mergeStatus: "blocked",
      mergeDetail: "Merge conflict in 1 file; inspect the conflict preview",
      mergePreparation: {
        baseHead: "abc123",
        packageHead: "def456",
        mergeBase: "abc123",
        checkedAt: "2026-07-15T14:58:00.000Z",
        conflicts: [{
          path: "src/feature.ts",
          kind: "Both modified",
          baseDiff: "base diff",
          packageDiff: "package diff",
          conflictDiff: "combined diff",
        }],
        truncated: false,
      },
    }));

    await service.resolveConflicts({ dispatchId: firstDispatchId });
    const failed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.status === "failed") {
          resolve();
        }
      });
    });
    finish(succeeded("Resolved the merge conflicts."));
    await failed;

    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      review: null,
      problem: {
        code: "conflict_staging_failed",
        stage: "validation",
      },
      error: expect.stringContaining("BacklogSmith could not stage the resolved conflicts"),
      pendingFeedback: [{
        content: expect.stringContaining("Resolve this package against base"),
      }],
    });
    expect(getStageResolvedConflictsCalls()).toBe(1);
    store.close();
  });

  test("restores the accepted package when a conflict-resolution turn cannot start", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The initial executor is not used");
      },
      revise: async () => {
        throw new Error("Codex revision unavailable");
      },
    };
    const {
      service,
      store,
      getRestoreConflictResolutionCalls,
    } = createService(executor);
    const mergePreparation = {
      baseHead: "abc123",
      packageHead: "def456",
      mergeBase: "abc123",
      checkedAt: "2026-07-15T14:58:00.000Z",
      conflicts: [{
        path: "src/feature.ts",
        kind: "Both modified",
        baseDiff: "base diff",
        packageDiff: "package diff",
        conflictDiff: "combined diff",
      }],
      truncated: false,
    };
    store.recordDispatch(storedDispatch(plan.packages[0]!, "completed", {
      id: firstDispatchId,
      threadId: "thread-1",
      agentOutcome: "succeeded",
      review: acceptedReview(),
      mergeStatus: "blocked",
      mergeDetail: "Merge conflict in 1 file; inspect the conflict preview",
      mergePreparation,
    }));

    await expect(
      service.resolveConflicts({ dispatchId: firstDispatchId }),
    ).rejects.toThrow("Codex revision unavailable");

    expect(getRestoreConflictResolutionCalls()).toBe(1);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 1,
      review: { status: "accepted" },
      mergeStatus: "blocked",
      mergePreparation,
    });
    store.close();
  });

  test("rejects a reported success when the package worktree has no changes", async () => {
    let reviewStarts = 0;
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded(
          "Inspected the repository without implementing the package.",
        )),
      }),
    };
    const reviewer: DispatchReviewer = {
      beginShutdown: () => undefined,
      start: async () => {
        reviewStarts += 1;
        throw new Error("A no-op package must not start review");
      },
    };
    const {
      service,
      setHasReviewableChanges,
      store,
    } = createService(
      executor,
      context,
      null,
      undefined,
      plan,
      reviewer,
    );
    setHasReviewableChanges(false);
    const failed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.status === "failed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await failed;

    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      agentOutcome: "failed",
      finalResponse: "Inspected the repository without implementing the package.",
      error: "Codex reported success but the package worktree has no changes",
      mergeStatus: "blocked",
      mergeDetail: "The coding agent reported failure; no commit was created",
      review: null,
    });
    expect(reviewStarts).toBe(0);
    store.close();
  });

  test("rejects a reported success when any package task remains incomplete", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve({
          outcome: "succeeded",
          summary: "Only part of the package was implemented.",
          validation: ["Focused tests passed for the completed portion"],
          risks: ["The remaining task is incomplete"],
          taskResults: [{
            planItemIndex: 0,
            implementation: "partial",
            verification: "passed",
            evidence: ["Focused tests passed"],
            gaps: ["The remaining behavior is not implemented"],
          }],
        }),
      }),
    };
    const { service, store } = createService(executor);
    const failed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.status === "failed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await failed;

    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      agentOutcome: "failed",
      problem: {
        stage: "execution",
        code: "incomplete_package",
      },
      taskResults: [{
        planItemIndex: 0,
        implementation: "partial",
      }],
      review: null,
    });
    store.close();
  });

  test("allows manual-only verification to proceed to independent review", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve({
          outcome: "succeeded",
          summary: "Implemented the package; rendered verification remains manual.",
          validation: ["Automated checks passed"],
          risks: ["Rendered behavior needs manual verification"],
          taskResults: [{
            planItemIndex: 0,
            implementation: "completed",
            verification: "manual_required",
            evidence: ["Automated checks passed"],
            gaps: ["Rendered behavior was not observed"],
          }],
        }),
      }),
    };
    const { service, store } = createService(executor);
    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;

    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "completed",
      agentOutcome: "succeeded",
      problem: null,
      taskResults: [{
        implementation: "completed",
        verification: "manual_required",
      }],
      review: { status: "completed" },
    });
    store.close();
  });

  test("rejects merging a new dispatch before its independent review is accepted", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The executor is not used");
      },
    };
    const { service, store, getMergeCalls } = createService(executor);
    const dispatch = storedDispatch(plan.packages[0]!, "completed", {
      agentOutcome: "succeeded",
      mergeStatus: "ready",
    });
    store.recordDispatch(dispatch);

    await expect(service.merge({ dispatchId: dispatch.id })).rejects.toThrow(
      "Accept the independent review",
    );
    expect(getMergeCalls()).toBe(0);
    store.close();
  });

  test("revises a completed package in the same worktree and thread before acceptance", async () => {
    let revisionInput:
      | {
          feedback: string[];
          model: string | null;
          reasoningEffort: string | null;
          revisionNumber: number;
          threadId: string | null;
          worktreePath: string;
        }
      | undefined;
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded("Implemented the initial package.")),
      }),
      revise: async ({ dispatch, feedback }) => {
        revisionInput = {
          feedback: feedback.map((item) => item.content),
          model: dispatch.model,
          reasoningEffort: dispatch.reasoningEffort,
          revisionNumber: dispatch.revisionNumber,
          threadId: dispatch.threadId,
          worktreePath: dispatch.worktreePath,
        };
        return {
          threadId: "thread-1",
          turnId: `turn-${dispatch.revisionNumber}`,
          model: "test-model",
          completion: Promise.resolve(succeeded("Applied the requested changes.")),
        };
      },
    };
    const { service, store } = createService(executor);
    let reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        const dispatch = store.getDispatch(firstDispatchId);
        if (dispatch?.revisionNumber === 1 && dispatch.review?.status === "completed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;
    reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        const dispatch = store.getDispatch(firstDispatchId);
        if (dispatch?.revisionNumber === 2 && dispatch.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.requestChanges({
      dispatchId: firstDispatchId,
      content: "Preserve the error message while retry is pending.",
    });
    await reviewed;

    expect(revisionInput).toEqual({
      feedback: ["Preserve the error message while retry is pending."],
      model: DISPATCH_SELECTION.model,
      reasoningEffort: DISPATCH_SELECTION.reasoningEffort,
      revisionNumber: 2,
      threadId: "thread-1",
      worktreePath: "/managed/recovery",
    });
    expect(store.listRepositoryDispatches(repositoryId)).toHaveLength(1);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      revisionFeedback: [{
        content: "Preserve the error message while retry is pending.",
      }],
      pendingFeedback: [],
      revisions: [{
        number: 1,
        feedback: [],
        finalResponse: "Implemented the initial package.",
        model: DISPATCH_SELECTION.model,
        reasoningEffort: DISPATCH_SELECTION.reasoningEffort,
        review: { status: "completed" },
      }],
      threadId: "thread-1",
      turnId: "turn-2",
      finalResponse: "Applied the requested changes.",
      review: { status: "completed", recommendation: "approve" },
    });
    expect(store.getDispatch(firstDispatchId)?.review?.criteria).toEqual([
      expect.objectContaining({ source: "package", criterion: "The package is complete" }),
      expect.objectContaining({
        source: "revision",
        criterion: "Preserve the error message while retry is pending.",
      }),
    ]);

    const thirdReview = new Promise<void>((resolve) => {
      service.setListener(() => {
        const current = store.getDispatch(firstDispatchId);
        if (current?.revisionNumber === 3 && current.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.requestChanges({
      dispatchId: firstDispatchId,
      content: "Also keep the retry action disabled until completion.",
    });
    await thirdReview;
    expect(store.getDispatch(firstDispatchId)?.review?.criteria).toEqual([
      expect.objectContaining({ source: "package", criterion: "The package is complete" }),
      expect.objectContaining({
        source: "revision",
        criterion: "Preserve the error message while retry is pending.",
      }),
      expect.objectContaining({
        source: "revision",
        criterion: "Also keep the retry action disabled until completion.",
      }),
    ]);
    store.close();
  });

  test("continues a failed package in the same worktree and thread without fake feedback", async () => {
    const receivedFeedback: DispatchFeedback[][] = [];
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The initial executor is not used");
      },
      revise: async ({ dispatch, feedback }) => {
        receivedFeedback.push(feedback);
        expect(dispatch.worktreePath).toBe("/repo");
        return {
          threadId: "thread-1",
          turnId: "turn-2",
          model: "test-model",
          completion: Promise.resolve(succeeded("Completed the remaining package work.")),
        };
      },
    };
    const { service, store } = createService(executor);
    store.recordDispatch(storedDispatch(plan.packages[0]!, "failed", {
      id: firstDispatchId,
      threadId: "thread-1",
      turnId: "turn-1",
      mergeStatus: "blocked",
      problem: {
        stage: "execution",
        code: "agent_failed",
        source: "codex",
        certainty: "confirmed",
        message: "The first turn failed",
        technicalDetail: null,
        occurredAt: "2026-07-15T14:45:00.000Z",
      },
    }));
    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });

    await service.continuePackage({ dispatchId: firstDispatchId });
    await reviewed;

    expect(receivedFeedback).toEqual([[]]);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      revisionContext: { kind: "implementation" },
      revisionFeedback: [],
      problem: null,
      review: { status: "completed" },
    });
    store.close();
  });

  test("preserves prepared conflict ownership when continuing a blocked legacy revision", async () => {
    let finish!: (response: DispatchCompletion) => void;
    const completion = new Promise<DispatchCompletion>((resolve) => {
      finish = resolve;
    });
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("The initial executor is not used");
      },
      revise: async () => ({
        threadId: "thread-1",
        turnId: "turn-5",
        model: "test-model",
        completion,
      }),
    };
    const { service, store, getStageResolvedConflictsCalls } = createService(executor);
    const preparation = {
      baseHead: "abc123",
      packageHead: "def456",
      mergeBase: "abc123",
      checkedAt: "2026-07-15T14:58:00.000Z",
      conflicts: [{
        path: ".serena/project.yml",
        kind: "Both added",
        baseDiff: "base diff",
        packageDiff: "package diff",
        conflictDiff: "combined diff",
      }],
      truncated: false,
    };
    store.recordDispatch(storedDispatch(plan.packages[0]!, "blocked", {
      id: firstDispatchId,
      threadId: "thread-1",
      turnId: "turn-4",
      agentOutcome: "blocked",
      revisionContext: { kind: "conflict-resolution", preparation },
      problem: {
        stage: "execution",
        code: "agent_blocked",
        source: "environment",
        certainty: "confirmed",
        message: "Codex could not stage the prepared conflict",
        technicalDetail: null,
        occurredAt: "2026-07-15T14:59:00.000Z",
      },
    }));

    await service.continuePackage({ dispatchId: firstDispatchId });
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      revisionContext: { kind: "conflict-resolution", preparation },
      status: "running",
    });

    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });
    finish(succeeded("Resolved the prepared conflict contents."));
    await reviewed;

    expect(getStageResolvedConflictsCalls()).toBe(1);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      problem: null,
      review: { status: "completed" },
    });
    store.close();
  });

  test("queues package feedback while implementation is running and applies it next", async () => {
    let finishInitial!: (response: DispatchCompletion) => void;
    const initialCompletion = new Promise<DispatchCompletion>((resolve) => {
      finishInitial = resolve;
    });
    let revisionStarts = 0;
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: initialCompletion,
      }),
      revise: async ({ feedback }) => {
        revisionStarts += 1;
        expect(feedback.map((item) => item.content)).toEqual([
          "Also cover the retry-in-progress state.",
        ]);
        return {
          threadId: "thread-1",
          turnId: "turn-2",
          model: "test-model",
          completion: Promise.resolve(succeeded("Applied queued feedback.")),
        };
      },
    };
    const { service, store } = createService(executor);
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await service.requestChanges({
      dispatchId: firstDispatchId,
      content: "Also cover the retry-in-progress state.",
    });
    expect(revisionStarts).toBe(0);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "running",
      pendingFeedback: [{ content: "Also cover the retry-in-progress state." }],
    });

    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        const dispatch = store.getDispatch(firstDispatchId);
        if (dispatch?.revisionNumber === 2 && dispatch.review?.status === "completed") {
          resolve();
        }
      });
    });
    finishInitial(succeeded("Finished the initial turn."));
    await reviewed;
    expect(revisionStarts).toBe(1);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      pendingFeedback: [],
      revisions: [{ number: 1, finalResponse: "Finished the initial turn." }],
      finalResponse: "Applied queued feedback.",
    });
    store.close();
  });

  test("preserves feedback queued while completion evidence is being inspected", async () => {
    let finishInitial!: (response: DispatchCompletion) => void;
    const initialCompletion = new Promise<DispatchCompletion>((resolve) => {
      finishInitial = resolve;
    });
    let inspectionStarted!: () => void;
    const inspectionStartedPromise = new Promise<void>((resolve) => {
      inspectionStarted = resolve;
    });
    let releaseInspection!: () => void;
    const inspectionGate = new Promise<void>((resolve) => {
      releaseInspection = resolve;
    });
    let revisionFeedback: string[] = [];
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: initialCompletion,
      }),
      revise: async ({ feedback }) => {
        revisionFeedback = feedback.map((item) => item.content);
        return {
          threadId: "thread-1",
          turnId: "turn-2",
          model: "test-model",
          completion: Promise.resolve(succeeded("Applied feedback queued during inspection.")),
        };
      },
    };
    const {
      service,
      store,
      setHasReviewableChangesImplementation,
    } = createService(executor);
    setHasReviewableChangesImplementation(async () => {
      inspectionStarted();
      await inspectionGate;
      return true;
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    finishInitial(succeeded("Finished the initial turn."));
    await inspectionStartedPromise;
    await service.requestChanges({
      dispatchId: firstDispatchId,
      content: "Preserve feedback written during Git inspection.",
    });
    const revised = new Promise<void>((resolve) => {
      service.setListener(() => {
        const dispatch = store.getDispatch(firstDispatchId);
        if (dispatch?.revisionNumber === 2 && dispatch.review?.status === "completed") {
          resolve();
        }
      });
    });
    releaseInspection();

    expect(await Promise.race([
      revised.then(() => true),
      Bun.sleep(500).then(() => false),
    ])).toBe(true);
    expect(revisionFeedback).toEqual([
      "Preserve feedback written during Git inspection.",
    ]);
    store.close();
  });

  test("waits for an active review before applying queued package feedback", async () => {
    let finishFirstReview!: (response: DispatchReviewCompletion) => void;
    const firstReview = new Promise<DispatchReviewCompletion>((resolve) => {
      finishFirstReview = resolve;
    });
    let reviewCalls = 0;
    let revisionStarts = 0;
    const reviewResult: DispatchReviewCompletion = {
      summary: "Every criterion is verified.",
      recommendation: "approve",
      criteria: [{
        criterionId: "0:0",
        verdict: "passed",
        evidence: ["Focused tests passed"],
        gap: null,
        gapKind: null,
      }],
      changedFiles: ["src/recovery.ts"],
      validation: ["Focused tests passed"],
      gaps: [],
      risks: [],
    };
    const reviewer: DispatchReviewer = {
      beginShutdown: () => undefined,
      start: async ({ dispatch }) => {
        reviewCalls += 1;
        return {
          threadId: `review-thread-${reviewCalls}`,
          model: "review-model",
          completion: reviewCalls === 1
            ? firstReview
            : Promise.resolve({
                ...reviewResult,
                criteria: dispatchCriterionDefinitions(dispatch).map((criterion) => ({
                  criterionId: criterion.criterionId,
                  verdict: "passed" as const,
                  evidence: ["Focused tests passed"],
                  gap: null,
                  gapKind: null,
                })),
              }),
        };
      },
    };
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded("Implemented the initial package.")),
      }),
      revise: async () => {
        revisionStarts += 1;
        return {
          threadId: "thread-1",
          turnId: "turn-2",
          model: "test-model",
          completion: Promise.resolve(succeeded("Applied review feedback.")),
        };
      },
    };
    const { service, store } = createService(
      executor,
      context,
      null,
      { status: "ready", detail: "Ready to merge" },
      plan,
      reviewer,
    );
    const reviewRunning = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "running") {
          resolve();
        }
      });
    });
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewRunning;
    expect(service.activeReviewCount()).toBe(1);
    await service.requestChanges({
      dispatchId: firstDispatchId,
      content: "Adjust the empty state before accepting.",
    });
    expect(revisionStarts).toBe(0);
    expect(store.getDispatch(firstDispatchId)?.pendingFeedback).toHaveLength(1);

    const revisedReview = new Promise<void>((resolve) => {
      service.setListener(() => {
        const dispatch = store.getDispatch(firstDispatchId);
        if (dispatch?.revisionNumber === 2 && dispatch.review?.status === "completed") {
          resolve();
        }
      });
    });
    finishFirstReview(reviewResult);
    await revisedReview;
    expect(revisionStarts).toBe(1);
    expect(reviewCalls).toBe(2);
    expect(service.activeReviewCount()).toBe(0);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      revisions: [{
        number: 1,
        review: { status: "completed", recommendation: "approve" },
      }],
      pendingFeedback: [],
      review: { status: "completed", recommendation: "approve" },
    });
    store.close();
  });

  test("preserves feedback queued while the completed review fingerprint is read", async () => {
    let finishFirstReview!: (response: DispatchReviewCompletion) => void;
    const firstReview = new Promise<DispatchReviewCompletion>((resolve) => {
      finishFirstReview = resolve;
    });
    let reviewCalls = 0;
    const reviewResult: DispatchReviewCompletion = {
      summary: "Every criterion is verified.",
      recommendation: "approve",
      criteria: [{
        criterionId: "0:0",
        verdict: "passed",
        evidence: ["Focused tests passed"],
        gap: null,
        gapKind: null,
      }],
      changedFiles: ["src/recovery.ts"],
      validation: ["Focused tests passed"],
      gaps: [],
      risks: [],
    };
    const reviewer: DispatchReviewer = {
      beginShutdown: () => undefined,
      start: async ({ dispatch }) => {
        reviewCalls += 1;
        return {
          threadId: `review-thread-${reviewCalls}`,
          model: "review-model",
          completion: reviewCalls === 1
            ? firstReview
            : Promise.resolve({
                ...reviewResult,
                criteria: dispatchCriterionDefinitions(dispatch).map((criterion) => ({
                  criterionId: criterion.criterionId,
                  verdict: "passed" as const,
                  evidence: ["Focused tests passed"],
                  gap: null,
                  gapKind: null,
                })),
              }),
        };
      },
    };
    let revisionFeedback: string[] = [];
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded("Implemented the initial package.")),
      }),
      revise: async ({ feedback }) => {
        revisionFeedback = feedback.map((item) => item.content);
        return {
          threadId: "thread-1",
          turnId: "turn-2",
          model: "test-model",
          completion: Promise.resolve(succeeded("Applied review feedback.")),
        };
      },
    };
    const {
      service,
      store,
      setReviewFingerprintImplementation,
    } = createService(
      executor,
      context,
      null,
      { status: "ready", detail: "Ready to merge" },
      plan,
      reviewer,
    );
    let fingerprintCalls = 0;
    let finalFingerprintStarted!: () => void;
    const finalFingerprintStartedPromise = new Promise<void>((resolve) => {
      finalFingerprintStarted = resolve;
    });
    let releaseFinalFingerprint!: () => void;
    const finalFingerprintGate = new Promise<void>((resolve) => {
      releaseFinalFingerprint = resolve;
    });
    setReviewFingerprintImplementation(async () => {
      fingerprintCalls += 1;
      if (fingerprintCalls === 2) {
        finalFingerprintStarted();
        await finalFingerprintGate;
      }
      return "review-fingerprint";
    });
    const reviewRunning = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "running") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewRunning;
    finishFirstReview(reviewResult);
    await finalFingerprintStartedPromise;
    await service.requestChanges({
      dispatchId: firstDispatchId,
      content: "Preserve feedback written during review finalization.",
    });
    const revisedReview = new Promise<void>((resolve) => {
      service.setListener(() => {
        const dispatch = store.getDispatch(firstDispatchId);
        if (dispatch?.revisionNumber === 2 && dispatch.review?.status === "completed") {
          resolve();
        }
      });
    });
    releaseFinalFingerprint();

    expect(await Promise.race([
      revisedReview.then(() => true),
      Bun.sleep(500).then(() => false),
    ])).toBe(true);
    expect(revisionFeedback).toEqual([
      "Preserve feedback written during review finalization.",
    ]);
    expect(reviewCalls).toBe(2);
    store.close();
  });

  test("keeps queued feedback and the prior review when a revision cannot start", async () => {
    let revisionAttempts = 0;
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded("Implemented the initial package.")),
      }),
      revise: async () => {
        revisionAttempts += 1;
        if (revisionAttempts === 1) {
          throw new Error("Codex resume failed");
        }
        return {
          threadId: "thread-1",
          turnId: "turn-2",
          model: "test-model",
          completion: Promise.resolve(succeeded("Applied the retained feedback.")),
        };
      },
    };
    const { service, store } = createService(executor);
    const initialReview = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await initialReview;

    await expect(service.requestChanges({
      dispatchId: firstDispatchId,
      content: "Retain this feedback if Codex cannot resume.",
    })).rejects.toThrow("Codex resume failed");
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 1,
      revisions: [],
      pendingFeedback: [{ content: "Retain this feedback if Codex cannot resume." }],
      review: { status: "completed" },
    });

    const revisedReview = new Promise<void>((resolve) => {
      service.setListener(() => {
        const dispatch = store.getDispatch(firstDispatchId);
        if (dispatch?.revisionNumber === 2 && dispatch.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.requestChanges({ dispatchId: firstDispatchId, content: "" });
    await revisedReview;
    expect(revisionAttempts).toBe(2);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      pendingFeedback: [],
      revisionFeedback: [{ content: "Retain this feedback if Codex cannot resume." }],
      review: { status: "completed" },
    });
    store.close();
  });

  test("preserves failed revision feedback for an explicit same-thread retry", async () => {
    let revisionCalls = 0;
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded("Implemented the initial package.")),
      }),
      revise: async () => {
        revisionCalls += 1;
        return {
          threadId: "thread-1",
          turnId: `turn-${revisionCalls + 1}`,
          model: "test-model",
          completion: Promise.resolve(
            revisionCalls === 1
              ? {
                  outcome: "failed",
                  summary: "The requested revision failed.",
                  validation: [],
                  risks: ["Retry is required"],
                  taskResults: [{
                    planItemIndex: 0,
                    implementation: "partial",
                    verification: "failed",
                    evidence: [],
                    gaps: ["Retry is required"],
                  }],
                }
              : succeeded("Applied the preserved feedback."),
          ),
        };
      },
    };
    const { service, store } = createService(executor);
    const initialReview = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await initialReview;

    const failedRevision = new Promise<void>((resolve) => {
      service.setListener(() => {
        const current = store.getDispatch(firstDispatchId);
        if (current?.status === "failed" && current.pendingFeedback.length > 0) {
          resolve();
        }
      });
    });
    await service.requestChanges({
      dispatchId: firstDispatchId,
      content: "Preserve this requested package correction.",
    });
    await failedRevision;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 2,
      status: "failed",
      pendingFeedback: [{
        content: "Preserve this requested package correction.",
      }],
    });

    const reviewedRetry = new Promise<void>((resolve) => {
      service.setListener(() => {
        const current = store.getDispatch(firstDispatchId);
        if (current?.revisionNumber === 3 && current.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.requestChanges({ dispatchId: firstDispatchId, content: "" });
    await reviewedRetry;
    expect(revisionCalls).toBe(2);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      revisionNumber: 3,
      status: "completed",
      pendingFeedback: [],
      revisionFeedback: [{
        content: "Preserve this requested package correction.",
      }],
    });
    store.close();
  });

  test("rejects a stale review and succeeds after reviewing the changed worktree again", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded()),
      }),
    };
    const {
      service,
      store,
      getFinalizeCalls,
      setReviewFingerprint,
    } = createService(executor);
    let reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;
    setReviewFingerprint("changed-after-review");
    await service.acceptReview({ dispatchId: firstDispatchId });
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      mergeStatus: "unavailable",
      review: {
        status: "failed",
        error: "The managed worktree changed after review; run the review again",
      },
    });
    expect(getFinalizeCalls()).toBe(0);

    reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.review({ dispatchId: firstDispatchId });
    await reviewed;
    await service.acceptReview({ dispatchId: firstDispatchId });
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      mergeStatus: "ready",
      review: { status: "accepted" },
    });
    expect(getFinalizeCalls()).toBe(1);
    store.close();
  });

  test("does not approve a passed criterion with no evidence and an explicit gap", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded()),
      }),
    };
    let reviewCalls = 0;
    const inconsistentReviewer: DispatchReviewer = {
      beginShutdown: () => undefined,
      start: async () => {
        reviewCalls += 1;
        return {
          threadId: `review-thread-${reviewCalls}`,
          model: "review-model",
          completion: Promise.resolve({
            summary: "The report contradicts its own approval.",
            recommendation: "approve",
            criteria: [{
              criterionId: "0:0",
              verdict: "passed" as const,
              evidence: [],
              gap: reviewCalls === 1
                ? "No direct implementation evidence was found"
                : null,
              gapKind: reviewCalls === 1 ? "implementation" as const : null,
            }],
            changedFiles: ["src/recovery.ts"],
            validation: [],
            gaps: [],
            risks: [],
          }),
        };
      },
    };
    const { service, store } = createService(
      executor,
      context,
      null,
      { status: "ready", detail: "Ready to merge" },
      plan,
      inconsistentReviewer,
    );
    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;
    expect(store.getDispatch(firstDispatchId)?.review).toMatchObject({
      status: "completed",
      recommendation: "changes_required",
      criteria: [{ verdict: "partial", evidence: [] }],
    });
    expect(() => service.setCriterionVerification({
      dispatchId: firstDispatchId,
      criterionId: "0:0",
      verdict: "passed",
      evidence: "The implementation looks correct in the UI",
    })).toThrow("Implementation gaps must be addressed through a package revision");
    const reviewedAgain = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (
          reviewCalls === 2 &&
          store.getDispatch(firstDispatchId)?.review?.status === "completed"
        ) {
          resolve();
        }
      });
    });
    await service.review({ dispatchId: firstDispatchId });
    await reviewedAgain;
    expect(store.getDispatch(firstDispatchId)?.review).toMatchObject({
      recommendation: "manual_review",
      criteria: [{ verdict: "passed", evidence: [], gap: null }],
    });
    await service.prepareForShutdown(async () => undefined);
    store.close();
  });

  test("separates verification gaps and persists manual verification evidence", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded()),
      }),
    };
    const reviewer: DispatchReviewer = {
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "review-thread",
        model: "review-model",
        completion: Promise.resolve({
          summary: "The implementation is present but needs a rendered check.",
          recommendation: "changes_required",
          criteria: [{
            criterionId: "0:0",
            verdict: "partial",
            evidence: ["The row action code is present"],
            gap: "No rendered/runtime verification of the row action hit area was performed",
            gapKind: "verification",
          }],
          changedFiles: ["src/recovery.ts"],
          validation: ["Focused source inspection completed"],
          gaps: ["Rendered behavior was not inspected"],
          risks: [],
        }),
      }),
    };
    const { service, store } = createService(
      executor,
      context,
      null,
      { status: "ready", detail: "Ready to merge" },
      plan,
      reviewer,
    );
    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;
    expect(store.getDispatch(firstDispatchId)?.review).toMatchObject({
      recommendation: "manual_review",
      criteria: [{
        criterionId: "0:0",
        verdict: "not_verified",
        gapKind: "verification",
        manualVerification: null,
      }],
    });

    service.setCriterionVerification({
      dispatchId: firstDispatchId,
      criterionId: "0:0",
      verdict: "passed",
      evidence: "Opened the app and confirmed the full row remains clickable and aligned.",
    });
    expect(store.getDispatch(firstDispatchId)?.review).toMatchObject({
      recommendation: "approve",
      criteria: [{
        manualVerification: {
          verdict: "passed",
          evidence: "Opened the app and confirmed the full row remains clickable and aligned.",
          verifiedAt: "2026-07-15T15:00:00.000Z",
        },
      }],
    });

    service.setCriterionVerification({
      dispatchId: firstDispatchId,
      criterionId: "0:0",
      verdict: null,
      evidence: "",
    });
    expect(store.getDispatch(firstDispatchId)?.review).toMatchObject({
      recommendation: "manual_review",
      criteria: [{ manualVerification: null }],
    });

    service.setCriterionVerification({
      dispatchId: firstDispatchId,
      criterionId: "0:0",
      verdict: "failed",
      evidence: "The trailing action overlaps the row title at narrow width.",
    });
    expect(store.getDispatch(firstDispatchId)?.review).toMatchObject({
      recommendation: "changes_required",
      criteria: [{ manualVerification: { verdict: "failed" } }],
    });
    store.close();
  });

  test("blocks merge when the accepted package worktree changes", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded("Done")),
      }),
    };
    const {
      service,
      store,
      getMergeCalls,
      setReviewFingerprint,
    } = createService(executor);
    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;
    await service.acceptReview({ dispatchId: firstDispatchId });

    setReviewFingerprint("amended-after-acceptance");
    await service.merge({ dispatchId: firstDispatchId });
    expect(getMergeCalls()).toBe(0);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      mergeStatus: "blocked",
      mergeDetail:
        "The accepted package worktree changed; restore the accepted commit before merging",
      review: { status: "accepted" },
    });
    store.close();
  });

  test("allows independent packages to run in parallel but rejects a duplicate", async () => {
    const rejectCompletions: Array<(error: Error) => void> = [];
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: crypto.randomUUID(),
        turnId: crypto.randomUUID(),
        model: "test-model",
        completion: new Promise<DispatchCompletion>((_resolve, reject) => {
          rejectCompletions.push(reject);
        }),
      }),
    };
    const { service, store } = createService(executor);
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery-status" });
    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).rejects.toThrow("already been dispatched");
    expect(store.listActiveDispatches()).toHaveLength(2);
    await service.prepareForShutdown(async () => {
      for (const reject of rejectCompletions) {
        reject(new Error("App Server stopped"));
      }
    });
    expect(store.listActiveDispatches()).toEqual([]);
    store.close();
  });

  test("serializes concurrent starts for the same logical package across plan revisions", async () => {
    const rejectCompletions: Array<(error: Error) => void> = [];
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: crypto.randomUUID(),
        turnId: crypto.randomUUID(),
        model: "test-model",
        completion: new Promise<DispatchCompletion>((_resolve, reject) => {
          rejectCompletions.push(reject);
        }),
      }),
    };
    let releaseFirstCreate: () => void = () => {};
    const firstCreateGate = new Promise<void>((resolve) => {
      releaseFirstCreate = resolve;
    });
    let firstCreateStarted: () => void = () => {};
    const firstCreateStartedPromise = new Promise<void>((resolve) => {
      firstCreateStarted = resolve;
    });
    let createCalls = 0;
    const { service, store } = createService(executor, context, async () => {
      createCalls += 1;
      if (createCalls === 1) {
        firstCreateStarted();
        await firstCreateGate;
      }
    });
    const revisedPlanId = "2edc2a69-746f-4923-bc71-f2ba41bc4d88";
    store.recordPlan({
      ...plan,
      id: revisedPlanId,
      parentPlanId: plan.id,
      generationMode: "incremental",
      incrementalDepth: 1,
      createdAt: "2026-07-15T14:05:00.000Z",
    }, context, "revised-planning-thread");

    const firstStart = service.start(registered, { ...DISPATCH_SELECTION,
      planId,
      packageId: "recovery",
    });
    await firstCreateStartedPromise;
    const secondResult = await service.start(registered, { ...DISPATCH_SELECTION,
      planId: revisedPlanId,
      packageId: "recovery",
    }).then(
      () => ({ error: null }),
      (error: unknown) => ({ error }),
    );
    releaseFirstCreate();
    await firstStart;
    await service.prepareForShutdown(async () => {
      for (const reject of rejectCompletions) {
        reject(new Error("App Server stopped"));
      }
    });

    expect(secondResult.error).toBeInstanceOf(Error);
    expect((secondResult.error as Error).message).toContain("already starting");
    expect(createCalls).toBe(1);
    store.close();
  });

  test("does not lose duplicate protection beyond the visible history limit", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("A duplicate package must not reach the executor");
      },
    };
    const { service, store } = createService(executor);
    const target = plan.packages[0]!;
    store.recordDispatch(storedDispatch(target, "running"));
    for (let index = 0; index < 100; index += 1) {
      const noise = {
        ...plan.packages[1]!,
        id: `noise-${index}`,
        logicalId: `logical-noise-${index}`,
      };
      store.recordDispatch(storedDispatch(noise, "failed"));
    }

    expect(store.listRepositoryDispatches(repositoryId)).toHaveLength(100);
    expect(
      store.listRepositoryDispatches(repositoryId).some(
        (dispatch) => dispatch.packageLogicalId === target.logicalId,
      ),
    ).toBeFalse();
    expect(store.listRepositoryDispatchLifecycle(repositoryId)).toHaveLength(101);
    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: target.id }),
    ).rejects.toThrow("already been dispatched");
    store.close();
  });

  test("records cancellation without reporting completion", async () => {
    let interrupt!: (error: Error) => void;
    const completion = new Promise<DispatchCompletion>((_resolve, reject) => {
      interrupt = reject;
    });
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion,
      }),
      cancel: async () => {
        interrupt(new Error("Codex turn ended with status interrupted"));
      },
    };
    const { service, store } = createService(executor);
    const cancelled = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.status === "cancelled") {
          resolve();
        }
      });
    });
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await service.cancel({ dispatchId: firstDispatchId });
    await cancelled;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "cancelled",
      finalResponse: null,
      error: null,
    });
    expect(service.isActive()).toBeFalse();
    store.close();
  });

  test("preserves activity received while a cancellation request fails", async () => {
    let finish!: (response: DispatchCompletion) => void;
    const completion = new Promise<DispatchCompletion>((resolve) => {
      finish = resolve;
    });
    let rejectCancellation!: (error: Error) => void;
    const cancellation = new Promise<void>((_resolve, reject) => {
      rejectCancellation = reject;
    });
    let reportActivity!: DispatchExecutorInput["onActivity"];
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async (input) => {
        reportActivity = input.onActivity;
        return {
          threadId: "thread-1",
          turnId: "turn-1",
          model: "test-model",
          completion,
        };
      },
      cancel: async () => await cancellation,
    };
    const { service, store } = createService(executor);
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });

    const stopping = service.cancel({ dispatchId: firstDispatchId });
    reportActivity({
      at: "2026-07-15T15:01:00.000Z",
      detail: "Still shutting down",
      id: "turn-1:shutdown",
      kind: "command",
      status: "running",
      title: "Stopping command",
    });
    rejectCancellation(new Error("interrupt request failed"));
    await expect(stopping).rejects.toThrow("interrupt request failed");
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "running",
      activity: [{
        id: "turn-1:shutdown",
        title: "Stopping command",
        detail: "Still shutting down",
      }],
    });

    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });
    finish(succeeded());
    await reviewed;
    store.close();
  });

  test("does not revive a terminal dispatch when cancellation reports a late error", async () => {
    let interrupt!: (error: Error) => void;
    const completion = new Promise<DispatchCompletion>((_resolve, reject) => {
      interrupt = reject;
    });
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion,
      }),
      cancel: async () => {
        interrupt(new Error("The turn was interrupted"));
        await Promise.resolve();
        throw new Error("The interrupt response was lost");
      },
    };
    const { service, store } = createService(executor);
    const cancelled = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.status === "cancelled") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await expect(service.cancel({ dispatchId: firstDispatchId })).resolves.toBeUndefined();
    await cancelled;
    expect(store.getDispatch(firstDispatchId)?.status).toBe("cancelled");
    expect(service.isActive()).toBeFalse();
    store.close();
  });

  test("rejects a stale plan before creating a managed worktree", async () => {
    let starts = 0;
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        starts += 1;
        throw new Error("should not start");
      },
    };
    const { service, store } = createService(executor, {
      ...context,
      workingTreeChanges: ["M src/main.ts"],
    });
    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).rejects.toThrow("repository context changed");
    expect(starts).toBe(0);
    expect(store.listRepositoryDispatches(repositoryId)).toEqual([]);
    store.close();
  });

  test("rejects a plan when the Inbox changes even if Git context is unchanged", async () => {
    let starts = 0;
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        starts += 1;
        throw new Error("should not start");
      },
    };
    const { service, store } = createService(executor);
    store.createTask({
      id: "f25e4ba0-a24c-4693-8259-d0dc0f77ed4e",
      repositoryId,
      content: "A newly submitted requirement",
      status: "inbox",
      createdAt: "2026-07-15T15:00:00.000Z",
      updatedAt: "2026-07-15T15:00:00.000Z",
    }, "/repo");

    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).rejects.toThrow("Inbox or base worktree changed");
    expect(starts).toBe(0);
    expect(store.listRepositoryDispatches(repositoryId)).toEqual([]);
    store.close();
  });

  test("does not finalize changes when the coding agent reports a blocker", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve({
          outcome: "blocked",
          summary: "A required signing credential is unavailable.",
          validation: ["Unit tests passed"],
          risks: ["Signing remains unverified"],
          taskResults: [{
            planItemIndex: 0,
            implementation: "partial",
            verification: "manual_required",
            evidence: ["Unit tests passed"],
            gaps: ["Signing credential is unavailable"],
          }],
        }),
      }),
    };
    const { service, store, getFinalizeCalls } = createService(executor);
    const blocked = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.status === "blocked") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await blocked;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "blocked",
      agentOutcome: "blocked",
      mergeStatus: "blocked",
      finalResponse: "A required signing credential is unavailable.",
    });
    expect(getFinalizeCalls()).toBe(0);
    store.close();
  });

  test("keeps package identity and allows acceptance retry when finalization is blocked", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: crypto.randomUUID(),
        turnId: crypto.randomUUID(),
        model: "test-model",
        completion: Promise.resolve(succeeded()),
      }),
    };
    const { service, store } = createService(
      executor,
      context,
      null,
      { status: "blocked", detail: "The commit hook rejected the package commit" },
    );
    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        const first = store.getDispatch(firstDispatchId);
        if (first?.review?.status === "completed") {
          resolve();
        }
      });
    });

    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;
    await service.acceptReview({ dispatchId: firstDispatchId });
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      mergeStatus: "blocked",
      review: { status: "completed" },
    });
    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).rejects.toThrow("already been dispatched");
    await expect(
      service.acceptReview({ dispatchId: firstDispatchId }),
    ).resolves.toBeUndefined();
    expect(store.listRepositoryDispatches(repositoryId)).toHaveLength(1);
    store.close();
  });

  test("discards a worktree created while shutdown is in progress", async () => {
    let releaseCreate!: () => void;
    let signalCreateStarted!: () => void;
    const createStarted = new Promise<void>((resolve) => {
      signalCreateStarted = resolve;
    });
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("should not start");
      },
    };
    const { service, store, getDiscardCalls } = createService(
      executor,
      context,
      async () => {
        signalCreateStarted();
        await createGate;
      },
    );

    const starting = service
      .start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" })
      .catch((error: unknown) => error);
    await createStarted;
    const shutdown = service.prepareForShutdown(async () => undefined);
    releaseCreate();

    expect(await starting).toBeInstanceOf(Error);
    await shutdown;
    expect(getDiscardCalls()).toBe(1);
    expect(store.listRepositoryDispatches(repositoryId)).toEqual([]);
    store.close();
  });

  test("keeps a current-session start retryable when shutdown rejects it", async () => {
    let rejectStart: (error: Error) => void = () => {};
    let signalStart: () => void = () => {};
    const startCalled = new Promise<void>((resolve) => {
      signalStart = resolve;
    });
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () =>
        new Promise<DispatchExecution>((_resolve, reject) => {
          rejectStart = reject;
          signalStart();
        }),
    };
    const {
      service,
      store,
      getCleanupCalls,
    } = createService(executor);
    const starting = service
      .start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" })
      .catch((error: unknown) => error);
    await startCalled;

    const shutdown = service.prepareForShutdown(async () => {
      rejectStart(new Error("App Server stopped"));
    });

    expect(await starting).toBeInstanceOf(Error);
    await shutdown;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      mergeStatus: "unavailable",
      mergeDetail:
        "The unconfirmed coding turn was stopped and its unchanged managed worktree was removed",
    });
    expect(isDispatchRetryable(store.getDispatch(firstDispatchId)!)).toBe(true);
    expect(getCleanupCalls()).toBe(2);
    store.close();
  });

  test("runs provider preflight before creating a managed worktree", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      prepare: async (model, reasoningEffort) => {
        expect(model).toBe(DISPATCH_SELECTION.model);
        expect(reasoningEffort).toBe(DISPATCH_SELECTION.reasoningEffort);
        throw new Error("Codex authentication is unavailable");
      },
      start: async () => {
        throw new Error("should not start");
      },
    };
    const { service, store, getCreateCalls } = createService(executor);
    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).rejects.toThrow("authentication is unavailable");
    expect(getCreateCalls()).toBe(0);
    expect(store.listRepositoryDispatches(repositoryId)).toEqual([]);
    store.close();
  });

  test("removes an unused worktree after a definite Codex start failure", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("Codex authentication is unavailable");
      },
    };
    const {
      service,
      store,
      getCleanupCalls,
      getDiscardCalls,
    } = createService(executor);
    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).rejects.toThrow("authentication is unavailable");
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      error: "Codex authentication is unavailable",
      mergeDetail: "The coding agent failed to start; its unused managed worktree was removed",
    });
    expect(getCleanupCalls()).toBe(1);
    expect(getDiscardCalls()).toBe(0);
    store.close();
  });

  test("keeps a failed startup locked until persisted cleanup recovers", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("Codex rejected the turn");
      },
    };
    const {
      service,
      store,
      getCleanupCalls,
      setCleanupImplementation,
    } = createService(executor);
    setCleanupImplementation(async () => {
      throw new Error("Git worktree is busy");
    });

    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).rejects.toThrow("Git worktree is busy");
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      mergeStatus: "blocked",
      mergeDetail:
        "The coding agent failed to start; managed worktree cleanup will be retried on the next launch",
    });
    expect(isDispatchRetryable(store.getDispatch(firstDispatchId)!)).toBe(false);
    expect(getCleanupCalls()).toBe(1);

    setCleanupImplementation(async () => undefined);
    await service.recoverRetainedStarts();
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      mergeStatus: "unavailable",
      mergeDetail: "Startup cleanup completed and the package can be retried",
    });
    expect(isDispatchRetryable(store.getDispatch(firstDispatchId)!)).toBe(true);
    expect(getCleanupCalls()).toBe(2);
    store.close();
  });

  test("retains and locks a worktree when Codex start confirmation is uncertain", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new DispatchStartUncertainError(
          "thread-uncertain",
          "Codex start confirmation was lost",
        );
      },
    };
    const {
      service,
      store,
      getCleanupCalls,
      getDiscardCalls,
    } = createService(executor);
    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).resolves.toBeDefined();
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "starting",
      threadId: "thread-uncertain",
      mergeDetail:
        "Codex start confirmation was lost; close BacklogSmith before retrying this package",
    });
    expect(getCleanupCalls()).toBe(0);
    expect(getDiscardCalls()).toBe(0);
    await expect(
      service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" }),
    ).rejects.toThrow("already been dispatched");
    let releaseStop: () => void = () => {};
    const stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });
    const shutdown = service.prepareForShutdown(() => stopGate);
    await Bun.sleep(0);
    expect(getCleanupCalls()).toBe(0);
    releaseStop();
    await shutdown;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      mergeDetail:
        "The unconfirmed coding turn was stopped and its unchanged managed worktree was removed",
    });
    expect(getCleanupCalls()).toBe(1);
    expect(getDiscardCalls()).toBe(0);
    store.close();
  });

  test("does not auto-delete an unconfirmed worktree after an interrupted session", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new DispatchStartUncertainError(
          "thread-uncertain",
          "Codex start confirmation was lost",
        );
      },
    };
    const {
      service,
      store,
      getCleanupCalls,
      setCleanupImplementation,
    } = createService(executor);
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    setCleanupImplementation(async () => {
      throw new Error("Git worktree is busy");
    });

    await service.prepareForShutdown(async () => undefined);
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "interrupted",
      mergeDetail:
        "The unconfirmed coding turn is stopped, but managed worktree cleanup will be retried on the next launch",
    });
    expect(isDispatchRetryable(store.getDispatch(firstDispatchId)!)).toBe(false);
    expect(getCleanupCalls()).toBe(1);

    setCleanupImplementation(async () => undefined);
    service.recoverInterrupted();
    await service.recoverRetainedStarts();
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "interrupted",
      mergeStatus: "blocked",
      mergeDetail:
        "The previous session ended before the coding turn could be reconciled; its managed worktree was retained for inspection",
    });
    expect(isDispatchRetryable(store.getDispatch(firstDispatchId)!)).toBe(false);
    expect(getCleanupCalls()).toBe(1);
    store.close();
  });

  test("retains an interrupted initial start even before a thread id was persisted", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("should not start");
      },
    };
    const {
      service,
      store,
      getCleanupCalls,
    } = createService(executor);
    store.recordDispatch(storedDispatch(
      plan.packages[0]!,
      "starting",
      { id: firstDispatchId },
    ));

    service.recoverInterrupted();
    await service.recoverRetainedStarts();

    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "interrupted",
      threadId: null,
      turnId: null,
      mergeStatus: "blocked",
      mergeDetail:
        "The previous session ended before the coding turn could be reconciled; its managed worktree was retained for inspection",
    });
    expect(isDispatchRetryable(store.getDispatch(firstDispatchId)!)).toBe(false);
    expect(getCleanupCalls()).toBe(0);
    await service.prepareForShutdown(async () => undefined);
    expect(getCleanupCalls()).toBe(0);
    expect(store.getDispatch(firstDispatchId)?.mergeDetail).toBe(
      "The previous session ended before the coding turn could be reconciled; its managed worktree was retained for inspection",
    );
    expect(isDispatchRetryable(storedDispatch(
      plan.packages[1]!,
      "interrupted",
      {
        revisionNumber: 2,
        threadId: "thread-revision",
        turnId: null,
      },
    ))).toBe(false);
    store.close();
  });

  test("merges a completed package and completes only fully covered inputs", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve(succeeded("Done")),
      }),
    };
    const { service, store } = createService(executor);
    const reviewed = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.review?.status === "completed") {
          resolve();
        }
      });
    });
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;
    await service.acceptReview({ dispatchId: firstDispatchId });
    await service.merge({ dispatchId: firstDispatchId });
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      mergeStatus: "merged",
      mergeCommit: "merge123",
    });
    expect(store.listTasks(repositoryId)).toEqual([
      expect.objectContaining({ id: secondSourceId, status: "inbox" }),
      expect.objectContaining({ id: firstSourceId, status: "done" }),
    ]);
    store.close();
  });

  test("serializes different package merges that target the same base worktree", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("not used");
      },
    };
    const {
      service,
      store,
      getMergeCalls,
      setMergeImplementation,
    } = createService(executor);
    const first = storedDispatch(plan.packages[0]!, "completed", {
      id: firstDispatchId,
      agentOutcome: "succeeded",
      review: acceptedReview(),
      mergeStatus: "ready",
    });
    const second = storedDispatch(plan.packages[1]!, "completed", {
      id: secondDispatchId,
      agentOutcome: "succeeded",
      review: acceptedReview(),
      mergeStatus: "ready",
    });
    store.recordDispatch(first);
    store.recordDispatch(second);
    let releaseMerge!: () => void;
    let signalMergeStarted!: () => void;
    const mergeStarted = new Promise<void>((resolve) => {
      signalMergeStarted = resolve;
    });
    const mergeGate = new Promise<void>((resolve) => {
      releaseMerge = resolve;
    });
    setMergeImplementation(async () => {
      signalMergeStarted();
      await mergeGate;
      return "merge123";
    });

    const firstMerge = service.merge({ dispatchId: first.id });
    await mergeStarted;
    await expect(
      service.merge({ dispatchId: second.id }),
    ).rejects.toThrow("already being merged into this base worktree");
    releaseMerge();
    await firstMerge;
    expect(getMergeCalls()).toBe(1);
    store.close();
  });

  test("completes a raw input only after every derived requirement is merged", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => ({
        threadId: crypto.randomUUID(),
        turnId: crypto.randomUUID(),
        model: "test-model",
        completion: Promise.resolve(succeeded("Done")),
      }),
    };
    const requirementPlan: PlanRecord = {
      ...plan,
      sourceTasks: [plan.sourceTasks[0]!],
      requirements: [
        {
          id: "requirement-recovery",
          sourceTaskId: firstSourceId,
          title: "Implement recovery",
          description: "Implement recovery behavior.",
        },
        {
          id: "requirement-recovery-status",
          sourceTaskId: firstSourceId,
          title: "Expose recovery status",
          description: "Expose recovery status separately.",
        },
      ],
      packages: [
        workPackage("recovery", firstSourceId),
        workPackage("recovery-status", firstSourceId),
      ],
    };
    const { service, store } = createService(
      executor,
      context,
      null,
      { status: "ready", detail: "Ready to merge" },
      requirementPlan,
    );
    const waitForReview = (dispatchId: string) =>
      new Promise<void>((resolve) => {
        service.setListener(() => {
          if (store.getDispatch(dispatchId)?.review?.status === "completed") {
            resolve();
          }
        });
      });

    let reviewed = waitForReview(firstDispatchId);
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery" });
    await reviewed;
    await service.acceptReview({ dispatchId: firstDispatchId });
    await service.merge({ dispatchId: firstDispatchId });
    expect(store.listTasks(repositoryId)[0]?.status).toBe("inbox");

    reviewed = waitForReview(secondDispatchId);
    await service.start(registered, { ...DISPATCH_SELECTION, planId, packageId: "recovery-status" });
    await reviewed;
    await service.acceptReview({ dispatchId: secondDispatchId });
    await service.merge({ dispatchId: secondDispatchId });
    expect(store.listTasks(repositoryId)[0]?.status).toBe("done");
    store.close();
  });
});
