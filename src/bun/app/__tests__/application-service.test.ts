import { describe, expect, test } from "bun:test";
import { AppStore } from "../../../../src/bun/infrastructure/database";
import {
  compactRepositoryContext,
  fingerprintRepositoryContext,
} from "../../../../src/bun/infrastructure/repository";
import { ApplicationService } from "../../../../src/bun/app";
import { ConsultationService } from "../../../../src/bun/modules/consultation";
import { DispatchService } from "../../../../src/bun/modules/dispatch";
import { PlanningService } from "../../../../src/bun/modules/planning";
import {
  ProjectCatalogService,
  ProjectDiscoveryService,
  ProjectRegistryService,
} from "../../../../src/bun/modules/projects";
import { TaskService } from "../../../../src/bun/modules/inbox";
import type {
  DispatchRecord,
  WorktreeContext,
} from "../../../../src/shared/contracts";

const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const mainWorktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
const linkedWorktreeId = "71715187-2435-4185-ad57-9487ad0bfbc0";
const taskId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";
const dispatchId = "48f60b2f-0535-49aa-805d-171e9863be27";
const foreignDispatchId = "2ac404ae-f2e8-4dbd-83f1-8561e28da09c";
const mismatchedWorktreeDispatchId = "f1279578-9e25-48fd-a9df-2f7ce8c21019";
const foreignRepositoryId = "23d50ed5-c0bd-4245-9b6f-e3658d6290db";
const foreignWorktreeId = "7953b805-cc27-4296-8071-a04eb7729de1";

function storedDispatch(overrides: Partial<DispatchRecord> = {}): DispatchRecord {
  return {
    schemaVersion: 6,
    id: dispatchId,
    providerId: "test-agent",
    repositoryId,
    baseWorktreeId: mainWorktreeId,
    worktreeId: linkedWorktreeId,
    worktreePath: "/repo-feature",
    branch: "feature",
    planId: "50aa11d3-416c-40e0-9d20-81f580bf294e",
    planTitle: "Shared plan",
    packageId: "shared-task",
    packageLogicalId: "shared-task",
    packageTitle: "Shared task",
    repositoryHead: "def456",
    items: [],
    revisionNumber: 1,
    revisionStartedAt: "2026-07-15T13:30:00.000Z",
    revisionContext: { kind: "implementation" },
    revisionFeedback: [],
    pendingFeedback: [],
    revisions: [],
    threadId: "thread-selected",
    threadPresentationRevision: null,
    turnId: "turn-selected",
    model: "test-model",
    reasoningEffort: "medium",
    status: "failed",
    agentOutcome: null,
    taskResults: [],
    problem: null,
    finalResponse: null,
    validation: [],
    risks: [],
    reviewRequired: true,
    review: null,
    error: "Fixture failure",
    mergeStatus: "unavailable",
    mergeDetail: "Fixture failure",
    mergePreparation: null,
    mergedAt: null,
    mergeCommit: null,
    transitions: [],
    createdAt: "2026-07-15T13:30:00.000Z",
    updatedAt: "2026-07-15T13:30:00.000Z",
    ...overrides,
    activity: overrides.activity ?? [],
  };
}

