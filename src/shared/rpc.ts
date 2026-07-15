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
  projectPath: string;
  title: string;
  details: string;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectContext {
  root: string;
  name: string;
  branch: string;
  head: string;
  dirty: boolean;
}

export interface WorkspaceSnapshot {
  project: ProjectContext;
  tasks: TaskItem[];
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
      loadWorkspace: {
        params: { projectPath: string };
        response: WorkspaceSnapshot;
      };
      createTask: {
        params: { projectPath: string; title: string; details?: string };
        response: WorkspaceSnapshot;
      };
      setTaskStatus: {
        params: { projectPath: string; id: string; status: TaskStatus };
        response: WorkspaceSnapshot;
      };
      deleteTask: {
        params: { projectPath: string; id: string };
        response: WorkspaceSnapshot;
      };
    };
    messages: Record<string, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: {
      validationUpdated: ValidationSnapshot;
    };
  }>;
};
