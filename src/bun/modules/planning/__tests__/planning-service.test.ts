import { describe, expect, test } from "bun:test";
import { AppStore } from "../../../../../src/bun/infrastructure/database";
import {
  PlanningService,
  type PlanGenerator,
  type PlanGeneratorResult,
} from "../../../../../src/bun/modules/planning";
import type { RegisteredProject } from "../../../../../src/bun/modules/projects";
import {
  compactRepositoryContext,
  fingerprintRepositoryContext,
} from "../../../../../src/bun/infrastructure/repository";
import type {
  DispatchRecord,
  RepositoryContextSnapshot,
  TaskItem,
  WorkPackage,
  WorktreeContext,
} from "../../../../../src/shared/contracts";

const firstId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";
const secondId = "14e97740-dfd3-44ad-8a21-4f518af5b9b0";
const thirdId = "853d7f3f-b26f-4336-a240-bfeb5cf46d25";
const planId = "48f60b2f-0535-49aa-805d-171e9863be27";
const secondPlanId = "68ef53ac-3c1c-44ed-8d79-8294a4022c7d";
const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const worktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
const project: WorktreeContext = {
  repositoryId,
  worktreeId,
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "abc123",
  dirty: false,
};

function task(id: string, content: string, updatedAt = "2026-07-15T12:00:00.000Z"): TaskItem {
  return {
    id,
    repositoryId,
    content,
    status: "inbox",
    createdAt: updatedAt,
    updatedAt,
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
      id: worktreeId,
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

const incrementalFallback: PlanGenerator["generateIncremental"] = async () => ({
  threadId: "incremental-fallback",
  model: "test-model",
  output: {
    decision: "full-replan",
    reason: "Use full planning in this fixture",
    title: "Fallback",
    summary: "Fallback",
    operations: [],
    risks: [],
  },
});

function packageOutput(sourceTaskIds: string[]) {
  return {
    title: "Import recovery plan",
    summary: "Split the raw requirements into commit-sized work.",
    packages: [{
      id: "import-recovery",
      title: "Make imports recoverable",
      summary: "Implement recovery and its focused regression coverage together.",
      commitMessage: "feat: make imports recoverable",
      executionMode: "parallel",
      dependsOn: [],
      sourceTaskIds,
      likelyFiles: ["src/imports.ts"],
      tasks: [{
        title: "Implement and verify recovery",
        description: "Unify implementation and regression coverage.",
        prompt: "Inspect the import flow and implement recovery with tests.",
        acceptanceCriteria: ["Failed imports can be retried", "Tests cover recovery"],
        sourceTaskIds,
      }],
    }],
    risks: ["Existing retry behavior may be implicit"],
  };
}

function dispatchForPackage(
  workPackage: WorkPackage,
  overrides: Partial<DispatchRecord> = {},
): DispatchRecord {
  return {
    schemaVersion: 6,
    id: crypto.randomUUID(),
    providerId: "test-agent",
    repositoryId,
    baseWorktreeId: worktreeId,
    worktreeId,
    worktreePath: "/repo",
    branch: `backlogsmith/${workPackage.id}`,
    planId,
    planTitle: "Import recovery plan",
    packageId: workPackage.id,
    packageLogicalId: workPackage.logicalId,
    packageTitle: workPackage.title,
    repositoryHead: project.head,
    items: [],
    revisionNumber: 1,
    revisionStartedAt: "2026-07-15T14:30:00.000Z",
    revisionContext: { kind: "implementation" },
    revisionFeedback: [],
    pendingFeedback: [],
    revisions: [],
    threadId: "thread-1",
    threadPresentationRevision: null,
    turnId: "turn-1",
    model: "test-model",
    reasoningEffort: "medium",
    status: "running",
    agentOutcome: null,
    taskResults: [],
    problem: null,
    finalResponse: null,
    validation: [],
    risks: [],
    reviewRequired: true,
    review: null,
    error: null,
    mergeStatus: "unavailable",
    mergeDetail: "Running",
    mergePreparation: null,
    mergedAt: null,
    mergeCommit: null,
    transitions: [],
    createdAt: "2026-07-15T14:30:00.000Z",
    updatedAt: "2026-07-15T14:30:00.000Z",
    ...overrides,
    activity: overrides.activity ?? [],
  };
}

function createService(
  generator: Pick<PlanGenerator, "generate"> &
    Partial<Pick<PlanGenerator, "generateIncremental">>,
  contextOverrides: {
    collectContext?: () => Promise<RepositoryContextSnapshot>;
    collectContextFingerprint?: () => Promise<string>;
  } = {},
) {
  const store = new AppStore(":memory:");
  store.saveProject(registered.project);
  store.createTask(task(firstId, "Improve imports and expose retry status"), "/repo");
  store.createTask(task(secondId, "Add recovery tests"), "/repo");
  const context = {
    project: { name: "repo", branch: "main", head: "abc123", dirty: false },
    topLevelEntries: ["src", "tests"],
    trackedPaths: ["README.md", "src/index.ts", "tests/index.test.ts"],
    workingTreeChanges: [],
    recentCommits: ["abc123 Current work"],
    files: [{ path: "README.md", content: "Repo", truncated: false }],
    warnings: [],
  };
  const planIds = [planId, secondPlanId];
  const service = new PlanningService(store, {
    ...generator,
    generateIncremental: generator.generateIncremental ?? incrementalFallback,
  }, {
    createId: () => planIds.shift() ?? crypto.randomUUID(),
    debounceMs: 0,
    now: () => new Date("2026-07-15T14:00:00.000Z"),
    collectContext: contextOverrides.collectContext ?? (async () => context),
    collectContextFingerprint: contextOverrides.collectContextFingerprint ??
      (async () => fingerprintRepositoryContext(context)),
    compactContext: compactRepositoryContext,
    fingerprintContext: fingerprintRepositoryContext,
  });
  return { service, store };
}

async function waitForPlanning(
  service: PlanningService,
  store: AppStore,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Planning did not finish")), 2_000);
    service.setListener(() => {
      const state = service.getState(worktreeId);
      if (state.status === "failed") {
        clearTimeout(timeout);
        reject(new Error(state.error ?? "Planning failed"));
      } else if (state.status === "idle" && store.listPlans(worktreeId).length > 0) {
        clearTimeout(timeout);
        resolve();
      }
    });
    service.request(registered);
  });
}

