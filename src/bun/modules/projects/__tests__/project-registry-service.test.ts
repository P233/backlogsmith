import { describe, expect, test } from "bun:test";
import { AppStore } from "../../../../../src/bun/infrastructure/database";
import { ProjectRegistryService } from "../../../../../src/bun/modules/projects";
import type { InspectedRepository } from "../../../../../src/shared/contracts";

const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const mainWorktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";
const linkedWorktreeId = "71715187-2435-4185-ad57-9487ad0bfbc0";

function inspection(includeLinked = true): InspectedRepository {
  return {
    name: "repo",
    commonDirectory: "/repo/.git",
    originUrl: "git@example.com:repo.git",
    selectedRoot: includeLinked ? "/repo-feature" : "/repo",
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
      ...(includeLinked
        ? [{
            root: "/repo-feature",
            gitDirectory: "/repo/.git/worktrees/repo-feature",
            branch: "feature",
            head: "def456",
            dirty: true,
            state: "available" as const,
            isMain: false,
          }]
        : []),
    ],
  };
}

describe("ProjectRegistryService", () => {
  test("keeps repository and worktree IDs stable while refreshing Git state", async () => {
    const store = new AppStore(":memory:");
    const ids = [repositoryId, mainWorktreeId, linkedWorktreeId];
    let current = inspection();
    const service = new ProjectRegistryService(store, {
      createId: () => ids.shift() ?? "unexpected-id",
      inspect: async () => current,
      now: () => new Date("2026-07-15T12:00:00.000Z"),
    });

    const registered = await service.register("/repo-feature");
    expect(registered.selected).toMatchObject({
      repositoryId,
      worktreeId: linkedWorktreeId,
      root: "/repo-feature",
      branch: "feature",
      dirty: true,
    });

    current = inspection(false);
    const refreshed = await service.resolve(mainWorktreeId);
    expect(refreshed.project.repository.id).toBe(repositoryId);
    expect(refreshed.project.worktrees).toContainEqual(
      expect.objectContaining({ id: linkedWorktreeId, state: "missing" }),
    );
    expect(ids).toEqual([]);
    store.close();
  });

  test("assigns a new ID when a worktree path is recreated with a new Git identity", async () => {
    const store = new AppStore(":memory:");
    const recreatedWorktreeId = "a4ad45e0-cbb9-434b-a172-a6449a1e37b8";
    const ids = [repositoryId, mainWorktreeId, linkedWorktreeId, recreatedWorktreeId];
    let current = inspection();
    const service = new ProjectRegistryService(store, {
      createId: () => ids.shift() ?? "unexpected-id",
      inspect: async () => current,
      now: () => new Date("2026-07-15T12:00:00.000Z"),
    });
    await service.register("/repo-feature");
    current = {
      ...inspection(),
      worktrees: inspection().worktrees.map((worktree) =>
        worktree.root === "/repo-feature"
          ? {
              ...worktree,
              gitDirectory: "/repo/.git/worktrees/repo-feature-recreated",
              branch: "feature-recreated",
            }
          : worktree
      ),
    };

    const recreated = await service.register("/repo-feature");
    expect(recreated.selected.worktreeId).toBe(recreatedWorktreeId);
    expect(recreated.project.worktrees).toContainEqual(
      expect.objectContaining({ id: linkedWorktreeId, state: "missing" }),
    );
    store.close();
  });

  test("serializes external registration behind a registered-project refresh", async () => {
    const store = new AppStore(":memory:");
    const ids = [repositoryId, mainWorktreeId, linkedWorktreeId];
    let inspectionCalls = 0;
    let releaseRefresh!: () => void;
    let signalRefreshStarted!: () => void;
    const refreshStarted = new Promise<void>((resolve) => {
      signalRefreshStarted = resolve;
    });
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const service = new ProjectRegistryService(store, {
      createId: () => ids.shift() ?? "unexpected-id",
      inspect: async () => {
        inspectionCalls += 1;
        if (inspectionCalls === 2) {
          signalRefreshStarted();
          await refreshGate;
        }
        return inspection();
      },
      now: () => new Date("2026-07-15T12:00:00.000Z"),
    });
    await service.register("/repo-feature");

    const refresh = service.refreshRegistered();
    await refreshStarted;
    const registration = service.register("/repo-feature");
    expect(inspectionCalls).toBe(2);

    releaseRefresh();
    await Promise.all([refresh, registration]);

    expect(inspectionCalls).toBe(3);
    store.close();
  });
});
