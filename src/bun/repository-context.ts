import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { WorktreeContext } from "../shared/rpc";

const CONTEXT_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "package.json",
  "pnpm-workspace.yaml",
  "tsconfig.json",
  "vite.config.ts",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "composer.json",
  "build.gradle",
  "settings.gradle",
] as const;

const MAX_FILE_CHARACTERS = 16_000;
const MAX_TOTAL_FILE_CHARACTERS = 64_000;

export interface RepositoryContextFile {
  path: string;
  content: string;
  truncated: boolean;
}

export interface RepositoryContextSnapshot {
  project: {
    name: string;
    branch: string;
    head: string;
    dirty: boolean;
  };
  topLevelEntries: string[];
  workingTreeChanges: string[];
  recentCommits: string[];
  files: RepositoryContextFile[];
  warnings: string[];
}

interface RepositoryContextDependencies {
  readFile?: (path: string) => Promise<string | null>;
  runGit?: (projectPath: string, args: string[]) => Promise<string>;
}

async function defaultReadFile(path: string): Promise<string | null> {
  try {
    const stats = await lstat(path);
    if (!stats.isFile() || stats.isSymbolicLink()) {
      return null;
    }
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function defaultRunGit(projectPath: string, args: string[]): Promise<string> {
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

function lines(value: string, maximum: number): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, maximum);
}

export async function collectRepositoryContext(
  project: WorktreeContext,
  dependencies: RepositoryContextDependencies = {},
): Promise<RepositoryContextSnapshot> {
  const readFile = dependencies.readFile ?? defaultReadFile;
  const runGit = dependencies.runGit ?? defaultRunGit;
  const [tree, status, log] = await Promise.all([
    runGit(project.root, ["ls-tree", "--name-only", "HEAD"]),
    runGit(project.root, ["status", "--short"]),
    runGit(project.root, ["log", "-5", "--pretty=format:%h%x09%s"]),
  ]);

  const files: RepositoryContextFile[] = [];
  const warnings: string[] = [];
  let remainingCharacters = MAX_TOTAL_FILE_CHARACTERS;
  for (const relativePath of CONTEXT_FILES) {
    if (remainingCharacters <= 0) {
      break;
    }
    try {
      const content = await readFile(join(project.root, relativePath));
      if (content === null) {
        continue;
      }
      const limit = Math.min(MAX_FILE_CHARACTERS, remainingCharacters);
      const captured = content.slice(0, limit);
      files.push({
        path: relativePath,
        content: captured,
        truncated: content.length > captured.length,
      });
      remainingCharacters -= captured.length;
    } catch {
      warnings.push(`Could not read ${relativePath}`);
    }
  }

  return {
    project: {
      name: project.name,
      branch: project.branch,
      head: project.head,
      dirty: project.dirty,
    },
    topLevelEntries: lines(tree, 200),
    workingTreeChanges: lines(status, 100),
    recentCommits: lines(log, 5),
    files,
    warnings,
  };
}
