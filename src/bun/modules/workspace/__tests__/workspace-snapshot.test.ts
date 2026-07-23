import { describe, expect, test } from "bun:test";
import type {
  PlanRecord,
  ProjectRecord,
  TaskItem,
  WorktreeContext,
} from "../../../../shared/contracts";
import { createWorkspaceSnapshot } from "../index";

const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const worktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
const taskId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";

const project: WorktreeContext = {
  repositoryId,
  worktreeId,
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "abc123",
  dirty: false,
};

const projectRecord: ProjectRecord = {
  repository: {
    id: repositoryId,
    name: "repo",
    commonDirectory: "/repo/.git",
    originUrl: null,
    createdAt: "2026-07-23T10:00:00.000Z",
    updatedAt: "2026-07-23T10:00:00.000Z",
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
    lastSeenAt: "2026-07-23T10:00:00.000Z",
  }],
};

const task: TaskItem = {
  id: taskId,
  repositoryId,
  content: "Keep the authoritative workspace projection current.",
  status: "inbox",
  createdAt: "2026-07-23T10:00:00.000Z",
  updatedAt: "2026-07-23T10:00:00.000Z",
};

function plan(id: string, repositoryHead: string): PlanRecord {
  return {
    schemaVersion: 2,
    id,
    parentPlanId: null,
    generationMode: "full",
    contextFingerprint: "context",
    incrementalDepth: 0,
    repositoryId,
    worktreeId,
    worktreePath: "/repo",
    repositoryHead,
    repositoryDirty: false,
    title: "Workspace projection",
    summary: "Select the current plan only.",
    sourceTasks: [{
      id: task.id,
      content: task.content,
      updatedAt: task.updatedAt,
    }],
    requirements: [],
    contextFiles: [],
    packages: [],
    risks: [],
    model: "test-model",
    createdAt: "2026-07-23T10:00:00.000Z",
  };
}

describe("createWorkspaceSnapshot", () => {
  test("selects the current plan and assembles one repository-owned view", () => {
    const currentPlan = plan("current-plan", project.head);
    const snapshot = createWorkspaceSnapshot({
      listPlans: () => [plan("stale-plan", "old-head"), currentPlan],
      listRepositoryConsultations: () => [],
      listRepositoryDispatches: () => [],
      listTasks: () => [task],
    }, projectRecord, project);

    expect(snapshot).toMatchObject({
      repository: { id: repositoryId },
      project: { worktreeId },
      tasks: [{ id: taskId }],
      currentPlan: { id: "current-plan" },
      dispatches: [],
      consultations: [],
    });
    expect(snapshot.worktrees).toEqual(projectRecord.worktrees);
  });
});
