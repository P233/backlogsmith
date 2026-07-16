import { describe, expect, test } from "bun:test";
import { AppStore } from "../src/bun/app-store";
import {
  PlanningService,
  type PlanGenerator,
  type PlanGeneratorResult,
} from "../src/bun/planning-service";
import type { RegisteredProject } from "../src/bun/project-registry-service";
import type { TaskItem, WorktreeContext } from "../src/shared/rpc";

const firstId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";
const secondId = "14e97740-dfd3-44ad-8a21-4f518af5b9b0";
const thirdId = "853d7f3f-b26f-4336-a240-bfeb5cf46d25";
const planId = "48f60b2f-0535-49aa-805d-171e9863be27";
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

function createService(generator: PlanGenerator) {
  const store = new AppStore(":memory:");
  store.saveProject(registered.project);
  store.createTask(task(firstId, "Improve imports and expose retry status"), "/repo");
  store.createTask(task(secondId, "Add recovery tests"), "/repo");
  const service = new PlanningService(store, generator, {
    createId: () => planId,
    debounceMs: 0,
    now: () => new Date("2026-07-15T14:00:00.000Z"),
    collectContext: async () => ({
      project: { name: "repo", branch: "main", head: "abc123", dirty: false },
      topLevelEntries: ["src", "tests"],
      trackedPaths: ["README.md", "src/index.ts", "tests/index.test.ts"],
      workingTreeChanges: [],
      recentCommits: ["abc123 Current work"],
      files: [{ path: "README.md", content: "Repo", truncated: false }],
      warnings: [],
    }),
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
    expect(published).toBe(0);
    service.stop();
    store.close();
  });

  test("automatically recompiles the complete Inbox into work packages", async () => {
    let receivedTaskIds: string[] = [];
    const generator: PlanGenerator = {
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
});
