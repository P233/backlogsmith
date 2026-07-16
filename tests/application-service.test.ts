import { describe, expect, test } from "bun:test";
import { AppStore } from "../src/bun/app-store";
import { ApplicationService } from "../src/bun/application-service";
import { DispatchService } from "../src/bun/dispatch-service";
import { PlanningService } from "../src/bun/planning-service";
import { ProjectDiscoveryService } from "../src/bun/project-discovery-service";
import { ProjectRegistryService } from "../src/bun/project-registry-service";
import { TaskService } from "../src/bun/task-service";

const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const mainWorktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
const linkedWorktreeId = "71715187-2435-4185-ad57-9487ad0bfbc0";
const taskId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";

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
    const planning = new PlanningService(store, {
      generate: async () => {
        throw new Error("not used");
      },
    });
    const dispatch = new DispatchService(store, {
      start: async () => {
        throw new Error("not used");
      },
    });
    const application = new ApplicationService(
      store,
      discovery,
      registry,
      tasks,
      planning,
      dispatch,
    );

    expect(application.getSnapshot()).toMatchObject({
      projects: [],
      selectedRepositoryId: null,
      selectedWorktreeId: null,
      workspace: null,
    });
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
    const withTask = await application.createTask({
      title: "Shared task",
      details: "Visible from every worktree",
    });
    expect(withTask.workspace?.tasks).toEqual([
      expect.objectContaining({ id: taskId, repositoryId }),
    ]);

    const switched = await application.selectWorktree({ worktreeId: linkedWorktreeId });
    expect(switched).toMatchObject({
      selectedWorktreeId: linkedWorktreeId,
      workspace: {
        project: { root: "/repo-feature", branch: "feature", dirty: true },
        tasks: [{ id: taskId, repositoryId }],
        plans: [],
      },
    });
    store.close();
  });
});
