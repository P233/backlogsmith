import { describe, expect, test } from "bun:test";
import { AppStore } from "../src/bun/app-store";
import {
  DispatchService,
  type DispatchCompletion,
  type DispatchExecution,
  type DispatchExecutor,
  type DispatchWorktreeManager,
} from "../src/bun/dispatch-service";
import type { RegisteredProject } from "../src/bun/project-registry-service";
import type { RepositoryContextSnapshot } from "../src/bun/repository-context";
import type {
  DispatchRecord,
  PlanRecord,
  WorkPackage,
  WorktreeContext,
} from "../src/shared/rpc";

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
  return { outcome: "succeeded", summary, validation: ["Tests passed"], risks: [] };
}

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

function storedDispatch(
  workPackage: WorkPackage,
  status: DispatchRecord["status"],
  overrides: Partial<DispatchRecord> = {},
): DispatchRecord {
  return {
    schemaVersion: 1,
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
    items: [],
    threadId: null,
    turnId: null,
    model: null,
    status,
    agentOutcome: null,
    finalResponse: null,
    validation: [],
    risks: [],
    error: status === "failed" ? "Fixture failure" : null,
    mergeStatus: "unavailable",
    mergeDetail: "Fixture dispatch",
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
  finalizeResult: { status: "ready" | "blocked"; detail: string } = {
    status: "ready",
    detail: "Ready to merge",
  },
  sourcePlan: PlanRecord = plan,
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
  let discardCalls = 0;
  const worktrees: DispatchWorktreeManager = {
    create: async (_base, _plan, item) => {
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
    evaluate: async () => ({ status: "ready", detail: "Ready to merge" }),
    finalize: async () => {
      finalizeCalls += 1;
      return finalizeResult;
    },
    merge: async () => "merge123",
  };
  const service = new DispatchService(store, executor, worktrees, {
    collectContext: async () => currentContext,
    createId: () => dispatchIds.shift() ?? crypto.randomUUID(),
    now: () => new Date("2026-07-15T15:00:00.000Z"),
  });
  return {
    service,
    store,
    getDiscardCalls: () => discardCalls,
    getFinalizeCalls: () => finalizeCalls,
  };
}

describe("DispatchService", () => {
  test("runs a package in a managed worktree and publishes merge readiness", async () => {
    let finish!: (response: DispatchCompletion) => void;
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
        return {
          threadId: "thread-1",
          turnId: "turn-1",
          model: "test-model",
          completion,
        };
      },
    };
    const { service, store } = createService(executor);
    const ready = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.mergeStatus === "ready") {
          resolve();
        }
      });
    });

    const snapshot = await service.start(registered, { planId, packageId: "recovery" });
    expect(receivedRoot).toBe("/managed/recovery");
    expect(snapshot.dispatches[0]).toMatchObject({
      id: firstDispatchId,
      baseWorktreeId,
      worktreeId: managedAId,
      branch: "backlogsmith/recovery",
      status: "running",
    });

    finish(succeeded("Implemented and validated the package."));
    await ready;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "completed",
      mergeStatus: "ready",
      agentOutcome: "succeeded",
      finalResponse: "Implemented and validated the package.",
      validation: ["Tests passed"],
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
    await service.start(registered, { planId, packageId: "recovery" });
    await service.start(registered, { planId, packageId: "recovery-status" });
    await expect(
      service.start(registered, { planId, packageId: "recovery" }),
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

    const firstStart = service.start(registered, {
      planId,
      packageId: "recovery",
    });
    await firstCreateStartedPromise;
    const secondResult = await service.start(registered, {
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
      service.start(registered, { planId, packageId: target.id }),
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
    await service.start(registered, { planId, packageId: "recovery" });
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

    await service.start(registered, { planId, packageId: "recovery" });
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
      service.start(registered, { planId, packageId: "recovery" }),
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
      service.start(registered, { planId, packageId: "recovery" }),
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

    await service.start(registered, { planId, packageId: "recovery" });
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

  test("allows retry when a successful agent turn cannot produce a mergeable commit", async () => {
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
    const firstBlocked = new Promise<void>((resolve) => {
      service.setListener(() => {
        const first = store.getDispatch(firstDispatchId);
        if (first?.status === "completed" && first.mergeStatus === "blocked") {
          resolve();
        }
      });
    });

    await service.start(registered, { planId, packageId: "recovery" });
    await firstBlocked;
    await expect(
      service.start(registered, { planId, packageId: "recovery" }),
    ).resolves.toBeDefined();
    expect(store.listRepositoryDispatches(repositoryId)).toHaveLength(2);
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
      .start(registered, { planId, packageId: "recovery" })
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

  test("persists a failed Codex start after creating the worktree", async () => {
    const executor: DispatchExecutor = {
      providerId: "test-agent",
      beginShutdown: () => undefined,
      start: async () => {
        throw new Error("Codex authentication is unavailable");
      },
    };
    const { service, store } = createService(executor);
    await expect(
      service.start(registered, { planId, packageId: "recovery" }),
    ).rejects.toThrow("authentication is unavailable");
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "failed",
      error: "Codex authentication is unavailable",
    });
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
    const ready = new Promise<void>((resolve) => {
      service.setListener(() => {
        if (store.getDispatch(firstDispatchId)?.mergeStatus === "ready") {
          resolve();
        }
      });
    });
    await service.start(registered, { planId, packageId: "recovery" });
    await ready;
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
    const waitForReady = (dispatchId: string) =>
      new Promise<void>((resolve) => {
        service.setListener(() => {
          if (store.getDispatch(dispatchId)?.mergeStatus === "ready") {
            resolve();
          }
        });
      });

    let ready = waitForReady(firstDispatchId);
    await service.start(registered, { planId, packageId: "recovery" });
    await ready;
    await service.merge({ dispatchId: firstDispatchId });
    expect(store.listTasks(repositoryId)[0]?.status).toBe("inbox");

    ready = waitForReady(secondDispatchId);
    await service.start(registered, { planId, packageId: "recovery-status" });
    await ready;
    await service.merge({ dispatchId: secondDispatchId });
    expect(store.listTasks(repositoryId)[0]?.status).toBe("done");
    store.close();
  });
});
