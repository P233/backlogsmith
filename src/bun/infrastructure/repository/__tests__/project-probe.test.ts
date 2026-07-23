import { describe, expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProject } from "../../../../../src/bun/infrastructure/repository";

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

describe("probeProject", () => {
  test("rejects relative paths at the process boundary", async () => {
    await expect(probeProject("relative/project")).rejects.toThrow(
      "Project path must be absolute",
    );
  });

  test("reports a readable non-Git directory without scanning files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-project-"));
    try {
      await writeFile(join(directory, "ignored-source.ts"), "export const secret = 1;\n");
      const result = await probeProject(directory);
      expect(result).toEqual({
        path: directory,
        kind: "directory",
        gitRoot: null,
        commonDirectory: null,
        mainWorktreeRoot: null,
        branch: null,
        head: null,
        dirty: null,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("rejects a file path", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-project-"));
    const file = join(directory, "file.txt");
    try {
      await writeFile(file, "not a directory");
      await expect(probeProject(file)).rejects.toThrow("Project path is not a directory");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("identifies the main worktree and common directory from a linked worktree", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-project-probe-"));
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

      const result = await probeProject(linked);
      expect(result.kind).toBe("git");
      expect(await realpath(result.gitRoot!)).toBe(await realpath(linked));
      expect(await realpath(result.mainWorktreeRoot!)).toBe(await realpath(repository));
      expect(await realpath(result.commonDirectory!)).toBe(
        await realpath(join(repository, ".git")),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
