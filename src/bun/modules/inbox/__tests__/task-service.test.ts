import { describe, expect, test } from "bun:test";
import { AppStore } from "../../../../../src/bun/infrastructure/database";
import type { RegisteredProject } from "../../../../../src/bun/modules/projects";
import { TaskService } from "../../../../../src/bun/modules/inbox";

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

  test("creates an immutable repository-owned raw task", () => {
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

    store.close();
  });

  test("edits task content and advances updatedAt while preserving createdAt", () => {
    const { service, store } = serviceFor();
    service.create(registered, { content: "Original." });
    const editor = new TaskService(store, {
      createId: () => "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
      now: () => new Date("2026-07-15T14:00:00.000Z"),
    });
    const updated = editor.update(registered, {
      taskId: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
      content: "  Revised.  ",
    });
    expect(updated.tasks).toEqual([
      {
        id: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
        repositoryId,
        content: "Revised.",
        status: "inbox",
        createdAt: "2026-07-15T12:00:00.000Z",
        updatedAt: "2026-07-15T14:00:00.000Z",
      },
    ]);
    store.close();
  });

  test("rejects blank edited content", () => {
    const { service, store } = serviceFor();
    service.create(registered, { content: "Original." });
    expect(() =>
      service.update(registered, {
        taskId: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
        content: "   ",
      }),
    ).toThrow();
    store.close();
  });

  test("dismisses a task by flipping its status to done", () => {
    const { service, store } = serviceFor();
    service.create(registered, { content: "Dismiss me." });
    const dismissed = service.setStatus(registered, {
      taskId: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
      status: "done",
    });
    expect(dismissed.tasks[0]?.status).toBe("done");
    store.close();
  });

  test("removes a task from the inbox", () => {
    const { service, store } = serviceFor();
    service.create(registered, { content: "Delete me." });
    const afterDelete = service.remove(registered, {
      taskId: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
    });
    expect(afterDelete.tasks).toEqual([]);
    store.close();
  });

  test("rejects mutations on tasks outside the selected repository", () => {
    const { service, store } = serviceFor();
    service.create(registered, { content: "Owned." });
    expect(() =>
      service.remove(registered, {
        taskId: "14e97740-dfd3-44ad-8a21-4f518af5b9b0",
      }),
    ).toThrow("Task was not found in the selected repository");
    store.close();
  });

  test("refuses to dismiss or delete a task backing a locked package", () => {
    const { service, store } = serviceFor();
    const taskId = "79d4df1f-8e76-43ce-86dd-0ee1526ee935";
    service.create(registered, { content: "Being built right now." });
    const locked = new Set([taskId]);

    expect(() =>
      service.setStatus(registered, { taskId, status: "done" }, locked),
    ).toThrow("dispatched package");
    expect(() => service.remove(registered, { taskId }, locked)).toThrow(
      "dispatched package",
    );

    // Editing keeps the task in the inbox, so the lock is preserved and it stays allowed.
    const edited = service.update(registered, {
      taskId,
      content: "Edited while its package is in flight.",
    });
    expect(edited.tasks[0]?.content).toBe(
      "Edited while its package is in flight.",
    );
    store.close();
  });
});
