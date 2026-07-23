import type { WorktreeState } from "../projects";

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

export interface InspectedWorktree {
  root: string;
  gitDirectory: string;
  branch: string;
  head: string;
  dirty: boolean;
  state: WorktreeState;
  isMain: boolean;
}

export interface InspectedRepository {
  name: string;
  commonDirectory: string;
  originUrl: string | null;
  selectedRoot: string;
  worktrees: InspectedWorktree[];
}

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
