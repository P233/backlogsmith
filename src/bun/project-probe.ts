import { stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

export interface ProjectProbeResult {
  path: string;
  kind: "git" | "directory";
  gitRoot: string | null;
  commonDirectory: string | null;
  mainWorktreeRoot: string | null;
  branch: string | null;
  head: string | null;
  dirty: boolean | null;
}

function firstWorktreeRoot(output: string): string | null {
  for (const field of output.split("\0")) {
    if (field.startsWith("worktree ")) {
      return field.slice("worktree ".length);
    }
  }
  return null;
}

async function runGit(projectPath: string, args: string[]): Promise<string> {
  const child = Bun.spawn({
    cmd: ["git", "-C", projectPath, ...args],
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `git exited with code ${exitCode}`);
  }
  return stdout.trim();
}

export async function probeProject(inputPath: string): Promise<ProjectProbeResult> {
  if (!isAbsolute(inputPath)) {
    throw new Error("Project path must be absolute");
  }
  const projectPath = resolve(inputPath);
  const projectStat = await stat(projectPath);
  if (!projectStat.isDirectory()) {
    throw new Error("Project path is not a directory");
  }

  try {
    const [gitRoot, commonDirectory, worktreeList, branch, head, status] =
      await Promise.all([
        runGit(projectPath, ["rev-parse", "--show-toplevel"]),
        runGit(projectPath, [
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ]),
        runGit(projectPath, ["worktree", "list", "--porcelain", "-z"]),
        runGit(projectPath, ["branch", "--show-current"]),
        runGit(projectPath, ["rev-parse", "HEAD"]),
        runGit(projectPath, ["status", "--porcelain=v1"]),
      ]);
    return {
      path: projectPath,
      kind: "git",
      gitRoot,
      commonDirectory,
      mainWorktreeRoot: firstWorktreeRoot(worktreeList) ?? gitRoot,
      branch: branch || "detached",
      head,
      dirty: status.length > 0,
    };
  } catch {
    return {
      path: projectPath,
      kind: "directory",
      gitRoot: null,
      commonDirectory: null,
      mainWorktreeRoot: null,
      branch: null,
      head: null,
      dirty: null,
    };
  }
}
