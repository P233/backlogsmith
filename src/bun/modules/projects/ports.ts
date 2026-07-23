import type {
  DiscoveredProject,
  InspectedRepository,
  ProjectProbeResult,
  ProjectRecord,
  WorktreeRecord,
} from "../../../shared/contracts";
import type { ProjectRefreshFailure, RegisteredProject } from "./model";

export interface CodexCommandResolution {
  command: string;
}

export interface WorkspaceHistoryItem {
  cwd: string;
  originUrl: string | null;
  updatedAt: number;
}

export interface WorkspaceHistorySource {
  listWorkspaceHistory(command: string): Promise<WorkspaceHistoryItem[]>;
}

export interface ProjectDiscoveryAdapters {
  probe(path: string): Promise<ProjectProbeResult>;
  resolveCodex(): Promise<CodexCommandResolution>;
}

export interface ProjectRegistryAdapters {
  inspect(path: string): Promise<InspectedRepository>;
}

export interface ProjectDiscovery {
  discover(): Promise<DiscoveredProject[]>;
}

export interface ProjectCatalogRegistry {
  list(): ProjectRecord[];
  read(worktreeId: string): RegisteredProject | null;
  refreshRegistered(): Promise<ProjectRefreshFailure[]>;
  register(path: string): Promise<RegisteredProject>;
  resolve(worktreeId: string): Promise<RegisteredProject>;
}

export interface ProjectSelectionStore {
  getSelectedWorktreeId(): string | null;
  saveSelectedWorktreeId(worktreeId: string | null): void;
}

export interface ProjectRegistryStore {
  deleteWorktreeByRoot(repositoryId: string, root: string): boolean;
  findRepositoryByCommonDirectory(commonDirectory: string): ProjectRecord | null;
  getProject(repositoryId: string): ProjectRecord | null;
  getWorktree(worktreeId: string): WorktreeRecord | null;
  listProjects(): ProjectRecord[];
  markWorktreeMissingByRoot(repositoryId: string, root: string): boolean;
  saveProject(project: ProjectRecord): void;
}
