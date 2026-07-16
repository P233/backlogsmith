import type {
  ProjectRecord,
  WorktreeContext,
  WorkspaceSnapshot,
} from "../shared/rpc";
import type { AppStore } from "./app-store";

export function createWorkspaceSnapshot(
  store: AppStore,
  projectRecord: ProjectRecord,
  project: WorktreeContext,
): WorkspaceSnapshot {
  return {
    repository: projectRecord.repository,
    worktrees: projectRecord.worktrees,
    project,
    tasks: store.listTasks(project.repositoryId),
    plans: store.listPlans(project.worktreeId),
    dispatches: store.listDispatches(project.worktreeId),
  };
}
