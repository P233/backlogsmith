import { describe, expect, test } from "bun:test";
import { AppStore } from "../src/bun/app-store";
import {
  DispatchService,
  type DispatchExecution,
  type DispatchExecutor,
  type DispatchWorktreeManager,
} from "../src/bun/dispatch-service";
import type { RegisteredProject } from "../src/bun/project-registry-service";
import type { RepositoryContextSnapshot } from "../src/bun/repository-context";
import type { PlanRecord, WorkPackage, WorktreeContext } from "../src/shared/rpc";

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
  workingTreeChanges: [],
  recentCommits: ["abc123 Current work"],
  files: [{ path: "README.md", content: "Repo", truncated: false }],
  warnings: [],
};

function workPackage(id: string, sourceTaskId: string): WorkPackage {
  return {
    id,
    title: id === "recovery" ? "Implement recovery" : "Expose recovery status",
    summary: "One cohesive package.",
    commitMessage: `feat: ${id}`,
    executionMode: "parallel",
    dependsOn: [],
    sourceTaskIds: [sourceTaskId],
    likelyFiles: [],
    tasks: [{
      title: id,
      description: "Implement the package.",
      prompt: "Implement the package with focused tests.",
      acceptanceCriteria: ["The package is complete"],
      sourceTaskIds: [sourceTaskId],
    }],
  };
}

const plan: PlanRecord = {
  id: planId,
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
  contextFiles: ["README.md"],
  packages: [
    workPackage("recovery", firstSourceId),
    workPackage("recovery-status", secondSourceId),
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

function createService(executor: DispatchExecutor, currentContext = context) {
  const store = new AppStore(":memory:");
  store.saveProject(registered.project);
  for (const source of plan.sourceTasks) {
    store.createTask({
      id: source.id,
      repositoryId,
      content: source.content,
      status: "inbox",
      createdAt: source.updatedAt,
      updatedAt: source.updatedAt,
    }, "/repo");
  }
  store.recordPlan(plan, context, "planning-thread");
  const dispatchIds = [firstDispatchId, secondDispatchId];
  const worktrees: DispatchWorktreeManager = {
    create: async (_base, _plan, item) => {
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
    evaluate: async () => ({ status: "ready", detail: "Ready to merge" }),
    finalize: async () => ({ status: "ready", detail: "Ready to merge" }),
    merge: async () => "merge123",
  };
  const service = new DispatchService(store, executor, worktrees, {
    collectContext: async () => currentContext,
    createId: () => dispatchIds.shift() ?? crypto.randomUUID(),
    now: () => new Date("2026-07-15T15:00:00.000Z"),
  });
  return { service, store };
}

describe("DispatchService", () => {
  test("runs a package in a managed worktree and publishes merge readiness", async () => {
    let finish!: (response: string) => void;
    const completion = new Promise<string>((resolve) => {
      finish = resolve;
    });
    let receivedRoot = "";
    const executor: DispatchExecutor = {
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

    finish("Implemented and committed the package.");
    await ready;
    expect(store.getDispatch(firstDispatchId)).toMatchObject({
      status: "completed",
      mergeStatus: "ready",
      finalResponse: "Implemented and committed the package.",
    });
    store.close();
  });

  test("allows independent packages to run in parallel but rejects a duplicate", async () => {
    const executor: DispatchExecutor = {
      start: async () => ({
        threadId: crypto.randomUUID(),
        turnId: crypto.randomUUID(),
        model: "test-model",
        completion: new Promise<string>(() => undefined),
      }),
    };
    const { service, store } = createService(executor);
    await service.start(registered, { planId, packageId: "recovery" });
    await service.start(registered, { planId, packageId: "recovery-status" });
    await expect(
      service.start(registered, { planId, packageId: "recovery" }),
    ).rejects.toThrow("already been dispatched");
    expect(store.listActiveDispatches()).toHaveLength(2);
    await service.prepareForShutdown();
    store.close();
  });

  test("records cancellation without reporting completion", async () => {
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

  test("rejects a stale plan before creating a managed worktree", async () => {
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
      service.start(registered, { planId, packageId: "recovery" }),
    ).rejects.toThrow("repository context changed");
    expect(starts).toBe(0);
    expect(store.listRepositoryDispatches(repositoryId)).toEqual([]);
    store.close();
  });

  test("persists a failed Codex start after creating the worktree", async () => {
    const executor: DispatchExecutor = {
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
      start: async () => ({
        threadId: "thread-1",
        turnId: "turn-1",
        model: "test-model",
        completion: Promise.resolve("Done"),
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
});
