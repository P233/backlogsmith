import { describe, expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectRepository } from "../../../../../src/bun/infrastructure/repository";

async function git(cwd: string, args: string[]): Promise<void> {
  const child = Bun.spawn({
    cmd: ["git", "-C", cwd, ...args],
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });
  const exitCode = await child.exited;
  if (exitCode !== 0) {
    throw new Error(await new Response(child.stderr).text());
  }
}

describe("inspectRepository", () => {
  test("identifies one repository with a main and linked worktree", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-repository-"));
    const repository = join(directory, "project");
    const linked = join(directory, "project-feature");
    try {
      await git(directory, ["init", "--initial-branch=main", repository]);
      await writeFile(join(repository, "README.md"), "Project\n");
      await git(repository, ["add", "README.md"]);
      await git(repository, [
        "-c",
        "user.name=BacklogSmith Test",
        "-c",
        "user.email=test@backlogsmith.local",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-m",
        "Initial commit",
      ]);
      await git(repository, ["worktree", "add", "-b", "feature", linked]);
      await writeFile(join(linked, "README.md"), "Feature\n");

      const result = await inspectRepository(linked);
      const canonicalRepository = await realpath(repository);
      const canonicalLinked = await realpath(linked);
      expect(result.name).toBe("project");
      expect(result.selectedRoot).toBe(canonicalLinked);
      expect(result.worktrees).toHaveLength(2);
      expect(result.worktrees.find((worktree) => worktree.root === canonicalRepository)).toMatchObject({
        branch: "main",
        dirty: false,
        isMain: true,
        state: "available",
      });
      expect(result.worktrees.find((worktree) => worktree.root === canonicalLinked)).toMatchObject({
        branch: "feature",
        dirty: true,
        isMain: false,
        state: "available",
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("reports a Git failure when an existing worktree cannot be inspected", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-repository-"));
    const repository = join(directory, "project");
    const linked = join(directory, "project-feature");
    try {
      await git(directory, ["init", "--initial-branch=main", repository]);
      await writeFile(join(repository, "README.md"), "Project\n");
      await git(repository, ["add", "README.md"]);
      await git(repository, [
        "-c",
        "user.name=BacklogSmith Test",
        "-c",
        "user.email=test@backlogsmith.local",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-m",
        "Initial commit",
      ]);
      await git(repository, ["worktree", "add", "-b", "feature", linked]);
      await writeFile(join(linked, ".git"), "invalid gitfile\n");

      await expect(inspectRepository(repository)).rejects.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
