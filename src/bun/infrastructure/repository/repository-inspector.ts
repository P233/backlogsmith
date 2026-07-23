import { lstat } from "node:fs/promises";
import { basename } from "node:path";
import type {
  InspectedRepository,
  InspectedWorktree,
  WorktreeState,
} from "../../../shared/contracts";

interface ParsedWorktree {
  root: string;
  head: string;
  branch: string;
  locked: boolean;
  prunable: boolean;
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const child = Bun.spawn({
    cmd: ["git", "-C", cwd, ...args],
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
  return stdout;
}

function parseWorktrees(output: string): ParsedWorktree[] {
  const records: ParsedWorktree[] = [];
  let current: ParsedWorktree | null = null;
  for (const field of output.split("\0")) {
    if (field === "") {
      if (current) {
        records.push(current);
        current = null;
      }
      continue;
    }
    const separator = field.indexOf(" ");
    const key = separator === -1 ? field : field.slice(0, separator);
    const value = separator === -1 ? "" : field.slice(separator + 1);
    if (key === "worktree") {
      if (current) {
        records.push(current);
      }
      current = {
        root: value,
        head: "",
        branch: "detached",
        locked: false,
        prunable: false,
      };
    } else if (current && key === "HEAD") {
      current.head = value;
    } else if (current && key === "branch") {
      current.branch = value.replace(/^refs\/heads\//, "");
    } else if (current && key === "locked") {
      current.locked = true;
    } else if (current && key === "prunable") {
      current.prunable = true;
    }
  }
  if (current) {
    records.push(current);
  }
  return records;
}

async function optionalGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    return (await runGit(cwd, args)).trim() || null;
  } catch {
    return null;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function inspectWorktree(
  worktree: ParsedWorktree,
  commonDirectory: string,
): Promise<InspectedWorktree> {
  const state: WorktreeState = worktree.prunable
    ? "prunable"
    : worktree.locked
      ? "locked"
      : "available";
  if (state !== "available") {
    return {
      root: worktree.root,
      gitDirectory: "",
      branch: worktree.branch,
      head: worktree.head,
      dirty: false,
      state,
      isMain: false,
    };
  }
  try {
    const [gitDirectory, status] = await Promise.all([
      runGit(worktree.root, ["rev-parse", "--absolute-git-dir"]),
      runGit(worktree.root, ["status", "--porcelain=v1"]),
    ]);
    const normalizedGitDirectory = gitDirectory.trim();
    return {
      root: worktree.root,
      gitDirectory: normalizedGitDirectory,
      branch: worktree.branch,
      head: worktree.head,
      dirty: status.trim().length > 0,
      state,
      isMain: normalizedGitDirectory === commonDirectory,
    };
  } catch (error) {
    if (await pathExists(worktree.root)) {
      throw error;
    }
    return {
      root: worktree.root,
      gitDirectory: "",
      branch: worktree.branch,
      head: worktree.head,
      dirty: false,
      state: "missing",
      isMain: false,
    };
  }
}

export async function inspectRepository(inputPath: string): Promise<InspectedRepository> {
  const [selectedRoot, commonDirectory, worktreeOutput] = await Promise.all([
    runGit(inputPath, ["rev-parse", "--show-toplevel"]),
    runGit(inputPath, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    runGit(inputPath, ["worktree", "list", "--porcelain", "-z"]),
  ]);
  const root = selectedRoot.trim();
  const common = commonDirectory.trim();
  const [originUrl, worktrees] = await Promise.all([
    optionalGit(root, ["remote", "get-url", "origin"]),
    Promise.all(parseWorktrees(worktreeOutput).map((item) => inspectWorktree(item, common))),
  ]);
  if (worktrees.length === 0) {
    throw new Error("Git did not report any worktrees for this repository");
  }
  const mainWorktree = worktrees.find((worktree) => worktree.isMain);
  return {
    name: basename(mainWorktree?.root ?? root),
    commonDirectory: common,
    originUrl,
    selectedRoot: root,
    worktrees,
  };
}
