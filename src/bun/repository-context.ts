import { lstat, open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { WorktreeContext } from "../shared/rpc";

const CONTEXT_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "BACKLOGSMITH.md",
  ".backlogsmith/context.md",
  "ARCHITECTURE.md",
  "docs/architecture.md",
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
const MAX_TRACKED_PATHS = 800;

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
  trackedPaths: string[];
  workingTreeChanges: string[];
  recentCommits: string[];
  files: RepositoryContextFile[];
  warnings: string[];
}

export interface CompactRepositoryContext {
  project: RepositoryContextSnapshot["project"];
  topLevelEntries: string[];
  workingTreeChanges: string[];
  recentCommits: string[];
  contextFiles: string[];
  warnings: string[];
}

interface RepositoryContextDependencies {
  readFile?: (path: string) => Promise<string | null>;
  runGit?: (projectPath: string, args: string[]) => Promise<string>;
}

interface CapturedContextFile {
  content: string;
  truncated: boolean;
}

function captureContextFile(
  content: string,
  maximumCharacters: number,
): CapturedContextFile {
  const captured = content.slice(0, maximumCharacters);
  return {
    content: captured,
    truncated: content.length > captured.length,
  };
}

async function defaultReadFile(
  path: string,
  maximumCharacters: number,
): Promise<CapturedContextFile | null> {
  try {
    const stats = await lstat(path);
    if (!stats.isFile() || stats.isSymbolicLink()) {
      return null;
    }
    const maximumBytes = maximumCharacters * 4 + 1;
    const buffer = Buffer.allocUnsafe(maximumBytes);
    const handle = await open(path, "r");
    try {
      const { bytesRead } = await handle.read(buffer, 0, maximumBytes, 0);
      const content = new TextDecoder().decode(buffer.subarray(0, bytesRead), {
        stream: stats.size > bytesRead,
      });
      const captured = captureContextFile(content, maximumCharacters);
      return {
        content: captured.content,
        truncated: stats.size > bytesRead || captured.truncated,
      };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function readContextFile(
  path: string,
  maximumCharacters: number,
  readOverride?: RepositoryContextDependencies["readFile"],
): Promise<CapturedContextFile | null> {
  if (!readOverride) {
    return await defaultReadFile(path, maximumCharacters);
  }
  const content = await readOverride(path);
  return content === null
    ? null
    : captureContextFile(content, maximumCharacters);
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

async function defaultRunGitLines(
  projectPath: string,
  args: string[],
  maximum: number,
): Promise<string[]> {
  const child = Bun.spawn({
    cmd: ["git", "-C", projectPath, ...args],
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderrPromise = new Response(child.stderr).text();
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  const result: string[] = [];
  let buffer = "";
  let capped = false;

  while (result.length < maximum) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const entries = buffer.split("\n");
    buffer = done ? "" : (entries.pop() ?? "");
    for (const entry of entries) {
      const normalized = entry.trim();
      if (normalized) {
        result.push(normalized);
      }
      if (result.length === maximum) {
        capped = true;
        break;
      }
    }
    if (done) {
      const normalized = buffer.trim();
      if (normalized && result.length < maximum) {
        result.push(normalized);
      }
      break;
    }
  }

  if (capped) {
    child.kill();
    await reader.cancel().catch(() => undefined);
  }
  const [exitCode, stderr] = await Promise.all([child.exited, stderrPromise]);
  if (exitCode !== 0 && !capped) {
    throw new Error(stderr.trim() || `git exited with code ${exitCode}`);
  }
  return result;
}

function lines(value: string, maximum: number): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, maximum);
}

function gitIdentity(
  value: string,
  project: WorktreeContext,
): { branch: string; head: string } {
  const [head, branch] = lines(value, 2);
  return {
    branch: branch || project.branch,
    head: head || project.head,
  };
}

export async function collectRepositoryContext(
  project: WorktreeContext,
  dependencies: RepositoryContextDependencies = {},
): Promise<RepositoryContextSnapshot> {
  const runGit = dependencies.runGit ?? defaultRunGit;
  const [trackedPaths, status, log, identityOutput] = await Promise.all([
    dependencies.runGit
      ? runGit(project.root, ["ls-tree", "-r", "--name-only", "HEAD"])
          .then((output) => lines(output, MAX_TRACKED_PATHS))
      : defaultRunGitLines(
          project.root,
          ["ls-tree", "-r", "--name-only", "HEAD"],
          MAX_TRACKED_PATHS,
        ),
    runGit(project.root, ["status", "--short"]),
    runGit(project.root, ["log", "-5", "--pretty=format:%h%x09%s"]),
    runGit(project.root, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]),
  ]);
  const identity = gitIdentity(identityOutput, project);

  const files: RepositoryContextFile[] = [];
  const warnings: string[] = [];
  if (trackedPaths.length === MAX_TRACKED_PATHS) {
    warnings.push(`Tracked path inventory was capped at ${MAX_TRACKED_PATHS} entries`);
  }
  let remainingCharacters = MAX_TOTAL_FILE_CHARACTERS;
  for (const relativePath of CONTEXT_FILES) {
    if (remainingCharacters <= 0) {
      break;
    }
    try {
      const limit = Math.min(MAX_FILE_CHARACTERS, remainingCharacters);
      const captured = await readContextFile(
        join(project.root, relativePath),
        limit,
        dependencies.readFile,
      );
      if (captured === null) {
        continue;
      }
      files.push({
        path: relativePath,
        content: captured.content,
        truncated: captured.truncated,
      });
      remainingCharacters -= captured.content.length;
    } catch {
      warnings.push(`Could not read ${relativePath}`);
    }
  }

  const topLevelEntries = [...new Set(
    trackedPaths
      .map((path) => path.split("/", 1)[0])
      .filter((entry): entry is string => Boolean(entry)),
  )].slice(0, 200);

  return {
    project: {
      name: project.name,
      branch: identity.branch,
      head: identity.head,
      dirty: status.length > 0,
    },
    topLevelEntries,
    trackedPaths,
    workingTreeChanges: lines(status, 100),
    recentCommits: lines(log, 5),
    files,
    warnings,
  };
}

function repositoryFingerprintPayload(
  context: Pick<
    RepositoryContextSnapshot,
    "project" | "workingTreeChanges" | "files"
  >,
): unknown {
  return {
    name: context.project.name,
    branch: context.project.branch,
    head: context.project.head,
    dirty: context.project.dirty,
    workingTreeChanges: context.workingTreeChanges,
    files: context.files,
  };
}

export function fingerprintRepositoryContext(
  context: RepositoryContextSnapshot,
): string {
  return createHash("sha256")
    .update(JSON.stringify(repositoryFingerprintPayload(context)))
    .digest("hex");
}

export async function collectRepositoryContextFingerprint(
  project: WorktreeContext,
): Promise<string> {
  const [status, identityOutput] = await Promise.all([
    defaultRunGit(project.root, ["status", "--short"]),
    defaultRunGit(project.root, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]),
  ]);
  const identity = gitIdentity(identityOutput, project);
  const files: RepositoryContextFile[] = [];
  let remainingCharacters = MAX_TOTAL_FILE_CHARACTERS;
  for (const relativePath of CONTEXT_FILES) {
    if (remainingCharacters <= 0) {
      break;
    }
    const limit = Math.min(MAX_FILE_CHARACTERS, remainingCharacters);
    const captured = await defaultReadFile(join(project.root, relativePath), limit);
    if (captured === null) {
      continue;
    }
    files.push({
      path: relativePath,
      content: captured.content,
      truncated: captured.truncated,
    });
    remainingCharacters -= captured.content.length;
  }
  return createHash("sha256").update(JSON.stringify(repositoryFingerprintPayload({
    project: {
      name: project.name,
      branch: identity.branch,
      head: identity.head,
      dirty: status.length > 0,
    },
    workingTreeChanges: lines(status, 100),
    files,
  }))).digest("hex");
}

export function compactRepositoryContext(
  context: RepositoryContextSnapshot,
): CompactRepositoryContext {
  return {
    project: context.project,
    topLevelEntries: context.topLevelEntries,
    workingTreeChanges: context.workingTreeChanges,
    recentCommits: context.recentCommits,
    contextFiles: context.files.map((file) => file.path),
    warnings: context.warnings,
  };
}
