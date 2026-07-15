import { describe, expect, test } from "bun:test";
import type { TaskItem, ValidationSnapshot } from "../src/shared/rpc";
import { AppStore } from "../src/bun/app-store";

function validationSnapshot(): ValidationSnapshot {
  const check = { status: "pass" as const, title: "Check", detail: "Passed" };
  return {
    overall: "pass",
    checkedAt: "2026-07-15T12:00:00.000Z",
    runtime: { platform: "test", architecture: "test", bunVersion: "test" },
    database: { ...check, title: "SQLite" },
    project: { ...check, title: "Project" },
    codexCli: { ...check, title: "Codex CLI" },
    appServer: { ...check, title: "App Server" },
  };
}

function task(overrides: Partial<TaskItem> = {}): TaskItem {
  return {
    id: "79d4df1f-8e76-43ce-86dd-0ee1526ee935",
    projectPath: "/repo",
    title: "Keep the raw task",
    details: "Unordered notes",
    status: "inbox",
    createdAt: "2026-07-15T12:00:00.000Z",
    updatedAt: "2026-07-15T12:00:00.000Z",
    ...overrides,
  };
}

describe("AppStore", () => {
  test("migrates, records and restores a validation run", () => {
    const store = new AppStore(":memory:");
    store.healthCheck();
    const expected = validationSnapshot();
    expect(store.recordValidation(expected)).toBe(1);
    expect(store.latestValidation()).toEqual(expected);
    store.close();
  });

  test("owns task persistence and scopes mutations to a repository", () => {
    const store = new AppStore(":memory:");
    const first = task();
    const otherRepository = task({
      id: "14e97740-dfd3-44ad-8a21-4f518af5b9b0",
      projectPath: "/other",
    });
    store.createTask(first);
    store.createTask(otherRepository);

    expect(store.listTasks("/repo")).toEqual([first]);
    expect(
      store.setTaskStatus(
        first.id,
        "/other",
        "done",
        "2026-07-15T13:00:00.000Z",
      ),
    ).toBeFalse();
    expect(
      store.setTaskStatus(first.id, "/repo", "done", "2026-07-15T13:00:00.000Z"),
    ).toBeTrue();
    expect(store.listTasks("/repo")[0]?.status).toBe("done");
    expect(store.deleteTask(first.id, "/repo")).toBeTrue();
    expect(store.listTasks("/repo")).toEqual([]);
    expect(store.listTasks("/other")).toHaveLength(1);
    store.close();
  });
});
