import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectRepositoryContext } from "../../../../../src/bun/infrastructure/repository";
import type { WorktreeContext } from "../../../../../src/shared/contracts";

const project: WorktreeContext = {
  repositoryId: "94bed121-3498-477e-bfa2-6842da2dd459",
  worktreeId: "ee81d076-8b94-48c1-87a7-ff1b49406799",
  root: "/repo",
  name: "repo",
  branch: "main",
  head: "abc123",
  dirty: true,
};

describe("collectRepositoryContext", () => {
  test("captures bounded metadata and allowlisted project files only", async () => {
    const requestedFiles: string[] = [];
    const result = await collectRepositoryContext(project, {
      runGit: async (_path, args) => {
        if (args[0] === "ls-tree") return "src\npackage.json\nREADME.md";
        if (args[0] === "status") return " M src/main.ts\n?? notes.txt";
        if (args[0] === "rev-parse") return "def789\nfeature/current";
        return "abc123\tCurrent work\ndef456\tPrevious work";
      },
      readFile: async (path) => {
        requestedFiles.push(path);
        return path.endsWith("package.json") ? '{"name":"repo"}' : null;
      },
    });

    expect(result.project).toEqual({
      name: "repo",
      branch: "feature/current",
      head: "def789",
      dirty: true,
    });
    expect(result.topLevelEntries).toEqual(["src", "package.json", "README.md"]);
    expect(result.trackedPaths).toEqual(["src", "package.json", "README.md"]);
    expect(result.workingTreeChanges).toEqual(["M src/main.ts", "?? notes.txt"]);
    expect(result.files).toEqual([
      { path: "package.json", content: '{"name":"repo"}', truncated: false },
    ]);
    expect(requestedFiles.every((path) => !path.endsWith("src/main.ts"))).toBeTrue();
  });

  test("does not follow allowlisted files that are symbolic links", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-context-"));
    const repository = join(directory, "repository");
    const secret = join(directory, "secret.txt");
    await mkdir(repository);
    await writeFile(secret, "must not leave the local machine", "utf8");
    await symlink(secret, join(repository, "AGENTS.md"));
    await writeFile(join(repository, "package.json"), '{"name":"safe"}', "utf8");

    try {
      const result = await collectRepositoryContext(
        { ...project, root: repository },
        { runGit: async () => "" },
      );
      expect(result.files).toEqual([
        { path: "package.json", content: '{"name":"safe"}', truncated: false },
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("captures only the bounded prefix of a large context file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-context-limit-"));
    try {
      await writeFile(join(directory, "README.md"), "x".repeat(100_000), "utf8");
      const result = await collectRepositoryContext(
        { ...project, root: directory },
        { runGit: async () => "" },
      );

      expect(result.files).toEqual([{
        path: "README.md",
        content: "x".repeat(16_000),
        truncated: true,
      }]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("caps the recursive tracked-path inventory", async () => {
    const result = await collectRepositoryContext(project, {
      runGit: async (_path, args) => args[0] === "ls-tree"
        ? Array.from({ length: 900 }, (_, index) => `src/file-${index}.ts`).join("\n")
        : "",
      readFile: async () => null,
    });

    expect(result.trackedPaths).toHaveLength(800);
    expect(result.topLevelEntries).toEqual(["src"]);
  });
});
