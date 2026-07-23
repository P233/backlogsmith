export interface WorktreeContext {
  repositoryId: string;
  worktreeId: string;
  root: string;
  name: string;
  branch: string;
  head: string;
  dirty: boolean;
}

export interface DiscoveredProject {
  path: string;
  name: string;
  originUrl: string | null;
  lastUsedAt: string;
}

export type ProjectCatalogStatus =
  | "idle"
  | "refreshing"
  | "ready"
  | "partial"
  | "error";

export interface ProjectCatalogIssue {
  source: "discovery" | "registered";
  message: string;
}

export interface ProjectCatalogState {
  status: ProjectCatalogStatus;
  issues: ProjectCatalogIssue[];
  lastRefreshedAt: string | null;
}

export interface RepositoryRecord {
  id: string;
  name: string;
  commonDirectory: string;
  originUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WorktreeState = "available" | "locked" | "prunable" | "missing";

export interface WorktreeRecord {
  id: string;
  repositoryId: string;
  root: string;
  gitDirectory: string;
  branch: string;
  head: string;
  dirty: boolean;
  state: WorktreeState;
  isMain: boolean;
  lastSeenAt: string;
}

export interface ProjectRecord {
  repository: RepositoryRecord;
  worktrees: WorktreeRecord[];
}
