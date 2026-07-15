import type { ProjectContext, WorkspaceSnapshot } from "../shared/rpc";
import type { AppStore } from "./app-store";

export function createWorkspaceSnapshot(
  store: AppStore,
  project: ProjectContext,
): WorkspaceSnapshot {
  return {
    project,
    tasks: store.listTasks(project.root),
    plans: store.listPlans(project.root),
  };
}