async function waitForPlanCount(
  service: PlanningService,
  store: AppStore,
  count: number,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Planning did not finish")), 2_000);
    service.setListener(() => {
      const state = service.getState(worktreeId);
      if (state.status === "failed") {
        clearTimeout(timeout);
        reject(new Error(state.error ?? "Planning failed"));
      } else if (
        state.status === "idle" &&
        store.listPlans(worktreeId).length >= count
      ) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
}

describe("PlanningService", () => {
  test("does not echo the scheduled transition before asynchronous planning starts", () => {
    const { service, store } = createService({
      generate: async () => ({
        threadId: "thread-1",
        model: "test-model",
        output: packageOutput([firstId, secondId]),
      }),
    });
    let published = 0;
    service.setListener(() => {
      published += 1;
    });

    service.request(registered);

    expect(service.getState(worktreeId).status).toBe("scheduled");
    expect(service.isActive()).toBe(true);
    expect(published).toBe(0);
    service.stop();
    expect(service.isActive()).toBe(false);
    store.close();
  });

  test("automatically recompiles the complete Inbox into work packages", async () => {
    let receivedTaskIds: string[] = [];
    const generator: PlanGenerator = {
      generateIncremental: incrementalFallback,
      generate: async (input) => {
        receivedTaskIds = input.tasks.map((item) => item.id);
        return {
          threadId: "thread-1",
          model: "test-model",
          output: packageOutput([firstId, secondId]),
        };
      },
    };
    const { service, store } = createService(generator);
    await waitForPlanning(service, store);

    const [plan] = store.listPlans(worktreeId);
    expect(new Set(receivedTaskIds)).toEqual(new Set([firstId, secondId]));
    expect(plan).toMatchObject({
      id: planId,
      repositoryHead: "abc123",
      title: "Import recovery plan",
      contextFiles: ["README.md"],
      model: "test-model",
      packages: [{ id: "import-recovery", sourceTaskIds: [firstId, secondId] }],
    });
    expect(service.getState(worktreeId).status).toBe("idle");
    store.close();
  });

  test("rejects a model result that drops an Inbox source ID", async () => {
    const generator: PlanGenerator = {
      generateIncremental: incrementalFallback,
      generate: async () => ({
        threadId: "thread-1",
        model: "test-model",
        output: packageOutput([firstId]),
      }),
    };
    const { service, store } = createService(generator);
    await expect(waitForPlanning(service, store)).rejects.toThrow(
      "source input IDs do not match the Inbox",
    );
    expect(store.listPlans(worktreeId)).toEqual([]);
    store.close();
  });

  test("discards an obsolete result and reruns after a new input arrives", async () => {
    let finishFirst!: (value: PlanGeneratorResult) => void;
    let started!: () => void;
    const generationStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const firstGeneration = new Promise<PlanGeneratorResult>((resolve) => {
      finishFirst = resolve;
    });
    let calls = 0;
    const generator: PlanGenerator = {
      generateIncremental: incrementalFallback,
      generate: async (input) => {
        calls += 1;
        if (calls === 1) {
          started();
          return await firstGeneration;
        }
        return {
          threadId: "thread-2",
          model: "test-model",
          output: packageOutput(input.tasks.map((item) => item.id)),
        };
      },
    };
    const { service, store } = createService(generator);
    const completed = waitForPlanning(service, store);
    await generationStarted;
    store.createTask(
      task(thirdId, "Also add import telemetry", "2026-07-15T13:00:00.000Z"),
      "/repo",
    );
    service.request(registered);
    finishFirst({
      threadId: "thread-1",
      model: "test-model",
      output: packageOutput([firstId, secondId]),
    });
    await completed;

    expect(calls).toBe(2);
    expect(store.listPlans(worktreeId)).toHaveLength(1);
    expect(store.listPlans(worktreeId)[0]?.sourceTasks).toHaveLength(3);
    store.close();
  });

  test("reuses matching context and applies a bounded incremental package patch", async () => {
    let fullCalls = 0;
    let incrementalCalls = 0;
    const generator: PlanGenerator = {
      generate: async (input) => {
        fullCalls += 1;
        return {
          threadId: `full-${fullCalls}`,
          model: "test-model",
          output: packageOutput(input.tasks.map((item) => item.id)),
        };
      },
      generateIncremental: async (input) => {
        incrementalCalls += 1;
        expect(input.newTasks.map((item) => item.id)).toEqual([thirdId]);
        expect(input.compactContext).not.toHaveProperty("trackedPaths");
        return {
          threadId: "incremental-1",
          model: "test-model",
          output: {
            decision: "patch",
            reason: "Telemetry is an independent commit-sized package",
            title: "Import recovery and telemetry plan",
            summary: "Preserve recovery work and add telemetry independently.",
            operations: [{
              type: "add-package",
              package: {
                id: "import-telemetry",
                title: "Add import telemetry",
                summary: "Measure recovery outcomes without changing recovery behavior.",
                commitMessage: "feat: add import telemetry",
                executionMode: "parallel",
                dependsOn: [],
                sourceTaskIds: [thirdId],
                likelyFiles: ["src/telemetry.ts"],
                tasks: [{
                  title: "Record import recovery outcomes",
                  description: "Add focused telemetry and regression coverage.",
                  prompt: "Implement import recovery telemetry with focused tests.",
                  acceptanceCriteria: ["Recovery outcomes are recorded"],
                  preserveRequirementIds: [],
                  sourceTaskIds: [thirdId],
                }],
              },
            }],
            risks: [],
          },
        };
      },
    };
    const { service, store } = createService(generator);
    await waitForPlanning(service, store);
    store.createTask(
      task(thirdId, "Also add import telemetry", "2026-07-15T13:00:00.000Z"),
      "/repo",
    );
    const completed = waitForPlanCount(service, store, 2);
    service.request(registered);
    await completed;

    const [latest] = store.listPlans(worktreeId);
    expect(fullCalls).toBe(1);
    expect(incrementalCalls).toBe(1);
    expect(latest).toMatchObject({
      id: secondPlanId,
      parentPlanId: planId,
      generationMode: "incremental",
      incrementalDepth: 1,
    });
    expect(latest?.sourceTasks).toHaveLength(3);
    expect(latest?.requirements).toHaveLength(3);
    expect(latest?.packages.map((item) => item.id)).toEqual([
      "import-recovery",
      "import-telemetry",
    ]);
    expect(service.getState(worktreeId).lastResult).toMatchObject({
      generationMode: "incremental",
      packageCount: 2,
      changes: [{
        taskId: thirdId,
        taskPreview: "Also add import telemetry",
        placements: [{
          packageIndex: 1,
          packageTitle: "Add import telemetry",
          createdPackage: true,
        }],
      }],
    });
    store.close();
  });

  test("records a user task refinement as an immutable manual plan revision", async () => {
    const { service, store } = createService({
      generate: async () => ({
        threadId: "thread-1",
        model: "test-model",
        output: packageOutput([firstId, secondId]),
      }),
    });
    await waitForPlanning(service, store);
    const initial = store.listPlans(worktreeId)[0]!;
    const workPackage = initial.packages[0]!;
    const item = workPackage.tasks[0]!;

    const revised = service.updatePlanItem(registered, {
      planId: initial.id,
      packageLogicalId: workPackage.logicalId,
      planItemId: item.id,
      prompt: "Implement recovery without changing the public import API.",
      acceptanceCriteria: [
        "Failed imports can be retried",
        "The public import API remains compatible",
      ],
    });

    expect(store.listPlans(worktreeId)).toHaveLength(2);
    expect(revised).toMatchObject({
      id: secondPlanId,
      parentPlanId: initial.id,
      generationMode: "manual",
      incrementalDepth: initial.incrementalDepth,
      packages: [{
        logicalId: workPackage.logicalId,
        tasks: [{
          id: item.id,
          prompt: "Implement recovery without changing the public import API.",
          acceptanceCriteria: [
            "Failed imports can be retried",
            "The public import API remains compatible",
          ],
        }],
      }],
    });
    expect(store.getPlan(revised.id, worktreeId)?.threadId).toBe("thread-1");
    expect(service.getState(worktreeId).lastResult).toBeNull();

    store.recordDispatch(dispatchForPackage(revised.packages[0]!));
    expect(() => service.updatePlanItem(registered, {
      planId: revised.id,
      packageLogicalId: workPackage.logicalId,
      planItemId: item.id,
      prompt: "Try to edit dispatched work.",
      acceptanceCriteria: ["This must be rejected"],
    })).toThrow("must be revised through its review workflow");
    store.close();
  });

  test("reports when a new input is inserted into an existing package", async () => {
    const generator: PlanGenerator = {
      generate: async (input) => ({
        threadId: "thread-1",
        model: "test-model",
        output: packageOutput(input.tasks.map((item) => item.id)),
      }),
      generateIncremental: async (input) => ({
        threadId: "thread-2",
        model: "test-model",
        output: {
          decision: "patch",
          reason: "The new constraint belongs to the existing implementation task",
          title: input.basePlan.title,
          summary: input.basePlan.summary,
          operations: [{
            type: "duplicate",
            sourceTaskIds: [thirdId],
            targetPackageLogicalId: input.basePlan.packages[0]!.logicalId,
            targetPlanItemId: input.basePlan.packages[0]!.tasks[0]!.id,
          }],
          risks: [],
        },
      }),
    };
    const { service, store } = createService(generator);
    await waitForPlanning(service, store);
    store.createTask(task(thirdId, "Keep the import API backward compatible"), "/repo");
    const completed = waitForPlanCount(service, store, 2);
    service.request(registered);
    await completed;

    expect(service.getState(worktreeId).lastResult).toMatchObject({
      changes: [{
        taskId: thirdId,
        placements: [{
          packageIndex: 0,
          packageTitle: "Make imports recoverable",
          createdPackage: false,
        }],
      }],
    });
    store.close();
  });

  test("does not start a full Codex turn after incremental transport failure", async () => {
    let fullCalls = 0;
    const generator: PlanGenerator = {
      generate: async (input) => {
        fullCalls += 1;
        return {
          threadId: `full-${fullCalls}`,
          model: "test-model",
          output: packageOutput(input.tasks.map((item) => item.id)),
        };
      },
      generateIncremental: async () => {
        throw new Error("Incremental transport failed");
      },
    };
    const { service, store } = createService(generator);
    await waitForPlanning(service, store);
    store.createTask(task(thirdId, "Add import telemetry"), "/repo");
    const failed = waitForPlanCount(service, store, 2);
    service.request(registered);

    await expect(failed).rejects.toThrow("Incremental transport failed");
    expect(fullCalls).toBe(1);
    expect(store.listPlans(worktreeId)).toHaveLength(1);
    store.close();
  });

  test("reconciles a removed source without reviving stale package coverage", async () => {
    let fullCalls = 0;
    const generator: PlanGenerator = {
      generateIncremental: incrementalFallback,
      generate: async (input) => {
        fullCalls += 1;
        if (fullCalls === 2) {
          expect(input.lockedPackages).toEqual([]);
        }
        return {
          threadId: `full-${fullCalls}`,
          model: "test-model",
          output: packageOutput(input.tasks.map((item) => item.id)),
        };
      },
    };
    const { service, store } = createService(generator);
    await waitForPlanning(service, store);
    const initialPackage = store.listPlans(worktreeId)[0]!.packages[0]!;
    store.recordDispatch(dispatchForPackage(initialPackage));
    store.completeTask(
      firstId,
      repositoryId,
      "2026-07-15T15:00:00.000Z",
    );
    const completed = waitForPlanCount(service, store, 2);
    service.request(registered);
    await completed;

    const latest = store.listPlans(worktreeId)[0]!;
    expect(latest.sourceTasks.map((item) => item.id)).toEqual([secondId]);
    expect(latest.packages[0]?.sourceTaskIds).toEqual([secondId]);
    expect(latest.packages[0]?.logicalId).not.toBe(initialPackage.logicalId);
    expect(latest.requirements.map((item) => item.sourceTaskId)).toEqual([secondId]);
    store.close();
  });

  test("reruns when a package becomes locked during model generation", async () => {
    let releaseFirst!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const firstTurn = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let incrementalCalls = 0;
    const generator: PlanGenerator = {
      generate: async (input) => ({
        threadId: "full-1",
        model: "test-model",
        output: packageOutput(input.tasks.map((item) => item.id)),
      }),
      generateIncremental: async (input) => {
        incrementalCalls += 1;
        const basePackage = input.basePlan.packages[0]!;
        if (incrementalCalls === 1) {
          markStarted();
          await firstTurn;
          return {
            threadId: "incremental-stale",
            model: "test-model",
            output: {
              decision: "patch",
              reason: "Amend the existing package",
              title: input.basePlan.title,
              summary: input.basePlan.summary,
              operations: [{
                type: "duplicate",
                sourceTaskIds: [thirdId],
                targetPackageLogicalId: basePackage.logicalId,
                targetPlanItemId: basePackage.tasks[0]!.id,
              }],
              risks: [],
            },
          };
        }
        expect(input.lockedPackageLogicalIds).toContain(basePackage.logicalId);
        return {
          threadId: "incremental-current",
          model: "test-model",
          output: {
            decision: "patch",
            reason: "Put the new work after the locked package",
            title: "Import recovery follow-up",
            summary: "Preserve the running package and add a follow-up.",
            operations: [{
              type: "add-package",
              package: {
                id: "import-follow-up",
                title: "Add import follow-up",
                summary: "Implement the new request after recovery.",
                commitMessage: "feat: add import follow-up",
                executionMode: "sequential",
                dependsOn: [basePackage.id],
                sourceTaskIds: [thirdId],
                likelyFiles: [],
                tasks: [{
                  title: "Implement the import follow-up",
                  description: "Implement the new request separately.",
                  prompt: "Implement and verify the import follow-up.",
                  acceptanceCriteria: ["The follow-up is complete"],
                  preserveRequirementIds: [],
                  sourceTaskIds: [thirdId],
                }],
              },
            }],
            risks: [],
          },
        };
      },
    };
    const { service, store } = createService(generator);
    await waitForPlanning(service, store);
    const initialPlan = store.listPlans(worktreeId)[0]!;
    store.createTask(task(thirdId, "Add an import follow-up"), "/repo");
    const completed = waitForPlanCount(service, store, 2);
    service.request(registered);
    await started;
    store.recordDispatch(dispatchForPackage(initialPlan.packages[0]!));
    releaseFirst();
    await completed;

    const plans = store.listPlans(worktreeId);
    expect(incrementalCalls).toBe(2);
    expect(plans).toHaveLength(2);
    expect(plans[0]!.packages[0]).toEqual(initialPlan.packages[0]);
    expect(plans[0]!.packages.map((item) => item.id)).toEqual([
      "import-recovery",
      "import-follow-up",
    ]);
    store.close();
  });

  test("reruns when repository context changes during model generation", async () => {
    let releaseFirstGeneration: () => void = () => {};
    const firstGenerationGate = new Promise<void>((resolve) => {
      releaseFirstGeneration = resolve;
    });
    let firstGenerationStarted: () => void = () => {};
    const firstGenerationStartedPromise = new Promise<void>((resolve) => {
      firstGenerationStarted = resolve;
    });
    let generationCalls = 0;
    const initialContext: RepositoryContextSnapshot = {
      project: { name: "repo", branch: "main", head: "abc123", dirty: false },
      topLevelEntries: ["src", "tests"],
      trackedPaths: ["README.md", "src/index.ts", "tests/index.test.ts"],
      workingTreeChanges: [],
      recentCommits: ["abc123 Current work"],
      files: [{ path: "README.md", content: "Repo", truncated: false }],
      warnings: [],
    };
    const updatedContext: RepositoryContextSnapshot = {
      ...initialContext,
      project: { ...initialContext.project, head: "def456" },
      recentCommits: ["def456 New work", ...initialContext.recentCommits],
    };
    let currentContext = initialContext;
    const { service, store } = createService({
      generate: async () => {
        generationCalls += 1;
        if (generationCalls === 1) {
          firstGenerationStarted();
          await firstGenerationGate;
        }
        return {
          threadId: `thread-${generationCalls}`,
          model: "test-model",
          output: packageOutput([firstId, secondId]),
        };
      },
    }, {
      collectContext: async () => currentContext,
      collectContextFingerprint: async () => fingerprintRepositoryContext(currentContext),
    });

    const completed = waitForPlanning(service, store);
    await firstGenerationStartedPromise;
    currentContext = updatedContext;
    releaseFirstGeneration();
    await completed;

    expect(generationCalls).toBe(2);
    expect(store.listPlans(worktreeId)).toHaveLength(1);
    expect(store.listPlans(worktreeId)[0]?.repositoryHead).toBe("def456");
    expect(store.getWorktree(worktreeId)?.head).toBe("def456");
    service.stop();
    store.close();
  });

  test("does not start incremental generation after stopping during context validation", async () => {
    const stableContext: RepositoryContextSnapshot = {
      project: { name: "repo", branch: "main", head: "abc123", dirty: false },
      topLevelEntries: ["src", "tests"],
      trackedPaths: ["README.md", "src/index.ts", "tests/index.test.ts"],
      workingTreeChanges: [],
      recentCommits: ["abc123 Current work"],
      files: [{ path: "README.md", content: "Repo", truncated: false }],
      warnings: [],
    };
    const stableFingerprint = fingerprintRepositoryContext(stableContext);
    let releaseValidation: () => void = () => {};
    const validationGate = new Promise<void>((resolve) => {
      releaseValidation = resolve;
    });
    let validationStarted: () => void = () => {};
    const validationStartedPromise = new Promise<void>((resolve) => {
      validationStarted = resolve;
    });
    let fingerprintCalls = 0;
    let incrementalCalls = 0;
    const { service, store } = createService({
      generate: async () => ({
        threadId: "thread-full",
        model: "test-model",
        output: packageOutput([firstId, secondId]),
      }),
      generateIncremental: async () => {
        incrementalCalls += 1;
        return {
          threadId: "thread-incremental",
          model: "test-model",
          output: {
            decision: "full-replan",
            reason: "The call should not have started",
            title: "Stopped",
            summary: "Stopped",
            operations: [],
            risks: [],
          },
        };
      },
    }, {
      collectContext: async () => stableContext,
      collectContextFingerprint: async () => {
        fingerprintCalls += 1;
        if (fingerprintCalls === 2) {
          validationStarted();
          await validationGate;
        }
        return stableFingerprint;
      },
    });
    await waitForPlanning(service, store);
    store.createTask(task(thirdId, "Add a small follow-up"), "/repo");

    service.request(registered);
    await validationStartedPromise;
    service.stop();
    releaseValidation();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(incrementalCalls).toBe(0);
    expect(store.listPlans(worktreeId)).toHaveLength(1);
    store.close();
  });

  test("forces a full reconciliation after ten incremental revisions", async () => {
    let fullCalls = 0;
    let incrementalCalls = 0;
    const generator: PlanGenerator = {
      generate: async (input) => {
        fullCalls += 1;
        return {
          threadId: `full-${fullCalls}`,
          model: "test-model",
          output: packageOutput(input.tasks.map((item) => item.id)),
        };
      },
      generateIncremental: async (input) => {
        incrementalCalls += 1;
        const sourceTaskId = input.newTasks[0]!.id;
        return {
          threadId: `incremental-${incrementalCalls}`,
          model: "test-model",
          output: {
            decision: "patch",
            reason: "Add one independent package",
            title: "Incremental plan",
            summary: "Accumulate bounded additions.",
            operations: [{
              type: "add-package",
              package: {
                id: `delta-${incrementalCalls}`,
                title: `Delta ${incrementalCalls}`,
                summary: "One independent addition.",
                commitMessage: `feat: add delta ${incrementalCalls}`,
                executionMode: "parallel",
                dependsOn: [],
                sourceTaskIds: [sourceTaskId],
                likelyFiles: [],
                tasks: [{
                  title: `Implement delta ${incrementalCalls}`,
                  description: "Implement the bounded addition.",
                  prompt: "Implement and verify the bounded addition.",
                  acceptanceCriteria: ["The addition is complete"],
                  preserveRequirementIds: [],
                  sourceTaskIds: [sourceTaskId],
                }],
              },
            }],
            risks: [],
          },
        };
      },
    };
    const { service, store } = createService(generator);
    await waitForPlanning(service, store);

    for (let index = 1; index <= 10; index += 1) {
      const id = crypto.randomUUID();
      store.createTask(task(id, `Incremental addition ${index}`), "/repo");
      const completed = waitForPlanCount(service, store, index + 1);
      service.request(registered);
      await completed;
    }
    expect(store.listPlans(worktreeId)[0]?.incrementalDepth).toBe(10);

    store.createTask(task(crypto.randomUUID(), "Trigger reconciliation"), "/repo");
    const completed = waitForPlanCount(service, store, 12);
    service.request(registered);
    await completed;

    expect(incrementalCalls).toBe(10);
    expect(fullCalls).toBe(2);
    expect(store.listPlans(worktreeId)[0]).toMatchObject({
      generationMode: "full",
      incrementalDepth: 0,
    });
    store.close();
  });
});
