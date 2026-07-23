import { describe, expect, test } from "bun:test";
import { ProjectDiscoveryService } from "../../../../../src/bun/modules/projects";

describe("ProjectDiscoveryService", () => {
  test("resolves Codex history to unique repositories instead of linked worktrees", async () => {
    const client = {
      listWorkspaceHistory: async () => [
        { cwd: "/repo-feature/src", originUrl: "git@example.com:repo.git", updatedAt: 30 },
        { cwd: "/repo/src", originUrl: "git@example.com:repo.git", updatedAt: 20 },
        { cwd: "/repo", originUrl: "git@example.com:repo.git", updatedAt: 10 },
        { cwd: "/missing", originUrl: null, updatedAt: 40 },
      ],
    };
    const service = new ProjectDiscoveryService(client, {
      probe: async (path) => {
        if (path === "/missing") {
          throw new Error("missing");
        }
        return {
          path,
          kind: "git",
          gitRoot: path.startsWith("/repo-feature") ? "/repo-feature" : "/repo",
          commonDirectory: "/repo/.git",
          mainWorktreeRoot: "/repo",
          branch: "main",
          head: "abc123",
          dirty: false,
        };
      },
      resolveCodex: async () => ({
        command: "fake-codex",
        source: "path",
        version: "test",
        warning: null,
      }),
    });

    await expect(service.discover()).resolves.toEqual([
      {
        path: "/repo",
        name: "repo",
        originUrl: "git@example.com:repo.git",
        lastUsedAt: "1970-01-01T00:00:30.000Z",
      },
    ]);
  });

  test("bounds concurrent Git probes while preserving all discoveries", async () => {
    const history = Array.from({ length: 20 }, (_, index) => ({
      cwd: `/repo-${index}`,
      originUrl: null,
      updatedAt: index + 1,
    }));
    let active = 0;
    let maximumActive = 0;
    let releaseProbes!: () => void;
    let signalWorkersStarted!: () => void;
    const workersStarted = new Promise<void>((resolve) => {
      signalWorkersStarted = resolve;
    });
    const probeGate = new Promise<void>((resolve) => {
      releaseProbes = resolve;
    });
    const service = new ProjectDiscoveryService({
      listWorkspaceHistory: async () => history,
    }, {
      probe: async (path) => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        if (maximumActive === 8) {
          signalWorkersStarted();
        }
        await probeGate;
        active -= 1;
        return {
          path,
          kind: "git",
          gitRoot: path,
          commonDirectory: `${path}/.git`,
          mainWorktreeRoot: path,
          branch: "main",
          head: "abc123",
          dirty: false,
        };
      },
      resolveCodex: async () => ({
        command: "fake-codex",
        source: "path",
        version: "test",
        warning: null,
      }),
    });

    const discovery = service.discover();
    await workersStarted;
    expect(maximumActive).toBe(8);
    releaseProbes();
    expect(await discovery).toHaveLength(20);
    expect(maximumActive).toBe(8);
  });
});
