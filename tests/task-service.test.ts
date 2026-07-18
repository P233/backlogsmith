import { describe, expect, test } from "bun:test";
import { AppStore } from "../src/bun/app-store";
import type { RegisteredProject } from "../src/bun/project-registry-service";
import { TaskService } from "../src/bun/task-service";

const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const worktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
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
    worktrees: [
      {
        id: worktreeId,
        repositoryId,
        root: "/repo",
        gitDirectory: "/repo/.git",
        branch: "main",
        head: "34926e3a0123456789",
        dirty: false,
        state: "available",
        isMain: true,
        lastSeenAt: "2026-07-15T11:00:00.000Z",
      },
    ],
  },
  selected: {
    repositoryId,
    worktreeId,
    root: "/repo",
    name: "repo",
    branch: "main",
    head: "34926e3a0123456789",
    dirty: false,
  },
};

function serviceFor() {
  const store = new AppStore(":memory:");
  store.saveProject(registered.project);
  const service = new TaskService(store, {
    createId: () => "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
    now: () => new Date("2026-07-15T12:00:00.000Z"),
  });
  return { service, store };
}

describe("TaskService", () => {
  test("returns the authoritative repository and worktree snapshot", () => {
    const { service, store } = serviceFor();
    expect(service.load(registered)).toEqual({
      repository: registered.project.repository,
      worktrees: registered.project.worktrees,
      project: registered.selected,
      tasks: [],
      currentPlan: null,
      dispatches: [],
      consultations: [],
    });
    store.close();
  });

  test("creates, completes and deletes a repository-owned raw task", () => {
    const { service, store } = serviceFor();
    const created = service.create(registered, {
      content: "  Make imports recoverable.\n\nKeep the original context.  ",
    });
    expect(created.tasks).toEqual([
      {
        id: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
        repositoryId,
        content: "Make imports recoverable.\n\nKeep the original context.",
        status: "inbox",
        createdAt: "2026-07-15T12:00:00.000Z",
        updatedAt: "2026-07-15T12:00:00.000Z",
      },
    ]);

    const completed = service.setStatus(registered, {
      id: created.tasks[0]?.id,
      status: "done",
    });
    expect(completed.tasks[0]?.status).toBe("done");

    const deleted = service.delete(registered, { id: created.tasks[0]?.id });
    expect(deleted.tasks).toEqual([]);
    store.close();
  });

  test("rejects a task mutation owned by another repository", () => {
    const { service, store } = serviceFor();
    expect(() =>
      service.setStatus(registered, {
        id: "14e97740-dfd3-44ad-8a21-4f518af5b9b0",
        status: "done",
      }),
    ).toThrow("not found in this repository");
    store.close();
  });
});
