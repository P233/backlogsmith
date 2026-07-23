import { describe, expect, test } from "bun:test";
import type { DiscoveredProject, ProjectRecord } from "../../../../shared/contracts";
import { AppStore } from "../../../infrastructure/database";
import { ProjectCatalogService } from "../project-catalog-service";
import type { RegisteredProject } from "../model";
import { ProjectRegistryService } from "../project-registry-service";

const repositoryId = "94bed121-3498-477e-bfa2-6842da2dd459";
const worktreeId = "ee81d076-8b94-48c1-87a7-ff1b49406799";

function registeredProject(): RegisteredProject {
  const project: ProjectRecord = {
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
  return {
    project,
    selected: {
      repositoryId,
      worktreeId,
      root: "/repo",
      name: "repo",
      branch: "main",
      head: "abc123",
      dirty: false,
    },
  };
}

function createRegistry(store: AppStore): ProjectRegistryService {
  const ids = [repositoryId, worktreeId];
  return new ProjectRegistryService(store, {
    createId: () => ids.shift() ?? "unexpected-id",
    inspect: async () => ({
      name: "repo",
      commonDirectory: "/repo/.git",
      originUrl: null,
      selectedRoot: "/repo",
      worktrees: [{
        root: "/repo",
        gitDirectory: "/repo/.git",
        branch: "main",
        head: "abc123",
        dirty: false,
        state: "available",
        isMain: true,
      }],
    }),
    now: () => new Date("2026-07-23T10:00:00.000Z"),
  });
}

describe("ProjectCatalogService", () => {
  test("persists and restores the selected worktree", async () => {
    const store = new AppStore(":memory:");
    const registry = createRegistry(store);
    const discovery = { discover: async () => [] };
    const catalog = new ProjectCatalogService(store, discovery, registry);

    await catalog.open("/repo");

    expect(store.getSelectedWorktreeId()).toBe(worktreeId);
    const restored = new ProjectCatalogService(store, discovery, registry);
    expect(restored.getSnapshot().selected?.selected.worktreeId).toBe(worktreeId);
    store.close();
  });

  test("clears a persisted selection that is no longer available", async () => {
    const store = new AppStore(":memory:");
    const registry = createRegistry(store);
    const discovery = { discover: async () => [] };
    const catalog = new ProjectCatalogService(store, discovery, registry);
    await catalog.open("/repo");
    store.markWorktreeMissingByRoot(repositoryId, "/repo");

    const restored = new ProjectCatalogService(store, discovery, registry);

    expect(restored.getSnapshot().selected).toBeNull();
    expect(store.getSelectedWorktreeId()).toBeNull();
    store.close();
  });

  test("clears the active selection when refresh removes its worktree", async () => {
    const project: ProjectRecord = {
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
    let selected: RegisteredProject | null = {
      project,
      selected: {
        repositoryId,
        worktreeId,
        root: "/repo",
        name: "repo",
        branch: "main",
        head: "abc123",
        dirty: false,
      },
    };
    let persistedSelection: string | null = worktreeId;
    const catalog = new ProjectCatalogService(
      {
        getSelectedWorktreeId: () => persistedSelection,
        saveSelectedWorktreeId: (value) => {
          persistedSelection = value;
        },
      },
      { discover: async () => [] },
      {
        list: () => selected ? [selected.project] : [],
        read: () => selected,
        register: async () => {
          throw new Error("not used");
        },
        resolve: async () => {
          throw new Error("not used");
        },
        refreshRegistered: async () => {
          selected = null;
          return [];
        },
      },
    );

    await catalog.refresh();

    expect(catalog.getSnapshot().selected).toBeNull();
    expect(persistedSelection).toBeNull();
  });

  test("serializes a project open behind the registered-project refresh", async () => {
    const registered = registeredProject();
    const persistedSelection: { value: string | null } = { value: null };
    let registerCalls = 0;
    let releaseRefresh!: () => void;
    let signalRefreshStarted!: () => void;
    const refreshStarted = new Promise<void>((resolve) => {
      signalRefreshStarted = resolve;
    });
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const catalog = new ProjectCatalogService(
      {
        getSelectedWorktreeId: () => persistedSelection.value,
        saveSelectedWorktreeId: (value) => {
          persistedSelection.value = value;
        },
      },
      { discover: async () => [] },
      {
        list: () => [registered.project],
        read: () => registered,
        register: async () => {
          registerCalls += 1;
          return registered;
        },
        resolve: async () => registered,
        refreshRegistered: async () => {
          signalRefreshStarted();
          await refreshGate;
          return [];
        },
      },
    );

    const refresh = catalog.refresh();
    await refreshStarted;
    const opening = catalog.open("/repo");
    expect(registerCalls).toBe(0);

    releaseRefresh();
    await Promise.all([refresh, opening]);

    expect(registerCalls).toBe(1);
    expect(persistedSelection.value).toBe(worktreeId);
  });

  test("retains selection after a transient resolve failure", async () => {
    const registered = registeredProject();
    let persistedSelection: string | null = worktreeId;
    const catalog = new ProjectCatalogService(
      {
        getSelectedWorktreeId: () => persistedSelection,
        saveSelectedWorktreeId: (value) => {
          persistedSelection = value;
        },
      },
      { discover: async () => [] },
      {
        list: () => [registered.project],
        read: () => registered,
        register: async () => registered,
        resolve: async () => {
          throw new Error("git is temporarily unavailable");
        },
        refreshRegistered: async () => [],
      },
    );

    await expect(catalog.resolveSelected()).rejects.toThrow(
      "git is temporarily unavailable",
    );

    expect(persistedSelection).toBe(worktreeId);
    expect(catalog.getSnapshot().selected?.selected.worktreeId).toBe(worktreeId);
  });

  test("clears selection after resolve proves the worktree unavailable", async () => {
    const registered = registeredProject();
    let readable: RegisteredProject | null = registered;
    let persistedSelection: string | null = worktreeId;
    const catalog = new ProjectCatalogService(
      {
        getSelectedWorktreeId: () => persistedSelection,
        saveSelectedWorktreeId: (value) => {
          persistedSelection = value;
        },
      },
      { discover: async () => [] },
      {
        list: () => readable ? [readable.project] : [],
        read: () => readable,
        register: async () => registered,
        resolve: async () => {
          readable = null;
          throw new Error("worktree no longer exists");
        },
        refreshRegistered: async () => [],
      },
    );

    await expect(catalog.resolveSelected()).rejects.toThrow(
      "worktree no longer exists",
    );

    expect(persistedSelection).toBeNull();
    expect(catalog.getSnapshot().selected).toBeNull();
  });

  test("does not publish a selection when persistence fails", async () => {
    const registered = registeredProject();
    const catalog = new ProjectCatalogService(
      {
        getSelectedWorktreeId: () => null,
        saveSelectedWorktreeId: () => {
          throw new Error("selection persistence failed");
        },
      },
      { discover: async () => [] },
      {
        list: () => [registered.project],
        read: () => registered,
        register: async () => registered,
        resolve: async () => registered,
        refreshRegistered: async () => [],
      },
    );

    await expect(catalog.open("/repo")).rejects.toThrow(
      "selection persistence failed",
    );

    expect(catalog.getSnapshot().selected).toBeNull();
  });

  test("waits for an active refresh before shutdown completes", async () => {
    let releaseRefresh!: () => void;
    let signalRefreshStarted!: () => void;
    const refreshStarted = new Promise<void>((resolve) => {
      signalRefreshStarted = resolve;
    });
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const catalog = new ProjectCatalogService(
      {
        getSelectedWorktreeId: () => null,
        saveSelectedWorktreeId: () => undefined,
      },
      { discover: async () => [] },
      {
        list: () => [],
        read: () => null,
        register: async () => {
          throw new Error("not used");
        },
        resolve: async () => {
          throw new Error("not used");
        },
        refreshRegistered: async () => {
          signalRefreshStarted();
          await refreshGate;
          return [];
        },
      },
    );

    const refresh = catalog.refresh();
    await refreshStarted;
    let shutdownComplete = false;
    const shutdown = catalog.prepareForShutdown().then(() => {
      shutdownComplete = true;
    });
    await Promise.resolve();
    expect(shutdownComplete).toBeFalse();

    releaseRefresh();
    await Promise.all([refresh, shutdown]);

    expect(shutdownComplete).toBeTrue();
    await expect(catalog.refresh()).rejects.toThrow(
      "Project catalog is shutting down",
    );
  });

  test("deduplicates concurrent refreshes and reports partial failures", async () => {
    let discoveryCalls = 0;
    let registryCalls = 0;
    let releaseDiscovery!: () => void;
    const discoveryGate = new Promise<void>((resolve) => {
      releaseDiscovery = resolve;
    });
    const project: ProjectRecord = {
      repository: {
        id: repositoryId,
        name: "repo",
        commonDirectory: "/repo/.git",
        originUrl: null,
        createdAt: "2026-07-23T10:00:00.000Z",
        updatedAt: "2026-07-23T10:00:00.000Z",
      },
      worktrees: [],
    };
    const selected: RegisteredProject | null = null;
    const registry = {
      list: (): ProjectRecord[] => [project],
      read: (): RegisteredProject | null => selected,
      register: async (): Promise<RegisteredProject> => {
        throw new Error("not used");
      },
      resolve: async (): Promise<RegisteredProject> => {
        throw new Error("not used");
      },
      refreshRegistered: async () => {
        registryCalls += 1;
        return [{
          repositoryId,
          repositoryName: "repo",
          message: "temporarily unavailable",
        }];
      },
    };
    const discovery = {
      discover: async (): Promise<DiscoveredProject[]> => {
        discoveryCalls += 1;
        await discoveryGate;
        return [{
          path: "/suggested",
          name: "suggested",
          originUrl: null,
          lastUsedAt: "2026-07-23T10:00:00.000Z",
        }];
      },
    };
    let persistedSelection: string | null = null;
    const store = {
      getSelectedWorktreeId: () => persistedSelection,
      saveSelectedWorktreeId: (value: string | null) => {
        persistedSelection = value;
      },
    };
    const catalog = new ProjectCatalogService(store, discovery, registry, {
      now: () => new Date("2026-07-23T11:00:00.000Z"),
    });

    const first = catalog.refresh();
    const second = catalog.refresh();
    releaseDiscovery();
    await Promise.all([first, second]);

    expect(discoveryCalls).toBe(1);
    expect(registryCalls).toBe(1);
    expect(catalog.getSnapshot()).toMatchObject({
      catalog: {
        status: "partial",
        lastRefreshedAt: "2026-07-23T11:00:00.000Z",
        issues: [{ source: "registered" }],
      },
      discoveredProjects: [{ path: "/suggested" }],
    });
  });
});