describe("ApplicationService", () => {
  test("owns discovery, selection and authoritative workspace state", async () => {
    const store = new AppStore(":memory:");
    const discovery = new ProjectDiscoveryService(
      {
        listWorkspaceHistory: async () => [
          { cwd: "/repo", originUrl: null, updatedAt: 20 },
        ],
      },
      {
        probe: async (path) => ({
          path,
          kind: "git",
          gitRoot: "/repo",
          commonDirectory: "/repo/.git",
          mainWorktreeRoot: "/repo",
          branch: "main",
          head: "abc123",
          dirty: false,
        }),
        resolveCodex: async () => ({
          command: "fake-codex",
          source: "path",
          version: "test",
          warning: null,
        }),
      },
    );
    const ids = [repositoryId, mainWorktreeId, linkedWorktreeId];
    const registry = new ProjectRegistryService(store, {
      createId: () => ids.shift() ?? "unexpected-id",
      inspect: async (path) => ({
        name: "repo",
        commonDirectory: "/repo/.git",
        originUrl: null,
        selectedRoot: path,
        worktrees: [
          {
            root: "/repo",
            gitDirectory: "/repo/.git",
            branch: "main",
            head: "abc123",
            dirty: false,
            state: "available",
            isMain: true,
          },
          {
            root: "/repo-feature",
            gitDirectory: "/repo/.git/worktrees/repo-feature",
            branch: "feature",
            head: "def456",
            dirty: true,
            state: "available",
            isMain: false,
          },
        ],
      }),
      now: () => new Date("2026-07-15T12:00:00.000Z"),
    });
    const tasks = new TaskService(store, {
      createId: () => taskId,
      now: () => new Date("2026-07-15T13:00:00.000Z"),
    });
    const collectContext = async (project: WorktreeContext) => ({
      project: {
        name: project.name,
        branch: project.branch,
        head: project.head,
        dirty: project.dirty,
      },
      topLevelEntries: [],
      trackedPaths: [],
      workingTreeChanges: [],
      recentCommits: [],
      files: [],
      warnings: [],
    });
    const planning = new PlanningService(store, {
      generate: async (input) => ({
        threadId: "planning-thread",
        model: "test-model",
        output: {
          title: "Shared plan",
          summary: "Compile the complete Inbox.",
          packages: [{
            id: "shared-task",
            title: "Shared task",
            summary: "Implement the shared requirement.",
            commitMessage: "feat: implement shared task",
            executionMode: "parallel",
            dependsOn: [],
            sourceTaskIds: input.tasks.map((task) => task.id),
            likelyFiles: [],
            tasks: [{
              title: "Implement shared task",
              description: "Implement the requirement.",
              prompt: "Implement the requirement with tests.",
              acceptanceCriteria: ["The requirement is complete"],
              sourceTaskIds: input.tasks.map((task) => task.id),
            }],
          }],
          risks: [],
        },
      }),
      generateIncremental: async () => ({
        threadId: "incremental-thread",
        model: "test-model",
        output: {
          decision: "full-replan",
          reason: "The fixture always exercises full planning",
          title: "Shared plan",
          summary: "Compile the complete Inbox.",
          operations: [],
          risks: [],
        },
      }),
    }, {
      debounceMs: 0,
      collectContext,
      collectContextFingerprint: async (project) =>
        fingerprintRepositoryContext(await collectContext(project)),
      compactContext: compactRepositoryContext,
      fingerprintContext: fingerprintRepositoryContext,
    });
    const dispatch = new DispatchService(store, {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      listModels: async () => [{
        id: "test-model",
        model: "test-model",
        displayName: "Test model",
        description: "Fixture execution model",
        isDefault: true,
        supportedReasoningEfforts: [{
          reasoningEffort: "medium",
          description: "Fixture effort",
        }],
        defaultReasoningEffort: "medium",
      }],
      start: async () => {
        throw new Error("not used");
      },
    }, {
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("not used");
      },
    }, {
      create: async () => {
        throw new Error("not used");
      },
      discard: async () => undefined,
      cleanupPersisted: async () => undefined,
      evaluate: async () => ({ status: "blocked", detail: "not used" }),
      prepareMerge: async () => ({ status: "blocked", detail: "not used" }),
      hasReviewableChanges: async () => false,
      hasUnresolvedConflicts: async () => false,
      stageResolvedConflicts: async () => undefined,
      discardGeneratedArtifacts: async () => [],
      beginConflictResolution: async () => undefined,
      restoreConflictResolution: async () => undefined,
      finalize: async () => ({ status: "blocked", detail: "not used" }),
      reviewFingerprint: async () => "not-used",
      merge: async () => {
        throw new Error("not used");
      },
    }, { collectContext });
    const consultations = new ConsultationService(store, {
      providerId: "test-agent",
      start: async () => {
        throw new Error("not used");
      },
      followup: async () => {
        throw new Error("not used");
      },
    }, registry, {
      collectContextFingerprint: async () => "context",
    });
    const projects = new ProjectCatalogService(store, discovery, registry);
    const application = new ApplicationService(
      store,
      projects,
      registry,
      tasks,
      planning,
      dispatch,
      consultations,
    );

    expect(application.getSnapshot()).toMatchObject({
      projects: [],
      selectedRepositoryId: null,
      selectedWorktreeId: null,
      workspace: null,
      activeReviewCount: 0,
      activeConsultationCount: 0,
    });
    await expect(application.listExecutionModels()).resolves.toEqual([
      expect.objectContaining({
        model: "test-model",
        defaultReasoningEffort: "medium",
      }),
    ]);
    expect(await application.refreshProjects()).toMatchObject({
      discoveredProjects: [{ path: "/repo", name: "repo" }],
    });

    const opened = await application.openProject({ path: "/repo" });
    expect(opened).toMatchObject({
      selectedRepositoryId: repositoryId,
      selectedWorktreeId: mainWorktreeId,
      workspace: {
        project: { root: "/repo", branch: "main" },
        worktrees: [{ id: mainWorktreeId }, { id: linkedWorktreeId }],
      },
    });
    const planned = new Promise<void>((resolve, reject) => {
      application.setListener((snapshot) => {
        if (snapshot.workspace?.currentPlan) {
          resolve();
        } else if (snapshot.planning.status === "failed") {
          reject(new Error(snapshot.planning.error ?? "Planning failed"));
        }
      });
    });
    const withTask = await application.createTask({
      content: "Shared task. Visible from every worktree.",
    });
    expect(withTask.workspace?.tasks).toEqual([
      expect.objectContaining({ id: taskId, repositoryId }),
    ]);
    await planned;

    const initialPlan = application.getSnapshot().workspace?.currentPlan;
    const initialPackage = initialPlan?.packages[0];
    const initialItem = initialPackage?.tasks[0];
    expect(initialPlan).toBeDefined();
    expect(initialPackage).toBeDefined();
    expect(initialItem).toBeDefined();
    const manuallyUpdated = await application.updatePlanItem({
      planId: initialPlan!.id,
      packageLogicalId: initialPackage!.logicalId,
      planItemId: initialItem!.id,
      prompt: "Implement the shared requirement without changing public APIs.",
      acceptanceCriteria: [
        "The requirement is complete",
        "Public APIs remain compatible",
      ],
    });
    expect(manuallyUpdated.workspace?.currentPlan).toMatchObject({
      parentPlanId: initialPlan!.id,
      generationMode: "manual",
      packages: [{
        tasks: [{
          prompt: "Implement the shared requirement without changing public APIs.",
          acceptanceCriteria: [
            "The requirement is complete",
            "Public APIs remain compatible",
          ],
        }],
      }],
    });
    await expect(application.updatePlanItem({
      planId: manuallyUpdated.workspace!.currentPlan!.id,
      packageLogicalId: initialPackage!.logicalId,
      planItemId: initialItem!.id,
      prompt: "Valid prompt",
      acceptanceCriteria: [],
    })).rejects.toThrow();

    const switched = await application.selectWorktree({ worktreeId: linkedWorktreeId });
    expect(switched).toMatchObject({
      selectedWorktreeId: linkedWorktreeId,
      workspace: {
        project: { root: "/repo-feature", branch: "feature", dirty: true },
        tasks: [{ id: taskId, repositoryId }],
      },
    });
    store.recordDispatch(storedDispatch());
    let guardedDispatchId = "";
    consultations.assertPackageMutationAllowed = (candidate) => {
      guardedDispatchId = candidate;
      throw new Error("Package discussion is active");
    };
    await expect(application.requestDispatchChanges({
      dispatchId,
      content: "Revise the package",
    })).rejects.toThrow("Package discussion is active");
    expect(guardedDispatchId).toBe(dispatchId);
    await expect(application.getCodexThreadId({ dispatchId })).resolves.toBe(
      "thread-selected",
    );
    await expect(application.prepareCodexThread({ dispatchId })).resolves.toBe(
      "thread-selected",
    );
    consultations.isPackageTurnActive = () => true;
    await expect(application.prepareCodexThread({ dispatchId })).rejects.toThrow(
      "Wait for the active package discussion to finish before opening it in Codex",
    );
    consultations.isPackageTurnActive = () => false;
    consultations.assertPackageMutationAllowed = () => undefined;
    await expect(application.getDispatchWorktreePath({ dispatchId })).resolves.toBe(
      "/repo-feature",
    );

    store.saveProject({
      repository: {
        id: foreignRepositoryId,
        name: "foreign-repo",
        commonDirectory: "/foreign-repo/.git",
        originUrl: null,
        createdAt: "2026-07-15T13:30:00.000Z",
        updatedAt: "2026-07-15T13:30:00.000Z",
      },
      worktrees: [{
        id: foreignWorktreeId,
        repositoryId: foreignRepositoryId,
        root: "/foreign-repo",
        gitDirectory: "/foreign-repo/.git",
        branch: "main",
        head: "fedcba",
        dirty: false,
        state: "available",
        isMain: true,
        lastSeenAt: "2026-07-15T13:30:00.000Z",
      }],
    });
    store.recordDispatch(storedDispatch({
      id: foreignDispatchId,
      repositoryId: foreignRepositoryId,
      baseWorktreeId: foreignWorktreeId,
      worktreeId: foreignWorktreeId,
      worktreePath: "/foreign-repo",
      threadId: "thread-foreign",
    }));
    store.recordDispatch(storedDispatch({
      id: mismatchedWorktreeDispatchId,
      baseWorktreeId: foreignWorktreeId,
      worktreeId: foreignWorktreeId,
      worktreePath: "/foreign-repo",
      threadId: "thread-mismatched-worktree",
    }));
    for (const candidateDispatchId of [
      foreignDispatchId,
      mismatchedWorktreeDispatchId,
    ]) {
      const foreignDispatchMutations = [
        () => application.cancelDispatch({ dispatchId: candidateDispatchId }),
        () => application.reviewDispatch({ dispatchId: candidateDispatchId }),
        () => application.acceptDispatchReview({
          dispatchId: candidateDispatchId,
        }),
        () => application.acceptAndMergeDispatch({
          dispatchId: candidateDispatchId,
        }),
        () => application.resolveDispatchConflicts({
          dispatchId: candidateDispatchId,
        }),
        () => application.requestDispatchChanges({
          dispatchId: candidateDispatchId,
          content: "Cross-repository mutation",
        }),
        () => application.setDispatchCriterionVerification({
          dispatchId: candidateDispatchId,
          criterionId: "0:0",
          verdict: "passed",
          evidence: "Verified manually",
        }),
        () => application.mergeDispatch({ dispatchId: candidateDispatchId }),
        () => application.getCodexThreadId({ dispatchId: candidateDispatchId }),
        () => application.prepareCodexThread({ dispatchId: candidateDispatchId }),
        () => application.getDispatchWorktreePath({ dispatchId: candidateDispatchId }),
      ];
      for (const mutate of foreignDispatchMutations) {
        await expect(mutate()).rejects.toThrow(
          "Dispatch was not found in the selected repository",
        );
      }
    }
    planning.stop();
    store.close();
  });
});
