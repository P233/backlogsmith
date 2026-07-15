import { describe, expect, test } from "bun:test";
import { AppStore } from "../src/bun/app-store";
import { TaskService } from "../src/bun/task-service";
import type { ProjectContext } from "../src/shared/rpc";

const projectContext: ProjectContext = {
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "34926e3a0123456789",
  dirty: false,
};

function serviceFor(project = projectContext) {
  const store = new AppStore(":memory:");
  const service = new TaskService(store, {
    createId: () => "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
    now: () => new Date("2026-07-15T12:00:00.000Z"),
    resolveProject: async () => project,
  });
  return { service, store };
}

describe("TaskService", () => {
  test("returns authoritative repository context and an empty inbox", async () => {
    const { service, store } = serviceFor();
    expect(await service.load({ projectPath: "/repo/nested" })).toEqual({
      project: {
        root: "/repo",
        name: "repo",
        branch: "main",
        head: "34926e3a0123456789",
        dirty: false,
      },
      tasks: [],
      plans: [],
    });
    store.close();
  });

  test("creates, completes and deletes a raw task through full snapshots", async () => {
    const { service, store } = serviceFor();
    const created = await service.create({
      projectPath: "/repo",
      title: "  Make imports recoverable  ",
      details: "  Keep the original context  ",
    });
    expect(created.tasks).toEqual([
      {
        id: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
        projectPath: "/repo",
        title: "Make imports recoverable",
        details: "Keep the original context",
        status: "inbox",
        createdAt: "2026-07-15T12:00:00.000Z",
        updatedAt: "2026-07-15T12:00:00.000Z",
      },
    ]);

    const completed = await service.setStatus({
      projectPath: "/repo",
      id: created.tasks[0]?.id,
      status: "done",
    });
    expect(completed.tasks[0]?.status).toBe("done");

    const deleted = await service.delete({
      projectPath: "/repo",
      id: created.tasks[0]?.id,
    });
    expect(deleted.tasks).toEqual([]);
    store.close();
  });

  test("rejects directories that are not Git repositories", async () => {
    const store = new AppStore(":memory:");
    const service = new TaskService(store, {
      resolveProject: async () => {
        throw new Error("BacklogSmith requires a readable Git repository");
      },
    });
    await expect(service.load({ projectPath: "/directory" })).rejects.toThrow(
      "requires a readable Git repository",
    );
    store.close();
  });
});
