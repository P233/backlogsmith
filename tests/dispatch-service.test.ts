import { describe, expect, test } from "bun:test";
import { AppStore } from "../src/bun/app-store";
import {
  DispatchService,
  type DispatchExecution,
  type DispatchExecutor,
} from "../src/bun/dispatch-service";
import type { PlanRecord, WorktreeContext } from "../src/shared/rpc";
import type { RepositoryContextSnapshot } from "../src/bun/repository-context";
import type { RegisteredProject } from "../src/bun/project-registry-service";

const planId = "48f60b2f-0535-49aa-805d-171e9863be27";
const dispatchId = "d4978442-f4bd-43ad-8db2-69784a84990f";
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
const context: RepositoryContextSnapshot = {
  project: { name: "repo", branch: "main", head: "abc123", dirty: false },
  topLevelEntries: ["src", "tests"],
  workingTreeChanges: [],
  recentCommits: ["abc123 Current work"],
  files: [{ path: "README.md", content: "Repo", truncated: false }],
  warnings: [],
};
const plan: PlanRecord = {
  id: planId,
  repositoryId,
  worktreeId,
  worktreePath: "/repo",
  repositoryHead: "abc123",
  repositoryDirty: false,
  title: "Recovery plan",
  summary: "Implement the foundation before the UI.",
  sourceTasks: [],
  contextFiles: ["README.md"],
  items: [
    {
      title: "Implement recovery",
      description: "Add the recovery behavior.",
      prompt: "Implement recovery with focused tests.",
      acceptanceCriteria: ["Recovery succeeds"],
      sourceTaskIds: ["79d4df1f-8e76-43ce-86dd-0ee1526ee935"],
    },
    {
      title: "Expose recovery status",
      description: "Show the result in the UI.",
      prompt: "Expose the recovery status without changing existing behavior.",
      acceptanceCriteria: ["Status is visible"],
      sourceTaskIds: ["14e97740-dfd3-44ad-8a21-4f518af5b9b0"],
    },
  ],
  risks: [],
  model: "test-model",
  createdAt: "2026-07-15T14:00:00.000Z",
};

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

function createService(executor: DispatchExecutor, currentContext = context) {
  const store = new AppStore(":memory:");
  store.saveProject(registered.project);
  store.recordPlan(plan, context, "planning-thread");
  const service = new DispatchService(store, executor, {
    collectContext: async () => currentContext,
    createId: () => dispatchId,
    now: () => new Date("2026-07-15T15:00:00.000Z"),
  });
  return { service, store };
}

