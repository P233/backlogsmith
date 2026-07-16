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
  const tasks = store.listTasks(project.repositoryId);
  const inboxVersions = new Map(
    tasks
      .filter((task) => task.status === "inbox")
      .map((task) => [task.id, task.updatedAt]),
  );
  const plans = store.listPlans(project.worktreeId);
  const currentPlan = plans.find((plan) =>
    plan.repositoryHead === project.head &&
    plan.repositoryDirty === project.dirty &&
    plan.sourceTasks.length === inboxVersions.size &&
    plan.sourceTasks.every((task) => inboxVersions.get(task.id) === task.updatedAt)
  ) ?? null;
  return {
    repository: projectRecord.repository,
    worktrees: projectRecord.worktrees,
    project,
    tasks,
    currentPlan,
    plans,
    dispatches: store.listRepositoryDispatches(project.repositoryId),
  };
}
