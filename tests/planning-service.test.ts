import { describe, expect, test } from "bun:test";
import { AppStore } from "../src/bun/app-store";
import {
  PlanningService,
  type PlanGenerator,
  type PlanGeneratorResult,
} from "../src/bun/planning-service";
import type { WorktreeContext, TaskItem } from "../src/shared/rpc";
import type { RegisteredProject } from "../src/bun/project-registry-service";

const firstId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";
const secondId = "14e97740-dfd3-44ad-8a21-4f518af5b9b0";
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

function task(id: string, title: string): TaskItem {
  return {
    id,
    repositoryId,
    title,
    details: `${title} details`,
    status: "inbox",
    createdAt: "2026-07-15T12:00:00.000Z",
    updatedAt: "2026-07-15T12:00:00.000Z",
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

function createService(generator: PlanGenerator) {
  const store = new AppStore(":memory:");
  store.saveProject(registered.project);
  store.createTask(task(firstId, "Improve imports"), "/repo");
  store.createTask(task(secondId, "Add recovery tests"), "/repo");
  const service = new PlanningService(store, generator, {
    createId: () => planId,
    now: () => new Date("2026-07-15T14:00:00.000Z"),
    collectContext: async () => ({
      project: { name: "repo", branch: "main", head: "abc123", dirty: false },
      topLevelEntries: ["src", "tests"],
      workingTreeChanges: [],
      recentCommits: ["abc123 Current work"],
      files: [{ path: "README.md", content: "Repo", truncated: false }],
      warnings: [],
    }),
  });
  return { service, store };
}

describe("PlanningService", () => {
  test("persists an immutable plan covering every selected task", async () => {
    const generator: PlanGenerator = {
      generate: async () => ({
        threadId: "thread-1",
        model: "test-model",
        output: {
          title: "Import recovery plan",
          summary: "Implement recovery before expanding coverage.",
          items: [
            {
              title: "Make imports recoverable",
              description: "Unify implementation and regression coverage.",
              prompt: "Inspect the import flow and implement recovery with tests.",
              acceptanceCriteria: ["Failed imports can be retried", "Tests cover recovery"],
              sourceTaskIds: [firstId, secondId],
            },
          ],
          risks: ["Existing retry behavior may be implicit"],
        },
      }),
    };
    const { service, store } = createService(generator);
    const snapshot = await service.create(registered, {
      taskIds: [firstId, secondId],
    });

    expect(snapshot.plans).toHaveLength(1);
    expect(snapshot.plans[0]).toMatchObject({
      id: planId,
      repositoryHead: "abc123",
      title: "Import recovery plan",
      contextFiles: ["README.md"],
      model: "test-model",
    });
    expect(snapshot.tasks).toHaveLength(2);
    expect(store.listPlans(worktreeId)).toEqual(snapshot.plans);
    store.close();
  });

  test("rejects a model result that drops selected task IDs", async () => {
    const generator: PlanGenerator = {
      generate: async () => ({
        threadId: "thread-1",
        model: "test-model",
        output: {
          title: "Incomplete plan",
          summary: "Missing one task.",
          items: [
            {
              title: "Only one task",
              description: "Incomplete.",
              prompt: "Do one task.",
              acceptanceCriteria: ["One task done"],
              sourceTaskIds: [firstId],
            },
          ],
          risks: [],
        },
      }),
    };
    const { service, store } = createService(generator);
    await expect(
      service.create(registered, { taskIds: [firstId, secondId] }),
    ).rejects.toThrow("source task IDs do not match");
    expect(store.listPlans(worktreeId)).toEqual([]);
    store.close();
  });

  test("rejects a concurrent request instead of returning another selection's plan", async () => {
    let finishGeneration!: (value: PlanGeneratorResult) => void;
    let markGenerationStarted!: () => void;
    const generationStarted = new Promise<void>((resolve) => {
      markGenerationStarted = resolve;
    });
    const generation = new Promise<PlanGeneratorResult>((resolve) => {
      finishGeneration = resolve;
    });
    const generator: PlanGenerator = {
      generate: () => {
        markGenerationStarted();
        return generation;
      },
    };
    const { service, store } = createService(generator);
    const firstRun = service.create(registered, { taskIds: [firstId] });
    await generationStarted;

    await expect(
      service.create(registered, { taskIds: [secondId] }),
    ).rejects.toThrow("already in progress");

    finishGeneration({
      threadId: "thread-1",
      model: "test-model",
      output: {
        title: "First plan",
        summary: "Plan the first task only.",
        items: [{
          title: "First task",
          description: "Implement the first task.",
          prompt: "Implement the first task with tests.",
          acceptanceCriteria: ["The first task is complete"],
          sourceTaskIds: [firstId],
        }],
        risks: [],
      },
    });
    await expect(firstRun).resolves.toMatchObject({
      plans: [{ title: "First plan" }],
    });
    store.close();
  });
});
