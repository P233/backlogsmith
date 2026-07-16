import { describe, expect, test } from "bun:test";
import { ProjectDiscoveryService } from "../src/bun/project-discovery-service";

describe("ProjectDiscoveryService", () => {
  test("resolves Codex history to unique readable Git roots", async () => {
    const client = {
      listWorkspaceHistory: async () => [
        { cwd: "/repo/src", originUrl: "git@example.com:repo.git", updatedAt: 20 },
        { cwd: "/repo", originUrl: "git@example.com:repo.git", updatedAt: 10 },
        { cwd: "/missing", originUrl: null, updatedAt: 30 },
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
          gitRoot: "/repo",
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
        lastUsedAt: "1970-01-01T00:00:20.000Z",
      },
    ]);
  });
});