describe("DispatchService", () => {
  test("persists a running dispatch and publishes its completion", async () => {
    let finish!: (response: string) => void;
    const completion = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const receivedIndexes: number[] = [];
    const executor: DispatchExecutor = {
      start: async (input): Promise<DispatchExecution> => {
        receivedIndexes.push(...input.items.map(({ index }) => index));
        return {
          threadId: "thread-1",
          turnId: "turn-1",
          model: "test-model",
          completion,
        };
      },
    };
    const { service, store } = createService(executor);
    let completed!: () => void;
    const completionPublished = new Promise<void>((resolve) => {
      completed = resolve;
    });
    service.setListener(() => {
      if (store.listDispatches(worktreeId)[0]?.status === "completed") {
        completed();
      }
    });

    const snapshot = await service.start(registered, {
      planId,
      itemIndexes: [1, 0],
    });
    expect(snapshot.dispatches[0]).toMatchObject({
      id: dispatchId,
      status: "running",
      threadId: "thread-1",
      turnId: "turn-1",
    });
    expect(receivedIndexes).toEqual([0, 1]);

    finish("Implemented and verified the selected items.");
    await completionPublished;
    expect(store.listDispatches(worktreeId)[0]).toMatchObject({
      status: "completed",
      finalResponse: "Implemented and verified the selected items.",
    });
    store.close();
  });

  test("records cancelling and cancelled without reporting completion", async () => {
    let interrupt!: (error: Error) => void;
    const completion = new Promise<string>((_resolve, reject) => {
      interrupt = reject;
    });
    const executor: DispatchExecutor = {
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
    let markCancelled!: () => void;
    const cancelled = new Promise<void>((resolve) => {
      markCancelled = resolve;
    });
    service.setListener(() => {
      if (store.listDispatches(worktreeId)[0]?.status === "cancelled") {
        markCancelled();
      }
    });

    await service.start(registered, { planId, itemIndexes: [0] });
    await service.cancel({ dispatchId });
    await cancelled;

    expect(store.listDispatches(worktreeId)[0]).toMatchObject({
      status: "cancelled",
      finalResponse: null,
      error: null,
      transitions: [
        { status: "starting", initiator: "user" },
        { status: "running", initiator: "codex" },
        { status: "cancelling", initiator: "user" },
        { status: "cancelled", initiator: "codex" },
      ],
    });
    expect(service.isActive()).toBeFalse();
    store.close();
  });

  test("restores running state when the cancellation request fails", async () => {
    const executor: DispatchExecutor = {
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: new Promise<string>(() => {}),
      }),
      cancel: async () => {
        throw new Error("Interrupt transport failed");
      },
    };
    const { service, store } = createService(executor);
    await service.start(registered, { planId, itemIndexes: [0] });

    await expect(service.cancel({ dispatchId })).rejects.toThrow(
      "Interrupt transport failed",
    );
    expect(store.listDispatches(worktreeId)[0]).toMatchObject({
      status: "running",
      transitions: [
        { status: "starting" },
        { status: "running" },
        { status: "cancelling" },
        {
          status: "running",
          initiator: "backlogsmith",
          detail: "Cancellation request failed: Interrupt transport failed",
        },
      ],
    });
    service.prepareForShutdown();
    store.close();
  });

  test("rejects a stale plan before starting an external turn", async () => {
    let starts = 0;
    const executor: DispatchExecutor = {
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
      service.start(registered, { planId, itemIndexes: [0] }),
    ).rejects.toThrow("repository context changed");
    expect(starts).toBe(0);
    expect(store.listDispatches(worktreeId)).toEqual([]);
    store.close();
  });

  test("serializes dispatch requests while the first start is in progress", async () => {
    let starts = 0;
    const executor: DispatchExecutor = {
      start: async () => {
        starts += 1;
        return {
          threadId: "thread-1",
          turnId: "turn-1",
          model: "test-model",
          completion: new Promise<string>(() => {}),
        };
      },
    };
    const { service, store } = createService(executor);

    const first = service.start(registered, { planId, itemIndexes: [0] });
    await expect(
      service.start(registered, { planId, itemIndexes: [1] }),
    ).rejects.toThrow("already running");
    await first;

    expect(starts).toBe(1);
    service.prepareForShutdown();
    store.close();
  });

  test("persists a failed start so the authorization attempt remains auditable", async () => {
    const executor: DispatchExecutor = {
      start: async () => {
        throw new Error("Codex authentication is unavailable");
      },
    };
    const { service, store } = createService(executor);

    await expect(
      service.start(registered, { planId, itemIndexes: [0] }),
    ).rejects.toThrow("authentication is unavailable");
    expect(store.listDispatches(worktreeId)[0]).toMatchObject({
      status: "failed",
      error: "Codex authentication is unavailable",
    });
    store.close();
  });

  test("marks a running dispatch interrupted during shutdown", async () => {
    const executor: DispatchExecutor = {
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: new Promise<string>(() => {}),
      }),
    };
    const { service, store } = createService(executor);
    await service.start(registered, { planId, itemIndexes: [0] });
    service.prepareForShutdown();
    expect(store.listDispatches(worktreeId)[0]).toMatchObject({
      status: "interrupted",
      error: "BacklogSmith closed before Codex reported completion",
    });
    store.close();
  });

  test("does not restore running state when shutdown races with turn startup", async () => {
    let enteredStart!: () => void;
    const startEntered = new Promise<void>((resolve) => {
      enteredStart = resolve;
    });
    let finishStart!: (execution: DispatchExecution) => void;
    const executor: DispatchExecutor = {
      start: async () => {
        enteredStart();
        return await new Promise<DispatchExecution>((resolve) => {
          finishStart = resolve;
        });
      },
    };
    const { service, store } = createService(executor);
    const run = service.start(registered, { planId, itemIndexes: [0] });
    await startEntered;

    service.prepareForShutdown();
    finishStart({
      threadId: "thread-1",
      turnId: "turn-1",
      model: "test-model",
      completion: Promise.resolve("Finished after shutdown"),
    });

    await expect(run).rejects.toThrow("shutting down");
    expect(store.listDispatches(worktreeId)[0]).toMatchObject({
      status: "interrupted",
      error: "BacklogSmith closed before Codex reported completion",
    });
    store.close();
  });
});
