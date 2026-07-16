import type { RPCSchema } from "electrobun";

export type CheckStatus = "idle" | "running" | "pass" | "warn" | "fail";

export interface ValidationCheck {
  status: CheckStatus;
  title: string;
  detail: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ValidationSnapshot {
  overall: CheckStatus;
  checkedAt: string | null;
  runtime: {
    platform: string;
    architecture: string;
    bunVersion: string;
  };
  database: ValidationCheck;
  project: ValidationCheck;
  codexCli: ValidationCheck;
  appServer: ValidationCheck;
}

export type TaskStatus = "inbox" | "done";

export interface TaskItem {
  id: string;
  repositoryId: string;
  title: string;
  details: string;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
}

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

export interface PlanSourceTask {
  id: string;
  title: string;
  details: string;
}

export interface PlanItem {
  title: string;
  description: string;
  prompt: string;
  acceptanceCriteria: string[];
  sourceTaskIds: string[];
}

export interface PlanRecord {
  id: string;
  repositoryId: string;
  worktreeId: string;
  worktreePath: string;
  repositoryHead: string;
  repositoryDirty: boolean;
  title: string;
  summary: string;
  sourceTasks: PlanSourceTask[];
  contextFiles: string[];
  items: PlanItem[];
  risks: string[];
  model: string;
  createdAt: string;
}

export type DispatchStatus =
  | "starting"
  | "running"
  | "cancelling"
  | "cancelled"
  | "completed"
  | "failed"
  | "interrupted";

export interface DispatchItem {
  planItemIndex: number;
  title: string;
  prompt: string;
  acceptanceCriteria: string[];
}

export interface DispatchTransition {
  status: DispatchStatus;
  at: string;
  initiator: "user" | "codex" | "backlogsmith" | "recovery";
  detail: string | null;
}

export interface DispatchRecord {
  id: string;
  repositoryId: string;
  worktreeId: string;
  worktreePath: string;
  planId: string;
  planTitle: string;
  repositoryHead: string;
  items: DispatchItem[];
  threadId: string | null;
  turnId: string | null;
  model: string | null;
  status: DispatchStatus;
  finalResponse: string | null;
  error: string | null;
  transitions: DispatchTransition[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceSnapshot {
  repository: RepositoryRecord;
  worktrees: WorktreeRecord[];
  project: WorktreeContext;
  tasks: TaskItem[];
  plans: PlanRecord[];
  dispatches: DispatchRecord[];
}

export interface ApplicationSnapshot {
  discoveredProjects: DiscoveredProject[];
  projects: ProjectRecord[];
  selectedRepositoryId: string | null;
  selectedWorktreeId: string | null;
  workspace: WorkspaceSnapshot | null;
  activeDispatch: DispatchRecord | null;
}

export type BacklogSmithRPC = {
  bun: RPCSchema<{
    requests: {
      getValidationStatus: {
        params: Record<string, never>;
        response: ValidationSnapshot;
      };
      runValidation: {
        params: { projectPath?: string };
        response: ValidationSnapshot;
      };
      stopAppServer: {
        params: Record<string, never>;
        response: ValidationSnapshot;
      };
      getApplicationState: {
        params: Record<string, never>;
        response: ApplicationSnapshot;
      };
      refreshProjects: {
        params: Record<string, never>;
        response: ApplicationSnapshot;
      };
      chooseProjectDirectory: {
        params: Record<string, never>;
        response: { path: string | null };
      };
      openProject: {
        params: { path: string };
        response: ApplicationSnapshot;
      };
      selectWorktree: {
        params: { worktreeId: string };
        response: ApplicationSnapshot;
      };
      createTask: {
        params: { title: string; details?: string };
        response: ApplicationSnapshot;
      };
      setTaskStatus: {
        params: { id: string; status: TaskStatus };
        response: ApplicationSnapshot;
      };
      deleteTask: {
        params: { id: string };
        response: ApplicationSnapshot;
      };
      createPlan: {
        params: { taskIds: string[] };
        response: ApplicationSnapshot;
      };
      startDispatch: {
        params: { planId: string; itemIndexes: number[] };
        response: ApplicationSnapshot;
      };
      cancelDispatch: {
        params: { dispatchId: string };
        response: ApplicationSnapshot;
      };
      openCodexTask: {
        params: { dispatchId: string };
        response: { opened: boolean };
      };
    };
    messages: Record<string, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: {
      validationUpdated: ValidationSnapshot;
      applicationUpdated: ApplicationSnapshot;
    };
  }>;
};
